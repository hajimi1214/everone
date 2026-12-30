import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {suggestLiftplanRepair} from '../public/floatkeeper/whole-liftplan-repair.mjs';
import {suggestTreadlingRepair} from '../public/floatkeeper/whole-repair.mjs';
import {parseWholeWif, replaceTreadling, replaceLiftplan, replaceTieupAction, normalizeExplicitEmptyActions, WHOLE_WIF_LIMITS} from '../public/floatkeeper/whole-wif.mjs';

const threading = [1, 2, 3, 4, 1, 2];
const tieup = [[1, 3], [2, 4], []];
const treadling = [[1], [2], [1, 2], [], [3]];
const liftplan = [[1, 3], [2, 4], [1, 2, 3, 4], [], []];

function makeWif({mode = 'tieup', risingShed = true, ending = '\n', warp = 6, weft = 5,
  threading: warpThreading = threading, contentsExtra = '', sectionsExtra = ''} = {}) {
  const enabled = ['WEAVING', 'WARP', 'WEFT', 'THREADING'];
  if (mode !== 'liftplan') enabled.push('TIEUP', 'TREADLING');
  if (mode !== 'tieup') enabled.push('LIFTPLAN');
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=Fixture'],
    ['CONTENTS', enabled.map(name => name + '=yes').join('\n') + '\nNOTES=yes\nCOLOR TABLE=yes\nWARP COLORS=yes\n' + contentsExtra],
    ['WEAVING', 'Shafts=4\nTreadles=3\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + warp + '\nUnits=Inches\nSpacing=0.007'],
    ['WEFT', 'Threads=' + weft + '\nUnits=Inches\nSpacing=0.007'],
    ['NOTES', '1=This WIF has a note that says WIF Version 1.2'],
    ['THREADING', Array.from({length: warp}, (_unused, index) => {
      const entry = warpThreading[index % warpThreading.length];
      return (index + 1) + '=' + (Array.isArray(entry) ? entry.join(',') : entry);
    }).join('\n')],
    ['TIEUP', tieup.map((entry, index) => (index + 1) + '=' + (entry.length ? entry.join(',') : '0')).join('\n')],
    ['TREADLING', Array.from({length: weft}, (_unused, index) => {
      const entry = treadling[index % treadling.length];
      return (index + 1) + '=' + (entry.length ? entry.join(',') : '0') + (index === 1 ? ' ; keep this note' : '');
    }).join('\n')],
    ['LIFTPLAN', Array.from({length: weft}, (_unused, index) => {
      const entry = liftplan[index % liftplan.length];
      return (index + 1) + '=' + (entry.length ? entry.join(',') : '0');
    }).join('\n')],
    ['COLOR TABLE', '1=12,34,56'],
    ['WARP COLORS', '1=1\n2=1'],
    ['WEFT COLORS', '1=1'],
  ].filter(([name]) => enabled.includes(name) || name === 'WIF' || name === 'CONTENTS'
    || (name === 'NOTES' && true) || (name === 'COLOR TABLE' && true) || (name === 'WARP COLORS' && true));
  const normalized = sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n' + sectionsExtra;
  return ending === '\n' ? normalized : normalized.replaceAll('\n', ending);
}

function withoutActionData(text, sectionName = 'TREADLING') {
  let inActions = false;
  return text.split(/(?<=\n)/u).filter(line => {
    const section = /^\[([^\]]+)\]/u.exec(line.trim());
    if (section) inActions = section[1].toUpperCase() === sectionName;
    return !(inActions && /^\s*\d+\s*=/u.test(line));
  }).join('');
}

test('parses rising-shed tie-up and treadling into WIF row-major binary cells', () => {
  const parsed = parseWholeWif(makeWif());
  assert.deepEqual({columns: parsed.columns, rows: parsed.rows, shafts: parsed.shafts, treadles: parsed.treadles,
    risingShed: parsed.risingShed, threading: parsed.threading, liftplan: parsed.liftplan,
    tieup: parsed.tieup, treadling: parsed.treadling, mode: parsed.mode}, {
    columns: 6, rows: 5, shafts: 4, treadles: 3, risingShed: true, threading,
    liftplan: null, tieup, treadling, mode: 'tieup'
  });
  assert.deepEqual(parsed.cells, liftplan.flatMap(row => threading.map(shaft => Number(row.includes(shaft)))));
  assert.equal(parsed.cells.length, parsed.columns * parsed.rows);
  assert.equal(parsed.source.program, 'Fixture');
});

