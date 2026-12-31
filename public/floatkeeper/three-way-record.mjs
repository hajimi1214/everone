import {mergeThreeWayWifHandoff, reviewThreeWayWifHandoff} from './three-way-handoff.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';
import {parseWholeWif} from './whole-wif.mjs';

const encoder = new TextEncoder();
const maximumRecordBytes = 1024 * 1024;

function digest(source) {
  return crypto.subtle.digest('SHA-256', encoder.encode(source)).then(bytes =>
    Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
}

function same(left, right) {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => same(value, right[index]));
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const firstKeys = Reflect.ownKeys(left);
  const secondKeys = Reflect.ownKeys(right);
  return firstKeys.length === secondKeys.length && firstKeys.every(key => Object.hasOwn(right, key)
    && same(left[key], right[key]));
}

function metric(wif, limit) {
  const model = parseWholeWif(wif);
  const analysis = scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);
  return {limit: analysis.limit, periodic: analysis.periodic, violationCount: analysis.violationCount,
    violatingCellCount: analysis.violatingCellCount, longestWarp: analysis.longestWarp,
    longestWeft: analysis.longestWeft, excessLengthSum: analysis.violations.reduce(
      (sum, violation) => sum + violation.length - analysis.limit, 0)};
}

function oneBased(rows) { return rows.map(row => row + 1); }

async function buildThreeWayMergeRecord({baseWif, localWif, returnedWif,
  returnedConflictRows = [], returnedSections = [], lockedPicks = [], protectedRegions = [], floatLimit = 3,
  returnedInsertionIndex = null, returnedDeletionIndex = null}, suppliedVersion) {
  const composeIndependentActions = suppliedVersion !== 1;
  const allowReturnedTreadleNormalization = suppliedVersion === undefined || suppliedVersion === 7;
  const review = reviewThreeWayWifHandoff(baseWif, localWif, returnedWif,
    {composeIndependentActions, returnedInsertionIndex, returnedDeletionIndex, allowReturnedTreadleNormalization});
  const formatVersion = suppliedVersion ?? (review.returnedTreadleMap ? 7
    : returnedDeletionIndex !== null ? 6 : returnedInsertionIndex !== null ? 5 : 4);
  if (formatVersion === 7 && !review.returnedTreadleMap) throw new RangeError('此三方记录的回导踏板对号无法复现。');
  const reportSectionChanges = formatVersion >= 3;
  const sectionAdoption = formatVersion >= 4;
  const structuralAlignment = formatVersion === 5 || formatVersion === 6;
  const merge = mergeThreeWayWifHandoff({baseWif, localWif, returnedWif, returnedConflictRows,
    lockedPicks, protectedRegions, returnedSections, floatLimit, composeIndependentActions,
    returnedInsertionIndex, returnedDeletionIndex, allowReturnedTreadleNormalization});
  const [baseSha256, localSha256, returnedSha256, candidateSha256] = await Promise.all([
    digest(baseWif), digest(localWif), digest(returnedWif), digest(merge.source)]);
  const metrics = {local: metric(localWif, floatLimit), returned: metric(returnedWif, floatLimit),
    merged: metric(merge.source, floatLimit)};
  const record = {format: 'everone-floatkeeper-three-way-merge-record', formatVersion,
    status: 'reviewed-unadopted-candidate', containsWifText: false,
    base: {sha256: baseSha256}, local: {sha256: localSha256}, returned: {sha256: returnedSha256},
    candidate: {sha256: candidateSha256}, columns: review.columns, picks: review.rows,
    ...(structuralAlignment ? {alignment: {
      ...(returnedDeletionIndex === null ? {kind: 'one-returned-insertion', returnedInsertedPick: returnedInsertionIndex + 1}
        : {kind: 'one-returned-deletion', baseDeletedPick: returnedDeletionIndex + 1}),
      basePicks: review.rows + Number(returnedDeletionIndex !== null), returnedPicks: review.returnedRows}} : {}), floatLimit,
    ...(formatVersion === 7 ? {returnedTreadleMap: review.returnedTreadleMap} : {}),
    counts: review.counts, conflictRows: oneBased(review.conflictRows),
    selectedReturnedRows: oneBased(merge.returnedConflictRows),
    keptLocalConflictRows: oneBased(merge.keptLocalConflictRows),
    automaticallyImportedRows: oneBased(merge.automaticallyImportedRows),
    ...(composeIndependentActions ? {automaticallyComposedRows: oneBased(merge.automaticallyComposedRows)} : {}),
    ...(reportSectionChanges ? {sourceSectionChanges: review.sourceSectionChanges} : {}),
    ...(sectionAdoption ? {selectedReturnedSections: [...merge.selectedReturnedSections]} : {}),
    skippedLockedRows: oneBased(merge.skippedLockedRows), selectedRows: oneBased(merge.selectedRows),
    lockedPicks: oneBased([...new Set(lockedPicks)].sort((left, right) => left - right)),
    protectedRegions: protectedRegions.map(region => ({startRow: region.startRow + 1,
      endRow: region.endRow + 1, startColumn: region.startColumn + 1, endColumn: region.endColumn + 1})),
    changedCells: merge.changedCells,
    changedRows: merge.changedRows.map(entry => ({...entry, row: entry.row + 1})),
    classifications: review.entries.map(entry => ({row: entry.row + 1, kind: entry.kind,
      localChangedCells: entry.localChangedCells, returnedChangedCells: entry.returnedChangedCells,
      branchDisagreementCells: entry.branchDisagreementCells, localActionChanged: entry.localActionChanged,
      returnedActionChanged: entry.returnedActionChanged, branchActionsDiffer: entry.branchActionsDiffer,
      ...(entry.composedActions ? {composedActions: [...entry.composedActions]} : {})})),
    metrics,
    claims: ['The four SHA-256 digests identify the exact WIF texts; WIF text is not embedded.',
      'The candidate was reparsed and each pick was checked against the selected branch or explicitly recorded disjoint-action composition.',
      ...(reportSectionChanges ? ['Section names with non-action source-text changes are recorded; their WIF text is not embedded.'] : []),
      ...(sectionAdoption ? ['Only explicitly selected, eligible non-action source sections are copied from the returned WIF; all remaining source text stays local.'] : []),
      ...(structuralAlignment ? [returnedDeletionIndex === null
        ? 'The operator explicitly identified one inserted returned pick; row identity is not inferred.'
        : 'The operator explicitly identified one deleted base pick; row identity is not inferred.'] : []),
      ...(formatVersion === 7 ? ['The map lists local treadle IDs in ascending returned treadle ID order. Unique equal tie-up shaft sets identify the correspondence, and each normalized pick preserves the full returned affected-shaft set. The candidate retains local tie-up and numbering.'] : []),
      'Local, returned and merged drafts were scanned at one float limit before adoption.',
      'This is a local handoff audit, not a CAD or loom compatibility certificate.']};
  if (!composeIndependentActions) {
    record.claims[1] = 'The candidate was reparsed and each pick was checked against the selected branch.';
  }
  return {record, mergedSource: merge.source};
}

