import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {SEQUENCE_LIMITS, solveStrictTreadlingSequenceProfile, solveTreadlingSequence} from '../public/floatkeeper/sequence-repair.mjs';
import {solveLiftplanSequence} from '../public/floatkeeper/liftplan-sequence.mjs';
import {scanWholeDraft, scanWholeDraftProfile, compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {parseWholeWifForSequenceRecord, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';
import {createSequenceRecord, verifySequenceRecord} from '../public/floatkeeper/sequence-record.mjs';
import {createSequenceHandoffPackage, readSequenceHandoffPackage} from '../public/floatkeeper/sequence-handoff-package.mjs';
import {createPeriodDiagnosticRecord, verifyPeriodDiagnosticRecord} from '../public/floatkeeper/period-diagnostic.mjs';

function makeProfileTreadlingWif() {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes',
    '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2', '3=1', '4=2',
    '[TIEUP]', '1=1', '2=2', '[TREADLING]', '1=1', '2=1', '3=1', '4=1',
    '[LIFTPLAN]', '1=1', '2=1', '3=1', '4=1', ''].join('\n');
}

function makeWif({risingShed = true, mode = 'tieup', picks, singlePattern = false} = {}) {
  const columns = 5; const rows = 5; const shafts = 3; const treadles = 4;
  const threading = [[1, 2], 1, 2, 3, [2, 3]];
  const actions = picks ?? [[4], [4], [4], [1, 2], [2]];
  const contents = mode !== 'liftplan'
    ? ['TIEUP=yes', 'TREADLING=yes', ...(mode === 'both' ? ['LIFTPLAN=yes'] : [])].join('\n')
    : ['LIFTPLAN=yes'].join('\n');
  const rowsText = actions.map((action, index) => (index + 1) + '=' + action.join(',')).join('\n');
  const lines = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', contents, '[WEAVING]', 'Shafts=' + shafts, 'Treadles=' + (mode !== 'liftplan' ? treadles : 0),
    'Rising Shed=' + (risingShed ? 'yes' : 'no'), '[WARP]', 'Threads=' + columns, '[WEFT]', 'Threads=' + rows,
    '[THREADING]', ...threading.map((entry, index) => (index + 1) + '=' + [].concat(entry).join(','))];
  if (mode !== 'liftplan') lines.push('[TIEUP]', ...(singlePattern ? ['1=1', '2=1', '3=1', '4=1'] : ['1=1', '2=2', '3=3', '4=1,2,3']),
    '[TREADLING]', ...rowsText.split('\n'));
  else lines.push('[LIFTPLAN]', ...rowsText.split('\n'));
  if (mode === 'both') {
    const tieup = singlePattern ? [[1], [1], [1], [1]] : [[1], [2], [3], [1, 2, 3]];
    lines.push('[LIFTPLAN]', ...actions.map((action, row) => (row + 1) + '='
      + ([...new Set(action.flatMap(treadle => tieup[treadle - 1]))].join(',') || '0')));
  }
  return lines.join('\n') + '\n';
}

function penalty(model, cells, limit) {
  let total = 0;
  const countLine = (length, indexAt) => {
    for (let start = 0; start + limit < length; start += 1) {
      const first = cells[indexAt(start)];
      let uniform = true;
      for (let offset = 1; offset <= limit; offset += 1) {
        if (cells[indexAt(start + offset)] !== first) uniform = false;
      }
      if (uniform) total += 1;
    }
  };
  for (let row = 0; row < model.rows; row += 1) countLine(model.columns, column => row * model.columns + column);
  for (let column = 0; column < model.columns; column += 1) countLine(model.rows, row => row * model.columns + column);
  return total;
}

function actionsFor(model) {
  const actions = new Map();
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) actions.set(String(treadle), [treadle]);
  for (const pick of model.treadling) {
    const sorted = [...pick].sort((first, second) => first - second); actions.set(sorted.join(','), sorted);
  }
  return [...actions.values()];
}

