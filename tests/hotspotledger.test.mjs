import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeRows, parseCsv } from '../public/hotspotledger/engine.mjs';

const csvHeader = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
const csv = [
  csvHeader,
  '10,20,300,0.4,0.4,2023-07-12,700,N,VIIRS,n,2.0NRT,280,4.5,D',
  '10.005,20.004,301,0.4,0.4,2023-07-12,705,N,VIIRS,h,2.0NRT,281,6.5,D',
  '40,-70,310,0.4,0.4,2023-07-12,700,N,VIIRS,n,2.0NRT,282,2.0,D'
].join('\n');

function detectionRows(points) {
  return parseCsv([csvHeader, ...points.map(({ latitude = 0, longitude = 0, date = '2023-07-12', time = '0700', satellite = 'N', confidence = 'n', frp = 1, daynight = 'D' }) => [latitude, longitude, 300, 0.4, 0.4, date, time, satellite, 'VIIRS', confidence, '2.0NRT', 280, frp, daynight].join(','))].join('\n'), { rowCount: points.length });
}

function utcMinute(row) {
  return Date.parse(row.date + 'T00:00:00Z') / 60000 + row.time;
}

function angularDistanceKm(first, second) {
  const firstLatitude = first.latitude * Math.PI / 180;
  const secondLatitude = second.latitude * Math.PI / 180;
  const firstLongitude = first.longitude * Math.PI / 180;
  const secondLongitude = second.longitude * Math.PI / 180;
  const firstVector = [Math.cos(firstLatitude) * Math.cos(firstLongitude), Math.cos(firstLatitude) * Math.sin(firstLongitude), Math.sin(firstLatitude)];
  const secondVector = [Math.cos(secondLatitude) * Math.cos(secondLongitude), Math.cos(secondLatitude) * Math.sin(secondLongitude), Math.sin(secondLatitude)];
  const crossX = firstVector[1] * secondVector[2] - firstVector[2] * secondVector[1];
  const crossY = firstVector[2] * secondVector[0] - firstVector[0] * secondVector[2];
  const crossZ = firstVector[0] * secondVector[1] - firstVector[1] * secondVector[0];
  const dot = firstVector.reduce((sum, coordinate, index) => sum + coordinate * secondVector[index], 0);
  return 6371 * Math.atan2(Math.hypot(crossX, crossY, crossZ), dot);
}

function canonicalPartition(groups) {
  return groups.map(group => [...group].sort((first, second) => first - second)).sort((first, second) => first[0] - second[0]);
}

function oraclePartition(rows, settings) {
  const adjacency = rows.map(() => []);
  for (let first = 0; first < rows.length; first += 1) for (let second = first + 1; second < rows.length; second += 1) {
    if (Math.abs(utcMinute(rows[first]) - utcMinute(rows[second])) <= settings.timeWindowMinutes && angularDistanceKm(rows[first], rows[second]) <= settings.radiusKm) {
      adjacency[first].push(second); adjacency[second].push(first);
    }
  }
  const unseen = new Set(rows.map((row, index) => index));
  const groups = [];
  while (unseen.size) {
    const root = unseen.values().next().value;
    const pending = [root]; const members = [];
    unseen.delete(root);
    while (pending.length) {
      const current = pending.pop();
      members.push(rows[current].id);
      for (const neighbor of adjacency[current]) if (unseen.delete(neighbor)) pending.push(neighbor);
    }
    groups.push(members);
  }
  return canonicalPartition(groups);
}

