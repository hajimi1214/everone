import assert from 'node:assert/strict';
import test from 'node:test';
import { replayImprint } from '../public/hysterprint/engine.mjs';
import { fitTarget } from '../public/hysterprint/inverse.mjs';

function makeTarget(resolution, valueAt) {
  return Array.from({ length: resolution * resolution }, (_unused, index) => {
    const row = Math.floor(index / resolution);
    const column = index % resolution;
    return row > column ? null : valueAt(row, column);
  });
}

function targetFromCutoffs(cutoffs) {
  return makeTarget(cutoffs.length, (row, column) => Number(column <= cutoffs[row]));
}

function enumerateLegalTargets(resolution) {
  const targets = [];
  function visit(cutoffs, previous) {
    const row = cutoffs.length;
    if (row === resolution) {
      targets.push(targetFromCutoffs(cutoffs));
      return;
    }
    visit([...cutoffs, -1], -1);
    for (let cutoff = row; cutoff <= previous; cutoff += 1) visit([...cutoffs, cutoff], cutoff);
  }
  visit([], resolution - 1);
  return targets;
}

function hamming(first, second) {
  let mismatches = 0;
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== null && first[index] !== second[index]) mismatches += 1;
  }
  return mismatches;
}

function bitmask(target) {
  let result = 0;
  let position = 0;
  for (const cell of target) {
    if (cell === null) continue;
    result += cell * 2 ** position;
    position += 1;
  }
  return result;
}

function assertFit(result, target, resolution) {
  assert.deepEqual(result.target, target);
  assert.notStrictEqual(result.target, target);
  assert.equal(result.cutoffs.length, resolution);
  let previous = resolution - 1;
  for (let row = 0; row < resolution; row += 1) {
    const cutoff = result.cutoffs[row];
    assert.ok(cutoff === -1 || (Number.isInteger(cutoff) && cutoff >= row && cutoff <= previous));
    if (previous === -1) assert.equal(cutoff, -1);
    previous = cutoff;
  }
  assert.deepEqual(result.imprint.cells.map(cell => cell === null ? null : cell.state), targetFromCutoffs(result.cutoffs));
  assert.ok(result.drives.length <= resolution);
  assert.ok(result.drives.every(drive => Number.isFinite(drive) && drive >= -1 && drive <= 1));
  assert.deepEqual(result.imprint, replayImprint(result.drives, { resolution }));
  assert.equal(result.imprint.resolution, resolution);
  if (result.drives.length > 0) assert.equal(result.imprint.history[0].from, -1);
  else assert.equal(result.imprint.drive, -1);
  const expectedIndices = [];
  for (let index = 0; index < target.length; index += 1) {
    const cell = result.imprint.cells[index];
    if (cell !== null && cell.state !== target[index]) expectedIndices.push(index);
  }
  assert.deepEqual(result.mismatchIndices, expectedIndices);
  assert.equal(result.mismatches, expectedIndices.length);
}

test('all 16 four-grid cutoff ideals equal independently explored threshold-and-midpoint relay states', () => {
  const resolution = 4;
  const relays = [];
  for (let row = 0; row < resolution; row += 1) {
    for (let column = row; column < resolution; column += 1) {
      relays.push({ alpha: -1 + 2 * (column + 1) / resolution, beta: -1 + 2 * row / resolution });
    }
  }
  const inputs = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
  const queue = [{ mask: 0, drive: -1 }];
  const visited = new Set(['0:-1']);
  const reachableMasks = new Set([0]);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const source = queue[cursor];
    for (const drive of inputs) {
      let mask = source.mask;
      for (let index = 0; index < relays.length; index += 1) {
        const relay = relays[index];
        if (drive > source.drive && drive >= relay.alpha) mask |= 1 << index;
        if (drive < source.drive && drive <= relay.beta) mask &= ~(1 << index);
      }
      const key = `${mask}:${drive}`;
      if (!visited.has(key)) {
        visited.add(key);
        queue.push({ mask, drive });
      }
      reachableMasks.add(mask);
    }
  }
  const legalMasks = new Set(enumerateLegalTargets(resolution).map(bitmask));
  assert.equal(legalMasks.size, 16);
  assert.deepEqual(reachableMasks, legalMasks);
});

test('all 1024 four-grid targets attain the independent exhaustive minimum over all 16 legal states', context => {
  const resolution = 4;
  const legal = enumerateLegalTargets(resolution);
  let worstMinimum = 0;
  for (let mask = 0; mask < 1024; mask += 1) {
    let position = 0;
    const target = makeTarget(resolution, () => (mask >>> position++) & 1);
    const expected = Math.min(...legal.map(candidate => hamming(target, candidate)));
    const result = fitTarget({ resolution, target });
    assert.equal(result.mismatches, expected, `target ${mask}`);
    assertFit(result, target, resolution);
    worstMinimum = Math.max(worstMinimum, expected);
  }
  context.diagnostic(`1024 targets × 16 states checked; worst optimal distance = ${worstMinimum} / 10 active cells.`);
});

test('drive synthesis handles grouped plateaus, a necessary tail descent and a tight 64-call bound', () => {
  const plateauCutoffs = [7, 7, 5, 5, 4, -1, -1, -1];
  const plateauTarget = targetFromCutoffs(plateauCutoffs);
  const plateau = fitTarget({ resolution: 8, target: plateauTarget });
  assert.equal(plateau.mismatches, 0);
  assert.deepEqual(plateau.drives, [1, -0.5, 0.5, 0, 0.25]);
  assertFit(plateau, plateauTarget, 8);
  const tailCutoffs = [7, 7, 5, 5, -1, -1, -1, -1];
  const tailTarget = targetFromCutoffs(tailCutoffs);
  const tail = fitTarget({ resolution: 8, target: tailTarget });
  assert.equal(tail.mismatches, 0);
  assert.deepEqual(tail.drives, [1, -0.5, 0.5, 0]);
  assertFit(tail, tailTarget, 8);
  const maximumCutoffs = Array.from({ length: 64 }, (_unused, row) => row < 32 ? 63 - row : -1);
  const maximumTarget = targetFromCutoffs(maximumCutoffs);
  const maximum = fitTarget({ resolution: 64, target: maximumTarget });
  assert.equal(maximum.mismatches, 0);
  assert.equal(maximum.drives.length, 64);
  assertFit(maximum, maximumTarget, 64);
});

