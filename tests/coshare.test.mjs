import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeNetwork, replayMinute, validateNetwork } from '../public/coshare/engine.mjs';
import { createPreset } from '../public/coshare/presets.mjs';

function network(up = [2, 2, 2], durationMinutes = 3) {
  return { durationMinutes, source: 's', target: 't', nodes: [{ id: 's', label: '入口', x: 0, y: 50 }, { id: 'a', label: '换乘', x: 50, y: 20 }, { id: 't', label: '站台', x: 100, y: 50 }], edges: [{ id: 'direct', from: 's', to: 't', upMinutes: up[0] }, { id: 'upper', from: 's', to: 'a', upMinutes: up[1] }, { id: 'lower', from: 'a', to: 't', upMinutes: up[2] }] };
}

function availabilityMasks(duration, uptime) {
  return Array.from({ length: 2 ** duration }, (_, mask) => mask).filter((mask) => mask.toString(2).replaceAll('0', '').length === uptime);
}

function bruteBounds(scenario) {
  let minimum = Infinity; let maximum = -Infinity;
  const choices = scenario.edges.map(({ upMinutes }) => availabilityMasks(scenario.durationMinutes, upMinutes));
  function assign(index, masks) {
    if (index < choices.length) { for (const mask of choices[index]) assign(index + 1, [...masks, mask]); return; }
    let reachable = 0;
    for (let minute = 0; minute < scenario.durationMinutes; minute += 1) {
      const open = new Set([scenario.source]);
      for (let step = 0; step < scenario.nodes.length; step += 1) for (let edge = 0; edge < scenario.edges.length; edge += 1) if ((masks[edge] & (1 << minute)) !== 0 && open.has(scenario.edges[edge].from)) open.add(scenario.edges[edge].to);
      if (open.has(scenario.target)) reachable += 1;
    }
    minimum = Math.min(minimum, reachable); maximum = Math.max(maximum, reachable);
  }
  assign(0, []);
  return { minimum, maximum };
}

test('a redundant two-route network attains zero-to-twelve minutes without changing device totals', () => {
  const scenario = { durationMinutes: 12, source: 'entry', target: 'platform', nodes: [{ id: 'entry', label: '入口', x: 5, y: 50 }, { id: 'stairs', label: '楼梯', x: 50, y: 25 }, { id: 'lift', label: '电梯', x: 50, y: 75 }, { id: 'platform', label: '站台', x: 95, y: 50 }], edges: [{ id: 'stairs-in', from: 'entry', to: 'stairs', upMinutes: 6 }, { id: 'stairs-out', from: 'stairs', to: 'platform', upMinutes: 6 }, { id: 'lift-in', from: 'entry', to: 'lift', upMinutes: 6 }, { id: 'lift-out', from: 'lift', to: 'platform', upMinutes: 6 }] };
  const result = analyzeNetwork(scenario);
  assert.deepEqual([result.result.minimumReachableMinutes, result.result.maximumReachableMinutes], [0, 12]);
  assert.equal(result.witnesses.minimum.connectedIntervals.length, 0);
  assert.deepEqual(result.witnesses.maximum.connectedIntervals, [{ startMinute: 0, endMinute: 12, up: true }]);
  for (const witness of Object.values(result.witnesses)) assert.deepEqual(witness.devices.map(({ upMinutes }) => upMinutes), [6, 6, 6, 6]);
});

test('shortest downtime and capped integer max-flow match all exhaustively enumerable schedules', () => {
  for (let direct = 0; direct <= 3; direct += 1) for (let incoming = 0; incoming <= 3; incoming += 1) for (let outgoing = 0; outgoing <= 3; outgoing += 1) {
    const scenario = network([direct, incoming, outgoing]);
    const result = analyzeNetwork(scenario).result; const exact = bruteBounds(scenario);
    assert.equal(result.minimumReachableMinutes, exact.minimum, 'minimum mismatch at ' + direct + '/' + incoming + '/' + outgoing);
    assert.equal(result.maximumReachableMinutes, exact.maximum, 'maximum mismatch at ' + direct + '/' + incoming + '/' + outgoing);
  }
});

test('parallel links, directed cycles, zero links and disconnected endpoints keep edge identity', () => {
  const scenario = { durationMinutes: 2, source: 's', target: 't', nodes: [{ id: 's', label: '入口', x: 0, y: 30 }, { id: 'u', label: '回路', x: 50, y: 70 }, { id: 't', label: '站台', x: 100, y: 30 }], edges: [{ id: 'parallel-a', from: 's', to: 't', upMinutes: 1 }, { id: 'parallel-b', from: 's', to: 't', upMinutes: 1 }, { id: 'forward', from: 's', to: 'u', upMinutes: 2 }, { id: 'cycle', from: 'u', to: 's', upMinutes: 2 }] };
  const result = analyzeNetwork(scenario);
  assert.deepEqual([result.result.minimumReachableMinutes, result.result.maximumReachableMinutes], [1, 2]);
  assert.deepEqual([result.result.minimumReachableMinutes, result.result.maximumReachableMinutes], [bruteBounds(scenario).minimum, bruteBounds(scenario).maximum]);
  const disconnected = { ...network([2, 2, 2]), edges: [] };
  assert.deepEqual([analyzeNetwork(disconnected).result.minimumReachableMinutes, analyzeNetwork(disconnected).result.maximumReachableMinutes], [0, 0]);
  const empty = { ...network([0, 0, 0]), edges: [] };
  assert.equal(analyzeNetwork(empty).witnesses.maximum.evidence.pathAllocations.length, 0);
});

