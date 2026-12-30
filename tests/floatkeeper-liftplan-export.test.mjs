import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {convertToLiftplan} from '../public/floatkeeper/liftplan-export.mjs';
import {parseWholeWif, WHOLE_WIF_LIMITS} from '../public/floatkeeper/whole-wif.mjs';

const threading = [2, 8, [5, 2], 8, 5];
const expected = [[2, 12], [2, 8, 12], [2, 5, 12], [], [], [], []];

function makeWif({mode = 'tieup', risingShed = true, ending = '\n', dense = false, rows = 7, columns = 5} = {}) {
  const contents = ['WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TEXT=yes', 'NOTES=yes',
    'COLOR PALETTE=yes', 'COLOR TABLE=yes', 'WARP COLORS=yes', 'WEFT COLORS=yes',
    'WARP THICKNESS=yes', 'WEFT SPACING=yes', 'WARP SYMBOL PALETTE=yes', 'WARP SYMBOL TABLE=yes'];
  if (mode !== 'liftplan') contents.push('TIEUP=yes', 'TREADLING=yes');
  if (mode !== 'tieup') contents.push('LIFTPLAN=yes');
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=Treadles=99\nSource Version=9\nDate=April 20, 1997'],
    ['CONTENTS', contents.join('\n')],
    ['WEAVING', 'Shafts=12\nTreadles=' + (mode === 'liftplan' ? '0' : '5')
      + '\nRising Shed=' + (risingShed ? 'yes' : 'off') + '\nProfile=no'],
    ['WARP', 'Threads=' + columns + '\nUnits=Inches\nSpacing=0.007\nThickness=0.003\nColor=1'],
    ['WEFT', 'Threads=' + rows + '\nUnits=Centimeters\nSpacing=0.008\nColor=2'],
    ['TEXT', 'Title=Treadles=88\nAuthor=Treadling=1; this is author text, not a declaration'],
    ['NOTES', '1=WIF Version 1.2\n2=Treadles=123\n3=[TIEUP] and [TREADLING] are notes\n4='],
    ['COLOR PALETTE', 'Entries=2\nRange=0,65535'],
    ['COLOR TABLE', '1=12,34,56\n2=64000,12345,0'],
    ['WARP COLORS', '1=2\n3=1'],
    ['WEFT COLORS', '2=1'],
    ['WARP THICKNESS', '1=0.004'],
    ['WEFT SPACING', '2=0.009'],
    ['WARP SYMBOL PALETTE', 'Entries=1'],
    ['WARP SYMBOL TABLE', "1='X'"],
    ['THREADING', Array.from({length: columns}, (_unused, column) => {
      const entry = threading[column % threading.length];
      return (column + 1) + '=' + (Array.isArray(entry) ? entry.join(',') : entry);
    }).join('\n')]
  ];
  if (mode !== 'liftplan') sections.push(
    ['TIEUP', '1=12,2\n2=8,2\n3=5,2\n4=0'],
    ['TREADLING', '1=1\n2=1,2\n3=3,1\n4=0\n6=4\n7=5']);
  if (mode !== 'tieup') sections.push(['LIFTPLAN', Array.from({length: rows}, (_unused, row) => {
    const pick = expected[row % expected.length];
    return dense || pick.length ? (row + 1) + '=' + (pick.length ? [...pick].reverse().join(',') : '0') : null;
  }).filter(line => line !== null).join('\n')]);
  return (sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n\n') + '\n').replaceAll('\n', ending);
}

function shaftSets(picks) {
  return picks.map(pick => [...pick].sort((left, right) => left - right));
}

function withoutMechanicalLines(source) {
  let section = '';
  return [...source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)].filter(match => {
    if (!match[0]) return false;
    const content = match[1].trim();
    const header = /^\[([^\]]+)\]/u.exec(content);
    if (header) section = header[1].trim().toUpperCase();
    if (['TIEUP', 'TREADLING', 'LIFTPLAN'].includes(section)) {
      return !header && (!content || content.startsWith(';'));
    }
    if (section === 'CONTENTS' && /^(?:TIEUP|TREADLING|LIFTPLAN)\s*=/iu.test(content)) return false;
    return !(section === 'WEAVING' && /^TREADLES\s*=/iu.test(content));
  }).map(match => match[0]).join('');
}

test('exports original shaft sets with no relabeling, for both shed orientations', () => {
  for (const risingShed of [true, false]) {
    const source = makeWif({risingShed});
    const before = parseWholeWif(source);
    const result = convertToLiftplan(source);
    const after = parseWholeWif(result.source);
    assert.deepEqual(Object.keys(result).sort(), ['columns', 'emptyPicks', 'risingShed', 'rows', 'shafts', 'source']);
    assert.deepEqual({...result, source: null}, {source: null, columns: 5, rows: 7, shafts: 12, risingShed, emptyPicks: 4});
    assert.deepEqual(after.effectiveLiftplan, expected);
    assert.deepEqual(after.threading, threading);
    assert.deepEqual(after.cells, before.cells);
    assert.deepEqual(after.source, before.source);
    assert.equal(after.mode, 'liftplan');
    assert.equal(after.treadles, 0);
    assert.equal(after.tieup, null);
    assert.equal(after.treadling, null);
    assert.equal(after.warnings.length, 0);
    assert.match(result.source, /\n1=2,12\n2=2,8,12\n3=2,5,12\n4=0\n5=0\n6=0\n7=0\n$/u);
    assert.equal(convertToLiftplan(result.source).source, result.source);
  }
});

