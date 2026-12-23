import assert from 'node:assert/strict';
import test from 'node:test';
import { createImprint, moveDrive, replayImprint } from '../public/hysterprint/engine.mjs';

function follow(drives, imprint = createImprint()) {
  return drives.reduce((current, drive) => moveDrive(current, drive).imprint, imprint);
}

function assertSamePrint(actual, expected) {
  assert.equal(actual.drive, expected.drive);
  assert.equal(actual.onCount, expected.onCount);
  assert.deepEqual(actual.cells, expected.cells);
}

test('the row-major triangular grid contains 528 independent strict relays by default', () => {
  const imprint = createImprint();
  assert.equal(imprint.schemaVersion, 1);
  assert.equal(imprint.resolution, 32);
  assert.equal(imprint.drive, -1);
  assert.equal(imprint.onCount, 0);
  assert.deepEqual(imprint.history, []);
  assert.equal(imprint.cells.length, 1024);
  assert.equal(imprint.cells.filter(cell => cell !== null).length, 528);
  assert.equal(new Set(imprint.cells.filter(cell => cell !== null)).size, 528);
  for (const resolution of [4, 32, 64]) {
    const sample = createImprint({ resolution });
    for (let row = 0; row < resolution; row += 1) {
      for (let column = 0; column < resolution; column += 1) {
        const cell = sample.cells[row * resolution + column];
        if (row > column) {
          assert.equal(cell, null);
        } else {
          assert.deepEqual(cell, {
            alpha: -1 + 2 * (column + 1) / resolution,
            beta: -1 + 2 * row / resolution,
            state: 0
          });
          assert.ok(cell.alpha > cell.beta);
        }
      }
    }
  }
});

test('both saturation endpoints switch all 528 relays with exact transition counts', () => {
  const source = createImprint();
  const raised = moveDrive(source, 1);
  assert.deepEqual(raised.transition, { sequence: 1, from: -1, to: 1, switchedOn: 528, switchedOff: 0, onCount: 528 });
  assert.ok(raised.imprint.cells.every(cell => cell === null || cell.state === 1));
  const lowered = moveDrive(raised.imprint, -1);
  assert.deepEqual(lowered.transition, { sequence: 2, from: 1, to: -1, switchedOn: 0, switchedOff: 528, onCount: 0 });
  assertSamePrint(lowered.imprint, source);
  assert.ok(source.cells.every(cell => cell === null || cell.state === 0));
  const maximum = moveDrive(createImprint({ resolution: 64 }), 1);
  assert.equal(maximum.transition.onCount, 2080);
  assert.equal(moveDrive(maximum.imprint, -1).transition.switchedOff, 2080);
});

test('the same drive reached directly or returned to from above retains different prints', () => {
  const direct = follow([-0.25]);
  const returned = follow([0.75, -0.25]);
  assert.equal(direct.drive, returned.drive);
  assert.equal(direct.onCount, 78);
  assert.equal(returned.onCount, 270);
  assert.equal(direct.cells[20].state, 0);
  assert.equal(returned.cells[20].state, 1);
  assert.notDeepEqual(direct.cells, returned.cells);
});

test('explicit saturation erases earlier states and permits identical rewriting', () => {
  const prior = follow([0.9, -0.35, 0.2]);
  const erased = moveDrive(prior, -1).imprint;
  assertSamePrint(erased, createImprint());
  const rewrite = [-0.6, 0.65, -0.15];
  assertSamePrint(follow(rewrite, erased), follow(rewrite));
  const upperErased = moveDrive(prior, 1).imprint;
  const freshUpper = moveDrive(createImprint(), 1).imprint;
  assertSamePrint(upperErased, freshUpper);
  assertSamePrint(follow([-0.2, 0.4], upperErased), follow([-0.2, 0.4], freshUpper));
  assert.equal(erased.history.length, prior.history.length + 1);
});

test('nested minor loops restore their enclosing reversal-point states', () => {
  const outerPeak = follow([0.75]);
  const outerTrough = follow([-0.5], outerPeak);
  const middlePeak = follow([0.5], outerTrough);
  const middleTrough = follow([-0.125], middlePeak);
  const innerPeak = follow([0.25], middleTrough);
  const restoredInner = follow([0, 0.25], innerPeak);
  assertSamePrint(restoredInner, innerPeak);
  const restoredMiddleTrough = follow([-0.125], restoredInner);
  assertSamePrint(restoredMiddleTrough, middleTrough);
  const restoredMiddlePeak = follow([0.5], restoredMiddleTrough);
  assertSamePrint(restoredMiddlePeak, middlePeak);
  const restoredOuterTrough = follow([-0.5], restoredMiddlePeak);
  assertSamePrint(restoredOuterTrough, outerTrough);
  assertSamePrint(follow([0.75], restoredOuterTrough), outerPeak);
});

