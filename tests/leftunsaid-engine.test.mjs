import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addAnnouncement, analyzeCase, cellIds, createExample, enumerateCompatible,
  findLockWitness, removeAnnouncement, validateCase
} from '../public/leftunsaid/engine.mjs';

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function chineseError(error) {
  assert.ok(error instanceof Error);
  assert.match(error.message, /[㐀-鿿]/);
  return true;
}

function expressionValue(terms, counts) {
  return terms.reduce((total, { cell, coefficient }) => total + counts[cell] * coefficient, 0);
}

function assertExamples(caseData, result) {
  const expectedTargets = result.compatibleCount === 0 ? []
    : result.unique ? [result.minTarget] : [result.minTarget, result.maxTarget];
  assert.equal(result.examples.length, expectedTargets.length);
  for (const [index, counts] of result.examples.entries()) {
    assert.deepEqual(Object.keys(counts), cellIds);
    assert.ok(Object.values(counts).every((count) => Number.isInteger(count) && count >= 0));
    assert.equal(Object.values(counts).reduce((total, count) => total + count, 0), 12);
    for (const announcement of caseData.announcements) {
      assert.equal(expressionValue(announcement.terms, counts), announcement.value);
    }
    assert.equal(expressionValue(caseData.target.terms, counts), expectedTargets[index]);
  }
}

test('empty announcements enumerate exactly 50,388 compositions and the exact cell distribution', () => {
  assert.deepEqual(cellIds, [
    'a_yes_x', 'a_yes_y', 'a_no_x', 'a_no_y',
    'b_yes_x', 'b_yes_y', 'b_no_x', 'b_no_y'
  ]);
  assert.ok(Object.isFrozen(cellIds));
  const caseData = createExample();
  caseData.announcements = [];
  caseData.target = { label: '单格计数', terms: [{ cell: 'a_yes_x', coefficient: 1 }] };
  const result = enumerateCompatible(freezeDeep(caseData));
  assert.equal(result.status, 'ok');
  assert.equal(result.populationSize, 12);
  assert.equal(result.compatibleCount, 50388);
  assert.deepEqual(result.targetValues, [18564, 12376, 8008, 5005, 3003, 1716, 924, 462, 210, 84, 28, 7, 1]
    .map((count, value) => ({ value, count })));
  assert.equal(result.targetValues.reduce((total, { count }) => total + count, 0), 50388);
  assert.equal(result.minTarget, 0);
  assert.equal(result.maxTarget, 12);
  assert.equal(result.unique, false);
  assertExamples(caseData, result);
  assert.deepEqual(result.examples[0], Object.fromEntries(cellIds.map((cell) => [cell, cell === 'b_no_y' ? 12 : 0])));
  assert.deepEqual(result.examples[1], Object.fromEntries(cellIds.map((cell) => [cell, cell === 'a_yes_x' ? 12 : 0])));
});

test('the seed leaves A support unlocked with an exact eight-value distribution', () => {
  const caseData = freezeDeep(createExample('seed'));
  assert.deepEqual(createExample(), caseData);
  assert.equal(caseData.target.label, 'A点需支持人数');
  const result = analyzeCase(caseData);
  assert.equal(result.compatibleCount, 6720);
  assert.deepEqual(result.targetValues, [448, 784, 1008, 1120, 1120, 1008, 784, 448]
    .map((count, value) => ({ value, count })));
  assert.equal(result.minTarget, 0);
  assert.equal(result.maxTarget, 7);
  assert.equal(result.unique, false);
  assertExamples(caseData, result);
  const witness = findLockWitness(caseData);
  assert.equal(witness.status, 'unlocked');
  assert.deepEqual(witness.targetValues, result.targetValues);
  assert.deepEqual(witness.proof.announcementIds, []);
  assert.deepEqual(result, enumerateCompatible(caseData));
  assert.throws(() => createExample('other'), chineseError);
});