test('sparse treadling and tie-up defaults stay explicit empty actions without a fictional shaft', () => {
  const output = convertToLiftplan(makeWif({risingShed: false}));
  const parsed = parseWholeWif(output.source);
  assert.equal(output.emptyPicks, 4);
  assert.deepEqual(parsed.liftplan.slice(3), [[], [], [], []]);
  assert.deepEqual(parsed.cells.slice(3 * parsed.columns), Array(4 * parsed.columns).fill(1));
  assert.equal(parsed.shafts, 12);
  for (const row of [4, 5, 6, 7]) assert.ok(output.source.includes('\n' + row + '=0\n'));
});

test('consistent dual input becomes one enabled liftplan, preserving existing list order and comments', () => {
  const source = makeWif({mode: 'both'}).replace('1=12,2\n2=12,8,2', '1=12,2 ; keep shaft order\n2=12,8,2');
  const output = convertToLiftplan(source).source;
  assert.deepEqual(shaftSets(parseWholeWif(output).effectiveLiftplan), expected);
  assert.equal(parseWholeWif(output).mode, 'liftplan');
  assert.match(output, /1=12,2 ; keep shaft order/u);
  assert.doesNotMatch(output, /^\s*\[(?:TIEUP|TREADLING)\]/gmiu);
  assert.doesNotMatch(output, /^(?:TIEUP|TREADLING)=/gmiu);
  assert.equal((output.match(/^\[LIFTPLAN\]/gmu) ?? []).length, 1);
  assert.equal((output.match(/^LIFTPLAN=yes/gmu) ?? []).length, 1);
});

test('rejects contradictory dual sets even when the differing shaft has no threaded ends', () => {
  const tieup = parseWholeWif(makeWif());
  const native = makeWif({mode: 'liftplan'}).replace('1=12,2', '1=2');
  assert.deepEqual(parseWholeWif(native).cells, tieup.cells);
  assert.throws(() => convertToLiftplan(makeWif({mode: 'both'}).replace('1=12,2\n2=12,8,2',
    '1=2\n2=12,8,2')), /不一致/u);
});

test('overwrites a disabled stale liftplan and removes disabled obsolete sections and references', () => {
  const source = makeWif().replace('TIEUP=yes', 'LIFTPLAN=off\nTIEUP=yes') + '\n[LIFTPLAN]\n1=8\n4=12\n';
  const output = convertToLiftplan(source).source;
  assert.deepEqual(parseWholeWif(output).effectiveLiftplan, expected);
  assert.match(output, /^LIFTPLAN=yes$/mu);
  const native = makeWif({mode: 'liftplan', dense: true}).replace('LIFTPLAN=yes',
    'LIFTPLAN=yes\nTIEUP=no\nTREADLING=off') + '\n[TIEUP]\n1=99999\n[TREADLING]\n1=99999\n';
  const converted = convertToLiftplan(native).source;
  assert.equal(parseWholeWif(converted).mode, 'liftplan');
  assert.doesNotMatch(converted, /^\s*\[(?:TIEUP|TREADLING)\]/gmiu);
  assert.doesNotMatch(converted, /^(?:TIEUP|TREADLING)=/gmiu);
});

test('preserves metadata, yarn sections, BOM, mixed newlines and non-mechanical comments byte for byte', () => {
  const source = '\uFEFF' + makeWif({ending: '\r\n'}).replace('Version=1.1\r\n', 'Version=1.1\n')
    .replace('[WARP]\r\n', '[WARP]\r')
    .replace('Treadles=5\r\n', '  tReAdLeS \t= 005 \t; mechanical count\r\n')
    .replace('[TIEUP]\r\n', '[TIEUP]\r\n; preserve this source comment\n')
    .replace('Rising Shed=yes\r\n', 'Rising Shed=ON ; keep orientation\r\n');
  const output = convertToLiftplan(source).source;
  assert.deepEqual(Buffer.from(withoutMechanicalLines(output)), Buffer.from(withoutMechanicalLines(source)));
  assert.ok(output.startsWith('\uFEFF'));
  assert.match(output, /  tReAdLeS \t= 0 \t; mechanical count\r\n/u);
  assert.ok(output.includes('Rising Shed=ON ; keep orientation\r\n'));
  assert.ok(output.includes('[LIFTPLAN]\r\n1=2,12\r\n'));
  assert.ok(output.includes('Author=Treadling=1; this is author text, not a declaration'));
});

test('clean native liftplans are exactly idempotent including BOM and an unterminated final line', () => {
  for (const risingShed of [true, false]) {
    const source = '\uFEFF' + makeWif({mode: 'liftplan', risingShed, dense: true, ending: '\r\n'})
      .replace('Version=1.1\r\n', 'Version=1.1\n').trimEnd();
    const result = convertToLiftplan(source);
    assert.equal(result.source, source);
    assert.equal(result.emptyPicks, 4);
  }
});

