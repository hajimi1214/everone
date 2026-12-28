import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {exportTreadleReductionWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {solveTreadleReduction} from '../public/floatkeeper/treadle-reduction.mjs';

function makeDraft(treadleSets, rowTreadles) {
  return ['[WIF]', 'Version=1.1', 'Source Program=Test', '', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes', '',
    '[WEAVING]', 'Shafts=3', 'Treadles=' + treadleSets.length, 'Rising Shed=yes', '', '[WARP]', 'Threads=6', '', '[WEFT]', 'Threads=' + rowTreadles.length, '',
    '[THREADING]', ...Array.from({length: 6}, (_value, index) => (index + 1) + '=' + (index % 3 + 1)), '', '[TIEUP]', ...treadleSets.map((pick, index) => (index + 1) + '=' + pick.join(',')), '',
    '[TREADLING]', ...rowTreadles.map((treadle, index) => (index + 1) + '=' + treadle), '', '[NOTES]', '1=Source draft for regression tests.', ''].join('\n');
}

const family = [[1, 2], [2, 3], [1, 3], [1, 2, 3]];

function bitCount(value) {
  let remaining = value;
  let count = 0;
  while (remaining > 0) {
    count += remaining & 1;
    remaining = Math.floor(remaining / 2);
  }
  return count;
}

function minimumBasisSize(targets) {
  let minimum = Infinity;
  for (let basisMask = 1; basisMask < 128; basisMask += 1) {
    const size = bitCount(basisMask);
    if (size >= minimum) continue;
    const basis = Array.from({length: 7}, (_unused, index) => index + 1)
      .filter((_candidate, index) => basisMask & (1 << index));
    const covered = targets.every(target => basis.some(first => first === target)
      || basis.some((first, index) => basis.slice(index + 1).some(second => (first | second) === target)));
    if (covered) minimum = size;
  }
  return minimum;
}

test('public Pankratz herringbone sample proves its four-treadle minimum', () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const model = parseWholeWif(source);
  const result = solveTreadleReduction(model, {maxTreadles: 8, maxPressed: 2});
  assert.equal(model.columns, 48);
  assert.equal(model.rows, 24);
  assert.equal(result.status, 'feasible');
  assert.equal(result.minimumProven, true);
  assert.equal(result.minimumTreadles, 4);
  assert.equal(result.tieup.length, 4);
});

test('intersection closure preserves the exact minimum for all 127 three-shaft target families', () => {
  for (let familyMask = 1; familyMask < 128; familyMask += 1) {
    const targets = Array.from({length: 7}, (_unused, index) => index + 1)
      .filter((_target, index) => familyMask & (1 << index));
    const model = {shafts: 3, rows: targets.length, effectiveLiftplan: targets.map(target =>
      Array.from({length: 3}, (_unused, index) => index + 1).filter(shaft => target & (1 << (shaft - 1))))};
    const expected = minimumBasisSize(targets);
    const result = solveTreadleReduction(model, {maxTreadles: 7, maxPressed: 2});
    assert.equal(result.status, 'feasible', 'target family ' + familyMask);
    assert.equal(result.minimumProven, true, 'target family ' + familyMask);
    assert.equal(result.minimumTreadles, expected, 'target family ' + familyMask);
  }
});

test('two-treadle WIF export preserves threading, effective lift plan, drawdown and source notes', () => {
  const source = makeDraft(family, [1, 2, 3, 4]);
  const before = parseWholeWif(source);
  const plan = solveTreadleReduction(before, {maxTreadles: 3, maxPressed: 2});
  assert.equal(plan.status, 'feasible');
  assert.equal(plan.tieup.length, 3);
  assert.ok(plan.treadling.every(pick => pick.length <= 2));
  const exported = exportTreadleReductionWif(source, plan);
  const after = parseWholeWif(exported.source);
  assert.deepEqual(after.threading, before.threading);
  assert.deepEqual(after.effectiveLiftplan, before.effectiveLiftplan);
  assert.deepEqual(after.cells, before.cells);
  assert.equal(after.mode, 'tieup');
  assert.match(exported.source, /Source draft for regression tests/u);
  assert.match(exported.source, /simultaneously pressed treadles/u);
});

test('complete pair search proves a triangle cannot fit two treadles', () => {
  const model = parseWholeWif(makeDraft([[1, 2], [2, 3], [1, 3]], [1, 2, 3]));
  const result = solveTreadleReduction(model, {maxTreadles: 2, maxPressed: 2});
  assert.equal(result.status, 'infeasible');
  assert.equal(result.proof, 'finite-treadle-pattern-pair-search-complete');
});

