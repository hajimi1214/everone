import assert from 'node:assert/strict';
import test from 'node:test';
import { DAYS_PER_JULIAN_YEAR, simulateRing } from '../public/oneflash/engine.mjs';
import { createEchoScore } from '../public/oneflash/score.mjs';
import { encodeWav } from '../public/phaseweave/wav.mjs';

function assertClose(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function peak(samples) {
  let maximum = 0;
  for (const sample of samples) {
    assert.ok(Number.isFinite(sample));
    maximum = Math.max(maximum, Math.abs(sample));
  }
  return maximum;
}

function zeroDelayRing(segments = 48) {
  const simulation = simulateRing({ segments });
  for (const point of simulation.points) point.arrivalDelayDays = 0;
  return simulation;
}

function measuredFrequency(samples, sampleRate) {
  const crossings = [];
  for (let index = Math.ceil(0.02 * sampleRate); index < Math.floor(0.14 * sampleRate); index += 1) {
    if (samples[index] <= 0 && samples[index + 1] > 0) {
      crossings.push(index - samples[index] / (samples[index + 1] - samples[index]));
    }
  }
  assert.ok(crossings.length > 20);
  return sampleRate * (crossings.length - 1) / (crossings.at(-1) - crossings[0]);
}

function audioAllocationsDuring(operation) {
  const names = ['Float32Array', 'Float64Array', 'ArrayBuffer'];
  const constructors = names.map(name => globalThis[name]);
  let allocations = 0;
  try {
    for (const [index, name] of names.entries()) {
      globalThis[name] = new Proxy(constructors[index], {
        construct(target, argumentsList, newTarget) {
          allocations += 1;
          return Reflect.construct(target, argumentsList, newTarget);
        }
      });
    }
    operation();
  } finally {
    for (const [index, name] of names.entries()) globalThis[name] = constructors[index];
  }
  return allocations;
}

function assertRejectedBeforeAudio(operation) {
  let returned;
  const allocations = audioAllocationsDuring(() => {
    assert.throws(() => { returned = operation(); });
  });
  assert.equal(returned, undefined);
  assert.equal(allocations, 0);
}

test('face-on arrivals stay simultaneous near two seconds while inclination spreads the same fixed clock', () => {
  const faceOn = simulateRing();
  const faceScore = createEchoScore(faceOn);
  const tilted = simulateRing({ inclinationDeg: 60 });
  const tiltedScore = createEchoScore(tilted);
  const edgeOn = simulateRing({ inclinationDeg: 90 });
  const edgeScore = createEchoScore(edgeOn);
  assert.equal(faceScore.sampleRate, 48000);
  assert.equal(faceScore.secondsPerYear, 4);
  assert.equal(faceScore.events.length, faceOn.points.length);
  assertClose(faceScore.events[0].onsetSeconds, 2, 0.00001);
  assert.ok(faceScore.events.every(event => event.onsetSeconds === faceScore.events[0].onsetSeconds));
  assertClose(tiltedScore.events[24].onsetSeconds, 2 - Math.sqrt(3), 0.00001);
  assertClose(tiltedScore.events[72].onsetSeconds, 2 + Math.sqrt(3), 0.00001);
  assertClose(edgeScore.events[24].onsetSeconds, 0);
  assertClose(edgeScore.events[72].onsetSeconds, 4);
  for (const [simulation, score] of [[faceOn, faceScore], [tilted, tiltedScore], [edgeOn, edgeScore]]) {
    assert.equal(score.durationSeconds, score.samples.length / score.sampleRate);
    for (const event of score.events) {
      assert.equal(event.arrivalDelayDays, simulation.points[event.index].arrivalDelayDays);
      assert.equal(event.onsetSeconds, event.arrivalDelayDays / 365.25 * 4);
    }
  }
  const firstSample = Math.ceil(faceScore.events[0].onsetSeconds * faceScore.sampleRate);
  assert.ok(faceScore.samples.subarray(0, firstSample).every(sample => sample === 0));
  assert.ok(peak(faceScore.samples.subarray(firstSample)) > 0);
});

test('selection and ring extent never renormalize onset times and secondsPerYear only changes the fixed scale', () => {
  const simulation = simulateRing({ inclinationDeg: 90 });
  const selectedIndices = [72, 0, 24];
  const score = createEchoScore(simulation, { selectedIndices });
  const subset = createEchoScore(simulation, { selectedIndices: [72] });
  const faster = createEchoScore(simulation, { selectedIndices, secondsPerYear: 2 });
  assert.deepEqual(score.events.map(event => event.index), selectedIndices);
  assertClose(subset.events[0].onsetSeconds, 4);
  assert.equal(subset.events[0].onsetSeconds, score.events[0].onsetSeconds);
  for (const [eventIndex, event] of score.events.entries()) {
    assert.equal(faster.events[eventIndex].onsetSeconds, event.onsetSeconds / 2);
    assert.equal(faster.events[eventIndex].frequencyHz, event.frequencyHz);
  }
  const smaller = createEchoScore(simulateRing({ radiusLy: 0.25, inclinationDeg: 90 }));
  assertClose(smaller.events[72].onsetSeconds, 2);
});

test('each selected original index has exactly one event and its prescribed pitch, including the 24-index wrap', () => {
  const simulation = simulateRing({ segments: 48, inclinationDeg: 45 });
  const selectedIndices = [47, 0, 23, 24, 7];
  const score = createEchoScore(simulation, { selectedIndices });
  assert.equal(new Set(score.events.map(event => event.index)).size, selectedIndices.length);
  assert.deepEqual(score.events.map(event => event.index), selectedIndices);
  for (const event of score.events) {
    assert.deepEqual(Object.keys(event), ['index', 'arrivalDelayDays', 'onsetSeconds', 'frequencyHz']);
    assert.equal(event.frequencyHz, 220 * 2 ** ((event.index % 24) / 24));
  }
  assert.equal(score.events[1].frequencyHz, 220);
  assert.equal(score.events[1].frequencyHz, score.events[3].frequencyHz);
});

test('the rendered 0.16-second sine notes contain the event pitches and fade to zero at both ends', () => {
  const simulation = zeroDelayRing();
  for (const index of [0, 11, 23, 24, 47]) {
    const score = createEchoScore(simulation, { selectedIndices: [index] });
    assert.equal(score.samples.length, 7680);
    assert.equal(score.durationSeconds, 0.16);
    assert.equal(score.samples[0], 0);
    assert.equal(score.samples.at(-1), 0);
    assertClose(measuredFrequency(score.samples, score.sampleRate), score.events[0].frequencyHz, 0.005);
    for (const sampleIndex of [120, 240, 7559, 7439]) {
      const fadeFraction = Math.min(sampleIndex, score.samples.length - 1 - sampleIndex) / 480;
      assert.ok(Math.abs(score.samples[sampleIndex]) <= 0.12 * fadeFraction + 1e-8);
    }
    assert.ok(peak(score.samples) <= 0.12);
  }
});

test('overlapping notes add at the fixed per-selection amplitude without file normalization', () => {
  const simulation = zeroDelayRing();
  const selectedIndices = [0, 7, 15, 23];
  const mixed = createEchoScore(simulation, { selectedIndices });
  const solos = selectedIndices.map(index => createEchoScore(simulation, { selectedIndices: [index] }));
  for (let sampleIndex = 0; sampleIndex < mixed.samples.length; sampleIndex += 1) {
    let expected = 0;
    let absoluteSum = 0;
    for (const solo of solos) {
      const contribution = solo.samples[sampleIndex] / selectedIndices.length;
      expected += contribution;
      absoluteSum += Math.abs(contribution);
    }
    assert.ok(absoluteSum <= 0.12);
    assertClose(mixed.samples[sampleIndex], expected, 2e-8);
  }
  assert.equal(mixed.peakBound, 0.12);
  assert.ok(peak(mixed.samples) <= mixed.peakBound);
});

test('same-pitch simultaneous notes attain the bounded worst case even at the engine maximum ring size', () => {
  const simulation = zeroDelayRing(512);
  const selectedIndices = Array.from({ length: 22 }, (_unused, index) => index * 24);
  const mixed = createEchoScore(simulation, { selectedIndices });
  const solo = createEchoScore(simulation, { selectedIndices: [0] });
  assert.ok(mixed.events.every(event => event.frequencyHz === 220));
  assertClose(peak(mixed.samples), 0.12, 1e-8);
  assert.ok(peak(mixed.samples) <= mixed.peakBound);
  for (const [index, sample] of mixed.samples.entries()) assertClose(sample, solo.samples[index], 1e-8);
  const allPoints = createEchoScore(simulation);
  assert.equal(allPoints.events.length, 512);
  assert.ok(peak(allPoints.samples) <= allPoints.peakBound);
});

test('nonoverlapping selections retain their reduced amplitude rather than being amplified per export', () => {
  const simulation = zeroDelayRing();
  simulation.points[24].arrivalDelayDays = DAYS_PER_JULIAN_YEAR / 8;
  const solo = createEchoScore(simulation, { selectedIndices: [0] });
  const separated = createEchoScore(simulation, { selectedIndices: [0, 24] });
  assert.equal(separated.events[1].onsetSeconds, 0.5);
  for (const [index, sample] of solo.samples.entries()) {
    assertClose(separated.samples[index], sample / 2, 1e-8);
    assertClose(separated.samples[24000 + index], sample / 2, 1e-8);
  }
  assertClose(peak(separated.samples), peak(solo.samples) / 2, 1e-8);
});

test('explicit empty selections produce only 1024 silent samples with no fabricated event or peak', () => {
  for (const sampleRate of [8000, 48000, 96000]) {
    const score = createEchoScore(simulateRing({ inclinationDeg: 90 }), { selectedIndices: [], sampleRate });
    assert.ok(score.samples instanceof Float32Array);
    assert.equal(score.samples.length, 1024);
    assert.equal(score.durationSeconds, 1024 / sampleRate);
    assert.equal(score.secondsPerYear, 4);
    assert.equal(score.peakBound, 0.12);
    assert.deepEqual(score.events, []);
    assert.ok(score.samples.every(sample => sample === 0));
  }
});

test('the sample ceiling is inclusive and longer fixed-time scores are rejected rather than shortened', () => {
  const simulation = zeroDelayRing(4);
  simulation.points[0].arrivalDelayDays = DAYS_PER_JULIAN_YEAR / 2;
  const secondsPerYear = 2 * (262144 - 7680) / 48000;
  const score = createEchoScore(simulation, { selectedIndices: [0], secondsPerYear });
  assert.equal(score.samples.length, 262144);
  assert.equal(score.durationSeconds, 262144 / 48000);
  assertClose(score.events[0].onsetSeconds, (262144 - 7680) / 48000);
  assert.ok(peak(score.samples) > 0);
  assert.equal(score.samples.at(-1), 0);
  const wav = encodeWav(score.samples, score.sampleRate);
  assert.equal(wav.length, 44 + 4 * 262144);
  assertRejectedBeforeAudio(() => createEchoScore(simulation, {
    selectedIndices: [0], secondsPerYear: 2 * (262144 - 7680 + 1) / 48000
  }));
  assertRejectedBeforeAudio(() => createEchoScore(simulateRing({ inclinationDeg: 90 }), { sampleRate: 96000 }));
});

test('outputs encode as mono float32 WAV at every supported rate boundary without changing the samples', () => {
  const simulation = zeroDelayRing();
  for (const sampleRate of [8000, 11025, 44100, 48000, 96000]) {
    const score = createEchoScore(simulation, { selectedIndices: [3, 29], sampleRate });
    const before = score.samples.slice();
    const bytes = encodeWav(score.samples, score.sampleRate);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...bytes.subarray(8, 12)), 'WAVE');
    assert.equal(view.getUint16(20, true), 3);
    assert.equal(view.getUint16(22, true), 1);
    assert.equal(view.getUint32(24, true), sampleRate);
    assert.equal(view.getUint16(34, true), 32);
    assert.equal(view.getUint32(40, true), score.samples.length * 4);
    assert.equal(bytes.length, 44 + score.samples.length * 4);
    for (const [index, sample] of score.samples.entries()) assert.equal(view.getFloat32(44 + index * 4, true), sample);
    assert.deepEqual(score.samples, before);
  }
});

