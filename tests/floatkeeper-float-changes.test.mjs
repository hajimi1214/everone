import assert from 'node:assert/strict';
import test from 'node:test';
import {compareFloatChanges} from '../public/floatkeeper/float-changes.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';

function draftLine(cells, axis = 'weft') {
  return {columns: axis === 'weft' ? cells.length : 1, rows: axis === 'warp' ? cells.length : 1, cells: [...cells]};
}

function spanKey(span) {
  return [span.axis, span.line, span.value, span.start, span.length].join(':');
}

function graphOracle(comparison) {
  const nodes = [
    ...comparison.before.violations.map(span => ({side: 'before', span})),
    ...comparison.after.violations.map(span => ({side: 'after', span})),
  ];
  const visited = new Set();
  const entries = [];
  const counts = {resolved: 0, introduced: 0, reshaped: 0, unchanged: 0};
  for (let root = 0; root < nodes.length; root += 1) {
    if (visited.has(root)) continue;
    const queue = [root];
    visited.add(root);
    const before = [];
    const after = [];
    for (let head = 0; head < queue.length; head += 1) {
      const current = nodes[queue[head]];
      (current.side === 'before' ? before : after).push({...current.span});
      for (let candidate = 0; candidate < nodes.length; candidate += 1) {
        const next = nodes[candidate];
        if (visited.has(candidate) || current.side === next.side) continue;
        if (current.span.axis === next.span.axis && current.span.line === next.span.line
          && current.span.value === next.span.value
          && Math.max(current.span.start, next.span.start)
            < Math.min(current.span.start + current.span.length, next.span.start + next.span.length)) {
          visited.add(candidate);
          queue.push(candidate);
        }
      }
    }
    before.sort((left, right) => left.start - right.start);
    after.sort((left, right) => left.start - right.start);
    if (before.length === 1 && after.length === 1 && spanKey(before[0]) === spanKey(after[0])) {
      counts.unchanged += 1;
      continue;
    }
    const kind = before.length === 0 ? 'introduced' : after.length === 0 ? 'resolved' : 'reshaped';
    const {axis, line, value} = nodes[root].span;
    counts[kind] += 1;
    entries.push({kind, axis, line, value, before, after,
      beforePenalty: before.reduce((sum, span) => sum + span.length - comparison.limit, 0),
      afterPenalty: after.reduce((sum, span) => sum + span.length - comparison.limit, 0),
      beforeLongest: Math.max(0, ...before.map(span => span.length)),
      afterLongest: Math.max(0, ...after.map(span => span.length))});
  }
  entries.sort((left, right) => (left.axis === right.axis ? 0 : left.axis === 'warp' ? -1 : 1)
    || left.line - right.line || left.value - right.value
    || (left.before[0] ?? left.after[0]).start - (right.before[0] ?? right.after[0]).start);
  return {entries, counts, beforeCount: comparison.before.violationCount, afterCount: comparison.after.violationCount};
}

function assertConservation(comparison) {
  const {entries, counts} = comparison.floatChanges;
  const afterKeys = new Set(comparison.after.violations.map(spanKey));
  const unchanged = comparison.before.violations.filter(span => afterKeys.has(spanKey(span)));
  assert.equal(unchanged.length, counts.unchanged);
  for (const side of ['before', 'after']) {
    const changed = entries.flatMap(entry => entry[side]);
    const represented = [...changed, ...unchanged].map(spanKey);
    assert.equal(new Set(represented).size, represented.length);
    assert.deepEqual(represented.sort(), comparison[side].violations.map(spanKey).sort());
    assert.equal(changed.length + counts.unchanged, comparison.floatChanges[side + 'Count']);
    assert.equal(entries.reduce((sum, entry) => sum + entry[side + 'Penalty'], 0)
      + unchanged.reduce((sum, span) => sum + span.length - comparison.limit, 0),
    comparison[side].violations.reduce((sum, span) => sum + span.length - comparison.limit, 0));
  }
}