function assertWitnessTrees(result, rows) {
  const source = new Map(rows.map(row => [row.id, row]));
  const covered = result.events.flatMap(event => event.sourceRows).sort((first, second) => first - second);
  assert.deepEqual(covered, rows.map(row => row.id).sort((first, second) => first - second));
  for (const event of result.events) {
    assert.equal(event.witnessEdges.length, event.rows - 1);
    const adjacency = new Map(event.sourceRows.map(id => [id, []]));
    for (const edge of event.witnessEdges) {
      assert.deepEqual(Object.keys(edge).sort(), ['distanceKm', 'from', 'minutesApart', 'to']);
      assert.ok(adjacency.has(edge.from) && adjacency.has(edge.to));
      assert.notEqual(edge.from, edge.to);
      const first = source.get(edge.from); const second = source.get(edge.to);
      assert.ok(Number.isFinite(edge.distanceKm) && edge.distanceKm >= 0 && edge.distanceKm <= result.settings.radiusKm);
      assert.ok(Math.abs(edge.distanceKm - angularDistanceKm(first, second)) < 1e-8);
      assert.equal(edge.minutesApart, Math.abs(utcMinute(first) - utcMinute(second)));
      assert.ok(edge.minutesApart <= result.settings.timeWindowMinutes);
      adjacency.get(edge.from).push(edge.to); adjacency.get(edge.to).push(edge.from);
    }
    const visited = new Set([event.sourceRows[0]]); const pending = [event.sourceRows[0]];
    while (pending.length) for (const neighbor of adjacency.get(pending.pop())) if (!visited.has(neighbor)) { visited.add(neighbor); pending.push(neighbor); }
    assert.equal(visited.size, event.rows);
    const times = event.sourceRows.map(id => utcMinute(source.get(id)));
    const first = Math.min(...times); const last = Math.max(...times);
    assert.equal(event.startUtc, new Date(first * 60000).toISOString());
    assert.equal(event.endUtc, new Date(last * 60000).toISOString());
    assert.equal(event.start, ((first % 1440) + 1440) % 1440);
    assert.equal(event.end, ((last % 1440) + 1440) % 1440);
  }
  assert.equal(result.events.reduce((sum, event) => sum + event.witnessEdges.length, 0), rows.length - result.events.length);
}

function deterministicRows(seed) {
  let state = seed >>> 0;
  function nextUnit() { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; }
  const centers = [[0, 0], [60, 120], [89.99, 160], [-89.99, -160], [10, 179.999], [-30, -179.999], [45, -70], [0, -90]];
  const points = [];
  for (const [latitude, longitude] of centers) for (let index = 0; index < 6; index += 1) {
    const dateTime = new Date(Date.UTC(2023, 6, 12, 23, 0) + (Math.floor(nextUnit() * 3) * 1440 + Math.floor(nextUnit() * 121)) * 60000).toISOString();
    points.push({ latitude: Math.max(-90, Math.min(90, latitude + (nextUnit() - 0.5) * 0.08)), longitude: ((longitude + (nextUnit() - 0.5) * 0.08 + 180) % 360 + 360) % 360 - 180, date: dateTime.slice(0, 10), time: dateTime.slice(11, 16).replace(':', '') });
  }
  const rows = detectionRows(points);
  for (let index = rows.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(nextUnit() * (index + 1));
    [rows[index], rows[swap]] = [rows[swap], rows[index]];
  }
  return rows;
}

test('FIRMS parser preserves row evidence and rejects a mismatched frozen count', () => {
  const rows = parseCsv(csv, { rowCount: 3 });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].time, 420);
  assert.equal(rows[1].confidence, 'h');
  assert.deepEqual(rows.map(row => row.id), [0, 1, 2]);
  assert.equal(rows[0].timeLabel, '0700');
  assert.throws(() => parseCsv(csv, { rowCount: 4 }), /row count/);
});

test('candidate events are explicit connected components, not raw detections', () => {
  const rows = parseCsv(csv, { rowCount: 3 });
  const narrow = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 2 });
  const wide = analyzeRows(rows, { timeWindowMinutes: 10, radiusKm: 2 });
  assert.equal(narrow.rowCount, 3);
  assert.equal(narrow.sliceCount, 2);
  assert.equal(narrow.events.length, 3);
  assert.equal(wide.events.length, 2);
  assert.equal(wide.events[0].rows, 2);
  assert.deepEqual([...wide.events[0].sourceRows].sort((first, second) => first - second), [0, 1]);
  assert.equal(wide.largestEvent.maxFrp, 6.5);
  assert.equal(wide.largestEvent.startUtc, '2023-07-12T07:00:00.000Z');
  assert.equal(wide.largestEvent.endUtc, '2023-07-12T07:05:00.000Z');
  assertWitnessTrees(wide, rows);
  assertWitnessTrees(narrow, rows);
});

