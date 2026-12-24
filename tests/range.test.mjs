import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import snapshot from '../public/range/data.json' with { type: 'json' };
import records from '../public/range/records.json' with { type: 'json' };
import stratigraphicResponse from '../public/range/pbdb-strat-response.json' with { type: 'json' };
import stratigraphy from '../public/range/stratigraphy.json' with { type: 'json' };
import { analyzeRange, compareRanges, validateRecords, validateSnapshot } from '../public/range/engine.mjs';

const WIDTHS = [0.5, 1, 2, 5];
const sum = values => values.reduce((total, value) => total + value, 0);
const sorted = values => [...values].sort();

function syntheticSnapshot(specifications) {
  const groups = specifications.map(([olderMa, youngerMa, collections]) => ({
    olderMa, youngerMa, collections, occurrences: collections, referenceCount: 1,
    contributors: ['Synthetic contributor'], intervalLabels: ['Synthetic interval']
  }));
  return {
    snapshotVersion: 1, taxon: 'Synthetic ranges', accessedAt: '2026-12-24T00:00:00Z',
    totalOccurrences: sum(groups.map(group => group.occurrences)),
    uniqueCollections: sum(groups.map(group => group.collections)),
    source: {
      url: 'https://example.invalid/synthetic.json', responseSha256: 'a'.repeat(64),
      responseBytesUtf8: 1, dataLicense: 'Synthetic fixture',
      licenseUrl: 'https://example.invalid/license', apiDocumentationUrl: 'https://example.invalid/docs'
    },
    groups
  };
}

function independentGrid(model, width) {
  const bins = Array.from({ length: Math.ceil(18 / width) }, (_unused, index) => ({
    start: 66 + index * width, end: Math.min(84, 66 + (index + 1) * width)
  }));
  const allowed = model.groups.map(group => bins.flatMap((bin, index) =>
    Math.min(group.olderMa, bin.end) > Math.max(group.youngerMa, bin.start) ? [index] : []));
  const midpointCount = bins.map(() => 0);
  for (const group of model.groups) {
    const midpoint = (group.olderMa + group.youngerMa) / 2;
    const index = Math.min(bins.length - 1, Math.floor((midpoint - 66) / width));
    midpointCount[index] += group.collections;
  }
  const possibleMaximum = bins.map((_bin, index) => sum(model.groups.map((group, groupIndex) =>
    allowed[groupIndex].includes(index) ? group.collections : 0)));
  const soleBinCount = bins.map((_bin, index) => sum(model.groups.map((group, groupIndex) =>
    allowed[groupIndex].length === 1 && allowed[groupIndex][0] === index ? group.collections : 0)));
  return { model, width, bins, allowed, midpointCount, possibleMaximum, soleBinCount };
}

function enumerateAssignments(reference) {
  const units = reference.model.groups.flatMap((group, groupIndex) => Array(group.collections).fill(groupIndex));
  const counts = reference.bins.map(() => 0);
  let minimumPeak = Infinity;
  let visited = 0;
  const optimalCounts = new Set();
  function visit(unitIndex) {
    if (unitIndex === units.length) {
      visited += 1;
      const peak = Math.max(...counts);
      if (peak < minimumPeak) { minimumPeak = peak; optimalCounts.clear(); }
      if (peak === minimumPeak) optimalCounts.add(counts.join(','));
      return;
    }
    for (const binIndex of reference.allowed[units[unitIndex]]) {
      counts[binIndex] += 1;
      visit(unitIndex + 1);
      counts[binIndex] -= 1;
    }
  }
  visit(0);
  assert.ok(visited > 0 && visited <= 50000, 'small fixtures must stay independently exhaustive and inexpensive');
  return { minimumPeak, optimalCounts };
}

