import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseHourlyCsv, parseEightHourCsv } from '../public/sharedhours/csv.mjs';

const dataRoot = new URL('../public/sharedhours/data/', import.meta.url);
const hourlyText = readFileSync(new URL('hourly.csv', dataRoot), 'utf8');
const eightHourText = readFileSync(new URL('eight-hour.csv', dataRoot), 'utf8');
const extraction = JSON.parse(readFileSync(new URL('extraction.json', dataRoot), 'utf8'));
const hourlyHeaders = hourlyText.split('\n')[0].trimEnd().split(',');
const eightHourHeaders = eightHourText.split('\n')[0].trimEnd().split(',');
const hourlyRow = Object.fromEntries(hourlyHeaders.map((name, index) => [name, hourlyText.split('\n')[1].trimEnd().split(',')[index]]));
const eightHourRow = Object.fromEntries(eightHourHeaders.map((name, index) => [name, eightHourText.split('\n')[1].trimEnd().split(',')[index]]));

function quote(value) {
  return '"' + value.replaceAll('"', '""') + '"';
}

function csv(headers, rows, ending = '\n') {
  return [headers.map(quote).join(','), ...rows.map(row => headers.map(name => quote(row[name])).join(','))].join(ending);
}

function hourly(rows, ending) {
  return csv(hourlyHeaders, rows, ending);
}

function eightHour(rows, ending) {
  return csv(eightHourHeaders, rows, ending);
}