test('two announcements lock A support to two and greedy proofs retain only necessary announcements', () => {
  const caseData = freezeDeep(createExample('leak'));
  const result = enumerateCompatible(caseData);
  assert.equal(result.compatibleCount, 1008);
  assert.deepEqual(result.targetValues, [{ value: 2, count: 1008 }]);
  assert.equal(result.minTarget, 2);
  assert.equal(result.maxTarget, 2);
  assert.equal(result.unique, true);
  assertExamples(caseData, result);
  const witness = findLockWitness(caseData);
  assert.equal(witness.status, 'unique');
  assert.deepEqual(witness.targetValues, result.targetValues);
  assert.deepEqual(witness.proof.announcementIds, ['total-support', 'b-support']);
  assert.equal(typeof witness.proof.description, 'string');
  for (const announcementId of witness.proof.announcementIds) {
    assert.equal(analyzeCase(removeAnnouncement(caseData, announcementId)).unique, false);
  }
  const redundant = {
    ...caseData, announcements: [
      { id: 'population', label: '总记录数', terms: cellIds.map((cell) => ({ cell, coefficient: 1 })), value: 12 },
      ...caseData.announcements,
      { ...caseData.announcements[0], id: 'support-copy' }
    ]
  };
  const reduced = findLockWitness(redundant);
  assert.deepEqual(reduced.proof.announcementIds, ['b-support', 'support-copy']);
  assert.deepEqual(reduced, findLockWitness(redundant));
  const proofCase = {
    ...redundant, announcements: redundant.announcements.filter(({ id }) => reduced.proof.announcementIds.includes(id))
  };
  assert.equal(analyzeCase(proofCase).unique, true);
  for (const announcementId of reduced.proof.announcementIds) {
    assert.equal(analyzeCase(removeAnnouncement(proofCase, announcementId)).unique, false);
  }
});

test('adding and removing validate the whole result and never mutate or share case data', () => {
  const source = freezeDeep(createExample());
  const announcement = freezeDeep(createExample('leak').announcements[1]);
  const original = structuredClone(source);
  const originalAnnouncement = structuredClone(announcement);
  const added = addAnnouncement(source, announcement);
  assert.equal(analyzeCase(added).unique, true);
  const removed = removeAnnouncement(added, announcement.id);
  assert.deepEqual(removed, source);
  assert.notStrictEqual(added.announcements[0], source.announcements[0]);
  assert.notStrictEqual(added.announcements[1], announcement);
  assert.notStrictEqual(added.target.terms[0], source.target.terms[0]);
  assert.notStrictEqual(removed.announcements[0].terms[0], added.announcements[0].terms[0]);
  assert.throws(() => addAnnouncement(source, source.announcements[0]), chineseError);
  assert.throws(() => addAnnouncement(source, { ...announcement, terms: [] }), chineseError);
  assert.throws(() => removeAnnouncement(source, 'missing'), chineseError);
  assert.throws(() => removeAnnouncement(source, null), chineseError);
  added.announcements[0].terms[0].coefficient = -1;
  added.announcements[1].value = 12;
  added.target.terms[0].cell = 'b_no_x';
  removed.announcements[0].label = '改动';
  assert.deepEqual(source, original);
  assert.deepEqual(announcement, originalAnnouncement);
  const onlyAnnouncement = removeAnnouncement(source, source.announcements[0].id);
  assert.deepEqual(onlyAnnouncement.announcements, []);
  assert.equal(analyzeCase(onlyAnnouncement).compatibleCount, 50388);
});

test('contradictory announcements are valid input with no compatible models or false lock', () => {
  const source = createExample();
  const caseData = addAnnouncement(source, { ...source.announcements[0], id: 'contradiction', value: 8 });
  assert.deepEqual(enumerateCompatible(caseData), {
    status: 'ok', populationSize: 12, compatibleCount: 0, targetValues: [],
    minTarget: null, maxTarget: null, unique: false, examples: []
  });
  const witness = findLockWitness(caseData);
  assert.equal(witness.status, 'incompatible');
  assert.deepEqual(witness.targetValues, []);
  assert.deepEqual(witness.proof.announcementIds, ['total-support', 'contradiction']);
});

