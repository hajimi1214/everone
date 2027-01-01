import {createWifHandoffReview} from './handoff-review.mjs';
import {MAX_WIF_BYTES} from './whole-wif.mjs';

export const MAX_HANDOFF_REVIEW_RECORD_BYTES = 1024 * 1024;
export const MAX_HANDOFF_REVIEW_WIF_BYTES = MAX_WIF_BYTES;

const encoder = new TextEncoder();
const recordClaims = [
  'This record is a detached comparison of two complete WIF drawdowns.',
  'SHA-256 identifies the exact UTF-8 WIF texts supplied to this local comparison; it does not authenticate source or authorship.',
  'The record contains no WIF text, local paths, filenames, HTML, colors, machine instructions, or physical-loom conclusion.'
];

function invalid(message, error = TypeError) {
  throw new error(message);
}

function same(left, right) {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => same(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const leftKeys = Reflect.ownKeys(left);
  const rightKeys = Reflect.ownKeys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.hasOwn(right, key) && same(left[key], right[key]));
}

function sourceText(value, label) {
  if (typeof value !== 'string' || !value.length) invalid(label + ' 须为非空 WIF 文本。');
  if (encoder.encode(value).byteLength > MAX_HANDOFF_REVIEW_WIF_BYTES) {
    throw new RangeError(label + ' 超过 8 MiB 上限。');
  }
}

function sha256(value) {
  return crypto.subtle.digest('SHA-256', encoder.encode(value)).then(bytes =>
    Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
}

function changedRows(rows) {
  return rows.map(row => ({row: row.row, changedCells: row.changedCells,
    ranges: row.ranges.map(range => ({start: range.start, end: range.end}))}));
}

function structureRows(rows) {
  return rows.map(item => ({id: item.id, label: item.label, same: item.same, detail: item.detail ?? null}));
}

function orientationRows(rows) {
  return rows.map(item => ({id: item.id, label: item.label, transposed: item.transposed,
    reversePicks: item.reversePicks, reverseEnds: item.reverseEnds,
    compatibleDimensions: item.compatibleDimensions, changedCells: item.changedCells}));
}

function floatSummaries(review) {
  return {limit: review.floatComparison.limit, before: {...review.floatComparison.before},
    returned: {...review.floatComparison.returned}};
}

function colorSummary(review) {
  return {status: review.colorComparison.status,
    counts: review.colorComparison.counts === null ? null : {
      warp: {...review.colorComparison.counts.warp}, weft: {...review.colorComparison.counts.weft}},
    entries: review.colorComparison.entries.map(entry => ({axis: entry.axis, index: entry.index, kind: entry.kind,
      current: {...entry.current, rgb: entry.current.rgb === null ? null : [...entry.current.rgb]},
      returned: {...entry.returned, rgb: entry.returned.rgb === null ? null : [...entry.returned.rgb]}})),
    omittedCount: review.colorComparison.omittedCount};
}

function createRecord(review, currentWifSha256, returnedWifSha256, returnedShaftOrder) {
  const {profileComparison} = review;
  const record = {format: 'everone-floatkeeper-handoff-review', version: profileComparison ? 4 : 3,
    identity: {currentWifSha256, returnedWifSha256, columns: review.before.columns, rows: review.before.rows},
    scope: {floatLimit: review.floatComparison.limit,
      current: {columns: review.before.columns, rows: review.before.rows},
      returned: {columns: review.after.columns, rows: review.after.rows}},
    comparison: {sameText: review.sameText, sameDimensions: review.sameDimensions,
      sameCrossings: review.sameCrossings, changedCells: review.changedCells,
      changedRows: changedRows(review.changedRows), structure: structureRows(review.structure),
      threadSettings: structuredClone(review.physicalSettings),
      colorComparison: colorSummary(review),
      orientationHypotheses: orientationRows(review.orientationHypotheses),
      floatComparison: floatSummaries(review)},
    claims: [...recordClaims]};
  if (returnedShaftOrder !== null) record.scope.returnedShaftOrder = [...returnedShaftOrder];
  if (profileComparison) {
    record.scope.floatProfile = {...profileComparison.limits};
    record.comparison.profileComparison = structuredClone(profileComparison);
  }
  return record;
}

export async function createHandoffReviewRecord({currentWif, returnedWif, floatLimit, returnedShaftOrder = null, floatProfile}) {
  sourceText(currentWif, 'currentWif');
  sourceText(returnedWif, 'returnedWif');
  const review = createWifHandoffReview(currentWif, returnedWif, floatLimit, {returnedShaftOrder, floatProfile});
  if (returnedShaftOrder !== null && review.before.shafts !== review.after.shafts) {
    invalid('综号归一记录要求当前稿与回导稿综片数量相同。');
  }
  const [currentWifSha256, returnedWifSha256] = await Promise.all([sha256(currentWif), sha256(returnedWif)]);
  return createRecord(review, currentWifSha256, returnedWifSha256, returnedShaftOrder);
}

export async function verifyHandoffReviewRecord({currentWif, returnedWif, recordText}) {
  sourceText(currentWif, 'currentWif');
  sourceText(returnedWif, 'returnedWif');
  if (typeof recordText !== 'string' || !recordText.length) invalid('核对记录须为非空 JSON 文本。');
  if (encoder.encode(recordText).byteLength > MAX_HANDOFF_REVIEW_RECORD_BYTES) {
    throw new RangeError('回导核对 JSON 超过 1 MiB。');
  }
  let supplied;
  try { supplied = JSON.parse(recordText); }
  catch { invalid('回导核对文件不是有效 JSON。'); }
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)
    || Object.getPrototypeOf(supplied) !== Object.prototype) invalid('回导核对记录须为普通 JSON 对象。');
  if (supplied.format !== 'everone-floatkeeper-handoff-review' || ![1, 2, 3, 4].includes(supplied.version)) {
    invalid('回导核对记录格式或版本不支持。');
  }
  const expected = await createHandoffReviewRecord({currentWif, returnedWif, floatLimit: supplied.scope?.floatLimit,
    returnedShaftOrder: supplied.scope?.returnedShaftOrder ?? null,
    floatProfile: supplied.version === 4 ? supplied.scope?.floatProfile : undefined});
  const comparable = structuredClone(expected);
  if (supplied.version < 3) {
    comparable.version = supplied.version;
    delete comparable.comparison.threadSettings;
    comparable.comparison.structure = comparable.comparison.structure.filter(item => item.id !== 'thread-settings');
  }
  if (supplied.version === 1) {
    delete comparable.comparison.colorComparison;
  }
  if (!same(supplied, comparable)) invalid('核对记录与这两份 WIF 的完整复算不一致。');
  return {verified: true, record: expected};
}