function thousandths(value) {
  assert.match(value, /^\d+\.\d{1,3}$/u);
  const [integer, fraction] = value.split('.');
  return BigInt(integer) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

test('hourly return shape preserves raw decimal strings, names and every XS qualifier', () => {
  const parsed = parseHourlyCsv(hourlyText);
  assert.equal(parsed.hours.length, 46);
  assert.equal(parsed.date, '2025-07-14');
  assert.deepEqual(parsed.stream, {
    site: '01-003-0010', parameter: '44201', poc: '1', units: 'Parts per million',
    stateName: 'Alabama', countyName: 'Baldwin'
  });
  assert.deepEqual(parsed.hours[0], { id: '2025-07-14T01', date: '2025-07-14', hour: 1, value: '0.016', qualifier: 'XS' });
  assert.ok(parsed.hours.every(row => row.qualifier === 'XS'));
  for (const date of ['2025-07-14', '2025-07-15']) {
    assert.deepEqual(parsed.hours.filter(row => row.date === date).map(row => row.hour), Array.from({ length: 23 }, (_, index) => index + 1));
  }
});

test('eight-hour return shape uses the all-data mean and numeric counts', () => {
  const records = parseEightHourCsv(eightHourText);
  assert.equal(records.length, 17);
  assert.deepEqual(records[0], {
    date: '2025-07-14', hour: 7, value: '0.035', observationCount: 8, eventCount: 0, nullCount: 0,
    standard: 'Ozone 8-hour 2015', duration: '8-HR RUN AVG BEGIN HOUR'
  });
  assert.deepEqual(records.at(-1), { ...records[0], hour: 23, value: '0.025', observationCount: 7, nullCount: 1 });
});

test('both local extracts match their provenance byte counts, hashes and row counts', () => {
  for (const [file, text, count] of [['hourly.csv', hourlyText, 46], ['eight-hour.csv', eightHourText, 17]]) {
    const entry = extraction.entries.find(candidate => candidate.file === file);
    assert.ok(entry);
    assert.equal(Buffer.byteLength(text, 'utf8'), entry.bytes);
    assert.equal(createHash('sha256').update(text).digest('hex'), entry.sha256);
    assert.equal(entry.selectedRows, count);
  }
});

test('quoted commas, escaped quotes and embedded CRLF or LF survive without flag filtering', () => {
  const qualifier = 'XS, say "keep"\r\nnext\nline';
  const row = { ...hourlyRow, Qualifier: qualifier, 'State Name': 'A, "state"', 'County Name': 'first\r\nsecond' };
  const parsed = parseHourlyCsv('\ufeff' + hourly([row], '\r\n') + '\r\n');
  assert.equal(parsed.hours[0].qualifier, qualifier);
  assert.equal(parsed.stream.stateName, row['State Name']);
  assert.equal(parsed.stream.countyName, row['County Name']);
  assert.equal(parseEightHourCsv(eightHour([{ ...eightHourRow, 'Parameter Name': 'Ozone, "gas"\r\nline' }], '\r\n'))[0].value, '0.035');
});

test('both parsers accept reordered complete headers and one optional terminal newline', () => {
  for (const ending of ['', '\n', '\r\n', '\r']) {
    assert.equal(parseHourlyCsv(csv([...hourlyHeaders].reverse(), [hourlyRow], ending || '\n') + ending).hours.length, 1);
    assert.equal(parseEightHourCsv(csv([...eightHourHeaders].reverse(), [eightHourRow], ending || '\n') + ending).length, 1);
  }
});

test('row order, the first row date and exact measurement formatting are retained', () => {
  const parsed = parseHourlyCsv(hourly([
    { ...hourlyRow, 'Date Local': '2025-07-15', 'Sample Measurement': '000.0100', Qualifier: '' },
    { ...hourlyRow, 'Sample Measurement': '-0.001' },
    { ...hourlyRow, 'Time Local': '00:00', 'Sample Measurement': '0.000' }
  ]));
  assert.equal(parsed.date, '2025-07-15');
  assert.deepEqual(parsed.hours.map(row => row.value), ['000.0100', '-0.001', '0.000']);
  assert.equal(parsed.hours[0].qualifier, '');
  assert.equal(parsed.hours[2].id, '2025-07-14T00');
});

test('empty and invalid measurement strings are rejected rather than coerced to zero', () => {
  for (const value of ['', ' ', '\t', 'NaN', 'Infinity', '1e-3', '0x10', '0,01', '0.01 ', '.01', '+0.01']) {
    assert.throws(() => parseHourlyCsv(hourly([{ ...hourlyRow, 'Sample Measurement': value }])), /Sample Measurement/u);
    assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Mean Including All Data': value }])), /Mean Including All Data/u);
  }
  assert.equal(parseEightHourCsv(eightHour([{ ...eightHourRow, 'Mean Including All Data': '0.000' }]))[0].value, '0.000');
});

test('all-data mean never falls back to either flag-excluding mean', () => {
  const row = { ...eightHourRow, 'Mean Including All Data': '0.03100', 'Mean Excluding All Flagged Data': '0.009', 'Mean Excluding Concurred Flags': '0.010' };
  assert.equal(parseEightHourCsv(eightHour([row]))[0].value, '0.03100');
  assert.throws(() => parseEightHourCsv(eightHour([{ ...row, 'Mean Including All Data': '' }])), /Mean Including All Data/u);
});

test('fixed source identity rejects other and mixed sites, parameters, POCs or units', () => {
  for (const [field, value] of [
    ['State Code', '02'], ['County Code', '005'], ['Site Num', '0011'],
    ['Parameter Code', '42401'], ['POC', '2'], ['Units of Measure', 'Parts per billion'], ['Site Num', '10']
  ]) {
    const changedHourly = { ...hourlyRow, [field]: value, 'Time Local': '02:00' };
    const changedEightHour = { ...eightHourRow, [field]: value, 'Time Local': '08:00' };
    assert.throws(() => parseHourlyCsv(hourly([changedHourly])), /数据流/u);
    assert.throws(() => parseHourlyCsv(hourly([hourlyRow, changedHourly])), /数据流/u);
    assert.throws(() => parseEightHourCsv(eightHour([changedEightHour])), /数据流/u);
    assert.throws(() => parseEightHourCsv(eightHour([eightHourRow, changedEightHour])), /数据流/u);
    assert.throws(() => parseEightHourCsv(eightHour([{ ...changedEightHour, 'Pollutant Standard': 'Ozone 8-hour 2008' }])), /数据流/u);
  }
});

test('hourly stream names must be nonempty and consistent', () => {
  for (const field of ['State Name', 'County Name']) {
    for (const value of ['', '  ']) assert.throws(() => parseHourlyCsv(hourly([{ ...hourlyRow, [field]: value }])));
    assert.throws(() => parseHourlyCsv(hourly([hourlyRow, { ...hourlyRow, 'Time Local': '02:00', [field]: 'other' }])));
  }
});

test('Gregorian dates reject impossible days and accept century-aware leap days', () => {
  for (const date of ['2025-02-29', '1900-02-29', '2025-04-31', '2025-00-01', '2025-13-01', '2025-01-00', '0000-01-01', '2025-7-14', '2025-07-14Z']) {
    assert.throws(() => parseHourlyCsv(hourly([{ ...hourlyRow, 'Date Local': date }])), /Date Local/u);
    assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Date Local': date }])), /Date Local/u);
  }
  for (const date of ['2000-02-29', '2024-02-29', '0001-01-01']) {
    assert.equal(parseHourlyCsv(hourly([{ ...hourlyRow, 'Date Local': date }])).date, date);
    assert.equal(parseEightHourCsv(eightHour([{ ...eightHourRow, 'Date Local': date }]))[0].date, date);
  }
});

test('local hours must have exactly the HH:00 format within a civil day', () => {
  for (const time of ['', '1:00', '24:00', '-1:00', '12:30', '12:00:00', '01:00Z', ' 01:00']) {
    assert.throws(() => parseHourlyCsv(hourly([{ ...hourlyRow, 'Time Local': time }])), /Time Local/u);
    assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Time Local': time }])), /Time Local/u);
  }
});

test('duplicate local dates and hours are rejected even when values or qualifiers differ', () => {
  assert.throws(() => parseHourlyCsv(hourly([hourlyRow, { ...hourlyRow, Qualifier: '', 'Sample Measurement': '0.099' }])), /重复/u);
  assert.throws(() => parseEightHourCsv(eightHour([eightHourRow, { ...eightHourRow, 'Mean Including All Data': '0.099' }])), /重复/u);
  assert.equal(parseHourlyCsv(hourly([hourlyRow, { ...hourlyRow, 'Date Local': '2025-07-15' }])).hours.length, 2);
});

test('only the specified eight-hour duration and standard enter comparison records', () => {
  assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Sample Duration': '8-HR RUN AVG END HOUR' }])), /Sample Duration/u);
  assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Pollutant Standard': '' }])), /Pollutant Standard/u);
  const otherStandard = { ...eightHourRow, 'Pollutant Standard': 'Ozone 8-hour 2008' };
  assert.deepEqual(parseEightHourCsv(eightHour([otherStandard])), []);
  assert.equal(parseEightHourCsv(eightHour([{ ...otherStandard, 'Time Local': '08:00' }, eightHourRow])).length, 1);
  assert.throws(() => parseEightHourCsv(eightHour([eightHourRow, otherStandard, eightHourRow])), /重复/u);
  assert.throws(() => parseEightHourCsv(eightHour([otherStandard, eightHourRow])), /重复/u);
});

test('eight-hour count fields preserve zero and reject missing, fractional or unsafe counts', () => {
  for (const field of ['Observation Count', 'Observations with Events', 'Null Observations']) {
    for (const value of ['', ' ', '-1', '1.5', '1e1', '9007199254740992']) {
      assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, [field]: value }])), /整数/u);
    }
  }
  const parsed = parseEightHourCsv(eightHour([{ ...eightHourRow, 'Observation Count': '0', 'Observations with Events': '0', 'Null Observations': '8' }]))[0];
  assert.equal(parsed.observationCount, 0);
  assert.equal(parsed.eventCount, 0);
  assert.equal(parsed.nullCount, 8);
});

