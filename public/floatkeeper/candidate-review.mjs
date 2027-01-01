import {parseWholeWif, MAX_SHAFTS_AND_TREADLES, MAX_WIF_BYTES, WHOLE_WIF_LIMITS, replaceLiftplan, replaceTreadling, replaceTieupAction} from './whole-wif.mjs';
import {compareFloatChanges} from './float-changes.mjs';
import {readWifColors} from './source-colors.mjs';
import {countProtectedChanges, validateProtectedRegions} from './protected-regions.mjs';
import {compareWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';

export const MAX_CANDIDATE_REVIEW_BYTES = 8 * 1024 * 1024;
export const MAX_CANDIDATE_WIF_BYTES = MAX_WIF_BYTES;

const encoder = new TextEncoder();
const modes = new Set(['tieup', 'both', 'liftplan']);

function invalid(message, error = TypeError) {
  throw new error(message);
}

function record(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) invalid(label + ' 必须是普通对象。');
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || ownKeys.some(key => !keys.includes(key))) {
    invalid(label + ' 字段不完整或包含额外字段。');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      invalid(label + ' 字段必须是可枚举的数据属性，不能使用访问器。');
    }
  }
  return value;
}

function dense(value, label, read) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || Reflect.ownKeys(value).length !== value.length + 1) {
    invalid(label + ' 须为普通稠密数组。');
  }
  return Array.from({length: value.length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      invalid(label + ' 不能包含空项或访问器。');
    }
    return read(descriptor.value, index);
  });
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(label + ' 须为 ' + minimum + '–' + maximum + ' 的整数。', RangeError);
  }
  return value;
}

function nonNegative(value, label) {
  return integer(value, 0, Number.MAX_SAFE_INTEGER, label);
}

function same(left, right) {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => same(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const leftKeys = Reflect.ownKeys(left); const rightKeys = Reflect.ownKeys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.hasOwn(right, key) && same(left[key], right[key]));
}

function sourceSize(source, label) {
  if (typeof source !== 'string' || !source.length) invalid(label + ' 须为非空 WIF 文本。');
  if (source.length > MAX_CANDIDATE_WIF_BYTES || encoder.encode(source).byteLength > MAX_CANDIDATE_WIF_BYTES) {
    throw new RangeError(label + ' 超过 8 MiB 上限。');
  }
}

function sha256Text(value, label) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/u.test(value)) {
    invalid(label + ' 须为已验证的 64 位小写 SHA-256。');
  }
  return value;
}

function readAction(value, maximum, label) {
  const action = dense(value, label, (entry, index) =>
    integer(entry, 1, maximum, label + ' 第 ' + (index + 1) + ' 项'));
  if (new Set(action).size !== action.length) invalid(label + ' 不得包含重复编号。');
  return action;
}

function readTieupChanges(value, shafts, treadles) {
  return dense(value, 'report.tieupChanges', (change, index) => {
    const label = 'tieupChanges[' + index + ']';
    record(change, ['treadle', 'before', 'after'], label);
    integer(change.treadle, 1, treadles, label + '.treadle');
    change.before = readAction(change.before, shafts, label + '.before');
    change.after = readAction(change.after, shafts, label + '.after');
    if (same(change.before, change.after)) invalid(label + ' 必须记录实际发生变化的系综。');
    return change;
  });
}

function readLockedPicks(value, rows) {
  const picks = dense(value, 'scope.lockedPicks', entry => integer(entry, 0, rows - 1, '保护梭号'));
  for (let index = 1; index < picks.length; index += 1) {
    if (picks[index] <= picks[index - 1]) invalid('scope.lockedPicks 须升序且不得重复。');
  }
  return picks;
}

