import assert from 'node:assert/strict';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {findTargetRepairs} from '../public/floatkeeper/target-repair.mjs';
import {suggestTreadlingRepair} from '../public/floatkeeper/whole-repair.mjs';

function makeModel({threading, tieup = null, treadling = null, liftplan = null, shafts = 5, risingShed = true}) {
  const entries = picks => picks.map((pick, index) =>
    (index + 1) + '=' + ([].concat(pick).join(',') || '0')).join('\n');
  const sections = {THREADING: threading};
  if (tieup !== null) sections.TIEUP = tieup;
  if (treadling !== null) sections.TREADLING = treadling;
  if (liftplan !== null) sections.LIFTPLAN = liftplan;
  const source = '[WIF]\nVersion=1.1\n[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\n'
    + Object.keys(sections).map(name => name + '=yes').join('\n')
    + '\n[WEAVING]\nShafts=' + shafts + '\nTreadles=' + (tieup?.length ?? 0)
    + '\nRising Shed=' + risingShed + '\n[WARP]\nThreads=' + threading.length
    + '\n[WEFT]\nThreads=' + (treadling ?? liftplan).length + '\n'
    + Object.entries(sections).map(([name, picks]) => '[' + name + ']\n' + entries(picks)).join('\n') + '\n';
  return parseWholeWif(source);
}

function analyze(model, limit) {
  return scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);
}

function asymmetric(mode, risingShed) {
  const threading = [1, [2, 1], 3, 4, 2, [3, 4], 5, 1];
  const tieup = [[1, 2], [3, 4], [5], [], [2, 5], [2, 1]];
  const treadling = [[2, 1], [1], [6], [], [3, 5], [4], [2, 5]];
  const liftplan = treadling.map(picks => [...new Set(picks.flatMap(treadle => tieup[treadle - 1]))]);
  return makeModel({threading, shafts: 5, risingShed,
    ...(mode === 'liftplan' ? {liftplan} : {tieup, treadling, ...(mode === 'both' ? {liftplan} : {})})});
}

function actions(model, row) {
  if (model.mode === 'liftplan') {
    return Array.from({length: model.shafts}, (_unused, index) => {
      const shaft = index + 1;
      const source = model.liftplan[row];
      return (source.includes(shaft) ? source.filter(value => value !== shaft) : [...source, shaft])
        .sort((first, second) => first - second);
    });
  }
  const available = Array.from({length: model.treadles}, (_unused, index) => [index + 1]);
  available.push(...model.treadling);
  return [...new Map(available.map(picks => {
    const ordered = [...picks].sort((first, second) => first - second);
    return [ordered.join(','), ordered];
  })).values()];
}

function trialCells(model, row, picks) {
  const selected = new Set(model.mode === 'liftplan' ? picks : picks.flatMap(treadle => model.tieup[treadle - 1]));
  const cells = [...model.cells];
  for (let column = 0; column < model.columns; column += 1) {
    const affected = [].concat(model.threading[column]).some(shaft => selected.has(shaft));
    cells[row * model.columns + column] = Number(model.risingShed ? affected : !affected);
  }
  return cells;
}

function fullPenalty(model, cells, limit) {
  let total = 0;
  function count(values) {
    for (let start = 0; start + limit < values.length; start += 1) {
      if (values.slice(start, start + limit + 1).every(value => value === values[start])) total += 1;
    }
  }
  for (let row = 0; row < model.rows; row += 1) count(cells.slice(row * model.columns, (row + 1) * model.columns));
  for (let column = 0; column < model.columns; column += 1) {
    count(Array.from({length: model.rows}, (_unused, row) => cells[row * model.columns + column]));
  }
  return total;
}

function remainingRun(model, cells, target) {
  const values = target.axis === 'warp'
    ? Array.from({length: model.rows}, (_unused, row) => cells[row * model.columns + target.line])
    : cells.slice(target.line * model.columns, (target.line + 1) * model.columns);
  let remaining = 0;
  for (let start = 0; start < values.length;) {
    let end = start + 1;
    while (end < values.length && values[end] === values[start]) end += 1;
    if (values[start] === target.value && start < target.start + target.length && end > target.start) {
      remaining = Math.max(remaining, end - start);
    }
    start = end;
  }
  return remaining;
}