test('frozen inputs remain unchanged and output samples and events are detached across different calls', () => {
  const simulation = simulateRing({ segments: 8, inclinationDeg: 30 });
  const before = structuredClone(simulation);
  for (const point of simulation.points) Object.freeze(point);
  Object.freeze(simulation.points);
  Object.freeze(simulation.arrival);
  Object.freeze(simulation);
  const selectedIndices = Object.freeze([3, 0, 7]);
  const first = createEchoScore(simulation, { selectedIndices });
  const expected = structuredClone(first);
  const second = createEchoScore(simulation, { selectedIndices });
  assert.notStrictEqual(first.samples.buffer, second.samples.buffer);
  assert.notStrictEqual(first.events, second.events);
  assert.notStrictEqual(first.events[0], second.events[0]);
  first.samples.fill(1);
  first.events[0].frequencyHz = 999;
  first.events.pop();
  const unrelated = createEchoScore(simulateRing({ segments: 12, inclinationDeg: 90 }), {
    selectedIndices: [9, 3], secondsPerYear: 2, sampleRate: 8000
  });
  unrelated.samples.fill(-1);
  unrelated.events[0].onsetSeconds = -1;
  assert.deepEqual(second, expected);
  assert.deepEqual(createEchoScore(simulation, { selectedIndices }), expected);
  assert.deepEqual(simulation, before);
  assert.deepEqual(selectedIndices, [3, 0, 7]);
});

