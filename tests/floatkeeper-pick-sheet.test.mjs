import assert from 'node:assert/strict';
import test from 'node:test';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';

const threading = [[2, 7], 2, [1, 5], 6, 7, [5, 2], 1];
const tieup = [[7, 2], [2, 5], [], [1]];
const treadling = [[1], [2, 1], [], [3], [4, 2], [2]];
const liftplan = [[7, 2], [7, 2, 5], [], [], [1, 5, 2], [2, 5]];
const firstColor = [11, 22, 33];
const secondColor = [200, 100, 50];

function makeWif({mode = 'tieup', risingShed = true, columns = 7, rows = 6, shafts = 7,
  warpThreading = threading, shaftPicks = liftplan, extraSections = [], program = 'Fixture'} = {}) {
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=' + program],
    ['WEAVING', 'Shafts=' + shafts + '\nTreadles=' + (mode === 'liftplan' ? 0 : tieup.length)
      + '\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + columns + '\nColor=1'],
    ['WEFT', 'Threads=' + rows + '\nColor=2'],
    ['THREADING', Array.from({length: columns}, (_unused, index) => {
      const entry = warpThreading[index % warpThreading.length];
      return (index + 1) + '=' + (Array.isArray(entry) ? entry.join(',') : entry);
    }).join('\n')],
    ['TIEUP', mode === 'liftplan' ? null : tieup.map((entry, index) =>
      (index + 1) + '=' + (entry.join(',') || '0')).join('\n')],
    ['TREADLING', mode === 'liftplan' ? null : Array.from({length: rows}, (_unused, index) =>
      (index + 1) + '=' + (treadling[index % treadling.length].join(',') || '0')).join('\n')],
    ['LIFTPLAN', mode === 'tieup' ? null : Array.from({length: rows}, (_unused, index) =>
      (index + 1) + '=' + (shaftPicks[index % shaftPicks.length].join(',') || '0')).join('\n')],
    ['COLOR PALETTE', 'Entries=3\nRange=0,255'],
    ['COLOR TABLE', '1=11,22,33\n2=200,100,50\n3=0,0,0'],
    ['WARP COLORS', '2=3\n3=99'],
    ['WEFT COLORS', '2=1\n3=99'],
    ...extraSections
  ].filter(([_name, body]) => body !== null);
  sections.splice(1, 0, ['CONTENTS', sections.filter(([name]) => name !== 'WIF')
    .map(([name]) => name + '=yes').join('\n')]);
  return sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n';
}

function readRows(html, kind) {
  const pattern = new RegExp('<tr data-' + kind + '="(\\d+)" data-shafts="([^"]*)" data-color="([^"]*)">([\\s\\S]*?)</tr>', 'gu');
  return [...html.matchAll(pattern)].map(match => ({index: Number(match[1]),
    shafts: match[2] === '' ? [] : match[2].split(',').map(Number), color: match[3], body: match[4]}));
}

function independentCells(warpThreading, affectedPicks, risingShed) {
  const cells = [];
  for (const pick of affectedPicks) {
    for (const entry of warpThreading) {
      const shafts = Array.isArray(entry) ? entry : [entry];
      let affected = false;
      for (const shaft of shafts) if (pick.includes(shaft)) affected = true;
      cells.push(Number(risingShed ? affected : !affected));
    }
  }
  return cells;
}

function independentScan(cells, columns, rows, limit) {
  let longestWarp = 0;
  let longestWeft = 0;
  let violationCount = 0;
  for (const direction of ['warp', 'weft']) {
    const count = direction === 'warp' ? columns : rows;
    const length = direction === 'warp' ? rows : columns;
    for (let line = 0; line < count; line += 1) {
      let previous = null;
      let run = 0;
      const lengths = [];
      for (let position = 0; position < length; position += 1) {
        const cell = cells[direction === 'warp' ? position * columns + line : line * columns + position];
        if (previous !== null && previous !== cell) {
          lengths.push(run);
          run = 0;
        }
        previous = cell;
        run += 1;
      }
      lengths.push(run);
      for (const span of lengths) {
        if (direction === 'warp') longestWarp = Math.max(longestWarp, span);
        else longestWeft = Math.max(longestWeft, span);
        if (span > limit) violationCount += 1;
      }
    }
  }
  return {longestWarp, longestWeft, violationCount};
}