function independentCollections(bundle, model) {
  const byId = new Map();
  const occurrenceIds = new Set();
  for (const record of bundle.records) {
    assert.equal(occurrenceIds.has(record.occurrenceId), false);
    occurrenceIds.add(record.occurrenceId);
    const groupIndex = model.groups.findIndex(group => group.olderMa === record.olderMa && group.youngerMa === record.youngerMa);
    assert.ok(groupIndex >= 0);
    const collection = { id: record.collectionId, groupIndex, olderMa: record.olderMa, youngerMa: record.youngerMa };
    if (byId.has(collection.id)) assert.deepEqual(byId.get(collection.id), collection);
    byId.set(collection.id, collection);
  }
  return [...byId.values()];
}

function assertObstruction(result, reference) {
  const obstruction = result.minimumPeakObstruction;
  assert.equal(obstruction.capacity, result.minimumPeak - 1);
  assert.ok(Number.isSafeInteger(obstruction.capacity) && obstruction.capacity >= 0);
  assert.ok(obstruction.binIndices.length > 0);
  assert.equal(new Set(obstruction.binIndices).size, obstruction.binIndices.length);
  assert.ok(obstruction.binIndices.every(index => Number.isSafeInteger(index) && index >= 0 && index < reference.bins.length));
  assert.ok(obstruction.groupIndices.length > 0);
  assert.equal(new Set(obstruction.groupIndices).size, obstruction.groupIndices.length);
  assert.ok(obstruction.groupIndices.every(index => Number.isSafeInteger(index) && index >= 0 && index < reference.model.groups.length));
  for (const groupIndex of obstruction.groupIndices) {
    assert.ok(reference.allowed[groupIndex].every(index => obstruction.binIndices.includes(index)), 'a blocking group must have every allowed bin inside the certificate');
  }
  const required = sum(obstruction.groupIndices.map(index => reference.model.groups[index].collections));
  assert.equal(obstruction.requiredCollections, required);
  assert.equal(obstruction.availableSlots, obstruction.capacity * obstruction.binIndices.length);
  assert.equal(obstruction.excess, required - obstruction.availableSlots);
  assert.ok(obstruction.excess > 0, 'the certificate must actually rule out one less than the reported minimum');
}

function assertAssignment(result, reference, collections = null) {
  const { byGroup, collections: assignments } = result.assignment;
  const groupCount = reference.model.groups.length;
  const binCount = reference.bins.length;
  assert.equal(byGroup.length, groupCount);
  assert.deepEqual(byGroup.map(group => group.groupIndex).sort((first, second) => first - second),
    Array.from({ length: groupCount }, (_unused, index) => index));
  const reported = new Map();
  for (const group of byGroup) {
    assert.deepEqual(group.allowedBins, reference.allowed[group.groupIndex]);
    assert.equal(group.counts.length, binCount);
    assert.ok(group.counts.every(count => Number.isSafeInteger(count) && count >= 0));
    assert.equal(sum(group.counts), reference.model.groups[group.groupIndex].collections);
    group.counts.forEach((count, index) => { if (!reference.allowed[group.groupIndex].includes(index)) assert.equal(count, 0); });
    reported.set(group.groupIndex, group.counts);
  }
  assert.equal(assignments.length, reference.model.uniqueCollections);
  assert.equal(new Set(assignments.map(assignment => assignment.collectionId)).size, assignments.length);
  const observed = Array.from({ length: groupCount }, () => Array(binCount).fill(0));
  const expectedById = collections && new Map(collections.map(collection => [collection.id, collection]));
  for (const assignment of assignments) {
    assert.ok(typeof assignment.collectionId === 'string' && assignment.collectionId.length > 0);
    assert.ok(Number.isSafeInteger(assignment.groupIndex) && assignment.groupIndex >= 0 && assignment.groupIndex < groupCount);
    assert.ok(Number.isSafeInteger(assignment.binIndex) && reference.allowed[assignment.groupIndex].includes(assignment.binIndex));
    if (expectedById) {
      assert.ok(expectedById.has(assignment.collectionId));
      assert.equal(assignment.groupIndex, expectedById.get(assignment.collectionId).groupIndex);
    }
    observed[assignment.groupIndex][assignment.binIndex] += 1;
  }
  if (expectedById) assert.deepEqual(sorted(assignments.map(assignment => assignment.collectionId)), sorted(expectedById.keys()));
  observed.forEach((counts, groupIndex) => assert.deepEqual(counts, reported.get(groupIndex)));
  const aggregate = reference.bins.map((_bin, index) => sum(observed.map(counts => counts[index])));
  assert.deepEqual(result.bins.map(bin => bin.minimumPeakAssignment), aggregate);
  assert.equal(sum(aggregate), reference.model.uniqueCollections);
  assert.equal(Math.max(...aggregate), result.minimumPeak);
}

