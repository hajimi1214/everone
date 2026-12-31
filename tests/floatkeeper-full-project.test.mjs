import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {createFullProject, MAX_PROJECT_BYTES, readFullProject} from '../public/floatkeeper/full-project.mjs';
import {MAX_WIF_BYTES} from '../public/floatkeeper/whole-wif.mjs';
import {parseWholeWif, replaceLiftplan, replacePickSequence, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const encoder = new TextEncoder();
const MAX_SOURCE_BYTES = MAX_WIF_BYTES;

function makeWif({columns = 4, rows = 5, shafts = 2, treadles = 2, risingShed = true, mode = 'tieup',
  threadingEntries = Array.from({length: columns}, (_unused, index) => String(index % 2 + 1)),
  tieupRows = ['1=1', '2=2'], pickRows = ['1', '2', '1,2', '0', '1']} = {}) {
  const enabled = ['WEAVING', 'WARP', 'WEFT', 'THREADING', 'TEXT'];
  if (mode !== 'liftplan') enabled.push('TIEUP', 'TREADLING');
  if (mode !== 'tieup') enabled.push('LIFTPLAN');
  const picks = ['1', '2', '1,2', '0', '1'];
  const sections = [
    ['WIF', 'Version=1.1\nSource Program=Full Project Fixture\nVendor Note=原样保留 \"quoted\" C:\\draft'],
    ['CONTENTS', enabled.map(name => name + '=yes').join('\n')],
    ['WEAVING', 'Shafts=' + shafts + '\nTreadles=' + treadles + '\nRising Shed=' + (risingShed ? 'yes' : 'no')],
    ['WARP', 'Threads=' + columns + '\nUnits=Centimeters\nVendor Density=未解析'],
    ['WEFT', 'Threads=' + rows],
    ['THREADING', Array.from({length: columns}, (_unused, index) => (index + 1) + '=' + threadingEntries[index % threadingEntries.length]).join('\n')],
    ['TIEUP', tieupRows.join('\n')],
    ['TREADLING', Array.from({length: rows}, (_unused, index) => (index + 1) + '=' + pickRows[index % pickRows.length]).join('\n')],
    ['LIFTPLAN', Array.from({length: rows}, (_unused, index) => (index + 1) + '=' + pickRows[index % pickRows.length]).join('\n')],
    ['TEXT', 'Title=保留 BOM、换行与注释\nUnknown Metadata=opaque ; 原始注释']
  ].filter(([name]) => name === 'WIF' || name === 'CONTENTS' || enabled.includes(name));
  return '\uFEFF; 不重新生成 WIF\r\n' + sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n').replaceAll('\n', '\r\n') + '\r\n';
}

function makeState(source = makeWif()) {
  return {source, originalSource: source, limit: 3, startPick: 0, endPick: parseWholeWif(source).rows - 1,
    maxChanges: 8, lockedPicks: []};
}

function changedWif(source) {
  const parsed = parseWholeWif(source);
  if (parsed.mode === 'liftplan') {
    const actions = parsed.liftplan.map(action => [...action]);
    actions[1] = actions[1].includes(1) ? actions[1].filter(shaft => shaft !== 1) : [...actions[1], 1];
    return replaceLiftplan(source, actions);
  }
  const picks = parsed.treadling.map(pick => [...pick]);
  picks[1] = [picks[1][0] === 1 ? 2 : 1];
  return replaceTreadling(source, picks);
}

function makeTreadlePlan() {
  return {kind: 'fixed-threading-treadle-plan', version: 1, sourceWifSha256: 'a'.repeat(64),
    generatedWifSha256: 'b'.repeat(64), maxTreadles: 4, maxPressed: 2, actualTreadles: 3};
}

test('v1 migrates to v2 and repeated save/reopen preserves the untouched original WIF bytes', () => {
  const original = makeWif();
  const legacy = {format: 'everday-full-weave', version: 1, source: original, limit: 3, startPick: 1, endPick: 4, maxChanges: 2};
  const migrated = readFullProject(JSON.stringify(legacy));
  assert.deepEqual(migrated, {...legacy, version: 2, originalSource: original, lockedPicks: []});
  assert.deepEqual(legacy, {format: 'everday-full-weave', version: 1, source: original, limit: 3, startPick: 1, endPick: 4, maxChanges: 2});
  const settings = {limit: migrated.limit, startPick: migrated.startPick, endPick: migrated.endPick, maxChanges: migrated.maxChanges, lockedPicks: [4]};
  const picks = parseWholeWif(migrated.source).treadling;
  picks[1] = [1];
  const firstSource = replaceTreadling(migrated.source, picks);
  const first = readFullProject(JSON.stringify(createFullProject({source: firstSource, originalSource: migrated.originalSource, ...settings})));
  picks[2] = [2];
  const secondSource = replaceTreadling(first.source, picks);
  const reopened = readFullProject(createFullProject({source: secondSource, originalSource: first.originalSource, ...settings}));
  assert.equal(first.originalSource, original);
  assert.equal(reopened.originalSource, original);
  assert.equal(reopened.source, secondSource);
  assert.notEqual(reopened.source, reopened.originalSource);
  assert.match(reopened.source, /Vendor Density=未解析\r\n/u);
  assert.match(reopened.source, /Unknown Metadata=opaque ; 原始注释\r\n/u);
  assert.equal(reopened.source.charCodeAt(0), 0xfeff);
  assert.deepEqual(reopened.lockedPicks, [4]);
});

test('v10 preserves a structural adoption undo source with a different pick count', () => {
  const previousSource = makeWif({rows: 5});
  const picks = parseWholeWif(previousSource).treadling.map(pick => [...pick]);
  picks.splice(2, 0, [2]);
  const currentSource = replacePickSequence(previousSource, picks);
  const state = {...makeState(currentSource), originalSource: currentSource,
    structuralPreviousSource: previousSource, structuralPreviousPickChange: {kind: 'insertion', pick: 2}};
  const record = createFullProject(state);
  assert.equal(record.version, 10);
  assert.equal(record.structuralPreviousSource, previousSource);
  assert.deepEqual(readFullProject(record), record);
  assert.deepEqual(readFullProject(JSON.stringify(record)), record);
  assert.throws(() => createFullProject({...state, previousSource: previousSource}), /结构变更撤销/u);
  assert.throws(() => createFullProject({...state, structuralPreviousSource: currentSource}), /梭数不一致/u);
  assert.throws(() => createFullProject({...state, structuralPreviousSource: makeWif({rows: 6})}), /梭数不一致/u);
  assert.throws(() => createFullProject({...state, structuralPreviousPickChange: {kind: 'insertion', pick: 99}}), /梭数不一致/u);
  const deletionSource = replacePickSequence(previousSource,
    parseWholeWif(previousSource).treadling.filter((_pick, row) => row !== 3));
  assert.equal(createFullProject({...makeState(deletionSource), originalSource: deletionSource,
    structuralPreviousSource: previousSource, structuralPreviousPickChange: {kind: 'deletion', pick: 3}}).version, 10);
});

test('v11 saves and restores the exact LIFTPLAN sequence action domain', () => {
  const source = makeWif({mode: 'liftplan'});
  const base = createFullProject(makeState(source));
  assert.equal(base.version, 2);
  assert.equal(Object.hasOwn(readFullProject(base), 'sequenceActionDomain'), false);

  for (const sequenceActionDomain of ['per-pick-single-shaft-toggle', 'per-pick-original-shaft-subsets']) {
    const saved = createFullProject({...makeState(source), sequenceActionDomain});
    assert.equal(saved.version, 11);
    assert.equal(saved.sequenceActionDomain, sequenceActionDomain);
    assert.deepEqual(readFullProject(saved), saved);
    assert.deepEqual(readFullProject(JSON.stringify(saved)), saved);
  }

  const previousSource = makeWif({mode: 'liftplan', rows: 5});
  const picks = parseWholeWif(previousSource).liftplan.map(pick => [...pick]);
  picks.splice(2, 0, [2]);
  const currentSource = replacePickSequence(previousSource, picks);
  const structural = createFullProject({...makeState(currentSource), sequenceActionDomain: 'per-pick-original-shaft-subsets',
    structuralPreviousSource: previousSource, structuralPreviousPickChange: {kind: 'insertion', pick: 2}});
  assert.deepEqual(readFullProject(JSON.stringify(structural)), structural);
});

test('v11 rejects unknown sequence domains and subset solving beyond twelve shafts', () => {
  const source = makeWif({mode: 'liftplan'});
  for (const invalid of [undefined, null, '', 'approximate', 1]) {
    assert.throws(() => createFullProject({...makeState(source), sequenceActionDomain: invalid}));
    const valid = createFullProject({...makeState(source), sequenceActionDomain: 'per-pick-single-shaft-toggle'});
    assert.throws(() => readFullProject({...valid, sequenceActionDomain: invalid}));
  }
  const thirteenShafts = makeWif({mode: 'liftplan', shafts: 13});
  assert.throws(() => createFullProject({...makeState(thirteenShafts),
    sequenceActionDomain: 'per-pick-original-shaft-subsets'}), /最多 12 片综/u);
  const valid = createFullProject({...makeState(source), sequenceActionDomain: 'per-pick-original-shaft-subsets'});
  assert.throws(() => readFullProject({...valid, source: thirteenShafts, originalSource: thirteenShafts}), /最多 12 片综/u);
});

test('pick protection is detached, unique, sorted and valid across the whole inclusive zero-based range', () => {
  const state = {...makeState(), startPick: 2, endPick: 2, lockedPicks: [4, 0, 2]};
  const saved = createFullProject(state);
  assert.deepEqual(saved.lockedPicks, [0, 2, 4]);
  assert.deepEqual(state.lockedPicks, [4, 0, 2]);
  saved.lockedPicks[0] = 1;
  assert.deepEqual(state.lockedPicks, [4, 0, 2]);
  for (const limit of [1, 8, 64]) {
    for (const maxChanges of [0, 8]) {
      const bounded = createFullProject({...makeState(), limit, maxChanges, lockedPicks: [4, 3, 2, 1, 0]});
      assert.deepEqual(bounded.lockedPicks, [0, 1, 2, 3, 4]);
      assert.equal(bounded.limit, limit);
      assert.equal(readFullProject(JSON.stringify(bounded)).limit, limit);
      assert.equal(bounded.maxChanges, maxChanges);
    }
  }
  for (const change of [{limit: 0}, {limit: 65}, {limit: '3'}, {startPick: -1}, {startPick: 5},
    {startPick: 3, endPick: 2}, {endPick: 5}, {endPick: 1.5}, {maxChanges: -1}, {maxChanges: 9},
    {lockedPicks: [1, 1]}, {lockedPicks: [-1]}, {lockedPicks: [5]}, {lockedPicks: [1.5]},
    {lockedPicks: ['1']}, {lockedPicks: [true]}, {lockedPicks: new Array(1)}, {lockedPicks: null}]) {
    const invalid = {...makeState(), ...change};
    assert.throws(() => createFullProject(invalid));
    assert.throws(() => readFullProject({format: 'everday-full-weave', version: 2, ...invalid}));
  }
});

test('the 32 MiB JSON budget covers large WIF source copies and stays bounded independently', () => {
  assert.equal(MAX_PROJECT_BYTES, 32 * 1024 * 1024);
  const source = makeWif();
  const base = source + ';';
  const padded = base + '织'.repeat(Math.floor((MAX_SOURCE_BYTES - encoder.encode(base).byteLength) / 3));
  const maximum = padded + ' '.repeat(MAX_SOURCE_BYTES - encoder.encode(padded).byteLength);
  const record = createFullProject(makeState(maximum));
  const json = JSON.stringify(record);
  assert.equal(encoder.encode(record.source).byteLength, MAX_SOURCE_BYTES);
  assert.ok(encoder.encode(json).byteLength > MAX_SOURCE_BYTES);
  assert.deepEqual(readFullProject(json), record);
  const maximumJson = json + ' '.repeat(MAX_PROJECT_BYTES - encoder.encode(json).byteLength);
  assert.deepEqual(readFullProject(maximumJson), record);
  assert.ok(maximumJson.length + 1 < MAX_PROJECT_BYTES);
  assert.throws(() => readFullProject(maximumJson + ' '), /32 MiB/u);
  for (const field of ['source', 'originalSource']) {
    for (const invalid of ['', maximum + ' ', source.replace('5=1\r\n', '5=3\r\n'), source + '[UNKNOWN]\r\n1=1\r\n']) {
      assert.throws(() => createFullProject({...makeState(), [field]: invalid}));
    }
  }
  const mismatches = [makeWif({columns: 3}), makeWif({rows: 4}), makeWif({shafts: 3}), makeWif({treadles: 3}),
    makeWif({risingShed: false}), makeWif({mode: 'liftplan'}), makeWif({mode: 'both'}),
    source.replace('[THREADING]\r\n1=1', '[THREADING]\r\n1=2'),
    source.replace('[TIEUP]\r\n1=1', '[TIEUP]\r\n1=2')];
  for (const originalSource of mismatches) {
    assert.doesNotThrow(() => parseWholeWif(originalSource));
    assert.throws(() => createFullProject({...makeState(), originalSource}), /须一致/u);
  }
  for (const mode of ['tieup', 'liftplan', 'both']) {
    assert.equal(readFullProject(createFullProject(makeState(makeWif({mode, risingShed: false})))).version, 2);
  }
});

test('extra fields, saved candidates and late failures never mutate state or evaluate imported accessors', () => {
  const state = {...makeState(), lockedPicks: [4, 0]};
  const before = structuredClone(state);
  const stable = createFullProject(state);
  for (const change of [{candidate: {}}, {history: []}, {solution: {status: 'optimal'}}, {endPick: 500},
    {originalSource: makeWif({mode: 'liftplan'})}, {lockedPicks: [1, 1]}, {version: 3}]) {
    const invalid = {...stable, ...change};
    const invalidBefore = structuredClone(invalid);
    assert.throws(() => readFullProject(invalid));
    assert.deepEqual(invalid, invalidBefore);
    assert.deepEqual(state, before);
  }
  assert.throws(() => createFullProject(stable));
  const missingOriginal = {...state};
  delete missingOriginal.originalSource;
  assert.throws(() => createFullProject(missingOriginal));
  const legacy = {format: 'everday-full-weave', version: 1, source: state.source, limit: 3, startPick: 0, endPick: 4, maxChanges: 8};
  assert.throws(() => readFullProject({...legacy, candidate: {source: state.source}}));
  assert.throws(() => readFullProject({source: state.source, treadling: []}));
  let invoked = false;
  const accessor = {...stable};
  Object.defineProperty(accessor, 'source', {enumerable: true, get() { invoked = true; return state.source; }});
  assert.throws(() => readFullProject(accessor));
  const lockedAccessor = {...state, lockedPicks: [0]};
  Object.defineProperty(lockedAccessor.lockedPicks, '0', {enumerable: true, get() { invoked = true; return 0; }});
  assert.throws(() => createFullProject(lockedAccessor));
  assert.equal(invoked, false);
  Object.freeze(state.lockedPicks);
  Object.freeze(state);
  assert.deepEqual(createFullProject(state), stable);
  const reopened = readFullProject(stable);
  reopened.lockedPicks.push(2);
  assert.deepEqual(stable.lockedPicks, [0, 4]);
  assert.deepEqual(state, before);
});

test('v3 round-trip preserves overlapping inclusive protected regions and both WIF sources', () => {
  const originalSource = makeWif();
  const picks = parseWholeWif(originalSource).treadling;
  picks[1] = [1];
  const source = replaceTreadling(originalSource, picks);
  const state = {...makeState(source), originalSource, protectedRegions: [
    {startRow: 0, endRow: 2, startColumn: 0, endColumn: 2},
    {startRow: 1, endRow: 4, startColumn: 2, endColumn: 3},
  ]};
  const record = createFullProject(state);
  const expected = {format: 'everday-full-weave', version: 3, ...state};
  assert.deepEqual([record, readFullProject(record), readFullProject(JSON.stringify(record))],
    [expected, expected, expected]);
});

test('v3 save and object restore detach both the region array and each rectangle', () => {
  const region = {startRow: 0, endRow: 4, startColumn: 0, endColumn: 3};
  const extra = {startRow: 2, endRow: 2, startColumn: 1, endColumn: 1};
  const state = {...makeState(), protectedRegions: [{...region}]};
  const record = createFullProject(state);
  const reopened = readFullProject(record);
  state.protectedRegions.push(extra);
  record.protectedRegions[0].startRow = 1;
  reopened.protectedRegions[0].endColumn = 2;
  assert.deepEqual([state.protectedRegions, record.protectedRegions, reopened.protectedRegions],
    [[region, extra], [{...region, startRow: 1}], [{...region, endColumn: 2}]]);
});

test('absent or empty protected regions keep v2 and legacy reads do not add an empty field', () => {
  const state = makeState();
  const expected = {format: 'everday-full-weave', version: 2, ...state};
  const legacy = {format: 'everday-full-weave', version: 1, source: state.source,
    limit: state.limit, startPick: state.startPick, endPick: state.endPick, maxChanges: state.maxChanges};
  assert.deepEqual([createFullProject(state), createFullProject({...state, protectedRegions: []}),
    readFullProject(expected), readFullProject(legacy)], [expected, expected, expected, expected]);
});

test('v3 validates region bounds and strict fields without evaluating protected-region accessors', () => {
  const region = {startRow: 0, endRow: 4, startColumn: 0, endColumn: 3};
  const state = {...makeState(), protectedRegions: [region]};
  const record = createFullProject(state);
  for (const protectedRegions of [undefined, null, [{...region, endRow: 5}],
    [{...region, endColumn: 4}], [{...region, candidate: true}]]) {
    assert.throws(() => createFullProject({...state, protectedRegions}));
    assert.throws(() => readFullProject({...record, protectedRegions}));
  }
  const missingRegions = {...record};
  delete missingRegions.protectedRegions;
  for (const invalid of [missingRegions, {...record, version: 2}, {...record, candidate: {}}]) {
    assert.throws(() => readFullProject(invalid));
  }
  let invoked = false;
  const descriptor = {enumerable: true, get() { invoked = true; return [region]; }};
  const accessorState = Object.defineProperty({...state}, 'protectedRegions', descriptor);
  const accessorRecord = Object.defineProperty({...record}, 'protectedRegions', descriptor);
  assert.throws(() => createFullProject(accessorState), /数据字段/u);
  assert.throws(() => readFullProject(accessorRecord), /数据字段/u);
  assert.equal(invoked, false);
});

test('v4 round-trip saves exact liftplan cell budgets and both untouched/current WIF texts', () => {
  for (const risingShed of [true, false]) {
    const originalSource = makeWif({mode: 'liftplan', risingShed});
    const original = parseWholeWif(originalSource);
    const actions = original.liftplan.map(action => [...action]);
    actions[1] = actions[1].includes(1) ? actions[1].filter(shaft => shaft !== 1) : [...actions[1], 1];
    const source = replaceLiftplan(originalSource, actions);
    assert.notEqual(source, originalSource);
    const maximum = parseWholeWif(source).cells.length;
    for (const maxChangedCells of [0, maximum]) {
      const state = {...makeState(source), originalSource, maxChangedCells};
      const before = structuredClone(state);
      const expected = {format: 'everday-full-weave', version: 4, ...state, protectedRegions: []};
      const saved = createFullProject(state);
      assert.deepEqual(saved, expected);
      assert.deepEqual(state, before);
      assert.equal(saved.maxChangedCells, maxChangedCells);
      assert.deepEqual(readFullProject(saved), expected);
      assert.deepEqual(readFullProject(JSON.stringify(saved)), expected);
      assert.equal(readFullProject(JSON.stringify(saved)).source, source);
      assert.equal(readFullProject(JSON.stringify(saved)).originalSource, originalSource);
      assert.equal(parseWholeWif(readFullProject(saved).source).risingShed, risingShed);
    }
  }
});

test('v4 retains nonempty protected regions and normalizes omitted regions to an empty list', () => {
  const source = makeWif({mode: 'liftplan'});
  const region = {startRow: 1, endRow: 3, startColumn: 0, endColumn: 2};
  const withRegion = createFullProject({...makeState(source), maxChangedCells: 5, protectedRegions: [region]});
  assert.equal(withRegion.version, 4);
  assert.deepEqual(withRegion.protectedRegions, [region]);
  assert.deepEqual(readFullProject(JSON.stringify(withRegion)), withRegion);
  const withoutRegion = createFullProject({...makeState(source), maxChangedCells: 5});
  assert.deepEqual(withoutRegion.protectedRegions, []);
  assert.equal(withoutRegion.version, 4);
});

test('v5 stores one previous WIF for cross-session undo and retains current protection and budgets', () => {
  const originalSource = makeWif({mode: 'liftplan'});
  const parsed = parseWholeWif(originalSource);
  const actions = parsed.liftplan.map(action => [...action]);
  actions[1] = actions[1].includes(1) ? actions[1].filter(shaft => shaft !== 1) : [...actions[1], 1];
  const source = replaceLiftplan(originalSource, actions);
  const state = {...makeState(source), originalSource, previousSource: originalSource, maxChangedCells: 2,
    protectedRegions: [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 1}]};
  const saved = createFullProject(state);
  assert.equal(saved.version, 5);
  assert.equal(saved.previousSource, originalSource);
  assert.deepEqual(readFullProject(JSON.stringify(saved)), saved);
  assert.equal(readFullProject(saved).source, source);
  assert.equal(readFullProject(saved).previousSource, originalSource);
  for (const invalid of [{...saved, previousSource: source},
    {...saved, previousSource: makeWif()}, {...saved, previousSource: ''}]) {
    assert.throws(() => readFullProject(invalid));
  }
  const noPrevious = createFullProject({...state, previousSource: null});
  assert.equal(noPrevious.previousSource, null);
  assert.deepEqual(readFullProject(noPrevious), noPrevious);
});

