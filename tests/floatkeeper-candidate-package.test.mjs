import assert from 'node:assert/strict';
import test from 'node:test';
import {createCandidatePackage, readCandidatePackage, MAX_CANDIDATE_PACKAGE_BYTES} from '../public/floatkeeper/candidate-package.mjs';

const payload = {currentWif: '[WIF]\ncurrent\n', candidateWif: '[WIF]\ncandidate\n', reviewText: JSON.stringify({format: 'everone-floatkeeper-candidate-review', version: 1}) + '\n'};

test('candidate package preserves current/candidate WIFs and review JSON with fixed manifest hashes', async () => {
  const archive = await createCandidatePackage(payload);
  const result = await readCandidatePackage(archive);
  assert.equal(result.currentWif, payload.currentWif);
  assert.equal(result.candidateWif, payload.candidateWif);
  assert.equal(result.reviewText, payload.reviewText);
  assert.deepEqual([...Object.keys(result.manifest.files)], ['current.wif', 'candidate.wif', 'review.json']);
  assert.equal(result.manifest.format, 'everone-floatkeeper-candidate-package');
  assert.equal(result.manifest.version, 1);
  assert.deepEqual(await readCandidatePackage(new Blob([archive])), result);
});

test('candidate package rejects CRC corruption and oversized input before reading', async () => {
  const archive = await createCandidatePackage(payload);
  const corrupt = new Uint8Array(archive); corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(readCandidatePackage(corrupt), /CRC32|目录|manifest|条目/u);
  let read = false;
  await assert.rejects(readCandidatePackage({size: MAX_CANDIDATE_PACKAGE_BYTES + 1,
    async arrayBuffer() { read = true; return new ArrayBuffer(0); }}), /32 MiB/u);
  assert.equal(read, false);
});