test('pick-sheet retains original affected IDs, OR threading, empty picks, colors and rising/sinking semantics across all WIF modes', () => {
  const expectedWarpColors = [firstColor, [0, 0, 0], null, firstColor, firstColor, firstColor, firstColor];
  const expectedWeftColors = [secondColor, firstColor, null, secondColor, secondColor, secondColor];
  for (const mode of ['tieup', 'liftplan', 'both']) {
    for (const risingShed of [true, false]) {
      const source = makeWif({mode, risingShed});
      const sheet = createPickSheet(source, 2);
      const expectedPicks = mode === 'tieup' ? treadling.map(pick =>
        [...new Set(pick.flatMap(treadle => tieup[treadle - 1]))].sort((left, right) => left - right)) : liftplan;
      assert.equal(typeof sheet.then, 'undefined');
      assert.deepEqual({columns: sheet.columns, rows: sheet.rows, shafts: sheet.shafts, risingShed: sheet.risingShed, mode: sheet.mode},
        {columns: 7, rows: 6, shafts: 7, risingShed, mode});
      assert.deepEqual(sheet.picks, expectedPicks);
      assert.deepEqual(sheet.threading, threading);
      assert.deepEqual(sheet.colors.warp, expectedWarpColors);
      assert.deepEqual(sheet.colors.weft, expectedWeftColors);
      const pickRows = readRows(sheet.html, 'pick');
      const endRows = readRows(sheet.html, 'end');
      assert.deepEqual(pickRows.map(row => row.index), [1, 2, 3, 4, 5, 6]);
      assert.deepEqual(endRows.map(row => row.index), [1, 2, 3, 4, 5, 6, 7]);
      assert.deepEqual(pickRows.map(row => row.shafts), expectedPicks);
      assert.deepEqual(endRows.map(row => row.shafts), threading.map(entry => Array.isArray(entry) ? entry : [entry]));
      assert.deepEqual(pickRows.map(row => row.color), expectedWeftColors.map(color => color?.join(',') ?? 'unknown'));
      assert.deepEqual(endRows.map(row => row.color), expectedWarpColors.map(color => color?.join(',') ?? 'unknown'));
      const expectedCells = independentCells(threading, expectedPicks, risingShed);
      assert.deepEqual(independentCells(endRows.map(row => row.shafts), pickRows.map(row => row.shafts), risingShed), expectedCells);
      const expectedAnalysis = independentScan(expectedCells, 7, 6, 2);
      assert.deepEqual({longestWarp: sheet.analysis.longestWarp, longestWeft: sheet.analysis.longestWeft,
        violationCount: sheet.analysis.violationCount}, expectedAnalysis);
      assert.equal(sheet.analysis.periodic, false);
      assert.equal(sheet.analysis.limit, 2);
      assert.ok(sheet.html.includes('超长段 ' + expectedAnalysis.violationCount));
      assert.ok(sheet.html.includes('经向 max ' + expectedAnalysis.longestWarp + ' · 纬向 max ' + expectedAnalysis.longestWeft));
      const action = risingShed ? '抬起' : '沉下';
      assert.ok(sheet.html.includes(action + '综片（原编号）'));
      assert.ok(pickRows[2].body.includes('空动作（无' + action + '综片）'));
      assert.ok(pickRows[3].body.includes('空动作（无' + action + '综片）'));
      assert.ok(pickRows[2].body.includes('未知'));
      assert.ok(endRows[1].body.includes('#000000'));
      assert.match(sheet.html, /原编号（1-based，从 1 起）/u);
      assert.match(sheet.html, /无上下或左右翻转/u);
      assert.match(sheet.html, /不保证已消除浮线，也不构成织机适配/u);
      assert.match(sheet.html, /文件不记录或保存阅读进度/u);
      assert.doesNotMatch(sheet.html, /<input\b|role="checkbox"/iu);
      if (!risingShed) assert.ok(sheet.html.includes('所列综片沉下，不是抬起列表。'));
    }
  }
});

