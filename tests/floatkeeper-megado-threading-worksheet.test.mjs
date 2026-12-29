import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createMegadoThreadingWorksheet} from '../public/floatkeeper/megado-threading-worksheet.mjs';

const source = await readFile(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
const encoder = new TextEncoder();
const targetWifSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(source))),
  byte => byte.toString(16).padStart(2, '0')).join('');

test('Pankratz threading sheet keeps real warp order, declared sparse frames, and exact segment counts', () => {
  const result = createMegadoThreadingWorksheet({filename: 'Pankratz01.wif', source, targetWifSha256,
    capacity: 16, shaftPositions: [2, 4, 8, 16], segmentWidth: 13});
  assert.equal(result.filename, 'Pankratz01_threading-check.html');
  assert.equal(result.segmentCount, 4);
  assert.equal(result.columns, 48);
  for (const witness of [
    '目标 WIF：<strong>Pankratz01.wif</strong>', '经线：13 根 · 全稿：48 根经线 · 4 段',
    '第 1 段 · 经线 1–13 · 共 13 根', '第 4 段 · 经线 40–48 · 共 9 根',
    '<th scope="row">1</th><td>1</td><td>2</td>',
    '<th scope="row">2</th><td>WIF 1</td><td>4</td><td class="write">&nbsp;</td>', targetWifSha256
  ]) assert.ok(result.html.includes(witness), witness);
  assert.equal((result.html.match(/class="segment"/gu) ?? []).length, 4);
  assert.equal((result.html.match(/class="check"/gu) ?? []).length, 48);
  assert.doesNotMatch(result.html, /<script\b|https?:\/\/|\[THREADING\]/iu);
});

test('one physical threading end is counted once on every assigned heddle', async () => {
  const multiShaftWif = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=3', 'Treadles=0', 'Rising Shed=yes',
    '[WARP]', 'Threads=2', '[WEFT]', 'Threads=1', '[THREADING]', '1=1,3', '2=2', '[LIFTPLAN]',
    '1=1,2', ''].join('\n');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(multiShaftWif))),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const result = createMegadoThreadingWorksheet({filename: 'Pankratz01.wif', source: multiShaftWif,
    targetWifSha256: digest, capacity: 16, shaftPositions: [4, 8, 16], segmentWidth: 1});
  assert.ok(result.html.includes('<td>1 + 3</td><td>4 + 16</td>'));
  assert.ok(result.html.includes('<th scope="row">4</th><td>WIF 1</td><td>1</td>'));
  assert.ok(result.html.includes('<th scope="row">16</th><td>WIF 3</td><td>1</td>'));
});

test('empty mappings, conflicting positions, unsupported machine capacity and unsafe segment sizes are rejected', () => {
  const valid = {filename: 'Pankratz01.wif', source, targetWifSha256, capacity: 16,
    shaftPositions: [2, 4, 8, 16], segmentWidth: 32};
  for (const invalid of [
    {capacity: 15}, {shaftPositions: [2, 4, 8, null]}, {shaftPositions: [2, 2, 8, 16]},
    {segmentWidth: 0}, {segmentWidth: 4097}, {filename: '../draft.wif'}, {targetWifSha256: 'abc'}
  ]) assert.throws(() => createMegadoThreadingWorksheet({...valid, ...invalid}));
});
