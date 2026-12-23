import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RIVER_HEIGHT,
  RIVER_WIDTH,
  createWorld,
  moveSand,
  replayWorld,
  stepWorld,
  totalSoil,
  totalWater
} from '../public/downstream/river.mjs';

function indexOf(x, z) {
  return z * RIVER_WIDTH + x;
}

function flatWorld({ water = [] } = {}) {
  const bed = new Array(RIVER_WIDTH * RIVER_HEIGHT).fill(0);
  const waterGrid = new Array(RIVER_WIDTH * RIVER_HEIGHT).fill(0);
  for (const [x, z, units] of water) waterGrid[indexOf(x, z)] = units;
  return createWorld({ bed, water: waterGrid });
}

test('the finite channel sends one integer pulse to its single outlet after 39 steps', () => {
  let world = createWorld();
  assert.equal(world.bed.length, 40 * 22);
  assert.equal(world.water.length, 40 * 22);
  for (let tick = 1; tick <= 39; tick += 1) {
    const result = stepWorld(world);
    world = result.world;
    assert.equal(result.ledger.tick, tick);
    assert.equal(result.ledger.residual, 0);
    assert.equal(result.ledger.storedBefore + result.ledger.inflow - result.ledger.outflow, result.ledger.storedAfter);
  }
  assert.equal(world.history.filter(event => event.type === 'water-step').length, 39);
  assert.equal(world.history.at(-1).outflow, 1);
  assert.equal(world.history.at(-1).storedAfter, 38);
  assert.equal(totalWater(world), 38);
  assert.equal(totalSoil(world), totalSoil(createWorld()));
});

test('equal-height routing moves east first and does not leak across the grid edge', () => {
  const world = flatWorld({ water: [[7, 8, 1]] });
  const { world: next } = stepWorld(world, { inflow: 0 });
  assert.equal(next.water[indexOf(8, 8)], 1);
  assert.equal(next.water[indexOf(7, 7)], 0);
  assert.equal(next.water[indexOf(7, 9)], 0);

  const edgeWorld = flatWorld({ water: [[39, 11, 2]] });
  const edgeStep = stepWorld(edgeWorld, { inflow: 0 });
  assert.equal(edgeStep.ledger.storedBefore, 2);
  assert.equal(edgeStep.ledger.outflow, 2);
  assert.equal(edgeStep.ledger.storedAfter, 0);
});

test('sand can only be transferred from an in-bounds dug cell to another in-bounds cell', () => {
  const world = createWorld();
  const source = { x: 10, z: 11 };
  const target = { x: 11, z: 11 };
  const sourceIndex = indexOf(source.x, source.z);
  const targetIndex = indexOf(target.x, target.z);
  const soilBefore = totalSoil(world);
  const moved = moveSand(world, { from: source, to: target, units: 2 });
  assert.equal(moved.bed[sourceIndex], world.bed[sourceIndex] - 2);
  assert.equal(moved.bed[targetIndex], world.bed[targetIndex] + 2);
  assert.equal(totalSoil(moved), soilBefore);
  assert.equal(moved.history.at(-1).soilBefore, moved.history.at(-1).soilAfter);
  assert.equal(moved.history.at(-1).tick, 0);
  assert.throws(() => moveSand(moved, { from: { x: 0, z: 0 }, to: { x: -1, z: 0 }, units: 1 }), RangeError);
  assert.throws(() => moveSand(moved, { from: { x: 0, z: 0 }, to: { x: 0, z: 0 }, units: 1 }), RangeError);
  assert.throws(() => moveSand(moved, { from: { x: 39, z: 11 }, to: target, units: 1 }), /足够的沙子/);
  assert.equal(totalSoil(moved), soilBefore);
});

test('operations preserve inputs and return detached arrays, history and coordinates', () => {
  const source = moveSand(createWorld(), { from: { x: 4, z: 11 }, to: { x: 5, z: 11 }, units: 1 });
  const before = JSON.stringify(source);
  const moved = moveSand(source, { from: { x: 5, z: 11 }, to: { x: 6, z: 11 }, units: 1 });
  moved.bed[0] += 100;
  moved.history[0].from.x = 39;
  moved.inlet.x = 39;
  assert.equal(JSON.stringify(source), before);

  const stepped = stepWorld(source);
  stepped.world.water[0] += 10;
  stepped.world.history[0].soilBefore = -1;
  stepped.ledger.outflow = 999;
  assert.equal(JSON.stringify(source), before);
  assert.notEqual(stepped.world.history.at(-1).outflow, stepped.ledger.outflow);
});

