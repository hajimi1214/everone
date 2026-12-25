const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_DATA_ROWS = 48;
const STANDARD = 'Ozone 8-hour 2015';
const DURATION = '8-HR RUN AVG BEGIN HOUR';
const STREAM = { site: '01-003-0010', parameter: '44201', poc: '1', units: 'Parts per million' };
const COMMON_HEADERS = [
  'State Code', 'County Code', 'Site Num', 'Parameter Code', 'POC',
  'Latitude', 'Longitude', 'Datum', 'Parameter Name', 'Date Local',
  'Time Local', 'Date GMT', 'Time GMT', 'Date of Last Change'
];
const HOURLY_HEADERS = [
  ...COMMON_HEADERS, 'Sample Measurement', 'Units of Measure', 'MDL',
  'Uncertainty', 'Qualifier', 'Method Type', 'Method Code', 'Method Name',
  'State Name', 'County Name'
];
const EIGHT_HOUR_HEADERS = [
  ...COMMON_HEADERS, 'Sample Duration', 'Pollutant Standard', 'Units of Measure',
  'Observation Count', 'Observations with Events', 'Null Observations',
  'Mean Including All Data', 'Mean Excluding All Flagged Data',
  'Mean Excluding Concurred Flags'
];

function parseCsv(text, requiredHeaders) {
  if (typeof text !== 'string') throw new TypeError('CSV 必须是字符串。');
  if (text.length > MAX_TEXT_BYTES || new TextEncoder().encode(text).byteLength > MAX_TEXT_BYTES) {
    throw new RangeError('CSV 不能超过 1 MiB。');
  }
  if (text.includes('\0')) throw new TypeError('CSV 不能包含空字符。');
  let position = text.startsWith('\ufeff') ? 1 : 0;
  let headers = null;
  const rows = [];

  function readField() {
    if (text[position] === '"') {
      position += 1;
      let start = position;
      const parts = [];
      while (position < text.length) {
        if (text[position] !== '"') {
          position += 1;
          continue;
        }
        parts.push(text.slice(start, position));
        position += 1;
        if (text[position] !== '"') return parts.join('');
        parts.push('"');
        position += 1;
        start = position;
      }
      throw new SyntaxError('CSV 带引号的字段没有闭合。');
    }
    const start = position;
    while (position < text.length && ![',', '\r', '\n'].includes(text[position])) {
      if (text[position] === '"') throw new SyntaxError('CSV 字段内的引号必须成对转义。');
      position += 1;
    }
    return text.slice(start, position);
  }

  while (position < text.length) {
    if (headers !== null && rows.length >= MAX_DATA_ROWS) {
      throw new RangeError('CSV 数据行不能超过 48 行。');
    }
    const record = [];
    while (true) {
      if (record.length >= requiredHeaders.length) throw new SyntaxError('CSV 列数与约定不一致。');
      record.push(readField());
      if (text[position] === ',') {
        position += 1;
        continue;
      }
      if (position < text.length && text[position] !== '\r' && text[position] !== '\n') {
        throw new SyntaxError('CSV 闭合引号后只能是逗号、换行或文本结尾。');
      }
      break;
    }
    if (headers === null) {
      const names = new Set(record);
      if (record.length !== requiredHeaders.length || names.size !== record.length
        || requiredHeaders.some(name => !names.has(name))) {
        throw new TypeError('CSV 表头缺失、重复或含未知字段。');
      }
      headers = record;
    } else {
      if (record.length !== headers.length) throw new SyntaxError('CSV 数据行列数与表头不一致。');
      rows.push(Object.fromEntries(headers.map((name, index) => [name, record[index]])));
    }
    if (text[position] === '\r' && text[position + 1] === '\n') position += 2;
    else if (position < text.length) position += 1;
  }
  if (headers === null || rows.length === 0) throw new TypeError('CSV 必须包含完整表头和至少一个数据行。');
  return rows;
}

function validateStream(row) {
  if (row['State Code'] !== '01' || row['County Code'] !== '003' || row['Site Num'] !== '0010'
    || row['Parameter Code'] !== STREAM.parameter || row.POC !== STREAM.poc
    || row['Units of Measure'] !== STREAM.units) {
    throw new TypeError('CSV 必须全部属于同一固定数据流：01-003-0010 / 44201 / POC 1 / Parts per million。');
  }
}

function readDateHour(row) {
  const date = row['Date Local'];
  const time = row['Time Local'];
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new TypeError('Date Local 必须是有效的 YYYY-MM-DD 日期。');
  const [year, month, day] = date.split('-').map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > monthDays[month - 1]) {
    throw new TypeError('Date Local 必须是真实日期。');
  }
  if (!/^(?:[01]\d|2[0-3]):00$/u.test(time)) throw new TypeError('Time Local 必须为 00:00–23:00 的 HH:00 整点。');
  return { id: date + 'T' + time.slice(0, 2), date, hour: Number(time.slice(0, 2)) };
}

function readDecimal(value, name) {
  if (!/^-?\d+(?:\.\d+)?$/u.test(value)) throw new TypeError(name + ' 必须是非空的十进制数字字符串。');
  return value;
}

function readCount(value, name) {
  if (!/^\d+$/u.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new TypeError(name + ' 必须是非负安全整数，不能留空。');
  }
  return Number(value);
}

function requireUniqueHour(seen, id) {
  if (seen.has(id)) throw new TypeError('CSV 含重复日期小时：' + id + '。');
  seen.add(id);
}

export function parseHourlyCsv(text) {
  const rows = parseCsv(text, HOURLY_HEADERS);
  const seen = new Set();
  const stateName = rows[0]['State Name'];
  const countyName = rows[0]['County Name'];
  if (stateName.trim() === '' || countyName.trim() === '') throw new TypeError('State Name 和 County Name 不能为空。');
  const hours = rows.map(row => {
    validateStream(row);
    if (row['State Name'] !== stateName || row['County Name'] !== countyName) {
      throw new TypeError('CSV 同一站点的 State Name 和 County Name 必须一致。');
    }
    const timestamp = readDateHour(row);
    requireUniqueHour(seen, timestamp.id);
    return {
      ...timestamp,
      value: readDecimal(row['Sample Measurement'], 'Sample Measurement'),
      qualifier: row.Qualifier
    };
  });
  return { hours, stream: { ...STREAM, stateName, countyName }, date: hours[0].date };
}

export function parseEightHourCsv(text) {
  const rows = parseCsv(text, EIGHT_HOUR_HEADERS);
  const seen = new Set();
  const records = [];
  for (const row of rows) {
    validateStream(row);
    const { id, date, hour } = readDateHour(row);
    if (row['Sample Duration'] !== DURATION) throw new TypeError('Sample Duration 必须为 ' + DURATION + '。');
    if (row['Pollutant Standard'].trim() === '') throw new TypeError('Pollutant Standard 不能为空。');
    requireUniqueHour(seen, id);
    if (row['Pollutant Standard'] !== STANDARD) continue;
    records.push({
      date, hour,
      value: readDecimal(row['Mean Including All Data'], 'Mean Including All Data'),
      observationCount: readCount(row['Observation Count'], 'Observation Count'),
      eventCount: readCount(row['Observations with Events'], 'Observations with Events'),
      nullCount: readCount(row['Null Observations'], 'Null Observations'),
      standard: row['Pollutant Standard'],
      duration: row['Sample Duration']
    });
  }
  return records;
}
