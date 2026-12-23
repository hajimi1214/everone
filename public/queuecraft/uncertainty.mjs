import { validateCase } from './engine.mjs';
import { synthesizePolicy } from './causal.mjs';

const horizonMinutes = 8;
const maximumArrival = 2;

export function validateUncertainty(source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError('到达总数约束必须是对象。');
  }
  const { minimumTotal, maximumTotal } = source;
  if (!Number.isInteger(minimumTotal) || !Number.isInteger(maximumTotal)
    || minimumTotal < 0 || minimumTotal > maximumTotal || maximumTotal > 16) {
    throw new RangeError('到达总数上下限必须是 0 到 16 的整数，且下限不能大于上限。');
  }
  return { minimumTotal, maximumTotal };
}

function countScenarios({ minimumTotal, maximumTotal }) {
  let counts = [1];
  for (let minute = 0; minute < horizonMinutes; minute += 1) {
    const next = Array(counts.length + maximumArrival).fill(0);
    for (const [total, count] of counts.entries()) {
      for (let arrivals = 0; arrivals <= maximumArrival; arrivals += 1) next[total + arrivals] += count;
    }
    counts = next;
  }
  return counts.slice(minimumTotal, maximumTotal + 1).reduce((total, count) => total + count, 0);
}

function worstPolicy(constraints, decide = null, originalDecisions = null) {
  const memo = new Map();

  function solve(minute, observedTotal, queueBefore, tokenAvailable, prefix) {
    const key = [minute, observedTotal, queueBefore, tokenAvailable, prefix].join(':');
    if (memo.has(key)) return memo.get(key);
    const remainingMinutes = horizonMinutes - minute - 1;
    const minimumArrival = Math.max(0, constraints.minimumTotal - observedTotal - maximumArrival * remainingMinutes);
    const maximumAllowed = Math.min(maximumArrival, constraints.maximumTotal - observedTotal);
    let worst = null;
    for (let arrivals = minimumArrival; arrivals <= maximumAllowed; arrivals += 1) {
      const queueAfterArrivals = queueBefore + arrivals;
      let nextPrefix = prefix === null ? null : (prefix ? prefix + ',' : '') + arrivals;
      const knownAction = originalDecisions?.get(nextPrefix);
      if (originalDecisions && knownAction === undefined) nextPrefix = null;
      const actions = decide
        ? [tokenAvailable && decide({ minute, queueAfterArrivals, knownAction }) ? 'spend' : 'wait']
        : tokenAvailable ? ['wait', 'spend'] : ['wait'];
      const costs = actions.map((action) => {
        const queueAfter = Math.max(0, queueAfterArrivals - (action === 'spend' ? 2 : 1));
        const continuation = minute === horizonMinutes - 1
          ? queueAfter * (queueAfter - 1) / 2
          : solve(minute + 1, observedTotal + arrivals, queueAfter,
            tokenAvailable && action !== 'spend', nextPrefix).worstRemaining;
        return { action, value: queueAfter + continuation };
      });
      const best = costs.reduce((current, candidate) => candidate.value < current.value ? candidate : current);
      if (worst === null || best.value > worst.worstRemaining) {
        worst = {
          arrivals,
          nextPrefix,
          action: best.action,
          worstRemaining: best.value,
          waitWorstRemaining: costs.find(({ action }) => action === 'wait')?.value ?? null,
          spendWorstRemaining: costs.find(({ action }) => action === 'spend')?.value ?? null
        };
      }
    }
    memo.set(key, worst);
    return worst;
  }

  let prefix = originalDecisions ? '' : null;
  const worstWaiting = solve(0, 0, 0, true, prefix).worstRemaining;
  const arrivals = [];
  const trace = [];
  let queue = 0;
  let observedTotal = 0;
  let tokenAvailable = true;
  let totalWaiting = 0;
  let firstUnseenMinute = null;
  for (let minute = 0; minute < horizonMinutes || queue > 0; minute += 1) {
    const queueBefore = queue;
    const choice = minute < horizonMinutes ? solve(minute, observedTotal, queueBefore, tokenAvailable, prefix) : null;
    const currentArrivals = choice ? choice.arrivals : 0;
    const usedExtra = choice?.action === 'spend';
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    const queueAfter = queueBefore + currentArrivals - served;
    const waitingCost = queueAfter;
    observedTotal += currentArrivals;
    const entry = { minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter, waitingCost, usedExtra };
    if (choice) {
      arrivals.push(currentArrivals);
      if (!decide) Object.assign(entry, {
        waitWorstRemaining: choice.waitWorstRemaining,
        spendWorstRemaining: choice.spendWorstRemaining,
        tokenAvailable,
        observedTotal
      });
      if (originalDecisions && prefix !== null && choice.nextPrefix === null) firstUnseenMinute = minute;
      prefix = choice.nextPrefix;
    }
    trace.push(entry);
    totalWaiting += waitingCost;
    queue = queueAfter;
    if (usedExtra) tokenAvailable = false;
  }
  const witness = { arrivals, totalWaiting, trace };
  if (originalDecisions) witness.firstUnseenMinute = firstUnseenMinute;
  return { worstWaiting, witness, stateCount: memo.size };
}

