import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeJoin, findRefinements, materializeJoin } from '../public/seamjoin/engine.mjs';

const settings = { base: { left: 0, right: 0 }, extra: [], normalization: 'exact' };
const table = rows => ({ headers: ['型号', '尺寸', '颜色'], rows });

test('join arithmetic counts every pair, never deduplicates, and excludes empty keys', () => {
  const left = table([['A', 'S', '红'], ['A', 'S', '蓝'], ['B', 'M', '红'], ['', 'M', '红']]);
  const right = table([['A', 'S', '红'], ['A', 'S', '蓝'], ['A', 'L', '蓝'], ['C', 'M', '蓝'], ['', 'M', '红']]);
  const before = structuredClone({ left, right, settings });
  const result = analyzeJoin(left, right, settings);
  assert.deepEqual(result.summary, { leftRecords: 4, rightRecords: 5, matchedLeft: 2, unmatchedLeft: 2, ambiguousLeft: 2, innerRows: 6, leftRows: 8, unusedRight: 2, missingLeft: 1, missingRight: 1 });
  assert.deepEqual(result.groups[0].leftRecords, [1, 2]);
  assert.deepEqual(result.groups[0].rightRecords, [1, 2, 3]);
  assert.equal(result.groups[0].pairRows, 6);
  assert.deepEqual(result.unmatchedLeftRecords, [3, 4]);
  assert.deepEqual({ left, right, settings }, before);
});

test('minimum refinements can require two fields and replay preserves every old match', () => {
  const left = table([['A', 'S', '红'], ['A', 'L', '蓝'], ['B', 'S', '红']]);
  const right = table([['A', 'S', '红'], ['A', 'S', '蓝'], ['A', 'L', '红'], ['A', 'L', '蓝']]);
  const result = findRefinements(left, right, settings, [{ left: 1, right: 1 }, { left: 2, right: 2 }]);
  assert.equal(result.minimumSize, 2);
  assert.equal(result.testedSubsets, 4);
  assert.equal(result.solutions.length, 1);
  const replay = analyzeJoin(left, right, { ...settings, extra: result.solutions[0].fields });
  assert.equal(replay.summary.matchedLeft, 2);
  assert.equal(replay.summary.ambiguousLeft, 0);
  assert.equal(replay.summary.leftRows, 3);
});

test('losing a match is not a successful refinement even if all ambiguities disappear', () => {
  const left = table([['A', 'X', '红']]);
  const right = table([['A', 'S', '红'], ['A', 'L', '蓝']]);
  const result = findRefinements(left, right, settings, [{ left: 1, right: 1 }]);
  assert.equal(result.minimumSize, null);
  assert.deepEqual(result.fullLostRecords, [1]);
  assert.deepEqual(result.solutions, []);
});

test('all minimum alternatives are returned and full-field duplicates give a concrete obstruction', () => {
  const left = table([['A', 'S', '红']]);
  const right = table([['A', 'S', '红'], ['A', 'L', '蓝']]);
  const candidates = [{ left: 1, right: 1 }, { left: 2, right: 2 }];
  const result = findRefinements(left, right, settings, candidates);
  assert.equal(result.minimumSize, 1);
  assert.deepEqual(result.solutions.map(solution => solution.fields), [[candidates[0]], [candidates[1]]]);
  const obstruction = findRefinements(left, table([right.rows[0], right.rows[0]]), settings, candidates);
  assert.equal(obstruction.minimumSize, null);
  assert.deepEqual(obstruction.unseparableRecords, [1]);
});

test('three distinct two-column refinements preserve repeated left rows without choosing a winner', () => {
  const left = {
    headers: ['key', 'color', 'size', 'batch'],
    rows: [['A', 'red', 'M', 'one'], ['A', 'red', 'M', 'one'], ['B', 'blue', 'S', 'two'], ['Z', 'gray', 'L', 'three']]
  };
  const right = {
    headers: ['key', 'color', 'size', 'batch'],
    rows: [['A', 'red', 'M', 'other'], ['A', 'red', 'L', 'one'], ['A', 'green', 'M', 'one'],
      ['B', 'blue', 'S', 'other'], ['B', 'blue', 'L', 'two'], ['B', 'green', 'S', 'two']]
  };
  const candidates = [{ left: 1, right: 1 }, { left: 2, right: 2 }, { left: 3, right: 3 }];
  const result = findRefinements(left, right, settings, candidates);
  assert.equal(result.baseline.innerRows, 9);
  assert.equal(result.baseline.leftRows, 10);
  assert.equal(result.minimumSize, 2);
  assert.deepEqual(result.solutions.map(solution => solution.fields.map(pair => pair.left)), [[1, 2], [1, 3], [2, 3]]);
  assert.ok(result.solutions.every(solution => solution.summary.matchedLeft === 3 && solution.summary.innerRows === 3));
  const allFields = analyzeJoin(left, right, { ...settings, extra: candidates });
  assert.equal(allFields.summary.matchedLeft, 0);
  assert.deepEqual(result.fullLostRecords, [1, 2, 3]);
  assert.deepEqual(materializeJoin(left, right, { ...settings, extra: result.solutions[0].fields }).rows.map(row => row[0]), ['1', '2', '3', '4']);
});

