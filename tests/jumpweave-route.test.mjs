import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeOrder } from '../public/jumpweave/route.mjs';

function pathLength(input, order) {
  const blocks = new Map(input.blocks.map((block) => [block.id, block]));
  let position = input.origin;
  let total = 0;
  for (const id of order) {
    const block = blocks.get(id);
    const horizontal = position[0] - block.entry[0];
    const vertical = position[1] - block.entry[1];
    total += Math.sqrt(horizontal * horizontal + vertical * vertical);
    position = block.exit;
  }
  return total;
}

function permutationMinimum(input) {
  const used = new Set();
  const order = [];
  let minimum = Infinity;
  function enumerate() {
    if (order.length === input.blocks.length) {
      if (input.before.every(([earlier, later]) => order.indexOf(earlier) < order.indexOf(later))) {
        minimum = Math.min(minimum, pathLength(input, order));
      }
      return;
    }
    for (const block of input.blocks) {
      if (used.has(block.id)) continue;
      used.add(block.id);
      order.push(block.id);
      enumerate();
      order.pop();
      used.delete(block.id);
    }
  }
  enumerate();
  return minimum;
}

test('one through eight fixed-endpoint blocks match an independent all-permutations oracle', () => {
  for (let count = 1; count <= 8; count += 1) {
    const blocks = Array.from({ length: count }, (unused, index) => ({
      id: `block-${index}`,
      entry: [((index * 37 + count * 11) % 67) - 31.25, ((index * 17 + count * 7) % 43) - 17.5],
      exit: [((index * 29 + count * 3) % 71) - 25.5, ((index * 31 + count * 5) % 47) - 22.75],
    }));
    for (const constrained of [false, true]) {
      const before = constrained && count >= 3 ? [[blocks[2].id, blocks[0].id], [blocks[0].id, blocks[1].id]] : [];
      const input = { blocks, before, origin: [-11.5, 9.25] };
      const result = optimizeOrder(input);
      assert.equal(result.status, 'optimal');
      assert.ok(Math.abs(result.distance - permutationMinimum(input)) < 1e-9);
      assert.ok(Math.abs(result.distance - pathLength(input, result.order)) < 1e-9);
      assert.ok(Math.abs(result.baselineDistance - pathLength(input, blocks.map((block) => block.id))) < 1e-9);
      assert.deepEqual([...result.order].sort(), blocks.map((block) => block.id).sort());
      assert.ok(before.every(([earlier, later]) => result.order.indexOf(earlier) < result.order.indexOf(later)));
      assert.equal(result.baselineFeasible, before.length === 0);
      assert.ok(result.states >= count && result.states <= count * 2 ** (count - 1));
      assert.equal(result.segments.length, count);
      assert.equal(result.segments[0].fromId, null);
      assert.deepEqual(result.segments[0].from, input.origin);
      for (let index = 0; index < count; index += 1) {
        const segment = result.segments[index];
        assert.equal(segment.toId, result.order[index]);
        assert.deepEqual(segment.to, blocks.find((block) => block.id === segment.toId).entry);
        if (index > 0) {
          assert.equal(segment.fromId, result.order[index - 1]);
          assert.deepEqual(segment.from, blocks.find((block) => block.id === segment.fromId).exit);
        }
      }
      assert.equal(result.distance, result.segments.reduce((sum, segment) => sum + segment.distance, 0));
    }
  }
});

test('precedence keeps an infeasible baseline, cycles return edge witnesses, and the 16-block chain stays fixed', () => {
  const blocks = Array.from({ length: 16 }, (unused, index) => ({ id: `piece-${index}`, entry: [index * 3, 0], exit: [index * 3 + 1, 0] }));
  const before = blocks.slice(1).map((block, index) => [block.id, blocks[index].id]);
  const input = { blocks, before, origin: [0, 0] };
  const result = optimizeOrder(input);
  assert.deepEqual(result.order, blocks.map((block) => block.id).reverse());
  assert.equal(result.baselineFeasible, false);
  assert.equal(result.baselineDistance, 30);
  assert.equal(result.distance, 105);
  assert.equal(result.states, 16);
  const cyclicBefore = [...before, ['piece-0', 'piece-15']];
  const cyclic = optimizeOrder({ ...input, before: cyclicBefore });
  assert.equal(cyclic.status, 'infeasible');
  assert.equal(cyclic.distance, null);
  assert.equal(cyclic.baselineDistance, 30);
  assert.equal(cyclic.baselineFeasible, false);
  assert.deepEqual(cyclic.order, []);
  assert.deepEqual(cyclic.segments, []);
  assert.equal(cyclic.states, 0);
  assert.equal(cyclic.conflictCycle[0], cyclic.conflictCycle.at(-1));
  for (let index = 1; index < cyclic.conflictCycle.length; index += 1) {
    assert.ok(cyclicBefore.some(([earlier, later]) => earlier === cyclic.conflictCycle[index - 1] && later === cyclic.conflictCycle[index]));
  }
  const single = optimizeOrder({ blocks: [{ id: 'single', entry: [10, 0], exit: [0, 0] }], before: [], origin: [0, 0] });
  assert.equal(single.distance, 10);
  assert.equal(single.segments.length, 1);
  for (const invalidBefore of [[['piece-0', 'piece-0']], [['unknown', 'piece-0']], [before[0], before[0]]]) {
    assert.throws(() => optimizeOrder({ ...input, before: invalidBefore }), TypeError);
  }
  for (const origin of [[NaN, 0], [0, Infinity], [100_001, 0], new Array(2)]) {
    assert.throws(() => optimizeOrder({ ...input, origin }), RangeError);
  }
  assert.throws(() => optimizeOrder({ ...input, blocks: [blocks[0], blocks[0]] }), TypeError);
  assert.throws(() => optimizeOrder({ ...input, blocks: [] }), RangeError);
  assert.throws(() => optimizeOrder({ ...input, blocks: [...blocks, { id: 'extra', entry: [0, 0], exit: [1, 1] }] }), RangeError);
});

test('source objects and extra manual-stitch fields stay untouched and all returned coordinates are detached', () => {
  const input = {
    blocks: [
      { id: 'first', entry: [-100_000, 0], exit: [100_000, 0], manual_stitch: true, vertices: [[-100_000, 0], [100_000, 0]], metadata: { color: '#aabbcc' } },
      { id: 'second', entry: [0, 0], exit: [1, 0], manual_stitch: true, vertices: [[0, 0], [1, 0]], metadata: { color: '#aabbcc' } },
    ],
    before: [['second', 'first']],
    origin: [0, 1],
  };
  const saved = structuredClone(input);
  function freeze(value) {
    if (!value || typeof value !== 'object') return;
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  freeze(input);
  const result = optimizeOrder(input);
  assert.deepEqual(input, saved);
  assert.deepEqual(result.order, ['second', 'first']);
  result.segments[0].from[0] = 42;
  result.segments[0].to[0] = 43;
  result.segments[1].from[0] = 44;
  result.segments[1].to[0] = 45;
  result.order.reverse();
  assert.deepEqual(input, saved);
  assert.equal(optimizeOrder(input).distance, pathLength(saved, ['second', 'first']));
});