function assertResult(result, reference, minimumPeak, collections = null) {
  assert.equal(result.widthMa, reference.width);
  assert.equal(result.totalCollections, reference.model.uniqueCollections);
  assert.equal(result.minimumPeak, minimumPeak);
  assert.equal(result.midpointPeak, Math.max(...reference.midpointCount));
  assert.equal(result.possiblePeak, Math.max(...reference.possibleMaximum));
  assert.equal(result.bins.length, reference.bins.length);
  result.bins.forEach((bin, index) => {
    assert.equal(bin.start, reference.bins[index].start);
    assert.equal(bin.end, reference.bins[index].end);
    assert.equal(bin.midpointCount, reference.midpointCount[index]);
    assert.equal(bin.possibleMaximum, reference.possibleMaximum[index]);
    assert.equal(bin.soleBinCount, reference.soleBinCount[index]);
    assert.equal(Object.hasOwn(bin, 'mandatoryMinimum'), false);
  });
  assert.equal(sum(result.bins.map(bin => bin.midpointCount)), result.totalCollections);
  assert.equal(Object.hasOwn(result.methodology, 'mandatoryMinimum'), false);
  for (const key of ['midpoint', 'possibleMaximum', 'soleBinCount', 'minimumPeak']) assert.equal(typeof result.methodology[key], 'string');
  assertAssignment(result, reference, collections);
  assertObstruction(result, reference);
}