test('event rules remain bounded and source rows stay detached', () => {
  const rows = parseCsv(csv, { rowCount: 3 });
  const result = analyzeRows(rows, { timeWindowMinutes: 30, radiusKm: 5 });
  result.events[0].sourceRows.push(99);
  assert.equal(rows.length, 3);
  assert.throws(() => analyzeRows(rows, { timeWindowMinutes: 181, radiusKm: 2 }), /limits/);
  assert.throws(() => analyzeRows(rows, { timeWindowMinutes: 30, radiusKm: 21 }), /limits/);
});

test('calendar validation rejects normalization of nonexistent dates and accepts Gregorian leap days', () => {
  for (const date of ['2023-02-29', '1900-02-29', '2024-02-30', '2024-04-31', '2024-00-01', '2024-13-01', '2024-01-00', '2024-01-32', '2024-2-29', '2024-02-29T00:00:00Z']) {
    assert.throws(() => detectionRows([{ date }]), /date/, date);
    const rows = detectionRows([{}]); rows[0].date = date;
    const before = structuredClone(rows);
    assert.throws(() => analyzeRows(rows), /date/, date);
    assert.deepEqual(rows, before);
  }
  for (const date of ['2000-02-29', '2024-02-29', '0042-01-01', '0000-02-29']) {
    const rows = detectionRows([{ date, time: '0000' }]);
    assert.equal(analyzeRows(rows).largestEvent.startUtc, date + 'T00:00:00.000Z');
  }
});

test('UTC times and finite rule limits reject invalid values without changing source rows', () => {
  for (const time of ['2400', '1260', '-1', '12:00', 'abcd']) assert.throws(() => detectionRows([{ time }]), /acq_time/);
  const rows = detectionRows([{}]);
  for (const time of [-1, 1440, 10.5, NaN]) assert.throws(() => analyzeRows([{ ...rows[0], time }]), /UTC minute/);
  for (const timeWindowMinutes of [-1, 181, 1.5, Infinity]) assert.throws(() => analyzeRows(rows, { timeWindowMinutes }), /limits|integer/);
  for (const radiusKm of [0, -1, 21, Infinity]) assert.throws(() => analyzeRows(rows, { radiusKm }), /limits|finite/);
});

test('three-dimensional buckets retain neighbors across the international date line', () => {
  for (const [firstLongitude, secondLongitude] of [[179.999, -179.999], [180, -180]]) {
    const rows = detectionRows([{ longitude: firstLongitude }, { longitude: secondLongitude }]);
    const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 0.5 });
    assert.equal(result.events.length, 1);
    assert.deepEqual(result.events[0].sourceRows, [0, 1]);
    assert.ok(Math.abs(Math.abs(result.events[0].longitude) - 180) < 1e-10);
    assertWitnessTrees(result, rows);
  }
});

test('longitude centers use a circular mean with a deterministic fallback for a vanishing resultant', () => {
  const rows = detectionRows([{ longitude: 179.998 }, { longitude: -179.999 }, { longitude: -179.998 }]);
  const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 0.5 });
  assert.equal(result.events.length, 1);
  assert.ok(Math.abs(result.largestEvent.longitude - (-179.99966666666666)) < 1e-9);
  assertWitnessTrees(result, rows);
  const polar = detectionRows([{ latitude: 90, longitude: 30 }, { latitude: 90, longitude: -150 }]);
  const polarResult = analyzeRows(polar, { timeWindowMinutes: 0, radiusKm: 0.5 });
  assert.equal(polarResult.events.length, 1);
  assert.equal(polarResult.largestEvent.longitude, 30);
  assertWitnessTrees(polarResult, polar);
});

test('polar neighbors remain connected despite widely separated longitude labels', () => {
  for (const latitude of [89.99, -89.99, 90, -90]) {
    const rows = detectionRows([{ latitude, longitude: -160 }, { latitude, longitude: 160 }]);
    const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 1 });
    assert.equal(result.events.length, 1, 'latitude ' + latitude);
    assertWitnessTrees(result, rows);
  }
});

test('latitude-dependent projected X displacement cannot hide a valid spherical neighbor', () => {
  const rows = detectionRows([{ latitude: 60, longitude: 120 }, { latitude: 60.01, longitude: 120 }]);
  const oldBuckets = rows.map(row => Math.floor(row.longitude * Math.cos(row.latitude * Math.PI / 180) * 111.32 / 1.2));
  assert.ok(Math.abs(oldBuckets[0] - oldBuckets[1]) > 1);
  assert.ok(angularDistanceKm(rows[0], rows[1]) < 1.2);
  const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 1.2 });
  assert.equal(result.events.length, 1);
  assertWitnessTrees(result, rows);
});

