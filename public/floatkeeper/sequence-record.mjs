import {parseWholeWifForSequenceRecord, replaceLiftplan, replaceTreadling} from './whole-wif.mjs';
import {compareWholeDraft, scanWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
import {protectedCellMask} from './protected-regions.mjs';
import {solveTreadlingSequence, solveStrictTreadlingSequenceProfile} from './sequence-repair.mjs';
import {solveLiftplanSequence, solveStrictLiftplanSequence, solveStrictLiftplanSequenceProfile} from './liftplan-sequence.mjs';

const zeroPenaltyMeaning = 'Zero means no over-F warp or weft runs anywhere in the scanned full draft; otherwise the exact minimum remains within the stated action domain and protections.';
const reportLimit = 2 * 1024 * 1024;

function draft(model) {
  return {columns: model.columns, rows: model.rows, cells: [...model.cells]};
}

function penalty(scan) {
  return scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0);
}

function protectedCrossings(before, after, regions) {
  const mask = protectedCellMask(regions, before.columns, before.rows);
  let count = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index] && before.cells[index] !== after.cells[index]) count += 1;
  }
  return count;
}

function hash(value) {
  const bytes = new TextEncoder().encode(value);
  return crypto.subtle.digest('SHA-256', bytes).then(digest =>
    Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''));
}