test('an exhausted minimum search retains its feasible witness without claiming minimality', () => {
  const model = parseWholeWif(makeDraft(family, [1, 2, 3, 4]));
  const result = solveTreadleReduction(model, {maxTreadles: 4, maxPressed: 2, maxStates: 1});
  assert.equal(result.status, 'feasible');
  assert.equal(result.minimumProven, false);
  assert.equal(result.minimumTreadles, result.tieup.length);
  assert.equal(result.minimumSearchReason, 'search-state-limit');
  for (const [row, pressed] of result.treadling.entries()) {
    const lifts = [...new Set(pressed.flatMap(treadle => result.tieup[treadle - 1]))].sort((left, right) => left - right);
    assert.deepEqual(lifts, model.effectiveLiftplan[row]);
  }
});

test('one-treadle mode reports exact distinct-pattern feasibility, while search exhaustion is unknown', () => {
  const model = parseWholeWif(makeDraft(family, [1, 2, 3, 4]));
  const exact = solveTreadleReduction(model, {maxTreadles: 3, maxPressed: 1});
  assert.equal(exact.status, 'infeasible');
  assert.equal(exact.proof, 'one-treadle-per-distinct-lift-set');
  const bounded = solveTreadleReduction(model, {maxTreadles: 3, maxPressed: 2, maxStates: 1});
  assert.equal(bounded.status, 'unknown');
  assert.equal(bounded.proof, 'search-state-limit');
});

test('dual WIF keeps its original liftplan in sync with the generated treadling', () => {
  const base = makeDraft(family, [1, 2, 3, 4]);
  const source = base.replace('TREADLING=yes\nNOTES=yes', 'TREADLING=yes\nLIFTPLAN=yes\nNOTES=yes')
    .replace('[NOTES]', '[LIFTPLAN]\n1=1,2\n2=2,3\n3=1,3\n4=1,2,3\n\n[NOTES]');
  const before = parseWholeWif(source);
  assert.equal(before.mode, 'both');
  const plan = solveTreadleReduction(before, {maxTreadles: 3, maxPressed: 2});
  const exported = exportTreadleReductionWif(source, plan);
  const after = parseWholeWif(exported.source);
  assert.equal(after.mode, 'both');
  assert.deepEqual(after.liftplan, after.effectiveLiftplan);
  assert.deepEqual(after.cells, before.cells);
});

test('large exact subset domains stop at the pair-combination budget with unknown status', () => {
  const masks = Array.from({length: 512}, (_value, index) => BigInt(index + 1));
  const model = {shafts: 10, rows: masks.length, effectiveLiftplan: masks.map(mask => {
    const pick = [];
    for (let shaft = 1; shaft <= 10; shaft += 1) if (mask & (1n << BigInt(shaft - 1))) pick.push(shaft);
    return pick;
  })};
  const result = solveTreadleReduction(model, {maxTreadles: 32, maxPressed: 2});
  assert.equal(result.status, 'unknown');
  assert.equal(result.reason, 'pair-combination-limit');
});

test('WIF export refuses comments attached to treadle identifiers that would be remapped', () => {
  const source = makeDraft(family, [1, 2, 3, 4]).replace('[TIEUP]\n1=1,2', '[TIEUP]\n; pedal 1 names the former threading\n1=1,2');
  const model = parseWholeWif(source);
  const plan = solveTreadleReduction(model, {maxTreadles: 3, maxPressed: 2});
  assert.throws(() => exportTreadleReductionWif(source, plan), /编号旁注释/u);
});

test('native LIFTPLAN-only WIF can be exported as a synchronized dual treadle plan', () => {
  const base = makeDraft(family, [1, 2, 3, 4]);
  const notes = base.slice(base.indexOf('[NOTES]'));
  const prefix = base.slice(0, base.indexOf('[TIEUP]')).replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes');
  const liftplan = family.map((pick, index) => (index + 1) + '=' + pick.join(',')).join('\n');
  const source = prefix + '[LIFTPLAN]\n' + liftplan + '\n\n' + notes;
  const before = parseWholeWif(source);
  assert.equal(before.mode, 'liftplan');
  const plan = solveTreadleReduction(before, {maxTreadles: 3, maxPressed: 2});
  const output = exportTreadleReductionWif(source, plan);
  const after = parseWholeWif(output.source);
  assert.equal(after.mode, 'both');
  assert.equal(after.treadles, 3);
  assert.deepEqual(after.liftplan, after.effectiveLiftplan);
  assert.deepEqual(after.cells, before.cells);
});

test('all-empty picks retain one no-op treadle placeholder without a minimum claim', () => {
  const model = {shafts: 2, rows: 3, effectiveLiftplan: [[], [], []]};
  for (const maxPressed of [1, 2]) {
    const result = solveTreadleReduction(model, {maxTreadles: 2, maxPressed});
    assert.equal(result.status, 'feasible');
    assert.deepEqual(result.tieup, [[]]);
    assert.deepEqual(result.treadling, [[], [], []]);
    assert.equal(result.minimumProven, false);
    assert.equal(result.minimumTreadles, 1);
    assert.equal(result.minimumSearchReason, 'WIF-no-op-treadle-required');
  }
});
