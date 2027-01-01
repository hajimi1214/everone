import assert from 'node:assert/strict';
import test from 'node:test';
import {createBitmapAuditRecord, createBitmapReferenceRecord, readBitmapAuditRecord} from '../public/floatkeeper/bitmap-audit-record.mjs';

const audit = {columns: 2, rows: 2, exact: true, identityMismatchCount: 0, bestMismatchCount: 0,
  bestTransforms: ['identity'], transforms: [{key: 'identity', mismatchCount: 0, mismatches: []}]};

test('bitmap audit record round-trips binary baseline, conversion and audit result', () => {
  const record = createBitmapAuditRecord({reference: {name: 'draft.png', columns: 2, rows: 2,
    cells: Uint8Array.from([1, 0, 0, 1]), conversion: {threshold: 128, invert: false, mirrorHorizontal: true,
      flipVertical: false, orientation: 'rotate-90-clockwise',
      resampling: {sourceColumns: 2, sourceRows: 3, outputColumns: 2, outputRows: 2, method: 'area-majority'}}},
    audit, currentWifSha256: 'a'.repeat(64)});
  const parsed = readBitmapAuditRecord(JSON.stringify(record));
  assert.deepEqual([...parsed.reference.cells], [1, 0, 0, 1]);
  assert.deepEqual(parsed.reference.conversion, {threshold: 128, invert: false, mirrorHorizontal: true,
    flipVertical: false, orientation: 'rotate-90-clockwise',
    resampling: {sourceColumns: 2, sourceRows: 3, outputColumns: 2, outputRows: 2, method: 'area-majority'}});
  assert.equal(parsed.currentWifSha256, 'a'.repeat(64));
  assert.deepEqual(parsed.audit.bestTransforms, ['identity']);
});

test('portable preflight reference preserves the final grid and exact image conversion without a prior WIF', () => {
  const record = createBitmapReferenceRecord({reference: {name: 'draft.png', columns: 3, rows: 2,
    cells: Uint8Array.from([0, 1, 1, 1, 0, 0]), conversion: {threshold: 112, invert: false,
      mirrorHorizontal: true, flipVertical: false, orientation: 'original',
      resampling: {sourceColumns: 3, sourceRows: 2, outputColumns: 3, outputRows: 2, method: 'none'}}}});
  assert.equal(record.format, 'everday-floatkeeper-bitmap-reference');
  assert.equal(record.version, 1);
  assert.equal(Object.hasOwn(record, 'audit'), false);
  assert.equal(Object.hasOwn(record, 'currentWifSha256'), false);
  assert.match(JSON.stringify(record), /mirrorHorizontal/);
  const loaded = readBitmapAuditRecord(JSON.stringify(record));
  assert.equal(loaded.referenceOnly, true);
  assert.equal(loaded.currentWifSha256, null);
  assert.equal(loaded.audit, null);
  assert.deepEqual([...loaded.reference.cells], [0, 1, 1, 1, 0, 0]);
  assert.deepEqual(loaded.reference.conversion.resampling, {sourceColumns: 3, sourceRows: 2,
    outputColumns: 3, outputRows: 2, method: 'none'});
});

test('portable preflight references reject invalid grids and unexpected top-level fields', () => {
  const record = createBitmapReferenceRecord({reference: {name: 'draft.png', columns: 2, rows: 2,
    cells: [0, 1, 1, 0], conversion: null}});
  assert.throws(() => readBitmapAuditRecord({...record, extra: true}));
  assert.throws(() => readBitmapAuditRecord({...record, reference: {...record.reference, grid: ['02', '11']}}));
  assert.throws(() => readBitmapAuditRecord({...record, claims: [null]}));
});

test('version-one bitmap audit records without an orientation retain their original-axis meaning', () => {
  const record = createBitmapAuditRecord({reference: {name: 'old.png', columns: 2, rows: 2,
    cells: [1, 0, 0, 1], conversion: {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false}}, audit});
  record.version = 1;
  delete record.reference.conversion.orientation;
  delete record.reference.conversion.resampling;
  assert.deepEqual(readBitmapAuditRecord(record).reference.conversion, {threshold: 128, invert: false,
    mirrorHorizontal: false, flipVertical: false, orientation: 'original', resampling: null});
});

test('version-two bitmap audit records retain direction and default to no resampling', () => {
  const record = createBitmapAuditRecord({reference: {name: 'older.png', columns: 2, rows: 2, cells: [1, 0, 0, 1],
    conversion: {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false, orientation: 'transpose'}}, audit});
  record.version = 2;
  delete record.reference.conversion.resampling;
  assert.equal(readBitmapAuditRecord(record).reference.conversion.orientation, 'transpose');
  assert.equal(readBitmapAuditRecord(record).reference.conversion.resampling, null);
});

test('bitmap audit record version two rejects unknown orientation metadata', () => {
  assert.throws(() => createBitmapAuditRecord({reference: {name: 'bad.png', columns: 2, rows: 2, cells: [0, 1, 1, 0],
    conversion: {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false, orientation: 'guess'}}, audit}));
});

test('bitmap audit record rejects malformed baseline and identity fields', () => {
  assert.throws(() => readBitmapAuditRecord(JSON.stringify({format: 'everday-floatkeeper-bitmap-roundtrip', version: 1,
    reference: {name: 'x', columns: 2, rows: 1, grid: ['02'], conversion: null}, currentWifSha256: null, audit})));
  assert.throws(() => readBitmapAuditRecord(JSON.stringify({format: 'everday-floatkeeper-bitmap-roundtrip', version: 1,
    reference: {name: 'x', columns: 2, rows: 1, grid: ['00'], conversion: null}, currentWifSha256: 'bad', audit})));
  assert.throws(() => createBitmapAuditRecord({reference: {name: 'x', columns: 2, rows: 1, cells: [0, 0], conversion: null}, audit: null}));
});
