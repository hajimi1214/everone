import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeWav } from '../public/phaseweave/wav.mjs';

function chunkId(bytes, offset) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

test('encodes RIFF/WAVE headers and preserves every float32 sample without gain changes', () => {
  const values = [-1, -0.75, -0, 0, 2 ** -149, -(2 ** -149), 0.125, 0.5, 1];
  const inputs = [values, new Float32Array(values), new Float64Array(values)];
  for (const samples of inputs) {
    for (const sampleRate of [undefined, 8000, 44100, 96000]) {
      const bytes = encodeWav(samples, sampleRate);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const expectedRate = sampleRate ?? 48000;
      assert.ok(bytes instanceof Uint8Array);
      assert.equal(bytes.byteOffset, 0);
      assert.equal(bytes.byteLength, 44 + samples.length * 4);
      assert.equal(bytes.buffer.byteLength, bytes.byteLength);
      assert.equal(chunkId(bytes, 0), 'RIFF');
      assert.equal(view.getUint32(4, true), bytes.byteLength - 8);
      assert.equal(chunkId(bytes, 8), 'WAVE');
      assert.equal(chunkId(bytes, 12), 'fmt ');
      assert.equal(view.getUint32(16, true), 16);
      assert.equal(view.getUint16(20, true), 3);
      assert.equal(view.getUint16(22, true), 1);
      assert.equal(view.getUint32(24, true), expectedRate);
      assert.equal(view.getUint32(28, true), expectedRate * 4);
      assert.equal(view.getUint16(32, true), 4);
      assert.equal(view.getUint16(34, true), 32);
      assert.equal(chunkId(bytes, 36), 'data');
      assert.equal(view.getUint32(40, true), samples.length * 4);
      for (const [sampleIndex, sample] of samples.entries()) {
        assert.equal(view.getFloat32(44 + sampleIndex * 4, true), sample);
      }
    }
  }
});

test('float64 and ordinary arrays undergo only the required float32 rounding', () => {
  const values = [0.1, -0.3, Number.MIN_VALUE, -Number.MIN_VALUE, 1 - Number.EPSILON, -1 + Number.EPSILON];
  for (const samples of [values, new Float64Array(values)]) {
    const bytes = encodeWav(samples);
    const view = new DataView(bytes.buffer);
    for (const [sampleIndex, sample] of samples.entries()) {
      assert.equal(view.getFloat32(44 + sampleIndex * 4, true), Math.fround(sample));
    }
  }
});

test('encoding leaves inputs unchanged and isolates input, output and subsequent exports', () => {
  const inputs = [
    [0.25, -0, 0.75],
    new Float32Array([1, 0.25, -0, 0.75, -1]).subarray(1, 4),
    new Float64Array([1, 0.25, -0, 0.75, -1]).subarray(1, 4)
  ];
  for (const samples of inputs) {
    const original = Array.from(samples);
    const bytes = encodeWav(samples);
    const snapshot = bytes.slice();
    const secondExport = encodeWav(samples);
    assert.deepEqual(Array.from(samples), original);
    if (ArrayBuffer.isView(samples)) assert.notStrictEqual(bytes.buffer, samples.buffer);
    assert.notStrictEqual(bytes.buffer, secondExport.buffer);
    samples[0] = -0.5;
    assert.deepEqual(bytes, snapshot);
    bytes.fill(0);
    assert.deepEqual(Array.from(samples), [-0.5, -0, 0.75]);
    assert.deepEqual(secondExport, snapshot);
  }
});

test('accepts the maximum sample count and writes both endpoints', () => {
  const samples = new Float32Array(262144);
  samples[0] = -1;
  samples[samples.length - 1] = 1;
  const bytes = encodeWav(samples);
  const view = new DataView(bytes.buffer);
  assert.equal(bytes.byteLength, 44 + 262144 * 4);
  assert.equal(view.getUint32(4, true), bytes.byteLength - 8);
  assert.equal(view.getUint32(40, true), 262144 * 4);
  assert.equal(view.getFloat32(44, true), -1);
  assert.equal(view.getFloat32(bytes.byteLength - 4, true), 1);
});

test('rejects unsupported inputs, empty or oversized samples, invalid values and rates', () => {
  const invalidInputs = [
    undefined, null, 0, '0', {}, { 0: 0, length: 1 },
    { length: Infinity }, { length: 1.5 },
    new Uint8Array([0]), new Int32Array([0]), new DataView(new ArrayBuffer(4)),
    [], new Float32Array(), new Float64Array(), new Array(1),
    new Array(262145), new Float32Array(262145), new Float64Array(262145),
    [NaN], [Infinity], [-Infinity], [1 + Number.EPSILON], [-1 - Number.EPSILON],
    [undefined], [null], ['0'], [true], [0n], [Symbol('sample')],
    new Float32Array([NaN]), new Float32Array([Infinity]), new Float32Array([1.5]),
    new Float64Array([-Infinity]), new Float64Array([-1 - Number.EPSILON]),
    [0, 0.5, NaN]
  ];
  for (const samples of invalidInputs) assert.throws(() => encodeWav(samples));
  const invalidRates = [null, '48000', 48000n, NaN, Infinity, -Infinity, -1, 0, 7999, 96001, 48000.5];
  for (const sampleRate of invalidRates) assert.throws(() => encodeWav([0], sampleRate));
});