function rowCells(model, action) {
  const raised = new Set(action.flatMap(treadle => model.tieup[treadle - 1]));
  return model.threading.map(entry => {
    const up = [].concat(entry).some(shaft => raised.has(shaft));
    return Number(model.risingShed ? up : !up);
  });
}

function bruteForce(source, limit, options) {
  const model = parseWholeWif(source); const domain = actionsFor(model);
  const locked = new Set(options.lockedPicks ?? []); const protectedRegions = options.protectedRegions ?? [];
  const {startPick = 0, endPick = model.rows - 1} = options;
  let best = null; const picks = [];
  function visit(row) {
    if (row === model.rows) {
      const cells = picks.flatMap(action => rowCells(model, action));
      const edits = cells.reduce((sum, value, index) => sum + Number(value !== model.cells[index]), 0);
      for (const region of protectedRegions) {
        for (let y = region.startRow; y <= region.endRow; y += 1) {
          for (let x = region.startColumn; x <= region.endColumn; x += 1) {
            const index = y * model.columns + x; if (cells[index] !== model.cells[index]) return;
          }
        }
      }
      const score = [penalty(model, cells, limit), edits];
      if (!best || score[0] < best.score[0] || score[0] === best.score[0] && score[1] < best.score[1]) {
        best = {score, picks: picks.map(action => [...action]), cells};
      }
      return;
    }
    const fixed = row < startPick || row > endPick || locked.has(row);
    const choices = fixed ? [model.treadling[row]] : domain;
    for (const action of choices) { picks.push([...action]); visit(row + 1); picks.pop(); }
  }
  visit(0);
  return {model, best};
}

test('four-face treadling solver matches exhaustive dual-WIF optimum and replays its certificate', async () => {
  const source = makeProfileTreadlingWif();
  const profile = {warpFace: 1, warpBack: 1, weftFace: 1, weftBack: 1};
  const model = parseWholeWifForSequenceRecord(source);
  const choices = actionsFor(model);
  let minimum = Infinity;
  for (let code = 0; code < choices.length ** model.rows; code += 1) {
    let remainder = code;
    const picks = Array.from({length: model.rows}, () => {
      const action = choices[remainder % choices.length];
      remainder = Math.floor(remainder / choices.length);
      return action;
    });
    const cells = picks.flatMap(action => rowCells(model, action));
    if (!scanWholeDraftProfile({columns: model.columns, rows: model.rows, cells}, profile).valid) continue;
    minimum = Math.min(minimum, cells.reduce((sum, value, index) => sum + Number(value !== model.cells[index]), 0));
  }
  const solved = solveStrictTreadlingSequenceProfile(source, profile, {maxChangedCells: 8});
  assert.equal(solved.status, 'sequence-improved');
  assert.equal(solved.sequence.mode, 'both');
  assert.equal(solved.sequence.minimumChangedCells, minimum);
  assert.equal(minimum, 8);
  const candidateSource = replaceTreadling(source, solved.treadling);
  const candidate = parseWholeWifForSequenceRecord(candidateSource);
  assert.equal(candidate.mode, 'both');
  assert.deepEqual(candidate.threading, model.threading);
  assert.deepEqual(candidate.tieup, model.tieup);
  assert.equal(scanWholeDraftProfile({columns: candidate.columns, rows: candidate.rows, cells: candidate.cells}, profile).valid, true);
  const comparison = compareWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells},
    {columns: candidate.columns, rows: candidate.rows, cells: candidate.cells}, 3, {includeChangedRows: true});
  const record = await createSequenceRecord({source, candidateSource, model, candidateModel: candidate,
    evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: penalty(model, model.cells, 3),
    afterPenalty: penalty(candidate, candidate.cells, 3), lockedPicks: [], protectedRegions: [], changes: solved.changes});
  assert.equal(record.version, 7);
  assert.deepEqual(record.scope.floatProfile, profile);
  assert.equal(record.scope.profileMaxChangedCells, minimum);
  const replay = await verifySequenceRecord({source, recordText: JSON.stringify(record)});
  assert.equal(replay.verified, true);
  assert.equal(replay.model.mode, 'both');
  assert.equal(replay.comparison.changedCellCount, minimum);
  const infeasible = solveStrictTreadlingSequenceProfile(source, profile, {lockedPicks: [0, 1, 2, 3]});
  assert.equal(infeasible.status, 'sequence-infeasible');
  assert.equal(infeasible.sequence.minimumChangedCells, null);
  const overBudget = solveStrictTreadlingSequenceProfile(source, profile, {maxChangedCells: minimum - 1});
  assert.equal(overBudget.status, 'sequence-over-budget');
  assert.equal(overBudget.sequence.minimumChangedCells, minimum);
  assert.equal(overBudget.changes, undefined);
});

