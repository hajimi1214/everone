import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeProject, SAMPLE, validateProject} from '../public/matchseam/engine.mjs';
import {makeSheet} from '../public/matchseam/sheet.mjs';

function brute(sites, count, divisions) {
  let bestGap = Infinity;
  let bestSquares = Infinity;
  let best;
  function visit(start, chosen) {
    if (chosen.length === count) {
      const gaps = [chosen[0], ...chosen.slice(1).map((tick, index) => tick - chosen[index]), divisions - chosen.at(-1)];
      const maximum = Math.max(...gaps);
      const squares = gaps.reduce((sum, gap) => sum + gap ** 2, 0);
      if (maximum < bestGap || (maximum === bestGap && squares < bestSquares)) {
        bestGap = maximum;
        bestSquares = squares;
        best = chosen;
      }
      return;
    }
    for (let index = start; index <= sites.length - (count - chosen.length); index += 1) {
      visit(index + 1, [...chosen, sites[index]]);
    }
  }
  visit(0, []);
  return {best, bestGap, bestSquares};
}

test('proves both paired center marks fit and independently enumerates the optimum', () => {
  const result = analyzeProject(SAMPLE);
  const sites = result.sites.filter(site => site.admissible).map(site => site.tick);
  const expected = brute(sites, result.project.count, result.project.divisions);
  assert.equal(result.status, 'ready');
  assert.equal(result.commonCount, 15);
  assert.deepEqual(result.selected, expected.best);
  assert.equal(result.maxGap, expected.bestGap);
  assert.equal(result.squaredGapSum, expected.bestSquares);
  assert.equal(result.maxGap * result.lengths[0] / result.project.divisions, 20);
  for (const tick of result.selected) {
    for (const side of [0, 1]) {
      const witness = result.sites[tick - 1].checks[side];
      assert.equal(witness.reason, null);
      assert.ok(witness.margin >= result.project.clearance);
    }
  }
});

test('changing seam orientation reverses paired equal-distance marks', () => {
  const original = analyzeProject(SAMPLE);
  const reverse = analyzeProject({...SAMPLE, reverse: false});
  assert.notDeepEqual(original.selected, reverse.selected);
  for (const tick of original.selected) {
    const first = original.sites[tick - 1].checks[1].point;
    const other = reverse.sites[tick - 1].checks[1].point;
    assert.notDeepEqual(first, other);
    assert.ok(Math.hypot(first[0] - other[0], first[1] - other[1]) > 5);
  }
});

test('refuses unequal seam lengths instead of stretching one outline', () => {
  const unequal = structuredClone(SAMPLE);
  unequal.pieces[1].points[0][0] -= 1;
  const result = analyzeProject(unequal);
  assert.equal(result.status, 'mismatch');
  assert.equal(result.commonCount, undefined);
});

test('keeps a genuine common-clearance shortfall instead of returning a partial pattern', () => {
  const result = analyzeProject({...SAMPLE, offset: 20, clearance: 15, count: 5});
  assert.equal(result.status, 'shortfall');
  assert.ok(result.commonCount < 5);
  assert.equal(result.selected, undefined);
});

test('rejects crossing outlines, invalid edge indices, and unsafe export formats', () => {
  const crossing = structuredClone(SAMPLE);
  crossing.pieces[0].points = [[0, 0], [60, 60], [0, 60], [60, 0]];
  assert.throws(() => validateProject(crossing), /自相交/);
  assert.throws(() => validateProject({...SAMPLE, pieces: [{...SAMPLE.pieces[0], edge: 20}, SAMPLE.pieces[1]]}), /整数/);
  assert.throws(() => makeSheet({...SAMPLE, count: 30}), /可导出/);
  assert.throws(() => validateProject({...SAMPLE, offset: -1}), /内退距离/);
});

test('detaches validated geometry from caller edits', () => {
  const copy = validateProject(SAMPLE);
  copy.pieces[0].points[0][0] = 12;
  assert.equal(SAMPLE.pieces[0].points[0][0], 0);
});

test('upgrades original grid projects without silently dropping continuous-mode decisions', () => {
  const {placement, minimumSpacing, ...legacyFields} = structuredClone(SAMPLE);
  const upgraded = validateProject({...legacyFields, version: 1});
  assert.equal(upgraded.version, 2);
  assert.equal(upgraded.placement, 'grid');
  assert.deepEqual(analyzeProject(upgraded).selected, analyzeProject(SAMPLE).selected);
  assert.throws(() => validateProject({...legacyFields, version: 1, placement: 'continuous'}), /版本 2/);
  const continuous = {...SAMPLE, placement: 'continuous', minimumSpacing: 4.5};
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(continuous))), continuous);
  assert.equal(placement, 'grid');
  assert.equal(minimumSpacing, 3);
});

test('continuous SVG exports actual computed paired points, not nearby grid points', () => {
  const project = {...SAMPLE, placement: 'continuous'};
  const result = analyzeProject(project);
  const output = makeSheet(project);
  assert.equal((output.match(/data-distance-mm=/g) ?? []).length, project.count * 2);
  for (const mark of result.marks) {
    assert.ok(output.includes('data-distance-mm="' + Number(mark.position.toFixed(9)) + '"'));
  }
  assert.match(output, /Placement: continuous/);
});

test('beats the center-first greedy rule on the smallest useful paired-square witness', () => {
  const square = [[0, 0], [6, 0], [6, 6], [0, 6]];
  const result = analyzeProject({
    ...SAMPLE,
    pieces: [{edge: 0, points: square}, {edge: 0, points: square}],
    offset: 2, clearance: 2, divisions: 6, count: 2,
  });
  const ticks = result.sites.filter(site => site.admissible).map(site => site.tick);
  const exact = brute(ticks, 2, 6);
  assert.deepEqual(ticks, [2, 3, 4]);
  assert.deepEqual(exact.best, [2, 4]);
  assert.equal(exact.bestGap, 2);
  const eagerCenter = [2, 3, 4].map(tick => ({tick, gap: Math.max(tick, 6 - tick)}))
    .reduce((best, next) => next.gap < best.gap ? next : best);
  assert.equal(eagerCenter.tick, 3);
  assert.deepEqual([2, 4].map(tick => Math.max(3, tick - 3, 6 - tick)), [4, 3]);
});
