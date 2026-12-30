import assert from 'node:assert/strict';
import test from 'node:test';
import {createBitmapWif, createTc2BitmapTiff, createTc2HandoffPackage, minimumShaftsForBinaryDrawdown, parseBinaryDrawdownText, readTc2HandoffPackage, resampleBinaryDrawdown, thresholdBitmapPixels,
  transformBinaryDrawdown} from '../public/floatkeeper/bitmap-wif.mjs';
import {readStoredEntries, zipStored} from '../public/floatkeeper/handoff-package.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

function rgba(values) {
  return Uint8ClampedArray.from(values.flatMap(value => [value, value, value, 255]));
}

test('bitmap WIF preserves asymmetric pixels and groups identical warp histories', () => {
  const cells = [1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0];
  const result = createBitmapWif({columns: 4, rows: 3, cells, sourceName: 'draft[1].png',
    conversion: {threshold: 128, invert: false, mirrorHorizontal: true, flipVertical: false}});
  const parsed = parseWholeWif(result.source);
  assert.equal(result.columns, 4);
  assert.equal(result.rows, 3);
  assert.equal(result.shafts, 3);
  assert.deepEqual(parsed.threading, [1, 2, 1, 3]);
  assert.deepEqual(parsed.cells, cells);
  assert.deepEqual(parsed.effectiveLiftplan, [[1], [1, 2], [1]]);
  assert.match(result.source, /Treadles=0/u);
  assert.match(result.source, /Source Program=EVERDAY Lab binary drawdown draft1.png/u);
  assert.match(result.source, /Grayscale threshold=128/u);
  assert.match(result.source, /mirror horizontal=true/u);
  assert.match(result.source, /Binary-grid orientation=original/u);
});

test('minimum shaft preflight counts identical complete warp histories on the selected grid', () => {
  assert.equal(minimumShaftsForBinaryDrawdown({columns: 4, rows: 3,
    cells: [1, 0, 1, 0, 1, 1, 1, 0, 1, 0, 1, 0]}), 3);
  assert.equal(minimumShaftsForBinaryDrawdown({columns: 3, rows: 2, cells: [0, 0, 0, 0, 0, 0]}), 1);
  assert.throws(() => minimumShaftsForBinaryDrawdown({columns: 2, rows: 2, cells: [0, 2, 0, 1]}));
});

test('TC2 TIFF is uncompressed bilevel and stores the first pick at the image bottom', () => {
  const result = createTc2BitmapTiff({columns: 5, rows: 3,
    cells: [1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1]});
  const view = new DataView(result.bytes.buffer);
  assert.deepEqual([...result.bytes.slice(0, 4)], [0x49, 0x49, 42, 0]);
  assert.equal(view.getUint16(8, true), 10);
  const entries = new Map();
  for (let index = 0; index < 10; index += 1) {
    const offset = 10 + index * 12;
    entries.set(view.getUint16(offset, true), {type: view.getUint16(offset + 2, true), value: view.getUint32(offset + 8, true)});
  }
  assert.deepEqual([entries.get(256).value, entries.get(257).value, entries.get(258).value], [5, 3, 1]);
  assert.equal(entries.get(259).value, 1);
  assert.equal(entries.get(262).value, 0);
  assert.equal(entries.get(274).value, 1);
  const pixelOffset = entries.get(273).value;
  assert.equal(entries.get(279).value, 3);
  assert.deepEqual([...result.bytes.slice(pixelOffset, pixelOffset + 3)], [0x28, 0x40, 0x98]);
  assert.equal(result.bytes.byteLength, pixelOffset + 3);
  assert.throws(() => createTc2BitmapTiff({columns: 2, rows: 2, cells: [0, 2, 0, 1]}));
});

