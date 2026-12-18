import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareZonePattern } from '../public/engine/zone-pattern.mjs';
import { validateProject } from '../public/project.mjs';

const leftFile = 'zone-pattern-left.json';
const rightFile = 'zone-pattern-right.json';
const fixtureDirectory = '../public/examples/';
const tolerance = 1e-12;

function readFixture(filename) {
  const fixturePath = new URL(`${fixtureDirectory}${filename}`, import.meta.url);
  let contents;
  try {
    contents = readFileSync(fixturePath, 'utf8');
  } catch (error) {
    assert.fail(`${filename} must exist and be readable: ${error.message}`);
  }

  let document;
  try {
    document = JSON.parse(contents);
  } catch (error) {
    assert.fail(`${filename} must contain valid JSON: ${error.message}`);
  }
  assert.ok(document && typeof document === 'object' && !Array.isArray(document), `${filename} must contain a project object`);
  assert.equal(document.format, 'commonshade', `${filename} must use the Commonshade project format`);
  assert.equal(document.formatVersion, 1, `${filename} must use project format version 1`);
  assert.ok(document.scene && typeof document.scene === 'object' && !Array.isArray(document.scene), `${filename} must contain a scene object`);
  return document.scene;
}

function validatedFixture(filename) {
  const scene = readFixture(filename);
  const issues = validateProject(scene);
  assert.deepEqual(issues, [], `${filename} must pass the complete project schema:\n${JSON.stringify(issues, null, 2)}`);
  return scene;
}

function loadPair() {
  return [validatedFixture(leftFile), validatedFixture(rightFile)];
}

function comparePair() {
  const [left, right] = loadPair();
  return {
    left,
    right,
    leftPattern: compareZonePattern(left, 'rest'),
    rightPattern: compareZonePattern(right, 'rest')
  };
}

function assertHours(actualValues, expectedValues, label) {
  const lengthMismatch = actualValues.length !== expectedValues.length;
  const mismatchIndex = lengthMismatch
    ? Math.min(actualValues.length, expectedValues.length)
    : expectedValues.findIndex((expected, index) => (
      !Number.isFinite(actualValues[index]) || Math.abs(actualValues[index] - expected) > tolerance
    ));
  const message = lengthMismatch
    ? `${label}: expected ${expectedValues.length} cells, got ${actualValues.length}`
    : mismatchIndex === -1
      ? `${label}: all cell exposures match`
      : `${label} cell ${mismatchIndex}: expected ${expectedValues[mismatchIndex]}h ±${tolerance}h, got ${actualValues[mismatchIndex]}h`;
  assert.equal(mismatchIndex, -1, message);
}