test('accepts Tempo-style leading INI comments and preserves them when editing a WIF action', () => {
  const source = '; exported by Tempo Weave\r\n; loom-side draft copy\r\n' + makeWif({mode: 'both', ending: '\r\n'});
  const original = parseWholeWif(source);
  const picks = original.treadling.map(pick => [...pick]);
  picks[0] = [2];
  const output = replaceTreadling(source, picks);

  const edited = parseWholeWif(output);
  assert.deepEqual(edited.treadling, picks);
  assert.deepEqual(edited.threading, original.threading);
  assert.equal(output.startsWith('; exported by Tempo Weave\r\n; loom-side draft copy\r\n[WIF]\r\n'), true);
});

test('parses a sinking shed without reversing pick or end order', () => {
  const parsed = parseWholeWif(makeWif({risingShed: false}));
  assert.deepEqual(parsed.cells, liftplan.flatMap(row => threading.map(shaft => Number(!row.includes(shaft)))));
  assert.equal(parsed.risingShed, false);
});

test('multi-shaft threading uses any affected shaft in tie-up, liftplan and dual representations', () => {
  const threading = [[1, 2], 2, [3, 1], 4, [2, 4], 1];
  const risingCells = [
    1, 0, 1, 0, 0, 1,
    1, 1, 0, 1, 1, 0,
    1, 1, 1, 1, 1, 1,
    0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0
  ];
  for (const mode of ['tieup', 'liftplan', 'both']) {
    for (const risingShed of [true, false]) {
      const source = makeWif({mode, risingShed, threading});
      const parsed = parseWholeWif(source);
      assert.deepEqual(parsed.threading, threading);
      assert.equal(typeof parsed.threading[1], 'number');
      assert.deepEqual(parsed.cells, risingShed ? risingCells : risingCells.map(value => 1 - value));
      assert.deepEqual(parsed.effectiveLiftplan, liftplan);
      parsed.threading[0].push(4);
      assert.deepEqual(parseWholeWif(source).threading, threading);
    }
  }
});

test('multi-shaft replacements preserve the entire source except the changed action literal', () => {
  const threading = [[1, 2], 2, [3, 1], 4, [2, 4], 1];
  for (const mode of ['tieup', 'liftplan']) {
    for (const risingShed of [true, false]) {
      const action = mode === 'tieup' ? 'TREADLING' : 'LIFTPLAN';
      const literal = mode === 'tieup' ? '1' : '1,3';
      const replacement = mode === 'tieup' ? '2' : '2,4';
      const source = '\uFEFF' + makeWif({mode, risingShed, threading, ending: '\r\n'})
        .replace('[THREADING]\r\n1=1,2\r\n', '[THREADING]\r\n01 \t= 2, 1\t ; 穿综原注释\r\n')
        .replace('[' + action + ']\r\n1=' + literal + '\r\n',
          '[' + action + ']\r\n01 \t= ' + literal + ' \t; 原动作\r\n');
      const original = parseWholeWif(source);
      const picks = (mode === 'tieup' ? original.treadling : original.liftplan).map(pick => [...pick]);
      const replace = mode === 'tieup' ? replaceTreadling : replaceLiftplan;
      assert.equal(replace(source, picks), source);
      picks[0] = mode === 'tieup' ? [2] : [2, 4];
      const output = replace(source, picks);
      assert.deepEqual(Buffer.from(output), Buffer.from(source.replace(
        '01 \t= ' + literal + ' \t; 原动作', '01 \t= ' + replacement + ' \t; 原动作')));
      const parsed = parseWholeWif(output);
      assert.deepEqual(parsed.threading, original.threading);
      assert.deepEqual(parsed.cells.slice(0, 6), risingShed ? [1, 1, 0, 1, 1, 0] : [0, 0, 1, 0, 0, 1]);
      assert.deepEqual(parsed.cells.slice(6), original.cells.slice(6));
    }
  }
});

test('rejects empty, duplicate and out-of-range threading lists without weakening single-shaft validation', () => {
  for (const mode of ['tieup', 'liftplan']) {
    const source = makeWif({mode});
    for (const entry of ['', '0', '0,1', '1,1', '01,1', '5', '1,5', '1,', ',1', '1,,2', '-1,2', '1.5,2']) {
      const invalid = source.replace('[THREADING]\n1=1\n', '[THREADING]\n1=' + entry + '\n');
      assert.throws(() => parseWholeWif(invalid), undefined, mode + ': ' + entry);
    }
    assert.throws(() => parseWholeWif(source.replace('5=1\n6=2\n', '5=1\n')), /经线 6/u);
  }
});

