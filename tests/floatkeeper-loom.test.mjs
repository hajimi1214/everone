import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveShaftPlan, renderWeavingWif } from '../public/floatkeeper/loom.mjs';

function makeDraft(rows) {
  return { schemaVersion: 1, columns: rows[0].length, rows: rows.length, maxFloat: 2,
    cells: rows.flat(), locked: Array(rows.length * rows[0].length).fill(false) };
}

function independentlyReconstruct(plan) {
  return plan.liftplan.flatMap(lifted => plan.threading.map(shaft => lifted.includes(shaft) ? 1 : 0));
}

function parseWeavingWif(text) {
  const sections = new Map();
  let section = null;
  for (const sourceLine of text.split(/\r?\n/)) {
    const line = sourceLine.trim();
    if (!line || line.startsWith(';')) continue;
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      section = new Map();
      sections.set(header[1], section);
      continue;
    }
    const divider = line.indexOf('=');
    assert.ok(section && divider > 0);
    const key = line.slice(0, divider);
    assert.equal(section.has(key), false);
    section.set(key, line.slice(divider + 1));
  }
  const integers = value => value.split(',').map(Number).filter(number => number > 0);
  const columns = Number(sections.get('WARP').get('Threads'));
  const rows = Number(sections.get('WEFT').get('Threads'));
  const cells = [];
  for (let row = 1; row <= rows; row += 1) {
    const treadles = integers(sections.get('TREADLING').get(String(row)));
    const lifted = new Set(treadles.flatMap(treadle =>
      integers(sections.get('TIEUP').get(String(treadle)))));
    for (let column = 1; column <= columns; column += 1) {
      const shaft = Number(sections.get('THREADING').get(String(column)));
      cells.push(lifted.has(shaft) ? 1 : 0);
    }
  }
  return { sections, cells };
}

test('identical column histories share a shaft and different histories never do', () => {
  const draft = makeDraft([
    [0, 1, 0, 1, 0, 1],
    [1, 0, 1, 0, 1, 0],
    [0, 1, 0, 1, 0, 1],
    [1, 0, 1, 0, 1, 0]
  ]);
  const plan = deriveShaftPlan(draft);
  assert.equal(plan.shafts, 2);
  assert.deepEqual(plan.threading, [1, 2, 1, 2, 1, 2]);
  assert.deepEqual(plan.shaftColumns, [[1, 3, 5], [2, 4, 6]]);
  assert.deepEqual(plan.liftplan, [[2], [1], [2], [1]]);
  assert.deepEqual(independentlyReconstruct(plan), draft.cells);
});

test('a never-lifted warp group remains threaded and an empty pick is not invented', () => {
  const draft = makeDraft([
    [0, 0, 0, 0],
    [0, 0, 1, 1],
    [0, 1, 0, 1],
    [0, 1, 1, 0]
  ]);
  const plan = deriveShaftPlan(draft);
  assert.equal(plan.shafts, 4);
  assert.deepEqual(plan.liftplan[0], []);
  assert.deepEqual(plan.threading, [1, 2, 3, 4]);
  const parsed = parseWeavingWif(renderWeavingWif(draft));
  assert.equal(parsed.sections.get('WEAVING').get('Shafts'), '5');
  assert.equal(parsed.sections.get('WEAVING').get('Treadles'), '5');
  assert.equal(parsed.sections.get('THREADING').get('1'), '1');
  assert.equal(parsed.sections.get('TIEUP').get('5'), '5');
  assert.equal(parsed.sections.get('TREADLING').get('1'), '5');
  assert.deepEqual(parsed.cells, draft.cells);
});

test('the independent-lift grouping is exact for all binary 4×4 drawdowns', () => {
  for (let mask = 0; mask < 65536; mask += 1) {
    const rows = Array.from({ length: 4 }, (_, row) =>
      Array.from({ length: 4 }, (_, column) => (mask >>> (4 * row + column)) & 1));
    const draft = makeDraft(rows);
    const plan = deriveShaftPlan(draft);
    const independentSignatures = new Set(Array.from({ length: 4 }, (_, column) =>
      rows.map(row => row[column]).join(',')));
    assert.equal(plan.shafts, independentSignatures.size);
    assert.deepEqual(independentlyReconstruct(plan), draft.cells);
  }
});

test('shaft planning neither mutates the draft nor shares output arrays', () => {
  const draft = makeDraft(Array.from({ length: 4 }, () => [0, 1, 0, 1]));
  const before = JSON.stringify(draft);
  const first = deriveShaftPlan(draft);
  first.threading[0] = 100;
  first.shaftColumns[0][0] = 100;
  first.liftplan[0][0] = 100;
  assert.equal(JSON.stringify(draft), before);
  assert.deepEqual(independentlyReconstruct(deriveShaftPlan(draft)), draft.cells);
  assert.throws(() => deriveShaftPlan({ ...draft, cells: [] }));
});

test('standard WIF direct tie-up and simultaneous treadling reconstruct the exact asymmetric drawdown', () => {
  const draft = makeDraft([
    [0, 0, 1, 1, 0, 1],
    [1, 0, 0, 1, 1, 0],
    [1, 1, 0, 0, 1, 1],
    [0, 1, 1, 0, 0, 1]
  ]);
  const wif = renderWeavingWif(draft);
  const parsed = parseWeavingWif(wif);
  assert.equal(parsed.sections.get('WIF').get('Version'), '1.1');
  assert.equal(parsed.sections.get('WIF').get('Date'), 'April 20, 1997');
  assert.equal(parsed.sections.get('WIF').get('Developers'), 'https://github.com/hajimi1214/everone');
  assert.equal(parsed.sections.get('WEAVING').get('Rising Shed'), 'true');
  assert.equal(parsed.sections.get('WARP').get('Units'), 'Centimeters');
  assert.equal(parsed.sections.get('WEFT').has('Spacing'), false);
  assert.equal(parsed.sections.get('WARP').has('Thickness'), false);
  assert.ok(Number(parsed.sections.get('WEAVING').get('Treadles')) > 0);
  assert.equal(Number(parsed.sections.get('WEAVING').get('Shafts')), deriveShaftPlan(draft).shafts);
  for (const section of parsed.sections.keys()) {
    if (section !== 'WIF' && section !== 'CONTENTS') {
      assert.equal(parsed.sections.get('CONTENTS').get(section), 'true');
    }
  }
  assert.deepEqual(parsed.cells, draft.cells);
  assert.match(wif, /\r\n/);
  assert.equal([...wif].every(character => character.codePointAt(0) <= 127), true);
});

test('WIF zero picks and permanently lowered shafts keep declared dimensions without inventing lifts', () => {
  const draft = makeDraft([
    [0, 0, 0, 0],
    [0, 0, 1, 1],
    [0, 1, 0, 1],
    [0, 1, 1, 0]
  ]);
  const parsed = parseWeavingWif(renderWeavingWif(draft));
  assert.equal(parsed.sections.get('TREADLING').get('1'), '5');
  assert.equal(parsed.sections.get('WARP').get('Threads'), '4');
  assert.equal(parsed.sections.get('WEFT').get('Threads'), '4');
  assert.equal(parsed.sections.get('THREADING').get('1'), '1');
  assert.deepEqual(parsed.cells, draft.cells);
  assert.throws(() => renderWeavingWif({ ...draft, cells: [] }));
});