test('TC2 handoff package binds the final TIFF, binary rows, assumptions and hashes', async () => {
  const archive = await createTc2HandoffPackage({sourceName: 'Grid [1].png', columns: 3, rows: 2,
    cells: [1, 0, 1, 0, 1, 0]});
  const entries = readStoredEntries(archive, ['tc2-pattern.tif', 'drawdown.json', 'README.txt', 'tc2-review.html', 'manifest.json']);
  const drawing = JSON.parse(new TextDecoder().decode(entries.get('drawdown.json')));
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
  assert.deepEqual(drawing.cells, ['101', '010']);
  assert.equal(drawing.sourceName, 'Grid 1.png');
  assert.equal(drawing.rowOrder.includes('image bottom'), true);
  assert.equal(manifest.format, 'everday-floatkeeper-tc2-handoff');
  assert.deepEqual(Object.keys(manifest.files).sort(), ['README.txt', 'drawdown.json', 'tc2-pattern.tif', 'tc2-review.html']);
  assert.equal(manifest.files['tc2-pattern.tif'].bytes, entries.get('tc2-pattern.tif').length);
  assert.match(new TextDecoder().decode(entries.get('README.txt')), /does not certify/u);
  assert.match(new TextDecoder().decode(entries.get('tc2-review.html')), /TC2 格网复核/u);
  const replayed = await readTc2HandoffPackage(archive);
  assert.deepEqual([...replayed.drawdown.cells], [1, 0, 1, 0, 1, 0]);
  assert.equal(replayed.reviewAvailable, true);
  assert.deepEqual([...replayed.tiff], [...entries.get('tc2-pattern.tif')]);
  const legacyManifest = {...manifest, files: Object.fromEntries(Object.entries(manifest.files)
    .filter(([name]) => name !== 'tc2-review.html'))};
  const legacyArchive = zipStored([['tc2-pattern.tif', entries.get('tc2-pattern.tif')],
    ['drawdown.json', entries.get('drawdown.json')], ['README.txt', entries.get('README.txt')],
    ['manifest.json', new TextEncoder().encode(JSON.stringify(legacyManifest, null, 2) + '\n')]]);
  const legacyReplay = await readTc2HandoffPackage(legacyArchive);
  assert.equal(legacyReplay.reviewAvailable, false);
  assert.deepEqual([...legacyReplay.drawdown.cells], [1, 0, 1, 0, 1, 0]);
  const changedTiff = Uint8Array.from(entries.get('tc2-pattern.tif'));
  changedTiff[changedTiff.length - 1] ^= 0x80;
  const tampered = zipStored([['tc2-pattern.tif', changedTiff], ['drawdown.json', entries.get('drawdown.json')],
    ['README.txt', entries.get('README.txt')], ['tc2-review.html', entries.get('tc2-review.html')],
    ['manifest.json', entries.get('manifest.json')]]);
  await assert.rejects(readTc2HandoffPackage(tampered), /SHA-256 不符/u);
  const conversion = {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false,
    orientation: 'rotate-90-clockwise', resampling: {sourceColumns: 2, sourceRows: 3,
      outputColumns: 3, outputRows: 2, method: 'area-majority'}};
  const withConversion = await createTc2HandoffPackage({sourceName: 'converted bitmap', columns: 3, rows: 2,
    cells: [1, 0, 1, 0, 1, 0], conversion});
  const reloaded = await readTc2HandoffPackage(withConversion);
  assert.deepEqual(reloaded.drawdown.conversion, conversion);
  const repacked = await createTc2HandoffPackage({...reloaded.drawdown, conversion: reloaded.drawdown.conversion});
  assert.deepEqual((await readTc2HandoffPackage(repacked)).drawdown.conversion, conversion);
});

