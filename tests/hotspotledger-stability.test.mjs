import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeRows, distanceKm, parseCsv } from '../public/hotspotledger/engine.mjs';
import { analyzeRadiusStability } from '../public/hotspotledger/stability.mjs';

function makeRows(points) {
  return points.map((point, index) => {
    const time = point.time ?? 420;
    return { id: index, latitude: 0, longitude: 0, date: '2023-07-12', time, timeLabel: String(Math.floor(time / 60)).padStart(2, '0') + String(time % 60).padStart(2, '0'), satellite: 'N', confidence: 'n', frp: 1, daynight: 'D', ...point };
  });
}

function utcMinute(row) {
  return Date.parse(row.date + 'T00:00:00Z') / 60000 + row.time;
}

function independentDistance(first, second) {
  function vector(row) {
    const latitude = row.latitude * Math.PI / 180; const longitude = row.longitude * Math.PI / 180;
    return [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
  }
  const firstVector = vector(first); const secondVector = vector(second);
  const crossX = firstVector[1] * secondVector[2] - firstVector[2] * secondVector[1];
  const crossY = firstVector[2] * secondVector[0] - firstVector[0] * secondVector[2];
  const crossZ = firstVector[0] * secondVector[1] - firstVector[1] * secondVector[0];
  const dot = firstVector.reduce((sum, coordinate, index) => sum + coordinate * secondVector[index], 0);
  return 6371 * Math.atan2(Math.hypot(crossX, crossY, crossZ), dot);
}

function pairEdges(rows, timeWindowMinutes, metric = independentDistance) {
  const edges = [];
  for (let first = 0; first < rows.length; first += 1) for (let second = first + 1; second < rows.length; second += 1) {
    const minutesApart = Math.abs(utcMinute(rows[first]) - utcMinute(rows[second]));
    if (minutesApart <= timeWindowMinutes) edges.push({ from: rows[first].id, to: rows[second].id, distanceKm: metric(rows[first], rows[second]), minutesApart });
  }
  return edges;
}

function components(ids, edges, threshold, inclusive) {
  const neighbors = new Map(ids.map(id => [id, []]));
  for (const edge of edges) if (edge.distanceKm < threshold || (inclusive && edge.distanceKm === threshold)) {
    neighbors.get(edge.from).push(edge.to); neighbors.get(edge.to).push(edge.from);
  }
  const unseen = new Set(ids); const groups = [];
  while (unseen.size) {
    const first = unseen.values().next().value; const pending = [first]; const group = [];
    unseen.delete(first);
    while (pending.length) {
      const current = pending.pop(); group.push(current);
      for (const neighbor of neighbors.get(current)) if (unseen.delete(neighbor)) pending.push(neighbor);
    }
    groups.push(group.sort((firstId, secondId) => firstId - secondId));
  }
  return groups.sort((first, second) => first[0] - second[0]);
}

function quadraticOracle(rows, sourceRowId, settings) {
  const edges = pairEdges(rows, settings.timeWindowMinutes);
  const sourceRows = components(rows.map(row => row.id), edges, settings.radiusKm, true).find(group => group.includes(sourceRowId));
  const members = new Set(sourceRows);
  const internal = edges.filter(edge => members.has(edge.from) && members.has(edge.to)).sort((first, second) => first.distanceKm - second.distanceKm);
  const parent = new Map(sourceRows.map(id => [id, id]));
  function root(id) { while (parent.get(id) !== id) id = parent.get(id); return id; }
  let minimumRadiusKm = 0; let selected = 0;
  for (const edge of internal) {
    const firstRoot = root(edge.from); const secondRoot = root(edge.to);
    if (firstRoot === secondRoot) continue;
    parent.set(secondRoot, firstRoot); selected += 1; minimumRadiusKm = edge.distanceKm;
    if (selected === sourceRows.length - 1) break;
  }
  const external = edges.filter(edge => members.has(edge.from) !== members.has(edge.to) && edge.distanceKm <= settings.searchCapKm);
  return { sourceRows, minimumRadiusKm, nextMergeRadiusKm: external.length ? Math.min(...external.map(edge => edge.distanceKm)) : null };
}

function assertCertificates(result, rows) {
  assert.equal(result.status, 'ready');
  const byId = new Map(rows.map(row => [row.id, row]));
  const members = new Set(result.sourceRows);
  assert.ok(members.has(result.sourceRowId));
  assert.equal(result.cohesionEdges.length, result.sourceRows.length - 1);
  let maximum = 0;
  for (const edge of result.cohesionEdges) {
    assert.ok(members.has(edge.from) && members.has(edge.to));
    assert.equal(edge.distanceKm, distanceKm(byId.get(edge.from), byId.get(edge.to)));
    assert.equal(edge.minutesApart, Math.abs(utcMinute(byId.get(edge.from)) - utcMinute(byId.get(edge.to))));
    assert.ok(edge.minutesApart <= result.settings.timeWindowMinutes);
    maximum = Math.max(maximum, edge.distanceKm);
  }
  assert.deepEqual(components(result.sourceRows, result.cohesionEdges, Infinity, true), [result.sourceRows]);
  assert.equal(result.minimumRadiusKm, maximum);
  assert.ok(result.minimumRadiusKm <= result.settings.radiusKm);
  if (result.minimumRadiusKm === 0) assert.deepEqual(result.lowerComponents, []);
  else {
    assert.ok(result.lowerComponents.length >= 2);
    const internal = pairEdges(result.sourceRows.map(id => byId.get(id)), result.settings.timeWindowMinutes, distanceKm);
    assert.deepEqual(result.lowerComponents, components(result.sourceRows, internal, result.minimumRadiusKm, false));
  }
  if (!result.bridge) assert.equal(result.nextMergeRadiusKm, null);
  else {
    const edge = result.bridge;
    assert.ok(members.has(edge.from) && !members.has(edge.to));
    assert.equal(result.nextMergeRadiusKm, edge.distanceKm);
    assert.ok(edge.distanceKm > result.settings.radiusKm && edge.distanceKm <= result.searchCapKm);
    assert.equal(edge.distanceKm, distanceKm(byId.get(edge.from), byId.get(edge.to)));
    assert.equal(edge.minutesApart, Math.abs(utcMinute(byId.get(edge.from)) - utcMinute(byId.get(edge.to))));
    assert.ok(edge.minutesApart <= result.settings.timeWindowMinutes);
  }
}

function componentAt(rows, sourceRowId, radiusKm, timeWindowMinutes) {
  return analyzeRows(rows, { radiusKm, timeWindowMinutes }).events.find(event => event.sourceRows.includes(sourceRowId)).sourceRows.sort((first, second) => first - second);
}

function assertBoundaryReplays(result, rows) {
  const { sourceRowId, minimumRadiusKm, nextMergeRadiusKm, settings } = result;
  if (minimumRadiusKm > 0) {
    assert.ok(componentAt(rows, sourceRowId, minimumRadiusKm * (1 - 1e-8), settings.timeWindowMinutes).length < result.sourceRows.length);
    assert.deepEqual(componentAt(rows, sourceRowId, minimumRadiusKm, settings.timeWindowMinutes), result.sourceRows);
  }
  if (nextMergeRadiusKm !== null) {
    assert.deepEqual(componentAt(rows, sourceRowId, nextMergeRadiusKm * (1 - 1e-8), settings.timeWindowMinutes), result.sourceRows);
    const merged = componentAt(rows, sourceRowId, nextMergeRadiusKm, settings.timeWindowMinutes);
    assert.ok(result.sourceRows.every(id => merged.includes(id)));
    assert.ok(merged.includes(result.bridge.to));
    assert.ok(merged.length > result.sourceRows.length);
  }
}

test('the cohesion bottleneck is an MST threshold, with complete strict-lower cut evidence and boundary replays', () => {
  const rows = makeRows([{}, { longitude: 0.008 }, { longitude: 0.004 }]);
  const settings = { timeWindowMinutes: 0, radiusKm: 1, searchCapKm: 20 };
  const result = analyzeRadiusStability(rows, 0, settings);
  const originalTree = analyzeRows(rows, settings).largestEvent.witnessEdges;
  assert.ok(result.minimumRadiusKm < Math.max(...originalTree.map(edge => edge.distanceKm)));
  assert.ok(Math.abs(result.minimumRadiusKm - quadraticOracle(rows, 0, settings).minimumRadiusKm) < 1e-10);
  assertCertificates(result, rows); assertBoundaryReplays(result, rows);
});

test('bounded three-dimensional external search and dense Prim match independent quadratic small-set oracles', () => {
  const centers = [[0, 0], [60, 120], [89.99, 160], [-89.99, -160], [10, 179.999]];
  for (let seed = 0; seed < 4; seed += 1) {
    const points = centers.flatMap(([latitude, longitude], centerIndex) => Array.from({ length: 5 }, (unused, index) => ({
      latitude: Math.max(-90, Math.min(90, latitude + (index - 2) * 0.004 * (seed + 1))),
      longitude: ((longitude + (index - 2) * 0.007 * (seed + 1) + 180) % 360 + 360) % 360 - 180,
      date: index === 4 ? '2023-07-13' : '2023-07-12',
      time: 420 + (index * 7 + centerIndex * 3 + seed) % 31
    })));
    const rows = makeRows(points).reverse();
    const settings = { timeWindowMinutes: 15, radiusKm: 1.2, searchCapKm: 20 };
    for (const sourceRowId of [0, 5, 10, 15, 20]) {
      const result = analyzeRadiusStability(rows, sourceRowId, settings);
      const expected = quadraticOracle(rows, sourceRowId, settings);
      assert.deepEqual(result.sourceRows, expected.sourceRows);
      assert.ok(Math.abs(result.minimumRadiusKm - expected.minimumRadiusKm) < 1e-8);
      if (expected.nextMergeRadiusKm === null) assert.equal(result.nextMergeRadiusKm, null);
      else assert.ok(Math.abs(result.nextMergeRadiusKm - expected.nextMergeRadiusKm) < 1e-8);
      assertCertificates(result, rows);
    }
  }
});

test('equal critical edges are removed together and simultaneous first bridges join at the inclusive upper threshold', () => {
  const rows = makeRows([{}, { longitude: 0.005 }, { longitude: -0.005 }, { longitude: 0.02 }, { longitude: -0.02 }]);
  const result = analyzeRadiusStability(rows, 0, { timeWindowMinutes: 0, radiusKm: 0.75 });
  assert.deepEqual(result.sourceRows, [0, 1, 2]);
  assert.equal(result.cohesionEdges.filter(edge => edge.distanceKm === result.minimumRadiusKm).length, 2);
  assert.deepEqual(result.lowerComponents, [[0], [1], [2]]);
  assert.deepEqual([result.bridge.from, result.bridge.to], [1, 3]);
  assert.equal(distanceKm(rows[1], rows[3]), distanceKm(rows[2], rows[4]));
  assert.deepEqual(componentAt(rows, 0, result.nextMergeRadiusKm, 0), [0, 1, 2, 3, 4]);
  assertCertificates(result, rows); assertBoundaryReplays(result, rows);
});

test('date-line neighbors and cross-midnight times select the actual eligible external bridge', () => {
  const rows = makeRows([{ latitude: 10, longitude: 179.999, time: 1438 }, { latitude: 10, longitude: -179.999, date: '2023-07-13', time: 3 }, { latitude: 10, longitude: 179.99, date: '2023-07-13', time: 9 }, { latitude: 10, longitude: -179.9991, date: '2023-07-14', time: 3 }]);
  const result = analyzeRadiusStability(rows, 0, { timeWindowMinutes: 10, radiusKm: 0.3 });
  assert.deepEqual(result.sourceRows, [0, 1]);
  assert.deepEqual([result.bridge.from, result.bridge.to, result.bridge.minutesApart], [1, 2, 6]);
  assert.equal(result.cohesionEdges[0].minutesApart, 5);
  assertCertificates(result, rows); assertBoundaryReplays(result, rows);
});

test('zero bottlenecks use empty lower partitions, cap endpoints are inclusive, and null is only cap-limited', () => {
  for (const points of [[{}], [{}, {}]]) {
    const rows = makeRows(points); const result = analyzeRadiusStability(rows, 0);
    assert.equal(result.minimumRadiusKm, 0);
    assert.deepEqual(result.lowerComponents, []);
    assert.equal(result.nextMergeRadiusKm, null);
    assertCertificates(result, rows);
  }
  const rows = makeRows([{}, { longitude: 0.01 }]);
  const limited = analyzeRadiusStability(rows, 0, { radiusKm: 0.5, searchCapKm: 1 });
  assert.equal(limited.status, 'ready'); assert.equal(limited.nextMergeRadiusKm, null);
  assert.equal(limited.searchCapKm, 1);
  const exactCap = distanceKm(rows[0], rows[1]);
  const found = analyzeRadiusStability(rows, 0, { radiusKm: 0.5, searchCapKm: exactCap });
  assert.equal(found.nextMergeRadiusKm, exactCap);
  assertCertificates(found, rows); assertBoundaryReplays(found, rows);
});

test('frozen reordered sources and settings remain unchanged, returned evidence is detached, and invalid input fails', () => {
  const rows = makeRows([{}, { longitude: 0.005 }, { longitude: -0.005 }, { longitude: 0.02 }]).reverse();
  rows[0].bucket = 'caller-owned';
  const before = structuredClone(rows); rows.forEach(Object.freeze); Object.freeze(rows);
  const settings = Object.freeze({ timeWindowMinutes: 0, radiusKm: 0.75, searchCapKm: 20 });
  const result = analyzeRadiusStability(rows, 0, settings); const expected = structuredClone(result);
  result.sourceRows.push(99); result.cohesionEdges[0].from = 99; result.lowerComponents[0].push(99); result.bridge.to = 99; result.settings.radiusKm = 20;
  assert.deepEqual(rows, before);
  assert.deepEqual(analyzeRadiusStability(rows, 0, settings), expected);
  assert.equal(settings.radiusKm, 0.75);
  assert.throws(() => analyzeRadiusStability(rows, 99), /not present/);
  assert.throws(() => analyzeRadiusStability(rows, -1), /sourceRowId/);
  assert.throws(() => analyzeRadiusStability(rows, 0, { searchCapKm: 1 }), /searchCapKm/);
  assert.throws(() => analyzeRadiusStability(rows, 0, { searchCapKm: 21 }), /searchCapKm/);
  assert.throws(() => analyzeRadiusStability(rows, 0, { timeWindowMinutes: 181 }), /limits/);
  assert.throws(() => analyzeRadiusStability(makeRows([{ date: '2023-02-29' }]), 0), /date/);
  assert.throws(() => analyzeRadiusStability(makeRows([{}, { id: 0 }]), 0), /unique/);
});

test('more than two million potential internal pairs returns work-limit with no partial thresholds or certificates', () => {
  const rows = makeRows(Array.from({ length: 2001 }, () => ({})));
  rows.forEach(Object.freeze); Object.freeze(rows);
  const result = analyzeRadiusStability(rows, 0);
  assert.equal(result.status, 'work-limit');
  assert.equal(result.sourceRows.length, 2001);
  assert.equal(result.minimumRadiusKm, null); assert.equal(result.nextMergeRadiusKm, null);
  assert.deepEqual(result.cohesionEdges, []); assert.deepEqual(result.lowerComponents, []);
  assert.equal(result.bridge, null);
});

test('the frozen real CSV reproduces both requested member intervals and external bridge witnesses', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/hotspotledger/data.json', import.meta.url), 'utf8'));
  const bytes = await readFile(new URL('../public/hotspotledger/data.csv', import.meta.url));
  assert.equal(bytes.length, manifest.bytes); assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  const rows = parseCsv(bytes.toString('utf8'), manifest); rows.forEach(Object.freeze); Object.freeze(rows);
  const examples = [
    { sourceRowId: 25949, radiusKm: 2, rows: 268, minimum: 0.9938748261211855, next: 16.014806320378508, bridge: [26198, 26266], cutSizes: [267, 1] },
    { sourceRowId: 32, radiusKm: 0.5, rows: 3, minimum: 0.3974705405791493, next: 0.6122731315651955, bridge: [33, 31], cutSizes: [2, 1] }
  ];
  for (const example of examples) {
    const result = analyzeRadiusStability(rows, example.sourceRowId, { radiusKm: example.radiusKm });
    assert.equal(result.sourceRows.length, example.rows);
    assert.equal(result.minimumRadiusKm, example.minimum); assert.equal(result.nextMergeRadiusKm, example.next);
    assert.deepEqual([result.bridge.from, result.bridge.to], example.bridge);
    assert.deepEqual(result.lowerComponents.map(group => group.length), example.cutSizes);
    assertCertificates(result, rows);
  }
});
