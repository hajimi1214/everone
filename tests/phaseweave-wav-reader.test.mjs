import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeWav, extractLoop } from '../public/phaseweave/wav-reader.mjs';
import { encodeWav } from '../public/phaseweave/wav.mjs';

function writeFourCc(view, offset, value) {
  for (let characterIndex = 0; characterIndex < 4; characterIndex += 1) {
    view.setUint8(offset + characterIndex, value.charCodeAt(characterIndex));
  }
}

function makeChunk(chunkId, payload, includePadding = true) {
  const paddedLength = payload.length + (payload.length & 1);
  const chunk = new Uint8Array(8 + payload.length + (includePadding ? paddedLength - payload.length : 0));
  const view = new DataView(chunk.buffer);
  writeFourCc(view, 0, chunkId);
  view.setUint32(4, payload.length, true);
  chunk.set(payload, 8);
  return chunk;
}

function makeFormatChunk({ formatTag = 1, channels = 1, sampleRate = 48000, bitsPerSample = 16, extra = new Uint8Array() } = {}) {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const payload = new Uint8Array(16 + (extra.length ? 2 + extra.length : 0));
  const view = new DataView(payload.buffer);
  view.setUint16(0, formatTag, true);
  view.setUint16(2, channels, true);
  view.setUint32(4, sampleRate, true);
  view.setUint32(8, sampleRate * blockAlign, true);
  view.setUint16(12, blockAlign, true);
  view.setUint16(14, bitsPerSample, true);
  if (extra.length) {
    view.setUint16(16, extra.length, true);
    payload.set(extra, 18);
  }
  return payload;
}

function makeWave(chunks) {
  const payloadSize = chunks.reduce((totalSize, chunk) => totalSize + chunk.length, 4);
  const buffer = new ArrayBuffer(8 + payloadSize);
  const view = new DataView(buffer);
  writeFourCc(view, 0, 'RIFF');
  view.setUint32(4, payloadSize, true);
  writeFourCc(view, 8, 'WAVE');
  let chunkOffset = 12;
  for (const chunk of chunks) {
    new Uint8Array(buffer, chunkOffset, chunk.length).set(chunk);
    chunkOffset += chunk.length;
  }
  return buffer;
}

function encodePcmFrames(frames, { bitsPerSample, channels }) {
  const bytesPerSample = bitsPerSample / 8;
  const data = new Uint8Array(frames.length * channels * bytesPerSample);
  const view = new DataView(data.buffer);
  let sampleOffset = 0;
  for (const frame of frames) {
    for (const sample of frame) {
      const maximumPositive = 2 ** (bitsPerSample - 1) - 1;
      const quantized = Math.round(sample * (sample < 0 ? 2 ** (bitsPerSample - 1) : maximumPositive));
      if (bitsPerSample === 16) {
        view.setInt16(sampleOffset, quantized, true);
      } else if (bitsPerSample === 32) {
        view.setInt32(sampleOffset, quantized, true);
      } else {
        const encodedValue = quantized < 0 ? quantized + 0x1000000 : quantized;
        view.setUint8(sampleOffset, encodedValue & 255);
        view.setUint8(sampleOffset + 1, encodedValue >>> 8 & 255);
        view.setUint8(sampleOffset + 2, encodedValue >>> 16 & 255);
      }
      sampleOffset += bytesPerSample;
    }
  }
  return data;
}

function makePcmWave({ bitsPerSample = 16, channels = 1, frames, sampleRate = 48000, extraChunks = [] }) {
  const data = encodePcmFrames(frames, { bitsPerSample, channels });
  return makeWave([
    ...extraChunks,
    makeChunk('fmt ', makeFormatChunk({ channels, sampleRate, bitsPerSample })),
    makeChunk('data', data)
  ]);
}

function blankFrames(frameCount, channels, sample = 0) {
  return Array.from({ length: frameCount }, () => Array(channels).fill(sample));
}

