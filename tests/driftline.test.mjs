import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import manifest from '../public/driftline/data.json' with { type: 'json' };
import { parseNetCDF3 } from '../public/driftline/netcdf3.mjs';
import { analyzeProfile, compareProfileSummaries } from '../public/driftline/engine.mjs';

async function readProfile(descriptor) {
  const bytes = new Uint8Array(await readFile(new URL('../public/driftline/data/' + descriptor.file, import.meta.url)));
  assert.equal(bytes.byteLength, descriptor.bytes);
  return parseNetCDF3(bytes);
}

test('reproduces the three archived Driftline profile slices and preserves processing states', async () => {
  const profiles = [];
  for (const descriptor of manifest.profiles) {
    const profile = analyzeProfile(await readProfile(descriptor), descriptor.cycle);
    profiles.push(profile);
    assert.equal(profile.mode, 'D');
    assert.equal(profile.salinityMode, 'D');
    assert.equal(profile.salinityModeSource, 'profile DATA_MODE');
    assert.equal(profile.cycle, descriptor.cycle);
    assert.ok(profile.levelCount >= 161);
    assert.ok(profile.deepLevelCount >= 62);
    assert.equal(profile.levels.length, profile.levelCount);
  }
  assert.deepEqual(profiles.map(profile => profile.eligibleCount), [62, 62, 0]);
  assert.deepEqual(profiles.map(profile => profile.medianAdjustment === null ? null : Number(profile.medianAdjustment.toFixed(6))), [-0.000523, -0.003330, null]);
  assert.deepEqual(profiles.map(profile => profile.adjustedSalinityQCCounts), [{ '1': 62 }, { '1': 62 }, { '4': 63 }]);
  assert.equal(profiles[0].medianAdjustedError.toFixed(3), '0.010');
  assert.equal(profiles[1].medianAdjustedError.toFixed(3), '0.010');
  assert.equal(profiles[2].medianAdjustedError, null);
  const summaries = compareProfileSummaries(profiles);
  assert.equal(summaries[1].changeFromPreviousCycle.toFixed(6), '-0.002808');
  assert.equal(summaries[2].changeFromPreviousCycle, null);
});

test('does not treat rejected salinity or fill values as valid evidence', async () => {
  const profile = analyzeProfile(await readProfile(manifest.profiles[2]), 120);
  assert.ok(profile.levels.every(level => level.psalAdjustedQC === '4' || level.psalAdjustedQC === ''));
  assert.equal(profile.eligibleCount, 0);
  assert.equal(profile.medianAdjustment, null);
  assert.ok(profile.levels.some(level => level.psal === null || level.psalAdjusted === null));
});

test('rejects a changed requested cycle instead of silently selecting another record', async () => {
  await assert.rejects(() => readProfile(manifest.profiles[0]).then(parsed => analyzeProfile(parsed, 50)), /cycle|delayed-mode/i);
});
