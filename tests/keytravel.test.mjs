import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzePath, createPathReport, DATA_SHA256, GF_MM_TO_MJ, validateDataset } from '../public/keytravel/engine.mjs';

const sourceText = await readFile(new URL('../public/keytravel/data.json', import.meta.url), 'utf8');
const raw = JSON.parse(sourceText);
const reference = JSON.parse(await readFile(new URL('../research/keytravel/derive-report.json', import.meta.url), 'utf8'));
const near = (actual, expected, tolerance = 1e-12) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('bundled data matches the replayed research slice and retains all source decimals and attribution', async () => {
  const researchText = await readFile(new URL('../research/keytravel/zealios-v2-65g-downstroke.json', import.meta.url), 'utf8');
  assert.equal(sourceText.replaceAll('\r\n', '\n'), researchText.replaceAll('\r\n', '\n'));
  assert.equal(createHash('sha256').update(sourceText.replaceAll('\r\n', '\n')).digest('hex'), DATA_SHA256);
  const dataset = validateDataset(raw);
  assert.equal(dataset.points.length, 818);
  assert.deepEqual(dataset.domain, { minimumMm: 0, maximumMm: 4.085 });
  assert.equal(dataset.maximumForceGf, 123.21);
  assert.deepEqual(dataset.source, raw.source);
  assert.deepEqual(dataset.selection, raw.selection);
  assert.equal(dataset.license, 'CC-BY-4.0');
  for (const [index, point] of dataset.points.entries()) {
    assert.deepEqual([point.sourceRow, point.rawDisplacementMm, point.rawForceGf], raw.points[index]);
  }
  dataset.source.creator = 'changed';
  dataset.selection.headerCells.F2 = 'changed';
  dataset.points[0].forceGf = 0;
  assert.equal(raw.source.creator, 'bluepylons');
  assert.equal(raw.selection.headerCells.F2, 'X (mm)');
  assert.equal(raw.points[0][2], '0.28');
});

test('default endpoint, previous peak, first witness and work agree with the independently derived exact report', () => {
  const result = analyzePath(raw);
  const example = reference.example;
  assert.equal(result.distanceMm, Number(example.targetDisplacementMm));
  assert.equal(result.capGf, Number(example.forceCapGf));
  assert.equal(result.measuredPrefixCount, example.prefixPointCount);
  for (const [actual, expected] of [[result.endpoint, example.endpoint], [result.measuredPeak, example.prefixPeak],
    [result.firstAboveCap.before, example.firstAboveCapBracket.before], [result.firstAboveCap.after, example.firstAboveCapBracket.after]]) {
    assert.equal(actual.sourceRow, expected.sourceRow);
    assert.equal(actual.displacementMm, Number(expected.displacementMm));
    assert.equal(actual.forceGf, Number(expected.forceGf));
  }
  assert.equal(result.endpoint.measured, true);
  assert.equal(result.endpointWithinCap, true);
  assert.equal(result.sampledPrefixWithinCap, false);
  assert.equal(result.polylinePrefixWithinCap, false);
  assert.equal(result.prefixPeak.measured, true);
  near(result.work.gfMm, Number(example.work.gfMm));
  near(result.work.millijoules, Number(example.work.millijoules));
  assert.equal(result.work.includesInterpolatedEndpoint, false);
});

test('an interpolated endpoint can exceed the cap before the first over-cap measurement has been reached', () => {
  const result = analyzePath(raw, { distanceMm: 0.0025, capGf: 1 });
  assert.equal(result.endpoint.measured, false);
  assert.equal(result.endpoint.sourceRow, null);
  assert.deepEqual(result.endpoint.bracket.map(point => point.sourceRow), [3, 4]);
  near(result.endpoint.forceGf, 1.115);
  assert.equal(result.measuredPrefixCount, 1);
  assert.equal(result.measuredPeak.sourceRow, 3);
  assert.equal(result.prefixPeak.measured, false);
  assert.equal(result.prefixPeak.sourceRow, null);
  assert.equal(result.endpointWithinCap, false);
  assert.equal(result.sampledPrefixWithinCap, true);
  assert.equal(result.polylinePrefixWithinCap, false);
  assert.equal(result.firstAboveCap, null);
  near(result.work.gfMm, 0.0025 * (0.28 + 1.115) / 2);
  assert.equal(result.work.includesInterpolatedEndpoint, true);
});

test('the first reached over-cap record reports its actual source bracket, not an invented crossing', () => {
  const partial = analyzePath(raw, { distanceMm: 0.3775, capGf: 50 });
  assert.equal(partial.sampledPrefixWithinCap, true);
  assert.equal(partial.firstAboveCap, null);
  near(partial.endpoint.forceGf, 49.92);
  const reached = analyzePath(raw, { distanceMm: 0.38, capGf: 50 });
  assert.deepEqual([reached.firstAboveCap.before.sourceRow, reached.firstAboveCap.after.sourceRow], [78, 79]);
  assert.equal(reached.endpoint.sourceRow, 79);
  assert.equal(reached.sampledPrefixWithinCap, false);
  assert.deepEqual(reached.endpoint.bracket.map(point => point.sourceRow), [79, 79]);
});