function best(candidates, keys) {
  return [...candidates].sort((first, second) => {
    for (const key of [...keys, 'row']) {
      if (first[key] !== second[key]) return first[key] - second[key];
    }
    for (let index = 0; index < Math.min(first.picks.length, second.picks.length); index += 1) {
      if (first.picks[index] !== second.picks[index]) return first.picks[index] - second.picks[index];
    }
    return first.picks.length - second.picks.length;
  })[0];
}

function bruteSearch(model, analysis, target,
  {startPick = 0, endPick = model.rows - 1, lockedPicks = [], protectedRegions = []} = {}) {
  const candidates = [];
  let evaluations = 0;
  let editablePicks = 0;
  const beforePenalty = fullPenalty(model, model.cells, analysis.limit);
  for (let row = startPick; row <= endPick; row += 1) {
    if (lockedPicks.includes(row) || (target.axis === 'weft' ? row !== target.line
      : row < target.start || row >= target.start + target.length)) continue;
    editablePicks += 1;
    for (const picks of actions(model, row)) {
      evaluations += 1;
      const cells = trialCells(model, row, picks);
      if (cells.some((value, index) => value !== model.cells[index] && protectedRegions.some(region =>
        row >= region.startRow && row <= region.endRow
        && index % model.columns >= region.startColumn && index % model.columns <= region.endColumn))) continue;
      const changedCells = cells.reduce((sum, value, index) => sum + Number(value !== model.cells[index]), 0);
      const remaining = remainingRun(model, cells, target);
      if (!changedCells || remaining >= target.length) continue;
      candidates.push({row, picks, changedCells, remaining, afterPenalty: fullPenalty(model, cells, analysis.limit)});
    }
  }
  const shortest = best(candidates, ['remaining', 'afterPenalty', 'changedCells']);
  const within = candidates.filter(option => option.remaining <= analysis.limit);
  const least = within.length ? within : candidates.filter(option => option.remaining === shortest?.remaining);
  const winners = [
    ['shortest', shortest],
    ['least-change', best(least, ['changedCells', 'afterPenalty'])],
    ['non-worsening', best(candidates.filter(option => option.afterPenalty <= beforePenalty),
      ['remaining', 'afterPenalty', 'changedCells'])],
  ];
  const options = [];
  for (const [kind, candidate] of winners) {
    if (!candidate || options.some(option => option.row === candidate.row
      && option.picks.join(',') === candidate.picks.join(','))) continue;
    options.push({...candidate, kind});
  }
  return {target: {...target}, limit: analysis.limit, beforePenalty, evaluations, editablePicks,
    shorteningCount: candidates.length, options};
}

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function chineseError(action) {
  assert.throws(action, error => /[\u4e00-\u9fff]/u.test(error.message));
}

test('independent full-scan oracle agrees on asymmetric rising/sinking tieup and multi-shaft liftplan targets', () => {
  let checked = 0;
  for (const mode of ['tieup', 'both', 'liftplan']) {
    for (const risingShed of [true, false]) {
      const model = freeze(asymmetric(mode, risingShed));
      for (const limit of [1, 2]) {
        const analysis = freeze(analyze(model, limit));
        for (const target of analysis.violations) {
          for (const settings of [{}, {startPick: 1, endPick: 5, lockedPicks: [2, 6]},
            {lockedPicks: [6], protectedRegions: [{startRow: 0, endRow: 2, startColumn: 0, endColumn: 1},
              {startRow: 1, endRow: 5, startColumn: 1, endColumn: 3}]}]) {
            freeze(settings);
            const result = findTargetRepairs(model, analysis, target, settings);
            assert.deepEqual(result, bruteSearch(model, analysis, target, settings));
            assert.deepEqual(findTargetRepairs(model, analysis, target, settings), result);
            assert.notEqual(result.target, target);
            checked += 1;
          }
        }
      }
    }
  }
  assert.ok(checked > 40);
});

