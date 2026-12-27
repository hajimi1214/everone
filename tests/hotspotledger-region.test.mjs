import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeRows, distanceKm, parseCsv } from '../public/hotspotledger/engine.mjs';
import { analyzeMembershipRegion } from '../public/hotspotledger/region.mjs';

function makeRows(points) {
  return points.map((point, index) => ({ id: index, latitude: 0, longitude: 0, date: '2023-07-12', time: 0, satellite: 'N', timeLabel: '0000', confidence: 'n', frp: 1, daynight: 'N', ...point }));
}

function utcMinute(row) { return Date.parse(row.date + 'T00:00:00.000Z') / 60000 + row.time; }
function eligible(first, second, radius, time) { return Math.abs(utcMinute(first) - utcMinute(second)) <= time && distanceKm(first, second) <= radius; }

function component(rows, sourceRowId, radius, time) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const seen = new Set([sourceRowId]); const pending = [sourceRowId];
  while (pending.length) {
    const from = byId.get(pending.pop());
    for (const to of rows) if (!seen.has(to.id) && eligible(from, to, radius, time)) { seen.add(to.id); pending.push(to.id); }
  }
  return [...seen].sort((first, second) => first - second);
}

function predicted(region, radius, time) {
  const slab = region.slabs.find(entry => time >= entry.timeFromMinutes && time <= entry.timeThroughMinutes);
  return slab.canPersist && radius > 0 && radius <= 20 && radius >= slab.minimumRadiusKm && (slab.nextMergeRadiusKm === null || radius < slab.nextMergeRadiusKm);
}

function assertCertificates(region, rows) {
  assert.equal(region.status, 'ready');
  const byId = new Map(rows.map(row => [row.id, row]));
  const members = new Set(region.sourceRows);
  let nextTime = 0;
  for (const slab of region.slabs) {
    assert.equal(slab.timeFromMinutes, nextTime); nextTime = slab.timeThroughMinutes + 1;
    assert.ok(slab.timeThroughMinutes >= slab.timeFromMinutes);
    const lower = slab.minimumRadiusKm;
    if (lower !== null) {
      assert.equal(slab.cohesionEdges.length, members.size - 1);
      const memberRows = region.sourceRows.map(id => byId.get(id));
      assert.deepEqual(component(memberRows, region.sourceRowId, lower, slab.timeFromMinutes), region.sourceRows);
      for (const edge of slab.cohesionEdges) {
        assert.ok(members.has(edge.from) && members.has(edge.to));
        assert.equal(edge.distanceKm, distanceKm(byId.get(edge.from), byId.get(edge.to)));
        assert.ok(edge.distanceKm <= lower && edge.minutesApart <= slab.timeFromMinutes);
      }
    } else assert.deepEqual(slab.cohesionEdges, []);
    if (lower === 0) assert.deepEqual(slab.lowerComponents, []);
    else {
      const partition = new Map();
      slab.lowerComponents.forEach((group, index) => group.forEach(id => { assert.ok(!partition.has(id)); partition.set(id, index); }));
      assert.deepEqual([...partition.keys()].sort((first, second) => first - second), region.sourceRows);
      assert.ok(slab.lowerComponents.length >= 2);
      for (const first of region.sourceRows) for (const second of region.sourceRows) {
        if (partition.get(first) === partition.get(second)) continue;
        const time = Math.abs(utcMinute(byId.get(first)) - utcMinute(byId.get(second)));
        const distance = distanceKm(byId.get(first), byId.get(second));
        assert.ok(time > slab.timeThroughMinutes || (lower === null ? distance > 20 : distance >= lower));
      }
    }
    for (const time of [slab.timeFromMinutes, slab.timeThroughMinutes]) {
      let shortest = Infinity;
      for (const first of region.sourceRows) for (const second of rows) {
        if (members.has(second.id) || Math.abs(utcMinute(byId.get(first)) - utcMinute(second)) > time) continue;
        shortest = Math.min(shortest, distanceKm(byId.get(first), second));
      }
      assert.equal(slab.nextMergeRadiusKm, shortest <= 20 ? shortest : null);
    }
    if (slab.bridge) {
      assert.ok(members.has(slab.bridge.from) && !members.has(slab.bridge.to));
      assert.equal(slab.bridge.distanceKm, slab.nextMergeRadiusKm);
      assert.ok(slab.bridge.minutesApart <= slab.timeFromMinutes);
    }
  }
  assert.equal(nextTime, 181);
}

function assertQuadraticReplay(region, rows) {
  const radii = new Set([1e-10, 20]);
  for (const first of rows) for (const second of rows) {
    const distance = distanceKm(first, second);
    if (distance > 0 && distance <= 20) { radii.add(distance); radii.add(distance * (1 - 1e-9)); radii.add(Math.min(20, distance * (1 + 1e-9))); }
  }
  for (let time = 0; time <= 180; time += 1) for (const radius of radii) {
    const actual = component(rows, region.sourceRowId, radius, time);
    assert.equal(predicted(region, radius, time), JSON.stringify(actual) === JSON.stringify(region.sourceRows), 'time=' + time + ', radius=' + radius);
  }
}