function readProfile(value, label) {
  record(value, ['limit', 'periodic', 'violationCount', 'violatingCellCount', 'longestWarp', 'longestWeft', 'penalty'], label);
  integer(value.limit, 1, 64, label + '.limit');
  if (typeof value.periodic !== 'boolean') invalid(label + '.periodic 须为布尔值。');
  for (const key of ['violationCount', 'violatingCellCount', 'penalty']) nonNegative(value[key], label + '.' + key);
  for (const key of ['longestWarp', 'longestWeft']) {
    if (value[key] !== null) nonNegative(value[key], label + '.' + key);
  }
  return value;
}

const floatProfileKeys = ['warpFace', 'warpBack', 'weftFace', 'weftBack'];

function readFloatProfileLimits(value, label) {
  record(value, floatProfileKeys, label);
  for (const key of floatProfileKeys) integer(value[key], 1, 64, label + '.' + key);
  return value;
}

function readFloatProfileSummary(value, label) {
  record(value, ['counts', 'longest', 'violationCount', 'penalty'], label);
  for (const key of ['counts', 'longest']) {
    record(value[key], floatProfileKeys, label + '.' + key);
    for (const profileKey of floatProfileKeys) nonNegative(value[key][profileKey], label + '.' + key + '.' + profileKey);
  }
  nonNegative(value.violationCount, label + '.violationCount');
  nonNegative(value.penalty, label + '.penalty');
  return value;
}

function readSpan(value, label, columns, rows) {
  record(value, ['axis', 'line', 'start', 'length', 'value'], label);
  if (!['warp', 'weft'].includes(value.axis)) invalid(label + '.axis 无效。');
  const lineMaximum = value.axis === 'warp' ? columns - 1 : rows - 1;
  const lengthMaximum = value.axis === 'warp' ? rows : columns;
  integer(value.line, 0, lineMaximum, label + '.line');
  integer(value.start, 0, lengthMaximum - 1, label + '.start');
  integer(value.length, 1, lengthMaximum, label + '.length');
  if (value.start + value.length > lengthMaximum) invalid(label + ' 超出完整织稿范围。');
  integer(value.value, 0, 1, label + '.value');
  return value;
}

function readFloatEntry(value, columns, rows, index) {
  const label = 'floatChanges.entries[' + index + ']';
  record(value, ['kind', 'axis', 'line', 'value', 'before', 'after', 'beforePenalty', 'afterPenalty', 'beforeLongest', 'afterLongest'], label);
  if (!['introduced', 'resolved', 'reshaped', 'unchanged'].includes(value.kind)) invalid(label + '.kind 无效。');
  if (!['warp', 'weft'].includes(value.axis)) invalid(label + '.axis 无效。');
  integer(value.line, 0, (value.axis === 'warp' ? columns : rows) - 1, label + '.line');
  integer(value.value, 0, 1, label + '.value');
  dense(value.before, label + '.before', (span, spanIndex) => readSpan(span, label + '.before[' + spanIndex + ']', columns, rows));
  dense(value.after, label + '.after', (span, spanIndex) => readSpan(span, label + '.after[' + spanIndex + ']', columns, rows));
  for (const key of ['beforePenalty', 'afterPenalty', 'beforeLongest', 'afterLongest']) {
    nonNegative(value[key], label + '.' + key);
  }
  return value;
}

