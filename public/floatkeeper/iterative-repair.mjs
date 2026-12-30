import {parseWholeWif, WHOLE_WIF_LIMITS} from './whole-wif.mjs';
import {suggestTreadlingRepair, WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS} from './whole-repair.mjs';
import {suggestLiftplanRepair, WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS}
  from './whole-liftplan-repair.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';
import {protectedCellMask, validateProtectedRegions} from './protected-regions.mjs';

export const ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS = 4000000;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + '–' + maximum + ' 的整数。');
  }
  return value;
}

function record(value, required, optional = []) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError('轮次记录须为普通对象。');
  if (required.some(key => !Object.hasOwn(value, key))) throw new TypeError('轮次记录缺少必要字段。');
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (![...required, ...optional].includes(key) || !field.enumerable || !Object.hasOwn(field, 'value')) {
      throw new TypeError('轮次记录含未知字段或访问器。');
    }
  }
}

function denseList(value, maximum) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype
    || value.length > maximum || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError('轮次列表须为有界稠密数组。');
  }
  return Array.from({length: value.length}, (_unused, index) => {
    const field = Object.getOwnPropertyDescriptor(value, String(index));
    if (!field?.enumerable || !Object.hasOwn(field, 'value')) throw new TypeError('轮次列表不能含空项或访问器。');
    return field.value;
  });
}

function readScope(model, input) {
  const startPick = integer(input.startPick === undefined ? 0 : input.startPick, 0, model.rows - 1, '首梭');
  const endPick = integer(input.endPick === undefined ? model.rows - 1 : input.endPick, startPick, model.rows - 1, '末梭');
  const lockedPicks = denseList(input.lockedPicks === undefined ? [] : input.lockedPicks, model.rows)
    .map(row => integer(row, 0, model.rows - 1, '保护梭'));
  if (new Set(lockedPicks).size !== lockedPicks.length) throw new TypeError('保护梭不能重复。');
  lockedPicks.sort((first, second) => first - second);
  const protectedRegions = validateProtectedRegions(input.protectedRegions === undefined ? [] : input.protectedRegions,
    model.columns, model.rows).sort((first, second) => first.startRow - second.startRow
      || first.endRow - second.endRow || first.startColumn - second.startColumn || first.endColumn - second.endColumn);
  return {startPick, endPick, lockedPicks, protectedRegions};
}

function draftKey(model) {
  return JSON.stringify([model.mode, model.columns, model.rows, model.shafts, model.treadles, model.risingShed,
    model.threading, model.tieup, actionsOf(model)]);
}

function actionsOf(model) {
  return model.mode === 'liftplan' ? model.liftplan : model.treadling;
}

function penaltyOf(model, cells, limit) {
  return scanWholeDraft({columns: model.columns, rows: model.rows, cells}, limit).violations
    .reduce((total, span) => total + span.length - limit, 0);
}

function countNetRows(original, current, rows, totals) {
  for (const row of rows) {
    totals.changedCells -= totals.cellsByRow[row];
    totals.changedPicks -= totals.picksByRow[row];
    let changedCells = 0;
    for (let column = 0; column < original.columns; column += 1) {
      const index = row * original.columns + column;
      changedCells += Number(original.cells[index] !== current.cells[index]);
    }
    totals.cellsByRow[row] = changedCells;
    totals.picksByRow[row] = Number(!sameSelection(actionsOf(original)[row], actionsOf(current)[row]));
    totals.changedCells += changedCells;
    totals.changedPicks += totals.picksByRow[row];
  }
  return {changedCells: totals.changedCells, changedPicks: totals.changedPicks};
}

function newTotals(rows) {
  return {changedCells: 0, changedPicks: 0, cellsByRow: new Uint32Array(rows), picksByRow: new Uint8Array(rows)};
}

function snapshot(original, current, lifting, penalty, iterative) {
  const changes = netChanges(original, current, lifting);
  return {status: changes.length ? 'improved' : 'unchanged', cells: [...current.cells],
    treadling: current.treadling?.map(pick => [...pick]) ?? null,
    liftplan: current.liftplan?.map(pick => [...pick]) ?? null, changes,
    beforePenalty: iterative.trajectory[0], afterPenalty: penalty, iterative};
}

