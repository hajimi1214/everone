import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createPickSheet, createTreadlePickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {knownDraftAttribution} from '../public/floatkeeper/sample-attribution.mjs';

const threading = [[2, 7], 2, [1, 5], 6, 7, [5, 2], 1];
const tieup = [[7, 2], [2, 5], [], [1]];
const treadling = [[1], [2, 1], [], [3], [4, 2], [2]];
const liftplan = [[7, 2], [7, 2, 5], [], [], [1, 5, 2], [2, 5]];
const firstColor = [11, 22, 33];
const secondColor = [200, 100, 50];
const sampleNotes = [
  '1=Design parameters by Elizabeth Pankratz (2022).',
  '2=Source: https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/draftmaker.py',
  '3=License: CC BY 4.0 https://creativecommons.org/licenses/by/4.0/',
  '4=Adaptation: EVERDAY Lab encoded the published zero-based parameters as a rising-shed WIF; no design parameters changed.',
  '5=Attribution notice retained for derived copies; edited drafts may differ from the published parameters.'
].join('\n');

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
  const pattern = new RegExp('<tr data-' + kind + '="(\\d+)" data-shafts="([^"]*)" data-color="([^"]*)"'
    + '(?: data-positions="([^"]*)")?>([\\s\\S]*?)</tr>', 'gu');
  return [...html.matchAll(pattern)].map(match => ({index: Number(match[1]),
    shafts: match[2] === '' ? [] : match[2].split(',').map(Number), color: match[3],
    positions: match[4] === undefined ? null : match[4] === '' ? [] : match[4].split(',').map(Number), body: match[5]}));
}

function readMapping(html) {
  return [...html.matchAll(/<tr data-machine-position="(\d+)" data-wif-shaft="(\d+)"><th scope="row">(\d+)<\/th><td class="numbers">(\d+)<\/td><\/tr>/gu)]
    .map(match => ({position: Number(match[1]), shaft: Number(match[2]),
      displayedPosition: Number(match[3]), displayedShaft: Number(match[4])}));
}