test('warp candidates must change the selected crossing, including masked multi-shaft removals', () => {
  for (const risingShed of [true, false]) {
    const models = [
      makeModel({threading: [1, 2], tieup: [[1], [1, 2]], treadling: [[1], [1], [1]], shafts: 2, risingShed}),
      makeModel({threading: [[1, 2], 3], liftplan: [[1, 2], [1, 2], [1, 2]], shafts: 3, risingShed}),
    ];
    for (const model of models) {
      const analysis = analyze(model, 1);
      const target = analysis.violations.find(span => span.axis === 'warp' && span.line === 0);
      const result = findTargetRepairs(model, analysis, target);
      assert.deepEqual(result, bruteSearch(model, analysis, target));
      assert.ok(result.evaluations > 0);
      assert.equal(result.shorteningCount, 0);
      assert.deepEqual(result.options, []);
    }
  }
});

test('targeted protection filters crossings rather than locking an entire eligible pick', () => {
  for (const mode of ['tieup', 'liftplan']) {
    for (const risingShed of [true, false]) {
      const model = makeModel({threading: [[1, 2], 1, 2, [2, 1]], shafts: 2, risingShed,
        ...(mode === 'tieup' ? {tieup: [[1, 2], [1], [2]], treadling: [[1]]} : {liftplan: [[1, 2]]})});
      const analysis = analyze(model, 2);
      const target = analysis.violations[0];
      const protectedRegions = [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1},
        {startRow: 0, endRow: 0, startColumn: 3, endColumn: 3}];
      const result = findTargetRepairs(model, analysis, target, {protectedRegions});
      assert.deepEqual(result, bruteSearch(model, analysis, target, {protectedRegions}));
      assert.equal(result.editablePicks, 1);
      assert.equal(result.shorteningCount, 1);
      assert.deepEqual(result.options, [{row: 0, picks: mode === 'tieup' ? [2] : [1],
        changedCells: 1, remaining: 2, afterPenalty: 0, kind: 'shortest'}]);
      const blocked = findTargetRepairs(model, analysis, target, {protectedRegions: [...protectedRegions,
        {startRow: 0, endRow: 0, startColumn: 2, endColumn: 2}]});
      assert.equal(blocked.editablePicks, 1);
      assert.equal(blocked.evaluations, result.evaluations);
      assert.equal(blocked.shorteningCount, 0);
      assert.deepEqual(blocked.options, []);
      assert.deepEqual(findTargetRepairs(model, analysis, target, {protectedRegions: []}),
        findTargetRepairs(model, analysis, target));
      assert.throws(() => findTargetRepairs(model, analysis, target, {lockedPicks: [0],
        protectedRegions: [{startRow: 0, endRow: 1, startColumn: 0, endColumn: 0}]}), /保护组织块/u);
    }
  }
});

test('weft remaining spans include extensions outside the original target footprint', () => {
  for (const risingShed of [true, false]) {
    const model = makeModel({threading: [1, 2, 3, 4, 5, 6, 7, 8, 9], shafts: 9, risingShed,
      tieup: [[3, 4, 5, 6, 7], [1, 2, 3, 4, 6, 7, 8, 9], [1, 2, 3, 4, 5, 7, 8, 9]], treadling: [[1]]});
    const analysis = analyze(model, 3);
    const target = analysis.violations.find(span => span.axis === 'weft');
    const result = findTargetRepairs(model, analysis, target);
    assert.deepEqual(result, bruteSearch(model, analysis, target));
    assert.equal(result.evaluations, 3);
    assert.equal(result.shorteningCount, 1);
    assert.deepEqual(result.options, [{row: 0, picks: [2], changedCells: 5, remaining: 4, afterPenalty: 2, kind: 'shortest'}]);
  }
});

