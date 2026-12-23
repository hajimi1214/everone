import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateStandardizedCell } from '../public/onepixel/engine.mjs';

function assertClose(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, 'floating-point difference exceeds tolerance');
}

test('equal expected relative abundance can hide different repeated zero-record rates', () => {
  const lowOccurrence = evaluateStandardizedCell({ checklistOccurrence: 0.25, conditionalExpectedCount: 4 }, 5);
  const highOccurrence = evaluateStandardizedCell({ checklistOccurrence: 0.5, conditionalExpectedCount: 2 }, 5);
  assert.equal(lowOccurrence.expectedRelativeAbundance, 1);
  assert.equal(highOccurrence.expectedRelativeAbundance, 1);
  assert.equal(lowOccurrence.probabilityNoOccurrence, 0.75 ** 5);
  assert.equal(highOccurrence.probabilityNoOccurrence, 0.5 ** 5);
  assert.equal(lowOccurrence.expectedCountAcrossVisits, 5);
  assert.equal(highOccurrence.expectedCountAcrossVisits, 5);
});

test('one and many standardized lists preserve the declared single-list quantities', () => {
  const oneVisit = evaluateStandardizedCell({ checklistOccurrence: 0.4, conditionalExpectedCount: 3 }, 1);
  const manyVisits = evaluateStandardizedCell({ checklistOccurrence: 0.4, conditionalExpectedCount: 3 }, 8);
  assert.equal(oneVisit.probabilityAtLeastOne, 0.4);
  assert.equal(manyVisits.probabilityAtLeastOne, 1 - 0.6 ** 8);
  assertClose(oneVisit.expectedRelativeAbundance, 1.2);
  assertClose(manyVisits.expectedRelativeAbundance, 1.2);
  assertClose(manyVisits.expectedCountAcrossVisits, 9.6);
});

test('a second equal-product pair reverses which location most often has no record', () => {
  const first = evaluateStandardizedCell({ checklistOccurrence: 0.4, conditionalExpectedCount: 2.5 }, 5);
  const second = evaluateStandardizedCell({ checklistOccurrence: 0.2, conditionalExpectedCount: 5 }, 5);
  assertClose(first.expectedRelativeAbundance, 1);
  assertClose(second.expectedRelativeAbundance, 1);
  assert.ok(second.probabilityNoOccurrence > first.probabilityNoOccurrence);
  assertClose(second.probabilityNoOccurrence, 0.8 ** 5);
});

test('zero and certain occurrence rates have clear limits', () => {
  const never = evaluateStandardizedCell({ checklistOccurrence: 0, conditionalExpectedCount: 99 }, 8);
  const always = evaluateStandardizedCell({ checklistOccurrence: 1, conditionalExpectedCount: 2 }, 8);
  assert.equal(never.expectedRelativeAbundance, 0);
  assert.equal(never.probabilityNoOccurrence, 1);
  assert.equal(always.probabilityNoOccurrence, 0);
  assert.equal(always.probabilityAtLeastOne, 1);
});

test('invalid probabilities, counts, visit counts and records are rejected', () => {
  for (const source of [null, [], {}, { checklistOccurrence: NaN, conditionalExpectedCount: 1 },
    { checklistOccurrence: -0.1, conditionalExpectedCount: 1 },
    { checklistOccurrence: 1.1, conditionalExpectedCount: 1 },
    { checklistOccurrence: 0.2, conditionalExpectedCount: -1 },
    { checklistOccurrence: 0.2, conditionalExpectedCount: Infinity }]) {
    assert.throws(() => evaluateStandardizedCell(source, 5));
  }
  const source = { checklistOccurrence: 0.25, conditionalExpectedCount: 4 };
  for (const visits of [0, 21, 1.5, NaN]) assert.throws(() => evaluateStandardizedCell(source, visits));
});
