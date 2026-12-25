import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzeLoopback, buildSourceCheck, loadLoopbackArchives, parseCsv } from '../public/loopback/engine.mjs';

const manifest = JSON.parse(await readFile(new URL('../public/loopback/data.json', import.meta.url), 'utf8'));
const dischargeBytes = await readFile(new URL('../public/loopback/data/discharge.csv', import.meta.url));
const heightBytes = await readFile(new URL('../public/loopback/data/gage-height.csv', import.meta.url));
const archive = await loadLoopbackArchives(dischargeBytes.buffer.slice(dischargeBytes.byteOffset, dischargeBytes.byteOffset + dischargeBytes.byteLength), heightBytes.buffer.slice(heightBytes.byteOffset, heightBytes.byteOffset + heightBytes.byteLength), manifest);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function cloneBuffer(bytes) { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }

test('the two fixed USGS archives bind exact bytes, series identities and 433-to-433 UTC pairs', () => {
  assert.equal(digest(dischargeBytes), manifest.discharge.sha256);
  assert.equal(digest(heightBytes), manifest.height.sha256);
  assert.equal(archive.discharge.rows.length, 433);
  assert.equal(archive.height.rows.length, 433);
  assert.equal(archive.pairCount, 433);
  assert.equal(archive.discharge.rows.at(-1).time, '2013-04-04 00:00:00+00:00');
  assert.equal(archive.height.rows.at(-1).time, '2013-04-04 00:00:00+00:00');
});

test('exact H 24.73 has nine distinct flows and a 3098 cubic-feet-per-second span', () => {
  const result = analyzeLoopback(archive);
  assert.equal(result.exact.summary.count, 9);
  assert.equal(result.exact.summary.min, -248);
  assert.equal(result.exact.summary.max, 2850);
  assert.equal(result.exact.summary.span, 3098);
  assert.deepEqual(result.exact.records.map(record => record.discharge), [342, 489, 2850, 1820, 1780, 2000, -248, -63.8, -138]);
});

test('strict half-open height band and neighboring-direction slices reproduce the counterexample', () => {
  const result = analyzeLoopback(archive);
  assert.equal(result.band.summary.count, 26);
  assert.equal(result.band.summary.min, -248);
  assert.equal(result.band.summary.max, 2850);
  assert.equal(result.band.summary.median, 470);
  assert.equal(result.groups.find(group => group.direction === 'rising').summary.count, 14);
  assert.equal(result.groups.find(group => group.direction === 'falling').summary.count, 9);
  assert.equal(result.groups.find(group => group.direction === 'unchanged').summary.count, 3);
  assert.equal(analyzeLoopback(archive, { heightMin: 24.70, heightMax: 24.75, directionMode: 'unchanged' }).selected.summary.count, 3);
});

test('the first observation remains visible as its own direction slice when included', () => {
  const result = analyzeLoopback(archive, { heightMin: 24, heightMax: 25 });
  assert.equal(result.groups.find(group => group.direction === 'first').summary.count, 1);
  assert.equal(analyzeLoopback(archive, { heightMin: 24, heightMax: 25, directionMode: 'first' }).selected.records[0].index, 0);
  assert.equal(result.groups.reduce((sum, group) => sum + group.summary.count, 0), result.band.summary.count);
});

test('the source witness remains self-describing after the page is detached', () => {
  const source = buildSourceCheck(manifest, archive);
  assert.equal(source.siteId, 'USGS-05536890');
  assert.equal(source.window.start, manifest.windowStart);
  assert.equal(source.discharge.timeSeriesId, manifest.discharge.timeSeriesId);
  assert.equal(source.height.parameterCode, '00065');
  assert.equal(source.discharge.sourceUrl, manifest.discharge.sourceUrl);
  assert.equal(source.license, manifest.license);
  assert.equal(source.discharge.sha256, manifest.discharge.sha256);
});

test('CSV quoting, unmatched timestamps and manifest corruption fail closed', async () => {
  const quoted = 'x,y,time_series_id,monitoring_location_id,parameter_code,statistic_id,time,value,unit_of_measure,approval_status,qualifier,last_modified,method_category\n0,0,id,site,1,2,2013-04-01 00:00:00+00:00,12,"ft",Approved,,updated,';
  assert.equal(parseCsv(quoted)[0].unit_of_measure, 'ft');
  assert.equal(parseCsv(quoted)[0].value, 12);
  const changed = new Uint8Array(dischargeBytes);
  changed[500] ^= 1;
  await assert.rejects(loadLoopbackArchives(cloneBuffer(changed), cloneBuffer(heightBytes), manifest), /SHA-256/);
  const oneRow = [{ ...archive.height.rows[0] }];
  assert.throws(() => analyzeLoopback({ ...archive, height: { ...archive.height, rows: oneRow } }), /match exactly|433/);
  assert.throws(() => analyzeLoopback(archive, { heightMin: 24.75, heightMax: 24.70 }), /increasing/);
  assert.throws(() => parseCsv('broken header\n1,2'), /schema/);
});
