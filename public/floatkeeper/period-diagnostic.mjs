import {parseWholeWifForSequenceRecord} from './whole-wif.mjs';
import {solveStrictTreadlingSequenceProfile} from './sequence-repair.mjs';
import {protectedCellMask} from './protected-regions.mjs';

const recordLimit = 2 * 1024 * 1024;

async function fingerprint(source) {
  const bytes = new TextEncoder().encode(source);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function canonical(value) {
  return Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
}

async function build({source, floatProfile, preservePeriod, startPick, endPick, lockedPicks, protectedRegions,
  maxChangedCells}) {
  if (typeof source !== 'string') throw new TypeError('需要原始 WIF 文本。');
  const model = parseWholeWifForSequenceRecord(source);
  if (!['tieup', 'both'].includes(model.mode)) throw new RangeError('周期诊断只用于原生踏板 TIEUP + TREADLING WIF。');
  const options = {startPick, endPick, lockedPicks, protectedRegions,
    ...(maxChangedCells === undefined ? {} : {maxChangedCells}), preservePeriod};
  const solved = solveStrictTreadlingSequenceProfile(source, floatProfile, options);
  const nearest = solved.sequence.nearestPeriodResult;
  if (solved.status !== 'sequence-infeasible' || !nearest || !solved.sequence.profileInfeasible) {
    throw new RangeError('当前输入没有带精确最近邻的周期严格无解诊断；未生成报告。');
  }
  return {format: 'everone-floatkeeper-period-diagnostic', version: 1, complete: true,
    input: {sha256: await fingerprint(source)},
    scope: {columns: model.columns, rows: model.rows, floatProfile: {...floatProfile}, preservedPickPeriod: preservePeriod,
      editablePicks: {start: solved.sequence.startPick, end: solved.sequence.endPick, zeroBasedInclusive: true},
      lockedPicks: [...lockedPicks].sort((left, right) => left - right),
      protectedRegions: protectedRegions.map(region => ({...region})),
      ...(maxChangedCells === undefined ? {} : {maxChangedCells})},
    result: {status: 'strict-period-infeasible', minimumPenalty: nearest.minimumPenalty,
      minimumChangedCells: nearest.minimumChangedCells, counts: {...nearest.counts}, longest: {...nearest.longest},
      spans: nearest.spans.map(span => ({...span})), omittedSpanCount: nearest.omittedSpanCount},
    claims: ['The exact finite period-preserving pattern domain was exhausted under the listed bounds and protections.',
      'The nearest-period result is a diagnostic only; it is not a valid candidate and contains no WIF text.',
      'Span locations describe the uncreated nearest candidate, not defects at the same coordinates in the source WIF.',
      'This report does not establish loom compatibility, physical suitability, authorship, or design intent.']};
}

export async function createPeriodDiagnosticRecord(options) {
  return build(options);
}

export async function verifyPeriodDiagnosticRecord({source, recordText}) {
  if (typeof recordText !== 'string' || new TextEncoder().encode(recordText).byteLength > recordLimit) {
    throw new RangeError('周期诊断 JSON 不是有效文本或超过 2 MiB。');
  }
  let supplied;
  try { supplied = JSON.parse(recordText); } catch { throw new TypeError('周期诊断 JSON 无法解析。'); }
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)
    || supplied.format !== 'everone-floatkeeper-period-diagnostic' || supplied.version !== 1
    || supplied.complete !== true || !supplied.scope || !supplied.input || !supplied.result) {
    throw new TypeError('文件不是完整的 Floatkeeper 周期无解诊断记录。');
  }
  if (typeof source !== 'string' || !/^[0-9a-f]{64}$/u.test(supplied.input.sha256)
    || await fingerprint(source) !== supplied.input.sha256) {
    throw new RangeError('来源 WIF 指纹与周期诊断记录不同。');
  }
  const model = parseWholeWifForSequenceRecord(source);
  const scope = supplied.scope;
  const startPick = scope.editablePicks?.start;
  const endPick = scope.editablePicks?.end;
  if (scope.columns !== model.columns || scope.rows !== model.rows || !['tieup', 'both'].includes(model.mode)
    || scope.editablePicks?.zeroBasedInclusive !== true || !Number.isSafeInteger(startPick)
    || !Number.isSafeInteger(endPick) || startPick < 0 || endPick < startPick || endPick >= model.rows
    || !Array.isArray(scope.lockedPicks) || !Array.isArray(scope.protectedRegions)) {
    throw new RangeError('周期诊断范围或 WIF 动作表示与当前输入不符。');
  }
  if (scope.maxChangedCells !== undefined
    && (!Number.isSafeInteger(scope.maxChangedCells) || scope.maxChangedCells < 0 || scope.maxChangedCells > model.cells.length)) {
    throw new RangeError('周期诊断中的改格上限无效。');
  }
  const lockedPicks = [...scope.lockedPicks];
  if (lockedPicks.some((pick, index) => !Number.isSafeInteger(pick) || pick < 0 || pick >= model.rows
    || index && pick <= lockedPicks[index - 1])) throw new RangeError('周期诊断中的保护梭必须有序且不重复。');
  const protectedRegions = scope.protectedRegions.map(region => ({...region}));
  protectedCellMask(protectedRegions, model.columns, model.rows);
  const expected = await build({source, floatProfile: scope.floatProfile, preservePeriod: scope.preservedPickPeriod,
    startPick, endPick, lockedPicks, protectedRegions,
    ...(scope.maxChangedCells === undefined ? {} : {maxChangedCells: scope.maxChangedCells})});
  if (JSON.stringify(canonical(supplied)) !== JSON.stringify(canonical(expected))) {
    throw new RangeError('周期诊断的声明、最近邻跨度或复算指标不一致。');
  }
  return {verified: true, record: expected};
}