test('v7 treadle plans follow every existing optional feature shape', () => {
  const cases = [
    {regions: false, budget: false, previous: false, mode: 'tieup'},
    {regions: true, budget: false, previous: false, mode: 'tieup'},
    {regions: false, budget: true, previous: false, mode: 'liftplan'},
    {regions: false, budget: false, previous: true, mode: 'tieup'},
    {regions: true, budget: true, previous: false, mode: 'liftplan'},
    {regions: true, budget: false, previous: true, mode: 'tieup'},
    {regions: false, budget: true, previous: true, mode: 'liftplan'},
    {regions: true, budget: true, previous: true, mode: 'liftplan'}
  ];
  for (const configuration of cases) {
    const originalSource = makeWif({mode: configuration.mode});
    const source = changedWif(originalSource);
    const state = {...makeState(source), originalSource, treadlePlan: makeTreadlePlan()};
    if (configuration.regions) state.protectedRegions = [{startRow: 0, endRow: 1, startColumn: 0, endColumn: 1}];
    if (configuration.budget) state.maxChangedCells = 0;
    if (configuration.previous) state.previousSource = originalSource;
    const saved = createFullProject(state);
    assert.equal(saved.version, 7, JSON.stringify(configuration));
    assert.equal(Object.hasOwn(saved, 'treadlePlan'), true);
    assert.equal(Object.hasOwn(saved, 'protectedRegions'),
      configuration.regions || configuration.budget || configuration.previous);
    assert.equal(Object.hasOwn(saved, 'maxChangedCells'), configuration.budget);
    assert.equal(Object.hasOwn(saved, 'previousSource'), configuration.previous);
    assert.deepEqual(readFullProject(JSON.stringify(saved)), saved);
  }
});