test('malformed quotes and short, long or blank records fail on both paths', () => {
  for (const [headers, row, parse] of [[hourlyHeaders, hourlyRow, parseHourlyCsv], [eightHourHeaders, eightHourRow, parseEightHourCsv]]) {
    const header = headers.map(quote).join(',');
    const record = headers.map(name => quote(row[name])).join(',');
    for (const malformed of [
      header + '\n"unclosed', header + '\n' + record + 'junk',
      header + '\n' + record.replace('"01"', 'bare"quote'),
      header + '\n' + record + ',extra', header + '\n' + record.slice(0, record.lastIndexOf(',')),
      header + '\n\n', header + '\n' + record + '\n\n'
    ]) assert.throws(() => parse(malformed));
  }
});

test('complete unique known headers and at least one source row are required', () => {
  for (const [headers, row, parse] of [[hourlyHeaders, hourlyRow, parseHourlyCsv], [eightHourHeaders, eightHourRow, parseEightHourCsv]]) {
    for (const text of ['', '\ufeff', headers.map(quote).join(','), headers.map(quote).join(',') + '\n']) assert.throws(() => parse(text));
    assert.throws(() => parse(csv(headers.slice(1), [row])));
    assert.throws(() => parse(csv([headers[0], ...headers.slice(0, -1)], [row])));
    assert.throws(() => parse(csv([...headers.slice(0, -1), 'Unknown'], [row])));
    assert.throws(() => parse(csv([...headers, 'Extra'], [{ ...row, Extra: '' }])));
  }
});