test('empty, saturated and non-power-of-two reachable targets have exact witnesses', () => {
  for (const resolution of [4, 5, 64]) {
    const empty = makeTarget(resolution, () => 0);
    const emptyResult = fitTarget({ resolution, target: empty });
    assert.equal(emptyResult.mismatches, 0);
    assert.deepEqual(emptyResult.drives, []);
    assertFit(emptyResult, empty, resolution);
    const saturated = makeTarget(resolution, () => 1);
    const saturatedResult = fitTarget({ resolution, target: saturated });
    assert.equal(saturatedResult.mismatches, 0);
    assert.deepEqual(saturatedResult.drives, [1]);
    assertFit(saturatedResult, saturated, resolution);
  }
  const target = targetFromCutoffs([4, 3, 2, -1, -1]);
  const result = fitTarget({ resolution: 5, target });
  assert.equal(result.mismatches, 0);
  assertFit(result, target, 5);
});

test('one seeded 32-grid target is fitted once with replay evidence and non-gating timing', context => {
  let seed = 0x48595354;
  const resolution = 32;
  const target = makeTarget(resolution, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 31;
  });
  const started = performance.now();
  const result = fitTarget({ target });
  const elapsed = performance.now() - started;
  assertFit(result, target, resolution);
  let independentRowLowerBound = 0;
  for (let row = 0; row < resolution; row += 1) {
    const values = target.slice(row * resolution + row, (row + 1) * resolution);
    const ones = values.reduce((sum, value) => sum + value, 0);
    let best = ones;
    let prefixOnes = 0;
    for (let column = 0; column < values.length; column += 1) {
      prefixOnes += values[column];
      best = Math.min(best, ones + column + 1 - 2 * prefixOnes);
    }
    independentRowLowerBound += best;
  }
  const ones = target.reduce((sum, value) => sum + (value ?? 0), 0);
  const constantUpperBound = Math.min(ones, 528 - ones);
  assert.ok(result.mismatches >= independentRowLowerBound);
  assert.ok(result.mismatches <= constantUpperBound);
  context.diagnostic(`seed 0x48595354; optimum ${result.mismatches} / 528; relaxed-row lower bound ${independentRowLowerBound}; constant-state upper bound ${constantUpperBound}; ${result.drives.length} drive calls; ${elapsed.toFixed(3)} ms (not a gate).`);
});

test('the browser checkerboard target fits the default grid and reports its exact optimum and path length', context => {
  const resolution = 32;
  const side = Math.ceil(Math.sqrt(resolution * (resolution + 1) / 2));
  let ordinal = 0;
  const target = makeTarget(resolution, (row, column) => {
    const position = ordinal * (side * 2 + 1) % (side * side);
    ordinal += 1;
    const checkerColumn = position % side;
    const checkerRow = Math.floor(position / side);
    return (checkerColumn + checkerRow) % 2;
  });
  const result = fitTarget({ target });
  assertFit(result, target, resolution);
  context.diagnostic(`default checkerboard optimum = ${result.mismatches} / 528 active relays; ${result.drives.length} drive calls.`);
});

test('outputs are deterministic and detached from frozen input and independent fit results', () => {
  const target = Object.freeze(makeTarget(4, (row, column) => Number((row + column) % 3 === 0)));
  const options = Object.freeze({ resolution: 4, target });
  const before = JSON.stringify(options);
  const first = fitTarget(options);
  const second = fitTarget(options);
  assert.deepEqual(first, second);
  assert.notStrictEqual(first.target, target);
  const secondBefore = JSON.stringify(second);
  first.target[0] = 1 - first.target[0];
  first.cutoffs[0] = 99;
  first.drives.push(99);
  first.mismatchIndices.push(99);
  first.imprint.cells[0].state = 1 - first.imprint.cells[0].state;
  first.imprint.history.push({});
  assert.equal(JSON.stringify(options), before);
  assert.equal(JSON.stringify(second), secondBefore);
});

test('all target cells, masks and options are validated before fitting without modifying input', () => {
  for (const invalid of [undefined, null, [], 4, '4', true, {}]) {
    assert.throws(() => fitTarget(invalid));
  }
  const valid = makeTarget(4, () => 0);
  for (const resolution of [null, NaN, Infinity, -Infinity, 3, 65, 4.5, '4', false]) {
    assert.throws(() => fitTarget({ resolution, target: valid }));
  }
  for (const target of [undefined, null, {}, [], valid.slice(1), [...valid, 0]]) {
    assert.throws(() => fitTarget({ resolution: 4, target }));
  }
  for (const value of [undefined, null, NaN, Infinity, -1, 2, true, false, '0', {}]) {
    const target = [...valid];
    target[15] = value;
    const before = JSON.stringify(target);
    assert.throws(() => fitTarget({ resolution: 4, target }));
    assert.equal(JSON.stringify(target), before);
  }
  for (const value of [undefined, 0, 1, false]) {
    const target = [...valid];
    target[4] = value;
    assert.throws(() => fitTarget({ resolution: 4, target }));
  }
  const sparse = [...valid];
  delete sparse[15];
  assert.throws(() => fitTarget({ resolution: 4, target: sparse }));
});
