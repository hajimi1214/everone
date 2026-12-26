import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal
from fractions import Fraction


COMMIT = "279e3dd3a6f428a273b00b3203e36f3ed965cac9"
REPOSITORY = "https://github.com/bluepylons/Open-Switch-Curve-Meter"
RAW_BASE = f"https://raw.githubusercontent.com/bluepylons/Open-Switch-Curve-Meter/{COMMIT}/"
ODS_NAME = "Zealios-V2-65g-remeasured.ods"
ODS_PATH = f"Force%20curve%20measurements/{ODS_NAME}"
ODS_URL = RAW_BASE + ODS_PATH
ODS_BYTES = 119161
ODS_SHA256 = "9c41f59a38a1b3e8ff209a2f546a657ea4a61f5172c2736fd2a97e7bea85ce1e"
README_SHA256 = "9ba2288fe4c22b48d4844de30bfa580a37e386a3d119e46bac34423d3bf68852"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
DATA_NAME = "zealios-v2-65g-downstroke.json"
REPORT_NAME = "derive-report.json"
OUTPUT_DIRECTORY = Path(__file__).resolve().parent
NAMESPACES = {
    "office": "urn:oasis:names:tc:opendocument:xmlns:office:1.0",
    "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
    "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
    "dc": "http://purl.org/dc/elements/1.1/",
    "meta": "urn:oasis:names:tc:opendocument:xmlns:meta:1.0",
}
DECIMAL_PATTERN = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?\Z")
ATTRIBUTION = (
    f"Force-curve measurements by bluepylons, Open-Switch-Curve-Meter, {ODS_NAME}, "
    f"commit {COMMIT}, {REPOSITORY}/blob/{COMMIT}/{ODS_PATH}. "
    f"Licensed under CC BY 4.0 ({LICENSE_URL}). Adapted by EVERONE: extracted all "
    "818 published corrected-downstroke F/G pairs, retained source decimal values "
    "and row references, and calculated a separate path-threshold/work report."
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def qualified(prefix, name):
    return f"{{{NAMESPACES[prefix]}}}{name}"


def sha256(content):
    return hashlib.sha256(content).hexdigest()


def read_source(local_path, url, expected_size, expected_hash):
    if local_path is not None:
        require(local_path.stat().st_size == expected_size, f"Unexpected size: {local_path}")
        content = local_path.read_bytes()
    else:
        request = urllib.request.Request(url, headers={"User-Agent": "EVERONE-keytravel-derive/1"})
        with urllib.request.urlopen(request, timeout=30) as response:
            content = response.read(expected_size + 1)
    require(len(content) == expected_size, f"Unexpected source size: {url}")
    require(sha256(content) == expected_hash, f"Source SHA-256 mismatch: {url}")
    return content


def parse_xml(content):
    require(b"<!DOCTYPE" not in content.upper() and b"<!ENTITY" not in content.upper(),
            "DTD/entity declarations are unsupported")
    return ET.fromstring(content)


def archive_members(content):
    require(len(content) == ODS_BYTES and sha256(content) == ODS_SHA256,
            "ODS bytes do not match the pinned source")
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        entries = archive.infolist()
        require(len(entries) <= 64, "Too many ZIP members")
        require(len({entry.filename for entry in entries}) == len(entries), "Duplicate ZIP member")
        require(sum(entry.file_size for entry in entries) <= 8000000, "Oversized ZIP contents")
        require(all(not entry.flag_bits & 1 for entry in entries), "Encrypted ZIP member")
        require(archive.testzip() is None, "ZIP CRC failure")
        require(archive.read("mimetype") == b"application/vnd.oasis.opendocument.spreadsheet",
                "Unexpected ODS mimetype")
        return archive.read("content.xml"), archive.read("meta.xml")


def repeat_count(element, name, maximum):
    value = element.get(qualified("table", name), "1")
    require(re.fullmatch(r"[1-9][0-9]*", value) is not None, f"Invalid repeat count: {value}")
    count = int(value)
    require(count <= maximum, f"Repeat count exceeds {maximum}")
    return count


def row_cells(row):
    selected = [None] * 9
    column = 0
    for cell in row:
        require(cell.tag in {qualified("table", "table-cell"),
                             qualified("table", "covered-table-cell")}, "Unsupported row child")
        repeat = repeat_count(cell, "number-columns-repeated", 16384)
        require(column + repeat <= 16384, "Too many logical columns")
        for selected_column in range(column, min(column + repeat, len(selected))):
            selected[selected_column] = cell
        column += repeat
    return selected


def cell_text(cell):
    if cell is None:
        return ""
    return "\n".join("".join(paragraph.itertext())
                     for paragraph in cell.findall("text:p", NAMESPACES))


def is_blank(cell):
    return cell is None or (not cell_text(cell).strip()
        and cell.get(qualified("office", "value-type")) is None and all(
        cell.get(qualified(prefix, name)) is None
        for prefix, name in [("office", "value"), ("office", "string-value"),
                             ("office", "boolean-value"), ("office", "date-value"),
                             ("office", "time-value"), ("table", "formula")]))


def decimal_cell(cell, address):
    require(cell is not None and cell.tag == qualified("table", "table-cell"),
            f"Missing/covered numeric cell: {address}")
    require(cell.get(qualified("table", "formula")) is None,
            f"Formula/cached formula unsupported: {address}")
    for name in ["number-columns-spanned", "number-rows-spanned"]:
        require(cell.get(qualified("table", name), "1") == "1", f"Merged numeric cell: {address}")
    value = cell.get(qualified("office", "value"))
    require(cell.get(qualified("office", "value-type")) == "float"
            and value is not None and DECIMAL_PATTERN.fullmatch(value) is not None,
            f"Expected finite decimal float: {address}")
    displayed = cell_text(cell)
    require(DECIMAL_PATTERN.fullmatch(displayed) is not None
            and Decimal(displayed) == Decimal(value), f"Stored/displayed value mismatch: {address}")
    return value


def parse_sheet(content_xml):
    root = parse_xml(content_xml)
    require(root.tag == qualified("office", "document-content"), "Unexpected content.xml root")
    sheets = root.findall("office:body/office:spreadsheet/table:table", NAMESPACES)
    require([sheet.get(qualified("table", "name")) for sheet in sheets] == ["Sheet1"],
            "Expected exactly the Sheet1 worksheet")
    sheet = sheets[0]
    require(all(child.tag in {qualified("table", name)
                             for name in ["shapes", "table-column", "table-row"]}
                for child in sheet), "Unsupported worksheet grouping")
    points = []
    raw_points = []
    row_number = 1
    physical_rows = 0
    for row in sheet.findall("table:table-row", NAMESPACES):
        physical_rows += 1
        repeat = repeat_count(row, "number-rows-repeated", 1048576)
        require(row_number + repeat - 1 <= 1048576, "Too many logical worksheet rows")
        cells = row_cells(row)
        if row_number == 1:
            require(repeat == 1 and cell_text(cells[5]) == "Corrected Downstroke"
                    and is_blank(cells[6]), "Unexpected corrected-downstroke heading")
        elif row_number == 2:
            require(repeat == 1 and [cell_text(cells[index]) for index in [0, 1, 5, 6]]
                    == ["X (microns)", "Force (gf)", "X (mm)", "Force (gf)"],
                    "Unknown source axes or units")
        else:
            blanks = [is_blank(cells[index]) for index in [5, 6]]
            require(blanks[0] == blanks[1], f"Incomplete F/G pair at row {row_number}")
            if not blanks[0]:
                require(repeat == 1, "Repeated numeric downstroke row")
                require(row_number == len(points) + 3, "Gap in the corrected-downstroke series")
                require(row_number <= 820, "Unexpected additional corrected-downstroke point")
                points.append([row_number, decimal_cell(cells[5], f"F{row_number}"),
                               decimal_cell(cells[6], f"G{row_number}")])
            raw_blanks = [is_blank(cells[index]) for index in [0, 1]]
            require(raw_blanks[0] == raw_blanks[1], f"Incomplete raw A/B pair at row {row_number}")
            if not raw_blanks[0]:
                require(repeat == 1, "Repeated numeric raw row")
                raw_points.append([row_number, decimal_cell(cells[0], f"A{row_number}"),
                                   decimal_cell(cells[1], f"B{row_number}")])
        row_number += repeat
    require(len(points) == 818, f"Expected 818 complete downstroke points, found {len(points)}")
    require(points[0] == [3, "0", "0.28"] and points[-1] == [820, "4.085", "123.21"],
            "Unexpected source endpoints")
    require(all(Fraction(later[1]) - Fraction(earlier[1]) == Fraction(1, 200)
                for earlier, later in zip(points, points[1:])), "Unexpected displacement steps")
    require(len(raw_points) == 1736, "Unexpected raw A/B record count")
    return points, raw_points, physical_rows, row_number - 1


def exact_decimal(value):
    numerator = value.numerator
    denominator = value.denominator
    places = 0
    while denominator % 2 == 0:
        denominator //= 2
        places += 1
    fives = 0
    while denominator % 5 == 0:
        denominator //= 5
        fives += 1
    require(denominator == 1, "Non-terminating decimal result")
    places = max(places, fives)
    scaled = abs(numerator) * 10 ** places // value.denominator
    digits = str(scaled).zfill(places + 1)
    if places:
        digits = (digits[:-places] + "." + digits[-places:]).rstrip("0").rstrip(".")
    return ("-" if numerator < 0 else "") + digits


def witness(point):
    return {"sourceRow": point[0], "displacementMm": point[1], "forceGf": point[2]}


def negative_values(points, column):
    return [point[0] for point in points if Fraction(point[column]) < 0]


def build_artifacts(ods, readme):
    require(sha256(readme) == README_SHA256, "Pinned README mismatch")
    require(b"Creative Commons CC-BY 4.0" in readme, "Missing data-license notice")
    content_xml, meta_xml = archive_members(ods)
    points, raw_points, physical_rows, logical_rows = parse_sheet(content_xml)
    metadata = parse_xml(meta_xml)
    data = {
        "schemaVersion": 1,
        "license": "CC-BY-4.0",
        "licenseUrl": LICENSE_URL,
        "id": "bluepylons-zealios-v2-65g-remeasured-downstroke",
        "source": {
            "creator": "bluepylons", "repository": REPOSITORY, "commit": COMMIT,
            "file": ODS_NAME, "url": ODS_URL, "bytes": len(ods), "sha256": sha256(ods),
            "license": "CC-BY-4.0", "licenseUrl": LICENSE_URL,
            "licenseEvidence": {"url": RAW_BASE + "README.md", "sha256": README_SHA256,
                                "line": 11},
            "attribution": ATTRIBUTION,
        },
        "selection": {
            "worksheet": "Sheet1", "sectionHeading": "Corrected Downstroke",
            "range": "F3:G820", "headerCells": {"F2": "X (mm)", "G2": "Force (gf)"},
            "axis": "displacement, not time", "pointCount": len(points),
            "columns": ["sourceRow", "displacementMm", "forceGf"],
            "decimalEncoding": "Unmodified office:value decimal strings; rows are 1-based.",
            "processing": "All F/G numeric pairs in source order; no filtering, clipping, "
                          "sorting, resampling, smoothing, origin shift or force retaring. "
                          "Corrections already present in the source workbook are retained.",
        },
        "points": points,
    }
    data_text = json.dumps({key: value for key, value in data.items() if key != "points"},
                           ensure_ascii=False, indent=2)
    point_lines = ",\n".join("    " + json.dumps(point, ensure_ascii=False, separators=(",", ":"))
                            for point in points)
    data_text = data_text[:-2] + ',\n  "points": [\n' + point_lines + "\n  ]\n}\n"
    prefix = [point for point in points if Fraction(point[1]) <= 2]
    require(prefix[-1][1] == "2", "The 2 mm endpoint must be an actual sample")
    peak = max(prefix, key=lambda point: Fraction(point[2]))
    first_above = next(index for index, point in enumerate(prefix) if Fraction(point[2]) > 50)
    work = sum((Fraction(later[1]) - Fraction(earlier[1]))
               * (Fraction(later[2]) + Fraction(earlier[2])) / 2
               for earlier, later in zip(prefix, prefix[1:]))
    report = {
        "schemaVersion": 1, "license": "CC-BY-4.0", "licenseUrl": LICENSE_URL,
        "attribution": ATTRIBUTION, "sourceSha256": sha256(ods),
        "contentXmlSha256": sha256(content_xml),
        "sliceFile": DATA_NAME, "sliceSha256": sha256(data_text.encode("utf-8")),
        "audit": {
            "physicalRowElements": physical_rows, "logicalRowsIncludingRepeatedBlanks": logical_rows,
            "selectedRange": "Sheet1.F3:G820", "selectedPoints": len(points),
            "selectedFirst": witness(points[0]), "selectedLast": witness(points[-1]),
            "displacementStepMm": "0.005", "strictlyIncreasingDisplacement": True,
            "negativeDisplacementRows": negative_values(points, 1),
            "negativeForceRows": negative_values(points, 2),
            "zeroForceRows": [point[0] for point in points if Fraction(point[2]) == 0],
            "droppedNumericFGPairs": 0, "numericFGPairsAfterRow820": 0,
            "rawABAuditOnly": {
                "range": "A3:B1738", "records": len(raw_points),
                "first": raw_points[0], "last": raw_points[-1],
                "columns": ["sourceRow", "rawDisplacementMicrons", "rawForceGf"],
                "negativeDisplacementCount": len(negative_values(raw_points, 1)),
                "negativeForceCount": len(negative_values(raw_points, 2)),
                "minimumForce": min(raw_points, key=lambda point: Fraction(point[2])),
                "includedInSlice": False,
            },
            "timeAxis": {"available": False, "policy": "No timestamps or sampling rate inferred."},
            "workbookMetadata": {
                "creationDate": metadata.findtext("office:meta/meta:creation-date", namespaces=NAMESPACES),
                "modifiedDate": metadata.findtext("office:meta/dc:date", namespaces=NAMESPACES),
                "policy": "Workbook metadata dates are not acquisition dates or sample times.",
            },
        },
        "example": {
            "targetDisplacementMm": "2", "forceCapGf": "50",
            "prefixPointCount": len(prefix), "prefixIntervalCount": len(prefix) - 1,
            "endpoint": witness(prefix[-1]), "prefixPeak": witness(peak),
            "endpointWithinCap": Fraction(prefix[-1][2]) <= 50,
            "wholeMeasuredPrefixWithinCap": Fraction(peak[2]) <= 50,
            "firstAboveCapBracket": {"before": witness(prefix[first_above - 1]),
                                     "after": witness(prefix[first_above])},
            "work": {"gfMm": exact_decimal(work),
                     "millijoules": exact_decimal(work * Fraction("0.00980665")),
                     "conversion": "1 gf mm = 0.00980665 mJ",
                     "method": "Exact rational trapezoid sum over the 400 measured intervals; "
                               "exact for the piecewise-linear force/displacement model."},
            "limits": "A threshold check on a recorded displacement-controlled path, not a "
                      "prediction of human reachability, comfort, fatigue or dynamic snap-through.",
        },
    }
    return {DATA_NAME: data_text, REPORT_NAME: json.dumps(report, ensure_ascii=False, indent=2) + "\n"}


def main():
    parser = argparse.ArgumentParser(description="Replay the pinned keytravel ODS slice; no file writes.")
    parser.add_argument("--ods", type=Path, help="Read pinned ODS bytes locally instead of downloading.")
    parser.add_argument("--readme", type=Path, help="Read the pinned license-evidence README locally.")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--emit-patch", action="store_true", help="Print apply_patch additions for both JSONs.")
    modes.add_argument("--emit-data", action="store_true")
    modes.add_argument("--emit-report", action="store_true")
    arguments = parser.parse_args()
    ods = read_source(arguments.ods, ODS_URL, ODS_BYTES, ODS_SHA256)
    readme = read_source(arguments.readme, RAW_BASE + "README.md", 14156, README_SHA256)
    artifacts = build_artifacts(ods, readme)
    if arguments.emit_patch:
        print("*** Begin Patch")
        for filename, content in artifacts.items():
            print(f"*** Add File: research/keytravel/{filename}")
            for line in content.splitlines():
                print("+" + line)
        print("*** End Patch")
    elif arguments.emit_data or arguments.emit_report:
        print(artifacts[DATA_NAME if arguments.emit_data else REPORT_NAME], end="")
    else:
        for filename, expected in artifacts.items():
            path = OUTPUT_DIRECTORY / filename
            require(path.read_bytes() == expected.encode("utf-8"), f"Artifact differs: {filename}")
            print(f"OK {filename}: {len(expected.encode('utf-8'))} bytes, SHA-256 {sha256(expected.encode('utf-8'))}")
        print("OK all 818 F/G pairs; 2 mm / 50 gf: endpoint 33.22 gf, peak 56.23 gf, work 0.8530216436 mJ")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")
    try:
        main()
    except (ValueError, OSError, ET.ParseError, zipfile.BadZipFile, KeyError) as error:
        raise SystemExit(f"derive failed: {error}") from error