test('parses liftplan rows independently and retains null for absent WIF representations', () => {
  const parsed = parseWholeWif(makeWif({mode: 'liftplan', warp: 192, weft: 386}));
  assert.deepEqual({columns: parsed.columns, rows: parsed.rows, mode: parsed.mode,
    tieup: parsed.tieup, treadling: parsed.treadling, liftplan: parsed.liftplan.length},
  {columns: 192, rows: 386, mode: 'liftplan', tieup: null, treadling: null, liftplan: 386});
  assert.equal(parsed.cells.length, 192 * 386);
});

test('validates dual representations before no-op or changed-action replacement', () => {
  const valid = makeWif({mode: 'both'});
  assert.equal(parseWholeWif(valid).mode, 'both');
  const picks = treadling.map(pick => [...pick]);
  picks[0] = [2];
  const contradictory = valid.replace('[LIFTPLAN]\n1=1,3\n', '[LIFTPLAN]\n1=2,4\n');
  const masked = makeWif({mode: 'both', threading: [[1, 2], 2, [3, 1], 4, [2, 4], 1]})
    .replace('[LIFTPLAN]\n1=1,3\n', '[LIFTPLAN]\n1=1\n');
  for (const source of [contradictory, masked]) {
    assert.throws(() => parseWholeWif(source), /不一致/u);
    assert.throws(() => replaceTreadling(source, treadling), /不一致/u);
    assert.throws(() => replaceTreadling(source, picks), /不一致/u);
    assert.throws(() => replaceLiftplan(source, liftplan), /不一致/u);
  }
});

test('dual treadling edits atomically preserve all bytes outside changed action literals', () => {
  const threading = [[1, 2], 2, [3, 1], 4, [2, 4], 1];
  for (const risingShed of [true, false]) {
    for (const ending of ['\n', '\r\n', '\r']) {
      const source = '\uFEFF' + makeWif({mode: 'both', risingShed, threading})
        .replace('[TIEUP]\n1=1,3\n2=2,4\n', '[TIEUP]\n01 = 3, 1 ; 原系综\n2=4,2\n')
        .replace('[TREADLING]\n1=1\n', '[TREADLING]\n01 \t= 1 \t; 原踏法\n')
        .replace('2=2 ; keep this note\n3=1,2\n4=0\n5=3\n',
          '03=2, 1 ; 未改踏法\n2=2 ; keep this note\n4=0\n5=3\n')
        .replace('[LIFTPLAN]\n1=1,3\n2=2,4\n3=1,2,3,4\n',
          '[LIFTPLAN]\n01\t= 3, 1 \t; 原提综\n2=4,2 ; 清空动作\n03=4, 2, 3, 1 ; 未改提综\n')
        .replaceAll('\n', ending)
        .replace('; 未改提综' + ending, '; 未改提综' + (ending === '\n' ? '\r\n' : '\n'));
      const original = parseWholeWif(source);
      const picks = original.treadling.map(pick => [...pick].sort((left, right) => left - right));
      picks[0] = [2, 3]; picks[1] = []; picks[4] = [];
      const saved = structuredClone(picks);
      const expected = source.replace('01 \t= 1 \t; 原踏法', '01 \t= 2,3 \t; 原踏法')
        .replace('2=2 ; keep this note', '2=0 ; keep this note')
        .replace('5=3' + ending, '5=0' + ending)
        .replace('01\t= 3, 1 \t; 原提综', '01\t= 2,4 \t; 原提综')
        .replace('2=4,2 ; 清空动作', '2=0 ; 清空动作');
      const output = replaceTreadling(source, picks);
      assert.deepEqual(Buffer.from(output), Buffer.from(expected));
      const parsed = parseWholeWif(output);
      assert.equal(parsed.mode, 'both');
      for (const key of ['threading', 'tieup', 'shafts', 'treadles', 'risingShed']) {
        assert.deepEqual(parsed[key], original[key]);
      }
      assert.deepEqual(parsed.treadling, [[2, 3], [], [2, 1], [], []]);
      assert.deepEqual(parsed.liftplan, [[2, 4], [], [4, 2, 3, 1], [], []]);
      assert.deepEqual(parsed.cells, [[2, 4], [], [1, 2, 3, 4], [], []].flatMap(selection =>
        threading.map(entry => Number([].concat(entry).some(shaft => selection.includes(shaft)) === risingShed))));
      assert.equal(replaceTreadling(output, picks), output);
      assert.deepEqual(picks, saved);
    }
  }
});

