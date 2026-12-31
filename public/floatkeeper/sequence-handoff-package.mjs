import {MAX_WIF_BYTES} from './whole-wif.mjs';
import {MAX_HANDOFF_BYTES, readHandoffBytes, readStoredEntries, zipStored} from './handoff-package.mjs';
import {verifySequenceRecord} from './sequence-record.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const names = ['input.wif', 'candidate.wif', 'record.json', 'manifest.json'];

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function manifestMetadata(metadata, bytes, label) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
    || metadata.bytes !== bytes.length || typeof metadata.sha256 !== 'string'
    || !/^[0-9a-f]{64}$/u.test(metadata.sha256)) throw new TypeError('序列交接包 ' + label + ' manifest 无效。');
}

export async function createSequenceHandoffPackage({sourceWif, candidateWif, recordText}) {
  if (typeof sourceWif !== 'string' || typeof candidateWif !== 'string' || typeof recordText !== 'string') {
    throw new TypeError('序列交接包须提供原 WIF、候选 WIF 和 JSON 求解记录。');
  }
  const inputBytes = encoder.encode(sourceWif); const candidateBytes = encoder.encode(candidateWif);
  const recordBytes = encoder.encode(recordText);
  if (inputBytes.byteLength > MAX_WIF_BYTES || candidateBytes.byteLength > MAX_WIF_BYTES
    || recordBytes.byteLength > 2 * 1024 * 1024) throw new RangeError('序列交接包的 WIF／记录超出单项大小上限。');
  const replay = await verifySequenceRecord({source: sourceWif, recordText});
  if (replay.candidateSource !== candidateWif) throw new RangeError('候选 WIF 与完整求解记录重放不同；不打包。');
  const manifest = {format: 'everone-floatkeeper-sequence-handoff', version: 1,
    files: {'input.wif': {bytes: inputBytes.length, sha256: await sha256(inputBytes)},
      'candidate.wif': {bytes: candidateBytes.length, sha256: await sha256(candidateBytes)},
      'record.json': {bytes: recordBytes.length, sha256: await sha256(recordBytes)}},
    claims: ['The original WIF, replayable finite-domain sequence record and exact unadopted candidate are byte-bound in this package.',
      'The receiver must independently replay the record; the manifest does not authenticate authorship or physical suitability.']};
  const archive = zipStored([['input.wif', inputBytes], ['candidate.wif', candidateBytes], ['record.json', recordBytes],
    ['manifest.json', encoder.encode(JSON.stringify(manifest, null, 2) + '\n')]]);
  if (archive.byteLength > MAX_HANDOFF_BYTES) throw new RangeError('序列交接包超过 32 MiB 上限。');
  return archive;
}

export async function readSequenceHandoffPackage(input) {
  const bytes = await readHandoffBytes(input);
  const entries = readStoredEntries(bytes, names);
  let manifest;
  try { manifest = JSON.parse(decoder.decode(entries.get('manifest.json'))); }
  catch { throw new TypeError('序列交接包 manifest 无法读取。'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.format !== 'everone-floatkeeper-sequence-handoff' || manifest.version !== 1
    || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)
    || Object.keys(manifest.files).length !== 3 || names.slice(0, 3).some(name => !Object.hasOwn(manifest.files, name))) {
    throw new TypeError('序列交接包格式、版本或文件清单无效。');
  }
  const fileBytes = Object.fromEntries(names.slice(0, 3).map(name => [name, entries.get(name)]));
  for (const name of names.slice(0, 3)) {
    const data = fileBytes[name]; const metadata = manifest.files[name];
    manifestMetadata(metadata, data, name);
    if (metadata.sha256 !== await sha256(data)) throw new TypeError('序列交接包 ' + name + ' SHA-256 不符。');
  }
  const sourceWif = decoder.decode(fileBytes['input.wif']);
  const candidateWif = decoder.decode(fileBytes['candidate.wif']);
  const recordText = decoder.decode(fileBytes['record.json']);
  const replay = await verifySequenceRecord({source: sourceWif, recordText});
  if (replay.candidateSource !== candidateWif) throw new TypeError('ZIP 内候选与证书独立重放的 WIF 不逐字节相同。');
  return {verified: true, manifest, sourceWif, candidateWif, recordText, replay};
}
