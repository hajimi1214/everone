import gzip
import hashlib
import json
import math
import pathlib
import re
import struct
import sys


SOURCE_URL = "https://archive.stsci.edu/missions/kepler/target_pixel_files/0069/006922244/kplr006922244-2010078095331_lpd-targ.fits.gz"


def header_value(card):
    value = card[10:].split(" / ")[0].strip()
    if not value:
        return None
    if value.startswith("'"):
        return value[1:value.rfind("'")].strip()
    if value in ("T", "F"):
        return value == "T"
    try:
        return int(value)
    except ValueError:
        return float(value.replace("D", "E"))


def read_hdu(blob, offset):
    start = offset
    header = {}
    while offset + 80 <= len(blob):
        card = blob[offset:offset + 80].decode("ascii")
        offset += 80
        key = card[:8].strip()
        if key == "END":
            break
        if card[8:10] == "= ":
            header[key] = header_value(card)
    else:
        raise ValueError("FITS header has no END card")
    data_start = start + math.ceil((offset - start) / 2880) * 2880
    dimensions = [header["NAXIS" + str(axis)] for axis in range(1, header["NAXIS"] + 1)]
    byte_count = math.prod(dimensions) * abs(header["BITPIX"]) // 8 if dimensions else 0
    byte_count += header.get("PCOUNT", 0)
    if data_start + byte_count > len(blob):
        raise ValueError("Truncated FITS data unit")
    return header, data_start, data_start + math.ceil(byte_count / 2880) * 2880


def finite(value):
    return value if math.isfinite(value) else None


def extract(path):
    compressed = pathlib.Path(path).read_bytes()
    blob = gzip.decompress(compressed)
    primary, _, offset = read_hdu(blob, 0)
    table, data_start, offset = read_hdu(blob, offset)
    aperture, aperture_start, _ = read_hdu(blob, offset)
    if primary.get("KEPLERID") != 6922244 or primary.get("QUARTER") != 4:
        raise ValueError("This extraction is only for KIC 6922244 quarter 4")
    if table.get("EXTNAME") != "TARGETTABLES" or aperture.get("EXTNAME") != "APERTURE":
        raise ValueError("Unexpected TPF extension structure")
    columns = {}
    displacement = 0
    sizes = {"D": 8, "E": 4, "J": 4}
    for index in range(1, table["TFIELDS"] + 1):
        count_text, kind = re.fullmatch(r"(\d*)([DEJ])", table["TFORM" + str(index)]).groups()
        count = int(count_text or "1")
        columns[table["TTYPE" + str(index)]] = (displacement, kind, count)
        displacement += count * sizes[kind]
    if displacement != table["NAXIS1"]:
        raise ValueError("Unexpected binary table row layout")
    width, height = aperture["NAXIS1"], aperture["NAXIS2"]
    if (width, height) != (5, 5) or table["TUNIT5"] != "e-/s":
        raise ValueError("Unexpected pixel dimensions or calibrated FLUX unit")
    aperture_bits = list(struct.unpack_from(">" + str(width * height) + "i", blob, aperture_start))
    formats = {"D": "d", "E": "f", "J": "i"}

    def value_at(row, name):
        shift, kind, count = columns[name]
        result = struct.unpack_from(">" + str(count) + formats[kind], blob, data_start + row * displacement + shift)
        return result[0] if count == 1 else result

    candidates = [row for row in range(table["NAXIS2"])
                  if math.isfinite(value_at(row, "TIME")) and 354 <= value_at(row, "TIME") <= 358]
    rows = []
    for row in range(min(candidates), max(candidates) + 1):
        rows.append({
            "time": finite(value_at(row, "TIME")),
            "quality": value_at(row, "QUALITY"),
            "cadence": value_at(row, "CADENCENO"),
            "sourceRow": row,
            "flux": [finite(value) for value in value_at(row, "FLUX")]
        })
    return {
        "kind": "everone-kepler-pixel-excerpt", "version": 1,
        "target": "KIC 6922244 / Kepler-8", "quarter": 4,
        "width": width, "height": height, "apertureBits": aperture_bits,
        "timeSystem": table["TIMESYS"], "bjdReference": table["BJDREFI"] + table["BJDREFF"],
        "timeUnit": table["TIMEUNIT"], "timePixelReference": table["TIMEPIXR"],
        "cadenceDays": table["TIMEDEL"], "fluxUnit": table["TUNIT5"],
        "detectorColumn": table["1CRV5P"], "detectorRow": table["2CRV5P"],
        "source": {
            "url": SOURCE_URL, "file": pathlib.Path(path).name,
            "sha256Compressed": hashlib.sha256(compressed).hexdigest(),
            "sha256Fits": hashlib.sha256(blob).hexdigest(),
            "fullSourceRows": table["NAXIS2"], "sourceRowRange": [min(candidates), max(candidates)],
            "selection": "Contiguous source rows spanning finite TIME 354..358 BKJD; retained null time, null flux and all QUALITY flags. No interpolation or normalization.",
            "credit": "NASA Kepler mission / MAST, STScI; calibrated target pixel FLUX excerpt."
        },
        "rows": rows
    }


if __name__ == "__main__":
    print(json.dumps(extract(sys.argv[1]), ensure_ascii=False, allow_nan=False, separators=(",", ":")))
