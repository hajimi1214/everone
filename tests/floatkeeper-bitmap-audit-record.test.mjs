import assert from 'node:assert/strict';
import test from 'node:test';
import {createBitmapAuditRecord, readBitmapAuditRecord} from '../public/floatkeeper/bitmap-audit-record.mjs';

const audit = {columns: 2, rows: 2, exact: true, identityMismatchCount: 0, bestMismatchCount: 0,
  bestTransforms: ['identity'], transforms: [{key: 'identity', mismatchCount: 0, mismatches: []}]};

test('bitmap audit record round-trips binary baseline, conversion and audit result', () => {
  const record = createBitmapAuditRecord({reference: {name: 'draft.png', columns: 2, rows: 2,
    cells: Uint8Array.from([1, 0, 0, 1]), conversion: {threshold: 128, invert: false, mirrorHorizontal: true,
      flipVertical: false, orientation: 'rotate-90-clockwise'}},
    audit, currentWifSha256: 'a'.repeat(64)});
  const parsed = readBitmapAuditRecord(JSON.stringify(record));
  assert.deepEqual([...parsed.reference.cells], [1, 0, 0, 1]);
  assert.deepEqual(parsed.reference.conversion, {threshold: 128, invert: false, mirrorHorizontal: true,
    flipVertical: false, orientation: 'rotate-90-clockwise'});
  assert.equal(parsed.currentWifSha256, 'a'.repeat(64));
  assert.deepEqual(parsed.audit.bestTransforms, ['identity']);
});

test('version-one bitmap audit records without an orientation retain their original-axis meaning', () => {
  const record = createBitmapAuditRecord({reference: {name: 'old.png', columns: 2, rows: 2,
    cells: [1, 0, 0, 1], conversion: {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false}}, audit});
  record.version = 1;
  delete record.reference.conversion.orientation;
  assert.deepEqual(readBitmapAuditRecord(record).reference.conversion, {threshold: 128, invert: false,
    mirrorHorizontal: false, flipVertical: false, orientation: 'original'});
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
