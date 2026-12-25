import argparse
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path


def digest(path):
    hasher = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            hasher.update(block)
    return hasher.hexdigest()


def extract(archive_path, destination, begin, end, standard):
    matched = []
    with zipfile.ZipFile(archive_path) as archive:
        member = archive.namelist()[0]
        with archive.open(member) as binary:
            with io.TextIOWrapper(binary, encoding='utf-8-sig', newline='') as stream:
                reader = csv.reader(stream)
                header = next(reader)
                offsets = {name: index for index, name in enumerate(header)}
                count = 0
                for row in reader:
                    count += 1
                    if row[0:5] != ['01', '003', '0010', '44201', '1']:
                        continue
                    date = row[offsets['Date Local']]
                    if begin <= date <= end:
                        if standard and row[offsets['Pollutant Standard']] != standard:
                            continue
                        matched.append(row)
    with destination.open('w', encoding='utf-8', newline='') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(header)
        writer.writerows(matched)
    return {
        'file': destination.name,
        'bytes': destination.stat().st_size,
        'sha256': digest(destination),
        'archive': archive_path.name,
        'archiveUrl': 'https://aqs.epa.gov/aqsweb/airdata/' + archive_path.name,
        'archiveBytes': archive_path.stat().st_size,
        'archiveSha256': digest(archive_path),
        'member': member,
        'archiveRowsRead': count,
        'selectedRows': len(matched),
        'selection': {'site': '01-003-0010', 'parameter': '44201', 'poc': '1', 'begin': begin, 'end': end, 'pollutantStandard': standard},
        'extraction': 'Selected CSV rows reserialized with LF by Python csv.writer; not an original full archive.'
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--archives', type=Path, default=Path('artifacts/local/sharedhours'))
    parser.add_argument('--output', type=Path, default=Path('public/sharedhours/data'))
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    entries = [
        extract(args.archives / 'hourly_44201_2025.zip', args.output / 'hourly.csv', '2025-07-14', '2025-07-15', None),
        extract(args.archives / '8hour_44201_2025.zip', args.output / 'eight-hour.csv', '2025-07-14', '2025-07-14', 'Ozone 8-hour 2015')
    ]
    report = {'format': 'everone-sharedhours-source-extraction', 'schemaVersion': 1, 'retrievedOn': '2026-12-26', 'sourceBase': 'https://aqs.epa.gov/aqsweb/airdata/', 'listingAsOf': '2026-06-25', 'entries': entries}
    print(json.dumps(report, indent=2))
    (args.output / 'extraction.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
