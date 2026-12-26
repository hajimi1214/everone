import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  parsePcmWav, validateScore, straightScore, renderComparison, summarizeSignal, encodePcm16Wav
} from '../public/otherhand/engine.mjs';

const SAMPLE_RATE = 44100;

test('all sixteen pinned contact records verify their local PCM16 WAVs and one shared 10–70 mm crop', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/otherhand/data.json', import.meta.url), 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.revision, 'b7c2fb70ed2d68219389478660f35c2cd49c69fb');
  assert.equal(manifest.sampleRate, SAMPLE_RATE);
  assert.equal(manifest.records.length, 16);
  const allSelections = new Set();
  const materials = new Map(manifest.materials.map((material) => [material.id, material]));

  for (const record of manifest.records) {
    const base = record.materialId + '_' + record.direction + '_' + record.speed + '_500_' + record.repeat;
    const bytes = new Uint8Array(await readFile(new URL('../public/otherhand/audio/' + base + '.wav', import.meta.url)));
    assert.equal(record.id, base);
    assert.equal(record.path, './audio/' + base + '.wav');
    assert.ok(materials.has(record.materialId));
    assert.ok([0, 90].includes(record.direction));
    assert.ok([20, 60].includes(record.speed));
    assert.ok([0, 1].includes(record.repeat));
    assert.ok(!allSelections.has(base));
    allSelections.add(base);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.sha256);
    const decoded = parsePcmWav(bytes);
    assert.equal(decoded.sampleRate, SAMPLE_RATE);
    assert.equal(decoded.samples.length, record.frames);
    assert.equal(bytes.byteLength, 44 + record.frames * 2);

    const { timeSeconds, position } = record.positionMap;
    assert.equal(timeSeconds.length, position.length);
    assert.ok(position.length >= 2 && position.length <= 4096);
    assert.equal(position[0], 0);
    assert.ok(position.at(-1) >= 7 / 9);
    for (let index = 1; index < position.length; index += 1) {
      assert.ok(timeSeconds[index] > timeSeconds[index - 1]);
      assert.ok(position[index] >= position[index - 1]);
    }
    const crossingTime = (target) => {
      let lowerBound = 0;
      let upperBound = position.length;
      while (lowerBound < upperBound) {
        const middle = Math.floor((lowerBound + upperBound) / 2);
        if (position[middle] < target) lowerBound = middle + 1;
        else upperBound = middle;
      }
      if (position[lowerBound] === target) {
        let plateauStart = lowerBound + 1;
        let plateauEnd = position.length;
        while (plateauStart < plateauEnd) {
          const middle = Math.floor((plateauStart + plateauEnd) / 2);
          if (position[middle] <= target) plateauStart = middle + 1;
          else plateauEnd = middle;
        }
        return (timeSeconds[lowerBound] + timeSeconds[plateauStart - 1]) / 2;
      }
      const prior = lowerBound - 1;
      const fraction = (target - position[prior]) / (position[lowerBound] - position[prior]);
      return timeSeconds[prior] + fraction * (timeSeconds[lowerBound] - timeSeconds[prior]);
    };
    const startSeconds = crossingTime(1 / 9);
    const endSeconds = crossingTime(7 / 9);
    assert.ok(Math.abs(record.cropPreview.startSeconds - startSeconds) <= 1 / SAMPLE_RATE);
    assert.ok(Math.abs(record.cropPreview.endSeconds - endSeconds) <= 1 / SAMPLE_RATE);
    assert.ok(endSeconds > startSeconds && endSeconds < record.frames / SAMPLE_RATE);
  }
  assert.equal(allSelections.size, 16);
});

