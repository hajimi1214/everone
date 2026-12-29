import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createMegadoHandoff, suggestMegadoFilename, MEGADO_WIF_HELP} from '../public/floatkeeper/megado-handoff.mjs';
import {convertToLiftplan} from '../public/floatkeeper/liftplan-export.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

test('Megado profile converts an open WIF without changing any interlacement', () => {
  const before = parseWholeWif(source);
  const result = createMegadoHandoff(source, {filename: 'Pankratz01.wif', shafts: 16});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.original, {mode: 'tieup', rows: 24, columns: 48, shafts: 4, risingShed: true});
  assert.equal(parseWholeWif(result.output.source).mode, 'liftplan');
  assert.deepEqual(parseWholeWif(result.output.source).cells, before.cells);
  assert.equal(result.output.columns, 48);
  assert.ok(result.warnings.some(warning => warning.includes('不代表 Megado 兼容性')));
});

test('filename and declared loom capacity block output instead of truncating or renumbering', () => {
  assert.equal(suggestMegadoFilename('a very-long-name-with-punctuation.wif'), 'averylongnamewithpunctuat.wif');
  assert.equal(suggestMegadoFilename('织布稿.wif'), 'megado.wif');
  assert.equal(MEGADO_WIF_HELP, 'https://louet.zendesk.com/hc/en-us/articles/360059549013');
  const invalidName = createMegadoHandoff(source, {filename: 'unsafe-name.wif', shafts: 16});
  assert.equal(invalidName.status, 'blocked');
  assert.equal(invalidName.output, null);
  assert.match(invalidName.blockers.join(' '), /29 位/u);
  const overCapacity = createMegadoHandoff(source.replace(/Shafts=4/u, 'Shafts=17'),
    {filename: 'Overcap01.wif', shafts: 16});
  assert.equal(overCapacity.status, 'blocked');
  assert.match(overCapacity.blockers.join(' '), /超过所选容量/u);
});

test('private chapters never leak names or contents and block only implicit action conversion', () => {
  const privateSource = source + '\n[PRIVATE Loom Unique Draft Map]\nPrivateTreadlingSecret=do-not-export-this-name-or-value\n';
  const blocked = createMegadoHandoff(privateSource, {filename: 'Private01.wif', shafts: 16});
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.output, null);
  assert.deepEqual(blocked.inventory.at(-1), {section: 'PRIVATE', description: '存在不透明私有节；节名与内容均未披露。'});
  assert.equal(JSON.stringify(blocked).includes('Unique Draft Map'), false);
  assert.equal(JSON.stringify(blocked).includes('do-not-export-this-name-or-value'), false);

  const native = convertToLiftplan(source).source + '\n[PRIVATE Loom Unique Draft Map]\nVendorOpaqueCode=do-not-report\n';
  const passthrough = createMegadoHandoff(native, {filename: 'Native01.wif', shafts: 32});
  assert.equal(passthrough.status, 'ready');
  assert.equal(passthrough.output.source, native);
  assert.match(passthrough.warnings.join(' '), /不透明私有节/u);
});