function readReport(reportText, columns, rows) {
  if (typeof reportText !== 'string' || !reportText.length) invalid('候选审阅报告须为非空文本。');
  if (reportText.length > MAX_CANDIDATE_REVIEW_BYTES
    || encoder.encode(reportText).byteLength > MAX_CANDIDATE_REVIEW_BYTES) {
    throw new RangeError('候选审阅报告超过 8 MiB 上限。');
  }
  let report;
  try { report = JSON.parse(reportText); }
  catch { invalid('候选审阅报告不是有效 JSON。'); }
  const baseKeys = ['format', 'version', 'identity', 'scope', 'comparison', 'actions', 'floatChanges', 'patternFingerprint', 'claims'];
  if (report.format !== 'everone-floatkeeper-candidate-review' || ![1, 2, 3].includes(report.version)) {
    invalid('候选审阅报告格式或版本无效。');
  }
  record(report, report.version >= 2 ? [...baseKeys, 'tieupChanges'] : baseKeys, '候选审阅报告');
  const identity = record(report.identity, ['currentWifSha256', 'candidateWifSha256', 'columns', 'picks', 'mode', 'risingShed'], 'report.identity');
  sha256Text(identity.currentWifSha256, 'report.identity.currentWifSha256');
  sha256Text(identity.candidateWifSha256, 'report.identity.candidateWifSha256');
  integer(identity.columns, 1, WHOLE_WIF_LIMITS.dimension, 'report.identity.columns');
  integer(identity.picks, 1, WHOLE_WIF_LIMITS.dimension, 'report.identity.picks');
  if (!['tieup', 'both', 'liftplan'].includes(identity.mode)) invalid('report.identity.mode 无效。');
  if (typeof identity.risingShed !== 'boolean') invalid('report.identity.risingShed 须为布尔值。');
  const scope = record(report.scope, ['floatLimit', 'editablePicks', 'lockedPicks', 'protectedRegions',
    ...(report.version === 3 ? ['floatProfile'] : [])], 'report.scope');
  if (report.version === 3) readFloatProfileLimits(scope.floatProfile, 'scope.floatProfile');
  const editable = record(scope.editablePicks, ['start', 'end', 'zeroBasedInclusive'], 'scope.editablePicks');
  integer(scope.floatLimit, 1, 64, 'scope.floatLimit');
  integer(editable.start, 0, rows - 1, 'scope.editablePicks.start');
  integer(editable.end, editable.start, rows - 1, 'scope.editablePicks.end');
  if (editable.zeroBasedInclusive !== true) invalid('scope.editablePicks.zeroBasedInclusive 必须为 true。');
  const lockedPicks = readLockedPicks(scope.lockedPicks, rows);
  const protectedRegions = validateProtectedRegions(scope.protectedRegions, columns, rows);
  const regionKeys = new Set();
  for (const region of protectedRegions) {
    const key = [region.startRow, region.endRow, region.startColumn, region.endColumn].join(':');
    if (regionKeys.has(key)) invalid('scope.protectedRegions 不得重复。');
    regionKeys.add(key);
  }
  const comparison = record(report.comparison, ['before', 'after', 'changedRowCount', 'changedCellCount', 'changedPicks',
    ...(report.version === 3 ? ['floatProfile'] : [])], 'report.comparison');
  readProfile(comparison.before, 'comparison.before');
  readProfile(comparison.after, 'comparison.after');
  if (report.version === 3) {
    record(comparison.floatProfile, ['limits', 'before', 'after'], 'comparison.floatProfile');
    const limits = readFloatProfileLimits(comparison.floatProfile.limits, 'comparison.floatProfile.limits');
    if (!same(limits, scope.floatProfile)) invalid('comparison.floatProfile.limits 与 scope.floatProfile 不同。');
    readFloatProfileSummary(comparison.floatProfile.before, 'comparison.floatProfile.before');
    readFloatProfileSummary(comparison.floatProfile.after, 'comparison.floatProfile.after');
  }
  for (const key of ['changedRowCount', 'changedCellCount', 'changedPicks']) nonNegative(comparison[key], 'comparison.' + key);
  const actions = dense(report.actions, 'report.actions', (action, index) => {
    const label = 'actions[' + index + ']';
    return record(action, ['row', 'before', 'after', 'changedCells'], label);
  });
  const floatChanges = record(report.floatChanges, ['counts', 'entries'], 'report.floatChanges');
  const counts = record(floatChanges.counts, ['resolved', 'introduced', 'reshaped', 'unchanged'], 'floatChanges.counts');
  for (const key of ['resolved', 'introduced', 'reshaped', 'unchanged']) nonNegative(counts[key], 'floatChanges.counts.' + key);
  dense(floatChanges.entries, 'floatChanges.entries', (entry, index) => readFloatEntry(entry, columns, rows));
  const patternFingerprint = record(report.patternFingerprint, ['before', 'after', 'unchangedRows', 'unchangedColumns'], 'report.patternFingerprint');
  for (const [key, value] of [['before', patternFingerprint.before], ['after', patternFingerprint.after]]) {
    record(value, ['rows', 'columns'], 'patternFingerprint.' + key);
    nonNegative(value.rows, 'patternFingerprint.' + key + '.rows');
    nonNegative(value.columns, 'patternFingerprint.' + key + '.columns');
  }
  nonNegative(patternFingerprint.unchangedRows, 'patternFingerprint.unchangedRows');
  nonNegative(patternFingerprint.unchangedColumns, 'patternFingerprint.unchangedColumns');
  dense(report.claims, 'report.claims', (claim, index) => {
    if (typeof claim !== 'string') invalid('report.claims[' + index + '] 须为字符串。');
    return claim;
  });
  const tieupChanges = report.version >= 2
    ? readTieupChanges(report.tieupChanges, MAX_SHAFTS_AND_TREADLES, MAX_SHAFTS_AND_TREADLES) : [];
  return {version: report.version, identity, scope, editable, lockedPicks, protectedRegions, comparison,
    actions, tieupChanges, floatChanges, patternFingerprint};
}