test('拆分和合并按连通分组计数，两个轴和两个面均保留剩余超长段', () => {
  for (const axis of ['warp', 'weft']) {
    for (const value of [0, 1]) {
      const before = draftLine(Array(7).fill(value), axis);
      const after = draftLine([value, value, value, 1 - value, value, value, value], axis);
      const original = {axis, line: 0, start: 0, length: 7, value};
      const fragments = [{...original, length: 3}, {...original, start: 4, length: 3}];
      const split = compareFloatChanges(before, after, 2);
      assert.deepEqual(split.floatChanges, {entries: [{kind: 'reshaped', axis, line: 0, value,
        before: [original], after: fragments, beforePenalty: 5, afterPenalty: 2, beforeLongest: 7, afterLongest: 3}],
      counts: {resolved: 0, introduced: 0, reshaped: 1, unchanged: 0}, beforeCount: 1, afterCount: 2});
      const merged = compareFloatChanges(after, before, 2);
      assert.deepEqual(merged.floatChanges, {entries: [{kind: 'reshaped', axis, line: 0, value,
        before: fragments, after: [original], beforePenalty: 2, afterPenalty: 5, beforeLongest: 3, afterLongest: 7}],
      counts: {resolved: 0, introduced: 0, reshaped: 1, unchanged: 0}, beforeCount: 2, afterCount: 1});
      assert.equal(split.after.valid, false);
      assertConservation(split);
      assertConservation(merged);
    }
  }
});

test('端点相接或分离不匹配，严格阈值以下不入账，相同区间只计 unchanged', () => {
  for (const gap of [0, 1]) {
    const before = draftLine([1, 1, 1, ...Array(3 + gap).fill(0)]);
    const after = draftLine([...Array(3 + gap).fill(0), 1, 1, 1]);
    const result = compareFloatChanges(before, after, 2);
    assert.deepEqual(result.floatChanges.entries.filter(entry => entry.value === 1), [
      {kind: 'resolved', axis: 'weft', line: 0, value: 1,
        before: [{axis: 'weft', line: 0, start: 0, length: 3, value: 1}], after: [],
        beforePenalty: 1, afterPenalty: 0, beforeLongest: 3, afterLongest: 0},
      {kind: 'introduced', axis: 'weft', line: 0, value: 1, before: [],
        after: [{axis: 'weft', line: 0, start: 3 + gap, length: 3, value: 1}],
        beforePenalty: 0, afterPenalty: 1, beforeLongest: 0, afterLongest: 3},
    ]);
    assert.deepEqual(result.floatChanges.counts, gap === 0
      ? {resolved: 2, introduced: 2, reshaped: 0, unchanged: 0}
      : {resolved: 1, introduced: 1, reshaped: 1, unchanged: 0});
    assertConservation(result);
  }
  const before = draftLine([1, 1, 1, 0, 0, 1, 1, 1, 1]);
  const after = draftLine([1, 1, 1, 0, 0, 1, 1, 0, 0]);
  const result = compareFloatChanges(before, after, 2);
  assert.deepEqual(result.floatChanges, {entries: [{kind: 'resolved', axis: 'weft', line: 0, value: 1,
    before: [{axis: 'weft', line: 0, start: 5, length: 4, value: 1}], after: [],
    beforePenalty: 2, afterPenalty: 0, beforeLongest: 4, afterLongest: 0}],
  counts: {resolved: 1, introduced: 0, reshaped: 0, unchanged: 1}, beforeCount: 2, afterCount: 1});
  assert.equal(result.after.valid, false);
  assertConservation(result);
  assert.deepEqual(compareFloatChanges(after, after, 3).floatChanges, {entries: [],
    counts: {resolved: 0, introduced: 0, reshaped: 0, unchanged: 0}, beforeCount: 0, afterCount: 0});
});