test('period-preserving strict repair retains the input period and binds it to replay evidence', async () => {
  const source = makeProfileTreadlingWif().replace('LIFTPLAN=yes\n', '')
    .replace('[TREADLING]\n1=1\n2=1\n3=1\n4=1\n[LIFTPLAN]\n1=1\n2=1\n3=1\n4=1\n',
      '[TREADLING]\n1=1\n2=2\n3=1\n4=2\n');
  const profile = {warpFace: 1, warpBack: 1, weftFace: 1, weftBack: 1};
  const solved = solveStrictTreadlingSequenceProfile(source, profile, {preservePeriod: 2});
  assert.equal(solved.status, 'sequence-unchanged');
  assert.equal(solved.sequence.preservedPickPeriod, 2);
  assert.equal(solved.sequence.profile.preservedPickPeriod, 2);
  const model = parseWholeWifForSequenceRecord(source);
  const comparison = compareWholeDraft({columns: model.columns, rows: model.rows, cells: [...model.cells]},
    {columns: model.columns, rows: model.rows, cells: solved.cells}, 3, {includeChangedRows: true});
  const record = await createSequenceRecord({source, candidateSource: source, model, candidateModel: model,
    evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: 0, afterPenalty: 0,
    changes: solved.changes, lockedPicks: [], protectedRegions: []});
  assert.equal(record.version, 8);
  assert.equal(record.scope.preservedPickPeriod, 2);
  assert.equal((await verifySequenceRecord({source, recordText: JSON.stringify(record)})).verified, true);
  const tampered = structuredClone(record);
  tampered.scope.preservedPickPeriod = 1;
  await assert.rejects(verifySequenceRecord({source, recordText: JSON.stringify(tampered)}), /精确非平凡周期/u);
  const herringbone = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const constrained = solveStrictTreadlingSequenceProfile(herringbone,
    {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 2}, {preservePeriod: 4});
  assert.equal(constrained.status, 'sequence-infeasible');
  assert.equal(constrained.sequence.preservedPickPeriod, 4);
  assert.equal(constrained.sequence.profileInfeasible, true);
  assert.equal(constrained.sequence.minimumPenalty, 132);
  const nearest = constrained.sequence.nearestPeriodResult;
  assert.deepEqual({minimumPenalty: nearest.minimumPenalty, minimumChangedCells: nearest.minimumChangedCells,
    counts: nearest.counts, longest: nearest.longest}, {minimumPenalty: 132, minimumChangedCells: 288,
    counts: {warpFace: 132, warpBack: 0, weftFace: 0, weftBack: 0},
    longest: {warpFace: 2, warpBack: 2, weftFace: 2, weftBack: 2}});
  assert.equal(nearest.spans.length, 24);
  assert.equal(nearest.omittedSpanCount, 108);
  assert.ok(nearest.spans.every(span => span.axis === 'warp' && span.profileKey === 'warpFace'));
  const diagnostic = await createPeriodDiagnosticRecord({source: herringbone,
    floatProfile: {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 2}, preservePeriod: 4,
    startPick: 0, endPick: 23, lockedPicks: [], protectedRegions: []});
  assert.equal(diagnostic.result.minimumPenalty, 132);
  assert.equal(JSON.stringify(diagnostic).includes(herringbone), false);
  assert.equal((await verifyPeriodDiagnosticRecord({source: herringbone, recordText: JSON.stringify(diagnostic)})).verified, true);
  const alteredDiagnostic = structuredClone(diagnostic);
  alteredDiagnostic.result.spans[0].start += 1;
  await assert.rejects(verifyPeriodDiagnosticRecord({source: herringbone, recordText: JSON.stringify(alteredDiagnostic)}), /声明、最近邻跨度或复算指标不一致/u);
  await assert.rejects(verifyPeriodDiagnosticRecord({source: herringbone.replace('Version=1.1', 'Version=1.1\nSource Program=Different'),
    recordText: JSON.stringify(diagnostic)}), /指纹与周期诊断记录不同/u);
});

