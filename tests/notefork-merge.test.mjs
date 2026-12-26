import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFields, resolveFields } from '../public/notefork/merge.mjs';

const variants = ['absent', 'A', 'B'];
const truthTable = [
  [['same:absent', 'right:A', 'right:B'], ['left:A', 'same:A', 'conflict'], ['left:B', 'conflict', 'same:B']],
  [['same:absent', 'left:absent', 'conflict'], ['right:absent', 'same:A', 'right:B'], ['conflict', 'left:B', 'same:B']],
  [['same:absent', 'conflict', 'left:absent'], ['conflict', 'same:A', 'left:A'], ['right:absent', 'right:A', 'same:B']]
];

function recordFor(variant) {
  return variant === 'absent' ? {} : { field: variant };
}

function stateFor(variant) {
  return variant === 'absent' ? { present: false } : { present: true, value: variant };
}

function freezeDeep(input) {
  if (input !== null && typeof input === 'object') {
    Object.values(input).forEach(freezeDeep);
    Object.freeze(input);
  }
  return input;
}

function nestedValue(levels) {
  let value = 'leaf';
  for (let index = 0; index < levels; index += 1) value = { child: value };
  return value;
}

function conflictComparison() {
  return compareFields({ field: 'base' }, { field: 'left' }, { field: 'right' });
}

for (const [baseIndex, baseVariant] of variants.entries()) {
  for (const [leftIndex, leftVariant] of variants.entries()) {
    for (const [rightIndex, rightVariant] of variants.entries()) {
      test(`three-way table: base=${baseVariant}, left=${leftVariant}, right=${rightVariant}`, () => {
        const comparison = compareFields(recordFor(baseVariant), recordFor(leftVariant), recordFor(rightVariant));
        const [status, resultVariant] = truthTable[baseIndex][leftIndex][rightIndex].split(':');
        if ([baseVariant, leftVariant, rightVariant].every(variant => variant === 'absent')) {
          assert.deepEqual(comparison, { entries: [], conflictCount: 0 });
          assert.deepEqual(resolveFields(comparison), { values: {}, decisions: [] });
          return;
        }
        assert.deepEqual(comparison, {
          entries: [{ key: 'field', status, base: stateFor(baseVariant), left: stateFor(leftVariant),
            right: stateFor(rightVariant), result: status === 'conflict' ? null : stateFor(resultVariant) }],
          conflictCount: status === 'conflict' ? 1 : 0
        });
        if (status === 'conflict') {
          assert.throws(() => resolveFields(comparison), /requires a resolution/);
          for (const [choice, variant] of [['base', baseVariant], ['left', leftVariant], ['right', rightVariant]]) {
            const resolved = resolveFields(comparison, { field: { choice } });
            assert.deepEqual(resolved.values, recordFor(variant));
            assert.deepEqual(resolved.decisions, [{ key: 'field', rule: choice, chosen: stateFor(variant),
              base: stateFor(baseVariant), left: stateFor(leftVariant), right: stateFor(rightVariant) }]);
          }
        } else {
          assert.deepEqual(resolveFields(comparison), { values: recordFor(resultVariant), decisions: [
            { key: 'field', rule: status, chosen: stateFor(resultVariant), base: stateFor(baseVariant),
              left: stateFor(leftVariant), right: stateFor(rightVariant) }
          ] });
        }
      });
    }
  }
}

test('keys form a lexical union and opaque addresses are never interpreted as paths', () => {
  const comparison = compareFields({ '2': 2, z: 'old', 'a/b': 'old', 'a.b': 'old' },
    { '2': 2, '10': 10, 'a/b': 'new', 'a.b': 'old', '/__proto__/notes': 1 },
    { '2': 2, z: 'old', 'a/b': 'old', 'a.b': 'new' });
  assert.deepEqual(comparison.entries.map(entry => entry.key), ['/__proto__/notes', '10', '2', 'a.b', 'a/b', 'z']);
  const resolved = resolveFields(comparison);
  assert.deepEqual(resolved.values, { '2': 2, '10': 10, 'a/b': 'new', 'a.b': 'new', '/__proto__/notes': 1 });
  assert.deepEqual(resolved.decisions.map(decision => decision.key), comparison.entries.map(entry => entry.key));
  assert.equal(Object.getPrototypeOf(resolved.values), Object.prototype);
});

