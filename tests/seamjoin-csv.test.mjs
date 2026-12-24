import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_TABLE_ROWS, MAX_TABLE_COLUMNS, MAX_TEXT_BYTES,
  parseDelimited, stringifyDelimited, validateTable
} from '../public/seamjoin/csv.mjs';

test('import limits are explicit', () => {
  assert.equal(MAX_TABLE_ROWS, 5000);
  assert.equal(MAX_TABLE_COLUMNS, 64);
  assert.equal(MAX_TEXT_BYTES, 4 * 1024 * 1024);
});

test('CSV preserves quoted commas, escaped quotes, CRLF and LF inside fields', () => {
  assert.deepEqual(parseDelimited('id,note,other\r\n001,"one,two","say ""yes"""\r\n002,"first\r\nsecond\nthird",\r\n'), {
    headers: ['id', 'note', 'other'],
    rows: [['001', 'one,two', 'say "yes"'], ['002', 'first\r\nsecond\nthird', '']]
  });
});

test('TSV preserves quoted tabs, commas, multiline fields and blank cells', () => {
  assert.deepEqual(parseDelimited('id\tvalue\tnote\n0007\t"left\tright"\t"line one\nline two, still here"\n0008\t\t""', '\t'), {
    headers: ['id', 'value', 'note'],
    rows: [['0007', 'left\tright', 'line one\nline two, still here'], ['0008', '', '']]
  });
});

test('an initial BOM is removed while exact header names, zeros and whitespace survive', () => {
  assert.deepEqual(parseDelimited('\ufeff id ,id,Id\r\n0001, 02 ,\ufeff003'), {
    headers: [' id ', 'id', 'Id'], rows: [['0001', ' 02 ', '\ufeff003']]
  });
  assert.deepEqual(parseDelimited('id, id \n,001'), { headers: ['id', ' id '], rows: [['', '001']] });
});

test('header-only files are valid with or without one terminal record delimiter', () => {
  for (const ending of ['', '\n', '\r\n', '\r']) {
    assert.deepEqual(parseDelimited('id,note' + ending), { headers: ['id', 'note'], rows: [] });
    assert.deepEqual(parseDelimited('id,note' + (ending || '\n') + '001,' + ending), {
      headers: ['id', 'note'], rows: [['001', '']]
    });
  }
});

test('only one terminal record delimiter is ignored; blank records remain real rows', () => {
  for (const ending of ['\n', '\r\n', '\r']) {
    assert.deepEqual(parseDelimited('id' + ending + ending + '001' + ending + ending), {
      headers: ['id'], rows: [[''], ['001'], ['']]
    });
    assert.throws(() => parseDelimited('id,note' + ending + ending), /列数/);
  }
  assert.deepEqual(parseDelimited('id\n""'), { headers: ['id'], rows: [['']] });
});

test('strict quoting rejects bare, unclosed and illegally suffixed quotes', () => {
  for (const text of [
    'id\n"unclosed', 'id\nbare"quote', 'id\n"closed"junk',
    'id\n "quoted"', 'id\n"closed" ', 'id\n"""', 'id\n"first""', '"header"x\nvalue'
  ]) assert.throws(() => parseDelimited(text), SyntaxError);
  assert.deepEqual(parseDelimited('id\n""""'), { headers: ['id'], rows: [['"']] });
});

test('short, long and interior empty records are rejected for multicolumn tables', () => {
  for (const text of ['first,second\none', 'first,second\none,two,three', 'first,second\none,two\n\nthree,four']) {
    assert.throws(() => parseDelimited(text), /列数/);
  }
});

test('headers must exist, contain nonwhitespace text and be exactly unique', () => {
  for (const text of ['', '\ufeff', '\n', ',name', 'name,', '""', ' \t ', 'name,name', '"name",name']) {
    assert.throws(() => parseDelimited(text));
  }
  assert.deepEqual(parseDelimited('name, name,name \n1,2,3').headers, ['name', ' name', 'name ']);
});

test('only string inputs and supported explicit delimiters are accepted', () => {
  for (const value of [null, 1, true, {}, [], new String('id')]) assert.throws(() => parseDelimited(value), TypeError);
  for (const delimiter of ['', null, false, 1, {}, new String(',')]) {
    assert.throws(() => parseDelimited('id', delimiter), TypeError);
  }
});

test('semicolon and pipe delimiters use the same quoted-field parser', () => {
  assert.deepEqual(parseDelimited('id;note\r\n001;"two;parts"', ';'), {
    headers: ['id', 'note'], rows: [['001', 'two;parts']]
  });
  assert.deepEqual(parseDelimited('id|note\n001|"first|second"', '|'), {
    headers: ['id', 'note'], rows: [['001', 'first|second']]
  });
});

