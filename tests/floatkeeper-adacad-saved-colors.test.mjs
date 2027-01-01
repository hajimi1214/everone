import assert from 'node:assert/strict';
import test from 'node:test';
import {addAdaCadSavedColors, readAdaCadSavedColors} from '../public/floatkeeper/adacad-saved-colors.mjs';
import {createBitmapWif} from '../public/floatkeeper/bitmap-wif.mjs';
import {readWifColors, readWifWarpYarns} from '../public/floatkeeper/source-colors.mjs';
import {parseWholeWif, readRawWifSection} from '../public/floatkeeper/whole-wif.mjs';

const record = {colShuttleMapping: [17, 0, 5], rowShuttleMapping: [5, 17]};
const materials = [{id: 5, color: '#A005FF', thickness: 100},
  {id: 0, rgb: {r: 12, g: 34, b: 56}, diameter: 2, name: 'not exported'},
  {id: 17, color: '#010203', rgb: {r: 1, g: 2, b: 3}}, {id: 4, color: '#ABCDEF'}];

test('preserves explicit RGB and slot identity through the bitmap WIF parser', () => {
  const colors = readAdaCadSavedColors(record, materials, 3, 2);
  assert.deepEqual(colors, {status: 'available', palette: [
    {materialId: 0, rgb: [12, 34, 56]}, {materialId: 5, rgb: [160, 5, 255]}, {materialId: 17, rgb: [1, 2, 3]}
  ], warp: [3, 1, 2], weft: [2, 3]});
  const {source} = createBitmapWif({columns: 3, rows: 2, cells: [0, 1, 1, 1, 0, 0]});
  const output = addAdaCadSavedColors(source, colors);
  assert.deepEqual(parseWholeWif(output), parseWholeWif(source));
  assert.deepEqual(readWifColors(output), {available: true, complete: true, warnings: [],
    warp: [[160, 5, 255], [12, 34, 56], [1, 2, 3]], weft: [[160, 5, 255], [1, 2, 3]]});
  assert.deepEqual(readWifWarpYarns(output), [{paletteIndex: 2, rgb: [160, 5, 255]},
    {paletteIndex: 1, rgb: [12, 34, 56]}, {paletteIndex: 3, rgb: [1, 2, 3]}]);
  assert.equal(readRawWifSection(output, 'WEFT COLORS'), '[WEFT COLORS]\n1=2\n2=3\n');
  assert.doesNotMatch(output, /not exported|diameter|thickness/iu);
});

test('adds color without rewriting a sinking-shed loom WIF or replacing existing colors', () => {
  const source = ['[WIF]', 'Version=1.1', '[CONTENTS] ; keep', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=2',
    'Rising Shed=no', '[WARP]', 'Threads=3', '[WEFT]', 'Threads=2', '[THREADING]', '1=3', '2=1',
    '3=2 ; original shaft', '[TIEUP]', '1=3', '2=1,2', '[TREADLING]', '1=2', '2=1'].join('\r\n');
  const colors = readAdaCadSavedColors(record, materials, 3, 2);
  const output = addAdaCadSavedColors(source, colors);
  assert.deepEqual(parseWholeWif(output), parseWholeWif(source));
  assert.equal(readRawWifSection(output, 'THREADING'), '[THREADING]\r\n1=3\r\n2=1\r\n3=2 ; original shaft\r\n');
  assert.equal(readRawWifSection(output, 'WEFT COLORS'), '[WEFT COLORS]\r\n1=2\r\n2=3\r\n');
  assert.throws(() => addAdaCadSavedColors(output, colors), /已声明颜色/u);
  assert.throws(() => addAdaCadSavedColors(source.replace('WEFT=yes', 'WEFT=yes\r\nWARP COLORS=no'), colors), /已声明颜色/u);
  assert.throws(() => addAdaCadSavedColors(source, {...colors, warp: [3, 1]}), /重读未能核对/u);
});

test('refuses partial, dangling, duplicate or contradictory saved color evidence', () => {
  const missing = readAdaCadSavedColors({}, materials, 3, 2);
  assert.equal(missing.status, 'missing');
  assert.match(missing.reason, /未保存/u);
  assert.equal(readAdaCadSavedColors(record, null, 3, 2).status, 'missing');
  for (const [draft, table, diagnostic] of [
    [{...record, rowShuttleMapping: [5]}, materials, /完整保存/u],
    [{...record, rowShuttleMapping: [, 17]}, materials, /第 1 项无效/u],
    [{...record, colShuttleMapping: [17, 9, 5]}, materials, /未保存的材料编号 9/u],
    [record, [...materials, {id: 5, color: '#a005ff'}], /材料编号 5 重复/u],
    [record, [...materials.slice(0, 2), {id: 17, color: '#010203', rgb: {r: 1, g: 5, b: 255}}], /不一致/u],
    [record, [...materials.slice(0, 2), {id: 17, color: '#a005ff', rgb: {r: -1, g: 5, b: 255}}], /0–255/u]
  ]) {
    const result = readAdaCadSavedColors(draft, table, 3, 2);
    assert.equal(result.status, 'invalid');
    assert.match(result.reason, diagnostic);
  }
  assert.throws(() => addAdaCadSavedColors('', missing), /仅可写入/u);
});