function assertExhaustive(model, width) {
  const reference = independentGrid(model, width);
  const expected = enumerateAssignments(reference);
  const result = analyzeRange(model, width);
  assertResult(result, reference, expected.minimumPeak);
  assert.ok(expected.optimalCounts.has(result.bins.map(bin => bin.minimumPeakAssignment).join(',')));
  return result;
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test('archived response bytes independently bind the SHA, length, request metadata and all 85 raw-to-record mappings', async () => {
  const bytes = await readFile(new URL('../public/range/pbdb-response.json', import.meta.url));
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(snapshot.source.responseSha256, digest);
  assert.equal(records.responseSha256, digest);
  assert.equal(snapshot.source.responseBytesUtf8, bytes.length);
  assert.equal(records.responseBytesUtf8, bytes.length);
  const raw = JSON.parse(bytes.toString('utf8'));
  assert.equal(raw.records.length, 85);
  assert.equal(raw.records_found, 85);
  assert.equal(raw.records_returned, 85);
  assert.equal(snapshot.totalOccurrences, raw.records.length);
  assert.equal(raw.data_license, snapshot.source.dataLicense);
  assert.equal(raw.data_license, records.dataLicense);
  assert.equal(raw.license_url, snapshot.source.licenseUrl);
  assert.equal(raw.access_time, records.accessTime);
  assert.equal(Date.parse(raw.access_time), Date.parse(snapshot.accessedAt));
  const request = new URL(raw.data_url);
  request.protocol = 'https:';
  assert.equal(request.href, snapshot.source.url);
  assert.equal(request.searchParams.get('show'), 'entname,ident');
  assert.equal(raw.parameters.show, request.searchParams.get('show'));
  assert.deepEqual(records.records, raw.records.map(record => ({
    occurrenceId: record.oid, collectionId: record.cid, taxon: record.tna, identification: record.idn ?? null,
    olderMa: record.eag, youngerMa: record.lag, intervalLabel: record.oei, referenceId: record.rid, enteredBy: record.ent
  })));
});

test('archived stratigraphy maps the same 85 occurrences to 82 collections without claiming within-formation ages', async () => {
  const bytes = await readFile(new URL('../public/range/pbdb-strat-response.json', import.meta.url));
  assert.equal(bytes.byteLength, stratigraphy.source.responseBytesUtf8);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), stratigraphy.source.responseSha256);
  assert.equal(stratigraphicResponse.access_time, stratigraphy.source.accessTime);
  assert.equal(stratigraphicResponse.data_license, records.dataLicense);
  assert.equal(stratigraphicResponse.parameters.show, 'entname,ident,strat');
  assert.equal(stratigraphicResponse.records_returned, records.records.length);
  const occurrenceMap = new Map(records.records.map(record => [record.occurrenceId, record]));
  assert.deepEqual(stratigraphicResponse.records.map(record => ({
    occurrenceId: record.oid, collectionId: record.cid, taxon: record.tna,
    identification: record.idn ?? null, olderMa: record.eag, youngerMa: record.lag,
    intervalLabel: record.oei, referenceId: record.rid, enteredBy: record.ent
  })), records.records);
  const byCollection = new Map();
  for (const record of stratigraphicResponse.records) {
    const primary = occurrenceMap.get(record.oid);
    assert.equal(primary.collectionId, record.cid);
    assert.equal(primary.olderMa, record.eag);
    assert.equal(primary.youngerMa, record.lag);
    assert.equal(typeof record.sfm, 'string');
    const collection = byCollection.get(record.cid);
    if (collection) {
      assert.equal(collection.formationName, record.sfm, 'one collection does not map to conflicting formation labels');
      collection.occurrenceIds.push(record.oid);
    } else byCollection.set(record.cid, { collectionId: record.cid, formationName: record.sfm, occurrenceIds: [record.oid] });
  }
  assert.deepEqual([...byCollection.values()], stratigraphy.records);
  assert.equal(byCollection.size, 82);
  const repeated = new Map();
  for (const collection of stratigraphy.records) {
    const ageIntervals = [...new Set(collection.occurrenceIds.map(id => { const record = occurrenceMap.get(id); return record.olderMa + '/' + record.youngerMa; }))];
    assert.equal(ageIntervals.length, 1);
    const entry = repeated.get(collection.formationName) ?? { collectionIds: [], ageIntervals: new Set() };
    entry.collectionIds.push(collection.collectionId);
    ageIntervals.forEach(interval => entry.ageIntervals.add(interval));
    repeated.set(collection.formationName, entry);
  }
  assert.equal(repeated.size, 16);
  assert.deepEqual([...repeated.entries()].filter(([, group]) => group.collectionIds.length > 1).map(([formationName, group]) => [formationName, group.collectionIds.length, [...group.ageIntervals]]).sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0])), [
    ['Hell Creek', 47, ['72.2/66']], ['Lance', 12, ['72.2/66']], ['Denver', 5, ['72.2/66']],
    ['Ferris', 4, ['72.2/66']], ['Frenchman', 2, ['72.2/66']], ['Scollard', 2, ['72.2/66']]
  ]);
});

test('raw occurrence records independently reconcile all group summaries and deduplicate to 82 collection units', () => {
  assert.equal(records.records.length, 85);
  const expected = independentCollections(records, snapshot);
  assert.equal(expected.length, 82);
  assert.deepEqual(snapshot.groups.map(group => [group.olderMa, group.youngerMa, group.occurrences, group.collections]),
    [[72.2, 66, 80, 77], [83.6, 72.2, 4, 4], [83.6, 66, 1, 1]]);
  snapshot.groups.forEach((group, groupIndex) => {
    const rows = records.records.filter(record => record.olderMa === group.olderMa && record.youngerMa === group.youngerMa);
    assert.equal(rows.length, group.occurrences);
    assert.equal(expected.filter(collection => collection.groupIndex === groupIndex).length, group.collections);
    assert.equal(new Set(rows.map(row => row.referenceId)).size, group.referenceCount);
    assert.deepEqual(sorted(new Set(rows.map(row => row.enteredBy))), sorted(group.contributors));
    assert.deepEqual(sorted(new Set(rows.map(row => row.intervalLabel))), sorted(group.intervalLabels));
  });
  const actual = validateRecords(records, snapshot);
  const byId = (first, second) => first.id.localeCompare(second.id);
  assert.deepEqual([...actual].sort(byId), [...expected].sort(byId));
  assert.deepEqual(validateSnapshot(snapshot), snapshot);
});