test('three distinct witnesses expose exact shortest, within-limit least-change and non-worsening tradeoffs', () => {
  const model = makeModel({threading: [1, 2, 3, 4, 5, 6, 7, 8, 9], shafts: 9,
    tieup: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 4, 5, 7, 8], [1, 2, 3, 4, 6, 7, 8, 9], []],
    treadling: [[4], [4], [1], [4], [4]]});
  const analysis = analyze(model, 2);
  const target = analysis.violations.find(span => span.axis === 'weft' && span.line === 2);
  const result = findTargetRepairs(model, analysis, target);
  assert.deepEqual(result, bruteSearch(model, analysis, target));
  assert.equal(result.beforePenalty, 35);
  assert.deepEqual(result.options, [
    {row: 2, picks: [4], changedCells: 9, remaining: 0, afterPenalty: 62, kind: 'shortest'},
    {row: 2, picks: [2], changedCells: 3, remaining: 2, afterPenalty: 37, kind: 'least-change'},
    {row: 2, picks: [3], changedCells: 1, remaining: 4, afterPenalty: 35, kind: 'non-worsening'},
  ]);
});

test('inclusive zero-based ranges, protected rows and an unreachable limit keep the single-pick domain exact', () => {
  const model = makeModel({threading: [1], shafts: 1, liftplan: [[], [1], [1], [1], [1], [1], [1], [1], []]});
  const analysis = analyze(model, 2);
  const target = analysis.violations[0];
  for (const settings of [{}, {startPick: 2, endPick: 6, lockedPicks: [4, 0]},
    {startPick: 0, endPick: 0}, {lockedPicks: [7, 6, 5, 4, 3, 2, 1]}]) {
    assert.deepEqual(findTargetRepairs(model, analysis, target, settings), bruteSearch(model, analysis, target, settings));
  }
  const result = findTargetRepairs(model, analysis, target);
  assert.equal(result.shorteningCount, 7);
  assert.deepEqual(result.options, [{row: 4, picks: [], changedCells: 1, remaining: 3, afterPenalty: 2, kind: 'shortest'}]);
  const weftModel = asymmetric('tieup', true);
  const weftAnalysis = analyze(weftModel, 1);
  const weft = weftAnalysis.violations.find(span => span.axis === 'weft' && span.line > 0);
  assert.equal(findTargetRepairs(weftModel, weftAnalysis, weft, {endPick: weft.line - 1}).editablePicks, 0);
  assert.equal(findTargetRepairs(weftModel, weftAnalysis, weft, {lockedPicks: [weft.line]}).evaluations, 0);
});

test('numeric action IDs break ties and duplicate criteria retain only their first label', () => {
  const tieup = Array.from({length: 10}, () => [1, 2, 3, 4]);
  tieup[1] = [1, 3];
  tieup[9] = [1, 3];
  const models = [makeModel({threading: [1, 2, 3, 4], shafts: 4, tieup, treadling: [[1]]}),
    makeModel({threading: [2, 10, 2, 10], shafts: 10, liftplan: [[10, 2]]})];
  for (const model of models) {
    const analysis = analyze(model, 2);
    const result = findTargetRepairs(model, analysis, analysis.violations[0]);
    assert.deepEqual(result, bruteSearch(model, analysis, analysis.violations[0]));
    assert.equal(result.options.length, 1);
    assert.equal(result.options[0].kind, 'shortest');
    assert.deepEqual(result.options[0].picks, [2]);
    result.options[0].picks.push(999);
    assert.deepEqual(findTargetRepairs(model, analysis, analysis.violations[0]).options[0].picks, [2]);
  }
});

test('wrong, nonmaximal, stale and wrapping targets are rejected in Chinese', () => {
  const model = makeModel({threading: [1], shafts: 1, liftplan: [[], [1], [1], [1], [], []]});
  const analysis = analyze(model, 1);
  const target = analysis.violations[0];
  for (const patch of [{axis: 'other'}, {line: 1}, {start: -1}, {start: 6}, {length: 0}, {length: 6},
    {value: 0}, {value: true}, {line: '0'}, {length: 2}, {start: 2, length: 2}]) {
    chineseError(() => findTargetRepairs(model, analysis, {...target, ...patch}));
  }
  for (const index of [0, 2, 4]) {
    const stale = structuredClone(model);
    stale.cells[index] = 1 - stale.cells[index];
    chineseError(() => findTargetRepairs(stale, analysis, target));
  }
  chineseError(() => findTargetRepairs(model, {...analysis, columns: 2}, target));
  chineseError(() => findTargetRepairs(model, {...analysis, periodic: true}, target));
});