test('v7 treadle plans round trip completely and detach caller, saved, and reopened records', () => {
  const originalSource = makeWif();
  const source = changedWif(originalSource);
  const plan = makeTreadlePlan();
  const state = {...makeState(source), originalSource, previousSource: originalSource,
    protectedRegions: [{startRow: 0, endRow: 2, startColumn: 0, endColumn: 2}], treadlePlan: plan};
  const before = structuredClone(state);
  const saved = createFullProject(state);
  assert.deepEqual(state, before);
  assert.deepEqual(saved.treadlePlan, plan);
  assert.notEqual(saved.treadlePlan, plan);
  plan.actualTreadles = 1;
  assert.equal(saved.treadlePlan.actualTreadles, 3);

  const reopened = readFullProject(saved);
  assert.deepEqual(reopened, saved);
  assert.notEqual(reopened.treadlePlan, saved.treadlePlan);
  reopened.treadlePlan.maxPressed = 1;
  assert.equal(saved.treadlePlan.maxPressed, 2);
  const fromJson = readFullProject(JSON.stringify(saved));
  assert.deepEqual(fromJson.treadlePlan, saved.treadlePlan);
  assert.notEqual(fromJson.treadlePlan, saved.treadlePlan);
});

test('v7 rejects malformed treadle plans, undeclared fields, and generated-hash accessors', () => {
  const valid = createFullProject({...makeState(), treadlePlan: makeTreadlePlan()});
  const version6 = {...valid, version: 6};
  assert.deepEqual(readFullProject(version6), version6);
  assert.throws(() => readFullProject({...version6, treadleSourceWif: makeWif()}));
  const plan = makeTreadlePlan();
  const invalidPlans = [
    {...plan, extra: true}, {...plan, kind: 'other'}, {...plan, version: 2},
    {...plan, sourceWifSha256: 'A'.repeat(64)}, {...plan, generatedWifSha256: 'short'},
    {...plan, maxTreadles: 0}, {...plan, maxTreadles: 65}, {...plan, maxPressed: 0},
    {...plan, actualTreadles: 0}, {...plan, actualTreadles: 5},
    Object.fromEntries(Object.entries(plan).filter(([key]) => key !== 'maxPressed'))
  ];
  for (const invalidPlan of invalidPlans) {
    assert.throws(() => createFullProject({...makeState(), treadlePlan: invalidPlan}));
    assert.throws(() => readFullProject({...valid, treadlePlan: invalidPlan}));
  }
  assert.throws(() => readFullProject({...valid, unexpected: true}));
  assert.throws(() => readFullProject({...valid, version: 5}));
  let invoked = false;
  const accessorPlan = makeTreadlePlan();
  Object.defineProperty(accessorPlan, 'generatedWifSha256', {enumerable: true, get() {
    invoked = true;
    return plan.generatedWifSha256;
  }});
  assert.throws(() => createFullProject({...makeState(), treadlePlan: accessorPlan}), /generatedWifSha256/u);
  assert.equal(invoked, false);
});