function assertClose(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function makeChunk(chunkId, payload, padded = true) {
  const bytes = new Uint8Array(8 + payload.length + (padded ? payload.length % 2 : 0));
  const view = new DataView(bytes.buffer);
  for (let characterIndex = 0; characterIndex < 4; characterIndex += 1) {
    bytes[characterIndex] = chunkId.charCodeAt(characterIndex);
  }
  view.setUint32(4, payload.length, true);
  bytes.set(payload, 8);
  return bytes;
}

function makeWave(chunks) {
  const bytes = new Uint8Array(12 + chunks.reduce((size, chunk) => size + chunk.length, 0));
  bytes.set([82, 73, 70, 70], 0);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set([87, 65, 86, 69], 8);
  let chunkOffset = 12;
  for (const chunk of chunks) {
    bytes.set(chunk, chunkOffset);
    chunkOffset += chunk.length;
  }
  return bytes;
}

function pcmChunks(integers = [-32768, -12345, -1, 0, 1, 12345, 32767]) {
  const format = new Uint8Array(16);
  const formatView = new DataView(format.buffer);
  formatView.setUint16(0, 1, true);
  formatView.setUint16(2, 1, true);
  formatView.setUint32(4, SAMPLE_RATE, true);
  formatView.setUint32(8, SAMPLE_RATE * 2, true);
  formatView.setUint16(12, 2, true);
  formatView.setUint16(14, 16, true);
  const data = new Uint8Array(integers.length * 2);
  const dataView = new DataView(data.buffer);
  for (let sampleIndex = 0; sampleIndex < integers.length; sampleIndex += 1) {
    dataView.setInt16(sampleIndex * 2, integers[sampleIndex], true);
  }
  return [makeChunk('fmt ', format), makeChunk('data', data)];
}

function sourceSignal(seconds, valueAt, extraFrames = 0) {
  const frames = seconds * SAMPLE_RATE;
  const startSample = Math.floor(extraFrames / 2);
  const samples = new Float64Array(frames + extraFrames).fill(-0.9);
  for (let sampleIndex = 0; sampleIndex < frames; sampleIndex += 1) {
    samples[startSample + sampleIndex] = valueAt(sampleIndex / (frames - 1), sampleIndex);
  }
  return { sampleRate: SAMPLE_RATE, samples };
}

function straightProgress(source) {
  return {
    timeSeconds: [0, (source.samples.length - 1) / SAMPLE_RATE],
    position: [0, 1]
  };
}

function interpolateMap(map, timeSeconds) {
  let upper = 1;
  while (upper < map.timeSeconds.length - 1 && timeSeconds > map.timeSeconds[upper]) upper += 1;
  const lower = upper - 1;
  const fraction = Math.max(0, Math.min(1,
    (timeSeconds - map.timeSeconds[lower]) / (map.timeSeconds[upper] - map.timeSeconds[lower])));
  return map.position[lower] + fraction * (map.position[upper] - map.position[lower]);
}

function inverseMap(map, position) {
  let upper = 1;
  while (upper < map.position.length - 1 && position > map.position[upper]) upper += 1;
  const lower = upper - 1;
  const fraction = (position - map.position[lower]) / (map.position[upper] - map.position[lower]);
  return map.timeSeconds[lower] + fraction * (map.timeSeconds[upper] - map.timeSeconds[lower]);
}

function sourceWithProgress(map, seconds, valueAtPosition) {
  const sampleCount = seconds * SAMPLE_RATE;
  const samples = Float64Array.from({ length: sampleCount }, (_unused, index) =>
    valueAtPosition(interpolateMap(map, index / SAMPLE_RATE)));
  return { sampleRate: SAMPLE_RATE, samples };
}

function mappedOptions(slow, fast, options = {}) {
  return { slowProgress: straightProgress(slow), fastProgress: straightProgress(fast), ...options };
}

function analyticError(samples, valueAt) {
  let squaredError = 0;
  let count = 0;
  for (let sampleIndex = 441; sampleIndex < samples.length - 441; sampleIndex += 1) {
    squaredError += (samples[sampleIndex] - valueAt(sampleIndex / SAMPLE_RATE)) ** 2;
    count += 1;
  }
  return Math.sqrt(squaredError / count);
}

test('score validation preserves reversals and holds, detaches fields, and rejects invalid scores', () => {
  const input = {
    schemaVersion: 1, duration: 2, extra: 'discard',
    knots: [{ time: 0, position: 1 }, { time: 0.5, position: 0.2 }, { time: 1, position: 0.2 }, { time: 2, position: 0.8 }]
  };
  const snapshot = structuredClone(input);
  const validated = validateScore(input);
  assert.deepEqual(validated, { schemaVersion: 1, duration: 2, knots: input.knots });
  validated.knots[0].position = 0;
  validated.knots.push({ time: 3, position: 0 });
  assert.deepEqual(input, snapshot);
  for (const duration of [1, 2, 3]) {
    assert.deepEqual(straightScore(duration), {
      schemaVersion: 1, duration, knots: [{ time: 0, position: 0 }, { time: duration, position: 1 }]
    });
  }
  assert.deepEqual(straightScore(), straightScore(1));
  const largest = { schemaVersion: 1, duration: 1, knots: Array.from({ length: 128 }, (_unused, index) => ({ time: index / 127, position: index % 2 })) };
  assert.equal(validateScore(largest).knots.length, 128);
  const invalid = [
    null, [], {}, { ...input, schemaVersion: 2 }, { ...input, schemaVersion: '1' },
    ...[0, 4, 1.5, NaN, Infinity, '1'].map(duration => ({ ...input, duration })),
    ...[null, [], [input.knots[0]], new Array(2), [...largest.knots, { time: 1, position: 0 }]].map(knots => ({ ...input, knots })),
    ...[
      [{ time: 0.1, position: 0 }, { time: 2, position: 1 }],
      [{ time: 0, position: 0 }, { time: 1.9, position: 1 }],
      [{ time: 0, position: 0 }, { time: 0, position: 1 }, { time: 2, position: 0 }],
      [{ time: 0, position: 0 }, { time: 1.5, position: 1 }, { time: 1, position: 0 }, { time: 2, position: 1 }],
      [{ time: 0, position: -0.01 }, { time: 2, position: 1 }],
      [{ time: 0, position: 0 }, { time: 2, position: 1.01 }],
      [{ time: 0, position: NaN }, { time: 2, position: 1 }],
      [{ time: 0, position: 0 }, { time: Infinity, position: 1 }],
      [{ time: '0', position: 0 }, { time: 2, position: 1 }],
      [null, { time: 2, position: 1 }]
    ].map(knots => ({ ...input, knots }))
  ];
  for (const score of invalid) assert.throws(() => validateScore(score));
  for (const duration of [null, 0, 4, '1']) assert.throws(() => straightScore(duration));
});

test('PCM16 RIFF parsing and independent WAV export exactly round-trip every signed 16-bit value', () => {
  const integers = Int16Array.from({ length: 65536 }, (_unused, index) => index - 32768);
  const chunks = pcmChunks(integers);
  const wave = makeWave([makeChunk('JUNK', new Uint8Array([19])), ...chunks, makeChunk('LIST', new Uint8Array([1, 2, 3]))]);
  const padded = new Uint8Array(wave.length + 11).fill(255);
  padded.set(wave, 7);
  const input = padded.subarray(7, 7 + wave.length);
  const snapshot = padded.slice();
  const decoded = parsePcmWav(input);
  assert.equal(decoded.sampleRate, SAMPLE_RATE);
  assert.ok(decoded.samples instanceof Float64Array);
  assert.deepEqual(decoded.samples, Float64Array.from(integers, value => value / 32768));
  assert.deepEqual(parsePcmWav(wave.buffer), decoded);
  assert.deepEqual(padded, snapshot);
  assert.notStrictEqual(decoded.samples.buffer, input.buffer);
  const encoded = encodePcm16Wav(decoded.samples);
  assert.ok(encoded instanceof Uint8Array);
  assert.deepEqual(encoded, makeWave(chunks));
  assert.deepEqual(parsePcmWav(encoded).samples, decoded.samples);
  assert.notStrictEqual(encoded.buffer, decoded.samples.buffer);
  assert.deepEqual(parsePcmWav(encodePcm16Wav([0.1, -0.1], 48000)), {
    sampleRate: 48000, samples: new Float64Array([3277 / 32768, -3277 / 32768])
  });
  const secondExport = encodePcm16Wav(decoded.samples);
  encoded.fill(0);
  assert.deepEqual(secondExport, makeWave(chunks));
  input.fill(0);
  assert.equal(decoded.samples[0], -1);
  assert.equal(decoded.samples.at(-1), 32767 / 32768);
  const extendedFormat = new Uint8Array(18);
  extendedFormat.set(chunks[0].subarray(8));
  assert.deepEqual(parsePcmWav(makeWave([makeChunk('fmt ', extendedFormat), chunks[1]])).samples, decoded.samples);
  assert.deepEqual(summarizeSignal([]), { rms: 0, peak: 0 });
  assert.deepEqual(summarizeSignal([-3, 4]), { rms: Math.sqrt(12.5), peak: 4 });
  assert.deepEqual(summarizeSignal(new Float64Array([1e308, -1e308])), { rms: 1e308, peak: 1e308 });
});

test('one shared score follows both nonlinear progress maps through exactly the same position band', () => {
  const slowMap = {
    timeSeconds: [0, 0.3, 1.2, 2, 3], position: [0, 0.12, 0.5, 0.75, 1]
  };
  const fastMap = {
    timeSeconds: [0, 0.25, 0.5, 0.75, 1], position: [0, 0.25, 0.5, 0.75, 1]
  };
  const slowValue = position => 0.1 + 0.8 * position;
  const fastValue = position => 0.2 + 0.4 * position;
  const slow = sourceWithProgress(slowMap, 3, slowValue);
  const fast = sourceWithProgress(fastMap, 1, fastValue);
  const slowSnapshot = slow.samples.slice();
  const fastSnapshot = fast.samples.slice();
  const score = {
    schemaVersion: 1, duration: 2, knots: [
      { time: 0, position: 0 }, { time: 0.25, position: 1 }, { time: 0.5, position: 1 },
      { time: 1, position: 0.25 }, { time: 1.25, position: 0.25 },
      { time: 1.5, position: 0 }, { time: 2, position: 0.75 }
    ]
  };
  const scoreSnapshot = structuredClone(score);
  const rendered = renderComparison(slow, fast, score, {
    slowProgress: slowMap, fastProgress: fastMap
  });
  assert.equal(rendered.sampleRate, SAMPLE_RATE);
  assert.ok(rendered.processed instanceof Float64Array);
  assert.ok(rendered.measured instanceof Float64Array);
  assert.equal(rendered.processed.length, SAMPLE_RATE);
  assert.equal(rendered.measured.length, rendered.processed.length);
  for (const [name, map] of [['slow', slowMap], ['fast', fastMap]]) {
    const expectedStart = inverseMap(map, 1 / 9);
    const expectedEnd = inverseMap(map, 7 / 9);
    assert.deepEqual(rendered.crops[name], {
      sourceStartSample: expectedStart * SAMPLE_RATE,
      sourceEndSample: expectedEnd * SAMPLE_RATE,
      sourceStartSeconds: expectedStart,
      sourceEndSeconds: expectedEnd
    });
  }
  for (const [time, scorePosition] of [[0.125, 1], [0.375, 0.625], [0.5, 0.25], [0.625, 0.25], [0.75, 0], [0.875, 0.375]]) {
    const physicalPosition = 1 / 9 + (2 / 3) * scorePosition;
    const taper = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, time / 0.005, (1 - time) / 0.005));
    assertClose(rendered.processed[Math.round(time * SAMPLE_RATE)], slowValue(physicalPosition) * taper, 1e-4);
    assertClose(rendered.measured[Math.round(time * SAMPLE_RATE)], fastValue(physicalPosition) * taper, 1e-4);
  }
  const midpoint = renderComparison(slow, fast, straightScore(), {
    slowProgress: slowMap, fastProgress: fastMap
  });
  const sharedMidpoint = 1 / 9 + (2 / 3) * 0.5;
  assertClose(midpoint.processed[SAMPLE_RATE / 2], slowValue(sharedMidpoint), 1e-6);
  assertClose(midpoint.measured[SAMPLE_RATE / 2], fastValue(sharedMidpoint), 1e-6);
  const amplified = renderComparison(slow, fast, score, {
    gain: 128, slowProgress: slowMap, fastProgress: fastMap
  });
  for (let sampleIndex = 0; sampleIndex < rendered.processed.length; sampleIndex += 1) {
    assertClose(amplified.processed[sampleIndex], rendered.processed[sampleIndex] * 128);
    assertClose(amplified.measured[sampleIndex], rendered.measured[sampleIndex] * 128);
  }
  assert.ok(amplified.peaks.processed > 63);
  assert.ok(amplified.peaks.measured > 60);
  assert.equal(amplified.peaks.processed, summarizeSignal(amplified.processed).peak);
  assert.equal(amplified.peaks.measured, summarizeSignal(amplified.measured).peak);
  assert.deepEqual(slow.samples, slowSnapshot);
  assert.deepEqual(fast.samples, fastSnapshot);
  assert.deepEqual(score, scoreSnapshot);
  rendered.processed.fill(0);
  assert.notStrictEqual(rendered.processed.buffer, rendered.measured.buffer);
  assert.notStrictEqual(rendered.processed.buffer, slow.samples.buffer);
  assert.deepEqual(slow.samples, slowSnapshot);
  assert.ok(rendered.measured.some(value => value > 0));
});

