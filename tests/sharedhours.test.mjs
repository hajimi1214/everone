import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeWindows, findPeakSwitch } from '../public/sharedhours/engine.mjs';

const SAMPLE_DATE = '2024-07-14';
const COUNT_BASIS = 'available hours only, not a regulatory compliance determination';

function rowsFrom(values, date = SAMPLE_DATE, firstHour = 0) {
  return values.flatMap((value, index) => {
    if (value === null) return [];
    const instant = new Date(Date.parse(date + 'T00:00:00Z') + (firstHour + index) * 3_600_000);
    const rowDate = instant.toISOString().slice(0, 10);
    const hour = instant.getUTCHours();
    return [{ id: rowDate + 'T' + String(hour).padStart(2, '0'), date: rowDate, hour, value: String(value), qualifier: '' }];
  });
}

function integerWindows(records, starts, omitted = []) {
  return starts.map(start => {
    const available = records.filter(record => record.offset >= start && record.offset < start + 8 && !omitted.includes(record.id));
    return {
      start, count: available.length,
      numerator: available.reduce((sum, record) => sum + BigInt(record.units), 0n),
      denominator: BigInt(1000 * available.length)
    };
  });
}

function integerPeaks(windows) {
  return windows.filter(window => window.count >= 6 && windows.every(other => other.count < 6
    || window.numerator * other.denominator >= other.numerator * window.denominator)).map(window => window.start);
}

function integerSwitch(records, starts, maxOmissions) {
  const baseline = integerWindows(records, starts);
  const baselinePeaks = integerPeaks(baseline);
  if (!baselinePeaks.length) return { status: 'no-baseline', minimum: null };
  const candidates = records.filter(record => starts.some(start => record.offset >= start && record.offset < start + 8));
  const choices = [[]];
  if (maxOmissions >= 1) choices.push(...candidates.map(record => [record.id]));
  if (maxOmissions >= 2) {
    for (let firstIndex = 0; firstIndex < candidates.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < candidates.length; secondIndex += 1) {
        choices.push([candidates[firstIndex].id, candidates[secondIndex].id]);
      }
    }
  }
  for (const omitted of choices) {
    const windows = integerWindows(records, starts, omitted);
    const peaks = integerPeaks(windows);
    if (baseline.some((window, index) => window.count >= 6 && windows[index].count < 6)) continue;
    if (peaks.length && peaks.every(start => !baselinePeaks.includes(start))) return { status: 'found', minimum: omitted.length };
  }
  return { status: 'not-found', minimum: null };
}

test('integer and mixed-precision decimal means expose reduced exact fractions', () => {
  const integer = analyzeWindows(rowsFrom([1, 2, 3, 4, 5, 6, 7, 8]), { date: SAMPLE_DATE, starts: [0] });
  assert.deepEqual(integer.windows[0].mean, { value: 4.5, exact: { numerator: '9', denominator: '2' } });
  assert.equal(integer.windows[0].truncatedPpm, '4.500');
  const decimal = analyzeWindows(rowsFrom(['0.1', '0.20', '0.030', '-0.010', '0', '0.34']), { date: SAMPLE_DATE, starts: [0] });
  assert.deepEqual(decimal.windows[0].mean, { value: 0.11, exact: { numerator: '11', denominator: '100' } });
  assert.equal(decimal.countBasedOn, COUNT_BASIS);
  assert.equal(decimal.sampleDate, SAMPLE_DATE);
});

test('six available hours are averaged by six and five produce no mean', () => {
  const rows = rowsFrom(['0.010', null, '0.020', '0.030', null, '0.040', '0.050', '0.060']);
  const result = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [0] });
  const window = result.windows[0];
  assert.equal(window.validCount, 6);
  assert.deepEqual(window.mean.exact, { numerator: '7', denominator: '200' });
  assert.equal(window.mean.value, 0.035);
  assert.deepEqual(window.slots[1], { date: SAMPLE_DATE, hour: 1, id: null, value: null, omitted: false, qualifier: '' });
  const omitted = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [0], omitted: [rows[0].id] });
  assert.equal(omitted.windows[0].validCount, 5);
  assert.equal(omitted.windows[0].mean, null);
  assert.equal(omitted.windows[0].truncatedPpm, null);
  assert.deepEqual(omitted.peakStarts, []);
});