function makeLargeDomainWif() {
  const lines = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=5', 'Treadles=16',
    'Rising Shed=yes', '[WARP]', 'Threads=5', '[WEFT]', 'Threads=6', '[THREADING]',
    '1=1', '2=2', '3=3', '4=4', '5=5', '[TIEUP]'];
  for (let mask = 1; mask <= 16; mask += 1) {
    const shafts = []; for (let shaft = 1; shaft <= 5; shaft += 1) if (mask & (1 << (shaft - 1))) shafts.push(shaft);
    lines.push(mask + '=' + shafts.join(','));
  }
  lines.push('[TREADLING]', ...Array.from({length: 6}, (_unused, index) => (index + 1) + '=16'));
  return lines.join('\n') + '\n';
}

function makeDomainWif({bits, columns, rows}) {
  const tieup = [];
  for (let mask = 0; mask < 2 ** bits; mask += 1) {
    const shafts = [];
    for (let shaft = 1; shaft <= bits; shaft += 1) if (mask & (1 << (shaft - 1))) shafts.push(shaft);
    tieup.push((mask + 1) + '=' + (shafts.length ? shafts.join(',') : '0'));
  }
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=' + bits,
    'Treadles=' + 2 ** bits, 'Rising Shed=yes', '[WARP]', 'Threads=' + columns, '[WEFT]',
    'Threads=' + rows, '[THREADING]', ...Array.from({length: columns}, (_unused, column) =>
      (column + 1) + '=' + (column % bits + 1)), '[TIEUP]', ...tieup, '[TREADLING]',
    ...Array.from({length: rows}, (_unused, row) => (row + 1) + '=1'), ''].join('\n');
}

function makeBindFloatsCounterexampleWif() {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=3', 'Rising Shed=yes', '[WARP]',
    'Threads=3', '[WEFT]', 'Threads=3', '[THREADING]', '1=1', '2=2', '3=3', '[TIEUP]',
    '1=1', '2=2', '3=3', '[TREADLING]', '1=2,3', '2=1,3', '3=0', ''].join('\n');
}

test('the exact joint sequence search repairs AdaCAD issue 25 without trading a weft bound for a warp violation', () => {
  const source = makeBindFloatsCounterexampleWif();
  const before = parseWholeWif(source);
  const scan = draft => scanWholeDraft({columns: draft.columns, rows: draft.rows, cells: draft.cells}, 2);
  assert.deepEqual(before.cells, [0, 1, 1, 1, 0, 1, 0, 0, 0]);
  const independentWeftPass = replaceTreadling(source, [[2, 3], [1, 3], [3]]);
  assert.deepEqual(scan(parseWholeWif(source)).violations.map(item => item.axis), ['weft']);
  assert.deepEqual(scan(parseWholeWif(independentWeftPass)).violations.map(item => item.axis), ['warp']);
  const joint = solveTreadlingSequence(source, 2);
  assert.equal(joint.sequence.complete, true);
  assert.equal(joint.sequence.minimumPenalty, 0);
  assert.equal(joint.sequence.minimumChangedCells, 1);
  assert.deepEqual(joint.treadling[2], [1]);
  assert.deepEqual(scan({columns: before.columns, rows: before.rows, cells: joint.cells}).violations, []);
  assert.equal(parseWholeWif(source).cells[8], 0);
});

