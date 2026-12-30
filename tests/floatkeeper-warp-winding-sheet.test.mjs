import assert from 'node:assert/strict';
import test from 'node:test';
import {createWarpWindingSheet} from '../public/floatkeeper/warp-winding-sheet.mjs';

const descending = {
  endCount: 8, endsPerBout: 5, order: 'descending', lengthPerEndMm: 1255, totalLengthMm: 10040, unknownEnds: 3,
  yarns: [
    {paletteIndex: 2, rgb: [33, 52, 79], ends: 2, lengthMm: 2510},
    {paletteIndex: 5, rgb: [33, 52, 79], ends: 2, lengthMm: 2510},
    {paletteIndex: null, rgb: null, ends: 3, lengthMm: 3765},
    {paletteIndex: 9, rgb: null, ends: 1, lengthMm: 1255}
  ],
  bouts: [
    {number: 1, firstEnd: 8, lastEnd: 4, ends: 5, yarns: [
      {paletteIndex: 2, rgb: [33, 52, 79], ends: 2, lengthMm: 2510},
      {paletteIndex: 5, rgb: [33, 52, 79], ends: 1, lengthMm: 1255},
      {paletteIndex: null, rgb: null, ends: 2, lengthMm: 2510}
    ], runs: [
      {paletteIndex: 2, rgb: [33, 52, 79], firstEnd: 8, lastEnd: 7, ends: 2},
      {paletteIndex: 5, rgb: [33, 52, 79], firstEnd: 6, lastEnd: 6, ends: 1},
      {paletteIndex: null, rgb: null, firstEnd: 5, lastEnd: 4, ends: 2}
    ]},
    {number: 2, firstEnd: 3, lastEnd: 1, ends: 3, yarns: [
      {paletteIndex: 5, rgb: [33, 52, 79], ends: 1, lengthMm: 1255},
      {paletteIndex: 9, rgb: null, ends: 1, lengthMm: 1255},
      {paletteIndex: null, rgb: null, ends: 1, lengthMm: 1255}
    ], runs: [
      {paletteIndex: 5, rgb: [33, 52, 79], firstEnd: 3, lastEnd: 3, ends: 1},
      {paletteIndex: 9, rgb: null, firstEnd: 2, lastEnd: 2, ends: 1},
      {paletteIndex: null, rgb: null, firstEnd: 1, lastEnd: 1, ends: 1}
    ]}
  ]
};

test('the offline A4 worksheet preserves descending WIF runs, distinct equal-RGB slots and blank paper fields', () => {
  const before = structuredClone(descending);
  const html = createWarpWindingSheet(descending, {sourceName: 'example.wif', sourceWifSha256: 'a'.repeat(64)});
  assert.deepEqual(descending, before);
  assert.match(html, /^<!doctype html>\s*<html lang="zh-CN">/u);
  assert.match(html, /@page\s*\{\s*size:\s*A4 portrait\b/u);
  assert.match(html, /@media print\s*\{[\s\S]*?thead\s*\{\s*display:\s*table-header-group/u);
  assert.match(html, /@media screen and \(max-width:/u);
  assert.doesNotMatch(html, /<(?:script|link|img|iframe|form)\b|(?:https?:)?\/\/|\burl\s*\(/iu);
  assert.match(html, /WIF 编号降序/u);
  assert.match(html, /源稿文件名：<strong>example.wif<\/strong>/u);
  assert.match(html, new RegExp('源 WIF 文本 SHA-256：<code>' + 'a'.repeat(64) + '<\/code>', 'u'));
  assert.match(html, /每根假定长度：<strong>1\.255 米<\/strong>/u);
  assert.match(html, /计划总长度：<strong>10\.04 米<\/strong>/u);
  assert.match(html, /未分配色槽：<strong>3<\/strong> 根/u);
  assert.match(html, /相邻未知经线列在同一段也不表示使用同一种纱/u);

  const summary = html.match(/全稿用纱计划[\s\S]*?<\/table>/u)[0];
  for (const index of [2, 5]) {
    assert.match(summary, new RegExp('WIF 色槽 #' + index + ' [^\\n]*#21344F</span></th><td>2</td><td>2\\.51 米</td>', 'u'));
  }
  const [first, second] = html.match(/<section class="bout"[\s\S]*?<\/section>/gu);
  assert.match(first, /第 1 束 · WIF 经线 8 → 4 · 5 根/u);
  assert.match(first, />8 → 7<\/th><td>WIF 色槽 #2[\s\S]*?>6<\/th><td>WIF 色槽 #5[\s\S]*?>5 → 4<\/th><td>未分配色槽/u);
  assert.match(second, /第 2 束 · WIF 经线 3 → 1 · 3 根/u);
  assert.match(second, />2<\/th><td>WIF 色槽 #9 · RGB 未提供/u);
  assert.equal((html.match(/<td class="check">/gu) ?? []).length, 6);
  assert.equal((html.match(/<td class="write">&nbsp;<\/td>/gu) ?? []).length, 6);
  assert.match(first, /本束实绕合计 <span class="blank"><\/span> \/ 5 根/u);
  assert.match(second, /本束实绕合计 <span class="blank"><\/span> \/ 3 根/u);
});

test('ascending runs use WIF end numbers and unset lengths remain unassigned', () => {
  const yarn = {paletteIndex: 4, rgb: [0, 0, 0], ends: 2, lengthMm: null};
  const html = createWarpWindingSheet({endCount: 2, endsPerBout: 2, order: 'ascending',
    lengthPerEndMm: null, totalLengthMm: null, unknownEnds: 0, yarns: [yarn],
    bouts: [{number: 1, firstEnd: 1, lastEnd: 2, ends: 2, yarns: [yarn],
      runs: [{paletteIndex: 4, rgb: [0, 0, 0], firstEnd: 1, lastEnd: 2, ends: 2}]}]},
    {sourceName: 'draft & <one>.wif', sourceWifSha256: 'b'.repeat(64)});
  assert.ok(html.includes('draft &amp; &lt;one&gt;.wif'));
  assert.equal(html.includes('draft & <one>.wif'), false);
  assert.match(html, /WIF 编号升序/u);
  assert.match(html, />1 → 2<\/th><td>WIF 色槽 #4/u);
  assert.match(html, /每根假定长度：<strong>未分配<\/strong>[\s\S]*?计划总长度：<strong>未分配<\/strong>/u);
  assert.equal((html.match(/<td>未分配<\/td>/gu) ?? []).length, 2);
  assert.doesNotMatch(html, />0 米<|>null</u);
});