test('pick-sheet covers 129+, cross-block and final 512 picks/ends with bounded complete numeric output', () => {
  for (const [rows, columns, shafts] of [[129, 65, 40], [145, 33, 40], [512, 512, 512]]) {
    const allShafts = Array.from({length: shafts}, (_unused, index) => index + 1);
    const warpThreading = rows === 512 ? [allShafts] : [[1, 33, shafts], 17];
    const shaftPicks = rows === 512 ? [allShafts] : [[shafts, 33, 1], [], [17]];
    const sheet = createPickSheet(makeWif({mode: 'liftplan', rows, columns, shafts, warpThreading, shaftPicks}));
    assert.equal(sheet.rows, rows);
    assert.equal(sheet.columns, columns);
    assert.equal(sheet.shafts, shafts);
    assert.equal(sheet.analysis.limit, 3);
    const pickRows = readRows(sheet.html, 'pick');
    const endRows = readRows(sheet.html, 'end');
    assert.equal((sheet.html.match(/data-pick=/gu) ?? []).length, rows);
    assert.equal((sheet.html.match(/data-end=/gu) ?? []).length, columns);
    assert.deepEqual(pickRows.map(row => row.index), Array.from({length: rows}, (_unused, index) => index + 1));
    assert.deepEqual(endRows.map(row => row.index), Array.from({length: columns}, (_unused, index) => index + 1));
    assert.deepEqual(pickRows.map(row => row.shafts), Array.from({length: rows}, (_unused, index) => shaftPicks[index % shaftPicks.length]));
    assert.deepEqual(endRows.map(row => row.shafts), Array.from({length: columns}, (_unused, index) => {
      const entry = warpThreading[index % warpThreading.length];
      return Array.isArray(entry) ? entry : [entry];
    }));
    const blocks = [...sheet.html.matchAll(/<section class="sheet" data-kind="(picks|threading)" data-from="(\d+)" data-to="(\d+)">([\s\S]*?)<\/section>/gu)];
    assert.equal(blocks.length, Math.ceil(rows / 24) + Math.ceil(columns / 32));
    for (const block of blocks) {
      const kind = block[1] === 'picks' ? 'pick' : 'end';
      const first = Number(block[2]);
      const last = Number(block[3]);
      const span = kind === 'pick' ? 24 : 32;
      assert.ok(last - first < span);
      assert.equal((first - 1) % span, 0);
      assert.ok(block[4].includes('第 ' + first + '–' + last + (kind === 'pick' ? ' 梭' : ' 经')));
      assert.deepEqual(readRows(block[4], kind).map(row => row.index),
        Array.from({length: last - first + 1}, (_unused, index) => first + index));
      if (kind === 'pick') assert.ok(block[4].includes('抬起综片（原编号）'));
    }
    for (const index of [24, 25, 128, 129, 144, 145, 504, 512].filter(index => index <= rows)) {
      assert.equal(pickRows[index - 1].index, index);
      assert.deepEqual(pickRows[index - 1].shafts, shaftPicks[(index - 1) % shaftPicks.length]);
    }
    assert.ok(pickRows.at(-1).body.includes(shaftPicks[(rows - 1) % shaftPicks.length].join(', ')));
    assert.ok(endRows.at(-1).body.includes((Array.isArray(warpThreading[(columns - 1) % warpThreading.length])
      ? warpThreading[(columns - 1) % warpThreading.length] : [warpThreading[(columns - 1) % warpThreading.length]]).join(', ')));
    assert.doesNotMatch(sheet.html, /<td>\s*<span class="shaft-grid"/u);
    assert.ok(Buffer.byteLength(sheet.html) < 8 * 1024 * 1024);
    assert.match(sheet.html, /@page \{ size: A4 portrait/u);
    assert.match(sheet.html, /thead \{ display: table-header-group/u);
    assert.match(sheet.html, /密集数字表可自然续页/u);
  }
});

test('pick-sheet is offline, script-free and excludes source metadata including malicious text and color warnings', () => {
  const secret = 'private-person-secret';
  const injection = '<script>alert("' + secret + '")</script><img src="https://example.invalid/secret" onerror="alert(1)">';
  const source = makeWif({program: injection, extraSections: [
    ['TEXT', 'Author=' + secret + '\nTitle=C:\\Users\\Private\\original-secret.wif\nAddress=private@example.invalid'],
    ['NOTES', '1=' + injection],
  ]}).replace('[COLOR TABLE]\n', '[COLOR TABLE]\n' + secret + '=1,2,3\n');
  const sheet = createPickSheet(source);
  assert.equal(sheet.picks.length, 6);
  assert.doesNotMatch(JSON.stringify(sheet), /private-person-secret|original-secret|private@example|example\.invalid|C:\\Users/iu);
  assert.doesNotMatch(sheet.html, /<(?:script|link|iframe|img|object|embed|form|input|button|textarea|select|base)\b/iu);
  assert.doesNotMatch(sheet.html, /\s(?:src|srcset|href|action|on[a-z]+)\s*=/iu);
  assert.doesNotMatch(sheet.html, /@import\b|url\s*\(|javascript:/iu);
  assert.doesNotMatch(sheet.html, /\[THREADING\]|\[LIFTPLAN\]|\[WIF\]/u);
  assert.match(sheet.html, /Content-Security-Policy/u);
  assert.match(sheet.html, /default-src 'none'/u);
  assert.match(sheet.html, /<style>[\s\S]*<\/style>/u);
});

test('pick-sheet rejects invalid F and invalid/inconsistent full WIF instead of dropping rows or guessing', () => {
  const source = makeWif();
  for (const limit of [0, -1, 65, Number.MAX_SAFE_INTEGER, 2.5, '3', NaN, Infinity, null, true, {}, []]) {
    assert.throws(() => createPickSheet(source, limit), /F 必须为 1–64 的整数/u);
  }
  assert.equal(createPickSheet(source, 1).analysis.limit, 1);
  assert.equal(createPickSheet(source, 64).analysis.limit, 64);
  for (const invalid of [null, undefined, {}, [], 1, '', '[WIF]\nVersion=1.1',
    source.replace('[THREADING]\n1=2,7\n', '[THREADING]\n'),
    makeWif({mode: 'both'}).replace('[LIFTPLAN]\n1=7,2\n', '[LIFTPLAN]\n1=5\n'),
    makeWif({rows: 513}), source.replace('Rising Shed=yes', 'Rising Shed=guess')]) {
    assert.throws(() => createPickSheet(invalid));
  }
});
