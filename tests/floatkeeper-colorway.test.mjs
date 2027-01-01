import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {applyWifColorway, paintWifColorRange, readRawWifSections} from '../public/floatkeeper/whole-wif.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';

const sample = name => readFileSync(new URL('../public/floatkeeper/samples/' + name, import.meta.url), 'utf8');
const herringbone = sample('pankratz-herringbone.wif');
const diamond = sample('weavedraft-diamond-liftplan.wif');

test('apply the public diamond weft colorway to the public herringbone without changing weave or notes', () => {
  const result = applyWifColorway(herringbone.trimEnd().replace(/\r?\n/gu, '\r\n'), diamond, {axis: 'weft'});
  assert.deepEqual(result.changed, {warp: 0, weft: 24});
  assert.deepEqual(result.repeats, {weft: 1});
  assert.equal(result.crossings, 1152);
  assert.deepEqual(result.after.warp, Array(48).fill(null));
  assert.deepEqual(result.after.weft, readWifColors(diamond).weft);
  assert.deepEqual(readWifColors(result.source).weft, result.after.weft);
  const base = readRawWifSections(herringbone.trimEnd().replace(/\r?\n/gu, '\r\n'));
  const output = readRawWifSections(result.source);
  for (const name of ['WEAVING', 'WARP', 'THREADING', 'TIEUP', 'TREADLING', 'NOTES']) {
    assert.equal(output.get(name).trimEnd(), base.get(name).trimEnd());
  }
  assert.throws(() => applyWifColorway(herringbone, diamond), /经线数量不匹配/);
});

test('exact range conversion keeps the unselected axis and distinct RGB-equivalent donor slots', () => {
  const donor = diamond.replace('Entries=2', 'Entries=3').replace('Range=0,255', 'Range=10,15')
    .replace('1=255,255,255', '1=15,15,15').replace('2=150,20,20', '2=12,10,10\n3=12,10,10')
    .replace(/(\[WARP COLORS\][\s\S]*?\n)30=2/u, (_match, prefix) => prefix + '30=3');
  const result = applyWifColorway(diamond, donor, {axis: 'warp'});
  const sections = readRawWifSections(result.source);
  assert.equal(sections.get('WEFT COLORS'), readRawWifSections(diamond).get('WEFT COLORS'));
  assert.match(sections.get('COLOR TABLE'), /3=102,0,0[\s\S]*4=102,0,0/u);
  assert.match(sections.get('WARP COLORS'), /30=4/u);
  assert.deepEqual(result.after.weft, result.before.weft);
  assert.deepEqual(result.after.warp[29], [102, 0, 0]);
  assert.throws(() => applyWifColorway(diamond, donor.replace('Range=10,15', 'Range=10,17'), {axis: 'warp'}), /无损表示/);
});

test('repetition is explicit, starts at thread one and refuses unknown colors and partial repeats', () => {
  const small = diamond.replace('Threads=30', 'Threads=15').replace(/^((?:1[6-9]|[23]\d)=.*)\r?\n/gmu, '');
  const donor = small.replace('Threads=24', 'Threads=15');
  const alignment = {axis: 'warp', alignment: 'repeat'};
  const result = applyWifColorway(diamond, donor, alignment);
  assert.deepEqual(result.repeats, {warp: 2});
  assert.deepEqual(result.after.warp, [...readWifColors(donor).warp, ...readWifColors(donor).warp]);
  assert.throws(() => applyWifColorway(diamond, donor, {axis: 'warp'}), /经线数量不匹配/);
  assert.throws(() => applyWifColorway(herringbone, donor, alignment), /不裁切或补尾/);
  assert.throws(() => applyWifColorway(herringbone, herringbone, {axis: 'warp'}), /色序不完整/);
});

test('direct RGB paint creates a palette for only the selected uncolored line range', () => {
  const result = paintWifColorRange(herringbone, {axis: 'weft', start: 3, end: 6, rgb: [224, 49, 49]});
  const colors = readWifColors(result.source);
  assert.deepEqual(result.changed, {warp: 0, weft: 4});
  assert.deepEqual(colors.weft.slice(0, 2), [null, null]);
  assert.deepEqual(colors.weft.slice(2, 6), Array(4).fill([224, 49, 49]));
  assert.deepEqual(colors.weft.slice(6), Array(18).fill(null));
  const input = readRawWifSections(herringbone);
  const output = readRawWifSections(result.source);
  for (const key of ['WEAVING', 'WARP', 'WEFT', 'THREADING', 'TIEUP', 'TREADLING', 'NOTES']) {
    assert.equal(output.get(key).trimEnd(), input.get(key).trimEnd());
  }
  assert.throws(() => paintWifColorRange(herringbone, {axis: 'weft', start: 25, end: 25, rgb: [1, 2, 3]}), /超出当前稿/);
  assert.throws(() => paintWifColorRange(herringbone, {axis: 'weft', start: 6, end: 5, rgb: [1, 2, 3]}), /递增/);
});

test('direct RGB paint reuses an exact existing palette entry and accumulates a second color', () => {
  const first = paintWifColorRange(diamond, {axis: 'warp', start: 2, end: 4, rgb: [150, 20, 20]});
  assert.deepEqual(first.changed, {warp: 0, weft: 0});
  const second = paintWifColorRange(first.source, {axis: 'warp', start: 8, end: 9, rgb: [20, 82, 160]});
  const sections = readRawWifSections(second.source);
  assert.match(sections.get('COLOR PALETTE'), /Entries=3/);
  assert.deepEqual(readWifColors(second.source).warp.slice(7, 9), [[20, 82, 160], [20, 82, 160]]);
  assert.deepEqual(readWifColors(second.source).warp.slice(1, 4), Array(3).fill([150, 20, 20]));
  assert.deepEqual(second.changed, {warp: 2, weft: 0});
  const before = readRawWifSections(diamond);
  const after = readRawWifSections(second.source);
  for (const key of ['WEAVING', 'WARP', 'WEFT', 'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN', 'NOTES']) {
    assert.equal(after.get(key)?.trimEnd() ?? null, before.get(key)?.trimEnd() ?? null);
  }
});