test('omission preserves original decimals and qualifiers while excluding their values', () => {
  const rows = rowsFrom(['0.080', ...Array(7).fill('0.040')]);
  rows[0].qualifier = 'source flag';
  const result = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [0], omitted: [rows[0].id] });
  assert.equal(result.windows[0].validCount, 7);
  assert.deepEqual(result.windows[0].mean.exact, { numerator: '1', denominator: '25' });
  assert.deepEqual(result.windows[0].slots[0], { ...rows[0], omitted: true });
});

test('seven-hour recurring fractions remain exact instead of padding a missing hour', () => {
  const result = analyzeWindows(rowsFrom(['0.001', ...Array(6).fill('0')]), { date: SAMPLE_DATE, starts: [0] });
  assert.equal(result.windows[0].validCount, 7);
  assert.deepEqual(result.windows[0].mean.exact, { numerator: '1', denominator: '7000' });
  assert.equal(result.windows[0].mean.value, 1 / 7000);
  assert.equal(result.windows[0].truncatedPpm, '0.000');
});

test('negative measurements are retained and thousandths truncate toward zero', () => {
  for (const [value, truncated] of [['-0.0019', '-0.001'], ['-0.0009', '0.000'], ['-0.000', '0.000'], ['0.040999', '0.040']]) {
    const result = analyzeWindows(rowsFrom(Array(8).fill(value)), { date: SAMPLE_DATE, starts: [0] });
    assert.equal(result.windows[0].truncatedPpm, truncated);
    assert.equal(result.windows[0].mean.value, Number(value) || 0);
  }
  const negative = analyzeWindows(rowsFrom([...Array(8).fill('-0.002'), ...Array(8).fill('-0.001')]), { date: SAMPLE_DATE, starts: [0, 8] });
  assert.deepEqual(negative.peakStarts, [8]);
});

test('July-style peaks compare untruncated means even when all reference values are .040', () => {
  const rows = rowsFrom(['0.036', '0.042', '0.042', ...Array(7).fill('0.040')], SAMPLE_DATE, 9);
  const result = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [9, 10, 11] });
  assert.deepEqual(result.windows.map(window => window.mean.value), [0.04, 0.0405, 0.04025]);
  assert.deepEqual(result.windows.map(window => window.truncatedPpm), ['0.040', '0.040', '0.040']);
  assert.deepEqual(result.peakStarts, [10]);
  assert.equal(result.peakLabel, '未截断复算峰');
  assert.deepEqual(result.truncatedPeakStarts, [9, 10, 11]);
  assert.deepEqual(result.windows[1].mean.exact, { numerator: '81', denominator: '2000' });
});

test('exact ties and differences smaller than Number precision have distinct peak behavior', () => {
  const tied = analyzeWindows(rowsFrom(Array(9).fill('0.040')), { date: SAMPLE_DATE, starts: [1, 0] });
  assert.deepEqual(tied.peakStarts, [1, 0]);
  const rows = rowsFrom([...Array(8).fill('0.04000000000000000000'), '0.04000000000000000001']);
  const precise = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [0, 1] });
  assert.equal(precise.windows[0].mean.value, precise.windows[1].mean.value);
  assert.deepEqual(precise.peakStarts, [1]);
});

test('UTC calendar slots cross leap days, months and years without local-time conversion', () => {
  for (const [date, following] of [['2024-02-28', '2024-02-29'], ['2024-02-29', '2024-03-01'], ['2024-12-31', '2025-01-01'], ['0099-12-31', '0100-01-01']]) {
    const result = analyzeWindows(rowsFrom(Array(8).fill('0.034'), date, 23), { date, starts: [23] });
    assert.deepEqual(result.windows[0].slots.map(slot => [slot.date, slot.hour]), [
      [date, 23], [following, 0], [following, 1], [following, 2], [following, 3], [following, 4], [following, 5], [following, 6]
    ]);
    assert.equal(result.windows[0].validCount, 8);
  }
  const daylightChange = analyzeWindows(rowsFrom(Array(8).fill('0.034'), '2024-03-10'), { date: '2024-03-10', starts: [0] });
  assert.deepEqual(daylightChange.windows[0].slots.map(slot => slot.hour), [0, 1, 2, 3, 4, 5, 6, 7]);
});

test('46-record two-day coverage leaves midnight missing in the default 17 windows', () => {
  const rows = rowsFrom(Array.from({ length: 48 }, (_, offset) => offset % 24 === 0 ? null : '0.034'));
  const result = analyzeWindows(rows, { date: SAMPLE_DATE });
  assert.equal(rows.length, 46);
  assert.deepEqual(result.windows.map(window => window.start), Array.from({ length: 17 }, (_, index) => index + 7));
  assert.deepEqual(result.windows.map(window => window.validCount), [...Array(10).fill(8), ...Array(7).fill(7)]);
  assert.deepEqual(result.windows.at(-1).slots[1], { date: '2024-07-15', hour: 0, id: null, value: null, omitted: false, qualifier: '' });
  assert.equal(findPeakSwitch(rows, { date: SAMPLE_DATE, maxOmissions: 0 }).candidateIds.length, 23);
});

