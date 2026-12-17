import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans } from '../../public/engine/analysis.mjs';
import { sampleScene, cloneScene } from '../../public/presets.mjs';
import { compareHorizonClipped } from './horizon-analysis.mjs';

function winterScene() {
  const scene = cloneScene(sampleScene);
  scene.site.date = '2026-12-21';
  scene.objects = [];
  scene.zones = [{ ...scene.zones[2], start: 11.125, end: 17.125 }];
  return scene;
}

test('unobstructed winter duration no longer depends on the midpoint bin width', () => {
  const scene = winterScene();
  const original = JSON.stringify(scene);
  const coarse = compareHorizonClipped(scene, { stepMinutes: 30, cellSize: 2 });
  const fine = compareHorizonClipped(scene, { stepMinutes: 0.25, cellSize: 2 });
  const current = comparePlans(scene, { stepMinutes: 30, cellSize: 2, grid: false });
  assert.ok(Math.abs(coarse.zones[0].scheduledDaylightHours - fine.zones[0].scheduledDaylightHours) < 1e-10);
  assert.ok(Math.abs(coarse.proposalPersonHours - fine.proposalPersonHours) < 1e-9);
  assert.ok(Math.abs(current.proposal.zones[0].scheduledHours - coarse.zones[0].scheduledDaylightHours) > 0.1);
  assert.equal(coarse.avoidedPersonHours, 0);
  assert.equal(JSON.stringify(scene), original);
});

test('fully daylight windows retain production metrics at the same sampling', () => {
  const scene = cloneScene(sampleScene);
  const clipped = compareHorizonClipped(scene, { stepMinutes: 30, cellSize: 2 });
  const ordinary = comparePlans(scene, { stepMinutes: 30, cellSize: 2, grid: false });
  assert.ok(Math.abs(clipped.baselinePersonHours - ordinary.baseline.totalPersonHours) < 1e-9);
  assert.ok(Math.abs(clipped.proposalPersonHours - ordinary.proposal.totalPersonHours) < 1e-9);
});

test('paired transmission preserves the nonnegative added-shade invariant', () => {
  const scene = winterScene();
  scene.objects.push({ id: 'sail', kind: 'sail', x: 31, z: 14, width: 8, depth: 5,
    height: 3, transmission: 0.2, added: true });
  const result = compareHorizonClipped(scene, { stepMinutes: 15, cellSize: 2 });
  assert.ok(result.avoidedPersonHours >= 0);
  assert.ok(result.proposalPersonHours <= result.baselinePersonHours);
  assert.ok(result.zones[0].proposalExposureHours <= result.zones[0].scheduledDaylightHours + 1e-10);
});

test('rejects invalid options and excessive work before integration', () => {
  const scene = winterScene();
  for (const options of [null, [], { stepMinutes: 0.1 }, { cellSize: 0 }, { grid: true }]) {
    assert.throws(() => compareHorizonClipped(scene, options));
  }
  const large = winterScene();
  large.bounds = { width: 10000, depth: 10000 };
  large.zones[0] = { ...large.zones[0], x: 5000, z: 5000, width: 9998, depth: 9998 };
  assert.throws(() => compareHorizonClipped(large), /operations|samples/);
});