export function createThreeWayMergeRecord(options) {
  return buildThreeWayMergeRecord(options);
}

export async function verifyThreeWayMergeRecord({baseWif, localWif, returnedWif, recordText}) {
  if (typeof recordText !== 'string' || !recordText.length) throw new TypeError('合并记录须为非空 JSON 文本。');
  if (encoder.encode(recordText).byteLength > maximumRecordBytes) throw new RangeError('合并记录 JSON 超过 1 MiB。');
  let supplied;
  try { supplied = JSON.parse(recordText); }
  catch { throw new TypeError('合并记录文件不是有效 JSON。'); }
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)
    || Object.getPrototypeOf(supplied) !== Object.prototype
    || supplied.format !== 'everone-floatkeeper-three-way-merge-record' || ![1, 2, 3, 4, 5, 6, 7].includes(supplied.formatVersion)
    || supplied.status !== 'reviewed-unadopted-candidate' || supplied.containsWifText !== false
    || !Number.isSafeInteger(supplied.floatLimit) || !Array.isArray(supplied.selectedReturnedRows)
    || !Array.isArray(supplied.lockedPicks) || !Array.isArray(supplied.protectedRegions)) {
    throw new TypeError('合并记录格式、状态、保护或复算条件不受支持。');
  }
  const returnedConflictRows = supplied.selectedReturnedRows.map(row => row - 1);
  const returnedSections = supplied.formatVersion >= 4 ? supplied.selectedReturnedSections : [];
  if (!Array.isArray(returnedSections)) throw new TypeError('合并记录采用的回导节列表无效。');
  const lockedPicks = supplied.lockedPicks.map(row => row - 1);
  const protectedRegions = supplied.protectedRegions.map(region => ({startRow: region.startRow - 1,
    endRow: region.endRow - 1, startColumn: region.startColumn - 1, endColumn: region.endColumn - 1}));
  const returnedInsertionIndex = supplied.formatVersion === 5
    ? supplied.alignment?.kind === 'one-returned-insertion' && Number.isSafeInteger(supplied.alignment.returnedInsertedPick)
      && supplied.alignment.returnedInsertedPick >= 1 ? supplied.alignment.returnedInsertedPick - 1 : null
    : null;
  const returnedDeletionIndex = supplied.formatVersion === 6
    ? supplied.alignment?.kind === 'one-returned-deletion' && Number.isSafeInteger(supplied.alignment.baseDeletedPick)
      && supplied.alignment.baseDeletedPick >= 1 ? supplied.alignment.baseDeletedPick - 1 : null
    : null;
  if ((supplied.formatVersion === 5 && returnedInsertionIndex === null)
    || (supplied.formatVersion === 6 && returnedDeletionIndex === null)) throw new TypeError('梭序映射记录无效。');
  const {record: expected, mergedSource} = await buildThreeWayMergeRecord({baseWif, localWif, returnedWif,
    returnedConflictRows, returnedSections, lockedPicks, protectedRegions, floatLimit: supplied.floatLimit,
    returnedInsertionIndex, returnedDeletionIndex}, supplied.formatVersion);
  if (!same(supplied, expected)) throw new TypeError('合并记录与这三份 WIF 的动作、选择、指纹或全稿复算不一致。');
  return {verified: true, record: expected, mergedSource};
}
