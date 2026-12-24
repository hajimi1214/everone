import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { analyzeCutoffs, createCutoffReport, cutoffSvg, parseMeasurement } from '../public/cutoff/engine.mjs';
import { measurement } from '../public/cutoff/data.mjs';

const sampleText = await readFile(fileURLToPath(new URL('../public/cutoff/measurement.tsv', import.meta.url)), 'utf8');
const data = parseMeasurement(sampleText);
const interfaceSource = await readFile(fileURLToPath(new URL('../public/cutoff/app.mjs', import.meta.url)), 'utf8');
const pageSource = await readFile(fileURLToPath(new URL('../public/cutoff/index.html', import.meta.url)), 'utf8');

test('licensed source excerpt matches its published MD5, all 758 timestamps and irregular interval evidence', () => {
  const md5 = createHash('md5').update(sampleText).digest('hex');
  assert.equal(md5, '938f8466dc6a1a73799e03ec47bd30c1');
  assert.equal(data.rows.length, 758);
  assert.equal(data.coverage.startMilliseconds, 0);
  assert.equal(data.coverage.endMilliseconds, 11171494);
  assert.equal(data.coverage.minimumVoltage, 1.4999479);
  assert.equal(data.coverage.minimumGapMilliseconds, 2);
  assert.equal(data.coverage.maximumGapMilliseconds, 15000);
  assert.equal(data.coverage.irregularGapCount, 748);
  assert.equal(data.coverage.uniformOneSecondSamples, false);
});

test('two downward cutoffs match independent integrated source capture and bracket actual adjacent samples', () => {
  const analysis = analyzeCutoffs(data, { firstVolts: 2, secondVolts: 1.5 });
  assert.equal(analysis.thresholds.length, 2);
  assert.ok(Math.abs(analysis.thresholds[0].elapsedHours - 2.226735937563575) < 1e-12);
  assert.ok(Math.abs(analysis.thresholds[0].chargeMilliampHours - 24.442488995841654) < 1e-11);
  assert.ok(Math.abs(analysis.thresholds[1].elapsedHours - 3.1031242473288905) < 1e-12);
  assert.ok(Math.abs(analysis.thresholds[1].chargeMilliampHours - 34.07346032618439) < 1e-11);
  for (const threshold of analysis.thresholds) {
    assert.equal(threshold.status, 'interpolated-crossing');
    const previous = data.rows[threshold.bracket.previousPointIndex];
    const next = data.rows[threshold.bracket.nextPointIndex];
    assert.ok(previous.voltageVolts > threshold.cutoffVolts);
    assert.ok(next.voltageVolts <= threshold.cutoffVolts);
    assert.equal(next.timeMilliseconds > previous.timeMilliseconds, true);
  }
  assert.ok(Math.abs(analysis.difference.chargeMilliampHours - 9.630971330342735) < 1e-11);
});

test('real-time unequal-length steps contribute actual segment durations to charge', () => {
  const measured = parseMeasurement('test_time_millisecond\tvoltage_volt\tcurrent_ampere\tcycle_dimensionless\n0\t3\t-0.010\t1\n2000\t2.8\t-0.010\t1\n15000\t2.5\t-0.010\t1');
  const result = analyzeCutoffs(measured, { firstVolts: 2.8, secondVolts: 2.5 });
  assert.deepEqual(result.thresholds.map((threshold) => threshold.elapsedHours), [2 / 3600, 15 / 3600]);
  assert.ok(Math.abs(result.thresholds[1].chargeMilliampHours - 0.041666666666666664) < 1e-14);
  assert.ok(Math.abs(result.difference.chargeMilliampHours - 0.03611111111111111) < 1e-14);
});

