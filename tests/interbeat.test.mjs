import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeRecord, buildEventWitness, decode212, parseAnnotations, parseHeader, summarizeMode } from '../public/interbeat/engine.mjs';

const root = new URL('../public/interbeat/data/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('../public/interbeat/data.json', import.meta.url), 'utf8'));
const headerBytes = await readFile(new URL('100.hea', root));
const signalBytes = await readFile(new URL('100.dat', root));
const annotationBytes = await readFile(new URL('100.atr', root));
const headerText = headerBytes.toString('utf8');
const toArrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const result = analyzeRecord(headerText, toArrayBuffer(signalBytes), toArrayBuffer(annotationBytes));

function close(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function annotationWord(type, value) {
  return [value % 256, type * 4 + Math.floor(value / 256)];
}

function referenceBeats() {
  const beats = [];
  let sample = 0;
  for (let offset = 0; offset < annotationBytes.length; offset += 2) {
    const word = annotationBytes[offset] + annotationBytes[offset + 1] * 256;
    if (word === 0) break;
    const type = Math.floor(word / 1024);
    if (type === 63) {
      const length = word % 1024;
      offset += length + length % 2;
    } else if (type === 61) {
      continue;
    } else {
      assert.ok([1, 5, 8, 28].includes(type));
      sample += word % 1024;
      if (sample < 300 * 360 && type !== 28) beats.push({ sample, type });
    }
  }
  return beats;
}

function referenceStatistics(beats, normalOnly) {
  const frameIntervals = [];
  const squaredFrameDifferences = [];
  for (let index = 1; index < beats.length; index += 1) {
    const left = beats[index - 1];
    const right = beats[index];
    if (!normalOnly || left.type === 1 && right.type === 1) frameIntervals.push(right.sample - left.sample);
    if (index < 2) continue;
    const previous = beats[index - 2];
    if (!normalOnly || previous.type === 1 && left.type === 1 && right.type === 1) {
      squaredFrameDifferences.push((right.sample - 2 * left.sample + previous.sample) ** 2);
    }
  }
  const count = frameIntervals.length;
  const sum = frameIntervals.reduce((total, frames) => total + frames, 0);
  const sumSquares = frameIntervals.reduce((total, frames) => total + frames ** 2, 0);
  const millisecondsPerFrame = 1000 / 360;
  return {
    intervalCount: count,
    meanRR: sum / count * millisecondsPerFrame,
    sdnn: Math.sqrt((sumSquares - sum ** 2 / count) / (count - 1)) * millisecondsPerFrame,
    rmssd: Math.sqrt(squaredFrameDifferences.reduce((total, squared) => total + squared, 0) / squaredFrameDifferences.length) * millisecondsPerFrame,
    consecutiveDifferenceCount: squaredFrameDifferences.length
  };
}

test('record 100 archives match the checked source manifest', () => {
  assert.equal(headerBytes.byteLength, manifest.files.header.bytes);
  assert.equal(signalBytes.byteLength, manifest.files.signal.bytes);
  assert.equal(annotationBytes.byteLength, manifest.files.annotations.bytes);
  assert.equal(digest(headerBytes), manifest.files.header.sha256);
  assert.equal(digest(signalBytes), manifest.files.signal.sha256);
  assert.equal(digest(annotationBytes), manifest.files.annotations.sha256);
  assert.equal(manifest.files.header.sourceBytes, 143);
  assert.equal(manifest.files.header.sourceSha256, '60ebc904c7bf3e04d142638d3fd5c903e8dc9f10f1ea3264e07926aa089ee75e');
  assert.match(manifest.files.header.transform, /Exact first three technical lines/);
  assert.equal(manifest.licenseUrl, 'https://physionet.org/content/mitdb/view-license/1.0.0/');
  assert.equal(manifest.licenseTextUrl, 'https://opendatacommons.org/licenses/by/1-0/');
});

test('WFDB header, format-212 signal and annotation stream decode deterministically', () => {
  const header = parseHeader(headerText);
  assert.deepEqual([header.recordId, header.sampleRate, header.frameCount, header.channelSpecs.map(channel => channel.name)], ['100', 360, 650000, ['MLII', 'V5']]);
  assert.deepEqual([...decode212(toArrayBuffer(signalBytes), 3)[0]], [995, 995, 995]);
  const annotations = parseAnnotations(toArrayBuffer(annotationBytes));
  assert.equal(annotations.length, 2274);
  assert.equal(annotations.at(-1).sample, 649991);
  assert.equal(annotations[0].auxiliary, '(N' + String.fromCharCode(0));
  const ventricularIndex = annotations.findIndex(event => event.type === 5);
  assert.deepEqual(annotations[ventricularIndex], { sample: 546792, type: 5, number: 0, subtype: 1, channel: 0, auxiliary: '' });
  assert.equal(annotations[ventricularIndex + 1].subtype, 0);
});

test('212 nibble order, signed samples and interleaved channels match hand-packed bytes', () => {
  const packed = Uint8Array.from([
    0x23, 0x41, 0x56,
    0xff, 0xff, 0xfe,
    0xff, 0x87, 0x01,
    0x01, 0x78, 0xff,
    0x00, 0x00, 0x00
  ]);
  const [first, second] = decode212(packed, 5);
  assert.deepEqual([...first], [0x123, -1, 2047, -2047, 0]);
  assert.deepEqual([...second], [0x456, -2, -2047, 2047, 0]);
  assert.throws(() => decode212(Uint8Array.from([0, 8, 0]), 1), /无效样本/);
  assert.throws(() => decode212(Uint8Array.from([0, 128, 0]), 1), /无效样本/);
});

test('both full-record decoded channel sums match independent byte arithmetic and archived checksums', () => {
  const decoded = decode212(signalBytes, 650000);
  const referenceSums = [0, 0];
  const decodedSums = [0, 0];
  for (let frame = 0; frame < 650000; frame += 1) {
    const offset = frame * 3;
    const middle = signalBytes[offset + 1];
    const unsigned = [signalBytes[offset] + middle % 16 * 256, signalBytes[offset + 2] + Math.floor(middle / 16) * 256];
    for (let channel = 0; channel < 2; channel += 1) {
      referenceSums[channel] += unsigned[channel] >= 2048 ? unsigned[channel] - 4096 : unsigned[channel];
      decodedSums[channel] += decoded[channel][frame];
    }
  }
  assert.deepEqual(decodedSums, referenceSums);
  const checksum = sum => { const unsigned = (sum % 65536 + 65536) % 65536; return unsigned >= 32768 ? unsigned - 65536 : unsigned; };
  const archivedChecksums = headerText.trim().split(/\r?\n/).slice(1).map(line => Number(line.trim().split(/\s+/)[6]));
  assert.deepEqual(referenceSums.map(checksum), archivedChecksums);
});

test('NUM, SUB, CHN and padded AUX describe the preceding event with only NUM/CHN persisting', () => {
  const bytes = Uint8Array.from([
    ...annotationWord(1, 10),
    ...annotationWord(60, 254),
    ...annotationWord(61, 253),
    ...annotationWord(62, 200),
    ...annotationWord(63, 3), 0x28, 0x4e, 0x00, 0x7f,
    ...annotationWord(8, 20),
    ...annotationWord(62, 1),
    ...annotationWord(60, 7),
    ...annotationWord(1, 30), 0, 0
  ]);
  assert.deepEqual(parseAnnotations(bytes), [
    { sample: 10, type: 1, number: -2, subtype: -3, channel: 200, auxiliary: '(N' + String.fromCharCode(0) },
    { sample: 30, type: 8, number: 7, subtype: 0, channel: 1, auxiliary: '' },
    { sample: 60, type: 1, number: 7, subtype: 0, channel: 1, auxiliary: '' }
  ]);
});

test('SKIP uses signed PDP-11 word order without moving the preceding event', () => {
  const bytes = Uint8Array.from([
    ...annotationWord(1, 10),
    ...annotationWord(59, 0), 0x12, 0x00, 0x56, 0x34,
    ...annotationWord(8, 4),
    ...annotationWord(59, 0), 0xff, 0xff, 0xec, 0xff,
    ...annotationWord(1, 1), 0, 0
  ]);
  assert.deepEqual(parseAnnotations(bytes).map(event => event.sample), [10, 10 + 0x123456 + 4, 10 + 0x123456 + 4 - 20 + 1]);
});

test('the first five minutes contain the fixed N/A witness', () => {
  assert.equal(result.header.analysisSeconds, 300);
  assert.equal(result.summary.beatEventCount, 371);
  assert.equal(result.summary.normalBeatCount, 367);
  assert.equal(result.summary.atrialPrematureCount, 4);
  assert.equal(result.summary.intervalCount, 370);
  assert.equal(result.summary.strictNNIntervalCount, 362);
  assert.equal(result.summary.intervalsTouchingNonNormal, 8);
});

test('event inclusion changes the same-record RR summaries', () => {
  assert.equal(result.summary.allBeat.rmssd, 55.71566810140886);
  assert.equal(result.summary.strictNN.rmssd, 25.89853940128602);
  assert.equal(result.summary.bridgeWarning.rmssd, 111.20296811858583);
  assert.equal(result.summary.bridgeIntervalCount, 4);
  assert.equal(summarizeMode(result, 'strictNN').intervals.length, 362);
  assert.equal(summarizeMode(result, 'bridge').intervals.filter(interval => interval.bridgedCodes.length).length, 4);
  assert.equal(result.summary.strictNN.consecutiveDifferenceCount, 357);
});

test('RR means, sample deviations and RMSSD independently follow integer annotation timing', () => {
  const beats = referenceBeats();
  assert.deepEqual(result.beatEvents.map(({ sample, type }) => ({ sample, type })), beats);
  const modes = { allBeat: referenceStatistics(beats, false), strictNN: referenceStatistics(beats, true), bridgeWarning: referenceStatistics(beats.filter(event => event.type === 1), false) };
  for (const [name, expected] of Object.entries(modes)) {
    for (const [metric, value] of Object.entries(expected)) close(result.summary[name][metric], value);
  }
});

test('a hand-counted N N N A N N N N fixture does not compress strictNN RMSSD gaps', () => {
  const samples = [0, 360, 756, 936, 1152, 1656, 2088, 2556];
  const bytes = Uint8Array.from(samples.flatMap((sample, index) => annotationWord(index === 3 ? 8 : 1, sample - (samples[index - 1] ?? 0))).concat([0, 0]));
  const synthetic = analyzeRecord(headerText, signalBytes, bytes);
  assert.deepEqual(synthetic.intervals.map(interval => interval.milliseconds), [1000, 1100, 500, 600, 1400, 1200, 1300]);
  assert.equal(synthetic.summary.strictNN.intervalCount, 5);
  assert.equal(synthetic.summary.strictNN.consecutiveDifferenceCount, 3);
  close(synthetic.summary.strictNN.rmssd, Math.sqrt((100 ** 2 + (-200) ** 2 + 100 ** 2) / 3));
  const witness = buildEventWitness(synthetic, 3);
  assert.equal(witness.event.sample, 936);
  assert.equal(witness.before.milliseconds, 500);
  assert.equal(witness.after.milliseconds, 600);
  assert.equal(witness.bridge.milliseconds, 500 + 600);
  assert.deepEqual(witness.bridge.bridgedCodes, [8]);
  assert.deepEqual(witness.nnDifferencePairs.map(pair => [pair.previous.index, pair.current.index, pair.eligible]), [
    [0, 1, true], [1, 2, false], [2, 3, false], [3, 4, false], [4, 5, true]
  ]);
});

test('each real A witness exposes its RR bridge and original adjacent NN difference candidates', () => {
  result.beatEvents.forEach((event, index) => {
    if (event.type !== 8) return;
    const witness = buildEventWitness(result, index);
    assert.equal(witness.eventIndex, index);
    assert.equal(witness.before.rightSample, event.sample);
    assert.equal(witness.after.leftSample, event.sample);
    close(witness.bridge.milliseconds, witness.before.milliseconds + witness.after.milliseconds);
    assert.deepEqual(witness.nnDifferencePairs.map(pair => pair.eligible), [true, false, false, false, true]);
    for (const pair of witness.nnDifferencePairs) {
      assert.equal(pair.current.index, pair.previous.index + 1);
      assert.equal(pair.previous.rightSample, pair.current.leftSample);
      const secondDifferenceFrames = pair.current.rightSample - 2 * pair.current.leftSample + pair.previous.leftSample;
      close(pair.differenceMilliseconds, secondDifferenceFrames * 1000 / 360);
      close(pair.squaredDifferenceMs2, (secondDifferenceFrames * 1000 / 360) ** 2);
    }
  });
});

test('malformed or unsupported event inputs fail closed', () => {
  assert.throws(() => parseHeader('100 1 360 650000' + String.fromCharCode(10)), /头|channel/);
  assert.throws(() => decode212(new Uint8Array([0, 0]), 1), /不足/);
  assert.throws(() => summarizeMode(result, 'unknown'), /Unknown/);
  assert.throws(() => parseAnnotations(Uint8Array.from([...annotationWord(61, 1), 0, 0])), /前一条事件/);
  assert.throws(() => parseAnnotations(Uint8Array.from([...annotationWord(2, 10), 0, 0])), /不支持通用 WFDB/);
  assert.throws(() => buildEventWitness(result, -1), /有效搏动事件索引/);
  assert.throws(() => buildEventWitness(result, 0), /只接受 record 100 的 A 标注/);
});