test('radius filtering uses the spherical arc rather than bucket membership or chord length', () => {
  for (const radiusKm of [0.5, 2, 20]) for (const factor of [1 - 1e-8, 1 + 1e-8]) {
    const rows = detectionRows([{}, { longitude: radiusKm / 6371 * 180 / Math.PI * factor }]);
    const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm });
    assert.equal(result.events.length, factor < 1 ? 1 : 2);
    assertWitnessTrees(result, rows);
  }
});

test('UTC windows cross midnight while equal daily minutes on later dates remain separate', () => {
  const rows = detectionRows([{ date: '2023-07-13', time: '0003' }, { date: '2023-07-12', time: '2358' }, { date: '2023-07-14', time: '0003' }]);
  const before = structuredClone(rows);
  const result = analyzeRows(rows, { timeWindowMinutes: 5, radiusKm: 1 });
  assert.deepEqual(canonicalPartition(result.events.map(event => event.sourceRows)), [[0, 1], [2]]);
  assert.equal(result.sliceCount, 3);
  assert.equal(result.largestEvent.start, 1438);
  assert.equal(result.largestEvent.end, 3);
  assert.equal(result.largestEvent.startUtc, '2023-07-12T23:58:00.000Z');
  assert.equal(result.largestEvent.endUtc, '2023-07-13T00:03:00.000Z');
  assert.equal(result.largestEvent.witnessEdges[0].minutesApart, 5);
  assert.equal(analyzeRows(rows, { timeWindowMinutes: 4, radiusKm: 1 }).events.length, 3);
  assert.deepEqual(rows, before);
  assertWitnessTrees(result, rows);
});

test('calendar rollover works at year and leap-month boundaries with inclusive UTC windows', () => {
  for (const [dateBefore, dateAfter] of [['2023-12-31', '2024-01-01'], ['2024-02-29', '2024-03-01']]) {
    const rows = detectionRows([{ date: dateBefore, time: '2359' }, { date: dateAfter, time: '0000' }]);
    assert.equal(analyzeRows(rows, { timeWindowMinutes: 0 }).events.length, 2);
    const result = analyzeRows(rows, { timeWindowMinutes: 1 });
    assert.equal(result.events.length, 1);
    assert.equal(result.largestEvent.startUtc, dateBefore + 'T23:59:00.000Z');
    assert.equal(result.largestEvent.endUtc, dateAfter + 'T00:00:00.000Z');
    assertWitnessTrees(result, rows);
  }
});

test('a witness tree proves transitive connectivity even when total time and distance spans exceed the rule', () => {
  const rows = detectionRows([{ longitude: 0, time: '2350' }, { longitude: 0.008, time: '2357' }, { longitude: 0.016, date: '2023-07-13', time: '0004' }, { longitude: 0.024, date: '2023-07-13', time: '0011' }]);
  const result = analyzeRows(rows, { timeWindowMinutes: 7, radiusKm: 1 });
  assert.equal(result.events.length, 1);
  assert.equal(result.largestEvent.rows, 4);
  assert.ok(angularDistanceKm(rows[0], rows[3]) > 2);
  assert.equal((Date.parse(result.largestEvent.endUtc) - Date.parse(result.largestEvent.startUtc)) / 60000, 21);
  assert.deepEqual(result.largestEvent.witnessEdges.map(edge => [edge.from, edge.to, edge.minutesApart]), [[0, 1, 7], [1, 2, 7], [2, 3, 7]]);
  assertWitnessTrees(result, rows);
});

test('redundant neighbors record only successful unions while singletons retain empty edge lists', () => {
  const rows = detectionRows([{}, {}, {}, {}, { longitude: 30 }]);
  const result = analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 0.5 });
  assert.deepEqual(result.events.map(event => event.rows), [4, 1]);
  assert.equal(result.largestEvent.witnessEdges.length, 3);
  assert.deepEqual(result.events[1].witnessEdges, []);
  assertWitnessTrees(result, rows);
});