test('sequence records independently replay the original WIF and reject altered claims or another input', async () => {
  const source = makeBindFloatsCounterexampleWif();
  const model = parseWholeWifForSequenceRecord(source);
  const solved = solveTreadlingSequence(source, 2);
  const candidateSource = replaceTreadling(source, solved.treadling);
  const candidateModel = parseWholeWifForSequenceRecord(candidateSource);
  const comparison = compareWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells},
    {columns: candidateModel.columns, rows: candidateModel.rows, cells: candidateModel.cells}, 2);
  const record = await createSequenceRecord({source, candidateSource, model, candidateModel,
    evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: solved.beforePenalty,
    afterPenalty: solved.afterPenalty, changes: solved.changes, lockedPicks: [], protectedRegions: []});
  const replay = await verifySequenceRecord({source, recordText: JSON.stringify(record)});
  assert.equal(replay.verified, true);
  assert.equal(replay.candidateSource, candidateSource);
  assert.deepEqual(replay.record, record);
  const archive = await createSequenceHandoffPackage({sourceWif: source, candidateWif: candidateSource, recordText: JSON.stringify(record)});
  const packageReplay = await readSequenceHandoffPackage(archive);
  assert.equal(packageReplay.verified, true);
  assert.equal(packageReplay.candidateWif, candidateSource);
  assert.equal(packageReplay.sourceWif, source);
  const corruptedArchive = new Uint8Array(archive);
  corruptedArchive[40] ^= 0x01;
  await assert.rejects(readSequenceHandoffPackage(corruptedArchive));
  await assert.rejects(verifySequenceRecord({source: source.replace('Version=1.1', 'Version=1.1\nSource Program=Other input'),
    recordText: JSON.stringify(record)}), /输入指纹不同/u);
  const tampered = structuredClone(record);
  tampered.result.minimumPenalty += 1;
  await assert.rejects(verifySequenceRecord({source, recordText: JSON.stringify(tampered)}), /统计或复算结果不一致/u);
});

test('native liftplan subset record states its expanded original-shaft domain and replays it', async () => {
  const source = makeWif({mode: 'liftplan', picks: [[1], [], [2, 3], [3], [1, 2]]});
  const solved = solveLiftplanSequence(source, 2, {actionDomain: 'per-pick-original-shaft-subsets'});
  const model = parseWholeWifForSequenceRecord(source);
  const candidateSource = replaceLiftplan(source, solved.liftplan);
  const candidateModel = parseWholeWifForSequenceRecord(candidateSource);
  const draft = value => ({columns: value.columns, rows: value.rows, cells: [...value.cells]});
  const comparison = compareWholeDraft(draft(model), draft(candidateModel), 2, {includeChangedRows: true});
  const record = await createSequenceRecord({source, candidateSource, model, candidateModel,
    evidence: {...solved.sequence, requireZeroPenalty: false}, comparison,
    beforePenalty: solved.beforePenalty, afterPenalty: solved.afterPenalty, changes: solved.changes,
    lockedPicks: [], protectedRegions: []});
  assert.equal(record.version, 5);
  assert.equal(record.scope.actionDomain, 'per-pick-original-shaft-subsets');
  const replay = await verifySequenceRecord({source, recordText: JSON.stringify(record)});
  assert.deepEqual(replay.model.cells, solved.cells);
  assert.deepEqual(replay.model.liftplan, solved.liftplan);
  assert.equal(replay.sequence.domain, 'per-pick-original-shaft-subsets');
  const archive = await createSequenceHandoffPackage({sourceWif: source, candidateWif: candidateSource,
    recordText: JSON.stringify(record)});
  const packedReplay = await readSequenceHandoffPackage(archive);
  assert.equal(packedReplay.replay.sequence.domain, 'per-pick-original-shaft-subsets');
  assert.equal(packedReplay.candidateWif, candidateSource);
});

