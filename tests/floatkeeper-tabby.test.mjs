import assert from 'node:assert/strict';
import test from 'node:test';
import {createTabbyPlan} from '../public/floatkeeper/tabby-sequence.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';

function makeWif({mode = 'liftplan', columns = 30, rows = 12, risingShed = true} = {}) {
  const sections = [
    ['WIF', 'Version=1.1'],
    ['CONTENTS', 'WEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\n'
      + (mode === 'liftplan' ? 'LIFTPLAN=yes' : 'TIEUP=yes\nTREADLING=yes'
        + (mode === 'both' ? '\nLIFTPLAN=yes' : ''))],
    ['WEAVING', 'Shafts=4\nTreadles=' + (mode === 'liftplan' ? '0' : '3')
      + '\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + columns],
    ['WEFT', 'Threads=' + rows],
    ['THREADING', Array.from({length: columns}, (_unused, column) =>
      (column + 1) + '=' + (column % 4 + 1)).join('\n')],
  ];
  if (mode !== 'liftplan') {
    sections.push(['TIEUP', '1=1\n2=2,3\n3=4']);
    sections.push(['TREADLING', Array.from({length: rows}, (_unused, row) =>
      (row + 1) + '=' + (row % 3 + 1)).join('\n')]);
  }
  if (mode !== 'tieup') {
    const liftplan = mode === 'both' ? [[1], [2, 3], [4]] : [[1], [2], [3], [4]];
    sections.push(['LIFTPLAN', Array.from({length: rows}, (_unused, row) =>
      (row + 1) + '=' + liftplan[row % liftplan.length].join(',')).join('\n')]);
  }
  return sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n';
}

function rowCells(model, liftplan) {
  return model.threading.map(entry => {
    const threading = Array.isArray(entry) ? entry : [entry];
    const affected = new Set(liftplan);
    const raised = threading.some(shaft => affected.has(shaft));
    return Number(model.risingShed ? raised : !raised);
  });
}

test('liftplan inserts ordered tabby rows and keeps the full rectangular analysis self-consistent', () => {
  const source = makeWif({columns: 30, rows: 24});
  const before = parseWholeWif(source);
  const plan = createTabbyPlan(source, {every: 1, firstAction: [1], secondAction: [2],
    order: 'first-second', limit: 3});
  assert.equal(plan.mode, 'liftplan');
  assert.equal(plan.actionKind, 'shafts');
  assert.equal(plan.limit, 3);
  assert.equal(plan.sourceRows, 24);
  assert.equal(plan.insertedRows, 46);
  assert.equal(plan.totalRows, 70);
  assert.equal(plan.rows.length, plan.totalRows);
  assert.equal(plan.cells.length, plan.columns * plan.totalRows);
  assert.deepEqual(plan.rows.slice(0, 4).map(row => [row.kind, row.sourceRow, row.tabbyIndex, row.action]), [
    ['pattern', 0, null, [1]], ['tabby', null, 0, [1]], ['tabby', null, 1, [2]],
    ['pattern', 1, null, [2]],
  ]);
  assert.deepEqual(plan.rows[1].cells, rowCells(before, [1]));
  assert.deepEqual(plan.rows[2].cells, rowCells(before, [2]));
  assert.deepEqual(plan.analysis, scanWholeDraft({columns: plan.columns, rows: plan.totalRows, cells: plan.cells}, 3,
    {periodic: false}));
  assert.deepEqual(parseWholeWif(source), before);
});

test('tieup and both modes treat tabby actions as treadles and derive their shaft liftplans', () => {
  for (const mode of ['tieup', 'both']) {
    const source = makeWif({mode, columns: 8, rows: 4, risingShed: false});
    const plan = createTabbyPlan(source, {every: 2, firstAction: [1], secondAction: [2, 3],
      order: 'second-first', limit: 4});
    assert.equal(plan.actionKind, 'treadles');
    assert.equal(plan.insertedRows, 2);
    assert.equal(plan.totalRows, 6);
    assert.deepEqual(plan.tabbyActions, {first: [1], second: [2, 3]});
    assert.deepEqual(plan.rows.slice(2, 4).map(row => ({kind: row.kind, tabbyIndex: row.tabbyIndex,
      action: row.action, liftplan: row.liftplan})), [
      {kind: 'tabby', tabbyIndex: 1, action: [2, 3], liftplan: [2, 3, 4]},
      {kind: 'tabby', tabbyIndex: 0, action: [1], liftplan: [1]},
    ]);
    assert.deepEqual(plan.rows[2].cells, rowCells(parseWholeWif(source), [2, 3, 4]));
  }
});

test('alternates a single tabby across groups in the selected start order without a trailing tabby', () => {
  const source = makeWif({mode: 'tieup', columns: 8, rows: 8});
  const plan = createTabbyPlan(source, {every: 2, firstAction: [1], secondAction: [2],
    order: 'second-first', cadence: 'alternating', limit: 3});
  assert.equal(plan.cadence, 'alternating');
  assert.equal(plan.totalRows, 11);
  assert.deepEqual(plan.rows.map(row => row.kind === 'pattern' ? row.sourceRow : ['A', 'B'][row.tabbyIndex]),
    [0, 1, 'B', 2, 3, 'A', 4, 5, 'B', 6, 7]);
  assert.deepEqual(plan.rows[2].liftplan, [2, 3]);
});

test('leading placement starts before the first full group and covers the partial final group', () => {
  const source = makeWif({mode: 'both', columns: 8, rows: 5, risingShed: false});
  const options = {every: 2, firstAction: [1], secondAction: [2], order: 'second-first',
    cadence: 'alternating', placement: 'before', limit: 3};
  const summarize = plan => plan.rows.map(row => row.kind === 'pattern' ? row.sourceRow : ['A', 'B'][row.tabbyIndex]);
  const plan = createTabbyPlan(source, options);
  assert.equal(plan.placement, 'before');
  assert.equal(plan.insertedRows, 3);
  assert.deepEqual(summarize(plan), ['B', 0, 1, 'A', 2, 3, 'B', 4]);
  assert.deepEqual(summarize(createTabbyPlan(source, {...options, cadence: 'pair'})),
    ['B', 'A', 0, 1, 'B', 'A', 2, 3, 'B', 'A', 4]);
  assert.deepEqual(summarize(createTabbyPlan(source, {...options, every: 64})), ['B', 0, 1, 2, 3, 4]);
});

test('checks plain weave against actual crossings, not against distinct treadle names', () => {
  const source = makeWif({mode: 'tieup', columns: 8, rows: 5, risingShed: false})
    .replace('1=1\n2=2,3\n3=4', '1=1,3\n2=2,4\n3=1,3');
  const options = {every: 1, firstAction: [1], secondAction: [2], order: 'first-second',
    cadence: 'alternating', placement: 'before', limit: 3};
  const valid = createTabbyPlan(source, options);
  assert.deepEqual(valid.tabbyStructure, {validPlainWeave: true, nonAlternatingPairsA: [],
    nonAlternatingPairsB: [], sameStateEnds: []});
  const same = createTabbyPlan(source, {...options, secondAction: [3]});
  assert.equal(same.tabbyStructure.validPlainWeave, false);
  assert.deepEqual(same.tabbyStructure.sameStateEnds, [1, 2, 3, 4, 5, 6, 7, 8]);
  const threaded = source.replace('2=2\n3=3', '2=1,2\n3=3');
  const broken = createTabbyPlan(threaded, options);
  assert.deepEqual(broken.tabbyStructure, {validPlainWeave: false, nonAlternatingPairsA: [1, 2],
    nonAlternatingPairsB: [], sameStateEnds: [2]});
});

test('rejects malformed options, unsupported actions, duplicate tabby actions, and preserves input', () => {
  const source = makeWif({columns: 6, rows: 3});
  const original = source;
  const valid = {every: 1, firstAction: [1], secondAction: [2], order: 'first-second', limit: 3};
  for (const options of [
    {...valid, extra: true}, {...valid, cadence: 'triple'}, {...valid, cadence: undefined},
    {...valid, placement: 'both'}, {...valid, placement: undefined},
    {...valid, every: 0}, {...valid, every: 65}, {...valid, limit: 0}, {...valid, limit: 65},
    {...valid, order: 'second-first-first'}, {...valid, firstAction: []},
    {...valid, firstAction: [0]}, {...valid, secondAction: [5]}, {...valid, secondAction: [2, 2]},
    {...valid, secondAction: [1]}, {...valid, firstAction: [1, 2], secondAction: [2, 1]},
  ]) assert.throws(() => createTabbyPlan(source, options));
  assert.throws(() => createTabbyPlan(source, {every: 1, firstAction: [1], secondAction: [2],
    order: 'first-second', limit: 3, get extra() { return true; }}));
  assert.equal(source, original);
  assert.deepEqual(parseWholeWif(source), parseWholeWif(original));
});

test('rejects actions beyond the dimension of the selected representation', () => {
  const source = makeWif({mode: 'liftplan'});
  assert.throws(() => createTabbyPlan(source, {every: 1, firstAction: [1], secondAction: [5],
    order: 'first-second', limit: 3}));
});