test('normalization is explicit and tuple serialization has no separator ambiguity', () => {
  const left = table([[' A ', 'x|y', 'z'], ['José', 'x', 'y|z']]);
  const right = table([['A', 'x', 'y|z'], ['José', 'x', 'y|z']]);
  assert.equal(analyzeJoin(left, right, settings).summary.matchedLeft, 0);
  const normalized = { ...settings, normalization: 'trim-nfc' };
  assert.equal(analyzeJoin(left, right, normalized).summary.matchedLeft, 2);
  const refined = analyzeJoin(left, right, { ...normalized, extra: [{ left: 1, right: 1 }, { left: 2, right: 2 }] });
  assert.deepEqual(refined.unmatchedLeftRecords, [1]);
  assert.deepEqual(refined.groups.find(group => group.key[0] === 'José').rawLeftKeys, [['José', 'x', 'y|z']]);
});

test('export retains original strings and source record numbers, caps before expansion', () => {
  const left = table([['001', '=1+1', '红'], ['002', 'S', '蓝']]);
  const right = table([['001', 'S', '红'], ['001', 'L', '蓝']]);
  assert.throws(() => materializeJoin(left, right, settings, { maximumRows: 2 }), /超过/);
  const result = materializeJoin(left, right, settings);
  assert.deepEqual(result.rows.map(row => row.slice(0, 3)), [['1', '1', '001'], ['1', '2', '001'], ['2', '', '002']]);
  assert.equal(result.rows[0][3], '=1+1');
  assert.equal(materializeJoin(left, right, settings, { kind: 'inner' }).rows.length, 2);
  result.rows[0][2] = 'changed';
  assert.equal(left.rows[0][0], '001');
});

test('invalid mappings and oversized searches fail, while an already unambiguous join needs zero fields', () => {
  const left = table([['A', '', '红']]);
  const right = table([['A', '', '红']]);
  assert.equal(findRefinements(left, right, settings, []).minimumSize, 0);
  assert.throws(() => analyzeJoin(left, right, { ...settings, base: { left: 9, right: 0 } }), /存在的列/);
  assert.throws(() => findRefinements(left, right, settings, Array(9).fill({ left: 1, right: 1 })), /八对/);
  assert.throws(() => findRefinements(left, right, settings, [{ left: 0, right: 1 }]), /重复/);
  assert.throws(() => analyzeJoin(left, right, { ...settings, normalization: 'guess' }), /逐字/);
});

test('finite exact search agrees with independent pair enumeration on seeded small tables', () => {
  let seed = 20261224;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const fields = [{ left: 1, right: 1 }, { left: 2, right: 2 }];
  for (let trial = 0; trial < 35; trial += 1) {
    const makeRows = () => Array.from({ length: 5 }, () => Array.from({ length: 3 }, () => ['', 'A', 'B'][Math.floor(random() * 3)]));
    const left = table(makeRows());
    const right = table(makeRows());
    const countMatches = columns => left.rows.map(leftRow => right.rows.filter(rightRow => columns.every(column => leftRow[column] !== '' && leftRow[column] === rightRow[column])).length);
    const baseline = countMatches([0]);
    const feasible = [[], [1], [2], [1, 2]].filter(columns => {
      const counts = countMatches([0, ...columns]);
      return counts.every((count, index) => count <= 1 && (baseline[index] === 0 || count > 0));
    });
    const minimum = feasible.length ? Math.min(...feasible.map(columns => columns.length)) : null;
    const result = findRefinements(left, right, settings, fields);
    assert.equal(result.minimumSize, minimum);
    assert.deepEqual(result.solutions.map(solution => solution.fields.map(pair => pair.left)), feasible.filter(columns => columns.length === minimum));
    const analyzed = analyzeJoin(left, right, settings);
    assert.equal(analyzed.summary.innerRows, baseline.reduce((sum, count) => sum + count, 0));
  }
});