test('all four default widths preserve legacy summaries and supply feasible assignments plus a strict lower-bound certificate', () => {
  const expectedCollections = independentCollections(records, snapshot);
  const comparison = compareRanges(snapshot, records);
  assert.deepEqual(comparison.snapshot, snapshot);
  assert.deepEqual(comparison.results.map(result => result.widthMa), WIDTHS);
  const minimumPeaks = [6, 11, 20, 39];
  for (const [index, width] of WIDTHS.entries()) {
    const reference = independentGrid(snapshot, width);
    const result = comparison.results[index];
    assertResult(result, reference, minimumPeaks[index], expectedCollections);
    assert.equal(result.midpointPeak, 77);
    assert.equal(result.possiblePeak, 82);
    assert.deepEqual(analyzeRange(snapshot, width, records), result);
    assertResult(analyzeRange(snapshot, width), reference, minimumPeaks[index]);
  }
  assert.deepEqual(analyzeRange(snapshot), analyzeRange(snapshot, 1, null));
  assert.deepEqual(compareRanges(snapshot), compareRanges(snapshot, null));
});

test('small synthetic legacy-schema snapshots match exhaustive assignments without using the engine optimizer as an oracle', () => {
  const cases = [
    [[68, 66, 1], [67, 66, 1], [69, 67, 1]],
    [[67, 66, 3], [68, 67, 1], [69, 68, 1]],
    [[68, 66, 4], [69, 67, 2]],
    [[67, 66, 2], [68, 67, 1], [68, 66, 2]],
    [[66.5, 66, 1], [67, 66.5, 1], [68, 67, 1], [84, 83, 1]]
  ];
  for (const specifications of cases) {
    const model = syntheticSnapshot(specifications);
    for (const width of WIDTHS) assertExhaustive(model, width);
  }
});

test('seeded small interval families independently verify exact peaks, per-group witnesses and obstruction arithmetic', () => {
  let state = 0x4a61e259;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  for (let sample = 0; sample < 12; sample += 1) {
    const ranges = new Map();
    for (let groupIndex = 0; groupIndex < 3; groupIndex += 1) {
      const youngerMa = 66 + Math.floor(random() * 5) * 0.5;
      const olderMa = youngerMa + (1 + Math.floor(random() * 3)) * 0.5;
      const count = 1 + Math.floor(random() * 2);
      const key = `${olderMa}:${youngerMa}`;
      const existing = ranges.get(key);
      ranges.set(key, [olderMa, youngerMa, count + (existing ? existing[2] : 0)]);
    }
    const model = syntheticSnapshot([...ranges.values()]);
    for (const width of WIDTHS) assertExhaustive(model, width);
  }
});

test('endpoint-only contact is excluded, exact midpoint ties enter the older bin and the last bin ends at 84 Ma', () => {
  const model = syntheticSnapshot([[67, 66, 1], [68, 67, 1], [68, 66, 1], [84, 83, 1]]);
  const reference = independentGrid(model, 1);
  assert.deepEqual(reference.allowed, [[0], [1], [0, 1], [17]]);
  assert.equal(reference.midpointCount[0], 1);
  assert.equal(reference.midpointCount[1], 2);
  assert.equal(reference.soleBinCount[0], 1);
  assert.equal(reference.soleBinCount[1], 1);
  assert.equal(reference.soleBinCount[17], 1);
  const result = assertExhaustive(model, 1);
  assert.deepEqual(result.bins.at(-1), { start: 83, end: 84, midpointCount: 1, soleBinCount: 1, possibleMaximum: 1, minimumPeakAssignment: 1 });
  assert.equal(assertExhaustive(model, 5).bins.at(-1).end, 84);
});