function recordWithReport({source, candidateSource, model, candidateModel, evidence, comparison,
  beforePenalty, afterPenalty, lockedPicks, protectedRegions, changes}) {
  const nativeLiftplan = evidence.mode === 'liftplan';
  const fullShaftSubsets = nativeLiftplan && evidence.domain === 'per-pick-original-shaft-subsets';
  const strictLiftplan = nativeLiftplan && evidence.method === 'zero-window-pruned-dp';
  const profile = evidence.profile;
  const preservedPickPeriod = profile?.preservedPickPeriod;
  return {
    format: nativeLiftplan ? 'everday-floatkeeper-sequence-record' : 'everday-floatkeeper-sequence-certificate',
    version: profile ? preservedPickPeriod ? 8 : 7 : nativeLiftplan ? strictLiftplan ? 6 : fullShaftSubsets ? 5 : evidence.budgetConstrained ? 4 : 2 : 1, complete: evidence.complete,
    algorithm: profile ? preservedPickPeriod
      ? 'bounded enumeration of repeated row-pattern assignments over the input exact pick period, with complete four-face scan and minimum changed crossings'
      : 'zero-edit input check, then sparse dynamic programming rejecting completed windows past their class-specific bound'
      : strictLiftplan ? 'zero-edit input check, then sparse dynamic programming pruning any row or transition that completes an over-F window'
      : evidence.budgetConstrained && evidence.boundCertified
      ? 'separated-window upper/lower certificates over '
        + (fullShaftSubsets ? 'original-shaft subset' : 'single-shaft')
        + ' pick changes compared against the full input action domain for a complete crossing-budget frontier'
      : evidence.budgetConstrained ? 'resource-constrained sparse dynamic programming with nondominated edit/penalty labels over the last F binary row patterns'
        : nativeLiftplan ? 'sparse dynamic programming over the last F binary row patterns with bitset window scoring'
          : 'dynamic programming over the last F binary row patterns',
    objective: profile ? preservedPickPeriod
      ? 'minimum changed crossings satisfying all four float bounds while preserving the input binary pick-row period'
      : 'minimum changed crossings satisfying all four non-periodic float bounds'
      : 'minimum total non-periodic warp plus weft excess-length penalty, then minimum changed crossings from the input WIF',
    scope: {columns: model.columns, rows: model.rows, floatLimit: comparison.limit,
      ...(profile ? {floatLimitUse: 'comparison display only', floatProfile: {...profile.limits},
        ...(preservedPickPeriod ? {preservedPickPeriod} : {}),
        ...(profile.maxChangedCells === undefined ? {} : {profileMaxChangedCells: profile.maxChangedCells})} : {}),
      editablePicks: {start: evidence.startPick, end: evidence.endPick, zeroBasedInclusive: true},
      lockedPicks: [...lockedPicks].sort((left, right) => left - right),
      protectedRegions: protectedRegions.map(region => ({...region})),
      ...(fullShaftSubsets ? {actionDomain: evidence.domain} : {}),
      ...(profile && !nativeLiftplan ? {mode: evidence.mode} : {}),
      ...(evidence.budgetConstrained ? {maxChangedCells: evidence.maxChangedCells,
        changedCellsBasis: 'cellwise Hamming distance from this input WIF; not changed-pick count or cumulative prior edits',
        budgetConstrained: true, ...(evidence.boundCertified ? {boundCertified: true,
          certifiedBudgetCaps: evidence.certifiedBudgets, pickSeparation: evidence.separation, boundCells: evidence.boundCells}
          : {peakLabels: evidence.labels})} : {}),
      ...(Object.hasOwn(evidence, 'requireZeroPenalty') ? {feasibility: {requireZeroPenalty: evidence.requireZeroPenalty === true,
        satisfied: evidence.minimumPenalty === 0, interpretation: profile ? 'Zero means no run exceeds its class-specific float bound.' : zeroPenaltyMeaning}} : {}),
      patternCount: evidence.patternCount, states: evidence.states, evaluatedTransitions: evidence.evaluated,
      allowedActions: nativeLiftplan
        ? fullShaftSubsets ? 'for each editable pick, its input LIFTPLAN selection unchanged or XOR-toggled by any subset of original-number shafts; no rethreading, treadles, or physical-machine model'
          : 'for each editable pick, its input LIFTPLAN selection unchanged or with exactly one original-number shaft added or removed; no arbitrary shaft subsets, rethreading, treadles, or physical-machine model'
        : 'single source treadles and exact treadle selections already present in the input WIF; no new tie-up, threading, exhaustive treadle subset, physical-machine, or textile model',
      ...(nativeLiftplan ? {mode: evidence.mode, ...(fullShaftSubsets ? {} : {actionDomain: evidence.domain}),
        maxTogglesPerPick: evidence.maxTogglesPerPick,
        ...(strictLiftplan && !evidence.rowDomainCounts.length ? {inputAlreadyMeetsLimit: true} : {}),
        statesMeaning: 'peak reachable frontier size', traceEntries: evidence.traceEntries,
        bitsetWordVisits: evidence.wordVisits, rowDomainCounts: [...evidence.rowDomainCounts]} : {})},
    input: {sha256: ''}, candidate: {sha256: ''},
    result: {minimumPenalty: evidence.minimumPenalty, minimumChangedCrossings: evidence.minimumChangedCells,
      inputPenalty: profile?.before.penalty ?? beforePenalty, inputOverlengthSpans: profile?.before.violationCount ?? comparison.before.violationCount,
      candidatePenalty: profile?.after.penalty ?? afterPenalty, candidateOverlengthSpans: profile?.after.violationCount ?? comparison.after.violationCount,
      ...(profile ? {inputProfile: profile.before, candidateProfile: profile.after} : {}),
      longestWarp: comparison.after.longestWarp, longestWeft: comparison.after.longestWeft,
      changedPicks: changes.length,
      protectedChangedCrossings: protectedCrossings(model, candidateModel, protectedRegions)},
    ...(evidence.tradeoffs ? {budgetFrontier: {completeToChangedCells: evidence.maxChangedCells,
      points: evidence.tradeoffs.map(point => ({...point})),
      meaning: "Each point is the minimum non-periodic whole-draft penalty at that crossing cap and through every integer cap before the next point. Only the final selected candidate is reconstructed; these statistics are not other preview drafts or a textile-quality ranking."}} : {}),
    claims: ['Minimum is exact within the listed finite row-pattern action domain, pick interval, and hard locks'
      + (evidence.budgetConstrained || profile?.maxChangedCells !== undefined
        ? ', also subject to at most ' + (profile?.maxChangedCells ?? evidence.maxChangedCells) + ' changed crossings from this input.' : '.'),
      profile ? 'The listed domain contains a sequence meeting all four float bounds; faces follow the binary WIF convention.'
        : evidence.minimumPenalty === 0 ? 'The listed domain contains a sequence meeting this float limit.'
        : 'No sequence in the listed domain and all listed constraints meets this float limit; other domains and constraints are not excluded.',
      'Penalty counts over-limit run excess by axis; an interlacement may contribute once per axis.',
      'This certificate does not embed WIF text, local paths, notes, user identity, loom instructions, or proof of physical suitability.']
  };
}