test('46 EPA-style local-hour slots retain the exact 10:00 peak and the separate rounded tie comparison', () => {
  const values = Array.from({ length: 48 }, (_, offset) => {
    const hour = offset % 24;
    if (hour === 0) return null;
    if (offset >= 19 && offset < 24 || offset > 24 && offset < 31) return '0.030';
    if (hour === 9) return '0.036';
    if (hour === 10 || hour === 11) return '0.042';
    if (hour >= 12 && hour <= 18) return '0.040';
    return '0.030';
  });
  const rows = rowsFrom(values);
  const result = analyzeWindows(rows, { date: SAMPLE_DATE });
  assert.equal(rows.length, 46);
  assert.deepEqual(result.windows.map(window => window.validCount), [...Array(10).fill(8), ...Array(7).fill(7)]);
  assert.equal(result.windows.find(window => window.start === 9).mean.value, 0.04);
  assert.equal(result.windows.find(window => window.start === 10).mean.value, 0.0405);
  assert.equal(result.windows.find(window => window.start === 11).mean.value, 0.04025);
  assert.deepEqual(result.peakStarts, [10]);
  assert.deepEqual(result.truncatedPeakStarts, [9, 10, 11]);
  assert.ok(result.windows.filter(window => result.truncatedPeakStarts.includes(window.start))
    .every(window => window.truncatedPpm === '0.040'));
});

test('one omission finds a strict new peak and its detached witness replays', () => {
  const rows = rowsFrom(['0.080', ...Array(7).fill('0.040'), '0.050']);
  const options = { date: SAMPLE_DATE, starts: [0, 1] };
  const result = findPeakSwitch(rows, options);
  assert.equal(result.status, 'found');
  assert.equal(result.minimumOmissions, 1);
  assert.deepEqual(result.baselinePeakStarts, [0]);
  assert.deepEqual(result.witness.omitted, [rows[0].id]);
  assert.deepEqual(result.witness.peakStarts, [1]);
  assert.equal(result.examined, 2);
  const replay = analyzeWindows(rows, { ...options, omitted: result.witness.omitted });
  assert.deepEqual(result.witness.windows, replay.windows);
  assert.deepEqual(result.witness.peakStarts, replay.peakStarts);
});

test('minimum two-omission witness is preceded by a complete unsuccessful one-omission search', () => {
  const rows = rowsFrom(['0.080', '0.080', ...Array(6).fill('0.040'), ...Array(8).fill('0.044')]);
  const options = { date: SAMPLE_DATE, starts: [0, 8] };
  const bounded = findPeakSwitch(rows, { ...options, maxOmissions: 1 });
  assert.equal(bounded.status, 'not-found');
  assert.equal(bounded.examined, 17);
  const result = findPeakSwitch(rows, options);
  assert.equal(result.status, 'found');
  assert.equal(result.minimumOmissions, 2);
  assert.deepEqual(result.witness.omitted, [rows[0].id, rows[1].id]);
  assert.deepEqual(result.witness.peakStarts, [8]);
  assert.deepEqual(result.witness.windows.map(window => window.validCount), [6, 8]);
  assert.equal(result.examined, 18);
});

test('a tie with any original peak is insufficient for a strict switch', () => {
  const rows = rowsFrom(['0.080', '0.080', ...Array(14).fill('0.040')]);
  const tied = analyzeWindows(rows, { date: SAMPLE_DATE, starts: [0, 8], omitted: [rows[0].id, rows[1].id] });
  assert.deepEqual(tied.peakStarts, [0, 8]);
  const result = findPeakSwitch(rows, { date: SAMPLE_DATE, starts: [0, 8] });
  assert.equal(result.status, 'not-found');
  assert.equal(result.minimumOmissions, null);
  assert.equal(result.witness, null);
  assert.equal(result.examined, 137);
});

test('every original tied peak must leave the peak set', () => {
  const highWindow = ['0.080', '0.080', ...Array(6).fill('0.040')];
  const rows = rowsFrom([...highWindow, ...highWindow, ...Array(8).fill('0.048')]);
  const result = findPeakSwitch(rows, { date: SAMPLE_DATE, starts: [0, 8, 16] });
  assert.deepEqual(result.baselinePeakStarts, [0, 8]);
  assert.equal(result.minimumOmissions, 2);
  assert.deepEqual(result.witness.peakStarts, [16]);
  assert.deepEqual(result.witness.omitted, [rows[0].id, rows[8].id]);
});