test('validation rejects malformed fields, duplicate IDs, invalid terms and all stated bound violations', () => {
  for (const source of [null, [], 1, 'case']) assert.throws(() => validateCase(source), chineseError);
  const invalidCases = [
    (source) => { source.schemaVersion = 2; },
    (source) => { delete source.title; },
    (source) => { source.title = '题'.repeat(121); },
    (source) => { source.announcements = null; },
    (source) => { source.announcements = Array(17).fill(source.announcements[0]); },
    (source) => { source.announcements.push(source.announcements[0]); },
    (source) => { source.announcements[0] = null; },
    (source) => { source.announcements[0].id = ''; },
    (source) => { source.announcements[0].id = '   '; },
    (source) => { source.announcements[0].id = 'a'.repeat(65); },
    (source) => { source.announcements[0].id = 1; },
    (source) => { source.announcements[0].label = null; },
    (source) => { source.announcements[0].label = '名'.repeat(121); },
    (source) => { source.announcements[0].terms = {}; },
    (source) => { source.announcements[0].terms = []; },
    (source) => { source.announcements[0].terms = [null]; },
    (source) => { source.announcements[0].terms[0].cell = 'a_yes_z'; },
    (source) => { source.announcements[0].terms[0].cell = '__proto__'; },
    (source) => { source.announcements[0].terms = [{ cell: 'a_yes_x', coefficient: 0 }]; },
    (source) => { source.announcements[0].terms = Array(2).fill({ cell: 'a_yes_x', coefficient: 12 }); },
    (source) => { source.announcements[0].terms = Array(2).fill({ cell: 'a_yes_x', coefficient: -12 }); },
    (source) => { source.target = null; },
    (source) => { source.target.label = false; },
    (source) => { source.target.label = '名'.repeat(121); },
    (source) => { source.target.terms = []; },
    (source) => { source.target.terms = [{ cell: 'a_yes_x', coefficient: 1 }, { cell: 'a_yes_x', coefficient: -1 }]; }
  ];
  for (const value of [-1, 13, 1.5, NaN, Infinity, '7', undefined]) {
    invalidCases.push((source) => { source.announcements[0].value = value; });
  }
  for (const coefficient of [-13, 13, 1.5, NaN, Infinity, '1', undefined]) {
    invalidCases.push((source) => { source.announcements[0].terms[0].coefficient = coefficient; });
    invalidCases.push((source) => { source.target.terms[0].coefficient = coefficient; });
  }
  for (const mutate of invalidCases) {
    const source = createExample();
    mutate(source);
    assert.throws(() => validateCase(source), chineseError);
  }
  const boundary = createExample();
  boundary.title = '题'.repeat(120);
  boundary.announcements = Array.from({ length: 16 }, (_unused, index) => ({
    id: String(index).padStart(64, '0'), label: '名'.repeat(120),
    terms: cellIds.map((cell) => ({ cell, coefficient: 1 })), value: 12
  }));
  boundary.target.label = '名'.repeat(120);
  boundary.target.terms = cellIds.map((cell, index) => ({ cell, coefficient: index % 2 === 0 ? -12 : 12 }));
  assert.deepEqual(validateCase(boundary), boundary);
  assert.throws(() => addAnnouncement(boundary, createExample().announcements[0]), chineseError);
  const malformed = { ...createExample(), target: null };
  for (const operation of [enumerateCompatible, analyzeCase, findLockWitness]) {
    assert.throws(() => operation(malformed), chineseError);
  }
  assert.throws(() => addAnnouncement(malformed, createExample().announcements[0]), chineseError);
  assert.throws(() => removeAnnouncement(malformed, 'total-support'), chineseError);
});

test('normalization sums duplicate cells, removes zero sums, checks final bounds and whitelists detached fields', () => {
  const original = createExample();
  const source = structuredClone(original);
  source.metadata = { private: true };
  source.announcements[0].metadata = { private: true };
  source.announcements[0].terms = [
    { cell: 'b_yes_y', coefficient: 1, private: true },
    { cell: 'a_yes_x', coefficient: 3 },
    { cell: 'b_no_x', coefficient: 3 },
    { cell: 'a_yes_y', coefficient: 1 },
    { cell: 'a_yes_x', coefficient: -2 },
    { cell: 'b_yes_x', coefficient: 1 },
    { cell: 'b_no_x', coefficient: -3 },
    { cell: 'a_no_y', coefficient: 0 },
    { cell: 'b_no_y', coefficient: 0 }
  ];
  source.target = {
    label: original.target.label, value: 12, metadata: { private: true },
    terms: [
      { cell: 'a_yes_y', coefficient: 1 },
      { cell: 'a_yes_x', coefficient: 2 },
      { cell: 'a_yes_x', coefficient: -1 },
      { cell: 'b_no_y', coefficient: 1 },
      { cell: 'b_no_y', coefficient: -1 }
    ]
  };
  freezeDeep(source);
  const validated = validateCase(source);
  assert.deepEqual(validated, original);
  assert.deepEqual(analyzeCase(source), analyzeCase(original));
  assert.notStrictEqual(validated.announcements[0].terms[0], source.announcements[0].terms[0]);
  assert.notStrictEqual(validated.target.terms[0], source.target.terms[0]);
  validated.target.terms[0].coefficient = 7;
  assert.deepEqual(validateCase(source), original);
  const finalBound = {
    ...original, target: { label: '合并后界内', terms: [
      { cell: 'a_yes_x', coefficient: 12 },
      { cell: 'a_yes_x', coefficient: 1 },
      { cell: 'a_yes_x', coefficient: -1 }
    ] }
  };
  assert.deepEqual(validateCase(finalBound).target.terms, [{ cell: 'a_yes_x', coefficient: 12 }]);
  assert.equal(addAnnouncement(original, { ...original.announcements[0], id: 'equivalent' }).announcements.length, 2);
});

