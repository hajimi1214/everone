export const MAX_TABLE_ROWS = 5000;
export const MAX_TABLE_COLUMNS = 64;
export const MAX_TEXT_BYTES = 4 * 1024 * 1024;

const MAX_EXPORT_ROWS = 50000;
const MAX_EXPORT_COLUMNS = 130;
const formulaTrigger = /^\s*[=+@-]/u;

function textByteLength(value, description, maximum = Infinity) {
  if (typeof value !== 'string') throw new TypeError(description + '必须是字符串。');
  if (value.length > maximum) throw new RangeError('表格文本超过 4 MiB。');
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit === 0) throw new TypeError(description + '不能含空字符。');
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const following = value.charCodeAt(index + 1);
      if (!(following >= 0xdc00 && following <= 0xdfff)) throw new TypeError(description + '含未配对的 UTF-16 代理项。');
      bytes += 4;
      index += 1;
    } else if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) {
      throw new TypeError(description + '含未配对的 UTF-16 代理项。');
    } else {
      bytes += codeUnit <= 0x7f ? 1 : codeUnit <= 0x7ff ? 2 : 3;
    }
    if (bytes > maximum) throw new RangeError('表格文本超过 4 MiB。');
  }
  return bytes;
}

function copyTable(table, maximumRows, maximumColumns, maximumBytes = Infinity) {
  if (table === null || typeof table !== 'object' || Array.isArray(table)) throw new TypeError('表格必须是对象。');
  if (!Array.isArray(table.headers) || !Array.isArray(table.rows)) throw new TypeError('表头和数据行必须是数组。');
  if (table.headers.length < 1 || table.headers.length > maximumColumns) throw new RangeError('表格列数必须为 1–' + maximumColumns + '。');
  if (table.rows.length > maximumRows) throw new RangeError('数据行不能超过 ' + maximumRows + ' 行。');
  let bytes = 0;
  const headers = [];
  const names = new Set();
  for (const header of table.headers) {
    bytes += textByteLength(header, '表头', maximumBytes - bytes);
    if (header.trim() === '' || names.has(header)) throw new TypeError('表头不能为空、仅含空白或重复。');
    names.add(header);
    headers.push(header);
  }
  const rows = [];
  for (const row of table.rows) {
    if (!Array.isArray(row) || row.length !== headers.length) throw new TypeError('每个数据行的列数必须与表头一致。');
    const cells = [];
    for (const cell of row) {
      bytes += textByteLength(cell, '单元格', maximumBytes - bytes);
      cells.push(cell);
    }
    rows.push(cells);
  }
  return { headers, rows };
}

export function validateTable(table) {
  return copyTable(table, MAX_TABLE_ROWS, MAX_TABLE_COLUMNS, MAX_TEXT_BYTES);
}

export function parseDelimited(text, delimiter = ',') {
  if (!['\t', ',', ';', '|'].includes(delimiter)) throw new TypeError('分隔符只能是逗号、制表符、分号或竖线。');
  textByteLength(text, '导入文本', MAX_TEXT_BYTES);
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
      throw new SyntaxError('带引号的字段没有闭合。');
    }
    const start = position;
    while (position < text.length && text[position] !== delimiter && text[position] !== '\r' && text[position] !== '\n') {
      if (text[position] === '"') throw new SyntaxError('引号只能出现在字段开头，字段内的引号必须成对转义。');
      position += 1;
    }
    return text.slice(start, position);
  }

  while (position < text.length) {
    if (headers !== null && rows.length >= MAX_TABLE_ROWS) throw new RangeError('数据行不能超过 ' + MAX_TABLE_ROWS + ' 行。');
    const record = [];
    while (true) {
      if (record.length >= MAX_TABLE_COLUMNS) throw new RangeError('表格列数不能超过 ' + MAX_TABLE_COLUMNS + '。');
      if (headers !== null && record.length >= headers.length) throw new SyntaxError('数据行的列数与表头不一致。');
      record.push(readField());
      if (text[position] === delimiter) {
        position += 1;
        continue;
      }
      if (position < text.length && text[position] !== '\r' && text[position] !== '\n') throw new SyntaxError('闭合引号后只能是分隔符、换行或文本结尾。');
      break;
    }
    if (headers === null) headers = record;
    else {
      if (record.length !== headers.length) throw new SyntaxError('数据行的列数与表头不一致。');
      rows.push(record);
    }
    if (text[position] === '\r' && text[position + 1] === '\n') position += 2;
    else if (position < text.length) position += 1;
  }
  if (headers === null) throw new TypeError('导入文本必须包含表头。');
  return validateTable({ headers, rows });
}

export function stringifyDelimited(table, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('导出选项必须是对象。');
  const { spreadsheetSafe = true } = options;
  if (typeof spreadsheetSafe !== 'boolean') throw new TypeError('spreadsheetSafe 必须是布尔值。');
  const checked = copyTable(table, MAX_EXPORT_ROWS, MAX_EXPORT_COLUMNS);
  let escapedCells = 0;
  function quoteCell(cell) {
    let value = cell;
    if (spreadsheetSafe && formulaTrigger.test(value)) {
      value = "'" + value;
      escapedCells += 1;
    }
    return '"' + value.replaceAll('"', '""') + '"';
  }
  const text = [checked.headers, ...checked.rows].map(row => row.map(quoteCell).join(',')).join('\r\n');
  return { text, escapedCells };
}