test('dual edits insert only needed sparse rows in either section order, including unterminated EOF', () => {
  const sections = {
    TREADLING: '[TREADLING]\n1=1\n2=2 ; keep this note\n3=1,2\n5=3\n; 踏法尾注',
    LIFTPLAN: '[LIFTPLAN]\n1=1,3\n2=2,4\n3=1,2,3,4\n; 提综尾注'
  };
  for (const risingShed of [true, false]) {
    for (const ending of ['\n', '\r\n', '\r']) {
      for (const last of ['TREADLING', 'LIFTPLAN']) {
        const first = last === 'TREADLING' ? 'LIFTPLAN' : 'TREADLING';
        const base = makeWif({mode: 'both', risingShed})
          .replace('[TREADLING]\n1=1\n2=2 ; keep this note\n3=1,2\n4=0\n5=3\n', '')
          .replace('[LIFTPLAN]\n1=1,3\n2=2,4\n3=1,2,3,4\n4=0\n5=0\n', '')
          .replace('2=2,4\n3=0\n', '2=2,4\n');
        const source = (base + sections[first] + '\n' + sections[last]).replaceAll('\n', ending);
        const original = parseWholeWif(source);
        assert.equal(replaceTreadling(source, original.treadling), source);
        const picks = original.treadling.map(pick => [...pick]); picks[3] = [2];
        const rows = {TREADLING: '4=2', LIFTPLAN: '4=2,4'};
        const expected = source.replace(ending + '[' + last + ']',
          ending + rows[first] + ending + '[' + last + ']') + ending + rows[last];
        const output = replaceTreadling(source, picks);
        assert.deepEqual(Buffer.from(output), Buffer.from(expected));
        const parsed = parseWholeWif(output);
        assert.equal(parsed.mode, 'both');
        assert.deepEqual(parsed.treadling, picks);
        assert.deepEqual(parsed.liftplan, [[1, 3], [2, 4], [1, 2, 3, 4], [2, 4], []]);
        assert.deepEqual(parsed.tieup, original.tieup);
        picks[3] = [3];
        const emptyShaftOutput = replaceTreadling(source, picks);
        const expectedEmptyShaft = last === 'TREADLING' ? source + ending + '4=3'
          : source.replace(ending + '[LIFTPLAN]', ending + '4=3' + ending + '[LIFTPLAN]');
        assert.deepEqual(Buffer.from(emptyShaftOutput), Buffer.from(expectedEmptyShaft));
        assert.deepEqual(parseWholeWif(emptyShaftOutput).liftplan, original.liftplan);
      }
    }
  }
});

test('set-equivalent replacements preserve unsorted actions and sparse zero defaults byte for byte', () => {
  for (const mode of ['tieup', 'liftplan', 'both']) {
    const source = '\uFEFF' + makeWif({mode, ending: '\r\n'})
      .replace('3=1,2\r\n', '03 = 2, 1 ; 原踏法顺序\r\n')
      .replace('3=1,2,3,4\r\n', '03 = 4, 2, 1, 3 ; 原提综顺序\r\n')
      .replace('4=0\r\n5=3\r\n', '5=3\r\n')
      .replace('4=0\r\n5=0\r\n', '');
    const original = parseWholeWif(source);
    const replace = mode === 'liftplan' ? replaceLiftplan : replaceTreadling;
    const actions = mode === 'liftplan' ? original.liftplan : original.treadling;
    const picks = actions.map(pick => [...pick].sort((left, right) => left - right));
    assert.equal(replace(source, picks), source);
  }
});

test('replaces treadle rows, re-parses the result, and preserves every non-treadling byte', () => {
  const source = makeWif({ending: '\r\n'});
  const picks = treadling.map(row => [...row]);
  picks[0] = [2, 3];
  picks[3] = [1];
  const output = replaceTreadling(source, picks);
  assert.notEqual(output, source);
  assert.equal(withoutActionData(output), withoutActionData(source));
  assert.deepEqual(parseWholeWif(output).treadling, picks);
  assert.deepEqual(parseWholeWif(output).cells, tieup.flatMap((_row, _index) => []).concat(
    picks.flatMap(pick => {
      const lifted = new Set(pick.flatMap(treadle => tieup[treadle - 1]));
      return threading.map(shaft => Number(lifted.has(shaft)));
    })));
  assert.equal(replaceTreadling(source, treadling), source);
});

