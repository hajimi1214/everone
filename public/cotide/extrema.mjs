function finiteNumber(value, label) {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') {
    throw new TypeError(`${label} must be numeric`);
  }
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${label} must be finite`);
  return number;
}

function peakOf(samples, key) {
  let peak = null;
  for (const sample of samples) {
    const value = key === 'residualM'
      ? Number((sample.observedM - sample.predictionM).toFixed(12))
      : sample[key];
    if (!peak || value > peak.valueM) {
      peak = {
        timeUtc: sample.timeUtc,
        valueM: value,
        observedM: sample.observedM,
        predictionM: sample.predictionM,
        sigmaM: sample.sigmaM,
        flags: sample.flags,
        qc: sample.qc
      };
    }
  }
  return peak;
}

export function inspectTideWindow(samples, startUtc, endUtc) {
  if (!Array.isArray(samples) || samples.length < 1 || samples.length > 100_000) {
    throw new TypeError('samples must be a nonempty bounded array');
  }
  const rows = samples.map((sample, index) => {
    if (!sample || typeof sample !== 'object' || Array.isArray(sample)) {
      throw new TypeError(`samples[${index}] must be a record`);
    }
    if (typeof sample.timeUtc !== 'string' || !sample.timeUtc.endsWith('Z')) {
      throw new TypeError(`samples[${index}].timeUtc must be UTC`);
    }
    const time = Date.parse(sample.timeUtc);
    if (!Number.isFinite(time)) throw new TypeError(`samples[${index}].timeUtc must be valid`);
    const row = {
      timeUtc: sample.timeUtc,
      time,
      observedM: finiteNumber(sample.observedM, `samples[${index}].observedM`),
      predictionM: finiteNumber(sample.predictionM, `samples[${index}].predictionM`),
      sigmaM: finiteNumber(sample.sigmaM, `samples[${index}].sigmaM`),
      flags: sample.flags,
      qc: sample.qc
    };
    if (row.sigmaM < 0 || typeof row.flags !== 'string' || !['v', 'p'].includes(row.qc)) {
      throw new TypeError(`samples[${index}] has invalid quality metadata`);
    }
    if (index > 0 && row.time <= Date.parse(samples[index - 1].timeUtc)) {
      throw new TypeError('samples must have strictly increasing UTC timestamps');
    }
    return row;
  });
  if (typeof startUtc !== 'string' || typeof endUtc !== 'string') {
    throw new TypeError('window boundaries must be UTC strings');
  }
  const start = Date.parse(startUtc);
  const end = Date.parse(endUtc);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
    throw new RangeError('window boundaries must be valid and increasing');
  }
  const selected = rows.filter((row) => row.time >= start && row.time <= end);
  if (selected.length === 0) throw new RangeError('window contains no samples');
  const observedPeak = peakOf(selected, 'observedM');
  const predictedPeak = peakOf(selected, 'predictionM');
  const residualPeak = peakOf(selected, 'residualM');
  return {
    startUtc: selected[0].timeUtc,
    endUtc: selected.at(-1).timeUtc,
    sampleCount: selected.length,
    observedPeak,
    predictedPeak,
    residualPeak,
    residualPeakOffsetMinutes: Math.round(
      (Date.parse(residualPeak.timeUtc) - Date.parse(observedPeak.timeUtc)) / 60_000
    )
  };
}
