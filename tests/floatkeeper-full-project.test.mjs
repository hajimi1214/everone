import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {createFullProject, MAX_PROJECT_BYTES, readFullProject} from '../public/floatkeeper/full-project.mjs';
import {parseWholeWif, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';

const encoder = new TextEncoder();
const MAX_SOURCE_BYTES = 512 * 1024;

function makeWif({columns = 4, rows = 5, shafts = 2, treadles = 2, risingShed = true, mode = 'tieup'} = {}) {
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
    ['THREADING', Array.from({length: columns}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1)).join('\n')],
    ['TIEUP', '1=1\n2=2'],
    ['TREADLING', Array.from({length: rows}, (_unused, index) => (index + 1) + '=' + picks[index % picks.length]).join('\n')],
    ['LIFTPLAN', Array.from({length: rows}, (_unused, index) => (index + 1) + '=' + picks[index % picks.length]).join('\n')],
    ['TEXT', 'Title=保留 BOM、换行与注释\nUnknown Metadata=opaque ; 原始注释']
  ].filter(([name]) => name === 'WIF' || name === 'CONTENTS' || enabled.includes(name));
  return '\uFEFF; 不重新生成 WIF\r\n' + sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n').replaceAll('\n', '\r\n') + '\r\n';
}

function makeState(source = makeWif()) {
  return {source, originalSource: source, limit: 3, startPick: 0, endPick: parseWholeWif(source).rows - 1,
    maxChanges: 8, lockedPicks: []};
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

test('pick protection is detached, unique, sorted and valid across the whole inclusive zero-based range', () => {
  const state = {...makeState(), startPick: 2, endPick: 2, lockedPicks: [4, 0, 2]};
  const saved = createFullProject(state);
  assert.deepEqual(saved.lockedPicks, [0, 2, 4]);
  assert.deepEqual(state.lockedPicks, [4, 0, 2]);
  saved.lockedPicks[0] = 1;
  assert.deepEqual(state.lockedPicks, [4, 0, 2]);
  for (const limit of [1, 8]) {
    for (const maxChanges of [0, 8]) {
      const bounded = createFullProject({...makeState(), limit, maxChanges, lockedPicks: [4, 3, 2, 1, 0]});
      assert.deepEqual(bounded.lockedPicks, [0, 1, 2, 3, 4]);
      assert.equal(bounded.limit, limit);
      assert.equal(bounded.maxChanges, maxChanges);
    }
  }
  for (const change of [{limit: 0}, {limit: 9}, {limit: '3'}, {startPick: -1}, {startPick: 5},
    {startPick: 3, endPick: 2}, {endPick: 5}, {endPick: 1.5}, {maxChanges: -1}, {maxChanges: 9},
    {lockedPicks: [1, 1]}, {lockedPicks: [-1]}, {lockedPicks: [5]}, {lockedPicks: [1.5]},
    {lockedPicks: ['1']}, {lockedPicks: [true]}, {lockedPicks: new Array(1)}, {lockedPicks: null}]) {
    const invalid = {...makeState(), ...change};
    assert.throws(() => createFullProject(invalid));
    assert.throws(() => readFullProject({format: 'everday-full-weave', version: 2, ...invalid}));
  }
});

test('the 3 MiB JSON budget never relaxes either 512 KiB source cap or complete compatible-WIF validation', () => {
  assert.equal(MAX_PROJECT_BYTES, 3 * 1024 * 1024);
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
  assert.throws(() => readFullProject(maximumJson + ' '), /3 MiB/u);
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
