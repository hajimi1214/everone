export function referenceSelections(recording) {
  const trim = recording.sampling.rateHz / 2;
  const events = recording.annotations.map((event, index) => ({
    key: 'event-' + index,
    label: event.type + ' · ' + event.onsetSeconds.toFixed(1) + '–' + event.endSeconds.toFixed(1) + ' s',
    type: event.type,
    startSample: event.startSample + trim,
    endSample: event.endSample - trim
  }));
  const ranges = records => records.map(({ startSample, endSample }) => ({ startSample, endSample }));
  return [
    { key: 'rest', label: 'T0 · 全部休息窗口', windows: ranges(events.filter(event => event.type === 'T0')) },
    { key: 'imagery', label: 'T1 + T2 · 全部运动想象窗口', windows: ranges(events.filter(event => event.type === 'T1' || event.type === 'T2')) },
    ...events.map(event => ({ key: event.key, label: event.label, windows: ranges([event]) }))
  ];
}

export function compareReference(recording, key) {
  const selection = referenceSelections(recording).find(record => record.key === key);
  if (!selection) throw new RangeError('未知事件或窗口组。');
  const series = {
    C3: recording.channels.C3.samples,
    C4: recording.channels.C4.samples,
    mean64: recording.referenceMean,
    rerefC3: recording.channels.C3.rereferenced,
    rerefC4: recording.channels.C4.rereferenced,
    bipolarOriginal: recording.bipolar.samples,
    bipolarReref: Float64Array.from(recording.channels.C3.rereferenced, (value, index) => value - recording.channels.C4.rereferenced[index])
  };
  const sampleCount = recording.sampling.sampleCount;
  const statistics = Object.fromEntries(Object.keys(series).map(name => [name, { mean: 0, sumSquaredDeviation: 0, min: Infinity, max: -Infinity }]));
  let count = 0;
  let maximumAbsoluteDifference = 0;
  let previousEnd = -1;
  for (const window of selection.windows) {
    const { startSample, endSample } = window;
    if (!Number.isInteger(startSample) || !Number.isInteger(endSample) || startSample < 0 || endSample > sampleCount || endSample <= startSample || startSample < previousEnd) throw new RangeError('窗口无有效样本、超出记录或互相重叠。');
    previousEnd = endSample;
    for (let index = startSample; index < endSample; index += 1) {
      count += 1;
      for (const [name, samples] of Object.entries(series)) {
        const value = samples[index];
        if (!Number.isFinite(value)) throw new RangeError('选定窗口含非有限采样值。');
        const summary = statistics[name];
        const difference = value - summary.mean;
        summary.mean += difference / count;
        summary.sumSquaredDeviation += difference * (value - summary.mean);
        summary.min = Math.min(summary.min, value);
        summary.max = Math.max(summary.max, value);
      }
      maximumAbsoluteDifference = Math.max(maximumAbsoluteDifference, Math.abs(series.bipolarOriginal[index] - series.bipolarReref[index]));
    }
  }
  if (!count) throw new RangeError('没有可比较的中央窗口。');
  for (const summary of Object.values(statistics)) {
    summary.sd = Math.sqrt(Math.max(0, summary.sumSquaredDeviation / count));
    delete summary.sumSquaredDeviation;
  }
  return {
    key: selection.key,
    label: selection.label,
    windows: selection.windows,
    sampleCount: count,
    durationSeconds: count / recording.sampling.rateHz,
    trimEachEndSeconds: 0.5,
    sdDenominator: 'N',
    statistics,
    invariant: { sampleCount: count, maximumAbsoluteDifference },
    series
  };
}