test('a member set can exist, become impossible at every radius, then exist again as the time rule grows', () => {
  const rows = makeRows([{ longitude: 0, time: 0 }, { longitude: 0.01, time: 10 }, { longitude: 0.005, time: 20 }, { longitude: 0.017, time: 25 }]);
  const region = analyzeMembershipRegion(rows, 0, { timeWindowMinutes: 10, radiusKm: 1.2 });
  assert.deepEqual(region.sourceRows, [0, 1, 2]);
  assert.deepEqual(region.slabs.map(slab => [slab.timeFromMinutes, slab.timeThroughMinutes, slab.canPersist]), [[0, 4, false], [5, 9, false], [10, 14, true], [15, 19, false], [20, 180, true]]);
  assertCertificates(region, rows); assertQuadraticReplay(region, rows);
});

test('every integer window and critical-radius side agrees with independent full-graph traversal', () => {
  const centers = [[0, 179.999], [89.99, -140], [-40, 20]];
  for (const [latitude, longitude] of centers) {
    const rows = makeRows(Array.from({ length: 7 }, (unused, index) => ({
      latitude: latitude + (index % 3 - 1) * 0.003,
      longitude: ((longitude + index * 0.006 + 180) % 360 + 360) % 360 - 180,
      date: index > 3 ? '2023-07-13' : '2023-07-12',
      time: index > 3 ? (index - 4) * 7 : 1420 + index * 4
    }))).reverse();
    const region = analyzeMembershipRegion(rows, 2, { timeWindowMinutes: 15, radiusKm: 1 });
    assertCertificates(region, rows); assertQuadraticReplay(region, rows);
  }
});

test('zero-distance external bridges, singletons and the inclusive spatial cap retain exact endpoint meanings', () => {
  const singleton = analyzeMembershipRegion(makeRows([{}]), 0);
  assert.equal(singleton.slabs.length, 1); assert.equal(singleton.slabs[0].minimumRadiusKm, 0);
  assert.equal(singleton.slabs[0].upperInclusive, true);
  assert.ok(predicted(singleton, 20, 180)); assert.ok(!predicted(singleton, 0, 0));
  const duplicates = makeRows([{}, { time: 10 }]);
  const region = analyzeMembershipRegion(duplicates, 0, { timeWindowMinutes: 0 });
  assert.deepEqual(region.slabs.map(slab => slab.canPersist), [true, false]);
  assert.equal(region.slabs[1].nextMergeRadiusKm, 0);
  assertCertificates(region, duplicates); assertQuadraticReplay(region, duplicates);
  const far = makeRows([{}, { longitude: 1 }]);
  assert.equal(analyzeMembershipRegion(far, 0).slabs[0].nextMergeRadiusKm, null);
});

test('slab coalescing keeps a start-valid tree and an end-valid strict-lower partition', () => {
  const rows = makeRows([{ longitude: 0, time: 0 }, { longitude: 0.006, time: 0 }, { longitude: 0.003, time: 8 }, { longitude: 0.02, time: 7 }, { longitude: 0.02, time: 8 }]);
  const region = analyzeMembershipRegion(rows, 0, { radiusKm: 0.7, timeWindowMinutes: 0 });
  assertCertificates(region, rows); assertQuadraticReplay(region, rows);
});

test('immutable input stays detached, invalid source data fails, and work limits carry no partial slabs', () => {
  const rows = makeRows([{}, { longitude: 0.005, time: 10 }]);
  rows.forEach(Object.freeze); Object.freeze(rows);
  const options = Object.freeze({ radiusKm: 1, timeWindowMinutes: 30 });
  const before = JSON.stringify(rows);
  const region = analyzeMembershipRegion(rows, 0, options);
  region.sourceRows.push(77); region.settings.radiusKm = 10; region.slabs[0].lowerComponents.push([999]);
  assert.equal(JSON.stringify(rows), before); assert.equal(options.radiusKm, 1);
  assert.throws(() => analyzeMembershipRegion(rows, 99), /not present/);
  assert.throws(() => analyzeMembershipRegion(makeRows([{ date: '2023-02-29' }]), 0), /date/);
  const limited = analyzeMembershipRegion(makeRows(Array.from({ length: 633 }, () => ({}))), 0);
  assert.equal(limited.status, 'work-limit'); assert.equal(limited.reason, 'internal-pairs');
  assert.deepEqual(limited.slabs, []); assert.equal(limited.sourceRows.length, 633);
});

test('the real 268-row group has no retaining radius at time windows of 100 minutes or more', async () => {
  const rows = parseCsv(await readFile(new URL('../public/hotspotledger/data.csv', import.meta.url), 'utf8'));
  const region = analyzeMembershipRegion(rows, 25949);
  assert.equal(region.status, 'ready'); assert.equal(region.sourceRows.length, 268);
  assert.deepEqual(region.slabs.map(slab => [slab.timeFromMinutes, slab.timeThroughMinutes, slab.canPersist]), [[0, 99, true], [100, 180, false]]);
  assert.ok(Math.abs(region.slabs[0].minimumRadiusKm - 0.9938748261211855) < 1e-12);
  assert.ok(Math.abs(region.slabs[1].nextMergeRadiusKm - 0.01863018074852572) < 1e-12);
  assert.deepEqual([region.slabs[1].bridge.from, region.slabs[1].bridge.to, region.slabs[1].bridge.minutesApart], [26078, 39814, 100]);
  assert.ok(!predicted(region, 0.9938748261211855, 100));
  const before = analyzeRows(rows, { radiusKm: 2, timeWindowMinutes: 99 }).events.find(event => event.sourceRows.includes(25949));
  const after = analyzeRows(rows, { radiusKm: 2, timeWindowMinutes: 100 }).events.find(event => event.sourceRows.includes(25949));
  assert.deepEqual(before.sourceRows, region.sourceRows);
  assert.equal(after.sourceRows.length, 461);
});