test('v7 optionally retains a distinct verified-source WIF against the untouched generated baseline', () => {
  const originalSource = makeWif();
  const source = changedWif(originalSource);
  const treadleSourceWif = originalSource.replace('Title=保留 BOM、换行与注释', 'Title=踏板配置前的来源稿');
  assert.notEqual(treadleSourceWif, originalSource);
  const plan = {...makeTreadlePlan(), generatedWifSha256: 'c'.repeat(64)};
  const state = {...makeState(source), originalSource, treadlePlan: plan, treadleSourceWif};
  const before = structuredClone(state);
  const saved = createFullProject(state);
  assert.equal(saved.version, 7);
  assert.equal(saved.treadleSourceWif, treadleSourceWif);
  assert.deepEqual(state, before);
  assert.deepEqual(readFullProject(saved), saved);
  assert.deepEqual(readFullProject(JSON.stringify(saved)), saved);
  assert.equal(readFullProject(saved).treadleSourceWif, treadleSourceWif);
  saved.treadleSourceWif = 'detached';
  assert.equal(state.treadleSourceWif, treadleSourceWif);

  const withoutSource = createFullProject({...makeState(originalSource), treadlePlan: plan});
  assert.equal(withoutSource.version, 7);
  assert.equal(Object.hasOwn(withoutSource, 'treadleSourceWif'), false);
  assert.deepEqual(readFullProject(withoutSource), withoutSource);
});