test('text matrices preserve explicit row order and flat issue-grid input', () => {
  const flat = parseBinaryDrawdownText('0 1 1 1 0 1 0 0 1', 3);
  assert.equal(flat.rows, 3);
  assert.deepEqual([...flat.cells], [0, 1, 1, 1, 0, 1, 0, 0, 1]);
  const rows = parseBinaryDrawdownText('011\n1,0,1\n0|0|1', 3);
  assert.deepEqual([rows.columns, rows.rows], [3, 3]);
  assert.deepEqual([...rows.cells], [...flat.cells]);
  const wif = createBitmapWif(flat);
  assert.match(wif.source, /One source bit per crossing/u);
  assert.deepEqual(parseWholeWif(wif.source).cells, [...flat.cells]);
});

test('binary matrix orientation transforms preserve every cell and swap dimensions only when axes swap', () => {
  const source = {columns: 3, rows: 2, cells: [1, 0, 0, 0, 0, 0]};
  const cases = [
    ['original', 3, 2, [1, 0, 0, 0, 0, 0]],
    ['mirror-horizontal', 3, 2, [0, 0, 1, 0, 0, 0]],
    ['mirror-vertical', 3, 2, [0, 0, 0, 1, 0, 0]],
    ['rotate-180', 3, 2, [0, 0, 0, 0, 0, 1]],
    ['transpose', 2, 3, [1, 0, 0, 0, 0, 0]],
    ['rotate-90-clockwise', 2, 3, [0, 1, 0, 0, 0, 0]],
    ['rotate-90-counterclockwise', 2, 3, [0, 0, 0, 0, 1, 0]],
    ['anti-transpose', 2, 3, [0, 0, 0, 0, 0, 1]]
  ];
  for (const [orientation, columns, rows, cells] of cases) {
    const result = transformBinaryDrawdown(source, orientation);
    assert.deepEqual([result.columns, result.rows, [...result.cells]], [columns, rows, cells], orientation);
  }
  assert.deepEqual([...source.cells], [1, 0, 0, 0, 0, 0]);
  assert.throws(() => transformBinaryDrawdown(source, 'guess'));
});

test('target-grid resampling offers AdaCAD-style floor sampling and exact area-majority with center tie-break', () => {
  const source = {columns: 3, rows: 2, cells: [1, 0, 0, 0, 0, 1]};
  const nearest = resampleBinaryDrawdown(source, 2, 1, 'nearest');
  assert.deepEqual([nearest.columns, nearest.rows, [...nearest.cells]], [2, 1, [1, 0]]);
  const majority = resampleBinaryDrawdown({columns: 2, rows: 2, cells: [1, 0, 0, 0]}, 1, 1, 'area-majority');
  assert.deepEqual([...majority.cells], [0]);
  const tie = resampleBinaryDrawdown({columns: 2, rows: 2, cells: [1, 0, 0, 1]}, 1, 1, 'area-majority');
  assert.deepEqual([...tie.cells], [1]);
  const expanded = resampleBinaryDrawdown({columns: 2, rows: 1, cells: [1, 0]}, 4, 1, 'nearest');
  assert.deepEqual([...expanded.cells], [1, 1, 0, 0]);
  assert.throws(() => resampleBinaryDrawdown(source, 2, 1, 'guess'));
});

test('thresholding composites transparency over white and applies explicit orientation controls', () => {
  const pixels = rgba([0, 255, 255, 255]);
  assert.deepEqual([...thresholdBitmapPixels({pixels, columns: 2, rows: 2, threshold: 128}).cells], [1, 0, 0, 0]);
  assert.deepEqual([...thresholdBitmapPixels({pixels, columns: 2, rows: 2, threshold: 128, mirrorHorizontal: true}).cells], [0, 1, 0, 0]);
  assert.deepEqual([...thresholdBitmapPixels({pixels, columns: 2, rows: 2, threshold: 128, flipVertical: true}).cells], [0, 0, 1, 0]);
  assert.deepEqual([...thresholdBitmapPixels({pixels, columns: 2, rows: 2, threshold: 128, invert: true}).cells], [0, 1, 1, 1]);
});