test('both complete witness schedules exactly preserve availability totals and their claimed connectivity', () => {
  const scenario = network([1, 2, 1]); const result = analyzeNetwork(scenario);
  for (const witness of Object.values(result.witnesses)) {
    for (const device of witness.devices) {
      assert.equal(device.intervals[0].startMinute, 0);
      assert.equal(device.intervals.at(-1).endMinute, scenario.durationMinutes);
      assert.equal(device.intervals.reduce((sum, interval) => sum + (interval.up ? interval.endMinute - interval.startMinute : 0), 0), device.upMinutes);
      for (let index = 1; index < device.intervals.length; index += 1) assert.notEqual(device.intervals[index].up, device.intervals[index - 1].up);
    }
    assert.equal(witness.connectedMinutes, witness.connectedIntervals.reduce((sum, interval) => sum + interval.endMinute - interval.startMinute, 0));
  }
});

test('full and zero endpoints and a one-day horizon have exact results', () => {
  assert.equal(analyzeNetwork(network([0, 0, 0], 7)).result.maximumReachableMinutes, 0);
  assert.deepEqual([analyzeNetwork(network([5, 5, 5], 5)).result.minimumReachableMinutes, analyzeNetwork(network([5, 5, 5], 5)).result.maximumReachableMinutes], [5, 5]);
  const day = analyzeNetwork(network([1439, 1439, 1439], 1440)).result;
  assert.deepEqual([day.minimumReachableMinutes, day.maximumReachableMinutes], [1439, 1440]);
});

test('complete scenario validation rejects unknown fields, bad references and malformed edges', () => {
  const scenario = network();
  assert.throws(() => validateNetwork({ ...scenario, surprises: true }), /时长、两个端点/);
  assert.throws(() => validateNetwork({ ...scenario, durationMinutes: 0 }), /观察时长/);
  assert.throws(() => validateNetwork({ ...scenario, target: 'missing' }), /终点/);
  assert.throws(() => validateNetwork({ ...scenario, edges: [{ ...scenario.edges[0], to: 's' }] }), /两个不同的现有节点/);
  assert.throws(() => validateNetwork({ ...scenario, edges: [{ ...scenario.edges[0], extraField: true }] }), /id、from、to、upMinutes/);
  assert.throws(() => validateNetwork({ ...scenario, edges: [{ ...scenario.edges[0], upMinutes: 4 }] }), /可用分钟/);
});

test('analysis preserves its input and returns detached scenario data', () => {
  const scenario = network(); const original = structuredClone(scenario); const result = analyzeNetwork(scenario);
  assert.deepEqual(scenario, original);
  result.scenario.nodes[0].label = '改动输出';
  assert.equal(scenario.nodes[0].label, original.nodes[0].label);
});

test('lower witness caps unsettled tentative distances at the shortest target cut', () => {
  const scenario = network([9, 8, 10], 10);
  scenario.nodes.push({ id: 'b', label: '旁支', x: 65, y: 80 });
  scenario.edges.push({ id: 'long', from: 's', to: 'b', upMinutes: 1 }, { id: 'zero', from: 'a', to: 'b', upMinutes: 10 });
  const result = analyzeNetwork(scenario);
  assert.equal(result.result.minimumReachableMinutes, 9);
  for (const witness of Object.values(result.witnesses)) assert.deepEqual(witness.devices.map(({ upMinutes }) => upMinutes), [9, 8, 10, 1, 10]);
});

test('minute replay reconstructs directed reachability and a fully open witness path', () => {
  const analysis = analyzeNetwork(network([1, 2, 1], 3));
  for (const mode of ['minimum', 'maximum']) {
    let connectedMinutes = 0;
    for (let minute = 0; minute < 3; minute += 1) {
      const replay = replayMinute(analysis, mode, minute);
      assert.equal(replay.endMinute, minute + 1);
      assert.equal(replay.edgeStates.length, 3);
      if (!replay.reachable) { assert.deepEqual(replay.pathEdgeIds, []); continue; }
      connectedMinutes += 1;
      let node = analysis.scenario.source;
      for (const edgeId of replay.pathEdgeIds) {
        const edge = analysis.scenario.edges.find(({ id }) => id === edgeId);
        assert.equal(edge.from, node);
        assert.equal(replay.edgeStates.find(({ id }) => id === edgeId).up, true);
        node = edge.to;
      }
      assert.equal(node, analysis.scenario.target);
    }
    assert.equal(connectedMinutes, analysis.witnesses[mode].connectedMinutes);
  }
  assert.throws(() => replayMinute(analysis, 'neither', 0), /最低或最高/);
  assert.throws(() => replayMinute(analysis, 'minimum', 3), /回放分钟/);
});

test('distinct user-facing topologies preserve their exact bounds through every replay minute', () => {
  const expectedBounds = { parallel: [0, 12], series: [6, 9], shared: [0, 6] };
  for (const [name, bounds] of Object.entries(expectedBounds)) {
    const scenario = createPreset(name);
    const analysis = analyzeNetwork(scenario);
    assert.deepEqual([analysis.result.minimumReachableMinutes, analysis.result.maximumReachableMinutes], bounds);
    for (const [mode, expected] of [['minimum', bounds[0]], ['maximum', bounds[1]]]) {
      const frames = Array.from({ length: scenario.durationMinutes }, (_, minute) => replayMinute(analysis, mode, minute));
      assert.equal(frames.filter(({ reachable }) => reachable).length, expected);
      for (const edge of scenario.edges) assert.equal(frames.filter(({ edgeStates }) => edgeStates.find(({ id }) => id === edge.id).up).length, edge.upMinutes);
    }
    scenario.nodes[0].label = '不要共享对象';
    assert.notEqual(createPreset(name).nodes[0].label, scenario.nodes[0].label);
  }
  assert.throws(() => createPreset('unknown'), /未知/);
});
