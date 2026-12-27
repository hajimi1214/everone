import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseWaterLevels } from '../public/survivaltime/source.mjs';

const manifest = JSON.parse(readFileSync(new URL('../public/survivaltime/data.json', import.meta.url), 'utf8'));
const bytes = readFileSync(new URL('../public/survivaltime/data/levels.json', import.meta.url));

test('fixed source bytes and the complete 720-row UTC grid retain source precision and quality', () => {
  const source = manifest.sources.find((entry) => entry.id === 'levels');
  assert.equal(bytes.length, source.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
  const parsed = parseWaterLevels(bytes);
  assert.deepEqual(parseWaterLevels(bytes.toString('utf8')), parsed);
  const padded = new Uint8Array(bytes.length + 4);
  padded.set(bytes, 2);
  assert.deepEqual(parseWaterLevels(new DataView(padded.buffer, 2, bytes.length)), parsed);
  assert.deepEqual(parseWaterLevels(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), parsed);
  assert.deepEqual(parsed.station, manifest.station);
  assert.equal(parsed.unit, 'm');
  assert.equal(parsed.datum, 'MLLW');
  assert.equal(parsed.stepMinutes, 6);
  assert.equal(parsed.rows.length, 720);
  assert.equal(parsed.rows[0].time, '2023-08-29 00:00');
  assert.equal(parsed.rows.at(-1).time, '2023-08-31 23:54');
  const rawRows = JSON.parse(bytes.toString('utf8')).data;
  for (const [index, row] of parsed.rows.entries()) {
    assert.equal(row.index, index);
    assert.equal(row.timestamp, Date.UTC(2023, 7, 29) + index * 360_000);
    assert.equal(row.valueText, rawRows[index].v);
    assert.ok(Number.isSafeInteger(row.millimetres));
    assert.equal(row.quality, 'v');
    assert.equal(row.flags, '0,0,0,0');
  }
  assert.deepEqual([...new Set(parsed.rows.map((row) => row.valueText.split('.')[1]?.length ?? 0))].sort(), [1, 2, 3]);
});

test('source index 368 is the unique 3.257 m maximum with its original three-point support', () => {
  const { rows } = parseWaterLevels(bytes);
  const maximum = Math.max(...rows.map((row) => row.millimetres));
  assert.equal(maximum, 3257);
  assert.deepEqual(rows.filter((row) => row.millimetres === maximum).map((row) => row.index), [368]);
  assert.deepEqual(rows.slice(367, 370).map((row) => [row.index, row.time, row.valueText, row.millimetres]), [
    [367, '2023-08-30 12:42', '3.241', 3241],
    [368, '2023-08-30 12:48', '3.257', 3257],
    [369, '2023-08-30 12:54', '3.241', 3241],
  ]);
  assert.equal(Math.max(...rows.slice(0, 368).map((row) => row.millimetres)), 3241);
  const supportSum = rows.slice(367, 370).reduce((sum, row) => sum + row.millimetres, 0);
  assert.equal(supportSum, 9739);
  assert.ok(supportSum < 3250 * 3);
});