test('fills a sparse native liftplan at EOF and preserves a missing terminal newline', () => {
  const source = makeWif({mode: 'liftplan'}).trimEnd();
  const output = convertToLiftplan(source).source;
  assert.deepEqual(shaftSets(parseWholeWif(output).effectiveLiftplan), expected);
  assert.equal(output.endsWith('7=0'), true);
  assert.equal(parseWholeWif(output).warnings.length, 0);
});

test('handles CONTENTS last without a terminal newline when both new declarations share EOF', () => {
  const source = makeWif();
  const start = source.indexOf('[CONTENTS]');
  const end = source.indexOf('[WEAVING]');
  const reordered = source.slice(0, start) + source.slice(end) + source.slice(start, end).trimEnd();
  const output = convertToLiftplan(reordered).source;
  assert.deepEqual(parseWholeWif(output).effectiveLiftplan, expected);
  assert.ok(output.includes('LIFTPLAN=yes\n[LIFTPLAN]\n'));
  assert.equal(output.endsWith('7=0'), true);
});

test('rejects declared auxiliary treadle metadata while leaving author and numbered notes as text', () => {
  for (const field of ['Treadles', 'Treadle Colors', 'TreadleSymbols', 'Treadling', 'Tie-Up']) {
    const source = makeWif().replace('[WARP]\n', '[WARP]\n' + field + '=1\n');
    assert.doesNotThrow(() => parseWholeWif(source));
    assert.throws(() => convertToLiftplan(source), /非标准踏板元数据/u);
  }
  assert.doesNotThrow(() => convertToLiftplan(makeWif()));
  for (const section of ['TREADLE COLORS', 'TREADLE SYMBOLS', 'PRIVATE FIXTURE']) {
    assert.throws(() => convertToLiftplan(makeWif() + '[' + section + ']\n1=1\n'), /未知 WIF 节/u);
  }
  assert.throws(() => convertToLiftplan(makeWif().replace('TIEUP=yes', 'TIEUP=yes\nLIFTPLAN=no')
    + '[LIFTPLAN]\nAuthor=unrecognized auxiliary data\n'), /非标准字段/u);
});

test('inherits the parser version and dimension boundary and never guesses missing orientation', () => {
  const maximum = makeWif({mode: 'liftplan', rows: WHOLE_WIF_LIMITS.dimension, columns: WHOLE_WIF_LIMITS.dimension});
  const result = convertToLiftplan(maximum);
  assert.equal(result.columns, 1024);
  assert.equal(result.rows, 1024);
  assert.equal(parseWholeWif(result.source).cells.length, 1024 * 1024);
  assert.throws(() => convertToLiftplan(makeWif().replace('Version=1.1', 'Version=1.2')), /Version=1.1/u);
  assert.throws(() => convertToLiftplan(makeWif({mode: 'liftplan', rows: 1025})), /1024/u);
  assert.throws(() => convertToLiftplan(makeWif({mode: 'liftplan', columns: 1025})), /1024/u);
  assert.throws(() => convertToLiftplan(makeWif().replace('Rising Shed=yes\n', '')), /Rising Shed/u);
  assert.throws(() => convertToLiftplan(null), TypeError);
});

test('preserves expanded exports above the old 512 KiB limit within the parser 8 MiB cap', () => {
  const source = makeWif({mode: 'tieup', rows: 512}).replace('[NOTES]\n',
    '[NOTES]\n' + '5=' + 'x'.repeat(510 * 1024) + '\n');
  assert.ok(new TextEncoder().encode(source).byteLength < 512 * 1024);
  const converted = convertToLiftplan(source);
  assert.ok(new TextEncoder().encode(converted.source).byteLength > 512 * 1024);
  assert.equal(converted.rows, 512);
  assert.doesNotMatch(converted.source, /^\[TREADLING\]/mu);
  assert.ok(converted.source.includes('x'.repeat(510 * 1024)));
});

test('replays ignored local Bronson sources read-only when available', context => {
  const paths = ['bronson-original.wif', 'bronson-revised.wif']
    .map(name => new URL('../artifacts/local/' + name, import.meta.url));
  if (paths.some(path => !existsSync(path))) {
    context.skip('真实 WIF 只在本机忽略目录中读取，不随测试提交。');
    return;
  }
  for (const path of paths) {
    const source = readFileSync(path, 'utf8');
    const original = parseWholeWif(source);
    const result = convertToLiftplan(source);
    const parsed = parseWholeWif(result.source);
    assert.deepEqual(parsed.cells, original.cells);
    assert.deepEqual(shaftSets(parsed.effectiveLiftplan), shaftSets(original.effectiveLiftplan));
    assert.deepEqual(parsed.threading, original.threading);
    assert.deepEqual([result.columns, result.rows, result.shafts], [original.columns, original.rows, original.shafts]);
    assert.deepEqual(Buffer.from(withoutMechanicalLines(result.source)), Buffer.from(withoutMechanicalLines(source)));
    assert.equal(readFileSync(path, 'utf8'), source);
  }
});
