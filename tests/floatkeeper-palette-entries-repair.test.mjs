import assert from 'node:assert/strict';
import test from 'node:test';
import {repairMissingPaletteEntries} from '../public/floatkeeper/palette-entries-repair.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';
import { parseWholeWif } from '../public/floatkeeper/whole-wif.mjs';

const paletteColors = Object.freeze({
  1: [12, 34, 56],
  2: [210, 180, 90],
  3: [1, 2, 3]
});

function makeWif({
  representation = 'both',
  lineEnding = '\n',
  bom = false,
  entries = null,
  form = 'RGB',
  range = '0,255',
  tableRows = ['1=12,34,56', '2=210,180,90'],
  warpReferences = [1, 2, 1, 2],
  weftReferences = [2, 1, 2],
  risingShed = 'yes',
  contents = {}
} = {}) {
  const declarations = new Map([
    ['WEAVING', 'yes'],
    ['WARP', 'yes'],
    ['WEFT', 'yes'],
    ['THREADING', 'yes'],
    ...(representation !== 'liftplan' ? [['TIEUP', 'yes'], ['TREADLING', 'yes']] : []),
    ...(representation !== 'tieup' ? [['LIFTPLAN', 'yes']] : []),
    ['COLOR PALETTE', 'yes'],
    ['COLOR TABLE', 'yes'],
    ['WARP COLORS', 'yes'],
    ['WEFT COLORS', 'yes']
  ]);
  for (const [name, enabled] of Object.entries(contents)) {
    if (enabled === null) declarations.delete(name);
    else declarations.set(name, enabled);
  }

  const paletteRows = [
    entries === null ? null : 'Entries=' + entries,
    'Range=' + range,
    'Form=' + form
  ].filter(row => row !== null);
  const sections = [
    ['WIF', 'Version=1.1'],
    ['CONTENTS', [...declarations].map(([name, enabled]) => name + '=' + enabled).join('\n')],
    ['WEAVING', 'Shafts=2\nTreadles=' + (representation === 'liftplan' ? 0 : 2)
      + '\nRising Shed=' + risingShed],
    ['WARP', 'Threads=4'],
    ['WEFT', 'Threads=3'],
    ['THREADING', '1=1\n2=2\n3=1\n4=2'],
    ...(representation !== 'liftplan' ? [
      ['TIEUP', '1=1\n2=2'],
      ['TREADLING', '1=1\n2=2\n3=1']
    ] : []),
    ...(representation !== 'tieup' ? [
      ['LIFTPLAN', '1=1\n2=2\n3=1']
    ] : []),
    ['COLOR PALETTE', paletteRows.join('\n')],
    ['COLOR TABLE', tableRows.join('\n')],
    ['WARP COLORS', warpReferences.map((reference, index) => (index + 1) + '=' + reference).join('\n')],
    ['WEFT COLORS', weftReferences.map((reference, index) => (index + 1) + '=' + reference).join('\n')]
  ];
  const source = sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n';
  return (bom ? '\uFEFF' : '') + (lineEnding === '\n' ? source : source.replaceAll('\n', lineEnding));
}

function expectedColors(references) {
  return references.map(reference => [...paletteColors[reference]]);
}

function assertCompleteColors(result, warpReferences, weftReferences) {
  assert.equal(result.beforeColors.complete, false);
  assert.equal(result.afterColors.complete, true);
  assert.deepEqual(result.afterColors.warp, expectedColors(warpReferences));
  assert.deepEqual(result.afterColors.weft, expectedColors(weftReferences));
  assert.equal(result.afterColors.warp.every(color => Array.isArray(color)), true);
  assert.equal(result.afterColors.weft.every(color => Array.isArray(color)), true);
  assert.deepEqual(result.restoredColors, {warp: warpReferences.length, weft: weftReferences.length});
  assert.equal(result.colorRows, 2);
}

test('repairs a missing Entries declaration with exactly one inserted line', () => {
  const source = makeWif();
  const expected = source.replace('[COLOR PALETTE]\n', '[COLOR PALETTE]\nEntries=2\n');
  const before = parseWholeWif(source);
  const result = repairMissingPaletteEntries(source);
  const after = parseWholeWif(result.source);

  assert.equal(result.source, expected);
  assert.deepEqual(result.added, {section: 'COLOR PALETTE', key: 'Entries', value: 2});
  assert.equal(result.sameCore, true);
  assert.deepEqual(after, before);
  assert.deepEqual(result.beforeColors.warp, Array(4).fill(null));
  assert.deepEqual(result.beforeColors.weft, Array(3).fill(null));
  assertCompleteColors(result, [1, 2, 1, 2], [2, 1, 2]);
  assert.equal(readWifColors(result.source).complete, true);
});

test('preserves BOM and CRLF while inserting the repair line', () => {
  const source = makeWif({bom: true, lineEnding: '\r\n'});
  const expected = source.replace('[COLOR PALETTE]\r\n', '[COLOR PALETTE]\r\nEntries=2\r\n');
  const result = repairMissingPaletteEntries(source);

  assert.equal(result.source, expected);
  assert.equal(result.source.startsWith('\uFEFF'), true);
  assert.equal(result.source.replaceAll('\r\n', '').includes('\r'), false);
  assert.equal(result.source.replaceAll('\r\n', '').includes('\n'), false);
  assert.equal(result.afterColors.complete, true);
});

test('rejects a WIF that already declares Entries', () => {
  assert.throws(() => repairMissingPaletteEntries(makeWif({entries: 2})));
});

test('rejects a palette or table that is not enabled', () => {
  for (const section of ['COLOR PALETTE', 'COLOR TABLE']) {
    for (const enabled of ['no', null]) {
      assert.throws(() => repairMissingPaletteEntries(makeWif({contents: {[section]: enabled}})));
    }
  }
});

test('rejects non-contiguous COLOR TABLE numbering', () => {
  assert.throws(() => repairMissingPaletteEntries(makeWif({
    tableRows: ['1=12,34,56', '3=210,180,90'],
    warpReferences: [1, 1, 1, 1],
    weftReferences: [1, 1, 1]
  })));
});

test('rejects malformed RGB used by a WARP or WEFT line', () => {
  assert.throws(() => repairMissingPaletteEntries(makeWif({
    tableRows: ['1=12,34,56', '2=210,180,not-a-number']
  })));
});

test('rejects an invalid per-line palette reference', () => {
  assert.throws(() => repairMissingPaletteEntries(makeWif({warpReferences: [1, 3, 1, 2]})));
});

test('rejects unreadable RGB form or range before changing the source', () => {
  for (const options of [{form: 'HSV'}, {range: '255,0'}, {range: '0,not-a-number'}]) {
    const source = makeWif(options);
    assert.throws(() => repairMissingPaletteEntries(source));
  }
});

test('rejects an unused COLOR TABLE row in a synthetic TIEUP plus TREADLING WIF', () => {
  const source = makeWif({representation: 'tieup',
    tableRows: ['1=12,34,56', '2=210,180,90', '3=1,2,3']});
  assert.throws(() => repairMissingPaletteEntries(source));
});

test('rejects an unused COLOR TABLE row in a synthetic LIFTPLAN WIF', () => {
  const source = makeWif({representation: 'liftplan', risingShed: 'no',
    tableRows: ['1=12,34,56', '2=210,180,90', '3=1,2,3'],
    warpReferences: [2, 1, 2, 1], weftReferences: [1, 2, 1]});
  assert.throws(() => repairMissingPaletteEntries(source));
});

