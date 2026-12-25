const columns = ['x', 'y', 'time_series_id', 'monitoring_location_id', 'parameter_code', 'statistic_id', 'time', 'value', 'unit_of_measure', 'approval_status', 'qualifier', 'last_modified', 'method_category'];

function parseLine(line) {
  const fields = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && line[index + 1] === '"' && quoted) { value += '"'; index += 1; }
    else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) { fields.push(value); value = ''; }
    else value += character;
  }
  if (quoted) throw new RangeError('CSV contains an unterminated quoted field.');
  fields.push(value);
  return fields;
}

export function parseCsv(source) {
  if (typeof source !== 'string') throw new TypeError('CSV source must be text.');
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) throw new RangeError('CSV must contain data rows.');
  const header = parseLine(lines[0]);
  if (header.length !== columns.length || header.some((column, index) => column !== columns[index])) throw new RangeError('USGS CSV schema differs from the fixed archive contract.');
  return lines.slice(1).map(line => {
    const values = parseLine(line);
    if (values.length !== columns.length) throw new RangeError('USGS CSV row has an invalid field count.');
    const row = Object.fromEntries(columns.map((column, index) => [column, values[index]]));
    row.value = Number(row.value);
    row.epochMs = Date.parse(row.time);
    if (!Number.isFinite(row.value) || !Number.isFinite(row.epochMs) || !row.time.endsWith('+00:00')) throw new RangeError('USGS row has an invalid value or non-UTC time.');
    return row;
  });
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarize(records) {
  const values = records.map(record => record.discharge);
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  return { count: values.length, min, max, span: values.length ? max - min : null, median: median(values), mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
}

function validateSeries(rows, seriesId, parameterCode, unit) {
  if (rows.length !== 433 || new Set(rows.map(row => row.epochMs)).size !== 433) throw new RangeError('Each USGS fixed series must have 433 unique observations.');
  rows.forEach((row, index) => {
    if (row.time_series_id !== seriesId || row.monitoring_location_id !== 'USGS-05536890' || row.parameter_code !== parameterCode || row.statistic_id !== '00011' || row.unit_of_measure !== unit || row.approval_status !== 'Approved' || row.qualifier !== '') throw new RangeError('USGS series identity, units or approval state differs from its manifest.');
    if (index > 0 && row.epochMs <= rows[index - 1].epochMs) throw new RangeError('USGS observations are not strictly time-ordered.');
  });
  if (rows[0].epochMs !== Date.parse('2013-04-01T00:00:00Z') || rows.at(-1).epochMs !== Date.parse('2013-04-04T00:00:00Z')) throw new RangeError('USGS series does not span the exact fixed archive window.');
}

export async function loadLoopbackArchives(dischargeBytes, heightBytes, manifest) {
  if (!(dischargeBytes instanceof ArrayBuffer) || !(heightBytes instanceof ArrayBuffer)) throw new TypeError('Loopback accepts two ArrayBuffer archives.');
  async function verify(bytes, descriptor) {
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (bytes.byteLength !== descriptor.bytes || sha256 !== descriptor.sha256) throw new RangeError('USGS archive length or SHA-256 differs from manifest.');
    return { file: descriptor.file, bytes: bytes.byteLength, sha256, verified: true, rows: parseCsv(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  }
  const discharge = await verify(dischargeBytes, manifest.discharge);
  const height = await verify(heightBytes, manifest.height);
  validateSeries(discharge.rows, '780aeeffa15b4f2aa6dba896ab41ceb7', '00060', 'ft^3/s');
  validateSeries(height.rows, '99c6f76ca1bd4c1295d1e5afba4cbc00', '00065', 'ft');
  return { discharge, height, pairCount: 433 };
}

export function buildSourceCheck(manifest, archive) {
  if (!manifest?.discharge || !manifest?.height || !archive?.discharge?.verified || !archive?.height?.verified) throw new TypeError('Source description requires verified Loopback archives.');
  return { verified: true, siteId: manifest.siteId, siteName: manifest.siteName, window: { start: manifest.windowStart, end: manifest.windowEnd }, discharge: { sourceFile: manifest.discharge.sourceFile, sourceUrl: manifest.discharge.sourceUrl, timeSeriesId: manifest.discharge.timeSeriesId, parameterCode: manifest.discharge.parameterCode, unit: manifest.discharge.unit, bytes: archive.discharge.bytes, sha256: archive.discharge.sha256 }, height: { sourceFile: manifest.height.sourceFile, sourceUrl: manifest.height.sourceUrl, timeSeriesId: manifest.height.timeSeriesId, parameterCode: manifest.height.parameterCode, unit: manifest.height.unit, bytes: archive.height.bytes, sha256: archive.height.sha256 }, accessedAt: manifest.accessedAt, attribution: manifest.attribution, license: manifest.license, scope: manifest.scope };
}

export function analyzeLoopback(archive, { heightMin = 24.70, heightMax = 24.75, exactHeight = 24.73, directionMode = 'all' } = {}) {
  if (!archive?.discharge?.verified || !archive?.height?.verified || archive.pairCount !== 433) throw new RangeError('Analyze only byte-verified Loopback archives.');
  if (archive.discharge.rows?.length !== 433 || archive.height.rows?.length !== 433) throw new RangeError('Loopback archives must each preserve all 433 paired rows.');
  if (!Number.isFinite(heightMin) || !Number.isFinite(heightMax) || heightMin >= heightMax || !Number.isFinite(exactHeight)) throw new RangeError('Height range must have finite increasing bounds.');
  if (!['all', 'first', 'rising', 'falling', 'unchanged'].includes(directionMode)) throw new RangeError('Unknown neighboring-height direction.');
  const dischargeByTime = new Map(archive.discharge.rows.map(row => [row.epochMs, row]));
  const pairs = archive.height.rows.map((gage, index) => {
    const flow = dischargeByTime.get(gage.epochMs);
    if (!flow) throw new RangeError('USGS series do not match exactly on UTC timestamps.');
    return { index, time: gage.time, epochMs: gage.epochMs, height: gage.value, discharge: flow.value, previousHeight: archive.height.rows[index - 1]?.value ?? null, nextHeight: archive.height.rows[index + 1]?.value ?? null, direction: index === 0 ? 'first' : gage.value > archive.height.rows[index - 1].value ? 'rising' : gage.value < archive.height.rows[index - 1].value ? 'falling' : 'unchanged' };
  });
  const summarizeRecords = records => {
    const values = records.map(record => record.discharge);
    const min = values.length ? Math.min(...values) : null;
    const max = values.length ? Math.max(...values) : null;
    return { count: values.length, min, max, span: values.length ? max - min : null, median: median(values), mean: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null };
  };
  const exact = pairs.filter(record => record.height === exactHeight);
  const band = pairs.filter(record => record.height >= heightMin && record.height < heightMax);
  const selected = directionMode === 'all' ? band : band.filter(record => record.direction === directionMode);
  const groups = ['first', 'rising', 'falling', 'unchanged'].map(direction => { const records = band.filter(record => record.direction === direction); return { direction, records, summary: summarizeRecords(records) }; });
  return { pairs, pairCount: pairs.length, exactHeight, exact: { records: exact, summary: summarizeRecords(exact) }, band: { min: heightMin, maxExclusive: heightMax, records: band, summary: summarizeRecords(band) }, selected: { directionMode, records: selected, summary: summarizeRecords(selected) }, groups, heightRange: { min: Math.min(...pairs.map(record => record.height)), max: Math.max(...pairs.map(record => record.height)) }, dischargeRange: { min: Math.min(...pairs.map(record => record.discharge)), max: Math.max(...pairs.map(record => record.discharge)) } };
}