function draft(model) {
  return {columns: model.columns, rows: model.rows, cells: [...model.cells]};
}

function patternCounts(model) {
  const rows = new Set(); const columns = new Set();
  for (let row = 0; row < model.rows; row += 1) {
    let pattern = '';
    for (let column = 0; column < model.columns; column += 1) pattern += model.cells[row * model.columns + column];
    rows.add(pattern);
  }
  for (let column = 0; column < model.columns; column += 1) {
    let pattern = '';
    for (let row = 0; row < model.rows; row += 1) pattern += model.cells[row * model.columns + column];
    columns.add(pattern);
  }
  return {rows: rows.size, columns: columns.size};
}

function patternComparison(before, after) {
  const beforePatterns = patternCounts(before); const afterPatterns = patternCounts(after);
  let unchangedRows = 0; let unchangedColumns = 0;
  for (let row = 0; row < before.rows; row += 1) {
    let unchanged = true;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) {
        unchanged = false; break;
      }
    }
    if (unchanged) unchangedRows += 1;
  }
  for (let column = 0; column < before.columns; column += 1) {
    let unchanged = true;
    for (let row = 0; row < before.rows; row += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) {
        unchanged = false; break;
      }
    }
    if (unchanged) unchangedColumns += 1;
  }
  return {before: beforePatterns, after: afterPatterns, unchangedRows, unchangedColumns};
}

function profileRecord(scan) {
  return {limit: scan.limit, periodic: scan.periodic, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0)};
}

function floatRecord(comparison) {
  return {counts: {...comparison.floatChanges.counts},
    entries: comparison.floatChanges.entries.map(entry => ({kind: entry.kind, axis: entry.axis, line: entry.line,
      value: entry.value, before: entry.before.map(span => ({...span})), after: entry.after.map(span => ({...span})),
      beforePenalty: entry.beforePenalty, afterPenalty: entry.afterPenalty,
      beforeLongest: entry.beforeLongest, afterLongest: entry.afterLongest}))};
}

function actualChanges(before, after, actionKind) {
  const beforeActions = actionKind === 'liftplan' ? before.liftplan : before.treadling;
  const afterActions = actionKind === 'liftplan' ? after.liftplan : after.treadling;
  const changes = [];
  for (let row = 0; row < before.rows; row += 1) {
    if (same(beforeActions[row], afterActions[row])) continue;
    let changedCells = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) changedCells += 1;
    }
    changes.push({row, before: [...beforeActions[row]], after: [...afterActions[row]], changedCells});
  }
  return changes;
}