test('null, absence and empty JSON values remain distinct', () => {
  const values = [null, '', [], {}, false, 0];
  for (const value of values) {
    const added = compareFields({}, { field: value }, {});
    assert.equal(added.entries[0].status, 'left');
    assert.deepEqual(resolveFields(added).values, { field: value });
    const deleted = compareFields({ field: value }, {}, { field: value });
    assert.equal(deleted.entries[0].status, 'left');
    assert.deepEqual(deleted.entries[0].result, { present: false });
    assert.deepEqual(resolveFields(deleted).values, {});
    for (const other of values) {
      if (other !== value) assert.equal(compareFields({}, { field: value }, { field: other }).conflictCount, 1);
    }
  }
  assert.equal(compareFields({}, { field: -0 }, { field: 0 }).entries[0].status, 'same');
});

test('deleting versus editing a field conflicts and can resolve to absence or the base', () => {
  const comparison = compareFields({ notes: [{ text: 'original' }] }, {}, { notes: [{ text: 'edited' }] });
  assert.equal(comparison.conflictCount, 1);
  assert.equal(comparison.entries[0].result, null);
  assert.deepEqual(resolveFields(comparison, { notes: { choice: 'left' } }).values, {});
  assert.deepEqual(resolveFields(comparison, { notes: { choice: 'base' } }).values, { notes: [{ text: 'original' }] });
});

test('nested object key order is immaterial while array order and JSON types matter', () => {
  const base = { field: { title: 'old', metadata: { year: 1900, tags: ['a', 'b'] } } };
  const left = { field: { metadata: { tags: ['a', 'b'], year: 1900 }, title: 'old' } };
  const right = { field: { title: 'new', metadata: { year: 1900, tags: ['a', 'b'] } } };
  assert.equal(compareFields(base, left, right).entries[0].status, 'right');
  assert.equal(compareFields({}, { field: left.field }, { field: base.field }).entries[0].status, 'same');
  assert.equal(compareFields({}, { field: ['a', 'b'] }, { field: ['b', 'a'] }).conflictCount, 1);
  assert.equal(compareFields({}, { field: 1 }, { field: '1' }).conflictCount, 1);
  assert.equal(compareFields({}, { field: [1] }, { field: { 0: 1 } }).conflictCount, 1);
});

test('complete notes arrays and nested values are indivisible even for disjoint edits', () => {
  const base = { notes: [{ id: 'one', text: 'one' }, { id: 'two', text: 'two' }], metadata: { title: 'old', date: 1900 } };
  const left = { notes: [{ id: 'one', text: 'left edit' }, { id: 'two', text: 'two' }],
    metadata: { title: 'left', date: 1900 } };
  const right = { notes: [{ id: 'one', text: 'one' }, { id: 'two', text: 'right edit' }],
    metadata: { title: 'old', date: 1901 } };
  const comparison = compareFields(base, left, right);
  assert.equal(comparison.conflictCount, 2);
  assert.ok(comparison.entries.every(entry => entry.status === 'conflict' && entry.result === null));
});