test('per-position windowed-sinc sampling follows velocity, rejects aliases, and tapers symmetrically', () => {
  const lowTone = position => 0.4 * Math.sin(2 * Math.PI * 120 * position);
  const slowTone = sourceSignal(3, lowTone);
  const fastTone = sourceSignal(1, lowTone);
  const outputTone = position => lowTone(1 / 9 + (2 / 3) * position);
  const tone = renderComparison(slowTone, fastTone, straightScore(), mappedOptions(slowTone, fastTone));
  assert.ok(analyticError(tone.processed, outputTone) < 0.0001);
  assert.ok(analyticError(tone.measured, outputTone) < 0.0001);
  const wanted = position => 0.2 * Math.sin(2 * Math.PI * 240 * position);
  const mixed = sourceSignal(3, (position, sampleIndex) => wanted(position) + 0.6 * Math.sin(2 * Math.PI * 0.25 * sampleIndex));
  const fast = sourceSignal(1, wanted);
  const antialiased = renderComparison(mixed, fast, straightScore(), mappedOptions(mixed, fast));
  const bandTone = position => wanted(1 / 9 + (2 / 3) * position);
  const aliasError = analyticError(antialiased.processed, bandTone);
  assert.ok(aliasError < 0.01, `band-limited source tone error ${aliasError}`);
  assert.ok(analyticError(antialiased.measured, bandTone) < 0.0001);
  const naive = Float64Array.from(antialiased.processed, (_unused, sampleIndex) => {
    const position = sampleIndex / SAMPLE_RATE;
    return bandTone(position) + 0.6 * Math.sin(2 * Math.PI * 0.25 * position * (mixed.samples.length - 1) * 0.75);
  });
  assert.ok(analyticError(naive, bandTone) > 0.4);
  const slowConstant = sourceSignal(3, () => 0.25, 10);
  const fastConstant = sourceSignal(1, () => 0.5, 8);
  const constant = renderComparison(slowConstant, fastConstant, straightScore(3), {
    gain: 0.5, ...mappedOptions(slowConstant, fastConstant)
  });
  assert.equal(constant.processed.length, SAMPLE_RATE);
  for (let sampleIndex = 0; sampleIndex < constant.processed.length; sampleIndex += 1) {
    const taperProgress = Math.min(1, sampleIndex / 220.5, (constant.processed.length - 1 - sampleIndex) / 220.5);
    const envelope = 0.5 - 0.5 * Math.cos(Math.PI * taperProgress);
    assertClose(constant.processed[sampleIndex], 0.125 * envelope);
    assertClose(constant.measured[sampleIndex], 0.25 * envelope);
    assertClose(constant.processed[sampleIndex], constant.processed[constant.processed.length - 1 - sampleIndex]);
  }
  assert.equal(constant.processed[0], 0);
  assert.equal(constant.measured.at(-1), 0);
});