export function analyzeUncertainty(caseData, constraints, { threshold = 2 } = {}) {
  const validatedCase = validateCase(caseData);
  const validatedConstraints = validateUncertainty(constraints);
  if (threshold !== 1 && threshold !== 2) throw new RangeError('阈值必须是 1 或 2。');
  const originalDecisions = new Map(synthesizePolicy(validatedCase).decisions
    .map(({ prefix, action }) => [prefix.join(','), action]));
  const robust = worstPolicy(validatedConstraints);
  const fixed = Array.from({ length: horizonMinutes }, (_unused, minute) => {
    const { worstWaiting, witness } = worstPolicy(validatedConstraints, (state) => state.minute === minute);
    return { minute, worstWaiting, witness };
  });
  const bestFixedWaiting = Math.min(...fixed.map(({ worstWaiting }) => worstWaiting));
  const bestFixedMinutes = fixed.filter(({ worstWaiting }) => worstWaiting === bestFixedWaiting).map(({ minute }) => minute);
  const bestFixedWitness = fixed[bestFixedMinutes[0]].witness;
  const thresholdResult = worstPolicy(validatedConstraints, ({ queueAfterArrivals }) => queueAfterArrivals >= threshold);
  const completed = worstPolicy(validatedConstraints, ({ knownAction, queueAfterArrivals }) =>
    knownAction === undefined ? queueAfterArrivals >= 2 : knownAction === 'spend', originalDecisions);
  const includedScenarioIds = [];
  const excludedScenarioIds = [];
  for (const scenario of validatedCase.scenarios) {
    const total = scenario.arrivals.reduce((sum, arrival) => sum + arrival, 0);
    const included = total >= validatedConstraints.minimumTotal && total <= validatedConstraints.maximumTotal;
    (included ? includedScenarioIds : excludedScenarioIds).push(scenario.id);
  }
  return {
    constraints: validatedConstraints,
    scenarioCount: countScenarios(validatedConstraints),
    stateCount: robust.stateCount,
    includedScenarioIds,
    excludedScenarioIds,
    bestFixedMinutes,
    fixed,
    results: [
      { id: 'robust', worstWaiting: robust.worstWaiting, witness: robust.witness },
      {
        id: 'best-fixed',
        worstWaiting: bestFixedWaiting,
        witness: {
          arrivals: [...bestFixedWitness.arrivals],
          totalWaiting: bestFixedWitness.totalWaiting,
          trace: bestFixedWitness.trace.map((entry) => ({ ...entry }))
        }
      },
      { id: 'threshold', worstWaiting: thresholdResult.worstWaiting, witness: thresholdResult.witness },
      { id: 'completed-causal', worstWaiting: completed.worstWaiting, witness: completed.witness }
    ]
  };
}