test('later input edits cannot rewrite previously generated events', () => {
  const simulation = simulateRing({ segments: 8 });
  const selectedIndices = [0, 4];
  const score = createEchoScore(simulation, { selectedIndices });
  const expected = structuredClone(score);
  simulation.points[0].arrivalDelayDays = 0;
  simulation.points.length = 0;
  selectedIndices[0] = 7;
  selectedIndices.pop();
  assert.deepEqual(score, expected);
});

test('malformed simulations and nonfinite or negative delays, including unselected points, fail before audio allocation', () => {
  assert.ok(audioAllocationsDuring(() => createEchoScore(simulateRing(), { selectedIndices: [] })) > 0);
  for (const simulation of [undefined, null, false, 1, 'ring', [], {}, { points: null },
    { points: {} }, { points: new Float32Array(4) }, { points: new Array(4) }]) {
    assertRejectedBeforeAudio(() => createEchoScore(simulation));
  }
  for (const badDelay of [NaN, Infinity, -Infinity, -1, undefined, null, '1', true, 1n, Symbol('delay')]) {
    const simulation = simulateRing({ segments: 4 });
    simulation.points[3].arrivalDelayDays = badDelay;
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { selectedIndices: [0] }));
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { selectedIndices: [] }));
  }
  for (const point of [null, undefined, 1, 'point']) {
    const simulation = simulateRing({ segments: 4 });
    simulation.points[3] = point;
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { selectedIndices: [0] }));
  }
});