test('manual choices require a value or explicit absence and reports record every field', () => {
  const comparison = compareFields({ changed: 'base', deleted: 1, equal: 'same' },
    { changed: 'left', deleted: 2, equal: 'same' }, { changed: 'right', deleted: 3, equal: 'same' });
  const resolved = resolveFields(comparison, { changed: { choice: 'manual', value: null },
    deleted: { choice: 'manual', present: false } });
  assert.deepEqual(resolved.values, { changed: null, equal: 'same' });
  assert.deepEqual(resolved.decisions.map(({ key, rule, chosen }) => ({ key, rule, chosen })), [
    { key: 'changed', rule: 'manual', chosen: { present: true, value: null } },
    { key: 'deleted', rule: 'manual', chosen: { present: false } },
    { key: 'equal', rule: 'same', chosen: { present: true, value: 'same' } }
  ]);
  assert.deepEqual(resolveFields(conflictComparison(), { field: { choice: 'manual', present: true, value: [] } }).values,
    { field: [] });
});

test('comparison snapshots, selected results, reports and manual values are fully detached', () => {
  const shared = { notes: [{ text: 'original' }] };
  const input = { field: shared, another: shared };
  const comparison = compareFields(freezeDeep(input), freezeDeep(input), freezeDeep(input));
  const field = comparison.entries.find(entry => entry.key === 'field');
  field.result.value.notes[0].text = 'result';
  assert.equal(field.left.value.notes[0].text, 'original');
  assert.equal(field.base.value.notes[0].text, 'original');
  assert.equal(field.right.value.notes[0].text, 'original');
  assert.equal(shared.notes[0].text, 'original');
  field.result.value.notes[0].text = 'original';
  const resolved = resolveFields(freezeDeep(comparison));
  resolved.values.field.notes[0].text = 'values';
  resolved.decisions[1].chosen.value.notes[0].text = 'chosen';
  resolved.decisions[1].base.value.notes[0].text = 'base';
  assert.equal(resolved.decisions[1].left.value.notes[0].text, 'original');
  assert.equal(resolved.decisions[1].right.value.notes[0].text, 'original');
  assert.equal(resolved.values.another.notes[0].text, 'original');
  assert.equal(field.result.value.notes[0].text, 'original');
  const manual = freezeDeep({ field: { choice: 'manual', value: { notes: [{ text: 'manual' }] } } });
  const manualResult = resolveFields(freezeDeep(conflictComparison()), manual);
  manualResult.values.field.notes[0].text = 'changed';
  assert.equal(manual.field.value.notes[0].text, 'manual');
  assert.equal(manualResult.decisions[0].chosen.value.notes[0].text, 'manual');
});

test('null-prototype records and harmless own prototype-name shadows remain ordinary data', () => {
  const source = Object.assign(Object.create(null), { field: Object.assign(Object.create(null), { toString: 'value' }),
    hasOwnProperty: 'data', '': false });
  const comparison = compareFields({}, source, {});
  const resolved = resolveFields(comparison, Object.create(null));
  assert.deepEqual(resolved.values, { field: { toString: 'value' }, hasOwnProperty: 'data', '': false });
  assert.equal(Object.getPrototypeOf(resolved.values.field), Object.prototype);
});

test('invalid JSON values are rejected even when all branches share them', () => {
  class CustomValue {}
  const invalid = [undefined, NaN, Infinity, -Infinity, () => {}, Symbol('value'), 1n, new Date(),
    new Map(), new Set(), /pattern/, new Number(1), new CustomValue(), Object.create({ inherited: true }),
    new Uint8Array([1]), new (class extends Array {})(1, 2)];
  for (const value of invalid) {
    assert.throws(() => compareFields({ field: value }, { field: value }, { field: value }), Error);
    assert.throws(() => compareFields({}, { field: { nested: value } }, {}), Error);
    assert.throws(() => resolveFields(conflictComparison(), { field: { choice: 'manual', value } }), Error);
  }
  for (const source of [null, [], 1, 'record', undefined, new Date()]) {
    assert.throws(() => compareFields(source, {}, {}), TypeError);
    assert.throws(() => compareFields({}, source, {}), TypeError);
    assert.throws(() => compareFields({}, {}, source), TypeError);
  }
});

