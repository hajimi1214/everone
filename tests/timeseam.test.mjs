import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compareScales, parseLeapSeconds } from '../public/timeseam/engine.mjs';

const sourceBytes = await readFile(new URL('../public/timeseam/leap-seconds.list', import.meta.url));
const sourceText = sourceBytes.toString('utf8');
const manifest = JSON.parse(await readFile(new URL('../public/timeseam/data.json', import.meta.url), 'utf8'));
const entries = parseLeapSeconds(sourceText);
const dataLines = sourceText.split(/\r?\n/).filter((line) => /^\s*\d+\s+\d+\s+#/.test(line));

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('packaged leap-second source matches its manifest byte length and SHA-256', () => {
  assert.deepEqual(
    { bytesUtf8: sourceBytes.byteLength, sha256: sha256(sourceBytes) },
    { bytesUtf8: manifest.bytesUtf8, sha256: manifest.sha256 }
  );
});

test('2016 leap-second window reports POSIX 3, leap 1 and TAI 4 seconds', () => {
  const result = compareScales(entries, '2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z');

  assert.deepEqual(
    { posixSeconds: result.posixSeconds, leapSeconds: result.leapSeconds, taiSeconds: result.taiSeconds },
    { posixSeconds: 3, leapSeconds: 1, taiSeconds: 4 }
  );
});

test('ordinary UTC day reports POSIX 86400, leap 0 and TAI 86400 seconds', () => {
  const result = compareScales(entries, '2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z');

  assert.deepEqual(
    { posixSeconds: result.posixSeconds, leapSeconds: result.leapSeconds, taiSeconds: result.taiSeconds },
    { posixSeconds: 86400, leapSeconds: 0, taiSeconds: 86400 }
  );
});

test('a truncated table with only its initial record is rejected', () => {
  assert.throws(() => parseLeapSeconds(dataLines[0]), /Unexpected initial TAI-UTC offset/);
});

test('a reversed UTC interval is rejected before scale comparison', () => {
  assert.throws(
    () => compareScales(entries, '2020-01-02T00:00:00Z', '2020-01-01T00:00:00Z'),
    /increasing/
  );
});

test('a malformed leap-second table fails closed', () => {
  const malformed = sourceText.replace('3644697600      36', '3644697600      38');

  assert.throws(() => parseLeapSeconds(malformed), /strictly increasing/);
});