test('bitmap WIF provenance accepts and preserves the selected binary-grid orientation', () => {
  const result = createBitmapWif({columns: 2, rows: 3, cells: [0, 1, 0, 0, 0, 0], conversion: {
    threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false, orientation: 'rotate-90-clockwise',
    resampling: {sourceColumns: 3, sourceRows: 2, outputColumns: 2, outputRows: 3, method: 'area-majority'}}});
  assert.match(result.source, /Binary-grid orientation=rotate-90-clockwise/u);
  assert.match(result.source, /Resampling=area-majority; oriented input=3x2; output=2x3/u);
  assert.deepEqual([...parseWholeWif(result.source).cells], [0, 1, 0, 0, 0, 0]);
  assert.throws(() => createBitmapWif({columns: 2, rows: 3, cells: [0, 1, 0, 0, 0, 0], conversion: {
    threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false, orientation: 'guess'}}));
  assert.throws(() => createBitmapWif({columns: 2, rows: 3, cells: [0, 1, 0, 0, 0, 0], conversion: {
    threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false, resampling: {
      sourceColumns: 3, sourceRows: 2, outputColumns: 3, outputRows: 2, method: 'nearest'}}}));
});

test('bitmap WIF rejects malformed dimensions, cells, pixels and options', () => {
  assert.throws(() => parseBinaryDrawdownText('', 3));
  assert.throws(() => parseBinaryDrawdownText('0 1 x', 3));
  assert.throws(() => parseBinaryDrawdownText('0 1 0\n1 0', 3));
  assert.throws(() => parseBinaryDrawdownText('0 1 0 1', 3));
  assert.throws(() => parseBinaryDrawdownText('0 1', 0));
  assert.throws(() => createBitmapWif({columns: 0, rows: 1, cells: []}));
  assert.throws(() => createBitmapWif({columns: 2, rows: 2, cells: [0, 1, 2, 0]}));
  assert.throws(() => createBitmapWif({columns: 2, rows: 2, cells: [0, 1, 0]}));
  assert.throws(() => thresholdBitmapPixels({pixels: new Uint8Array(3), columns: 1, rows: 1, threshold: 128}));
  assert.throws(() => thresholdBitmapPixels({pixels: rgba([0]), columns: 1, rows: 1, threshold: 256}));
  assert.throws(() => thresholdBitmapPixels({pixels: rgba([0]), columns: 1, rows: 1, threshold: 128, invert: 1}));
  assert.throws(() => createBitmapWif({columns: 1025, rows: 1, cells: new Uint8Array(1025)}));
  assert.throws(() => createBitmapWif({columns: 1, rows: 1, cells: [0], sourceName: '',
    conversion: {threshold: 128, invert: false, mirrorHorizontal: false}}));
});

test('bitmap WIF round-trips the full 512 by 512 draft above the former UI limit', () => {
  const columns = 512;
  const rows = 512;
  const cells = new Uint8Array(columns * rows);
  let seed = 0x12345678;
  for (let index = 0; index < cells.length; index += 1) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    cells[index] = Number((seed >>> 30) !== 0);
  }
  const result = createBitmapWif({columns, rows, cells});
  assert.ok(new TextEncoder().encode(result.source).byteLength > 512 * 1024);
  assert.deepEqual([result.columns, result.rows], [columns, rows]);
  assert.ok(result.source.includes('[LIFTPLAN]'));
  assert.ok(result.shafts > 0 && result.shafts <= columns);
});

test('blank bitmap emits explicit zero actions and remains a valid WIF', () => {
  const result = createBitmapWif({columns: 3, rows: 2, cells: [0, 0, 0, 0, 0, 0]});
  const parsed = parseWholeWif(result.source);
  assert.equal(result.shafts, 1);
  assert.deepEqual(parsed.effectiveLiftplan, [[], []]);
  assert.deepEqual(parsed.cells, [0, 0, 0, 0, 0, 0]);
});