test('保留整稿比较和校验，默认返回改行，输入与分析及账内区间互不共享', () => {
  const before = Object.freeze({...draftLine(Array(7).fill(1)), cells: Object.freeze(Array(7).fill(1))});
  const after = draftLine([1, 1, 1, 0, 1, 1, 1]);
  Object.freeze(after.cells);
  Object.freeze(after);
  const snapshot = structuredClone({before, after});
  const result = compareFloatChanges(before, after, 2);
  const {floatChanges, ...comparison} = result;
  assert.deepEqual(comparison, compareWholeDraft(before, after, 2, {includeChangedRows: true}));
  assert.deepEqual(result.changedRowIndices, [0]);
  for (const options of [{}, {includeChangedRows: false}, {periodic: false, includeChangedRows: true}]) {
    Object.freeze(options);
    const {floatChanges: changes, ...base} = compareFloatChanges(before, after, 2, options);
    assert.deepEqual(base, compareWholeDraft(before, after, 2, options));
    assert.deepEqual(changes, floatChanges);
  }
  assert.throws(() => compareFloatChanges(before, after, 2, {periodic: true}), /非周期/u);
  assert.throws(() => compareFloatChanges(before, after, 0, {periodic: true}), /正安全整数/u);
  assert.throws(() => compareFloatChanges(before, after, 2, {periodic: 1}), /必须是布尔值/u);
  assert.throws(() => compareFloatChanges(before, after, 2, {includeChangedRows: 1}), /必须是布尔值/u);
  assert.throws(() => compareFloatChanges(before, after, 2, {unknown: true}), /额外字段/u);
  assert.throws(() => compareFloatChanges(before, {...after, cells: [1, 1, 2, 0, 1, 1, 1]}, 2), /0 或 1/u);
  assert.throws(() => compareFloatChanges(before, draftLine([1, 1]), 2), /行列数必须相同/u);
  floatChanges.entries[0].before[0].start = 99;
  floatChanges.entries[0].after[0].length = 99;
  assert.equal(result.before.violations[0].start, 0);
  assert.equal(result.after.violations[0].length, 3);
  result.before.violations[0].length = 88;
  result.after.violations[1].start = 88;
  assert.equal(floatChanges.entries[0].before[0].length, 7);
  assert.equal(floatChanges.entries[0].after[1].start, 4);
  assert.equal(floatChanges.entries[0].after[1].length, 3);
  assert.deepEqual({before, after}, snapshot);
  assert.equal(compareFloatChanges(before, after, 2).floatChanges.entries[0].before[0].start, 0);
});

test('小型穷举与独立二分图 oracle 一致，每条来源段及其罚分恰好对账一次', () => {
  for (const [columns, rows] of [[3, 2], [6, 1]]) {
    const drafts = Array.from({length: 64}, (_unused, mask) => ({columns, rows,
      cells: Array.from({length: 6}, (_cell, index) => (mask >> index) & 1)}));
    for (const before of drafts) {
      for (const after of drafts) {
        for (const limit of [1, 2]) {
          const result = compareFloatChanges(before, after, limit);
          assert.deepEqual(result.floatChanges, graphOracle(result));
          assertConservation(result);
        }
      }
    }
  }
});

test('512×512 密集浮段按位置扫描归组，保留精确段数', () => {
  const before = {columns: 512, rows: 512, cells: Array.from({length: 512 * 512},
    (_unused, index) => Math.floor((index % 512) / 2) % 2)};
  const after = {...before, cells: before.cells.map((_value, index) => Math.floor(((index % 512) + 1) / 2) % 2)};
  const result = compareFloatChanges(before, after, 1, {includeChangedRows: false});
  assert.deepEqual(result.floatChanges.counts, {resolved: 768, introduced: 256, reshaped: 130560, unchanged: 256});
  assert.equal(result.floatChanges.beforeCount, 131584);
  assert.equal(result.floatChanges.afterCount, 131072);
  assert.equal(result.changedCellCount, 131072);
  assert.equal(result.changedRowCount, 512);
  assert.equal(result.floatChanges.entries.length, 131584);
});
