import {parseWholeWif} from './whole-wif.mjs';
import {suggestTreadlingRepair, WHOLE_REPAIR_MAX_CANDIDATE_EVALUATIONS} from './whole-repair.mjs';
import {suggestLiftplanRepair, WHOLE_LIFTPLAN_REPAIR_MAX_CANDIDATE_EVALUATIONS}
  from './whole-liftplan-repair.mjs';
import {scanWholeDraft} from './whole-analysis.mjs';

export const ITERATIVE_REPAIR_MAX_CANDIDATE_EVALUATIONS = 4000000;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 须为 ' + minimum + '–' + maximum + ' 的整数。');
  }
  return value;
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
  if (!['tieup', 'liftplan'].includes(original.mode)) throw new TypeError('迭代修补仅支持单一踏法或单一提综 WIF。');
  if (typeof onProgress !== 'function') throw new TypeError('进度回调须为函数。');
  const {maxRounds, maxCandidateEvaluations, allowPlainWeave, solverOptions} = readOptions(options);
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
    current = {...current, cells: candidate.cells, treadling: candidate.treadling,
      liftplan: lifting ? candidate.liftplan : null};
    if (lifting) current.effectiveLiftplan = candidate.liftplan.map(pick => [...pick]);
    penalty = candidate.afterPenalty;
    rounds += 1;
    trajectory.push(penalty);
    onProgress({rounds, penalty, initialPenalty, candidateEvaluations});
    if (penalty === 0) { stopReason = 'penalty-zero'; break; }
  }
  const originalActions = lifting ? original.liftplan : original.treadling;
  const currentActions = lifting ? current.liftplan : current.treadling;
  const finalActions = currentActions.map((selection, row) => sameSelection(selection, originalActions[row])
    ? [...originalActions[row]] : [...selection]);
  current = {...current, ...(lifting ? {liftplan: finalActions} : {treadling: finalActions})};
  const changes = netChanges(original, current, lifting);
  return {status: changes.length ? 'improved' : 'unchanged', cells: [...current.cells],
    treadling: current.treadling?.map(pick => [...pick]) ?? null,
    liftplan: current.liftplan?.map(pick => [...pick]) ?? null, changes,
    beforePenalty: initialPenalty, afterPenalty: penalty,
    iterative: {rounds, stopReason, candidateEvaluations, trajectory, maxRounds, maxCandidateEvaluations,
      allowPlainWeave, ...(plainWeaveGuard ? {plainWeaveGuard} : {}),
      periodic: false, optimal: false, candidateEvaluationsKind: 'enumerated-candidate-visits',
      candidateEvaluationsSource: lifting ? 'solver-counter' : 'derived-complete-sweeps'}};
}
