from decimal import Decimal
import hashlib
import json
from pathlib import Path
import unittest
import xml.etree.ElementTree as ET

import derive


DIRECTORY = Path(__file__).resolve().parent


def numeric_cell(value="1.25"):
    cell = ET.Element(derive.qualified("table", "table-cell"), {
        derive.qualified("office", "value-type"): "float",
        derive.qualified("office", "value"): value,
    })
    ET.SubElement(cell, derive.qualified("text", "p")).text = value
    return cell


def text_cell(value):
    cell = ET.Element(derive.qualified("table", "table-cell"), {
        derive.qualified("office", "value-type"): "string",
    })
    ET.SubElement(cell, derive.qualified("text", "p")).text = value
    return cell


def point_row(displacement="0", force="0.28"):
    row = ET.Element(derive.qualified("table", "table-row"))
    ET.SubElement(row, derive.qualified("table", "table-cell"), {
        derive.qualified("table", "number-columns-repeated"): "5",
    })
    row.append(numeric_cell(displacement))
    if force is not None:
        row.append(numeric_cell(force))
    return row


def worksheet(rows, displacement_label="X (mm)"):
    root = ET.Element(derive.qualified("office", "document-content"))
    body = ET.SubElement(root, derive.qualified("office", "body"))
    spreadsheet = ET.SubElement(body, derive.qualified("office", "spreadsheet"))
    sheet = ET.SubElement(spreadsheet, derive.qualified("table", "table"), {
        derive.qualified("table", "name"): "Sheet1",
    })
    heading = ET.SubElement(sheet, derive.qualified("table", "table-row"))
    ET.SubElement(heading, derive.qualified("table", "table-cell"), {
        derive.qualified("table", "number-columns-repeated"): "5",
    })
    heading.append(text_cell("Corrected Downstroke"))
    headers = ET.SubElement(sheet, derive.qualified("table", "table-row"))
    for label in ["X (microns)", "Force (gf)", None, None, None, displacement_label, "Force (gf)"]:
        headers.append(text_cell(label) if label else ET.Element(derive.qualified("table", "table-cell")))
    sheet.extend(rows)
    return ET.tostring(root, encoding="utf-8")


class DeriveValidationTests(unittest.TestCase):
    def test_negative_and_signed_zero_decimal_text_is_not_filtered(self):
        for value in ["-0.19", "-0.0", "0"]:
            self.assertEqual(derive.decimal_cell(numeric_cell(value), "G3"), value)

    def test_nonfinite_or_missing_stored_value_is_rejected(self):
        for value in ["NaN", "Infinity", "-Infinity", ""]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                derive.decimal_cell(numeric_cell(value), "G3")
        cell = numeric_cell()
        del cell.attrib[derive.qualified("office", "value")]
        cell.find("text:p", derive.NAMESPACES).text = None
        self.assertFalse(derive.is_blank(cell))
        with self.assertRaises(ValueError):
            derive.decimal_cell(cell, "G3")

    def test_formula_cache_and_merged_cells_are_rejected(self):
        for attribute in ["formula", "number-columns-spanned", "number-rows-spanned"]:
            cell = numeric_cell()
            cell.set(derive.qualified("table", attribute), "2")
            with self.subTest(attribute=attribute), self.assertRaises(ValueError):
                derive.decimal_cell(cell, "G3")

    def test_displayed_value_disagreement_is_rejected(self):
        cell = numeric_cell()
        cell.find("text:p", derive.NAMESPACES).text = "1.26"
        with self.assertRaisesRegex(ValueError, "Stored/displayed"):
            derive.decimal_cell(cell, "G3")

    def test_repeated_columns_keep_real_f_g_addresses(self):
        cells = derive.row_cells(point_row("0.605", "56.23"))
        self.assertTrue(all(derive.is_blank(cell) for cell in cells[:5]))
        self.assertEqual(derive.decimal_cell(cells[5], "F124"), "0.605")
        self.assertEqual(derive.decimal_cell(cells[6], "G124"), "56.23")

    def test_unknown_units_or_half_pair_stop_before_export(self):
        with self.assertRaisesRegex(ValueError, "axes or units"):
            derive.parse_sheet(worksheet([], displacement_label="Time (s)"))
        with self.assertRaisesRegex(ValueError, "Incomplete F/G"):
            derive.parse_sheet(worksheet([point_row(force=None)]))

    def test_numeric_gaps_and_repeated_rows_are_rejected(self):
        blank = ET.Element(derive.qualified("table", "table-row"))
        with self.assertRaisesRegex(ValueError, "Gap"):
            derive.parse_sheet(worksheet([point_row(), blank, point_row("0.005", "1.95")]))
        repeated = point_row()
        repeated.set(derive.qualified("table", "number-rows-repeated"), "2")
        with self.assertRaisesRegex(ValueError, "Repeated numeric"):
            derive.parse_sheet(worksheet([repeated]))

    def test_extra_numeric_point_is_not_silently_truncated(self):
        points = json.loads((DIRECTORY / derive.DATA_NAME).read_text(encoding="utf-8"))["points"]
        rows = [point_row(point[1], point[2]) for point in points]
        rows.append(point_row("4.09", "124"))
        with self.assertRaisesRegex(ValueError, "additional"):
            derive.parse_sheet(worksheet(rows))

    def test_dtd_and_wrong_source_bytes_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "DTD/entity"):
            derive.parse_xml(b"<!DOCTYPE value [<!ENTITY named '1'>]><value/>")
        with self.assertRaisesRegex(ValueError, "pinned source"):
            derive.archive_members(b"not the pinned ODS")

    def test_artifact_hash_and_independent_integer_work_oracle(self):
        data_bytes = (DIRECTORY / derive.DATA_NAME).read_bytes()
        data = json.loads(data_bytes)
        report = json.loads((DIRECTORY / derive.REPORT_NAME).read_text(encoding="utf-8"))
        self.assertEqual(hashlib.sha256(data_bytes).hexdigest(), report["sliceSha256"])
        self.assertEqual(len(data["points"]), 818)
        prefix = [point for point in data["points"] if Decimal(point[1]) <= 2]
        scaled = [(int(Decimal(point[1]) * 1000), int(Decimal(point[2]) * 100)) for point in prefix]
        twice_scaled_area = sum((later[0] - earlier[0]) * (later[1] + earlier[1])
                                for earlier, later in zip(scaled, scaled[1:]))
        work = report["example"]["work"]
        self.assertEqual(Decimal(twice_scaled_area) / 200000, Decimal(work["gfMm"]))
        self.assertEqual(twice_scaled_area * 980665, Decimal(work["millijoules"]) * 200000 * 100000000)
        self.assertEqual(len(prefix) - 1, 400)


if __name__ == "__main__":
    unittest.main()
