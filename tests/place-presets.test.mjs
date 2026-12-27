import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { applyPlacePreset, placePresets } from '../public/place-presets.mjs';

test('reference points match the published GeoNames China top-ten city coordinates', () => {
  assert.deepEqual(placePresets, [
    { id: 'shanghai', name: '上海', latitude: 31.222, longitude: 121.458, utcOffset: 8 },
    { id: 'chongqing', name: '重庆', latitude: 29.56, longitude: 106.558, utcOffset: 8 },
    { id: 'chengdu', name: '成都', latitude: 30.667, longitude: 104.067, utcOffset: 8 },
    { id: 'beijing', name: '北京', latitude: 39.907, longitude: 116.397, utcOffset: 8 },
    { id: 'guangzhou', name: '广州', latitude: 23.117, longitude: 113.25, utcOffset: 8 },
    { id: 'shenzhen', name: '深圳', latitude: 22.546, longitude: 114.068, utcOffset: 8 },
    { id: 'tianjin', name: '天津', latitude: 39.142, longitude: 117.177, utcOffset: 8 },
    { id: 'wuhan', name: '武汉', latitude: 30.583, longitude: 114.267, utcOffset: 8 },
    { id: 'xian', name: '西安', latitude: 34.258, longitude: 108.929, utcOffset: 8 },
    { id: 'hangzhou', name: '杭州', latitude: 30.294, longitude: 120.161, utcOffset: 8 }
  ]);
  assert.equal(new Set(placePresets.map(({ id }) => id)).size, placePresets.length);
  assert.ok(placePresets.every(({ latitude, longitude, utcOffset }) => (
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180 && utcOffset === 8
  )));
});

test('applying a city reference fills only the existing coordinate and UTC fields', () => {
  const fields = {
    latitude: { value: 'old latitude' },
    longitude: { value: 'old longitude' },
    utcOffset: { value: 'old offset' }
  };

  assert.deepEqual(applyPlacePreset('beijing', fields), placePresets.find(({ id }) => id === 'beijing'));
  assert.deepEqual(fields, {
    latitude: { value: '39.907' },
    longitude: { value: '116.397' },
    utcOffset: { value: '8' }
  });
});

test('unknown places or incomplete target fields leave every input unchanged', () => {
  const fields = {
    latitude: { value: '31.23' },
    longitude: { value: '121.47' },
    utcOffset: { value: '8' }
  };
  const before = structuredClone(fields);

  assert.equal(applyPlacePreset('not-in-list', fields), null);
  assert.equal(applyPlacePreset('shanghai', { latitude: fields.latitude }), null);
  assert.deepEqual(fields, before);
});

test('city references stay optional, attributed, and separate from the precise-site fallback', async () => {
  const html = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');

  assert.match(html, /select id="site-place" aria-describedby="site-place-note site-place-status"/);
  assert.match(html, /GeoNames<\/a>（<a href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"[^>]*>CC BY 4\.0<\/a>）/);
  assert.match(html, /纬度[\s\S]*?type="number" min="-90" max="90"/);
  assert.match(html, /经度[\s\S]*?type="number" min="-180" max="180"/);
  assert.match(html, /UTC 时区偏移[\s\S]*?type="number" min="-12" max="14"/);
  assert.match(app, /\.addEventListener\('input', returnToManualPlace\)/);
  assert.match(app, /applyPlacePreset\(\$\('#site-place'\)\.value/);
});