function readOptions(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype) throw new TypeError('迭代选项须为普通对象。');
  const allowed = ['startPick', 'endPick', 'lockedPicks', 'protectedRegions', 'maxRounds',
    'maxCandidateEvaluations', 'allowPlainWeave'];
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (!allowed.includes(key) || !field.enumerable || !Object.hasOwn(field, 'value')) {
      throw new TypeError('迭代选项字段无效。');
    }
  }
  const maxRounds = integer(input.maxRounds === undefined ? 64 : input.maxRounds, 1, 64, '最大轮数');
  const maxCandidateEvaluations = integer(input.maxCandidateEvaluations === undefined
    ? ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS : input.maxCandidateEvaluations,
    0, ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS, '总候选预算');
  const allowPlainWeave = input.allowPlainWeave === undefined ? false : input.allowPlainWeave;
  if (typeof allowPlainWeave !== 'boolean') throw new TypeError('允许平纹候选的设置必须是布尔值。');
  const solverOptions = {};
  for (const key of ['startPick', 'endPick', 'lockedPicks', 'protectedRegions']) {
    if (Object.hasOwn(input, key)) solverOptions[key] = input[key];
  }
  return {maxRounds, maxCandidateEvaluations, allowPlainWeave, solverOptions};
}

function treadlingDomainSize(model) {
  const selections = new Set();
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) selections.add(String(treadle));
  for (const pick of model.treadling) {
    selections.add([...pick].sort((first, second) => first - second).join(','));
  }
  return selections.size;
}

function sameSelection(first, second) {
  return first.length === second.length && first.every(value => second.includes(value));
}

function isPlainWeave(model, cells, limit) {
  if (model.columns < 2 || model.rows < 2) return false;
  const analysis = scanWholeDraft({columns: model.columns, rows: model.rows, cells}, limit);
  return analysis.longestWarp === 1 && analysis.longestWeft === 1;
}

function netChanges(original, current, lifting) {
  const before = lifting ? original.liftplan : original.treadling;
  const after = lifting ? current.liftplan : current.treadling;
  const changes = [];
  for (let row = 0; row < original.rows; row += 1) {
    let changedCells = 0;
    for (let column = 0; column < original.columns; column += 1) {
      const index = row * original.columns + column;
      changedCells += Number(original.cells[index] !== current.cells[index]);
    }
    if (changedCells || !sameSelection(before[row], after[row])) {
      changes.push({row, before: [...before[row]], after: [...after[row]], changedCells});
    }
  }
  return changes;
}