function actualEffectiveChanges(before, after) {
  const changes = [];
  for (let row = 0; row < before.rows; row += 1) {
    if (same(before.effectiveLiftplan[row], after.effectiveLiftplan[row])) continue;
    let changedCells = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) changedCells += 1;
    }
    changes.push({row, before: [...before.effectiveLiftplan[row]], after: [...after.effectiveLiftplan[row]], changedCells});
  }
  return changes;
}

function validateStructure(before, after, allowTieup) {
  for (const key of ['columns', 'rows', 'shafts', 'treadles', 'risingShed', 'mode']) {
    if (!Object.is(before[key], after[key])) invalid('候选 WIF 的 ' + key + ' 不得改变。');
  }
  if (!same(before.threading, after.threading)) {
    invalid('候选 WIF 不得改变 THREADING。');
  }
  if (!allowTieup && !same(before.tieup, after.tieup)) {
    invalid('候选 WIF 不得改变 TIEUP；系综候选必须使用审阅报告 v2。');
  }
}

function validateLockedCells(before, after, lockedPicks) {
  for (const row of lockedPicks) {
    for (let column = 0; column < before.columns; column += 1) {
      const index = row * before.columns + column;
      if (before.cells[index] !== after.cells[index]) {
        invalid('候选 WIF 改变了已保护的第 ' + (row + 1) + ' 梭交点。');
      }
    }
  }
}

function reportComparison(comparison, changes) {
  return {before: profileRecord(comparison.before), after: profileRecord(comparison.after),
    changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount,
    changedPicks: changes.length};
}