test('v7 requires a treadle plan and fully validates an optional source WIF against originalSource', () => {
  const originalSource = makeWif({pickRows: ['1,2', '1,2', '1,2', '0', '1,2']});
  const valid = createFullProject({...makeState(originalSource), treadlePlan: makeTreadlePlan(), treadleSourceWif: originalSource});
  assert.throws(() => readFullProject({...valid, treadlePlan: undefined}));
  assert.throws(() => createFullProject({...makeState(originalSource), treadleSourceWif: originalSource}));
  const sameDrawdownDifferentThreading = makeWif({threadingEntries: ['2', '2', '1', '2'],
    pickRows: ['1,2', '1,2', '1,2', '0', '1,2']});
  assert.notDeepEqual(parseWholeWif(originalSource).threading, parseWholeWif(sameDrawdownDifferentThreading).threading);
  assert.deepEqual(parseWholeWif(originalSource).effectiveLiftplan, parseWholeWif(sameDrawdownDifferentThreading).effectiveLiftplan);
  assert.deepEqual(parseWholeWif(originalSource).cells, parseWholeWif(sameDrawdownDifferentThreading).cells);
  for (const treadleSourceWif of ['', originalSource + ' '.repeat(MAX_SOURCE_BYTES),
    makeWif({columns: 3}), makeWif({risingShed: false}),
    sameDrawdownDifferentThreading,
    makeWif({pickRows: ['2', '2', '1,2', '0', '1']})]) {
    assert.throws(() => createFullProject({...makeState(originalSource), treadlePlan: makeTreadlePlan(), treadleSourceWif}));
    assert.throws(() => readFullProject({...valid, treadleSourceWif}));
  }
  const withAccessor = {...makeState(originalSource), treadlePlan: makeTreadlePlan()};
  let invoked = false;
  Object.defineProperty(withAccessor, 'treadleSourceWif', {enumerable: true, get() {
    invoked = true;
    return originalSource;
  }});
  assert.throws(() => createFullProject(withAccessor));
  assert.equal(invoked, false);
});