test('preserves pick count, rejects invalid treadle assignments and handles empty picks as WIF zero', () => {
  for (const mode of ['tieup', 'both']) {
    const source = makeWif({mode});
    const picks = treadling.map(row => [...row]);
    picks[2] = [];
    const output = replaceTreadling(source, picks);
    assert.deepEqual(parseWholeWif(output).treadling, picks);
    assert.throws(() => replaceTreadling(source, picks.slice(1)), /长度 5/u);
    assert.throws(() => replaceTreadling(source, [[], [], [], [], [4]]), /1–3/u);
    assert.throws(() => replaceTreadling(source, [[], [], [], [], [1, 1]]), /重复/u);
  }
});

test('imports explicitly blank action values from incomplete drafts as zero actions with a warning', () => {
  const source = makeWif({mode: 'both'}).replace('[TIEUP]\n1=1,3\n2=2,4\n3=0',
    '[TIEUP]\n1=1,3\n2=2,4\n3=').replace('[TREADLING]\n1=1\n2=2 ; keep this note\n3=1,2\n4=0',
    '[TREADLING]\n1=1\n2=2 ; keep this note\n3=1,2\n4=').replace('[LIFTPLAN]\n1=1,3\n2=2,4\n3=1,2,3,4\n4=0\n',
    '[LIFTPLAN]\n1=1,3\n2=2,4\n3=1,2,3,4\n4=\n');
  const parsed = parseWholeWif(source);
  assert.deepEqual(parsed.tieup[2], []);
  assert.deepEqual(parsed.treadling[3], []);
  assert.deepEqual(parsed.liftplan[3], []);
  assert.equal(parsed.mode, 'both');
  assert.deepEqual(parsed.cells, parseWholeWif(makeWif({mode: 'both'})).cells);
  assert.match(parsed.warnings.join(' '), /\[TIEUP\] 1 个显式空行.*\[TREADLING\] 1 个显式空行.*\[LIFTPLAN\] 1 个显式空行/u);
  assert.match(parsed.warnings.join(' '), /\[TIEUP\].*编号 3/u);
  assert.match(parsed.warnings.join(' '), /空系综踏板 3 被第 5 梭引用；这些梭的受动综片为空/u);
  assert.equal(replaceTreadling(source, parsed.treadling), source);
});

test('exports an explicit-zero copy without changing the semantics or comments of an incomplete draft', () => {
  const source = makeWif({mode: 'both', ending: '\r\n'})
    .replace(/(\[TIEUP\][\s\S]*?3=)0/u, '$1   ; unfinished tie-up')
    .replace(/(\[TREADLING\][\s\S]*?4=)0/u, '$1  ; unfinished pick')
    .replace(/(\[LIFTPLAN\][\s\S]*?4=)0/u, '$1 ; unfinished liftplan');
  assert.match(source, /3=   ; unfinished tie-up/u);
  assert.match(source, /4=  ; unfinished pick/u);
  assert.match(source, /4= ; unfinished liftplan/u);
  const originalModel = parseWholeWif(source);
  const copy = normalizeExplicitEmptyActions(source);
  const repairedModel = parseWholeWif(copy);
  assert.notEqual(copy, source);
  assert.match(copy, /3=   0; unfinished tie-up/u);
  assert.match(copy, /4=  0; unfinished pick/u);
  assert.match(copy, /4= 0; unfinished liftplan/u);
  assert.deepEqual(repairedModel.cells, originalModel.cells);
  assert.deepEqual(repairedModel.threading, originalModel.threading);
  assert.deepEqual(repairedModel.tieup, originalModel.tieup);
  assert.deepEqual(repairedModel.treadling, originalModel.treadling);
  assert.deepEqual(repairedModel.liftplan, originalModel.liftplan);
  assert.equal(repairedModel.mode, originalModel.mode);
  assert.equal(normalizeExplicitEmptyActions(copy), copy);
  assert.throws(() => normalizeExplicitEmptyActions(source.replace('3=   ; unfinished tie-up', '3=1')),
    /逐梭受动综片不一致/u);
});