test('direct dual models validate exact shaft agreement even when an unthreaded shaft cannot change crossings', () => {
  const model = makeModel({threading: [[1, 2], 1, 2], shafts: 3, tieup: [[1, 2], [1, 2, 3], [2]],
    treadling: [[1], [1], [1]], liftplan: [[1, 2], [2, 1], [1, 2]]});
  const saved = structuredClone(model);
  const analysis = analyze(model, 1);
  const target = analysis.violations[0];
  assert.deepEqual(findTargetRepairs(model, analysis, target), bruteSearch(model, analysis, target));
  assert.deepEqual(suggestTreadlingRepair(model, 1, {maxChanges: 0}).cells, model.cells);
  for (const change of [
    invalid => { invalid.liftplan[2] = [1, 2, 3]; },
    invalid => { invalid.treadling[2] = [2]; },
    invalid => { invalid.tieup[0] = [1, 2, 3]; },
    invalid => { invalid.cells[invalid.cells.length - 1] = 0; },
    invalid => { invalid.liftplan = null; },
    invalid => { invalid.treadling = null; }
  ]) {
    const invalid = structuredClone(model);
    change(invalid);
    chineseError(() => findTargetRepairs(invalid, analysis, target, {lockedPicks: [0, 1, 2]}));
    chineseError(() => suggestTreadlingRepair(invalid, 1, {maxChanges: 0}));
  }
  assert.deepEqual(model, saved);
});

test('invalid numeric source references and malformed editing ranges cannot silently yield exhaustion', () => {
  const model = asymmetric('tieup', true);
  const analysis = analyze(model, 1);
  const target = analysis.violations[0];
  for (const settings of [{startPick: -1}, {endPick: model.rows}, {startPick: 3, endPick: 2},
    {lockedPicks: [1, 1]}, {lockedPicks: [-1]}, {lockedPicks: [model.rows]}, {lockedPicks: ['1']},
    {lockedPicks: Array(1)}, {lockedPicks: null}, {maxChanges: 1}]) {
    chineseError(() => findTargetRepairs(model, analysis, target, settings));
  }
  for (const [field, value] of [['threading', 0], ['tieup', [6]], ['treadling', [0]]]) {
    const invalid = structuredClone(model);
    invalid[field][0] = value;
    chineseError(() => findTargetRepairs(invalid, analysis, target));
  }
  const lifting = asymmetric('liftplan', false);
  const liftingAnalysis = analyze(lifting, 1);
  lifting.liftplan[0] = [NaN];
  chineseError(() => findTargetRepairs(lifting, liftingAnalysis, liftingAnalysis.violations[0]));
});

test('candidate and crossing work caps reject in preflight instead of reporting an empty search', () => {
  const candidateModel = makeModel({threading: [1], shafts: 1,
    tieup: Array.from({length: 512}, () => [1]), treadling: Array.from({length: 512}, () => [1])});
  const candidateAnalysis = analyze(candidateModel, 1);
  assert.throws(() => findTargetRepairs(candidateModel, candidateAnalysis, candidateAnalysis.violations[0]),
    /候选评估预算超限/u);
  const crossingModel = makeModel({threading: Array(512).fill(1), shafts: 1,
    tieup: Array.from({length: 512}, () => [1]), treadling: Array.from({length: 164}, () => [1])});
  const crossingAnalysis = analyze(crossingModel, 1);
  assert.throws(() => findTargetRepairs(crossingModel, crossingAnalysis, crossingAnalysis.violations[0]),
    /交点访问预算超限/u);
});