test('threshold equality switches only in the matching direction and the gap retains state', () => {
  const selected = 1 * 4 + 2;
  let imprint = createImprint({ resolution: 4 });
  imprint = moveDrive(imprint, 0.5 - Number.EPSILON).imprint;
  assert.equal(imprint.cells[selected].state, 0);
  const atAlpha = moveDrive(imprint, 0.5);
  assert.equal(atAlpha.imprint.cells[selected].state, 1);
  assert.equal(atAlpha.transition.switchedOn, 3);
  imprint = follow([0.5 + Number.EPSILON, 0.5, 0, -0.5 + Number.EPSILON], atAlpha.imprint);
  assert.equal(imprint.cells[selected].state, 1);
  const atBeta = moveDrive(imprint, -0.5);
  assert.equal(atBeta.imprint.cells[selected].state, 0);
  assert.equal(atBeta.transition.switchedOff, 2);
  assert.equal(follow([-0.25, -0.5], atBeta.imprint).cells[selected].state, 0);
});

test('every successful call including an unchanged drive appends one continuous record', () => {
  const imprint = follow([-1, 0, 0]);
  assert.deepEqual(imprint.history, [
    { sequence: 1, from: -1, to: -1, switchedOn: 0, switchedOff: 0, onCount: 0 },
    { sequence: 2, from: -1, to: 0, switchedOn: 136, switchedOff: 0, onCount: 136 },
    { sequence: 3, from: 0, to: 0, switchedOn: 0, switchedOff: 0, onCount: 136 }
  ]);
  assert.equal(imprint.onCount, 136);
});

test('evaluation is deterministic after JSON handoff and accepts frozen source states', () => {
  const source = follow([0.625, -0.375, 0.125]);
  for (const cell of source.cells) if (cell !== null) Object.freeze(cell);
  for (const event of source.history) Object.freeze(event);
  Object.freeze(source.cells);
  Object.freeze(source.history);
  Object.freeze(source);
  const before = JSON.stringify(source);
  const first = moveDrive(source, -0.125);
  assert.deepEqual(first, moveDrive(source, -0.125));
  assert.deepEqual(first, moveDrive(JSON.parse(before), -0.125));
  assert.equal(JSON.stringify(source), before);
});

test('source, branches, cells, history records and the returned transition are detached', () => {
  const source = follow([0.75, -0.25]);
  const before = JSON.stringify(source);
  const result = moveDrive(source, 0.25);
  const sibling = moveDrive(source, 0.25);
  const siblingBefore = JSON.stringify(sibling);
  assert.notStrictEqual(result.imprint, source);
  assert.notStrictEqual(result.imprint.cells, source.cells);
  assert.notStrictEqual(result.imprint.history, source.history);
  for (let index = 0; index < source.cells.length; index += 1) {
    if (source.cells[index] !== null) assert.notStrictEqual(result.imprint.cells[index], source.cells[index]);
  }
  for (let index = 0; index < source.history.length; index += 1) {
    assert.notStrictEqual(result.imprint.history[index], source.history[index]);
  }
  assert.deepEqual(result.transition, result.imprint.history.at(-1));
  assert.notStrictEqual(result.transition, result.imprint.history.at(-1));
  result.transition.onCount = -1;
  assert.notEqual(result.imprint.history.at(-1).onCount, -1);
  result.imprint.cells[0].state = 0;
  result.imprint.cells[0].alpha = 99;
  result.imprint.cells[0].beta = 99;
  result.imprint.cells[32] = {};
  result.imprint.history[0].to = -1;
  result.imprint.history.push({});
  assert.equal(JSON.stringify(source), before);
  assert.equal(JSON.stringify(sibling), siblingBefore);
  const resultBeforeSourceMutation = JSON.stringify(result);
  source.cells[1].state = 0;
  source.history[0].from = 1;
  assert.equal(JSON.stringify(result), resultBeforeSourceMutation);
  const independent = createImprint();
  const independentBefore = JSON.stringify(independent);
  const separate = createImprint();
  separate.cells[0].state = 1;
  separate.history.push({});
  assert.equal(JSON.stringify(independent), independentBefore);
});