export function improveWholeDraft(source, limit, options = {}, onProgress = () => {}) {
  const original = parseWholeWif(source);
  if (!['tieup', 'both', 'liftplan'].includes(original.mode)) throw new TypeError('迭代修补需要原生踏法或提综 WIF。');
  if (typeof onProgress !== 'function') throw new TypeError('进度回调须为函数。');
  const {maxRounds, maxCandidateEvaluations, allowPlainWeave, solverOptions: inputScope} = readOptions(options);
  const solverOptions = readScope(original, inputScope);
  const lifting = original.mode === 'liftplan';
  const solve = lifting ? suggestLiftplanRepair : suggestTreadlingRepair;
  const validated = solve(original, limit, {...solverOptions, maxChanges: 0});
  const initialPenalty = validated.beforePenalty;
  const originalIsPlainWeave = isPlainWeave(original, original.cells, limit);
  const locked = new Set(solverOptions.lockedPicks ?? []);
  const start = solverOptions.startPick ?? 0;
  const end = solverOptions.endPick ?? original.rows - 1;
  let editablePicks = 0;
  for (let row = start; row <= end; row += 1) if (!locked.has(row)) editablePicks += 1;
  const solverBudget = lifting ? WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS
    : WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS;
  const trajectory = [initialPenalty];
  const checkpoints = [{round: 0, penalty: initialPenalty, changedCells: 0, changedPicks: 0, actions: []}];
  const totals = newTotals(original.rows);
  let current = original;
  let rounds = 0;
  let penalty = initialPenalty;
  let candidateEvaluations = 0;
  let stopReason = 'round-limit';
  let plainWeaveGuard = null;
  while (rounds < maxRounds) {
    if (penalty === 0) { stopReason = 'penalty-zero'; break; }
    if (!editablePicks) { stopReason = 'no-editable-picks'; break; }
    const candidatesPerPick = lifting ? current.shafts + 1 : treadlingDomainSize(current);
    const remaining = Math.min(solverBudget, maxCandidateEvaluations - candidateEvaluations);
    let maxChanges = 0;
    for (let steps = 1; steps <= (lifting ? Math.min(8, editablePicks) : 8); steps += 1) {
      const visits = lifting ? (2 * editablePicks - steps + 1) * steps / 2 * candidatesPerPick
        : editablePicks * candidatesPerPick * steps;
      if (visits > remaining) break;
      maxChanges = steps;
    }
    if (!maxChanges) { stopReason = 'candidate-budget'; break; }
    const candidate = solve(current, limit, {...solverOptions, maxChanges});
    const completeSweeps = candidate.changes.length
      + Number(candidate.afterPenalty > 0 && candidate.changes.length < maxChanges);
    candidateEvaluations += lifting ? candidate.search.candidateEvaluations
      : completeSweeps * editablePicks * candidatesPerPick;
    if (candidate.afterPenalty >= penalty) { stopReason = 'local-minimum'; break; }
    if (!allowPlainWeave && !originalIsPlainWeave && candidate.afterPenalty === 0
      && isPlainWeave(current, candidate.cells, limit)) {
      stopReason = 'plain-weave-guard';
      plainWeaveGuard = {blockedPenalty: candidate.afterPenalty,
        blockedLongestWarp: 1, blockedLongestWeft: 1, blockedChangedPicks: candidate.changes.length,
        action: 'leave-last-non-plain-draft-unchanged'};
      break;
    }
    const previousActions = actionsOf(current);
    const candidateActions = lifting ? candidate.liftplan : candidate.treadling;
    const originalActions = actionsOf(original);
    const nextActions = candidateActions.map((selection, row) => [...(sameSelection(selection, originalActions[row])
      ? originalActions[row] : sameSelection(selection, previousActions[row]) ? previousActions[row] : selection)]);
    const actions = nextActions.flatMap((after, row) => sameSelection(previousActions[row], after)
      ? [] : [{row, after: [...after]}]);
    const effectiveLiftplan = lifting ? nextActions.map(pick => [...pick]) : nextActions.map(pick =>
      [...new Set(pick.flatMap(treadle => current.tieup[treadle - 1]))].sort((first, second) => first - second));
    current = {...current, cells: candidate.cells, treadling: lifting ? null : nextActions,
      liftplan: lifting || current.mode === 'both' ? effectiveLiftplan.map(pick => [...pick]) : null, effectiveLiftplan};
    penalty = candidate.afterPenalty;
    rounds += 1;
    trajectory.push(penalty);
    checkpoints.push({round: rounds, penalty, ...countNetRows(original, current, actions.map(action => action.row), totals), actions});
    onProgress({rounds, penalty, initialPenalty, candidateEvaluations});
    if (penalty === 0) { stopReason = 'penalty-zero'; break; }
  }
  return snapshot(original, current, lifting, penalty,
    {rounds, stopReason, candidateEvaluations, trajectory, checkpoints, selectedRound: rounds,
      context: {version: 1, draftKey: draftKey(original), limit, ...solverOptions}, maxRounds, maxCandidateEvaluations,
      allowPlainWeave, ...(plainWeaveGuard ? {plainWeaveGuard} : {}),
      periodic: false, optimal: false, candidateEvaluationsKind: 'enumerated-candidate-visits',
      candidateEvaluationsSource: lifting ? 'solver-counter' : 'derived-complete-sweeps'});
}

