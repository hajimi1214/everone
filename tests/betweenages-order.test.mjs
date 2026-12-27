import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { auditControlOrder } from '../public/betweenages/order.mjs';
import { parseControlArchive } from '../public/betweenages/source.mjs';

const ages = await readFile(new URL('../public/betweenages/data/ages.tsv', import.meta.url));

test('the unfiltered companion core gives an exact two-row order obstruction', () => {
  const model = parseControlArchive(ages);
  const result = auditControlOrder(model.controls);
  assert.equal(model.core, 'GeoB7136-2');
  assert.equal(model.controls.length, 12);
  assert.equal(result.controls.length, 12);
  assert.equal(result.status, 'incompatible');
  assert.equal(result.witness, null);
  assert.deepEqual([result.pair.shallow.sourceRow, result.pair.deep.sourceRow], [40, 41]);
  assert.deepEqual([result.pair.shallow.depth, result.pair.deep.depth], [1.64, 1.92]);
  assert.deepEqual([result.pair.lowerRequirement, result.pair.upperLimit, result.pair.gap], [17.125, 16.28, .845]);
  assert.equal(result.pair.gapExact, '169/200');
});

test('compatible main-core controls produce a full monotone assignment without judging medians', () => {
  const model = parseControlArchive(ages, 'GeoB7138-2');
  const result = auditControlOrder(model.controls);
  assert.equal(result.status, 'compatible');
  assert.equal(result.pair, null);
  for (const [index, knot] of result.witness.entries()) {
    assert.ok(knot.age >= model.controls[index].lower && knot.age <= model.controls[index].upper);
    assert.ok(index === 0 || knot.age >= result.witness[index - 1].age);
  }
  result.controls[0].lower = 0;
  assert.notEqual(model.controls[0].lower, 0);
});

test('equal-depth intersection, closed touching and nonadjacent contradictions are explicit', () => {
  const control = (id, depth, lower, upper) => ({ id, depth, lower, upper });
  const compatible = [control('one', 0, 0, 1), control('two', 0, 1, 2), control('three', 1, 1, 3)];
  assert.deepEqual(auditControlOrder(compatible).witness.map(knot => knot.age), [1, 1]);
  const conflict = [control('one', 0, 3, 5), control('two', 1, 1, 10), control('three', 2, 1, 2)];
  const result = auditControlOrder(conflict);
  assert.equal(result.status, 'incompatible');
  assert.equal(result.pair.shallow.id, 'one');
  assert.equal(result.pair.deep.id, 'three');
  assert.equal(auditControlOrder([control('one', 0, 3, 5), control('two', 0, 1, 2)]).status, 'incompatible');
  assert.throws(() => auditControlOrder([control('one', 0, 2, 1), control('two', 1, 1, 2)]));
});