test('exports a complete zero-action copy by materializing missing action rows', () => {
  const source = makeWif({mode: 'both', ending: '\r\n'})
    .replace('[TIEUP]\r\n1=1,3\r\n2=2,4\r\n3=0', '[TIEUP]\r\n1=1,3\r\n3=0')
    .replace('[TREADLING]\r\n1=1\r\n2=2 ; keep this note\r\n3=1,2',
      '[TREADLING]\r\n1=1\r\n3=1,2')
    .replace('[LIFTPLAN]\r\n1=1,3\r\n2=2,4\r\n3=1,2,3,4',
      '[LIFTPLAN]\r\n1=1,3\r\n3=1,3');
  const original = parseWholeWif(source);
  const copy = normalizeExplicitEmptyActions(source);
  const repaired = parseWholeWif(copy);
  assert.match(copy, /\[TIEUP\]\r\n1=1,3\r\n3=0\r\n2=0\r\n\[TREADLING\]/u);
  assert.match(copy, /\[TREADLING\][\s\S]*1=1[\s\S]*3=1,2[\s\S]*4=0[\s\S]*5=3[\s\S]*2=0\r\n\[LIFTPLAN\]/u);
  assert.match(copy, /\[LIFTPLAN\][\s\S]*1=1,3[\s\S]*3=1,3[\s\S]*4=0[\s\S]*5=0[\s\S]*2=0\r\n\[COLOR TABLE\]/u);
  assert.deepEqual(repaired.cells, original.cells);
  assert.deepEqual(repaired.tieup, original.tieup);
  assert.deepEqual(repaired.treadling, original.treadling);
  assert.deepEqual(repaired.liftplan, original.liftplan);
  assert.equal(copy.includes('\r\n'), true);
  assert.equal(normalizeExplicitEmptyActions(copy), copy);
});

test('fills one empty tie-up, updates only dependent liftplan picks, and preserves source comments', () => {
  const source = makeWif({mode: 'both'})
    .replace('3=0\n[TREADLING]', '3= ; reserved for this treadle\n[TREADLING]');
  assert.match(source, /3= ; reserved for this treadle/u);
  const before = parseWholeWif(source);
  assert.deepEqual(before.actionRowDiagnostics.TIEUP.explicitEmptyRows, [3]);
  const output = replaceTieupAction(source, 3, [4, 1]);
  const after = parseWholeWif(output);
  assert.notEqual(output, source);
  assert.ok(output.includes('3= 4,1 ; reserved for this treadle\n'));
  assert.deepEqual(after.tieup[2], [4, 1]);
  assert.deepEqual(after.treadling, before.treadling);
  assert.deepEqual(after.liftplan[4], [1, 4]);
  assert.deepEqual(after.effectiveLiftplan, after.liftplan);
  assert.deepEqual(after.cells.slice(24), [1, 0, 0, 1, 1, 0]);
  assert.deepEqual(before.tieup[2], []);
  assert.throws(() => replaceTieupAction(source, 0, [1]), /踏板编号/u);
  assert.throws(() => replaceTieupAction(source, 3, [1, 1]), /重复/u);
  assert.throws(() => replaceTieupAction(source, 3, [0]), /1–4/u);
  assert.throws(() => replaceTieupAction(makeWif({mode: 'liftplan'}), 1, [1]), /原生/u);
});

test('inserts missing sparse TREADLING rows but leaves unrelated sparse data intact', () => {
  const source = makeWif().replace('3=1,2\n4=0\n5=3', '3=1,2\n5=3');
  const picks = treadling.map(row => [...row]);
  picks[3] = [2];
  const output = replaceTreadling(source, picks);
  assert.deepEqual(parseWholeWif(output).treadling, picks);
  assert.match(output, /4=2/u);
  assert.match(output, /5=3/u);
});

test('native liftplan edits preserve source numbering, comments, line endings and all unrelated bytes', () => {
  for (const risingShed of [true, false]) {
    const source = makeWif({mode: 'liftplan', risingShed, ending: '\r\n'})
      .replace('Shafts=4', 'Shafts=12').replace('1=1,3\r\n', '1=1,3 ; source comment\r\n');
    const original = parseWholeWif(source);
    const picks = original.liftplan.map(pick => [...pick]); picks[0] = [2, 12]; picks[1] = [];
    const output = replaceLiftplan(source, picks);
    const parsed = parseWholeWif(output);
    assert.deepEqual(parsed.liftplan, picks);
    assert.equal(parsed.mode, 'liftplan'); assert.equal(parsed.treadling, null);
    assert.equal(output, source.replace('1=1,3 ; source comment', '1=2,12 ; source comment').replace('2=2,4', '2=0'));
    assert.deepEqual(parsed.cells, picks.flatMap(pick => original.threading.map(shaft => Number(pick.includes(shaft) === risingShed))));
    assert.equal(replaceLiftplan(source, original.liftplan), source);
    assert.throws(() => replaceLiftplan(source, [[13], ...picks.slice(1)]), /1–12/u);
  }
  assert.throws(() => replaceLiftplan(makeWif({mode: 'both'}), liftplan), /双表示/u);
  assert.throws(() => replaceLiftplan(makeWif(), liftplan), /LIFTPLAN/u);
});

