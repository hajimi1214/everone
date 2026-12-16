import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { compareResolutions } from '../public/engine/resolution.mjs';
import { cloneScene } from '../public/presets.mjs';
import { validateProject } from '../public/project.mjs';

const sizes = [2, 1, 0.5];

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function withoutCellSize(comparison) {
  const { cellSize: _baselineCellSize, ...baseline } = comparison.baseline;
  const { cellSize: _proposalCellSize, ...proposal } = comparison.proposal;
  return { ...comparison, baseline, proposal };
}

test('each resolution matches a direct fixed-step comparison', () => {
  const scene = cloneScene();
  const result = compareResolutions(scene);
  assert.equal(result.stepMinutes, 30);
  assert.deepEqual(result.entries.map(({ cellSize }) => cellSize), sizes);
  for (const entry of result.entries) {
    assert.deepEqual(entry.comparison, comparePlans(scene, {
      stepMinutes: 30, cellSize: entry.cellSize, grid: false
    }));
  }
  assert.equal(result.phaseCheck.cellSize, 1);
  assert.equal(result.phaseCheck.stepMinutes, 30);
  assert.deepEqual(result.phaseCheck.phaseValues, [0, 0.25, 0.5, 0.75]);
  assert.equal(result.phaseCheck.phaseCount, 16);
  assert.equal(result.phaseCheck.phases.length, 16);
  assert.equal(result.phaseCheck.minimumShadeFraction, null);
});

test('phase check carries the supplied floor and validates the target before calculation', () => {
  const scene = cloneScene();
  const result = compareResolutions(scene, { minimumShadeFraction: 0.05 });
  assert.equal(result.phaseCheck.minimumShadeFraction, 0.05);
  assert.ok(result.phaseCheck.phases.every(phase => phase.minimumShadeFraction !== null
    && typeof phase.meetsFloor === 'boolean'));
  assert.throws(() => compareResolutions(scene, { minimumShadeFraction: 1.01 }), /0 到 1/);
  assert.throws(() => compareResolutions(scene, { minimumShadeFraction: 0.05, cellSize: 1 }), /不支持采样核对选项/);
});

test('one unobstructed occupied zone and polar night are resolution-invariant', () => {
  const scene = cloneScene();
  scene.objects = [];
  scene.zones = [scene.zones[0]];
  const unobstructed = compareResolutions(scene);
  assert.deepEqual(withoutCellSize(unobstructed.entries[1].comparison),
    withoutCellSize(unobstructed.entries[0].comparison));
  assert.deepEqual(withoutCellSize(unobstructed.entries[2].comparison),
    withoutCellSize(unobstructed.entries[0].comparison));

  const polarNight = cloneScene();
  polarNight.site = { ...polarNight.site, latitude: 90, date: '2026-12-21' };
  const night = compareResolutions(polarNight);
  assert.deepEqual(withoutCellSize(night.entries[1].comparison),
    withoutCellSize(night.entries[0].comparison));
  assert.deepEqual(withoutCellSize(night.entries[2].comparison),
    withoutCellSize(night.entries[0].comparison));
});

test('default fair layout changes its least-shaded group across spatial resolutions', () => {
  const scene = cloneScene();
  const fair = optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' });
  const proposalScene = { ...scene, objects: fair.objects };
  const result = compareResolutions(proposalScene);
  const leastId = ({ comparison }) => comparison.proposal.zones.reduce((least, zone) => (
    zone.shadeFraction < least.shadeFraction ? zone : least
  )).id;

  assert.equal(leastId(result.entries[0]), 'bus-queue');
  assert.equal(leastId(result.entries[1]), 'bus-queue');
  assert.equal(leastId(result.entries[2]), 'older-rest');
});

test('validation reports original issue values before analysis and leaves valid inputs unchanged', () => {
  const invalid = cloneScene();
  invalid.zones[0].label = '\u200b';
  const expectedIssues = validateProject(invalid);
  assert.throws(() => compareResolutions(invalid), (error) => {
    assert.deepEqual(error.issues, expectedIssues);
    assert.ok(error.issues.some((issue) => issue.path === 'scene.zones[0].label'
      && issue.raw.includes('\\u200b')));
    return true;
  });

  const scene = freeze(cloneScene());
  const before = structuredClone(scene);
  compareResolutions(scene);
  assert.deepEqual(scene, before);
});