test('exact sequence DP matches a separate exhaustive schedule oracle across shed direction, limits and hard protection', () => {
  for (const mode of ['tieup', 'both']) for (const risingShed of [true, false]) {
    for (const limit of [1, 2]) {
      const source = makeWif({mode, risingShed});
      const options = {startPick: 1, endPick: 4, lockedPicks: [3],
        protectedRegions: [{startRow: 1, endRow: 2, startColumn: 0, endColumn: 1},
          {startRow: 2, endRow: 3, startColumn: 1, endColumn: 2}]};
      const expected = bruteForce(source, limit, options);
      const actual = solveTreadlingSequence(source, limit, options);
      assert.equal(actual.sequence.complete, true);
      assert.deepEqual([actual.afterPenalty, actual.sequence.minimumChangedCells], expected.best.score);
      assert.deepEqual(actual.cells, expected.best.cells);
      const replay = parseWholeWif(replaceTreadling(source, actual.treadling));
      assert.equal(replay.mode, mode);
      assert.deepEqual(replay.cells, actual.cells);
      assert.deepEqual(replay.tieup, expected.model.tieup);
      assert.deepEqual(replay.threading, expected.model.threading);
      for (const row of [0, 3]) assert.deepEqual(actual.treadling[row], expected.model.treadling[row]);
      assert.equal(actual.sequence.patternCount, new Set(actionsFor(expected.model).map(action => rowCells(expected.model, action).join(''))).size);
    }
  }
});

test('only complete monotone schedules are scored; adopted output round-trips every row and leaves the source detached', () => {
  const source = makeWif(); const before = parseWholeWif(source); const snapshot = structuredClone(before);
  const result = solveTreadlingSequence(source, 2);
  const output = replaceTreadling(source, result.treadling); const replay = parseWholeWif(output);
  assert.equal(result.sequence.complete, true);
  assert.ok(result.changes.every(change => change.row >= 0 && change.row < before.rows));
  assert.deepEqual(result.cells, replay.cells);
  assert.equal(penalty(before, result.cells, 2), result.afterPenalty);
  assert.deepEqual(replay.treadling, result.treadling);
  assert.ok(output.startsWith(source.slice(0, source.indexOf('[TREADLING]'))));
  assert.deepEqual(before, snapshot);
});

test('F at least the row count has no hidden wraparound window and one row pattern has one reachable state', () => {
  const source = makeWif();
  const noVertical = solveTreadlingSequence(source, 5);
  assert.equal(noVertical.sequence.states, 1);
  assert.equal(noVertical.afterPenalty, noVertical.sequence.minimumPenalty);
  const oneMode = makeWif({singlePattern: true, picks: Array.from({length: 5}, () => [1])});
  const onlyCurrent = solveTreadlingSequence(oneMode, 3, {lockedPicks: [0, 1, 2, 3, 4]});
  assert.equal(onlyCurrent.sequence.patternCount, 1);
  assert.equal(onlyCurrent.sequence.states, 1);
  assert.equal(onlyCurrent.status, 'sequence-unchanged');
  assert.equal(onlyCurrent.sequence.minimumChangedCells, 0);
});