test('decodes PCM16, PCM24, PCM32 and averaged multichannel frames', () => {
  const sampleFrames = [[-1, 0], [-0.5, 0.25], [0, 0], [0.5, 1], [0.75, -0.25]];
  for (const bitsPerSample of [16, 24, 32]) {
    const wave = makePcmWave({
      bitsPerSample,
      channels: 2,
      frames: [...sampleFrames, ...blankFrames(1019, 2)]
    });
    const decoded = decodeWav(wave);
    assert.equal(decoded.format, `pcm${bitsPerSample}`);
    assert.equal(decoded.sampleRate, 48000);
    assert.equal(decoded.channels, 2);
    assert.equal(decoded.frames, 1024);
    assert.ok(decoded.samples instanceof Float32Array);
    const minimumNegative = -1;
    const maximumPositive = (2 ** (bitsPerSample - 1) - 1) / 2 ** (bitsPerSample - 1);
    const expected = [
      (minimumNegative + 0) / 2,
      (-0.5 + 0.25) / 2,
      0,
      (maximumPositive * 0.5 + maximumPositive) / 2,
      (maximumPositive * 0.75 - maximumPositive * 0.25) / 2
    ];
    for (const [frameIndex, expectedSample] of expected.entries()) {
      assert.ok(Math.abs(decoded.samples[frameIndex] - expectedSample) <= 1 / 2 ** (bitsPerSample - 1));
    }
  }
});

test('decodes float32 values outside unit range and averages up to eight channels', () => {
  const monoData = new Uint8Array(1024 * 4);
  const monoView = new DataView(monoData.buffer);
  monoView.setFloat32(0, -7, true);
  monoView.setFloat32(4, 3.25, true);
  const decoded = decodeWav(makeWave([
    makeChunk('fmt ', makeFormatChunk({ formatTag: 3, sampleRate: 96000, bitsPerSample: 32 })),
    makeChunk('data', monoData)
  ]));
  assert.equal(decoded.format, 'float32');
  assert.equal(decoded.sampleRate, 96000);
  assert.equal(decoded.channels, 1);
  assert.equal(decoded.frames, 1024);
  assert.equal(decoded.samples[0], -7);
  assert.equal(decoded.samples[1], 3.25);

  const multichannelFormat = makeFormatChunk({ formatTag: 3, channels: 8, sampleRate: 8000, bitsPerSample: 32 });
  const multichannelData = new Uint8Array(1024 * 8 * 4);
  const multichannelView = new DataView(multichannelData.buffer);
  for (let frameIndex = 0; frameIndex < 1024; frameIndex += 1) {
    for (let channelIndex = 0; channelIndex < 8; channelIndex += 1) {
      multichannelView.setFloat32((frameIndex * 8 + channelIndex) * 4, channelIndex - 3.5, true);
    }
  }
  const averaged = decodeWav(makeWave([makeChunk('fmt ', multichannelFormat), makeChunk('data', multichannelData)]));
  assert.equal(averaged.channels, 8);
  assert.equal(averaged.samples[0], 0);
  assert.equal(averaged.samples[1023], 0);
});

test('skips arbitrary padded JUNK and LIST blocks', () => {
  const ignoredChunks = [makeChunk('JUNK', new Uint8Array([1])), makeChunk('LIST', new Uint8Array([255, 4, 9]))];
  const dataChunk = makeChunk('data', encodePcmFrames(blankFrames(1024, 1, 0.25), { bitsPerSample: 16, channels: 1 }));
  const decoded = decodeWav(makeWave([...ignoredChunks, makeChunk('fmt ', makeFormatChunk()), dataChunk]));
  assert.equal(decoded.samples.length, 1024);
  assert.equal(decoded.samples[0], 8192 / 32768);
});

test('decoded and extracted samples never share memory with source or each other', () => {
  const source = encodeWav(Float32Array.from({ length: 2048 }, (_unused, frameIndex) => frameIndex / 2048));
  const decoded = decodeWav(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength));
  const extracted = extractLoop(decoded, { startFrame: 512, size: 1024 });
  const reference = decoded.samples.slice(512, 1536);
  assert.notStrictEqual(decoded.samples.buffer, source.buffer);
  assert.notStrictEqual(extracted.buffer, decoded.samples.buffer);
  assert.deepEqual(extracted, reference);
  new Uint8Array(source.buffer).fill(0);
  assert.deepEqual(decoded.samples.slice(512, 1536), reference);
  extracted[0] = -1;
  assert.equal(decoded.samples[512], 0.25);
});

