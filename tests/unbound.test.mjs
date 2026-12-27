import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeHypothesis, compareHypotheses, makeWitness } from '../public/unbound/engine.mjs';

function evidence(overrides = {}) {
  return {
    earlyNumbers: [11, 12, 19, 20, 22, 24, 27, 29, 42, 43, 44, 45, 46, 47, 48, 49, 50],
    modernLeafCount: 18,
    correspondence: null,
    ...overrides
  };
}

function hypothesis(overrides = {}) {
  return { target: 12, start: 11, leafCount: 8, structure: 'regular', ...overrides };
}

function data(overrides = {}) {
  return {
    source: { title: '独立测试目录', record: { identifier: 'fixture' }, fragments: ['早期号码摘要'] },
    evidence: evidence({ catalogNote: { text: '仅为目录摘要', sections: ['叶码'] } }),
    ...overrides
  };
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function assertEvidenceRejected(invalid) {
  assert.throws(() => analyzeHypothesis(invalid, hypothesis()));
  assert.throws(() => compareHypotheses(invalid, []));
  assert.throws(() => makeWitness(data({ evidence: invalid }), [hypothesis()]));
}

function assertHypothesisRejected(invalid) {
  assert.throws(() => analyzeHypothesis(evidence(), invalid));
  assert.throws(() => compareHypotheses(evidence(), [hypothesis(), invalid]));
  assert.throws(() => makeWitness(data(), [hypothesis(), invalid]));
}

test('the default eight-leaf hypothesis pairs old 12 with unlisted 17 conditionally', () => {
  const result = analyzeHypothesis(evidence(), hypothesis());

  assert.deepEqual(Object.keys(result), ['hypothesis', 'end', 'target', 'partner', 'pairs', 'status', 'assumptions', 'explanation']);
  assert.deepEqual(result.hypothesis, hypothesis());
  assert.equal(result.end, 18);
  assert.deepEqual(result.target, { number: 12, catalogStatus: 'listed' });
  assert.deepEqual(result.partner, { number: 17, catalogStatus: 'not-listed', physicalStatus: 'unknown' });
  assert.equal(result.status, 'conditional');
  assert.deepEqual(result.pairs, [
    { left: 11, right: 18, leftCatalogStatus: 'listed', rightCatalogStatus: 'not-listed', selected: false },
    { left: 12, right: 17, leftCatalogStatus: 'listed', rightCatalogStatus: 'not-listed', selected: true },
    { left: 13, right: 16, leftCatalogStatus: 'not-listed', rightCatalogStatus: 'not-listed', selected: false },
    { left: 14, right: 15, leftCatalogStatus: 'not-listed', rightCatalogStatus: 'not-listed', selected: false }
  ]);
  assert.ok(result.explanation.includes('11 + 18 − 12 = 17'));
  assert.match(result.explanation, /未列出不等于实物缺失/);
});

test('a ten-leaf hypothesis instead pairs old 12 with listed 19 without a physical claim', () => {
  const result = analyzeHypothesis(evidence(), hypothesis({ leafCount: 10 }));

  assert.equal(result.end, 20);
  assert.deepEqual(result.partner, { number: 19, catalogStatus: 'listed', physicalStatus: 'unknown' });
  assert.equal(result.status, 'conditional');
  assert.match(result.explanation, /仍不证明实物共叶相连/);
});

test('catalog membership is checked independently for the target and its partner', () => {
  const result = analyzeHypothesis(evidence(), hypothesis({ target: 17 }));
  assert.deepEqual(result.target, { number: 17, catalogStatus: 'not-listed' });
  assert.deepEqual(result.partner, { number: 12, catalogStatus: 'listed', physicalStatus: 'unknown' });
  assert.equal(result.pairs[1].selected, true);

  const unlisted = analyzeHypothesis(evidence(), hypothesis({ target: 13 }));
  assert.equal(unlisted.target.catalogStatus, 'not-listed');
  assert.equal(unlisted.partner.catalogStatus, 'not-listed');
  assert.equal(unlisted.partner.physicalStatus, 'unknown');
});

test('every supported leaf count produces nested complete pairs and an involution', () => {
  const source = evidence();
  const listed = new Set(source.earlyNumbers);
  for (const start of [1, 11, 29, 9977]) {
    for (let leafCount = 2; leafCount <= 24; leafCount += 2) {
      const end = start + leafCount - 1;
      for (let target = start; target <= end; target += 1) {
        const result = analyzeHypothesis(source, hypothesis({ target, start, leafCount }));
        const reciprocal = analyzeHypothesis(source, hypothesis({ target: result.partner.number, start, leafCount }));
        assert.equal(reciprocal.partner.number, target);
        assert.equal(result.partner.number, start + end - target);
        assert.notEqual(result.partner.number, target);
        assert.equal(result.partner.physicalStatus, 'unknown');
        assert.equal(result.pairs.length, leafCount / 2);
        assert.equal(result.pairs.filter((pair) => pair.selected).length, 1);
        assert.deepEqual(result.pairs.flatMap(({ left, right }) => [left, right]).sort((first, second) => first - second),
          Array.from({ length: leafCount }, (_, offset) => start + offset));
        for (const [offset, pair] of result.pairs.entries()) {
          assert.equal(pair.left, start + offset);
          assert.equal(pair.right, end - offset);
          assert.ok(pair.left < pair.right);
          assert.equal(pair.left + pair.right, start + end);
          assert.equal(pair.leftCatalogStatus, listed.has(pair.left) ? 'listed' : 'not-listed');
          assert.equal(pair.rightCatalogStatus, listed.has(pair.right) ? 'listed' : 'not-listed');
          assert.equal(pair.selected, pair.left === target || pair.right === target);
        }
      }
    }
  }
});

test('derived numbers may exceed 10000 and the modern 18 leaves do not cap a hypothetical quire', () => {
  const result = analyzeHypothesis(evidence({ earlyNumbers: [10023] }), hypothesis({ target: 10000, start: 10000, leafCount: 24 }));
  assert.equal(result.end, 10023);
  assert.deepEqual(result.partner, { number: 10023, catalogStatus: 'listed', physicalStatus: 'unknown' });
  assert.equal(result.pairs.length, 12);
  assert.equal(result.target.catalogStatus, 'not-listed');
});

test('unknown structure yields no partner or pairs even when the target is listed and in range', () => {
  const result = analyzeHypothesis(evidence(), hypothesis({ structure: 'unknown' }));
  assert.equal(result.status, 'unconstrained');
  assert.equal(result.end, 18);
  assert.equal(result.partner, null);
  assert.deepEqual(result.pairs, []);
  assert.match(result.explanation, /结构未知/);
});

test('targets on either side of the interval have no partner and no selected pair', () => {
  for (const target of [10, 19]) {
    const result = analyzeHypothesis(evidence(), hypothesis({ target }));
    assert.equal(result.status, 'outside');
    assert.equal(result.partner, null);
    assert.equal(result.pairs.length, 4);
    assert.ok(result.pairs.every((pair) => !pair.selected));
    assert.match(result.explanation, /不在假设帖/);

    const unknown = analyzeHypothesis(evidence(), hypothesis({ target, structure: 'unknown' }));
    assert.equal(unknown.status, 'outside');
    assert.equal(unknown.partner, null);
    assert.deepEqual(unknown.pairs, []);
  }
});

test('assumptions disclose every structural condition and keep numbering systems separate', () => {
  const result = analyzeHypothesis(evidence(), hypothesis());
  const text = result.assumptions.join(' ');
  for (const condition of [/条件推导/, /不是历史复原/, /不是当前装订/, /原始帖完整/, /双叶规则套叠/,
    /旧号在帖内连续且有效/, /无单叶、插叶或补叶/, /未列出不等于实物缺失/, /不把旧号对应现代叶/]) {
    assert.match(text, condition);
  }
  assert.ok(result.assumptions.every((assumption) => typeof assumption === 'string' && /[一-鿿]/u.test(assumption)));
});

test('catalog membership neither requires sorted entries nor equates their count with modern leaves', () => {
  const source = evidence();
  assert.notEqual(source.earlyNumbers.length, source.modernLeafCount);
  assert.deepEqual(analyzeHypothesis(evidence({ earlyNumbers: [...source.earlyNumbers].reverse() }), hypothesis()),
    analyzeHypothesis(source, hypothesis()));
  const empty = analyzeHypothesis(evidence({ earlyNumbers: [] }), hypothesis());
  assert.equal(empty.target.catalogStatus, 'not-listed');
  assert.equal(empty.partner.catalogStatus, 'not-listed');
  assert.equal(empty.status, 'conditional');
  assert.doesNotThrow(() => analyzeHypothesis(evidence({ earlyNumbers: [Number.MAX_SAFE_INTEGER] }), hypothesis()));
});

test('analysis accepts frozen inputs and returns detached mutable values', () => {
  const source = freezeDeep(evidence());
  const model = freezeDeep(hypothesis());
  const before = structuredClone({ source, model });
  const result = analyzeHypothesis(source, model);
  const expected = structuredClone(result);
  assert.notStrictEqual(result.hypothesis, model);

  result.hypothesis.start = 99;
  result.target.number = 99;
  result.partner.number = 99;
  result.pairs[0].left = 99;
  result.assumptions.push('输出侧修改');
  assert.deepEqual({ source, model }, before);
  assert.deepEqual(analyzeHypothesis(source, model), expected);
});

test('comparison preserves model order and deduplicates partner numbers in numeric order', () => {
  const models = [hypothesis({ leafCount: 10 }), hypothesis(), hypothesis({ leafCount: 10 })];
  const result = compareHypotheses(evidence(), models);
  assert.deepEqual(Object.keys(result), ['results', 'partnerNumbers', 'hasUnconstrained', 'agreement']);
  assert.deepEqual(result.results.map((entry) => entry.hypothesis), models);
  assert.deepEqual(result.results.map((entry) => entry.partner.number), [19, 17, 19]);
  assert.deepEqual(result.partnerNumbers, [17, 19]);
  assert.equal(result.hasUnconstrained, false);
  assert.equal(result.agreement, 'different');

  const numericOrder = compareHypotheses(evidence(), [hypothesis(), hypothesis({ target: 1, start: 1, leafCount: 2 })]);
  assert.deepEqual(numericOrder.partnerNumbers, [2, 17]);
});

test('same requires a valid identical partner from every supplied model', () => {
  for (const models of [[hypothesis()], [hypothesis(), hypothesis({ start: 10, leafCount: 10 })]]) {
    const result = compareHypotheses(evidence(), models);
    assert.deepEqual(result.partnerNumbers, [17]);
    assert.equal(result.hasUnconstrained, false);
    assert.equal(result.agreement, 'same');
  }
  for (const unavailable of [hypothesis({ structure: 'unknown' }), hypothesis({ target: 19 })]) {
    const result = compareHypotheses(evidence(), [hypothesis(), unavailable]);
    assert.deepEqual(result.partnerNumbers, [17]);
    assert.equal(result.hasUnconstrained, true);
    assert.equal(result.agreement, 'undetermined');
  }
});

test('absent partners and empty comparisons cannot establish agreement', () => {
  const result = compareHypotheses(evidence(), [hypothesis({ structure: 'unknown' }), hypothesis({ target: 19 })]);
  assert.deepEqual(result.partnerNumbers, []);
  assert.equal(result.hasUnconstrained, true);
  assert.equal(result.agreement, 'undetermined');
  assert.deepEqual(compareHypotheses(evidence(), []), { results: [], partnerNumbers: [], hasUnconstrained: false, agreement: 'undetermined' });

  const disagreement = compareHypotheses(evidence(), [hypothesis(), hypothesis({ leafCount: 10 }), hypothesis({ structure: 'unknown' })]);
  assert.equal(disagreement.hasUnconstrained, true);
  assert.equal(disagreement.agreement, 'different');
});

test('comparison outputs share no mutable state with inputs or repeated sibling models', () => {
  const source = freezeDeep(evidence());
  const model = freezeDeep(hypothesis());
  const models = freezeDeep([model, model]);
  const before = structuredClone({ source, models });
  const result = compareHypotheses(source, models);
  const sibling = structuredClone(result.results[1]);
  result.results[0].hypothesis.target = 99;
  result.results[0].pairs[0].right = 99;
  result.results[0].partner.number = 99;
  result.results[0].target.number = 99;
  result.results[0].assumptions.length = 0;
  result.partnerNumbers.push(99);
  assert.deepEqual(result.results[1], sibling);
  assert.deepEqual({ source, models }, before);
  assert.deepEqual(compareHypotheses(source, models).partnerNumbers, [17]);
});

test('a witness preserves source and complete evidence metadata alongside recomputed analysis', () => {
  const source = data();
  const models = [hypothesis(), hypothesis({ leafCount: 10 })];
  const witness = makeWitness(source, models);
  assert.deepEqual(Object.keys(witness), ['schemaVersion', 'work', 'source', 'evidence', 'analysis', 'boundary']);
  assert.equal(witness.schemaVersion, 1);
  assert.equal(witness.work, 'Unbound');
  assert.deepEqual(witness.source, source.source);
  assert.deepEqual(witness.evidence, source.evidence);
  assert.deepEqual(witness.analysis, compareHypotheses(source.evidence, models));
  for (const boundary of [/条件推导/, /非历史复原/, /未列出不等于实物缺失/, /不把旧号对应现代叶/]) {
    assert.match(witness.boundary, boundary);
  }
  assert.deepEqual(JSON.parse(JSON.stringify(witness)), witness);
});

test('witness source, evidence and nested analysis are detached from frozen inputs and other calls', () => {
  const source = freezeDeep(data());
  const models = freezeDeep([hypothesis(), hypothesis()]);
  const before = structuredClone({ source, models });
  const witness = makeWitness(source, models);
  const expected = structuredClone(witness);
  witness.source.record.identifier = 'changed';
  witness.source.fragments.push('changed');
  witness.evidence.earlyNumbers.push(17);
  witness.evidence.catalogNote.sections.push('changed');
  witness.analysis.results[0].hypothesis.target = 99;
  witness.analysis.results[0].pairs[0].left = 99;
  witness.analysis.results[0].assumptions.length = 0;
  witness.analysis.partnerNumbers.push(99);
  assert.deepEqual(witness.analysis.results[1], expected.analysis.results[1]);
  assert.deepEqual({ source, models }, before);
  assert.deepEqual(makeWitness(source, models), expected);
});

test('later input mutations do not rewrite existing analyses or witness provenance', () => {
  const source = data();
  const models = [hypothesis()];
  const result = analyzeHypothesis(source.evidence, models[0]);
  const comparison = compareHypotheses(source.evidence, models);
  const witness = makeWitness(source, models);
  const before = structuredClone({ result, comparison, witness });
  source.source.record.identifier = 'changed';
  source.source.fragments.push('changed');
  source.evidence.earlyNumbers.push(17);
  source.evidence.catalogNote.sections.push('changed');
  models[0].target = 17;
  models.push(hypothesis({ structure: 'unknown' }));
  assert.deepEqual({ result, comparison, witness }, before);
});

test('all entry points reject missing or malformed evidence records and fields', () => {
  for (const invalid of [undefined, null, [], 'evidence', 18, new Date(), {}]) assertEvidenceRejected(invalid);
  for (const field of ['earlyNumbers', 'modernLeafCount', 'correspondence']) {
    const invalid = evidence();
    delete invalid[field];
    assertEvidenceRejected(invalid);
  }
});

test('every early number is validated without truncation, coercion or duplicate removal', () => {
  for (const earlyNumbers of [undefined, null, {}, '11,12', new Set([11, 12]), [11, 12, 11], new Array(2)]) {
    assertEvidenceRejected(evidence({ earlyNumbers }));
  }
  for (const number of [0, -1, 1.5, '12', null, false, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assertEvidenceRejected(evidence({ earlyNumbers: [11, 12, number] }));
  }
});

test('the pinned modern count and explicitly absent correspondence are validated', () => {
  for (const modernLeafCount of [undefined, null, '18', 17, 20, 18.5, NaN, Infinity]) {
    assertEvidenceRejected(evidence({ modernLeafCount }));
  }
  for (const correspondence of [undefined, [], {}, 0, false, [{ early: 12, modern: 2 }]]) {
    assertEvidenceRejected(evidence({ correspondence }));
  }
});

test('all hypothesis fields and numeric boundaries are validated in every entry point', () => {
  for (const invalid of [undefined, null, [], 'hypothesis', 12, new Date(), {}]) assertHypothesisRejected(invalid);
  for (const field of ['target', 'start', 'leafCount', 'structure']) {
    const invalid = hypothesis();
    delete invalid[field];
    assertHypothesisRejected(invalid);
  }
  for (const field of ['target', 'start']) {
    for (const number of [0, -1, 1.5, 10001, '12', null, false, NaN, Infinity, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1]) {
      assertHypothesisRejected(hypothesis({ [field]: number }));
    }
  }
  for (const leafCount of [0, 1, 3, 25, 26, 2.5, '8', null, NaN, Infinity]) {
    assertHypothesisRejected(hypothesis({ leafCount }));
  }
  for (const structure of [undefined, null, false, 'nested', 'REGULAR']) {
    assertHypothesisRejected(hypothesis({ structure }));
  }
});

test('comparison and witness reject non-array collections and sparse model slots', () => {
  for (const models of [undefined, null, {}, hypothesis(), new Set([hypothesis()]), new Array(1), [hypothesis(), , hypothesis()]]) {
    assert.throws(() => compareHypotheses(evidence(), models));
    assert.throws(() => makeWitness(data(), models));
  }
});

test('witness validates the data envelope and source before exporting', () => {
  for (const invalid of [undefined, null, [], 'data', {}, { source: {} }, { evidence: evidence() }]) {
    assert.throws(() => makeWitness(invalid, [hypothesis()]));
  }
  for (const source of [undefined, null, [], 'source', 1, new Date()]) {
    assert.throws(() => makeWitness(data({ source }), [hypothesis()]));
  }
  assert.throws(() => makeWitness(data({ source: { uncloneable: () => {} } }), [hypothesis()]));
});

test('required input fields must be own data properties rather than inherited values or getters', () => {
  const inheritedEvidence = Object.assign(Object.create({ correspondence: null }), evidence());
  delete inheritedEvidence.correspondence;
  assertEvidenceRejected(inheritedEvidence);

  const accessorEvidence = evidence();
  Object.defineProperty(accessorEvidence, 'earlyNumbers', { enumerable: true, get() { throw new Error('must not execute'); } });
  assertEvidenceRejected(accessorEvidence);

  const accessorHypothesis = hypothesis();
  Object.defineProperty(accessorHypothesis, 'target', { enumerable: true, get() { throw new Error('must not execute'); } });
  assertHypothesisRejected(accessorHypothesis);
});