test('invalid options, resolutions and drives are rejected without changing the source', () => {
  for (const options of [null, [], 32, '32', true]) {
    assert.throws(() => createImprint(options), TypeError);
  }
  for (const resolution of [null, NaN, Infinity, -Infinity, 0, 3, 65, 4.5, '32', true]) {
    assert.throws(() => createImprint({ resolution }), RangeError);
  }
  const source = follow([0.75, -0.25]);
  const before = JSON.stringify(source);
  for (const drive of [undefined, null, NaN, Infinity, -Infinity, -1.001, 1.001, '0', false, [], {}]) {
    assert.throws(() => moveDrive(source, drive), RangeError);
    assert.equal(JSON.stringify(source), before);
  }
});

test('full validation rejects malformed grids, histories, ledgers and inconsistent final states', () => {
  for (const invalid of [undefined, null, [], 1]) assert.throws(() => moveDrive(invalid, 0), TypeError);
  const source = follow([0.75, -0.25]);
  const corruptions = [
    imprint => { imprint.schemaVersion = 2; },
    imprint => { imprint.resolution = 65; },
    imprint => { imprint.drive = NaN; },
    imprint => { imprint.drive = 0; },
    imprint => { imprint.cells = {}; },
    imprint => { imprint.cells.pop(); },
    imprint => { delete imprint.cells[1023]; },
    imprint => { imprint.cells[32] = undefined; },
    imprint => { imprint.cells[32] = { alpha: 0, beta: 0, state: 0 }; },
    imprint => { imprint.cells[0] = null; },
    imprint => { imprint.cells[1023].alpha = 0.99; },
    imprint => { imprint.cells[1023].beta = NaN; },
    imprint => { imprint.cells[1023].state = true; },
    imprint => { imprint.cells[1023].state = 2; },
    imprint => { imprint.cells[0].state = 0; imprint.cells[31].state = 1; },
    imprint => { imprint.onCount = 0; },
    imprint => { imprint.onCount = '270'; },
    imprint => { imprint.history = null; },
    imprint => { imprint.history = []; },
    imprint => { delete imprint.history[0]; },
    imprint => { imprint.history[0] = []; },
    imprint => { imprint.history[0].sequence = 0; },
    imprint => { imprint.history[0].from = 0; },
    imprint => { imprint.history[1].from = 0; },
    imprint => { imprint.history[1].to = Infinity; },
    imprint => { imprint.history[1].switchedOn = 1; },
    imprint => { imprint.history[1].switchedOff = -1; },
    imprint => { imprint.history[1].onCount = 270.5; },
    imprint => { imprint.history[0].switchedOn -= 1; imprint.history[0].onCount -= 1; }
  ];
  for (const corrupt of corruptions) {
    const invalid = JSON.parse(JSON.stringify(source));
    corrupt(invalid);
    const before = JSON.stringify(invalid);
    assert.throws(() => moveDrive(invalid, 0));
    assert.equal(JSON.stringify(invalid), before);
  }
});

test('one-pass replay matches 1000 individual moves and validates its complete bounded input', () => {
  const drives = Object.freeze(Array.from({ length: 1000 }, (_unused, index) => ((index * 37) % 129) / 64 - 1));
  const sequential = follow(drives);
  const replayed = replayImprint(drives);
  assert.deepEqual(replayed, sequential);
  assert.equal(replayed.history.length, 1000);
  assert.deepEqual(moveDrive(replayed, 0), moveDrive(sequential, 0));
  assert.deepEqual(replayImprint([]), createImprint());
  assert.deepEqual(replayImprint([1, -1, 0], { resolution: 4 }), follow([1, -1, 0], createImprint({ resolution: 4 })));
  const maximum = replayImprint(Array(1024).fill(1));
  assert.equal(maximum.history.length, 1024);
  assert.equal(maximum.onCount, 528);
  assert.equal(moveDrive(maximum, -1).imprint.history.length, 1025);
  const sibling = replayImprint(drives);
  const before = JSON.stringify(sibling);
  replayed.cells[0].state = 1 - replayed.cells[0].state;
  replayed.history[0].to = 99;
  assert.equal(JSON.stringify(sibling), before);
  for (const invalid of [undefined, null, {}, '0', [0, NaN], [0, Infinity], [0, -1.01], [0, 1.01], [0, '1'], [0, , 1], Array(1025).fill(0)]) {
    assert.throws(() => replayImprint(invalid));
  }
  for (const options of [null, [], { resolution: 3 }, { resolution: 65 }, { resolution: 4.5 }]) {
    assert.throws(() => replayImprint([], options));
  }
});