function readGrid(body) {
  const grid = /<span class="shaft-grid" aria-hidden="true">((?:<span>[^<]*<\/span>)+)<\/span>/u.exec(body);
  return grid ? [...grid[1].matchAll(/<span>([^<]*)<\/span>/gu)].map(match => match[1]) : null;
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

test('pick-sheet exposes detached original treadling without remapping pedals or inventing liftplan actions', () => {
  for (const mode of ['tieup', 'both', 'liftplan']) {
    const source = makeWif({mode});
    const sheet = createPickSheet(source);
    const mapped = createPickSheet(source, 3, {shaftOrder: [7, 6, 5, 4, 3, 2, 1]});
    assert.equal(sheet.treadles, mode === 'liftplan' ? 0 : 4);
    assert.equal(mapped.treadles, sheet.treadles);
    if (mode === 'liftplan') {
      assert.equal(sheet.treadling, null);
      assert.equal(mapped.treadling, null);
      continue;
    }
    assert.deepEqual(sheet.treadling, treadling);
    assert.deepEqual(mapped.treadling, treadling);
    assert.notEqual(sheet.treadling, mapped.treadling);
    for (const [row, pick] of sheet.treadling.entries()) {
      assert.notEqual(pick, treadling[row]);
      assert.notEqual(pick, mapped.treadling[row]);
      assert.notEqual(pick, sheet.picks[row]);
    }
    const originalPicks = structuredClone(sheet.picks);
    sheet.treadling[1][0] = 99;
    sheet.treadling[2].push(4);
    assert.deepEqual(mapped.treadling, treadling);
    assert.deepEqual(sheet.picks, originalPicks);
    assert.deepEqual(createPickSheet(source).treadling, treadling);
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

test('known draft attribution requires all five exact NOTES declarations and returns only a fixed safe record', () => {
  const source = makeWif({extraSections: [['NOTES', sampleNotes + '\n6=private-attribution-secret']]});
  const expected = {
    id: 'elizabeth-pankratz-herringbone',
    author: 'Elizabeth Pankratz',
    year: 2022,
    sourceUrl: 'https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/draftmaker.py',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    adaptation: 'EVERDAY Lab encoded the published zero-based parameters as a rising-shed WIF; no design parameters changed.',
    notice: 'Attribution notice retained for derived copies; edited drafts may differ from the published parameters.'
  };
  const record = knownDraftAttribution(source);
  assert.deepEqual(record, expected);
  assert.equal(Object.isFrozen(record), true);
  for (const ending of ['\n', '\r\n', '\r']) {
    const formatted = String.fromCharCode(0xfeff) + source.replace('[NOTES]', '[ notes ] ; public notice')
      .replace(/^(\d+)=/gmu, '  0$1 = ').replaceAll('\n', ending);
    assert.deepEqual(knownDraftAttribution(formatted), expected);
  }
  for (const declaration of sampleNotes.split('\n')) {
    assert.equal(knownDraftAttribution(source.replace(declaration + '\n', '')), null);
    assert.equal(knownDraftAttribution(source.replace(declaration, declaration + ' private-attribution-secret')), null);
  }
  for (const invalid of [null, undefined, {}, [], 1, '', makeWif(),
    makeWif({extraSections: [['TEXT', sampleNotes]]}),
    makeWif({extraSections: [['NOTES', sampleNotes.split('\n').map(line => ';' + line).join('\n')]]}),
    source.replace('[NOTES]\n', '[NOTES]\n01=Design parameters by Elizabeth Pankratz (2022).\n'),
    source + '[NOTES]\n' + sampleNotes + '\n']) {
    assert.equal(knownDraftAttribution(invalid), null);
  }
});

test('pick-sheet retains known public sample attribution for edited copies without exposing unrelated metadata', () => {
  const secret = 'private-attribution-secret';
  const injection = '<script>alert("' + secret + '")</script><img src="https://example.invalid/secret">';
  const original = makeWif({program: injection, extraSections: [
    ['TEXT', 'Author=' + secret + '\nTitle=C:\\Users\\Private\\original-secret.wif'],
    ['NOTES', sampleNotes + '\n6=' + injection + '\n7=private@example.invalid']
  ]});
  const edited = original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  for (const source of [original, edited]) {
    const sheet = createPickSheet(source, 2);
    const unmarked = createPickSheet(source.replace('1=Design parameters by Elizabeth Pankratz (2022).', '1=unrecognized draft'), 2);
    const notice = /<aside class="instructions" aria-label="公开样稿署名"[^>]*>[\s\S]*?<\/aside>/gu;
    assert.equal([...sheet.html.matchAll(notice)].length, 1);
    assert.equal(sheet.html.replace(notice, ''), unmarked.html);
    assert.deepEqual(readRows(sheet.html, 'pick'), readRows(unmarked.html, 'pick'));
    assert.deepEqual(readRows(sheet.html, 'end'), readRows(unmarked.html, 'end'));
    assert.match(sheet.html, /Design parameters by Elizabeth Pankratz \(2022\)\./u);
    assert.ok(sheet.html.includes('<a href="' + knownDraftAttribution(source).sourceUrl + '">'));
    assert.ok(sheet.html.includes('<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>'));
    assert.match(sheet.html, /初次 WIF 编码 \/ Adaptation: EVERDAY Lab encoded the published zero-based parameters as a rising-shed WIF; no design parameters changed\./u);
    assert.match(sheet.html, /Attribution notice retained for derived copies; edited drafts may differ from the published parameters\./u);
    assert.doesNotMatch(JSON.stringify(sheet), /private-attribution-secret|original-secret|private@example|example\.invalid|C:\\Users/iu);
    assert.doesNotMatch(sheet.html, /<(?:script|link|iframe|img|object|embed|form|input|button|textarea|select|base)\b/iu);
    assert.doesNotMatch(sheet.html, /\s(?:src|srcset|action|on[a-z]+)\s*=/iu);
    assert.match(sheet.html, /default-src 'none'/u);
  }
  assert.equal(createPickSheet(original.replace('1=Design parameters by Elizabeth Pankratz (2022).', '1=unrecognized draft'), 2).html,
    createPickSheet(makeWif(), 2).html);
  assert.notDeepEqual(createPickSheet(original, 2).picks, createPickSheet(edited, 2).picks);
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
    makeWif({rows: 1025}), source.replace('Rising Shed=yes', 'Rising Shed=guess')]) {
    assert.throws(() => createPickSheet(invalid));
  }
});

test('treadle pick sheet prints the exported tie-up, concurrent pedal pairs, original threading and exact pick sets', () => {
  const source = makeWif();
  const sheet = createTreadlePickSheet(source, {maxTreadles: 4, maxPressed: 2}, 2);
  assert.equal(sheet.columns, 7);
  assert.equal(sheet.rows, 6);
  assert.equal(sheet.treadles, 4);
  assert.equal(sheet.mode, 'tieup');
  assert.equal(sheet.maxPressed, 2);
  assert.deepEqual(sheet.tieup, tieup.map(pick => [...pick]));
  assert.deepEqual(sheet.treadling, treadling.map(pick => [...pick]));
  assert.deepEqual(sheet.picks.map(pick => [...pick].sort((left, right) => left - right)),
    liftplan.map(pick => [...pick].sort((left, right) => left - right)));
  assert.deepEqual(sheet.threading, threading);
  assert.match(sheet.html, /踏板系综对照/u);
  assert.match(sheet.html, /同时踩两踏是配置假设/u);
  assert.match(sheet.html, /完整原 WIF 穿综/u);
  assert.match(sheet.html, /<tr data-pick="2" data-treadles="2,1" data-shafts="2,5,7"/u);
  assert.match(sheet.html, /<tr data-pick="3" data-treadles="" data-shafts=""/u);
  assert.equal((sheet.html.match(/<tr data-treadle=/gu) ?? []).length, tieup.length);
  assert.equal((sheet.html.match(/<tr data-pick=/gu) ?? []).length, treadling.length);
  assert.equal((sheet.html.match(/<tr data-end=/gu) ?? []).length, threading.length);
  assert.match(sheet.html, /default-src 'none'/u);
  assert.doesNotMatch(sheet.html, /<(?:script|link|iframe|img|object|embed|form|input|button|textarea|select|base)\b/iu);
  assert.doesNotMatch(sheet.html, /\s(?:src|srcset|action|on[a-z]+)\s*=/iu);
});

test('treadle pick sheet refuses liftplan-only, invalid concurrent limits and actions beyond the stated limit', () => {
  const source = makeWif();
  for (const maxPressed of [0, 3, 1.5, '2', null]) {
    assert.throws(() => createTreadlePickSheet(source, {maxTreadles: 4, maxPressed}), /1 或 2 踏/u);
  }
  assert.throws(() => createTreadlePickSheet(makeWif({mode: 'liftplan'}), {maxTreadles: 4, maxPressed: 2}), /TIEUP/u);
  assert.throws(() => createTreadlePickSheet(source, {maxTreadles: 4, maxPressed: 1}), /超过本次声明/u);
  assert.throws(() => createTreadlePickSheet(source, {maxTreadles: 3, maxPressed: 2}), /超过本次声明/u);
  assert.throws(() => createTreadlePickSheet(source, {maxTreadles: 4, maxPressed: 2}, 0), /F 必须为 1–64/u);
});

test('treadle pick sheet treats equivalent shaft sets as equal despite source order', () => {
  const unordered = liftplan.map(pick => [...pick].reverse());
  const source = makeWif({mode: 'both', shaftPicks: unordered});
  const sheet = createTreadlePickSheet(source, {maxTreadles: tieup.length, maxPressed: 2});
  assert.deepEqual(sheet.picks.map(pick => [...pick].sort((left, right) => left - right)),
    unordered.map(pick => [...pick].sort((left, right) => left - right)));
});

test('user-declared reverse shaft order maps digits, marks and threading while original WIF IDs reconstruct every crossing', () => {
  const shaftOrder = Object.freeze([7, 6, 5, 4, 3, 2, 1]);
  const expectedPicks = [[1, 6], [1, 3, 6], [], [], [3, 6, 7], [3, 6]];
  const expectedThreading = [[1, 6], 6, [3, 7], 2, 1, [3, 6], 7];
  for (const mode of ['tieup', 'liftplan', 'both']) {
    for (const risingShed of [true, false]) {
      const source = makeWif({mode, risingShed});
      const original = createPickSheet(source, 2);
      const sheet = createPickSheet(source, 2, Object.freeze({shaftOrder}));
      assert.deepEqual(sheet.machineOrder, shaftOrder);
      assert.deepEqual(sheet.picks, original.picks);
      assert.deepEqual(sheet.threading, threading);
      assert.deepEqual(sheet.mappedPicks, expectedPicks);
      assert.deepEqual(sheet.mappedThreading, expectedThreading);
      assert.deepEqual(sheet.analysis, original.analysis);
      assert.deepEqual(sheet.colors, original.colors);
      const pickRows = readRows(sheet.html, 'pick');
      const endRows = readRows(sheet.html, 'end');
      assert.deepEqual(pickRows.map(row => row.index), [1, 2, 3, 4, 5, 6]);
      assert.deepEqual(pickRows.map(row => row.shafts), original.picks);
      assert.deepEqual(pickRows.map(row => row.positions), expectedPicks);
      assert.deepEqual(endRows.map(row => row.shafts), threading.map(entry => Array.isArray(entry) ? entry : [entry]));
      assert.deepEqual(endRows.map(row => row.positions), expectedThreading.map(entry => Array.isArray(entry) ? entry : [entry]));
      for (const row of [...pickRows, ...endRows]) {
        assert.deepEqual(row.positions.map(position => sheet.machineOrder[position - 1]).sort((left, right) => left - right),
          [...row.shafts].sort((left, right) => left - right));
        if (row.positions.length) assert.ok(row.body.includes('<td class="numbers">' + row.positions.join(', ') + '</td>'));
      }
      const action = risingShed ? '抬起' : '沉下';
      assert.ok(sheet.html.includes(action + '综位（机台物理位置）'));
      assert.match(sheet.html, /穿入综位（全部机台物理位置）/u);
      assert.ok(pickRows[2].body.includes('空动作（无' + action + '综片）'));
      assert.ok(pickRows[3].body.includes('空动作（无' + action + '综片）'));
      assert.deepEqual(readGrid(sheet.html), ['1', '2', '3', '4', '5', '6', '7']);
      for (const row of pickRows) {
        assert.deepEqual(readGrid(row.body), shaftOrder.map((_shaft, index) => row.positions.includes(index + 1) ? '✓' : '—'));
      }
      const cells = independentCells(threading, original.picks, risingShed);
      assert.deepEqual(independentCells(endRows.map(row => row.shafts), pickRows.map(row => row.shafts), risingShed), cells);
      assert.deepEqual(independentCells(sheet.mappedThreading, sheet.mappedPicks, risingShed), cells);
      assert.deepEqual(readMapping(sheet.html), shaftOrder.map((shaft, index) =>
        ({position: index + 1, shaft, displayedPosition: index + 1, displayedShaft: shaft})));
      assert.match(sheet.html, /machine-position/u);
      assert.match(sheet.html, /WIF-shaft/u);
      assert.match(sheet.html, /第 1 位在织者侧，最后一位在后梁侧/u);
      assert.match(sheet.html, /物理位置从织者侧至后梁方向/u);
      assert.match(sheet.html, /用户针对本台机逐一声明/u);
      assert.match(sheet.html, /不是软件识别或机型验证/u);
      assert.match(sheet.html, /不是扭转、翻轴或重新穿综工艺指令/u);
      assert.match(sheet.html, /生成阅读单不写回或变换任何 WIF/u);
      assert.match(sheet.html, /不构成织机适配、安全或可织造保证/u);
      assert.doesNotMatch(sheet.html, /综号均为原编号|穿入综片（全部原编号）|综片（原编号）/u);
      assert.doesNotMatch(sheet.html, /<script\b|\[WIF\]|\[LIFTPLAN\]/iu);
      assert.equal(createPickSheet(source, 2).html, original.html);
    }
  }
});

test('mapped sheets retain every numeric position at 16, 17, 40 and 512 shafts without bitmap truncation or oversized output', () => {
  for (const shafts of [16, 17, 40, 512]) {
    const allShafts = Array.from({length: shafts}, (_unused, index) => index + 1);
    const shaftOrder = [...allShafts].reverse();
    const rows = shafts === 512 ? 512 : 25;
    const columns = shafts === 512 ? 512 : 33;
    const shaftPicks = shafts === 512 ? [allShafts] : [allShafts, [shafts, 2, 9], [], [1]];
    const warpThreading = shafts === 512 ? [allShafts] : [allShafts, [shafts, 2, 9], 1];
    const sheet = createPickSheet(makeWif({mode: 'liftplan', rows, columns, shafts, shaftPicks, warpThreading}), 3, {shaftOrder});
    const pickRows = readRows(sheet.html, 'pick');
    const endRows = readRows(sheet.html, 'end');
    assert.equal(pickRows.length, rows);
    assert.equal(endRows.length, columns);
    for (const row of [...pickRows, ...endRows]) {
      const expected = row.shafts.map(shaft => shafts + 1 - shaft).sort((left, right) => left - right);
      assert.deepEqual(row.positions, expected);
      if (expected.length) assert.ok(row.body.includes('<td class="numbers">' + expected.join(', ') + '</td>'));
      if (shafts === 16 && pickRows.includes(row)) {
        assert.deepEqual(readGrid(row.body), allShafts.map(position => expected.includes(position) ? '✓' : '—'));
      }
    }
    assert.deepEqual(pickRows[0].positions, allShafts);
    assert.deepEqual(endRows[0].positions, allShafts);
    assert.deepEqual(sheet.mappedPicks, pickRows.map(row => row.positions));
    assert.deepEqual(sheet.mappedThreading.map(entry => Array.isArray(entry) ? entry : [entry]), endRows.map(row => row.positions));
    assert.deepEqual(readMapping(sheet.html), shaftOrder.map((shaft, index) =>
      ({position: index + 1, shaft, displayedPosition: index + 1, displayedShaft: shaft})));
    assert.equal((sheet.html.match(/data-kind="shaft-mapping"/gu) ?? []).length, Math.ceil(shafts / 32));
    const totalSheets = Math.ceil(rows / 24) + Math.ceil(columns / 32) + Math.ceil(shafts / 32);
    assert.equal((sheet.html.match(/阅读单分组 /gu) ?? []).length, totalSheets);
    assert.ok(sheet.html.includes('阅读单分组 ' + totalSheets + ' / ' + totalSheets));
    if (shafts > 16) assert.doesNotMatch(sheet.html, /<span class="shaft-grid"/u);
    assert.ok(Buffer.byteLength(sheet.html) < 8 * 1024 * 1024);
  }
});

test('omitted, undefined and empty mappings preserve the exact legacy HTML and return detached unmapped display values', () => {
  const legacyHashes = {
    tieup: ['e627ce0b77efe7516a94805fd1e5c3f3f929eb476d73dc789840ac8fc4b936d5',
      '99740666308cb1775578bc951d9e69a674c20b0bee7cf29f68c0ebd502eec4a3'],
    liftplan: ['d889157b7269ec66b8714b7121caaa0db34b677efb5150074ccdbed8ea894a4f',
      'f67defdf079d48ada65de1763af6e38498bdde2893c372b6570ff2b737e9ffd9'],
    both: ['49a71bf9171e2588fb3658d0a87e30b338d7f429fbecb9c293fa95f4251a39db',
      '4b16cece4785521cc988793d6ce4257967ddafe5c8bc6d6dd64ad9c8c5fc5202']
  };
  for (const mode of ['tieup', 'liftplan', 'both']) {
    for (const risingShed of [true, false]) {
      const source = makeWif({mode, risingShed});
      const original = createPickSheet(source, 2);
      assert.equal(createHash('sha256').update(original.html).digest('hex'), legacyHashes[mode][risingShed ? 0 : 1]);
      for (const options of [undefined, {}, {shaftOrder: undefined}, {shaftOrder: []}]) {
        const sheet = createPickSheet(source, 2, options);
        assert.deepEqual(sheet, original);
        assert.equal(sheet.machineOrder, null);
        assert.deepEqual(sheet.mappedPicks, sheet.picks);
        assert.deepEqual(sheet.mappedThreading, sheet.threading);
        assert.notEqual(sheet.mappedPicks, sheet.picks);
        assert.notEqual(sheet.mappedThreading, sheet.threading);
        assert.notEqual(sheet.mappedPicks[0], sheet.picks[0]);
        assert.notEqual(sheet.mappedThreading[0], sheet.threading[0]);
        sheet.mappedPicks[0][0] = 99;
        sheet.mappedThreading[0][0] = 99;
        assert.deepEqual(sheet.picks, original.picks);
        assert.deepEqual(sheet.threading, original.threading);
        assert.doesNotMatch(sheet.html, /data-positions=|data-kind="shaft-mapping"/u);
      }
    }
  }
});

test('arbitrary machine permutations and single-shaft orders are explicit detached display declarations', () => {
  const source = makeWif({mode: 'liftplan'});
  const shaftOrder = [3, 7, 1, 5, 2, 6, 4];
  const options = {shaftOrder};
  const sheet = createPickSheet(source, undefined, options);
  const original = structuredClone(sheet);
  const sibling = createPickSheet(source, undefined, options);
  assert.equal(sheet.analysis.limit, 3);
  assert.deepEqual(sheet.mappedPicks[0], [2, 5]);
  assert.deepEqual(sheet.mappedThreading[0], [2, 5]);
  assert.equal(sheet.mappedThreading[2][0], 3);
  assert.notEqual(sheet.machineOrder, shaftOrder);
  assert.notEqual(sheet.machineOrder, sibling.machineOrder);
  assert.notEqual(sheet.mappedPicks[0], sheet.mappedThreading[0]);
  shaftOrder[0] = 99;
  options.shaftOrder = [];
  assert.deepEqual(sheet, original);
  sheet.machineOrder[0] = 77;
  assert.equal(shaftOrder[0], 99);
  sheet.mappedPicks[0][0] = 88;
  sheet.mappedThreading[0][0] = 66;
  assert.deepEqual(sheet.picks, original.picks);
  assert.deepEqual(sheet.threading, original.threading);
  sheet.picks[0][1] = 44;
  sheet.threading[0][1] = 55;
  assert.equal(sheet.mappedPicks[0][1], 5);
  assert.equal(sheet.mappedThreading[0][1], 5);
  assert.deepEqual(sibling, original);
  assert.equal(sheet.html, original.html);
  const single = createPickSheet(makeWif({mode: 'liftplan', shafts: 1, columns: 1, rows: 2,
    warpThreading: [1], shaftPicks: [[1], []]}), 3, {shaftOrder: [1]});
  assert.deepEqual(single.machineOrder, [1]);
  assert.deepEqual(single.mappedPicks, [[1], []]);
  assert.deepEqual(single.mappedThreading, [1]);
  assert.match(single.html, /data-positions="1"/u);
  assert.match(single.html, /data-positions=""/u);
});

test('shaft-order validation rejects incomplete, repeated, out-of-range and non-data input without invoking accessors', () => {
  const source = makeWif();
  const valid = [7, 6, 5, 4, 3, 2, 1];
  for (const shaftOrder of [null, false, 7, '', '7,6,5,4,3,2,1', {}, new Set(valid), new Uint16Array(valid),
    valid.slice(1), [...valid, 8], [7, 6, 5, 4, 3, 2, 2], Array(7),
    ...[0, -1, 8, 1.5, '1', undefined, null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]
      .map(value => [7, 6, 5, 4, 3, 2, value])]) {
    assert.throws(() => createPickSheet(source, 3, {shaftOrder}), /shaftOrder/u);
  }
  let reads = 0;
  const optionsAccessor = Object.defineProperty({}, 'shaftOrder', {enumerable: true, get() { reads += 1; return valid; }});
  const indexAccessor = Object.defineProperty([...valid], '0', {enumerable: true, get() { reads += 1; return 7; }});
  const hiddenIndex = Object.defineProperty([...valid], '0', {enumerable: false, value: 7});
  const hiddenOrder = Object.defineProperty({}, 'shaftOrder', {value: valid});
  const hole = [...valid];
  delete hole[0];
  hole.extra = 7;
  const inherited = [...valid];
  delete inherited[0];
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), {0: 7}));
  const extraField = Object.assign([...valid], {extra: 1});
  const extraSymbol = Object.assign([...valid], {[Symbol('extra')]: 1});
  const emptyExtra = Object.assign([], {extra: 1});
  for (const shaftOrder of [indexAccessor, hiddenIndex, hole, inherited, extraField, extraSymbol, emptyExtra]) {
    assert.throws(() => createPickSheet(source, 3, {shaftOrder}), /shaftOrder/u);
  }
  for (const options of [optionsAccessor, hiddenOrder]) {
    assert.throws(() => createPickSheet(source, 3, options), /shaftOrder/u);
  }
  for (const options of [null, false, [], 'order', {unknown: valid}, Object.create({shaftOrder: valid})]) {
    assert.throws(() => createPickSheet(source, 3, options), /options/u);
  }
  assert.equal(reads, 0);
  assert.deepEqual(createPickSheet(source, 3, {shaftOrder: valid}).machineOrder, valid);
});