test('liftplan replacement inserts sparse empty-action rows without altering source metadata', () => {
  const source = makeWif({mode: 'liftplan'}).replace('4=0\n5=0\n', '5=0\n');
  assert.match(parseWholeWif(source).warnings.join(' '), /\[LIFTPLAN\].*编号 4/u);
  const picks = parseWholeWif(source).liftplan; picks[3] = [4];
  const output = replaceLiftplan(source, picks);
  assert.deepEqual(parseWholeWif(output).liftplan, picks);
  assert.match(output, /4=4/u);
  assert.equal(output.replace('5=0\n4=4\n[COLOR TABLE]', '5=0\n[COLOR TABLE]'), source);
});

test('accepts the complete 512 by 512 boundary and rejects larger WIF dimensions', () => {
  const maximum = makeWif({mode: 'liftplan', warp: WHOLE_WIF_LIMITS.dimension, weft: WHOLE_WIF_LIMITS.dimension})
    .replace('Shafts=4', 'Shafts=4');
  const parsed = parseWholeWif(maximum);
  assert.equal(parsed.cells.length, 512 * 512);
  assert.throws(() => parseWholeWif(makeWif({mode: 'liftplan', warp: 513, weft: 4})), /512/u);
  assert.throws(() => parseWholeWif(makeWif({mode: 'liftplan', warp: 512, weft: 513})), /512/u);
});

test('rejects ambiguous, malformed, unsupported-version and unknown custom structure input', () => {
  assert.throws(() => parseWholeWif(makeWif().replace('Version=1.1', 'Version=1.2')), /Version=1.1/u);
  assert.throws(() => parseWholeWif(makeWif({contentsExtra: 'CUSTOM WEAVE=yes\n'})), /未知节/u);
  assert.throws(() => parseWholeWif(makeWif({sectionsExtra: '[WEAVE]\n1=1\n'})), /未知 WIF 节/u);
  assert.throws(() => parseWholeWif(makeWif().replace('Rising Shed=yes', 'Rising Shed=unknown')), /Rising Shed/u);
  assert.throws(() => parseWholeWif(makeWif().replace('3=1,2', '3=0,1')), /0 不能/u);
  assert.throws(() => parseWholeWif(makeWif().replace('2=2\n3=3\n', '2=2\n2=3\n3=3\n')), /重复键/u);
  assert.throws(() => parseWholeWif(makeWif().replace('Source Program=Fixture', 'Source Program=Fixture\nSource Program=Duplicate')), /重复键/u);
  assert.throws(() => parseWholeWif(makeWif().replace('Shafts=4', 'Shafts=513')), /512/u);
  assert.throws(() => parseWholeWif(makeWif({sectionsExtra: '[WEAVING]\nShafts=4\n'})), /重复节/u);
});

test('preserves valid WIF 1.1 private sections opaquely and never claims to synchronize them', () => {
  const privateRaw = '[PRIVATE WEAVER_X CAD CACHE]\nDraftState=source-only\n; opaque source metadata\n';
  const source = makeWif({contentsExtra: 'PRIVATE WEAVER_X CAD CACHE=yes\n', sectionsExtra: privateRaw});
  const parsed = parseWholeWif(source);
  assert.deepEqual(parsed.privateSections.map(section => section.name), ['PRIVATE WEAVER_X CAD CACHE']);
  assert.equal(parsed.privateSections[0].raw, privateRaw);
  assert.match(parsed.warnings.at(-1), /不解释|原始字节保留/u);
  const picks = parsed.treadling.map(pick => [...pick]);
  picks[0] = [2];
  const edited = replaceTreadling(source, picks);
  assert.ok(edited.endsWith(privateRaw));
  assert.equal(parseWholeWif(edited).privateSections[0].raw, privateRaw);
  assert.throws(() => parseWholeWif(makeWif({sectionsExtra: '[PRIVATE WEAVER_X]\nKey=value\n'})), /未知 WIF 节/u);
});