test('an exactly measured sample differs from interpolated crossings and an untouched range edge', () => {
  const exact = parseMeasurement('test_time_millisecond\tvoltage_volt\tcurrent_ampere\tcycle_dimensionless\n0\t3\t-0.01\t1\n1000\t2\t-0.01\t1\n2000\t1\t-0.01\t1');
  const result = analyzeCutoffs(exact, { firstVolts: 2, secondVolts: 3 });
  assert.deepEqual(result.thresholds.map((threshold) => threshold.status), ['exact-recorded-point', 'exact-recorded-point']);
  assert.deepEqual(result.thresholds.map((threshold) => threshold.elapsedHours), [0, 1 / 3600]);
  assert.deepEqual(result.difference, { elapsedHours: 1 / 3600, chargeMilliampHours: 0.002777777777777778, comparison: 'lower cutoff minus higher cutoff' });
  assert.match(cutoffSvg(exact, result), /精确实测点 #0/);
});

test('voltage outside measured range and malformed, reordered or unsupported cycles fail closed', () => {
  assert.throws(() => analyzeCutoffs(data, { firstVolts: 1.4, secondVolts: 2 }), /不外推/);
  assert.throws(() => analyzeCutoffs(data, { firstVolts: 3, secondVolts: 2 }), /不外推/);
  assert.throws(() => analyzeCutoffs(data, { firstVolts: NaN, secondVolts: 2 }), /不外推/);
  assert.throws(() => analyzeCutoffs(data, { firstVolts: 2 }), /两个截止/);
  assert.throws(() => parseMeasurement('wrong\n0\t1\t1\t1\n2\t1\t1\t1'), /列/);
  assert.throws(() => parseMeasurement('test_time_millisecond\tvoltage_volt\tcurrent_ampere\tcycle_dimensionless\n1\t2\t-0.01\t1\n1\t1\t-0.01\t1'), /严格递增/);
  assert.throws(() => parseMeasurement('test_time_millisecond\tvoltage_volt\tcurrent_ampere\tcycle_dimensionless\n0\t2\t-0.01\t2\n1\t1\t-0.01\t1'), /第一个循环/);
  assert.throws(() => parseMeasurement('test_time_millisecond\tvoltage_volt\tcurrent_ampere\tcycle_dimensionless\n0\t2\t-0.01\t1\n'), /点数/);
});

test('SVG threshold witnesses name adjacent observed points and bound output geometry', () => {
  const result = analyzeCutoffs(data, { firstVolts: 2, secondVolts: 1.5 });
  const svg = cutoffSvg(data, result);
  assert.match(svg, /<svg xmlns=/);
  assert.match(svg, /点 544 与 545 之间/);
  assert.match(svg, /点 755 与 756 之间/);
  assert.match(svg, /以实测毫秒时戳/);
  assert.throws(() => cutoffSvg(data, result, 399, 430), /超出/);
});

test('user-triggered report preserves the applied thresholds, trace, license, certificate and portable SVG', () => {
  const thresholds = { firstVolts: 2, secondVolts: 1.5 };
  const analysis = analyzeCutoffs(data, thresholds);
  const svg = cutoffSvg(data, analysis);
  const report = createCutoffReport(measurement, data, analysis, thresholds, svg);
  assert.equal(report.work, '截点 / Cutoff');
  assert.deepEqual(report.cutoffVolts, thresholds);
  assert.equal(report.source.license, 'CC BY 4.0');
  assert.equal(report.source.md5, '938f8466dc6a1a73799e03ec47bd30c1');
  assert.equal(report.traceCoverage.pointCount, 758);
  assert.equal(report.analysis.thresholds[1].bracket.nextTimeMilliseconds, 11171492);
  assert.equal(report.curveSvg, svg);
  assert.equal(report.analysis.difference.comparison, 'lower cutoff minus higher cutoff');
  assert.ok(Math.abs(report.analysis.difference.chargeMilliampHours - 9.630971330342735) < 1e-11);
  for (const invalid of [null, {}, { ...thresholds, extra: 1 }, { firstVolts: NaN, secondVolts: 1.5 }]) {
    assert.throws(() => createCutoffReport(measurement, data, analysis, invalid, svg), /两个截止电压/);
  }
  assert.throws(() => createCutoffReport({}, data, analysis, thresholds, svg), /来源标识/);
  assert.throws(() => createCutoffReport(measurement, data, analysis, thresholds, '<img>'), /SVG/);
});

test('runtime reads one packaged same-origin asset and never transmits or automatically persists user thresholds', () => {
  assert.match(interfaceSource, /fetch\('\.\/measurement\.tsv'/);
  assert.doesNotMatch(interfaceSource, /fetch\('https?:|localStorage|sessionStorage|sendBeacon|XMLHttpRequest/);
  assert.match(interfaceSource, /downloadButton\.addEventListener\('click'/);
  assert.match(interfaceSource, /if\s*\(!applied\)\s*return/);
  assert.match(pageSource, /rel="stylesheet" href="\.\/styles\.css"/);
  assert.doesNotMatch(pageSource, /<style[\s>]|<script[^>]+src="https?:|\s+style=/);
  assert.match(pageSource, /CC BY 4\.0/);
  assert.match(pageSource, /不是所有电池的典型曲线/);
});