test('six- and seven-hour nonpeak windows forbid otherwise successful two-hour removals', () => {
  for (const availableCount of [6, 7, 8]) {
    const middle = Array.from({ length: 6 }, (_, index) => index < availableCount - 2 ? '0' : null);
    const rows = rowsFrom([...Array(6).fill('0.040'), '0.080', '0.080', ...middle, ...Array(8).fill('0.044')]);
    const options = { date: SAMPLE_DATE, starts: [0, 6, 14] };
    const hypothetical = analyzeWindows(rows, { ...options, omitted: [rows[6].id, rows[7].id] });
    assert.deepEqual(hypothetical.peakStarts, [14]);
    assert.equal(hypothetical.windows[1].validCount, availableCount - 2);
    const result = findPeakSwitch(rows, options);
    assert.equal(result.status, availableCount === 8 ? 'found' : 'not-found');
    if (result.witness) assert.ok(result.witness.windows.every(window => window.validCount >= 6));
  }
});

test('complete bounded no-solution proof examines 497 subsets over at most 31 union hours', () => {
  const rows = rowsFrom(Array(48).fill('0.040'));
  const starts = Array.from({ length: 24 }, (_, hour) => hour);
  const result = findPeakSwitch(rows, { date: SAMPLE_DATE, starts });
  assert.equal(result.status, 'not-found');
  assert.equal(result.candidateIds.length, 31);
  assert.equal(result.examined, 1 + 31 + 31 * 30 / 2);
  assert.equal(result.maxOmissions, 2);
  assert.equal(result.countBasedOn, COUNT_BASIS);
  assert.equal(findPeakSwitch(rows, { date: SAMPLE_DATE, starts, maxOmissions: 0 }).examined, 1);
});

test('no baseline is distinct from a finite unsuccessful switch search', () => {
  for (const rows of [[], rowsFrom(Array(5).fill('0.040'))]) {
    const result = findPeakSwitch(rows, { date: SAMPLE_DATE, starts: [0] });
    assert.equal(result.status, 'no-baseline');
    assert.equal(result.minimumOmissions, null);
    assert.deepEqual(result.baselinePeakStarts, []);
    assert.equal(result.witness, null);
    assert.equal(result.examined, 1);
  }
});

test('independent integer fraction enumeration verifies peaks, minimum switches and validity constraints', () => {
  let seed = 20240714;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  const starts = [0, 4, 8];
  for (let trial = 0; trial < 24; trial += 1) {
    const records = Array.from({ length: 16 }, (_, offset) => ({ offset, units: Number(random() % 101) - 5, missing: random() % 11 === 0 }))
      .filter(record => !record.missing).map(record => ({ ...record, id: SAMPLE_DATE + 'T' + String(record.offset).padStart(2, '0') }));
    const rows = records.map(record => ({ id: record.id, date: SAMPLE_DATE, hour: record.offset, value: (record.units / 1000).toFixed(3), qualifier: '' }));
    const expectedWindows = integerWindows(records, starts);
    const actual = analyzeWindows(rows, { date: SAMPLE_DATE, starts });
    assert.deepEqual(actual.peakStarts, integerPeaks(expectedWindows));
    for (let index = 0; index < starts.length; index += 1) {
      assert.equal(actual.windows[index].validCount, expectedWindows[index].count);
      if (expectedWindows[index].count < 6) { assert.equal(actual.windows[index].mean, null); continue; }
      const exact = actual.windows[index].mean.exact;
      assert.equal(BigInt(exact.numerator) * expectedWindows[index].denominator, expectedWindows[index].numerator * BigInt(exact.denominator));
    }
    for (const maxOmissions of [0, 1, 2]) {
      const expected = integerSwitch(records, starts, maxOmissions);
      const result = findPeakSwitch(rows, { date: SAMPLE_DATE, starts, maxOmissions });
      assert.equal(result.status, expected.status);
      assert.equal(result.minimumOmissions, expected.minimum);
      if (!result.witness) continue;
      const replay = analyzeWindows(rows, { date: SAMPLE_DATE, starts, omitted: result.witness.omitted });
      assert.deepEqual(result.witness.windows, replay.windows);
      assert.ok(replay.peakStarts.every(start => !result.baselinePeakStarts.includes(start)));
      assert.ok(replay.windows.every((window, index) => expectedWindows[index].count < 6 || window.validCount >= 6));
    }
  }
});