test('reordered input keeps original zero-based source IDs in groups and witness endpoints', () => {
  const parsed = parseCsv(csv);
  const rows = [parsed[2], parsed[1], parsed[0]];
  const before = structuredClone(rows);
  const result = analyzeRows(rows, { timeWindowMinutes: 10, radiusKm: 2 });
  assert.deepEqual(canonicalPartition(result.events.map(event => event.sourceRows)), [[0, 1], [2]]);
  assert.deepEqual(result.largestEvent.witnessEdges.map(edge => [edge.from, edge.to]), [[0, 1]]);
  assert.deepEqual(rows, before);
  assertWitnessTrees(result, rows);
});

test('analysis accepts frozen inputs, preserves caller metadata, and detaches all returned evidence', () => {
  const rows = detectionRows([{}, { longitude: 0.004, time: '0705' }, { longitude: 30 }]);
  rows[0].bucket = 'caller-owned';
  const before = structuredClone(rows);
  rows.forEach(Object.freeze); Object.freeze(rows);
  const options = Object.freeze({ timeWindowMinutes: 10, radiusKm: 2 });
  const result = analyzeRows(rows, options);
  const expected = structuredClone(result);
  result.events[0].sourceRows.push(99);
  result.events[0].confidence.push('changed');
  result.events[0].daynight.push('changed');
  result.events[0].witnessEdges[0].from = 99;
  result.events[0].witnessEdges.push({ from: 98, to: 99, distanceKm: 0, minutesApart: 0 });
  result.settings.radiusKm = 20;
  result.slices[0].date = '2000-01-01';
  assert.deepEqual(rows, before);
  assert.equal(options.radiusKm, 2);
  assert.deepEqual(analyzeRows(rows, options), expected);
  assert.equal(analyzeRows(rows, { timeWindowMinutes: 0, radiusKm: 2 }).events.length, 3);
  assert.deepEqual(rows, before);
});

test('spherical buckets match an independent quadratic graph traversal on deterministic global point sets', () => {
  for (const seed of [1, 137, 2026, 98765, 0xdecafbad, 0xc0ffee11, 0xffffffff, 0]) {
    const rows = deterministicRows(seed); const before = structuredClone(rows);
    for (const radiusKm of [0.5, 1.2, 2, 5, 20]) for (const timeWindowMinutes of [0, 10, 30, 60, 180]) {
      const settings = { radiusKm, timeWindowMinutes };
      const result = analyzeRows(rows, settings);
      assert.deepEqual(canonicalPartition(result.events.map(event => event.sourceRows)), oraclePartition(rows, settings), JSON.stringify({ seed, ...settings }));
      assertWitnessTrees(result, rows);
    }
    assert.deepEqual(rows, before);
  }
});

test('the frozen real FIRMS input matches its manifest and all three UI rule summaries with verifiable trees', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/hotspotledger/data.json', import.meta.url), 'utf8'));
  const bytes = await readFile(new URL('../public/hotspotledger/data.csv', import.meta.url));
  assert.equal(bytes.length, manifest.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  const rows = parseCsv(bytes.toString('utf8'), manifest);
  assert.equal(rows.length, 74605);
  assert.equal(rows[0].id, 0);
  assert.equal(rows.at(-1).id, rows.length - 1);
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  rows.forEach(Object.freeze); Object.freeze(rows);
  const summaries = [
    { settings: { timeWindowMinutes: 0, radiusKm: 0.5 }, events: 38633, singletons: 24725, largestRows: 241, witnessEdges: 35972 },
    { settings: {}, events: 22506, singletons: 10764, largestRows: 268, witnessEdges: 52099 },
    { settings: { timeWindowMinutes: 60, radiusKm: 5 }, events: 16434, singletons: 6824, largestRows: 555, witnessEdges: 58171 }
  ];
  for (const summary of summaries) {
    const result = analyzeRows(rows, summary.settings);
    assert.equal(result.rowCount, 74605);
    assert.equal(result.sliceCount, 210);
    assert.equal(result.events.length, summary.events);
    assert.equal(result.events.filter(event => event.rows === 1).length, summary.singletons);
    assert.equal(result.largestEvent.rows, summary.largestRows);
    assert.equal(result.events.reduce((sum, event) => sum + event.witnessEdges.length, 0), summary.witnessEdges);
    assertWitnessTrees(result, rows);
  }
});
