import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {exportTabbyWif} from '../public/floatkeeper/tabby-export.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';

const sample = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');

function treadleWif({both = false, risingShed = true} = {}) {
  return [
    '[WIF]', 'Version=1.1',
    '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', ...(both ? ['LIFTPLAN=yes'] : []),
    'COLOR PALETTE=yes', 'COLOR TABLE=yes', 'WEFT COLORS=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=' + (risingShed ? 'yes' : 'no'),
    '[WARP]', 'Threads=4',
    '[WEFT]', 'Threads=3', 'Color=1',
    '[THREADING]', '1=1', '2=2', '3=1', '4=2',
    '[TIEUP]', '1=1', '2=2',
    '[TREADLING]', '1=1', '2=2', '3=1',
    ...(both ? ['[LIFTPLAN]', '1=1', '2=2', '3=1'] : []),
    '[COLOR PALETTE]', 'Entries=2', 'Range=0,255',
    '[COLOR TABLE]', '1=240,240,240', '2=120,40,20',
    '[WEFT COLORS]', '1=2', '3=1', ''
  ].join('\n');
}

const options = {every: 2, firstAction: [1], secondAction: [2], order: 'first-second', limit: 2,
  tabbyColorA: 1, tabbyColorB: 2};

test('exports a real native liftplan draft with expanded dimensions and preserved pattern rows', () => {
  const beforeText = sample;
  const before = parseWholeWif(beforeText);
  const beforeColors = readWifColors(beforeText);
  const result = exportTabbyWif(beforeText, options);
  const after = parseWholeWif(result.source);
  const afterColors = readWifColors(result.source);
  assert.equal(result.sourceRows, 24);
  assert.equal(result.insertedRows, 22);
  assert.equal(result.totalRows, 46);
  assert.equal(after.rows, 46);
  assert.equal(after.columns, 30);
  assert.equal(after.mode, 'liftplan');
  assert.equal(after.shafts, before.shafts);
  assert.equal(after.risingShed, before.risingShed);
  assert.deepEqual(after.threading, before.threading);
  assert.deepEqual(after.cells, result.plan.cells);
  assert.match(result.source, /LIFTPLAN=yes/u);
  assert.match(result.source, /Threads=46/u);
  assert.match(result.source, /Copyright \(c\) 2026 Mark Joshua R\. Secretario/u);
  assert.notEqual(result.source, beforeText);
  assert.equal(sample, beforeText);
  for (const [index, row] of result.plan.rows.entries()) {
    if (row.kind !== 'pattern') continue;
    assert.deepEqual(after.liftplan[index], before.liftplan[row.sourceRow]);
    assert.deepEqual(afterColors.weft[index], beforeColors.weft[row.sourceRow]);
  }
  assert.deepEqual(afterColors.weft[2], [255, 255, 255]);
  assert.deepEqual(afterColors.weft[3], [150, 20, 20]);
});

test('reindexes source weft color overrides and supports CRLF files', () => {
  const source = sample.replaceAll('\n', '\r\n');
  const original = parseWholeWif(source);
  const colors = readWifColors(source);
  const result = exportTabbyWif(source, options);
  const after = parseWholeWif(result.source);
  const returnedColors = readWifColors(result.source);
  assert.equal(after.rows, 46);
  assert.match(result.source, /\r\n/u);
  assert.doesNotMatch(result.source, /(?<!\r)\n/u);
  for (const [index, row] of result.plan.rows.entries()) {
    if (row.kind === 'pattern') assert.deepEqual(returnedColors.weft[index], colors.weft[row.sourceRow]);
  }
  assert.deepEqual(after.cells, result.plan.cells);
  assert.equal(original.rows, 24);
});

test('leaves inserted tabby colors on the source WIF default when no new colors are chosen', () => {
  const result = exportTabbyWif(sample, {...options, tabbyColorA: null, tabbyColorB: null});
  const before = readWifColors(sample);
  const after = readWifColors(result.source);
  assert.deepEqual(after.weft[2], before.weft[0]);
  assert.deepEqual(after.weft[3], before.weft[0]);
  assert.deepEqual(after.weft[4], before.weft[2]);
});

test('reindexes varying source weft overrides instead of reusing the occupied old row number', () => {
  const varied = sample.replace('[WEFT COLORS]\n1=1\n2=1\n3=1\n4=1',
    '[WEFT COLORS]\n1=1\n2=2\n3=1\n4=2');
  const result = exportTabbyWif(varied, {...options, tabbyColorA: null, tabbyColorB: null});
  const colors = readWifColors(result.source);
  const before = readWifColors(varied);
  assert.deepEqual(colors.weft[0], before.weft[0]);
  assert.deepEqual(colors.weft[1], before.weft[1]);
  assert.deepEqual(colors.weft[2], before.weft[0]);
  assert.deepEqual(colors.weft[3], before.weft[0]);
  assert.deepEqual(colors.weft[4], before.weft[2]);
});

test('keeps tie-up and synchronized dual representations while extending their actions', () => {
  for (const both of [false, true]) {
    const source = treadleWif({both, risingShed: false});
    const before = parseWholeWif(source);
    const result = exportTabbyWif(source, {...options, every: 1, firstAction: [1], secondAction: [2], limit: 2});
    const after = parseWholeWif(result.source);
    assert.equal(after.mode, both ? 'both' : 'tieup');
    assert.equal(after.rows, 7);
    assert.deepEqual(after.threading, before.threading);
    assert.deepEqual(after.tieup, before.tieup);
    assert.deepEqual(after.cells, result.plan.cells);
    assert.deepEqual(after.treadling, result.plan.rows.map(row => row.action));
    if (both) assert.deepEqual(after.liftplan, result.plan.rows.map(row => row.liftplan));
  }
});

test('rejects half color assignments, unavailable palette IDs, and unsafe option shapes', () => {
  assert.throws(() => exportTabbyWif(sample, {...options, tabbyColorB: null}), /同时选择/u);
  assert.throws(() => exportTabbyWif(sample, {...options, tabbyColorA: 3, tabbyColorB: 3}), /COLOR TABLE|Entries/u);
  assert.throws(() => exportTabbyWif(sample, {...options, tabbyColorA: 1, tabbyColorB: 2, extra: true}), /字段/u);
  assert.throws(() => exportTabbyWif(treadleWif().replace('COLOR PALETTE=yes', 'COLOR PALETTE=no'),
    {...options, tabbyColorA: 1, tabbyColorB: 2}), /COLOR PALETTE/u);
  assert.throws(() => exportTabbyWif(treadleWif().replace('WEFT COLORS=yes', 'WEFT COLORS=no'), options), /未启用的 \[WEFT COLORS\]/u);
});