test('extreme examples, distributions, proofs and generated cases are detached across calls and siblings', () => {
  const source = createExample();
  source.announcements = [];
  source.target = { label: '有符号目标', terms: [
    { cell: 'a_yes_x', coefficient: 1 }, { cell: 'a_yes_y', coefficient: -1 }
  ] };
  freezeDeep(source);
  const result = analyzeCase(source);
  assert.equal(result.minTarget, -12);
  assert.equal(result.maxTarget, 12);
  assertExamples(source, result);
  const expected = structuredClone(result);
  const sibling = result.examples[1];
  result.examples[0].a_yes_x = 99;
  result.targetValues[0].count = 0;
  assert.deepEqual(sibling, expected.examples[1]);
  assert.deepEqual(enumerateCompatible(source), expected);
  const leak = freezeDeep(createExample('leak'));
  const witness = findLockWitness(leak);
  const expectedWitness = structuredClone(witness);
  witness.proof.announcementIds.push('changed');
  witness.targetValues[0].value = 99;
  assert.deepEqual(findLockWitness(leak), expectedWitness);
  const example = createExample('leak');
  example.announcements[0].terms[0].coefficient = 12;
  example.target.terms[0].cell = 'b_no_y';
  assert.deepEqual(createExample('leak'), leak);
});

test('a target fixed by the population model is unique without identifying a population or requiring announcements', () => {
  const source = createExample();
  source.announcements = [];
  source.target = { label: '总记录数', terms: cellIds.map((cell) => ({ cell, coefficient: 1 })) };
  const result = analyzeCase(source);
  assert.equal(result.compatibleCount, 50388);
  assert.deepEqual(result.targetValues, [{ value: 12, count: 50388 }]);
  assert.equal(result.unique, true);
  assertExamples(source, result);
  const witness = findLockWitness(source);
  assert.equal(witness.status, 'unique');
  assert.deepEqual(witness.proof.announcementIds, []);
  assert.deepEqual(witness.targetValues, result.targetValues);
});

test('signed constraints and scaled targets preserve exact noncontiguous values beyond count bounds', () => {
  const source = createExample();
  source.announcements = [{ id: 'difference', label: '两格之差', terms: [
    { cell: 'a_yes_x', coefficient: 1 }, { cell: 'a_yes_y', coefficient: -1 }
  ], value: 2 }];
  source.target = { label: '第一格的两倍', terms: [{ cell: 'a_yes_x', coefficient: 2 }] };
  const result = analyzeCase(source);
  assert.equal(result.compatibleCount, 4900);
  assert.deepEqual(result.targetValues, [3003, 1287, 462, 126, 21, 1]
    .map((count, index) => ({ value: 4 + index * 2, count })));
  assert.equal(result.minTarget, 4);
  assert.equal(result.maxTarget, 14);
  assertExamples(source, result);
  const fixed = addAnnouncement(source, { id: 'sum', label: '两格之和', terms: [
    { cell: 'a_yes_x', coefficient: 1 }, { cell: 'a_yes_y', coefficient: 1 }
  ], value: 4 });
  const fixedResult = analyzeCase(fixed);
  assert.deepEqual(fixedResult.targetValues, [{ value: 6, count: 1287 }]);
  assertExamples(fixed, fixedResult);
  assert.deepEqual(findLockWitness(fixed).proof.announcementIds, ['difference', 'sum']);
});