function areaWeightedMean(cells, field) {
  const area = cells.reduce((sum, cell) => sum + cell.area, 0);
  return cells.reduce((sum, cell) => sum + cell.area * cell[field], 0) / area;
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

test(`${leftFile} passes complete project schema validation`, () => {
  const scene = readFixture(leftFile);
  const issues = validateProject(scene);
  assert.deepEqual(issues, [], `${leftFile} schema issues:\n${JSON.stringify(issues, null, 2)}`);
});

test(`${rightFile} passes complete project schema validation`, () => {
  const scene = readFixture(rightFile);
  const issues = validateProject(scene);
  assert.deepEqual(issues, [], `${rightFile} schema issues:\n${JSON.stringify(issues, null, 2)}`);
});

test('the paired scenes share the same active zone and all non-placement assumptions', () => {
  const [left, right] = loadPair();
  const commonAssumptions = (scene) => ({
    schemaVersion: scene.schemaVersion,
    id: scene.id,
    title: scene.title,
    site: scene.site,
    bounds: scene.bounds,
    objects: scene.objects.map(({ x, ...object }) => object),
    zones: scene.zones
  });

  assert.deepEqual(commonAssumptions(left), commonAssumptions(right));
});

test('the paired examples use opposite sail placements for the same zone geometry', () => {
  const [left, right] = loadPair();
  assert.deepEqual([
    { count: left.objects.length, sailX: left.objects[0]?.x },
    { count: right.objects.length, sailX: right.objects[0]?.x }
  ], [
    { count: 1, sailX: 7 },
    { count: 1, sailX: 13 }
  ]);
});

test('compareZonePattern recognizes the shared rest zone and its half-hour daylight window', () => {
  const { leftPattern, rightPattern } = comparePair();
  const observations = [leftPattern, rightPattern].map(({ status, zoneId, scheduledHours }) => ({
    status,
    zoneId,
    scheduledHours
  }));
  const correct = observations.every(({ status, zoneId, scheduledHours }) => (
    status === 'ready' && zoneId === 'rest' && Math.abs(scheduledHours - 4) <= tolerance
  ));
  assert.ok(correct, `both rest zones must be ready for 4h; got ${JSON.stringify(observations)}`);
});

test('compareZonePattern returns identical clipped cells for the paired rest zones', () => {
  const { leftPattern, rightPattern } = comparePair();
  const cellGeometry = (pattern) => pattern.cells.map(({ x, z, width, depth, area }) => ({
    x, z, width, depth, area
  }));
  const expected = [
    { x: 7, z: 10, width: 2, depth: 2, area: 4 },
    { x: 9, z: 10, width: 2, depth: 2, area: 4 },
    { x: 11, z: 10, width: 2, depth: 2, area: 4 },
    { x: 13, z: 10, width: 2, depth: 2, area: 4 }
  ];

  assert.deepEqual({ left: cellGeometry(leftPattern), right: cellGeometry(rightPattern) }, {
    left: expected,
    right: expected
  });
});

test(`${leftFile} proposal cells have the expected area-weighted mean`, () => {
  const { leftPattern } = comparePair();
  const mean = areaWeightedMean(leftPattern.cells, 'proposalExposureHours');
  assert.ok(Math.abs(mean - 3.25) <= tolerance, `expected 3.25h ±${tolerance}h, got ${mean}h`);
});

test(`${rightFile} proposal cells have the expected area-weighted mean`, () => {
  const { rightPattern } = comparePair();
  const mean = areaWeightedMean(rightPattern.cells, 'proposalExposureHours');
  assert.ok(Math.abs(mean - 3.25) <= tolerance, `expected 3.25h ±${tolerance}h, got ${mean}h`);
});

test('baseline exposure is explicitly preserved for both proposal placements', () => {
  const { leftPattern, rightPattern } = comparePair();
  const baselines = [leftPattern, rightPattern].map((pattern) => ({
    summary: pattern.baseline.exposureHours,
    cells: pattern.cells.map((cell) => cell.baselineExposureHours)
  }));
  const correct = baselines.every(({ summary, cells }) => (
    Math.abs(summary - 4) <= tolerance
    && cells.length === 4
    && cells.every((hours) => Math.abs(hours - 4) <= tolerance)
  ));
  assert.ok(correct, `each baseline must remain 4h in its summary and cells; got ${JSON.stringify(baselines)}`);
});

test(`${leftFile} proposal cell exposures match the expected left-side pattern`, () => {
  const { leftPattern } = comparePair();
  assertHours(leftPattern.cells.map((cell) => cell.proposalExposureHours), [1, 4, 4, 4], leftFile);
});

test(`${rightFile} proposal cell exposures match the reversed right-side pattern`, () => {
  const { rightPattern } = comparePair();
  assertHours(rightPattern.cells.map((cell) => cell.proposalExposureHours), [4, 4, 4, 1], rightFile);
});

test('comparing the example scenes does not mutate either input', () => {
  const [left, right] = loadPair();
  const originalLeft = structuredClone(left);
  const originalRight = structuredClone(right);
  freezeDeep(left);
  freezeDeep(right);

  compareZonePattern(left, 'rest');
  compareZonePattern(right, 'rest');

  assert.deepEqual([left, right], [originalLeft, originalRight], 'both scene inputs must remain unchanged');
});
