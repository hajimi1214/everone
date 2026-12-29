import assert from 'node:assert/strict';
import test from 'node:test';
import {createMegadoHeddleWorksheet} from '../public/floatkeeper/megado-worksheet.mjs';
import {analyzeMegadoHeddleStock} from '../public/floatkeeper/megado-heddles.mjs';

const source = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes',
  '[WEAVING]', 'Shafts=2', 'Treadles=0', 'Rising Shed=yes', '[WARP]', 'Threads=4', '[WEFT]', 'Threads=1',
  '[THREADING]', '1=1', '2=2', '3=1', '4=2', '[LIFTPLAN]', '1=1,2', ''].join('\n');
const encoder = new TextEncoder();
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const inputHash = await digest(source);
const targetHash = await digest(source + '; exported target copy\n');

test('offline Megado worksheet binds exact WIF bytes and preserves sparse physical shaft placements', async () => {
  const comparison = analyzeMegadoHeddleStock(source, {capacity: 16, shaftPositions: [2, 4],
    installedCounts: [null, 2, null, 4, ...Array(12).fill(null)], reservePerShaft: 1});
  const worksheet = createMegadoHeddleWorksheet({filename: 'Draft01.wif', sourceWifSha256: inputHash,
    targetWifSha256: targetHash, capacity: 16, reservePerShaft: 1, comparison});
  assert.equal(worksheet.filename, 'Draft01_heddle-stock.html');
  for (const value of [inputHash, targetHash, '<th>2</th><td>WIF 1', '<th>4</th><td>WIF 2', '短缺合计']) {
    assert.ok(worksheet.html.includes(value), value);
  }
  assert.equal((worksheet.html.match(/<tr>/gu) ?? []).length, 17);
  assert.match(worksheet.html, /default-src 'none'/u);
  assert.doesNotMatch(worksheet.html, /<script\b|https?:\/\//iu);
  assert.match(worksheet.html, /仅用于清点，不改写 WIF 综号或控制器设置/u);
  assert.equal(worksheet.html.includes(source), false);
  assert.equal(await digest(source), inputHash);
});

test('unmapped physical order and blank inventory remain explicit unknowns on paper', () => {
  const comparison = analyzeMegadoHeddleStock(source, {capacity: 16, installedCounts: Array(16).fill(null)});
  const worksheet = createMegadoHeddleWorksheet({filename: 'Draft01.wif', sourceWifSha256: inputHash,
    targetWifSha256: targetHash, capacity: 16, reservePerShaft: 0, comparison});
  assert.match(worksheet.html, /尚未声明 WIF 综到实体位置/u);
  assert.match(worksheet.html, /待映射/u);
  assert.match(worksheet.html, /未录／未知/u);
  assert.doesNotMatch(worksheet.html, /数量充足/u);
});

test('invalid identity, capacity or inventory state cannot masquerade as a field worksheet', () => {
  const comparison = analyzeMegadoHeddleStock(source, {capacity: 16, shaftPositions: [2, 4],
    installedCounts: Array(16).fill(9)});
  const valid = {filename: 'Draft01.wif', sourceWifSha256: inputHash, targetWifSha256: targetHash,
    capacity: 16, reservePerShaft: 0, comparison};
  for (const override of [
    {filename: '../Draft01.wif'}, {sourceWifSha256: 'bad'}, {targetWifSha256: 'BAD'},
    {capacity: 15}, {reservePerShaft: -1}, {comparison: {...comparison, status: 'compatible'}}
  ]) assert.throws(() => createMegadoHeddleWorksheet({...valid, ...override}));
});