test('v1 through v6 remain readable without adding a null treadlePlan field', () => {
  const source = makeWif();
  const legacy = {format: 'everday-full-weave', version: 1, source, limit: 3, startPick: 0, endPick: 4, maxChanges: 8};
  const records = [
    legacy,
    createFullProject(makeState(source)),
    createFullProject({...makeState(source), protectedRegions: [{startRow: 0, endRow: 1, startColumn: 0, endColumn: 1}]}),
    createFullProject({...makeState(makeWif({mode: 'liftplan'})), maxChangedCells: 0}),
    createFullProject({...makeState(changedWif(makeWif())), originalSource: source, previousSource: source})
  ];
  for (const record of records) {
    const reopened = readFullProject(JSON.stringify(record));
    assert.equal(Object.hasOwn(reopened, 'treadlePlan'), false);
  }
});

test('v4 rejects invalid or non-liftplan budgets without modifying inputs or evaluating accessors', () => {
  const liftplan = makeWif({mode: 'liftplan'});
  const maximum = parseWholeWif(liftplan).cells.length;
  const state = {...makeState(liftplan), maxChangedCells: 0};
  const valid = createFullProject(state);
  for (const maxChangedCells of [undefined, null, -1, maximum + 1, 0.5, '0', NaN, Infinity]) {
    const invalidState = {...state, maxChangedCells};
    const stateBefore = structuredClone(invalidState);
    const invalidProject = {...valid, maxChangedCells};
    const projectBefore = structuredClone(invalidProject);
    assert.throws(() => createFullProject(invalidState));
    assert.throws(() => readFullProject(invalidProject));
    assert.deepEqual(invalidState, stateBefore);
    assert.deepEqual(invalidProject, projectBefore);
  }
  for (const source of [makeWif(), makeWif({mode: 'both'})]) {
    assert.throws(() => createFullProject({...makeState(source), maxChangedCells: 0}), /LIFTPLAN/u);
  }
  let invoked = false;
  for (const create of [createFullProject, readFullProject]) {
    const input = create === createFullProject ? {...makeState(liftplan)} : {...valid};
    Object.defineProperty(input, 'maxChangedCells', {enumerable: true, get() {
      invoked = true;
      return 0;
    }});
    assert.throws(() => create(input), /数据字段/u);
  }
  assert.equal(invoked, false);
  assert.throws(() => readFullProject({...valid, candidate: {}}));
  assert.throws(() => readFullProject({...valid, version: 3}));
  const missingRegions = {...valid};
  delete missingRegions.protectedRegions;
  assert.throws(() => readFullProject(missingRegions));
});