test('malformed WAV, incompatible sources, invalid gains and unrepresentable PCM16 exports are rejected', () => {
  const chunks = pcmChunks();
  const canonical = makeWave(chunks);
  const malformed = [
    new ArrayBuffer(11), new ArrayBuffer(16 * 1024 * 1024 + 1),
    new DataView(canonical.buffer), canonical.subarray(0, canonical.length - 1),
    makeWave([]), makeWave([chunks[0]]), makeWave([chunks[1], chunks[0]]),
    makeWave([chunks[0], chunks[0], chunks[1]]), makeWave([...chunks, chunks[1]]),
    makeWave([chunks[0], makeChunk('data', new Uint8Array([1]))]),
    makeWave([chunks[0], makeChunk('data', new Uint8Array())]),
    makeWave([...chunks, makeChunk('JUNK', new Uint8Array([1]), false)]),
    makeWave([...chunks, new Uint8Array(7)])
  ];
  for (const [offset, value, width] of [
    [0, 0, 4], [8, 0, 4], [4, 0xffffffff, 4], [16, 17, 4], [20, 3, 2],
    [22, 2, 2], [24, 0, 4], [28, 1, 4], [32, 4, 2], [34, 8, 2], [40, 0xffffffff, 4]
  ]) {
    const bytes = canonical.slice();
    const view = new DataView(bytes.buffer);
    if (width === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
    malformed.push(bytes);
  }
  for (const input of malformed) assert.throws(() => parsePcmWav(input));
  const slow = sourceSignal(3, () => 0.1);
  const fast = sourceSignal(1, () => 0.2);
  for (const gain of [0, -1, 128.0001, Infinity, -Infinity, NaN, '1', null]) {
    assert.throws(() => renderComparison(slow, fast, straightScore(), {
      gain, ...mappedOptions(slow, fast)
    }));
  }
  assert.throws(() => renderComparison(slow, fast, straightScore()));
  for (const [badSlow, badFast] of [
    [null, fast], [slow, null], [{ ...slow, sampleRate: 48000 }, fast],
    [slow, { ...fast, sampleRate: 48000 }],
    [{ ...slow, samples: new Float64Array(1) }, fast],
    [{ ...slow, samples: new Int16Array(132300) }, fast]
  ]) assert.throws(() => renderComparison(badSlow, badFast, straightScore(), mappedOptions(badSlow, badFast)));
  slow.samples[0] = NaN;
  assert.throws(() => renderComparison(slow, fast, straightScore(), mappedOptions(slow, fast)));
  const validSlow = sourceSignal(3, () => 0.1);
  const validFast = sourceSignal(1, () => 0.2);
  const slowProgress = straightProgress(validSlow);
  const fastProgress = straightProgress(validFast);
  const malformedMaps = [
    null, {}, { timeSeconds: [0, 3], position: [0] },
    { timeSeconds: [0, NaN, 3], position: [0, 0.5, 1] },
    { timeSeconds: [0, 2, 1, 3], position: [0, 0.5, 0.75, 1] },
    { timeSeconds: [0, 1, 3], position: [0, 0.75, 0.5] },
    { timeSeconds: [0, 1, 3], position: [0, 1.01, 1] },
    { timeSeconds: [0, 1, 2.97], position: [0, 0.5, 1] },
    { timeSeconds: [0.011, 1.511], position: [0, 1] },
    { timeSeconds: [0, 1, 3], position: [0, 0.25, 0.75] }
  ];
  for (const map of malformedMaps) {
    assert.throws(() => renderComparison(validSlow, validFast, straightScore(), {
      slowProgress: map, fastProgress
    }), JSON.stringify(map));
  }
  const plateauMap = {
    timeSeconds: [0, 1.2, 1.8, 3], position: [0, 0.5, 0.5, 1]
  };
  const plateauSlow = sourceWithProgress(plateauMap, 3, position => 0.1 + position);
  const plateauFast = sourceSignal(1, () => 0.25);
  const plateauResult = renderComparison(plateauSlow, plateauFast, straightScore(), {
    slowProgress: plateauMap, fastProgress: straightProgress(plateauFast)
  });
  assertClose(plateauResult.processed[SAMPLE_RATE / 2], 0.1 + (1 / 9 + (2 / 3) * 0.5), 0.001);
  assert.throws(() => renderComparison(validSlow, validFast, straightScore(), {
    slowProgress: { ...slowProgress, position: new Float64Array(slowProgress.position) },
    fastProgress
  }));
  const partialMap = { timeSeconds: [0, 2.94, 3], position: [0, 0.978, 0.978] };
  const partialSlow = sourceWithProgress(partialMap, 3, position => 0.1 + position);
  const partialResult = renderComparison(partialSlow, validFast, straightScore(), {
    slowProgress: partialMap, fastProgress
  });
  assert.ok(partialResult.crops.slow.sourceEndSeconds < 2.94);
  assert.ok(partialResult.crops.slow.sourceEndSeconds > partialResult.crops.slow.sourceStartSeconds);
  for (const input of [null, [], new Int16Array([1]), [NaN], [Infinity], [-Infinity], [1], [-1 - Number.EPSILON], [32767 / 32768 + Number.EPSILON], ['0']]) {
    assert.throws(() => encodePcm16Wav(input));
  }
  for (const rate of [0, -1, 44100.5, Infinity, NaN, '44100', 0x80000000]) {
    assert.throws(() => encodePcm16Wav([0], rate));
  }
  assert.throws(() => summarizeSignal([0, NaN]));
  assert.throws(() => summarizeSignal(new Int16Array([1])));
});