test('serialized handoffs continue deterministically with honest step history', () => {
  let continuous = moveSand(createWorld(), { from: { x: 6, z: 11 }, to: { x: 7, z: 11 }, units: 1 });
  let handedOff = JSON.parse(JSON.stringify(continuous));
  for (let step = 0; step < 42; step += 1) {
    const continuousResult = stepWorld(continuous);
    const handoffResult = stepWorld(handedOff);
    assert.deepEqual(handoffResult, continuousResult);
    continuous = continuousResult.world;
    handedOff = JSON.parse(JSON.stringify(handoffResult.world));
  }
  assert.equal(continuous.tick, 42);
  assert.equal(continuous.history.length, 43);
  assert.equal(continuous.history[0].type, 'sand-move');
  assert.equal(continuous.history.at(-1).sequence, 43);
});

test('an empty or discontinuous water history cannot claim elapsed river steps', () => {
  const emptyHistory = createWorld();
  emptyHistory.tick = 1;
  assert.throws(() => stepWorld(emptyHistory), /历史/);

  const discontinuousHistory = createWorld();
  discontinuousHistory.history.push({
    sequence: 1,
    type: 'water-step',
    tick: 1,
    storedBefore: 0,
    inflow: 1,
    outflow: 0,
    storedAfter: 1,
    residual: 0
  });
  assert.throws(() => stepWorld(discontinuousHistory), /顺序|步数/);
});

test('history scrub returns every exact sand and water state from the carried river', () => {
  const states = [createWorld()];
  states.push(moveSand(states.at(-1), { from: { x: 10, z: 11 }, to: { x: 13, z: 11 }, units: 2 }));
  states.push(stepWorld(states.at(-1), { inflow: 3 }).world);
  states.push(moveSand(states.at(-1), { from: { x: 13, z: 11 }, to: { x: 20, z: 10 }, units: 1 }));
  states.push(stepWorld(states.at(-1), { inflow: 0 }).world);
  const final = states.at(-1);
  const previous = JSON.stringify(final);
  for (let position = 0; position < states.length; position += 1) {
    const snapshot = replayWorld(final, { through: position });
    assert.deepEqual(snapshot, states[position]);
    snapshot.bed[0] += 1;
    assert.notEqual(final.bed[0], snapshot.bed[0]);
  }
  assert.deepEqual(replayWorld(final), final);
  assert.equal(JSON.stringify(final), previous);
});

test('replay preserves a custom starting bed and water before any later edit', () => {
  const bed = new Array(RIVER_WIDTH * RIVER_HEIGHT).fill(2);
  const water = new Array(RIVER_WIDTH * RIVER_HEIGHT).fill(0);
  water[indexOf(0, 3)] = 4;
  const initial = createWorld({ bed, water });
  bed[0] = 40; water[indexOf(0, 3)] = 0;
  const changed = stepWorld(moveSand(initial, { from: { x: 4, z: 4 }, to: { x: 5, z: 4 }, units: 1 }), { inflow: 2 }).world;
  assert.deepEqual(replayWorld(changed), changed);
  assert.equal(replayWorld(changed, { through: 0 }).water[indexOf(0, 3)], 4);
});

test('full replay rejects a mass-preserving bed alteration that would invent an unlogged event', () => {
  let actual = createWorld();
  actual = moveSand(actual, { from: { x: 10, z: 11 }, to: { x: 13, z: 11 }, units: 1 });
  actual = stepWorld(actual).world;
  const altered = { ...actual, bed: [...actual.bed] };
  altered.bed[0] += 1; altered.bed[1] -= 1;
  assert.equal(totalSoil(altered), totalSoil(actual));
  assert.throws(() => replayWorld(altered), /当前河床与水格/);
  assert.deepEqual(replayWorld(actual), actual);
  for (const through of [-1, 1.25, actual.history.length + 1]) {
    assert.throws(() => replayWorld(actual, { through }), RangeError);
  }
});