test('v1 through v4 remain byte-shape compatible alongside v5 project saving', () => {
  const source = makeWif();
  const state = makeState(source);
  const legacy = {format: 'everday-full-weave', version: 1, source, limit: 3, startPick: 0, endPick: 4, maxChanges: 8};
  const v2 = createFullProject(state);
  const v3 = createFullProject({...state, protectedRegions: [
    {startRow: 0, endRow: 2, startColumn: 0, endColumn: 1}]});
  assert.equal(v2.version, 2);
  assert.deepEqual(Object.keys(v2), ['format', 'version', 'source', 'originalSource', 'limit', 'startPick', 'endPick', 'maxChanges', 'lockedPicks']);
  assert.equal(v3.version, 3);
  assert.deepEqual(readFullProject(legacy), {...legacy, version: 2, originalSource: source, lockedPicks: []});
  assert.deepEqual(readFullProject(v2), v2);
  assert.deepEqual(readFullProject(JSON.stringify(v3)), v3);
  assert.deepEqual(readFullProject(createFullProject({...makeState(makeWif({mode: 'liftplan'})), maxChangedCells: 0})).protectedRegions, []);
});

test('v8 persists named WIF checkpoints only when they share the current structure', () => {
  const source = makeWif();
  const changed = changedWif(source);
  const saved = createFullProject({...makeState(changed), originalSource: source, previousSource: source,
    checkpoints: [{name: '织前基准', source}, {name: '第一轮', source: changed}]});
  assert.equal(saved.version, 8);
  assert.deepEqual(saved.checkpoints, [{name: '织前基准', source}, {name: '第一轮', source: changed}]);
  const reopened = readFullProject(JSON.stringify(saved));
  assert.deepEqual(reopened.checkpoints, saved.checkpoints);
  reopened.checkpoints[0].name = 'changed outside';
  assert.equal(saved.checkpoints[0].name, '织前基准');
  for (const invalid of [
    [{name: '', source}],
    [{name: 'x'.repeat(81), source}],
    [{name: 'duplicate', source}, {name: 'duplicate', source}],
    [{name: 'different structure', source: makeWif({columns: 5})}],
    Array.from({length: 9}, (_unused, index) => ({name: String(index), source}))
  ]) {
    assert.throws(() => createFullProject({...makeState(changed), originalSource: source, checkpoints: invalid}));
  }
  assert.throws(() => readFullProject({...saved, checkpoints: [saved.checkpoints[0], {name: 'different mechanism',
    source: makeWif({mode: 'liftplan'})}]}));
});