test('compatibly infers omitted action flags only when every action flag is absent', () => {
  const source = makeWif().replace('TIEUP=yes\nTREADLING=yes\n', '');
  const parsed = parseWholeWif(source);
  assert.equal(parsed.mode, 'tieup');
  assert.match(parsed.warnings.join(' '), /未声明动作节.*兼容读取/u);
  assert.throws(() => parseWholeWif(makeWif().replace('TREADLING=yes\n', '')), /LIFTPLAN|启用/u);
});

test('replays ignored local Bronson WIF files when available without embedding them', t => {
  const originalPath = new URL('../artifacts/local/bronson-original.wif', import.meta.url);
  const revisedPath = new URL('../artifacts/local/bronson-revised.wif', import.meta.url);
  if (!existsSync(originalPath) || !existsSync(revisedPath)) {
    t.skip('本机忽略目录中的真实 WIF 不随仓库提交。');
    return;
  }
  const originalText = readFileSync(originalPath, 'utf8');
  const revisedText = readFileSync(revisedPath, 'utf8');
  const original = parseWholeWif(originalText);
  const revised = parseWholeWif(revisedText);
  assert.deepEqual([original.columns, original.rows, original.shafts, original.treadles, original.mode], [192, 192, 12, 14, 'tieup']);
  assert.deepEqual([revised.columns, revised.rows, revised.shafts, revised.treadles, revised.mode], [192, 386, 12, 12, 'liftplan']);
  assert.equal(original.cells.length, 192 * 192);
  assert.equal(revised.cells.length, 192 * 386);
  assert.equal(original.source.programVersion, '9');
  assert.equal(revised.source.programVersion, '9');
  const picks = original.treadling.map(row => [...row]);
  picks[0] = [picks[0][0] === 1 ? 2 : 1];
  const rewritten = replaceTreadling(originalText, picks);
  assert.deepEqual(parseWholeWif(rewritten).treadling, picks);
  assert.equal(withoutActionData(rewritten), withoutActionData(originalText));
  assert.throws(() => replaceTreadling(revisedText, revised.liftplan), /TREADLING/u);
});

test('replays in-memory multi-shaft variants of real local WIF sources through both repair lanes', t => {
  const fixtures = [
    {name: 'bronson-original.wif', actions: 'treadling', suggest: suggestTreadlingRepair, replace: replaceTreadling},
    {name: 'bronson-revised.wif', actions: 'liftplan', suggest: suggestLiftplanRepair, replace: replaceLiftplan}
  ];
  const paths = fixtures.map(fixture => new URL('../artifacts/local/' + fixture.name, import.meta.url));
  if (paths.some(path => !existsSync(path))) {
    t.skip('本机忽略目录中的真实 WIF 不随仓库提交。');
    return;
  }
  for (const [index, fixture] of fixtures.entries()) {
    const originalText = readFileSync(paths[index], 'utf8');
    const source = originalText.replace(/(\[THREADING\][ \t]*(?:\r\n|\r|\n)1=)(\d+)/iu,
      (_match, prefix, shaft) => prefix + shaft + ',' + (Number(shaft) === 1 ? 2 : 1));
    assert.notEqual(source, originalText);
    const model = parseWholeWif(source);
    const saved = structuredClone(model);
    assert.ok(Array.isArray(model.threading[0]));
    const expectedCells = model.effectiveLiftplan.flatMap(selection => model.threading.map(entry =>
      Number([].concat(entry).some(shaft => selection.includes(shaft)) === model.risingShed)));
    assert.deepEqual(model.cells, expectedCells);
    const result = fixture.suggest(model, 3, {maxChanges: 1});
    assert.equal(result.status, 'improved');
    assert.equal(result.changes.length, 1);
    const output = fixture.replace(source, result[fixture.actions]);
    const reparsed = parseWholeWif(output);
    assert.deepEqual(reparsed.threading, model.threading);
    assert.deepEqual(reparsed.cells, result.cells);
    assert.deepEqual(reparsed[fixture.actions], result[fixture.actions]);
    const sectionName = fixture.actions.toUpperCase();
    assert.deepEqual(Buffer.from(withoutActionData(output, sectionName)), Buffer.from(withoutActionData(source, sectionName)));
    const scan = scanWholeDraft({columns: model.columns, rows: model.rows, cells: result.cells}, 3);
    assert.equal(result.afterPenalty, scan.violations.reduce((sum, span) => sum + span.length - 3, 0));
    assert.deepEqual(model, saved);
  }
});