test('cycles are rejected while repeated acyclic references are cloned independently', () => {
  const cycle = {};
  cycle.self = cycle;
  const arrayCycle = [];
  arrayCycle.push(arrayCycle);
  for (const value of [cycle, arrayCycle]) {
    assert.throws(() => compareFields({}, { field: value }, {}), /cycles/);
    assert.throws(() => resolveFields(conflictComparison(), { field: { choice: 'manual', value } }), /cycles/);
  }
  const shared = { text: 'one' };
  const comparison = compareFields({}, { field: [shared, shared] }, {});
  comparison.entries[0].result.value[0].text = 'changed';
  assert.equal(comparison.entries[0].result.value[1].text, 'one');
  assert.equal(shared.text, 'one');
});

test('sparse arrays, extra array properties, symbols, hidden fields and getters are rejected without execution', () => {
  let executions = 0;
  const getter = () => { executions += 1; return 1; };
  const accessor = Object.defineProperty({}, 'value', { enumerable: true, get: getter });
  const arrayAccessor = Object.defineProperty([1], '0', { enumerable: true, get: getter });
  const customJSON = { toJSON() { executions += 1; return null; } };
  const invalid = [new Array(1), [1, , 3], Object.assign([], { extra: 1 }),
    Object.assign([1], { [Symbol('extra')]: 2 }), Object.defineProperty({}, 'hidden', { value: 1 }),
    { [Symbol('field')]: 1 }, accessor, arrayAccessor, customJSON,
    Object.defineProperty([1], '0', { enumerable: false })];
  for (const value of invalid) {
    assert.throws(() => compareFields({}, { field: value }, {}), Error);
    assert.throws(() => resolveFields(conflictComparison(), { field: { choice: 'manual', value } }), Error);
  }
  assert.throws(() => compareFields(accessor, {}, {}), TypeError);
  assert.throws(() => resolveFields(conflictComparison(), Object.defineProperty({}, 'field',
    { enumerable: true, get: getter })), TypeError);
  assert.equal(executions, 0);
});

test('reserved prototype keys are rejected at every JSON record boundary', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const record = JSON.parse(`{"${key}":1}`);
    assert.throws(() => compareFields(record, {}, {}), /prototype keys/);
    assert.throws(() => compareFields({}, { field: record }, {}), /prototype keys/);
    assert.throws(() => resolveFields(conflictComparison(), { field: { choice: 'manual', value: record } }), /prototype keys/);
    assert.throws(() => resolveFields(conflictComparison(), record), /prototype keys/);
  }
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false);
});

test('resolutions reject missing conflicts, nonconflicts, unknown keys and ambiguous choices', () => {
  const comparison = conflictComparison();
  const invalid = [{}, { field: {} }, { field: { choice: 'other' } }, { field: { choice: 'manual' } },
    { field: { choice: 'manual', present: true } }, { field: { choice: 'manual', present: 0, value: null } },
    { field: { choice: 'manual', present: undefined, value: null } },
    { field: { choice: 'manual', present: false, value: null } },
    { field: { choice: 'manual', value: undefined } }, { field: { choice: 'manual', value: 1, extra: true } },
    { field: { choice: 'left', value: 1 } }, { field: { choice: 'base', present: false } },
    { other: { choice: 'left' } }, null, [], new Date()];
  for (const resolutions of invalid) assert.throws(() => resolveFields(comparison, resolutions), Error);
  const clean = compareFields({}, { field: 1 }, {});
  assert.throws(() => resolveFields(clean, { field: { choice: 'right' } }), /only for conflicting/);
  const twoConflicts = compareFields({}, { first: 1, second: 1 }, { first: 2, second: 2 });
  assert.throws(() => resolveFields(twoConflicts, { first: { choice: 'left' } }), /requires a resolution/);
});

