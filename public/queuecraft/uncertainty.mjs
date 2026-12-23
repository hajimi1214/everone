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
  const constraints = { minimumTotal, maximumTotal };
  if (source.segments !== undefined) {
    if (!Array.isArray(source.segments) || source.segments.length !== 2) {
      throw new RangeError('时段总量约束必须是前后两个连续区段。');
    }
    const segments = source.segments.map((segment, index) => {
      if (segment === null || typeof segment !== 'object' || Array.isArray(segment)) {
        throw new TypeError('时段总量约束必须是对象。');
      }
      const { startMinute, endMinute, minimum, maximum } = segment;
      if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute) || !Number.isInteger(minimum)
        || !Number.isInteger(maximum) || startMinute < 0 || endMinute <= startMinute
        || minimum < 0 || minimum > maximum || maximum > (endMinute - startMinute) * maximumArrival) {
        throw new RangeError('每个时段的边界与总量范围必须是有效整数。');
      }
      if (index === 0 && startMinute !== 0) throw new RangeError('第一个时段必须从第 1 分钟开始。');
      return { startMinute, endMinute, minimum, maximum };
    });
    if (segments[0].endMinute !== segments[1].startMinute || segments[1].endMinute !== horizonMinutes) {
      throw new RangeError('两个时段必须无缝覆盖 8 分钟。');
    }
    constraints.segments = segments;
    if (countScenarios(constraints) === 0) throw new RangeError('这些总量范围彼此冲突，没有可行到达顺序。');
  }
  return constraints;
}

function countScenarios({ minimumTotal, maximumTotal, segments }) {
  const counts = new Map([['0:0', 1]]);
  for (let minute = 0; minute < horizonMinutes; minute += 1) {
    const next = new Map();
    const segment = segments?.find(({ startMinute, endMinute }) => minute >= startMinute && minute < endMinute);
    for (const [key, count] of counts) {
      const [total, segmentTotal] = key.split(':').map(Number);
      for (let arrivals = 0; arrivals <= maximumArrival; arrivals += 1) {
        const nextTotal = total + arrivals;
        if (nextTotal > maximumTotal || nextTotal + maximumArrival * (horizonMinutes - minute - 1) < minimumTotal) continue;
        let nextSegmentTotal = 0;
        if (segment) {
          const currentTotal = segmentTotal + arrivals;
          const remaining = segment.endMinute - minute - 1;
          if (currentTotal > segment.maximum || currentTotal + maximumArrival * remaining < segment.minimum) continue;
          if (remaining === 0) {
            if (currentTotal < segment.minimum) continue;
          } else {
            nextSegmentTotal = currentTotal;
          }
        }
        const nextKey = nextTotal + ':' + nextSegmentTotal;
        next.set(nextKey, (next.get(nextKey) ?? 0) + count);
      }
    }
    counts.clear();
    for (const [key, count] of next) counts.set(key, count);
  }
  return [...counts].reduce((sum, [key, count]) => {
    const total = Number(key.split(':')[0]);
    return total >= minimumTotal && total <= maximumTotal ? sum + count : sum;
  }, 0);
}

function worstPolicy(constraints, decide = null, originalDecisions = null) {
  const memo = new Map();

  function solve(minute, observedTotal, observedSegmentTotal, queueBefore, tokenAvailable, prefix) {
    const key = [minute, observedTotal, observedSegmentTotal, queueBefore, tokenAvailable, prefix].join(':');
    if (memo.has(key)) return memo.get(key);
    const remainingMinutes = horizonMinutes - minute - 1;
    const minimumArrival = Math.max(0, constraints.minimumTotal - observedTotal - maximumArrival * remainingMinutes);
    const maximumAllowed = Math.min(maximumArrival, constraints.maximumTotal - observedTotal);
    const segment = constraints.segments?.find(({ startMinute, endMinute }) => minute >= startMinute && minute < endMinute);
    let worst = null;
    for (let arrivals = minimumArrival; arrivals <= maximumAllowed; arrivals += 1) {
      const queueAfterArrivals = queueBefore + arrivals;
      let nextSegmentTotal = 0;
      if (segment) {
        const currentSegmentTotal = observedSegmentTotal + arrivals;
        const minutesAfterCurrent = segment.endMinute - minute - 1;
        if (currentSegmentTotal > segment.maximum
          || currentSegmentTotal + maximumArrival * minutesAfterCurrent < segment.minimum) continue;
        if (minutesAfterCurrent === 0) {
          if (currentSegmentTotal < segment.minimum) continue;
        } else {
          nextSegmentTotal = currentSegmentTotal;
        }
      }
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
          : solve(minute + 1, observedTotal + arrivals, nextSegmentTotal, queueAfter,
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
  const worstWaiting = solve(0, 0, 0, 0, true, prefix).worstRemaining;
  const arrivals = [];
  const trace = [];
  let queue = 0;
  let observedTotal = 0;
  let observedSegmentTotal = 0;
  let tokenAvailable = true;
  let totalWaiting = 0;
  let firstUnseenMinute = null;
  for (let minute = 0; minute < horizonMinutes || queue > 0; minute += 1) {
    const queueBefore = queue;
    const choice = minute < horizonMinutes
      ? solve(minute, observedTotal, observedSegmentTotal, queueBefore, tokenAvailable, prefix) : null;
    const currentArrivals = choice ? choice.arrivals : 0;
    const usedExtra = choice?.action === 'spend';
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    const queueAfter = queueBefore + currentArrivals - served;
    const waitingCost = queueAfter;
    observedTotal += currentArrivals;
    const segment = constraints.segments?.find(({ startMinute, endMinute }) => minute >= startMinute && minute < endMinute);
    const currentSegmentTotal = segment ? observedSegmentTotal + currentArrivals : null;
    const entry = { minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter, waitingCost, usedExtra };
    if (segment) entry.segmentTotal = currentSegmentTotal;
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
      if (segment) {
        observedSegmentTotal = minute + 1 === segment.endMinute ? 0 : currentSegmentTotal;
      }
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
    const included = total >= validatedConstraints.minimumTotal && total <= validatedConstraints.maximumTotal
      && (validatedConstraints.segments ?? []).every(({ startMinute, endMinute, minimum, maximum }) => {
        const segmentTotal = scenario.arrivals.slice(startMinute, endMinute).reduce((sum, arrival) => sum + arrival, 0);
        return segmentTotal >= minimum && segmentTotal <= maximum;
      });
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