function readHistory(history, original, limit, options) {
  record(history, ['rounds', 'stopReason', 'candidateEvaluations', 'trajectory', 'checkpoints', 'selectedRound',
    'context', 'maxRounds', 'maxCandidateEvaluations', 'allowPlainWeave', 'periodic', 'optimal',
    'candidateEvaluationsKind', 'candidateEvaluationsSource'], ['plainWeaveGuard']);
  const supplied = readOptions(options);
  const settings = readOptions({maxRounds: history.maxRounds, maxCandidateEvaluations: history.maxCandidateEvaluations,
    allowPlainWeave: history.allowPlainWeave});
  const rounds = integer(history.rounds, 0, settings.maxRounds, '已完成轮数');
  integer(history.selectedRound, 0, rounds, '已选轮次');
  integer(history.candidateEvaluations, 0, settings.maxCandidateEvaluations, '候选访问数');
  if (typeof history.allowPlainWeave !== 'boolean' || history.maxRounds !== settings.maxRounds
    || history.maxCandidateEvaluations !== settings.maxCandidateEvaluations || history.periodic !== false
    || history.optimal !== false || history.candidateEvaluationsKind !== 'enumerated-candidate-visits'
    || history.candidateEvaluationsSource !== (original.mode === 'liftplan' ? 'solver-counter' : 'derived-complete-sweeps')) {
    throw new TypeError('轮次记录的搜索元数据无效；回放不证明最优或搜索过程。');
  }
  for (const key of ['maxRounds', 'maxCandidateEvaluations', 'allowPlainWeave']) {
    if (options[key] !== undefined && supplied[key] !== history[key]) throw new TypeError('轮次记录与当前修补设置不一致。');
  }
  record(history.context, ['version', 'draftKey', 'limit', 'startPick', 'endPick', 'lockedPicks', 'protectedRegions']);
  if (Object.values(history.context).some(value => value === undefined) || history.context.version !== 1
    || history.context.draftKey !== draftKey(original) || history.context.limit !== limit) {
    throw new TypeError('轮次记录不属于这份输入稿、升沉方向或浮长上限。');
  }
  const scope = readScope(original, history.context);
  const overrides = Object.fromEntries(Object.entries(supplied.solverOptions).filter(([_key, value]) => value !== undefined));
  if (JSON.stringify(readScope(original, {...scope, ...overrides})) !== JSON.stringify(scope)) {
    throw new TypeError('轮次记录与当前范围、保护梭或保护块不一致。');
  }
  const trajectory = denseList(history.trajectory, 65);
  const maximumPenalty = original.rows * Math.max(0, original.columns - limit)
    + original.columns * Math.max(0, original.rows - limit);
  if (trajectory.length !== rounds + 1) throw new TypeError('罚分轨迹长度与轮数不符。');
  trajectory.forEach((penalty, index) => {
    integer(penalty, 0, maximumPenalty, '轮次罚分');
    if (index && penalty >= trajectory[index - 1]) throw new TypeError('已完成轮次须严格降低全稿罚分。');
  });
  const checkpoints = denseList(history.checkpoints, 65);
  if (checkpoints.length !== rounds + 1) throw new TypeError('检查点数量与轮数不符。');
  return {scope, checkpoints, trajectory, rounds};
}

function validateStop(history, original, current, scope, limit) {
  const reason = history.stopReason;
  const penalty = history.trajectory.at(-1);
  const locked = new Set(scope.lockedPicks);
  let editable = 0;
  for (let row = scope.startPick; row <= scope.endPick; row += 1) if (!locked.has(row)) editable += 1;
  if (!['penalty-zero', 'no-editable-picks', 'round-limit', 'candidate-budget', 'local-minimum', 'plain-weave-guard'].includes(reason)
    || (penalty === 0) !== (reason === 'penalty-zero')
    || (penalty > 0 && !editable) !== (reason === 'no-editable-picks')
    || (penalty > 0 && history.rounds === history.maxRounds) !== (reason === 'round-limit')
    || (history.rounds > 0 && history.candidateEvaluations === 0)) {
    throw new TypeError('停止原因与已完成历史不一致。');
  }
  if (reason === 'candidate-budget') {
    const lifting = original.mode === 'liftplan';
    const available = Math.min(history.maxCandidateEvaluations - history.candidateEvaluations,
      lifting ? WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS : WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS);
    if (editable * (lifting ? original.shafts + 1 : treadlingDomainSize(current)) <= available) {
      throw new TypeError('剩余预算仍容纳一次完整扫描，不符合预算停止原因。');
    }
  }
  if (reason === 'plain-weave-guard') {
    record(history.plainWeaveGuard, ['blockedPenalty', 'blockedLongestWarp', 'blockedLongestWeft',
      'blockedChangedPicks', 'action']);
    const guard = history.plainWeaveGuard;
    integer(guard.blockedChangedPicks, 1, 8, '被阻止轮次的修改步数');
    if (history.allowPlainWeave || guard.blockedPenalty !== 0 || guard.blockedLongestWarp !== 1
      || guard.blockedLongestWeft !== 1 || guard.action !== 'leave-last-non-plain-draft-unchanged'
      || original.columns < 2 || original.rows < 2 || isPlainWeave(original, original.cells, limit)) {
      throw new TypeError('平纹保护记录不一致。');
    }
  } else if (Object.hasOwn(history, 'plainWeaveGuard')) throw new TypeError('非平纹保护停止不能携带阻止记录。');
}