test('comparison validation recomputes status, result and counts instead of trusting a report', () => {
  const mutations = [
    comparison => { comparison.conflictCount = 0; },
    comparison => { comparison.entries[0].status = 'left'; },
    comparison => { comparison.entries[0].result = { present: true, value: 'left' }; },
    comparison => { comparison.entries[0].left = { present: false, value: 'left' }; },
    comparison => { comparison.entries[0].left = { present: true }; },
    comparison => { comparison.entries[0].left.present = 1; },
    comparison => { comparison.entries[0].right.value = undefined; },
    comparison => { comparison.entries[0].key = '__proto__'; },
    comparison => { comparison.entries[0].extra = true; },
    comparison => { comparison.extra = true; },
    comparison => { comparison.entries.push(structuredClone(comparison.entries[0])); },
    comparison => { delete comparison.entries[0]; },
    comparison => { comparison.entries[0].base = { present: false };
      comparison.entries[0].left = { present: false }; comparison.entries[0].right = { present: false }; }
  ];
  for (const mutate of mutations) {
    const comparison = conflictComparison();
    mutate(comparison);
    assert.throws(() => resolveFields(comparison, { field: { choice: 'left' } }), Error);
  }
  const unsorted = compareFields({}, { first: 1, second: 2 }, {});
  unsorted.entries.reverse();
  assert.throws(() => resolveFields(unsorted), /sorted/);
  for (const comparison of [null, {}, [], { entries: [], conflictCount: '0' }]) {
    assert.throws(() => resolveFields(comparison), TypeError);
  }
});

test('derived results are validated semantically and cannot hide getters, cycles or invalid JSON', () => {
  const resultValue = { child: { number: 1 }, list: [1, 2] };
  const clean = compareFields({}, { field: resultValue }, {});
  clean.entries[0].result.value = { list: [1, 2], child: { number: 1 } };
  assert.deepEqual(resolveFields(clean).values, { field: resultValue });
  let executions = 0;
  const getter = Object.defineProperty({}, 'number', { enumerable: true, get() { executions += 1; return 1; } });
  const cycle = {};
  cycle.number = cycle;
  for (const value of [getter, cycle, new Date(), { number: undefined }, { number: Infinity },
    Object.assign({ number: 1 }, { [Symbol('extra')]: true })]) {
    const comparison = compareFields({}, { field: resultValue }, {});
    comparison.entries[0].result.value.child = value;
    assert.throws(() => resolveFields(comparison), Error);
  }
  const sparse = compareFields({}, { field: [1] }, {});
  sparse.entries[0].result.value = new Array(1);
  assert.throws(() => resolveFields(sparse), Error);
  assert.equal(executions, 0);
});

test('depth 20 includes each source record root and applies equally to manual values', () => {
  const accepted = nestedValue(19);
  const rejected = nestedValue(20);
  assert.deepEqual(resolveFields(compareFields({}, { field: accepted }, {})).values, { field: accepted });
  assert.throws(() => compareFields({}, { field: rejected }, {}), /depth is 20/);
  assert.deepEqual(resolveFields(conflictComparison(), { field: { choice: 'manual', value: accepted } }).values,
    { field: accepted });
  assert.throws(() => resolveFields(conflictComparison(), { field: { choice: 'manual', value: rejected } }), /depth is 20/);
});

test('100000 nodes are shared across source records, expanded aliases and manual JSON values', () => {
  const maximum = Array(99996).fill(null);
  const comparison = compareFields({}, { field: maximum }, {});
  const resolved = resolveFields(comparison);
  assert.equal(resolved.values.field.length, 99996);
  assert.notEqual(resolved.values.field, maximum);
  assert.throws(() => compareFields({}, { field: Array(99997).fill(null) }, {}), /node limit/);
  const shared = Array(49998).fill(null);
  assert.throws(() => compareFields({}, { field: shared }, { field: shared }), /node limit/);
  const nearLimit = compareFields({}, { field: Array(99993).fill(0) }, { field: 'right' });
  assert.deepEqual(resolveFields(nearLimit, { field: { choice: 'manual', value: [0] } }).values, { field: [0] });
  assert.throws(() => resolveFields(nearLimit, { field: { choice: 'manual', value: [0, 0] } }), /node limit/);
});