test('validation accepts frozen data and detaches the table, headers and every row', () => {
  const sharedRow = Object.freeze(['001', '']);
  const source = Object.freeze({ headers: Object.freeze(['id', 'note']), rows: Object.freeze([sharedRow, sharedRow]) });
  const checked = validateTable(source);
  assert.deepEqual(checked, source);
  assert.notStrictEqual(checked, source);
  assert.notStrictEqual(checked.headers, source.headers);
  assert.notStrictEqual(checked.rows, source.rows);
  assert.notStrictEqual(checked.rows[0], sharedRow);
  assert.notStrictEqual(checked.rows[0], checked.rows[1]);
  checked.headers[0] = 'changed';
  checked.rows[0][0] = '002';
  checked.rows.push(['003', '']);
  assert.equal(source.headers[0], 'id');
  assert.equal(source.rows.length, 2);
  assert.equal(sharedRow[0], '001');
  assert.equal(checked.rows[1][0], '001');
});

test('validation rejects invalid shapes, sparse arrays and nonstring cells', () => {
  const invalidTables = [
    null, [], 'table', {}, { headers: [], rows: [] }, { headers: 'id', rows: [] },
    { headers: ['id'], rows: {} }, { headers: ['id'], rows: [null] },
    { headers: ['id'], rows: [[]] }, { headers: ['id'], rows: [['one', 'two']] },
    { headers: [1], rows: [] }, { headers: [' \t\r\n'], rows: [] },
    { headers: ['id', 'id'], rows: [] }, { headers: Array(1), rows: [] },
    { headers: ['id'], rows: Array(1) }, { headers: ['id'], rows: [Array(1)] },
    ...[null, undefined, 0, false, {}, new String('text')].map(cell => ({ headers: ['id'], rows: [[cell]] }))
  ];
  for (const table of invalidTables) {
    assert.throws(() => validateTable(table));
    assert.throws(() => stringifyDelimited(table));
  }
});

test('null bytes and unpaired surrogates are rejected on every path', () => {
  for (const value of ['bad\0text', '\ud800', '\udfff', '\ud800x', '\udc00\ud800', '\ud800\ud800\udc00']) {
    for (const table of [{ headers: [value], rows: [] }, { headers: ['id'], rows: [[value]] }]) {
      assert.throws(() => validateTable(table), TypeError);
      assert.throws(() => stringifyDelimited(table), TypeError);
    }
    assert.throws(() => parseDelimited(value), TypeError);
    assert.throws(() => parseDelimited('id\n"' + value + '"'), TypeError);
  }
  const table = { headers: ['编号😀'], rows: [['𠮷😀']] };
  assert.deepEqual(validateTable(table), table);
  assert.deepEqual(parseDelimited(stringifyDelimited(table).text), table);
});

test('the 5000-data-row import boundary allows an optional final newline', () => {
  const table = { headers: ['id'], rows: Array.from({ length: MAX_TABLE_ROWS }, () => ['001']) };
  assert.equal(validateTable(table).rows.length, MAX_TABLE_ROWS);
  const text = ['id', ...table.rows.map(row => row[0])].join('\n');
  assert.equal(parseDelimited(text + '\n').rows.length, MAX_TABLE_ROWS);
  assert.throws(() => parseDelimited(text + '\n001'), RangeError);
  assert.throws(() => validateTable({ ...table, rows: [...table.rows, ['001']] }), RangeError);
});

test('the 64-column import boundary is enforced while parsing and validating', () => {
  const headers = Array.from({ length: MAX_TABLE_COLUMNS }, (_, index) => 'field-' + index);
  const table = { headers, rows: [headers.map(() => '')] };
  assert.deepEqual(validateTable(table), table);
  assert.deepEqual(parseDelimited(headers.join(',') + '\n' + ','.repeat(MAX_TABLE_COLUMNS - 1)), table);
  assert.throws(() => parseDelimited([...headers, 'extra'].join(',')), RangeError);
  assert.throws(() => validateTable({ headers: [...headers, 'extra'], rows: [] }), RangeError);
});

test('raw import limits count UTF-8 bytes including syntax rather than UTF-16 units', () => {
  const remaining = MAX_TEXT_BYTES - 3;
  const cell = '界'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  const text = 'id\n' + cell;
  assert.equal(Buffer.byteLength(text, 'utf8'), MAX_TEXT_BYTES);
  assert.equal(parseDelimited(text).rows[0][0], cell);
  assert.throws(() => parseDelimited(text + 'x'), RangeError);
  assert.throws(() => parseDelimited('\ufeff' + text), RangeError);
  assert.throws(() => parseDelimited('id\n' + 'x'.repeat(MAX_TEXT_BYTES)), RangeError);
});