test('v9 persists one-step undo for a byte-exact single-threading repair across reopen', async () => {
  const {replaceThreading} = await import('../public/floatkeeper/whole-wif.mjs');
  const previousSource = makeWif({pickRows: ['1,2', '2', '1,2', '0', '1']});
  const source = replaceThreading(previousSource, 1, [2]);
  const state = {...makeState(source), originalSource: source,
    threadingUndo: {previousSource, prefixRows: 1}};
  const saved = createFullProject(state);
  assert.equal(saved.version, 9);
  assert.equal(Object.hasOwn(saved, 'previousSource'), false);
  assert.deepEqual(saved.threadingUndo, {previousSource, prefixRows: 1});
  assert.deepEqual(saved.checkpoints, []);
  assert.deepEqual(readFullProject(saved), saved);
  assert.deepEqual(readFullProject(JSON.stringify(saved)), saved);

  const oneMoreEnd = replaceThreading(source, 2, [1]);
  const changedAction = replaceTreadling(source, parseWholeWif(source).treadling.map((pick, row) =>
    row === 1 ? [pick[0] === 1 ? 2 : 1] : [...pick]));
  for (const invalid of [
    {...state, source: oneMoreEnd, originalSource: oneMoreEnd},
    {...state, source: changedAction, originalSource: changedAction},
    {...state, originalSource: changedAction},
    {...state, threadingUndo: {previousSource: previousSource.replace('Source Program=Full Project Fixture', 'Source Program=Different bytes'), prefixRows: 1}},
    {...state, threadingUndo: {previousSource, prefixRows: 2}},
    {...state, threadingUndo: {previousSource, prefixRows: 1.5}},
    {...state, threadingUndo: {previousSource, prefixRows: 0}},
    {...state, threadingUndo: {previousSource, prefixRows: 5}},
    {...state, threadingUndo: {previousSource, prefixRows: 1, extra: true}},
    {...state, previousSource, threadingUndo: {previousSource, prefixRows: 1}},
  ]) assert.throws(() => createFullProject(invalid));
  const missingUndo = {...saved};
  delete missingUndo.threadingUndo;
  assert.throws(() => readFullProject(missingUndo));
  assert.throws(() => readFullProject({...saved, threadingUndo: {previousSource, prefixRows: 0}}));
});

test('ignored local real WIF sources reopen without embedding them or replacing the original with a candidate', context => {
  const paths = ['bronson-original.wif', 'bronson-revised.wif'].map(name => new URL('../artifacts/local/' + name, import.meta.url));
  const available = paths.filter(path => existsSync(path));
  if (available.length === 0) {
    context.skip('本机忽略目录中的真实 WIF 不随仓库提交。');
    return;
  }
  for (const path of available) {
    const originalSource = readFileSync(path, 'utf8');
    const model = parseWholeWif(originalSource);
    let source = originalSource;
    if (model.mode === 'tieup') {
      const picks = model.treadling.map(pick => [...pick]);
      picks[1] = [picks[1][0] === 1 ? 2 : 1];
      source = replaceTreadling(originalSource, picks);
      assert.notEqual(source, originalSource);
    }
    const record = createFullProject({...makeState(source), originalSource, lockedPicks: [model.rows - 1, 0]});
    const reopened = readFullProject(JSON.stringify(record));
    assert.equal(reopened.source, source);
    assert.equal(reopened.originalSource, originalSource);
    assert.deepEqual(reopened.lockedPicks, [0, model.rows - 1]);
    assert.deepEqual(parseWholeWif(reopened.source).cells, parseWholeWif(source).cells);
  }
});