export function inspectCandidateReview({currentWif, candidateWif, reviewText, currentSha256, candidateSha256}) {
  sourceSize(currentWif, 'currentWif');
  sourceSize(candidateWif, 'candidateWif');
  const current = parseWholeWif(currentWif);
  const candidate = parseWholeWif(candidateWif);
  if (!['tieup', 'both', 'liftplan'].includes(current.mode)) invalid('当前 WIF 表示模式不支持。');
  const report = readReport(reviewText, current.columns, current.rows);
  if (report.tieupChanges.length && !['tieup', 'both'].includes(current.mode)) {
    invalid('系综候选只支持原生 TIEUP/TREADLING 或一致双表示 WIF。');
  }
  validateStructure(current, candidate, report.tieupChanges.length > 0);
  sha256Text(currentSha256, 'currentSha256');
  sha256Text(candidateSha256, 'candidateSha256');
  if (report.identity.currentWifSha256 !== currentSha256
    || report.identity.candidateWifSha256 !== candidateSha256) {
    invalid('报告 identity 中的 WIF SHA-256 与已验证 manifest 不一致。');
  }
  if (report.identity.columns !== current.columns || report.identity.picks !== current.rows
    || report.identity.mode !== current.mode || report.identity.risingShed !== current.risingShed) {
    invalid('报告 identity 与当前 WIF 结构不一致。');
  }
  const actionKind = current.mode === 'liftplan' ? 'liftplan' : current.mode;
  const sourceActions = actionKind === 'liftplan' ? current.liftplan : current.treadling;
  const maximum = actionKind === 'liftplan' ? current.shafts : current.treadles;
  const replayActions = sourceActions.map(action => [...action]);
  const seenRows = new Set();
  for (const [index, action] of report.actions.entries()) {
    const label = 'actions[' + index + ']';
    integer(action.row, report.editable.start, report.editable.end, label + '.row');
    if (seenRows.has(action.row)) invalid('report.actions 不得重复改写同一梭。');
    seenRows.add(action.row);
    if (report.lockedPicks.includes(action.row)) invalid(label + ' 不得改写保护梭。');
    action.before = readAction(action.before, maximum, label + '.before');
    action.after = readAction(action.after, maximum, label + '.after');
    nonNegative(action.changedCells, label + '.changedCells');
    if (!same(action.before, sourceActions[action.row])) invalid(label + '.before 与当前 WIF 动作不一致。');
    replayActions[action.row] = [...action.after];
  }
  let replayed = actionKind === 'liftplan'
    ? replaceLiftplan(currentWif, replayActions) : replaceTreadling(currentWif, replayActions);
  if (report.tieupChanges.length) {
    if (report.actions.length) invalid('系综候选报告不得同时包含逐梭动作 actions。');
    const seenTreadles = new Set();
    replayed = currentWif;
    for (const [index, change] of report.tieupChanges.entries()) {
      const label = 'tieupChanges[' + index + ']';
      if (seenTreadles.has(change.treadle)) invalid(label + '.treadle 不得重复。');
      seenTreadles.add(change.treadle);
      const currentModel = parseWholeWif(replayed);
      if (!same(change.before, currentModel.tieup[change.treadle - 1])) invalid(label + '.before 与当前 WIF 系综不一致。');
      replayed = replaceTieupAction(replayed, change.treadle, change.after);
    }
  }
  if (replayed !== candidateWif) invalid('candidateWif 不是从 currentWif 按报告动作逐字节重放得到的结果。');
  const changes = report.tieupChanges.length ? actualEffectiveChanges(current, candidate) : actualChanges(current, candidate, actionKind);
  if (report.tieupChanges.length) {
    if (report.comparison.changedPicks !== changes.length) invalid('系综候选 comparison.changedPicks 与实际受影响梭数不一致。');
  } else {
    const reportedChanges = [...report.actions].sort((first, second) => first.row - second.row);
    if (!same(reportedChanges, changes)) invalid('报告 actions 与候选 WIF 的实际动作变化不一致。');
  }
  validateLockedCells(current, candidate, report.lockedPicks);
  const protectedChanges = countProtectedChanges(draft(current), draft(candidate), report.protectedRegions);
  if (protectedChanges.count) invalid('候选 WIF 改变了保护组织块内的交点。');
  const comparison = compareFloatChanges(draft(current), draft(candidate), report.scope.floatLimit, {includeChangedRows: true});
  let floatProfile = null;
  if (report.version === 3) {
    const profiled = compareWholeDraftProfile(draft(current), draft(candidate), report.scope.floatProfile, {periodic: false});
    floatProfile = {limits: profiled.limits,
      before: summarizeFloatProfile(profiled.before), after: summarizeFloatProfile(profiled.after)};
    if (!same(report.comparison.floatProfile, floatProfile)) invalid('报告 comparison.floatProfile 与四类浮长全稿复算不一致。');
  }
  const expectedComparison = {...reportComparison(comparison, changes),
    ...(floatProfile === null ? {} : {floatProfile})};
  if (!same(report.comparison, expectedComparison)) invalid('报告 comparison 与完整浮线复算不一致。');
  const expectedFloatChanges = floatRecord(comparison);
  if (!same(report.floatChanges, expectedFloatChanges)) invalid('报告 floatChanges 与完整浮线复算不一致。');
  const expectedPattern = patternComparison(current, candidate);
  if (!same(report.patternFingerprint, expectedPattern)) invalid('报告 patternFingerprint 与完整组织复算不一致。');
  const colors = readWifColors(currentWif);
  return {model: current, analysis: comparison.before, colors,
    candidate: {model: candidate, analysis: comparison.after, comparison, source: candidateWif, changes,
      ...(floatProfile === null ? {} : {floatProfile}),
      ...(report.tieupChanges.length ? {tieupChanges: report.tieupChanges.map(change => ({...change}))} : {}),
      beforePenalty: profileRecord(comparison.before).penalty, afterPenalty: profileRecord(comparison.after).penalty,
      status: 'imported-review'},
    settings: {limit: report.scope.floatLimit, start: report.editable.start, end: report.editable.end,
      lockedPicks: [...report.lockedPicks], protectedRegions: report.protectedRegions.map(region => ({...region})), maxChanges: 8}};
}
