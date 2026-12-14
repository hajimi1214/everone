import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { validateProject } from '../public/project.mjs';
import { cloneScene, sampleScene } from '../public/presets.mjs';

function asymmetricFixture() {
  return {
    schemaVersion: 1,
    id: 'asymmetric-integration',
    title: '非对称集成测试',
    site: {
      latitude: 31.23,
      longitude: 121.47,
      utcOffset: 8,
      date: '2026-06-21'
    },
    bounds: { width: 36, depth: 24 },
    objects: [
      { id: 'fixed-building', kind: 'building', x: 5, z: 18, width: 8, depth: 10, height: 8, transmission: 0, added: false },
      { id: 'fixed-tree', kind: 'tree', x: 30, z: 19, width: 5, depth: 4, height: 4, transmission: 0.2, added: false },
      { id: 'old-proposal', kind: 'sail', x: 18, z: 12, width: 6, depth: 6, height: 3.5, transmission: 0, added: true }
    ],
    zones: [
      { id: 'many', label: '多数区', color: '#dd8352', x: 27, z: 7, width: 12, depth: 8, people: 24, start: 12, end: 16 },
      { id: 'few', label: '弱势区', color: '#6688aa', x: 8, z: 7, width: 8, depth: 6, people: 2, start: 10, end: 15 },
      { id: 'evening', label: '错峰区', color: '#819d9c', x: 19, z: 20, width: 9, depth: 5, people: 5, start: 15, end: 18 }
    ]
  };
}

function optimizedPair() {
  const scene = asymmetricFixture();
  return {
    total: optimizePlan(scene, { count: 2, kind: 'sail', objective: 'total' }),
    fair: optimizePlan(scene, { count: 2, kind: 'sail', objective: 'fair' })
  };
}

test('asymmetric optimizer fixture satisfies the shared project schema', () => {
  assert.deepEqual(validateProject(asymmetricFixture()), []);
});

test('default comparison has no proposal delta without added facilities', () => {
  const comparison = comparePlans(cloneScene(sampleScene), { grid: false, stepMinutes: 30, cellSize: 2 });

  assert.deepEqual(comparison.proposal, comparison.baseline);
});

test('fair optimization raises the weakest zone above total optimization', () => {
  const { total, fair } = optimizedPair();
  const minimumShade = (result) => Math.min(...result.comparison.proposal.zones.map((zone) => zone.shadeFraction));

  assert.ok(minimumShade(fair) > minimumShade(total));
});

test('total optimization reduces more person-hours than fair optimization', () => {
  const { total, fair } = optimizedPair();

  assert.ok(total.comparison.avoidedPersonHours > fair.comparison.avoidedPersonHours);
});