test('cap equality, zero-distance offset and the last measured point have explicit semantics', () => {
  const start = analyzePath(raw, { distanceMm: 0, capGf: 0.28 });
  assert.equal(start.endpoint.forceGf, 0.28);
  assert.equal(start.sampledPrefixWithinCap, true);
  assert.equal(start.polylinePrefixWithinCap, true);
  assert.equal(start.work.gfMm, 0);
  assert.equal(start.measuredPrefixCount, 1);
  const belowStart = analyzePath(raw, { distanceMm: 0, capGf: 0 });
  assert.equal(belowStart.firstAboveCap.before, null);
  assert.equal(belowStart.firstAboveCap.after.sourceRow, 3);
  const equalPeak = analyzePath(raw, { distanceMm: 2, capGf: 56.23 });
  assert.equal(equalPeak.sampledPrefixWithinCap, true);
  assert.equal(equalPeak.polylinePrefixWithinCap, true);
  const end = analyzePath(raw, { distanceMm: 4.085, capGf: 130 });
  assert.equal(end.endpoint.sourceRow, 820);
  assert.equal(end.endpoint.forceGf, 123.21);
  assert.equal(end.measuredPrefixCount, 818);
  assert.equal(end.sampledPrefixWithinCap, true);
});

test('work is nonnegative, monotone and agrees with a separate direct trapezoid sum', () => {
  let previousWork = -1;
  for (const distanceMm of [0, 0.0025, 0.38, 0.605, 1.337, 2, 3.5, 4.085]) {
    const result = analyzePath(raw, { distanceMm });
    let expected = 0;
    for (let index = 1; index < raw.points.length; index += 1) {
      const before = raw.points[index - 1];
      const after = raw.points[index];
      const start = Number(before[1]);
      const end = Math.min(Number(after[1]), distanceMm);
      if (end <= start) break;
      const finalForce = Number(before[2]) + (Number(after[2]) - Number(before[2])) * (end - start) / (Number(after[1]) - start);
      expected += (end - start) * (Number(before[2]) + finalForce) / 2;
    }
    near(result.work.gfMm, expected);
    near(result.work.millijoules, expected * GF_MM_TO_MJ);
    assert.ok(result.work.gfMm >= previousWork);
    assert.equal(result.work.startMm, 0);
    assert.equal(result.work.endMm, distanceMm);
    previousWork = result.work.gfMm;
  }
});

test('choices reject coercion, extrapolation and nonfinite numbers without changing the dataset', () => {
  const before = JSON.stringify(raw);
  for (const distanceMm of [-0.001, 4.086, NaN, Infinity, '2', null]) {
    assert.throws(() => analyzePath(raw, { distanceMm }));
  }
  for (const capGf of [-0.01, 130.01, NaN, Infinity, '50', null]) {
    assert.throws(() => analyzePath(raw, { capGf }));
  }
  assert.equal(JSON.stringify(raw), before);
});

test('validation rejects missing, reordered or late malformed points and lost attribution instead of repairing them', () => {
  const corruptions = [
    dataset => dataset.points.pop(),
    dataset => { [dataset.points[30], dataset.points[31]] = [dataset.points[31], dataset.points[30]]; },
    dataset => { dataset.points[816][1] = '4.081'; },
    dataset => { dataset.points[816][2] = '-1'; },
    dataset => { dataset.points[816][2] = 'NaN'; },
    dataset => { dataset.points[816][2] = 100; },
    dataset => { dataset.points[0][2] = '0'; },
    dataset => { delete dataset.source.attribution; },
    dataset => { dataset.license = 'MIT'; },
    dataset => { dataset.selection.pointCount = 817; }
  ];
  for (const corrupt of corruptions) {
    const dataset = structuredClone(raw);
    corrupt(dataset);
    const before = JSON.stringify(dataset);
    assert.throws(() => validateDataset(dataset));
    assert.equal(JSON.stringify(dataset), before);
  }
});

test('download reports carry the selected evidence, source and limitations without modifying future readouts', () => {
  const report = createPathReport(raw, { distanceMm: 2.001, capGf: 45 });
  assert.equal(report.format, 'everone-keytravel-readout');
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.datasetId, raw.id);
  assert.equal(report.readout.distanceMm, 2.001);
  assert.equal(report.readout.capGf, 45);
  assert.equal(report.readout.endpoint.measured, false);
  assert.equal(report.dataSha256, DATA_SHA256);
  assert.equal(report.timeAxis.available, false);
  assert.equal(report.license, raw.license);
  assert.deepEqual(report.source, raw.source);
  assert.ok(report.limitations.some(text => text.includes('分段线性')));
  assert.ok(report.limitations.some(text => text.includes('舒适度')));
  const clean = createPathReport(raw);
  report.source.creator = 'changed';
  report.selection.headerCells.F2 = 'changed';
  report.readout.endpoint.forceGf = 0;
  report.readout.measuredPeak.forceGf = 0;
  assert.deepEqual(createPathReport(raw), clean);
  assert.deepEqual(JSON.parse(JSON.stringify(clean)), clean);
});