test('a crowded local interval gives a real obstruction even when the whole-grid average would allow capacity one', () => {
  const model = syntheticSnapshot([[67, 66, 3], [68, 67, 1], [69, 68, 1]]);
  const reference = independentGrid(model, 1);
  const expected = enumerateAssignments(reference);
  assert.equal(expected.minimumPeak, 3);
  assert.equal(Math.ceil(model.uniqueCollections / reference.bins.length), 1);
  const result = analyzeRange(model, 1);
  assertResult(result, reference, expected.minimumPeak);
  assert.equal(result.minimumPeakObstruction.capacity, 2);
  assert.equal(result.minimumPeakObstruction.requiredCollections, 3);
  assert.deepEqual(result.minimumPeakObstruction.binIndices, [0]);
});

test('record and group ordering preserve the mathematical result and collection IDs track the reordered group indices', () => {
  const model = structuredClone(snapshot);
  model.groups.reverse();
  const shuffled = structuredClone(records);
  shuffled.records.reverse();
  const expected = independentCollections(shuffled, model);
  const actual = validateRecords(shuffled, model);
  assert.deepEqual(new Map(actual.map(collection => [collection.id, collection])), new Map(expected.map(collection => [collection.id, collection])));
  for (const [index, width] of WIDTHS.entries()) {
    assertResult(analyzeRange(model, width, shuffled), independentGrid(model, width), [6, 11, 20, 39][index], expected);
  }
});

test('duplicate occurrence IDs and conflicting ages for a shared collection are rejected at every records-aware entry point', () => {
  const edits = [
    bundle => { bundle.records[1].occurrenceId = bundle.records[0].occurrenceId; },
    bundle => { bundle.records[2].collectionId = bundle.records[0].collectionId; },
    bundle => { bundle.records[0].olderMa = 70; bundle.records[0].youngerMa = 69; },
    bundle => { bundle.records[0].occurrenceId = 'occ:invalid'; },
    bundle => { bundle.records[0].collectionId = ''; },
    bundle => { bundle.records[0].referenceId = 'ref:invalid'; },
    bundle => { bundle.records[0].identification = 12; },
    bundle => { bundle.records[0].enteredBy = ''; },
    bundle => { bundle.records.pop(); },
    bundle => { delete bundle.records[0]; }
  ];
  for (const edit of edits) {
    const bundle = structuredClone(records);
    edit(bundle);
    const before = structuredClone(bundle);
    assert.throws(() => validateRecords(bundle, snapshot));
    assert.throws(() => analyzeRange(snapshot, 1, bundle));
    assert.throws(() => compareRanges(snapshot, bundle));
    assert.deepEqual(bundle, before);
  }
});

test('record metadata and each summarized group field must reconcile rather than trusting matching grand totals', () => {
  const metadataEdits = [
    bundle => { bundle.responseSha256 = (bundle.responseSha256[0] === '0' ? '1' : '0') + bundle.responseSha256.slice(1); },
    bundle => { bundle.responseBytesUtf8 += 1; },
    bundle => { bundle.dataLicense = 'Different license'; },
    bundle => { bundle.accessTime = '2026-12-24T00:00:00Z'; }
  ];
  for (const edit of metadataEdits) {
    const bundle = structuredClone(records);
    edit(bundle);
    assert.throws(() => validateRecords(bundle, snapshot));
    assert.throws(() => analyzeRange(snapshot, 1, bundle));
    assert.throws(() => compareRanges(snapshot, bundle));
  }
  const groupEdits = [
    model => { model.groups[0].occurrences -= 1; model.groups[1].occurrences += 1; },
    model => { model.groups[0].collections += 1; model.uniqueCollections += 1; },
    model => { model.groups[0].referenceCount += 1; },
    model => { model.groups[0].contributors[0] = 'Unrecorded contributor'; },
    model => { model.groups[0].intervalLabels[0] = 'Unrecorded interval'; }
  ];
  for (const edit of groupEdits) {
    const model = structuredClone(snapshot);
    edit(model);
    assert.doesNotThrow(() => validateSnapshot(model));
    assert.throws(() => validateRecords(records, model));
    assert.throws(() => analyzeRange(model, 1, records));
    assert.throws(() => compareRanges(model, records));
  }
});