test('local edit boundaries keep full-draft windows and overlapping protected cells exact', () => {
  const source = makeWif({picks: Array.from({length: 5}, () => [2])});
  const options = {startPick: 1, endPick: 3, lockedPicks: [2],
    protectedRegions: [{startRow: 1, endRow: 1, startColumn: 0, endColumn: 1},
      {startRow: 1, endRow: 1, startColumn: 1, endColumn: 2}]};
  const expected = bruteForce(source, 2, options);
  const actual = solveTreadlingSequence(source, 2, options);
  assert.deepEqual([actual.afterPenalty, actual.sequence.minimumChangedCells], expected.best.score);
  assert.deepEqual(actual.cells, expected.best.cells);
  for (const row of [0, 2, 4]) assert.deepEqual(actual.treadling[row], expected.model.treadling[row]);
  for (const options of [{startPick: 0, endPick: 0}, {startPick: 4, endPick: 4},
    {startPick: 1, endPick: 3, lockedPicks: [1, 2, 3]},
    {startPick: 1, endPick: 3, protectedRegions: [{startRow: 1, endRow: 3, startColumn: 0, endColumn: 4}]}]) {
    const edgeExpected = bruteForce(source, 1, options);
    const edgeActual = solveTreadlingSequence(source, 1, options);
    assert.deepEqual([edgeActual.afterPenalty, edgeActual.sequence.minimumChangedCells], edgeExpected.best.score);
  }
});

test('binary-equivalent aliases preserve unchanged WIF actions and canonicalize changed patterns', () => {
  const source = makeWif({picks: [[4], [1], [1], [1], [1]]})
    .replace('[TIEUP]\n1=1\n2=2\n3=3\n4=1,2,3', '[TIEUP]\n1=1,2,3\n2=1,3\n3=1,2,3\n4=1,3');
  const original = parseWholeWif(source);
  const result = solveTreadlingSequence(source, 2);
  assert.equal(result.sequence.patternCount, 2);
  assert.deepEqual(result.treadling[0], original.treadling[0]);
  assert.deepEqual(result.treadling.slice(1), [[2], [1], [2], [2]]);
  assert.deepEqual(result.changes.map(change => change.after), [[2], [2], [2]]);
  assert.deepEqual(result.changes.map(change => change.row), [1, 3, 4]);
  const allAliases = source.replace('2=1,3', '2=1,2,3').replace('4=1,3', '4=1,2,3');
  const unchanged = parseWholeWif(allAliases);
  const noEdit = solveTreadlingSequence(allAliases, 2);
  assert.equal(noEdit.sequence.patternCount, 1);
  assert.equal(noEdit.status, 'sequence-unchanged');
  assert.deepEqual(noEdit.treadling, unchanged.treadling);
});

test('invalid representations and range, lock, region and budget limits reject without approximation', () => {
  assert.throws(() => solveTreadlingSequence(makeWif({mode: 'liftplan', picks: [[1], [2], [3], [1], [2]]}), 3), /TIEUP.*TREADLING/u);
  const contradictory = makeWif({mode: 'both'}).replace('[LIFTPLAN]\n1=1,2,3', '[LIFTPLAN]\n1=1,2');
  assert.throws(() => solveTreadlingSequence(contradictory, 2), /受动综片不一致/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 0), /浮长上限/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 2, {startPick: 4, endPick: 3}), /末梭/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 2, {lockedPicks: [1, 1]}), /不能重复/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 2,
    {protectedRegions: [{startRow: 0, endRow: 5, startColumn: 0, endColumn: 0}]}), /保护组织块/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 2, {maxChanges: 1}), /字段无效/u);
  assert.throws(() => solveTreadlingSequence(makeWif(), 2, {lockedPicks: [5]}), /保护梭/u);
  assert.throws(() => solveTreadlingSequence('', 2), /WIF/u);
  assert.throws(() => solveTreadlingSequence(makeLargeDomainWif(), 5), /状态数超限/u);
  assert.throws(() => solveTreadlingSequence(makeDomainWif({bits: 2, columns: 2, rows: 31}), 8), /状态数超限/u);
  assert.throws(() => solveTreadlingSequence(makeDomainWif({bits: 6, columns: 6, rows: 160}), 2), /转移预算超限/u);
  assert.throws(() => solveTreadlingSequence(makeDomainWif({bits: 7, columns: 64, rows: 3}), 2), /交点计算预算超限/u);
  assert.ok(SEQUENCE_LIMITS.states > 0);
});