test('nonstring inputs and embedded NUL bytes are rejected', () => {
  for (const parse of [parseHourlyCsv, parseEightHourCsv]) {
    for (const value of [null, undefined, {}, [], 0, new String(hourlyText)]) assert.throws(() => parse(value), TypeError);
  }
  assert.throws(() => parseHourlyCsv(hourly([{ ...hourlyRow, Qualifier: 'XS\0' }])), TypeError);
  assert.throws(() => parseEightHourCsv(eightHour([{ ...eightHourRow, 'Parameter Name': 'Ozone\0' }])), TypeError);
});

test('the 48-data-row limit applies before standard filtering and counts multiline fields once', () => {
  for (const [row, format, parse] of [[hourlyRow, hourly, parseHourlyCsv], [eightHourRow, eightHour, parseEightHourCsv]]) {
    const rows = Array.from({ length: 48 }, (_, index) => ({
      ...row, 'Date Local': index < 24 ? '2025-07-14' : '2025-07-15',
      'Time Local': String(index % 24).padStart(2, '0') + ':00', 'Parameter Name': 'Ozone\r\nline'
    }));
    const parsed = parse(format(rows) + '\n');
    assert.equal(Array.isArray(parsed) ? parsed.length : parsed.hours.length, 48);
    assert.throws(() => parse(format([...rows, row])), RangeError);
  }
  const filtered = Array.from({ length: 49 }, () => ({ ...eightHourRow, 'Pollutant Standard': 'Ozone 8-hour 2008' }));
  assert.throws(() => parseEightHourCsv(eightHour(filtered)), RangeError);
});

test('the 1 MiB boundary counts UTF-8 bytes including BOM and CSV syntax', () => {
  const maximum = 1024 * 1024;
  for (const [row, field, format, parse] of [
    [hourlyRow, 'Qualifier', hourly, parseHourlyCsv],
    [eightHourRow, 'Parameter Name', eightHour, parseEightHourCsv]
  ]) {
    const emptyText = format([{ ...row, [field]: '' }]);
    const remaining = maximum - Buffer.byteLength(emptyText);
    const value = '界'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
    const text = format([{ ...row, [field]: value }]);
    assert.equal(Buffer.byteLength(text), maximum);
    assert.doesNotThrow(() => parse(text));
    assert.throws(() => parse(text + '\n'), RangeError);
    assert.throws(() => parse('\ufeff' + text), RangeError);
    assert.throws(() => parse('x'.repeat(maximum + 1)), RangeError);
  }
});

test('all 17 archive means match independent exact truncation, with distinct peak definitions', () => {
  const hours = parseHourlyCsv(hourlyText).hours;
  const observed = new Map(hours.map(row => [row.id, row.value]));
  const records = parseEightHourCsv(eightHourText);
  const means = records.map(record => {
    const values = [];
    for (let offset = 0; offset < 8; offset += 1) {
      const hour = record.hour + offset;
      const date = hour < 24 ? record.date : '2025-07-15';
      const value = observed.get(date + 'T' + String(hour % 24).padStart(2, '0'));
      if (value !== undefined) values.push(thousandths(value));
    }
    assert.ok(values.length >= 6);
    assert.equal(values.length, record.observationCount);
    assert.equal(8 - values.length, record.nullCount);
    const sum = values.reduce((total, value) => total + value, 0n);
    const count = BigInt(values.length);
    assert.equal(sum / count, thousandths(record.value));
    return { hour: record.hour, sum, count, archive: thousandths(record.value) };
  });
  const peak = means.reduce((best, candidate) => candidate.sum * best.count > best.sum * candidate.count ? candidate : best);
  assert.deepEqual(means.filter(candidate => candidate.sum * peak.count === peak.sum * candidate.count).map(candidate => candidate.hour), [10]);
  assert.equal(peak.sum * 10000n, 405n * 1000n * peak.count);
  assert.equal(peak.archive, 40n);
  assert.deepEqual(means.filter(candidate => candidate.archive === 40n).map(candidate => candidate.hour), [9, 10, 11]);
});