test('extractLoop validates ranges, power-of-two sizes and decoded frame consistency', () => {
  const decoded = { samples: new Float32Array(131072), frames: 131072 };
  for (const size of [1024, 2048, 65536, 131072]) {
    assert.equal(extractLoop(decoded, { size }).length, size);
  }
  assert.throws(() => extractLoop(null), TypeError);
  assert.throws(() => extractLoop({ samples: [], frames: 0 }), TypeError);
  for (const options of [
    { startFrame: -1 }, { startFrame: 0.5 }, { startFrame: NaN },
    { size: 0 }, { size: 512 }, { size: 1536 }, { size: 262144 }, { size: Infinity },
    { startFrame: 1, size: 131072 }, { startFrame: 131073, size: 1024 }
  ]) assert.throws(() => extractLoop(decoded, options));
  assert.throws(() => extractLoop({ samples: new Float32Array(1024), frames: 1023 }));
});

test('rejects unsupported containers, codecs, rates, channels, alignments and frame counts', () => {
  const validFrames = blankFrames(1024, 1);
  const invalidWaves = [
    new Uint8Array(11).buffer,
    new Uint8Array(12).buffer,
    makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array())]),
    makePcmWave({ frames: blankFrames(1023, 1) }),
    makeWave([makeChunk('fmt ', makeFormatChunk({ formatTag: 2 })), makeChunk('data', new Uint8Array(2048))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ formatTag: 0xfffe })), makeChunk('data', new Uint8Array(2048))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ formatTag: 3, bitsPerSample: 64 })), makeChunk('data', new Uint8Array(8192))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ bitsPerSample: 8 })), makeChunk('data', new Uint8Array(1024))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ channels: 9 })), makeChunk('data', new Uint8Array(18432))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ sampleRate: 7999 })), makeChunk('data', new Uint8Array(2048))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ sampleRate: 96001 })), makeChunk('data', new Uint8Array(2048))]),
    makeWave([makeChunk('fmt ', makeFormatChunk({ channels: 2 })), makeChunk('data', new Uint8Array(2049))]),
    makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048)), makeChunk('data', new Uint8Array(2048))]),
    makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('JUNK', new Uint8Array([1]), false)]),
    makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('JUNK', new Uint8Array([1]))]).slice(0, -1),
    makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048))]).slice(0, -1)
  ];
  const incorrectByteRate = makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048))]);
  new DataView(incorrectByteRate).setUint32(28, 1, true);
  invalidWaves.push(incorrectByteRate);
  const incorrectBlockAlign = makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048))]);
  new DataView(incorrectBlockAlign).setUint16(32, 4, true);
  invalidWaves.push(incorrectBlockAlign);
  invalidWaves.push(makeWave([makeChunk('data', new Uint8Array(2048)), makeChunk('fmt ', makeFormatChunk())]));
  const brokenDataSize = makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048))]);
  new DataView(brokenDataSize).setUint32(40, 4096, true);
  invalidWaves.push(brokenDataSize);
  const brokenRiffSize = makeWave([makeChunk('fmt ', makeFormatChunk()), makeChunk('data', new Uint8Array(2048))]);
  new DataView(brokenRiffSize).setUint32(4, 0xffffffff, true);
  invalidWaves.push(brokenRiffSize);
  for (const wave of invalidWaves) assert.throws(() => decodeWav(wave));
  const nonFiniteSamples = new Uint8Array(validFrames.length * 4);
  const nonFiniteView = new DataView(nonFiniteSamples.buffer);
  nonFiniteView.setFloat32(0, NaN, true);
  const nonFiniteWave = makeWave([
    makeChunk('fmt ', makeFormatChunk({ formatTag: 3, bitsPerSample: 32 })),
    makeChunk('data', nonFiniteSamples)
  ]);
  assert.throws(() => decodeWav(nonFiniteWave));
  assert.throws(() => decodeWav(new ArrayBuffer(32 * 1024 * 1024 + 1)));
  assert.throws(() => decodeWav(new Uint8Array(48)));
});

test('decodes files produced by the existing WAV encoder', () => {
  const sourceSamples = Float32Array.from({ length: 4096 }, (_unused, frameIndex) => Math.sin(frameIndex * 0.03125) * 0.8);
  const encoded = encodeWav(sourceSamples, 44100);
  const decoded = decodeWav(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength));
  assert.equal(decoded.format, 'float32');
  assert.equal(decoded.sampleRate, 44100);
  assert.equal(decoded.channels, 1);
  assert.equal(decoded.frames, sourceSamples.length);
  assert.deepEqual(decoded.samples, sourceSamples);
});