test('invalid, repeated, sparse and excessive selected indices fail before audio allocation', () => {
  const simulation = simulateRing({ segments: 4 });
  const invalidSelections = [null, 0, 'all', {}, new Set([0]), new Uint32Array([0]),
    [0, 0], [-1], [4], [0.5], [NaN], [Infinity], [-Infinity], ['0'], [true], [null],
    [undefined], [0n], [Symbol('index')], new Array(1), [0, 1, 2, 3, 0], [0, 1, 2, NaN]];
  for (const selectedIndices of invalidSelections) {
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { selectedIndices }));
  }
});

test('invalid scales, incompatible rates and finite overflow are all preflighted before audio allocation', () => {
  const simulation = simulateRing();
  for (const secondsPerYear of [0, -1, NaN, Infinity, -Infinity, null, '4', true, 4n, Symbol('scale')]) {
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { secondsPerYear }));
  }
  for (const sampleRate of [0, -1, 7999, 96001, 48000.5, NaN, Infinity, -Infinity, null, '48000', true, 48000n]) {
    assertRejectedBeforeAudio(() => createEchoScore(simulation, { sampleRate }));
  }
  assertRejectedBeforeAudio(() => createEchoScore(simulation, { secondsPerYear: Number.MAX_VALUE }));
  simulation.points.at(-1).arrivalDelayDays = Number.MAX_VALUE;
  assertRejectedBeforeAudio(() => createEchoScore(simulation));
  assertRejectedBeforeAudio(() => createEchoScore(simulation, { secondsPerYear: Number.MAX_VALUE }));
  assertRejectedBeforeAudio(() => createEchoScore(simulation, null));
});