function applyRecordedActions(original, current, entries, scope, protectedCells) {
  const picks = actionsOf(current);
  const lifting = original.mode === 'liftplan';
  const domain = lifting ? null : new Set([
    ...Array.from({length: original.treadles}, (_unused, index) => String(index + 1)),
    ...picks.map(selection => [...selection].sort((first, second) => first - second).join(','))]);
  const changedRows = new Set();
  for (const entry of entries) {
    record(entry, ['row', 'after']);
    const row = integer(entry.row, scope.startPick, scope.endPick, '回放梭号');
    if (changedRows.has(row) || scope.lockedPicks.includes(row)) throw new TypeError('轮内梭号重复或改动了保护梭。');
    const maximum = lifting ? original.shafts : original.treadles;
    const after = denseList(entry.after, maximum).map(value => integer(value, 1, maximum, '原编号动作'));
    if (new Set(after).size !== after.length || sameSelection(picks[row], after)) throw new TypeError('稀疏动作重复或没有变化。');
    const toggles = lifting ? after.filter(shaft => !picks[row].includes(shaft)).length
      + picks[row].filter(shaft => !after.includes(shaft)).length : 0;
    if (lifting ? toggles !== 1 : !domain.has([...after].sort((first, second) => first - second).join(','))) {
      throw new TypeError('轮次动作不在原修补器的有限动作域内。');
    }
    const affected = new Set(lifting ? after : after.flatMap(treadle => original.tieup[treadle - 1]));
    for (let column = 0; column < original.columns; column += 1) {
      const raised = [].concat(original.threading[column]).some(shaft => affected.has(shaft));
      const value = Number(original.risingShed ? raised : !raised);
      const index = row * original.columns + column;
      if (protectedCells[index] && original.cells[index] !== value) throw new TypeError('轮次动作改变了保护块交点。');
      current.cells[index] = value;
    }
    picks[row] = sameSelection(actionsOf(original)[row], after) ? [...actionsOf(original)[row]] : after;
    current.effectiveLiftplan[row] = [...affected].sort((first, second) => first - second);
    if (original.mode === 'both') current.liftplan[row] = [...current.effectiveLiftplan[row]];
    changedRows.add(row);
  }
  return changedRows;
}

export function replayRepairRound(source, limit, iterative, round, options = {}) {
  const original = parseWholeWif(source);
  if (!['tieup', 'both', 'liftplan'].includes(original.mode)) throw new TypeError('轮次回放需要原生踏法或提综 WIF。');
  integer(limit, 1, WHOLE_WIF_LIMITS.dimension, '浮长上限');
  const {scope, checkpoints, trajectory, rounds} = readHistory(iterative, original, limit, options);
  integer(round, 0, rounds, '选择轮次');
  const current = {...original, cells: [...original.cells],
    treadling: original.treadling?.map(pick => [...pick]) ?? null,
    liftplan: original.liftplan?.map(pick => [...pick]) ?? null,
    effectiveLiftplan: original.effectiveLiftplan.map(pick => [...pick])};
  const protectedCells = protectedCellMask(scope.protectedRegions, original.columns, original.rows);
  const totals = newTotals(original.rows);
  const originalIsPlainWeave = isPlainWeave(original, original.cells, limit);
  let selected;
  for (let index = 0; index <= rounds; index += 1) {
    const checkpoint = checkpoints[index];
    record(checkpoint, ['round', 'penalty', 'changedCells', 'changedPicks', 'actions']);
    integer(checkpoint.changedCells, 0, original.cells.length, '净改格数');
    integer(checkpoint.changedPicks, 0, original.rows, '净改梭数');
    const entries = denseList(checkpoint.actions, 8);
    if (checkpoint.round !== index || checkpoint.penalty !== trajectory[index]
      || (index === 0 ? entries.length !== 0 : entries.length === 0)) throw new TypeError('轮次编号、罚分或动作数量不一致。');
    const changedRows = applyRecordedActions(original, current, entries, scope, protectedCells);
    const net = countNetRows(original, current, changedRows, totals);
    const penalty = penaltyOf(original, current.cells, limit);
    if (penalty !== checkpoint.penalty || net.changedCells !== checkpoint.changedCells
      || net.changedPicks !== checkpoint.changedPicks) throw new TypeError('回放的实际全稿罚分或净变化与记录不符。');
    if (!iterative.allowPlainWeave && !originalIsPlainWeave && penalty === 0 && isPlainWeave(original, current.cells, limit)) {
      throw new TypeError('轮次历史违反已记录的平纹保护设置。');
    }
    if (index === round) selected = {...current, cells: [...current.cells],
      treadling: current.treadling?.map(pick => [...pick]) ?? null, liftplan: current.liftplan?.map(pick => [...pick]) ?? null};
  }
  validateStop(iterative, original, current, scope, limit);
  return snapshot(original, selected, original.mode === 'liftplan', trajectory[round],
    {...structuredClone(iterative), selectedRound: round});
}