test('legacy validation rejects point ages, out-of-grid intervals, inconsistent totals and collections above the finite cap', () => {
  const valid = syntheticSnapshot([[67, 66, 2], [84, 83, 1]]);
  assert.deepEqual(validateSnapshot(valid), valid);
  assert.equal(validateSnapshot(syntheticSnapshot([[67, 66, 1000]])).uniqueCollections, 1000);
  const edits = [
    model => { model.groups[0].olderMa = 66; },
    model => { model.groups[0].olderMa = 65; },
    model => { model.groups[0].youngerMa = 65.9; },
    model => { model.groups[1].olderMa = 84.1; },
    model => { model.groups[0].olderMa = NaN; },
    model => { model.groups[0].youngerMa = Infinity; },
    model => { model.groups[0].collections = 1.5; },
    model => { model.totalOccurrences += 1; },
    model => { model.uniqueCollections += 1; },
    model => { model.accessedAt = 'not a date'; },
    model => { model.source.responseSha256 = 'bad'; },
    model => { model.source.responseBytesUtf8 = 0; },
    model => { model.groups[0].contributors = [42]; },
    model => { model.extra = true; }
  ];
  const invalid = [null, {}, syntheticSnapshot([[67, 66, 1001]]), syntheticSnapshot([[67, 66, 1], [67, 66, 1]])];
  for (const edit of edits) { const model = structuredClone(valid); edit(model); invalid.push(model); }
  for (const model of invalid) {
    assert.throws(() => validateSnapshot(model));
    assert.throws(() => analyzeRange(model));
    assert.throws(() => compareRanges(model));
  }
  for (const width of [0, -1, 3, NaN, Infinity, '1', null]) assert.throws(() => analyzeRange(valid, width), RangeError);
});

test('deep-frozen inputs work and mutations cannot leak between inputs, assignment rows, certificates or comparison widths', () => {
  const model = deepFreeze(structuredClone(snapshot));
  const bundle = deepFreeze(structuredClone(records));
  const expected = independentCollections(bundle, model);
  assert.deepEqual(validateSnapshot(model), model);
  assert.equal(validateRecords(bundle, model).length, 82);
  const result = analyzeRange(model, 1, bundle);
  assertResult(result, independentGrid(model, 1), 11, expected);
  const baseline = structuredClone(result);
  result.assignment.byGroup[0].counts[0] += 10;
  result.assignment.byGroup[0].allowedBins.push(999);
  assert.deepEqual(result.bins, baseline.bins);
  assert.deepEqual(result.assignment.collections, baseline.assignment.collections);
  assert.deepEqual(result.assignment.byGroup[1], baseline.assignment.byGroup[1]);
  assert.deepEqual(result.minimumPeakObstruction, baseline.minimumPeakObstruction);
  assert.deepEqual(analyzeRange(model, 1, bundle), baseline);
  const comparison = compareRanges(model, bundle);
  const siblings = structuredClone(comparison.results.slice(1));
  comparison.snapshot.groups[0].contributors.push('changed');
  comparison.results[0].assignment.collections[0].binIndex = 999;
  comparison.results[0].assignment.byGroup[0].counts[0] = 999;
  comparison.results[0].minimumPeakObstruction.binIndices.push(999);
  assert.deepEqual(comparison.results.slice(1), siblings);
  assert.deepEqual(model, snapshot);
  assert.deepEqual(bundle, records);
  const input = structuredClone(snapshot);
  const inputRecords = structuredClone(records);
  const detached = analyzeRange(input, 1, inputRecords);
  const saved = structuredClone(detached);
  input.groups[0].collections = 1;
  inputRecords.records[0].collectionId = 'col:99999999';
  assert.deepEqual(detached, saved);
});