test('table validation bounds aggregate header and cell UTF-8 content', () => {
  const cell = 'x'.repeat(MAX_TEXT_BYTES - 2);
  assert.equal(validateTable({ headers: ['id'], rows: [[cell]] }).rows[0][0], cell);
  assert.throws(() => validateTable({ headers: ['id'], rows: [[cell + 'x']] }), RangeError);
  assert.throws(() => validateTable({ headers: ['id'], rows: [['界'.repeat(Math.ceil(MAX_TEXT_BYTES / 3))]] }), RangeError);
});

test('serialization quotes every field, doubles quotes, uses CRLF and adds no BOM', () => {
  const table = { headers: ['id', 'a"b'], rows: [['001', 'one,two'], ['', 'line\nnext']] };
  const result = stringifyDelimited(table);
  assert.deepEqual(result, { text: '"id","a""b"\r\n"001","one,two"\r\n"","line\nnext"', escapedCells: 0 });
  assert.equal(result.text.startsWith('\ufeff'), false);
  assert.deepEqual(parseDelimited(result.text), table);
  assert.deepEqual(stringifyDelimited({ headers: ['id'], rows: [] }), { text: '"id"', escapedCells: 0 });
});

test('default formula guarding includes headers and leading whitespace and counts changed cells', () => {
  const table = {
    headers: ['=header', 'safe'],
    rows: [
      ['=1+1', '+SUM(1,2)'], ['-12', '@lookup'], [' \t\r=1', '\n +1'],
      ['\u00a0-2', '\u2003@value'], ["'=literal", 'prefix=1'], ['', ' \t\r'], ['001', 'a"b\nc']
    ]
  };
  const snapshot = structuredClone(table);
  const result = stringifyDelimited(table);
  assert.equal(result.escapedCells, 9);
  assert.deepEqual(parseDelimited(result.text), {
    headers: ["'=header", 'safe'],
    rows: table.rows.map((row, index) => index < 4 ? row.map(cell => "'" + cell) : [...row])
  });
  assert.deepEqual(table, snapshot);
  assert.deepEqual(stringifyDelimited(table, { spreadsheetSafe: true }), result);
});

test('literal false exports exact strings including formula-like headers and cells', () => {
  const table = { headers: ['@header', 'value'], rows: [['=1', '\t-02'], ['+3', ' \r@x'], ["'original", '001']] };
  const result = stringifyDelimited(table, { spreadsheetSafe: false });
  assert.equal(result.escapedCells, 0);
  assert.deepEqual(parseDelimited(result.text), table);
});

test('invalid export option types are rejected', () => {
  const table = { headers: ['id'], rows: [] };
  for (const options of [null, false, true, 0, 'exact', [], () => {}]) {
    assert.throws(() => stringifyDelimited(table, options), TypeError);
  }
  for (const spreadsheetSafe of [null, 0, 1, 'false', [], {}, new Boolean(false)]) {
    assert.throws(() => stringifyDelimited(table, { spreadsheetSafe }), TypeError);
  }
  assert.deepEqual(stringifyDelimited(table, undefined), stringifyDelimited(table));
});

test('exports allow 50000 data rows independently of the import row limit', () => {
  const table = { headers: ['id'], rows: Array.from({ length: 50000 }, () => ['001']) };
  assert.equal(stringifyDelimited(table).text.split('\r\n').length, 50001);
  assert.throws(() => stringifyDelimited({ ...table, rows: [...table.rows, ['001']] }), RangeError);
});

test('exports allow the combined 130-column result independently of import limits', () => {
  const headers = Array.from({ length: 130 }, (_, index) => 'field-' + index);
  const table = { headers, rows: [headers.map(() => '001')] };
  const result = stringifyDelimited(table);
  assert.equal(result.text.split('\r\n')[0].split(',').length, 130);
  assert.equal(result.text.split('\r\n')[1].split(',').length, 130);
  assert.throws(() => stringifyDelimited({ headers: [...headers, 'extra'], rows: [] }), RangeError);
});

test('exports have no 4 MiB import byte cap', () => {
  const cell = 'x'.repeat(MAX_TEXT_BYTES + 1);
  const result = stringifyDelimited({ headers: ['id'], rows: [[cell]] });
  assert.equal(result.text, '"id"\r\n"' + cell + '"');
  assert.equal(result.escapedCells, 0);
});