test('strict validation covers calendar dates, hours, IDs, numeric strings and qualifiers', () => {
  const valid = rowsFrom(['0.034'])[0];
  const invalidRows = [
    { ...valid, date: '2023-02-29' }, { ...valid, date: '2024-04-31' }, { ...valid, date: '2024-13-01' },
    { ...valid, date: '2024-1-01' }, { ...valid, date: '0000-01-01' }, { ...valid, date: null },
    ...[-1, 24, 1.5, '1', NaN].map(hour => ({ ...valid, hour })),
    ...[0.034, null, '', 'NaN', 'Infinity', '1e-3', ' 0.034', '+0.034', '0.034x'].map(value => ({ ...valid, value })),
    { ...valid, qualifier: null }, { ...valid, qualifier: undefined }, { ...valid, id: '' }, { ...valid, id: 1 }, null
  ];
  for (const invalid of invalidRows) assert.throws(() => analyzeWindows([invalid], { date: SAMPLE_DATE, starts: [0] }));
  assert.throws(() => analyzeWindows([valid, { ...valid, id: 'different' }], { date: SAMPLE_DATE, starts: [0] }), /重复/);
  assert.throws(() => analyzeWindows([valid, { ...valid, hour: 1 }], { date: SAMPLE_DATE, starts: [0] }), /唯一/);
  assert.throws(() => analyzeWindows([valid, { ...valid, id: 'outside', date: '2024-02-30' }], { date: SAMPLE_DATE, starts: [0] }));
  for (const date of ['2024-02-30', '2024-07-14T00:00:00Z', null, undefined]) {
    assert.throws(() => analyzeWindows([valid], { date, starts: [0] }));
  }
});

test('work limits and explicit selection errors fail before returning partial results', () => {
  const rows = rowsFrom(Array(49).fill('0.034'));
  assert.throws(() => analyzeWindows(rows, { date: SAMPLE_DATE }), /48/);
  for (const starts of [[], [0, 0], [-1], [24], [1.5], ['7'], Array(1)]) {
    assert.throws(() => analyzeWindows([], { date: SAMPLE_DATE, starts }));
  }
  for (const omitted of [['unknown'], [rows[0].id, rows[0].id], null]) {
    assert.throws(() => analyzeWindows(rows.slice(0, 8), { date: SAMPLE_DATE, starts: [0], omitted }));
  }
  for (const maxOmissions of [-1, 3, 1.5, '2', null, NaN, Infinity]) {
    assert.throws(() => findPeakSwitch([], { date: SAMPLE_DATE, maxOmissions }), /0–2/);
  }
  assert.throws(() => analyzeWindows([], { date: '9999-12-31', starts: [23] }), /日历范围/);
});

test('high-precision decimals stay JSON safe even beyond direct BigInt-to-Number division', () => {
  const value = '0.' + '0'.repeat(399) + '1';
  const result = analyzeWindows(rowsFrom(Array(8).fill(value)), { date: SAMPLE_DATE, starts: [0] });
  assert.equal(result.windows[0].mean.value, 0);
  assert.deepEqual(result.windows[0].mean.exact, { numerator: '1', denominator: '1' + '0'.repeat(400) });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test('results detach overlapping slots, settings, source rows and subsequent calls', () => {
  const rows = Object.freeze(rowsFrom(['0.080', ...Array(7).fill('0.040'), '0.050']).map(Object.freeze));
  const options = Object.freeze({ date: SAMPLE_DATE, starts: Object.freeze([0, 1]), omitted: Object.freeze([]) });
  const result = analyzeWindows(rows, options);
  const before = JSON.stringify(rows);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  result.windows[0].slots[1].value = 'changed';
  result.windows[0].mean.exact.numerator = 'changed';
  result.peakStarts.push(23);
  assert.equal(result.windows[1].slots[0].value, '0.040');
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(analyzeWindows(rows, options).peakStarts, [0]);
  const switched = findPeakSwitch(rows, options);
  assert.deepEqual(JSON.parse(JSON.stringify(switched)), switched);
  switched.witness.omitted.push('changed');
  switched.witness.windows[0].slots[1].qualifier = 'changed';
  assert.equal(switched.witness.windows[1].slots[0].qualifier, '');
  assert.deepEqual(findPeakSwitch(rows, options).witness.omitted, [rows[0].id]);
  assert.equal(JSON.stringify(rows), before);
});