function sameJson(left, right) {
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

export async function createSequenceRecord(input) {
  const record = recordWithReport(input);
  record.input.sha256 = await hash(input.source);
  record.candidate.sha256 = await hash(input.candidateSource);
  return record;
}

export async function verifySequenceRecord({source, recordText}) {
  if (typeof recordText !== 'string' || new TextEncoder().encode(recordText).byteLength > reportLimit) {
    throw new RangeError('求解记录不是有效文本或超过 2 MiB；没有改动工程。');
  }
  let supplied;
  try { supplied = JSON.parse(recordText); } catch { throw new TypeError('求解记录 JSON 无法解析；没有改动工程。'); }
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)
    || supplied.complete !== true || !['everday-floatkeeper-sequence-certificate', 'everday-floatkeeper-sequence-record'].includes(supplied.format)
    || !supplied.scope || !supplied.result || !supplied.input || !supplied.candidate) {
    throw new TypeError('文件不是完整的 Floatkeeper 序列求解记录；没有改动工程。');
  }
  const model = parseWholeWifForSequenceRecord(source);
  const scope = supplied.scope;
  const startPick = scope.editablePicks?.start; const endPick = scope.editablePicks?.end;
  if (!Number.isSafeInteger(scope.floatLimit) || scope.floatLimit < 1 || scope.floatLimit > 64
    || scope.columns !== model.columns || scope.rows !== model.rows
    || scope.editablePicks?.zeroBasedInclusive !== true || !Number.isSafeInteger(startPick)
    || !Number.isSafeInteger(endPick) || startPick < 0 || startPick > endPick || endPick >= model.rows
    || !Array.isArray(scope.lockedPicks) || !Array.isArray(scope.protectedRegions)) {
    throw new RangeError('求解记录范围与当前 WIF 不符或坐标无效；没有改动工程。');
  }
  const lockedPicks = [...scope.lockedPicks].sort((left, right) => left - right);
  if (lockedPicks.some((pick, index) => !Number.isSafeInteger(pick) || pick < 0 || pick >= model.rows
    || index > 0 && pick === lockedPicks[index - 1])) throw new RangeError('求解记录的保护梭无效；没有改动工程。');
  const protectedRegions = scope.protectedRegions.map(region => ({...region}));
  protectedCellMask(protectedRegions, model.columns, model.rows);
  if (!/^[0-9a-f]{64}$/u.test(supplied.input.sha256) || await hash(source) !== supplied.input.sha256) {
    throw new RangeError('当前 WIF 与求解记录绑定的输入指纹不同；没有改动工程。');
  }
  const budgetConstrained = Object.hasOwn(scope, 'budgetConstrained');
  if (scope.budgetConstrained === true && (model.mode !== 'liftplan'
    || !Number.isSafeInteger(scope.maxChangedCells) || scope.maxChangedCells < 0 || scope.maxChangedCells > model.cells.length)) {
    throw new RangeError('求解记录的交点上限无效；没有改动工程。');
  }
  if (scope.budgetConstrained !== undefined && typeof scope.budgetConstrained !== 'boolean') {
    throw new TypeError('求解记录的预算模式无效；没有改动工程。');
  }
  const requireZeroPenalty = Object.hasOwn(scope.feasibility ?? {}, 'requireZeroPenalty')
    ? scope.feasibility.requireZeroPenalty : undefined;
  if (requireZeroPenalty !== undefined && typeof requireZeroPenalty !== 'boolean') throw new TypeError('求解记录严格上限标志无效。');
  const preservedPeriodRecord = supplied.version === 8;
  const profile = supplied.version === 7 || preservedPeriodRecord;
  const strictLiftplan = supplied.version === 6 || profile;
  if (strictLiftplan && ((!profile && model.mode !== 'liftplan'
    || profile && (!['liftplan', 'tieup', 'both'].includes(model.mode) || scope.mode !== model.mode))
    || requireZeroPenalty !== true || budgetConstrained
    || (preservedPeriodRecord ? !Number.isSafeInteger(scope.preservedPickPeriod)
      : scope.preservedPickPeriod !== undefined))) {
    throw new TypeError('此版本仅用于对应的原生严格动作域求解。');
  }
  const solve = profile ? model.mode === 'liftplan' ? solveStrictLiftplanSequenceProfile : solveStrictTreadlingSequenceProfile
    : strictLiftplan ? solveStrictLiftplanSequence : model.mode === 'liftplan' ? solveLiftplanSequence : solveTreadlingSequence;
  const solved = solve(source, profile ? scope.floatProfile : scope.floatLimit, {
    startPick, endPick, lockedPicks, protectedRegions, ...(scope.actionDomain ? {actionDomain: scope.actionDomain} : {}),
    ...(scope.budgetConstrained ? {maxChangedCells: scope.maxChangedCells} : {}),
    ...(preservedPeriodRecord ? {preservePeriod: scope.preservedPickPeriod} : {}),
    ...(profile && Object.hasOwn(scope, 'profileMaxChangedCells') ? {maxChangedCells: scope.profileMaxChangedCells} : {})});
  if (requireZeroPenalty && (solved.sequence.minimumPenalty !== 0 || !Array.isArray(solved.changes))) {
    throw new RangeError('严格记录重放未得到符合约束的零罚分候选；没有改动工程。');
  }
  const evidence = requireZeroPenalty === undefined ? solved.sequence : {...solved.sequence, requireZeroPenalty};
  const candidateSource = solved.changes.length
    ? model.mode === 'liftplan' ? replaceLiftplan(source, solved.liftplan) : replaceTreadling(source, solved.treadling)
    : source;
  const candidateModel = parseWholeWifForSequenceRecord(candidateSource);
  const comparison = compareWholeDraft(draft(model), draft(candidateModel), scope.floatLimit, {includeChangedRows: true});
  const profileAfter = profile && summarizeFloatProfile(scanWholeDraftProfile(draft(candidateModel), scope.floatProfile));
  if (comparison.changedCellCount !== solved.sequence.minimumChangedCells
    || solved.sequence.minimumPenalty !== (profile ? profileAfter.penalty : penalty(comparison.after))
    || (profile && !sameJson(profileAfter, evidence.profile.after))
    || !/^[0-9a-f]{64}$/u.test(supplied.candidate.sha256)
    || await hash(candidateSource) !== supplied.candidate.sha256) {
    throw new RangeError('序列记录重放所得候选或指标与证书不同；没有改动工程。');
  }
  const expected = await createSequenceRecord({source, candidateSource, model, candidateModel, evidence, comparison,
    beforePenalty: penalty(comparison.before), afterPenalty: penalty(comparison.after), lockedPicks, protectedRegions, changes: solved.changes});
  if (budgetConstrained && scope.peakLabels !== undefined && !Number.isSafeInteger(scope.peakLabels)) {
    throw new TypeError('预算求解标签记录无效；没有改动工程。');
  }
  if (!sameJson(supplied, expected)) throw new RangeError('求解记录的声明、动作域、统计或复算结果不一致；没有改动工程。');
  return {verified: true, record: expected, candidateSource, inputModel: model, model: candidateModel, comparison,
    beforePenalty: penalty(comparison.before), afterPenalty: penalty(comparison.after),
    sequence: evidence, changes: solved.changes};
}
