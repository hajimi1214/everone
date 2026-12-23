import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeUncertainty, validateUncertainty } from '../public/queuecraft/uncertainty.mjs';
import { createExample } from '../public/queuecraft/engine.mjs';
import { synthesizePolicy } from '../public/queuecraft/causal.mjs';

function enumerateArrivals(minimumTotal, maximumTotal, segments = []) {
  const sequences = [];
  function append(arrivals, total) {
    if (arrivals.length === 8) {
      const windowsFit = segments.every(({ startMinute, endMinute, minimum, maximum }) => {
        const windowTotal = arrivals.slice(startMinute, endMinute).reduce((sum, value) => sum + value, 0);
        return windowTotal >= minimum && windowTotal <= maximum;
      });
      if (total >= minimumTotal && total <= maximumTotal && windowsFit) sequences.push(arrivals);
      return;
    }
    for (let nextArrival = 0; nextArrival <= 2; nextArrival += 1) {
      append([...arrivals, nextArrival], total + nextArrival);
    }
  }
  append([], 0);
  return sequences;
}

function exhaustiveTrieValue(sequences) {
  const root = { children: new Map() };
  for (const arrivals of sequences) {
    let parent = root;
    for (const [minute, value] of arrivals.entries()) {
      if (!parent.children.has(value)) parent.children.set(value, { minute, arrivals: value, children: new Map() });
      parent = parent.children.get(value);
    }
  }
  function valueAt(node, queueBefore, tokenAvailable) {
    const afterArrivals = queueBefore + node.arrivals;
    const costs = (tokenAvailable ? ['wait', 'spend'] : ['wait']).map((action) => {
      const queueAfter = Math.max(0, afterArrivals - (action === 'spend' ? 2 : 1));
      const continuation = node.minute === 7 ? queueAfter * (queueAfter - 1) / 2
        : Math.max(...[...node.children.values()].map((child) =>
          valueAt(child, queueAfter, tokenAvailable && action !== 'spend')));
      return queueAfter + continuation;
    });
    return Math.min(...costs);
  }
  return Math.max(...[...root.children.values()].map((child) => valueAt(child, 0, true)));
}

function replay(arrivals, spendMinute) {
  let queue = 0;
  let totalWaiting = 0;
  const trace = [];
  for (let minute = 0; minute < 8 || queue > 0; minute += 1) {
    const currentArrivals = arrivals[minute] ?? 0;
    const queueBefore = queue;
    const usedExtra = minute === spendMinute;
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    queue = queueBefore + currentArrivals - served;
    totalWaiting += queue;
    trace.push({ minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter: queue, waitingCost: queue, usedExtra });
  }
  return { totalWaiting, trace };
}

function replayThreshold(arrivals, threshold) {
  let queue = 0;
  let totalWaiting = 0;
  let tokenAvailable = true;
  const trace = [];
  for (let minute = 0; minute < 8 || queue > 0; minute += 1) {
    const currentArrivals = arrivals[minute] ?? 0;
    const queueBefore = queue;
    const usedExtra = tokenAvailable && minute < 8 && queueBefore + currentArrivals >= threshold;
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    queue = queueBefore + currentArrivals - served;
    totalWaiting += queue;
    trace.push({ minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter: queue, waitingCost: queue, usedExtra });
    if (usedExtra) tokenAvailable = false;
  }
  return { totalWaiting, trace };
}

function replayCompletedCausal(arrivals, decisions) {
  const actions = new Map(decisions.map(({ prefix, action }) => [prefix.join(','), action]));
  let queue = 0;
  let totalWaiting = 0;
  let tokenAvailable = true;
  let firstUnseenMinute = null;
  const trace = [];
  for (let minute = 0; minute < 8 || queue > 0; minute += 1) {
    const currentArrivals = arrivals[minute] ?? 0;
    const queueBefore = queue;
    const knownAction = minute < 8 ? actions.get(arrivals.slice(0, minute + 1).join(',')) : undefined;
    if (minute < 8 && knownAction === undefined && firstUnseenMinute === null) firstUnseenMinute = minute;
    const spendByRule = minute < 8 && (knownAction === undefined
      ? queueBefore + currentArrivals >= 2
      : knownAction === 'spend');
    const usedExtra = tokenAvailable && spendByRule;
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    queue = queueBefore + currentArrivals - served;
    totalWaiting += queue;
    trace.push({ minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter: queue, waitingCost: queue, usedExtra });
    if (usedExtra) tokenAvailable = false;
  }
  return { totalWaiting, trace, firstUnseenMinute };
}

function validateWitness(witness, expectedTotal) {
  assert.equal(witness.arrivals.length, 8);
  assert.ok(witness.arrivals.every((arrivals) => Number.isInteger(arrivals) && arrivals >= 0 && arrivals <= 2));
  assert.ok(witness.arrivals.reduce((total, arrivals) => total + arrivals, 0) >= expectedTotal.minimumTotal);
  assert.ok(witness.arrivals.reduce((total, arrivals) => total + arrivals, 0) <= expectedTotal.maximumTotal);
  assert.equal(witness.totalWaiting, witness.trace.reduce((total, entry) => total + entry.waitingCost, 0));
  let queue = 0;
  for (const entry of witness.trace) {
    assert.equal(entry.queueBefore, queue);
    assert.equal(entry.queueBefore + entry.arrivals, entry.served + entry.queueAfter);
    assert.equal(entry.waitingCost, entry.queueAfter);
    assert.equal(entry.capacity, entry.usedExtra ? 2 : 1);
    assert.equal(entry.served, Math.min(entry.queueBefore + entry.arrivals, entry.capacity));
    if (entry.minute >= 8) assert.equal(entry.usedExtra, false);
    queue = entry.queueAfter;
  }
  assert.equal(queue, 0);
}

test('constraints accept exactly ordered whole totals from zero through sixteen', () => {
  assert.deepEqual(validateUncertainty({ minimumTotal: 0, maximumTotal: 16, extra: true }),
    { minimumTotal: 0, maximumTotal: 16 });
  for (const constraints of [
    null, [], {}, { minimumTotal: -1, maximumTotal: 1 },
    { minimumTotal: 2, maximumTotal: 1 }, { minimumTotal: 0, maximumTotal: 17 },
    { minimumTotal: 0.5, maximumTotal: 1 }, { minimumTotal: 0, maximumTotal: NaN },
    { minimumTotal: '0', maximumTotal: 1 }
  ]) assert.throws(() => validateUncertainty(constraints));
});

test('segment bounds must exactly partition eight minutes and intersect the global budget', () => {
  const segments = [
    { startMinute: 0, endMinute: 4, minimum: 2, maximum: 4 },
    { startMinute: 4, endMinute: 8, minimum: 2, maximum: 4 }
  ];
  assert.deepEqual(validateUncertainty({ minimumTotal: 6, maximumTotal: 6, segments }),
    { minimumTotal: 6, maximumTotal: 6, segments });
  for (const candidate of [
    [{ ...segments[0], startMinute: 1 }, segments[1]],
    [{ ...segments[0], endMinute: 3 }, segments[1]],
    [{ ...segments[0], endMinute: 5 }, segments[1]],
    [{ ...segments[0], minimum: 9, maximum: 9 }, segments[1]],
    [segments[0], { ...segments[1], minimum: 0, maximum: 0 }]
  ]) assert.throws(() => validateUncertainty({ minimumTotal: 6, maximumTotal: 6, segments: candidate }));
});

test('enumerates 784 exact-six futures and returns compact robust and fixed counterexamples', () => {
  const caseData = createExample('two-bursts');
  const result = analyzeUncertainty(caseData, { minimumTotal: 6, maximumTotal: 6 });
  assert.deepEqual(result.constraints, { minimumTotal: 6, maximumTotal: 6 });
  assert.equal(result.scenarioCount, 784);
  assert.ok(result.stateCount > 0 && result.stateCount < result.scenarioCount);
  assert.deepEqual(result.includedScenarioIds, []);
  assert.deepEqual(result.excludedScenarioIds, ['early-burst', 'late-burst']);
  assert.deepEqual(result.fixed.map(({ minute }) => minute), Array.from({ length: 8 }, (_unused, minute) => minute));
  assert.deepEqual(result.fixed.map(({ worstWaiting }) => worstWaiting), Array(8).fill(9));
  assert.deepEqual(result.bestFixedMinutes, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(result.results.map(({ id, worstWaiting }) => [id, worstWaiting]), [
    ['robust', 4], ['best-fixed', 9], ['threshold', 4], ['completed-causal', 4]
  ]);
  const sequences = enumerateArrivals(6, 6);
  assert.equal(sequences.length, result.scenarioCount);
  for (const fixed of result.fixed) {
    const worst = Math.max(...sequences.map((arrivals) => replay(arrivals, fixed.minute).totalWaiting));
    assert.equal(fixed.worstWaiting, worst);
    validateWitness(fixed.witness, result.constraints);
    assert.equal(fixed.witness.totalWaiting, fixed.worstWaiting);
  }
  for (const entry of result.results) {
    validateWitness(entry.witness, result.constraints);
    assert.equal(entry.witness.totalWaiting, entry.worstWaiting);
  }
  assert.equal(result.results[0].witness.arrivals.join(','), '0,0,0,0,0,2,2,2');
  assert.equal(result.results[0].witness.trace[0].tokenAvailable, true);
  assert.equal(result.results[0].witness.trace[0].observedTotal, 0);
  assert.equal(result.results[0].witness.trace[0].waitWorstRemaining, 4);
  assert.equal(result.results[0].witness.trace[0].spendWorstRemaining, 9);
  assert.ok(result.results[0].witness.trace.slice(0, 8)
    .every(({ waitWorstRemaining, spendWorstRemaining, tokenAvailable, observedTotal }) =>
      Number.isInteger(waitWorstRemaining) && (spendWorstRemaining === null || Number.isInteger(spendWorstRemaining))
        && typeof tokenAvailable === 'boolean' && Number.isInteger(observedTotal)));
});

test('all rule scores use the same complete future set and the original strategy declares its threshold-two fallback', () => {
  const caseData = createExample('threshold-trap');
  const constraints = { minimumTotal: 6, maximumTotal: 6 };
  const result = analyzeUncertainty(caseData, constraints);
  const sequences = enumerateArrivals(6, 6);
  const originalPolicy = synthesizePolicy(caseData);
  const manualWorst = Math.max(...sequences.map((arrivals) => replayCompletedCausal(arrivals, originalPolicy.decisions).totalWaiting));
  const thresholdWorst = Math.max(...sequences.map((arrivals) => replayThreshold(arrivals, 2).totalWaiting));
  const robust = result.results.find(({ id }) => id === 'robust');
  const completed = result.results.find(({ id }) => id === 'completed-causal');
  assert.equal(result.scenarioCount, 784);
  assert.deepEqual(result.includedScenarioIds, ['first-burst', 'shifted-burst']);
  assert.deepEqual(result.excludedScenarioIds, []);
  assert.equal(robust.worstWaiting, 4);
  assert.equal(thresholdWorst, 4);
  assert.equal(completed.worstWaiting, 5);
  assert.equal(manualWorst, completed.worstWaiting);
  assert.equal(completed.witness.arrivals.join(','), '0,0,2,2,2,0,0,0');
  assert.equal(completed.witness.firstUnseenMinute, 3);
  assert.equal(completed.witness.trace[3].usedExtra, true);
  assert.equal(result.bestFixedMinutes.length > 0, true);
  for (const entry of result.results) {
    assert.ok(sequences.every((arrivals) => arrivals.reduce((sum, value) => sum + value, 0) === 6));
    validateWitness(entry.witness, constraints);
    assert.equal(entry.worstWaiting, entry.witness.totalWaiting);
  }
});

test('two cumulative-window bounds retain both examples and expose coarse timing information', () => {
  const caseData = createExample('information-fork');
  const constraints = { minimumTotal: 6, maximumTotal: 6, segments: [
    { startMinute: 0, endMinute: 4, minimum: 2, maximum: 4 },
    { startMinute: 4, endMinute: 8, minimum: 2, maximum: 4 }
  ] };
  const result = analyzeUncertainty(caseData, constraints);
  const sequences = enumerateArrivals(6, 6, constraints.segments);
  assert.equal(result.scenarioCount, 636);
  assert.equal(result.stateCount, 164);
  assert.deepEqual(result.includedScenarioIds, ['early-pressure', 'later-pressure']);
  assert.deepEqual(result.excludedScenarioIds, []);
  assert.deepEqual(result.bestFixedMinutes, [3]);
  assert.deepEqual(result.results.map(({ id, worstWaiting }) => [id, worstWaiting]), [
    ['robust', 4], ['best-fixed', 5], ['threshold', 4], ['completed-causal', 4]
  ]);
  assert.equal(result.results.find(({ id }) => id === 'robust').witness.arrivals.join(','), '0,0,0,2,0,0,2,2');
  const segmentTrace = result.results.find(({ id }) => id === 'robust').witness.trace;
  assert.equal(segmentTrace[3].segmentTotal, 2);
  assert.equal(segmentTrace[4].segmentTotal, 0);
  for (const fixed of result.fixed) {
    const actualWorst = Math.max(...sequences.map((arrivals) => replay(arrivals, fixed.minute).totalWaiting));
    assert.equal(fixed.worstWaiting, actualWorst);
    assert.equal(fixed.witness.totalWaiting, fixed.worstWaiting);
  }
  assert.equal(exhaustiveTrieValue(sequences), result.results.find(({ id }) => id === 'robust').worstWaiting);
  const totalOnly = analyzeUncertainty(caseData, { minimumTotal: 6, maximumTotal: 6 });
  assert.equal(totalOnly.scenarioCount, 784);
  assert.equal(totalOnly.results.find(({ id }) => id === 'best-fixed').worstWaiting, 9);
});

test('segment intersections may be infeasible and may deliberately exclude edited examples', () => {
  const caseData = createExample('information-fork');
  const exactThreeEach = analyzeUncertainty(caseData, { minimumTotal: 6, maximumTotal: 6, segments: [
    { startMinute: 0, endMinute: 4, minimum: 3, maximum: 3 },
    { startMinute: 4, endMinute: 8, minimum: 3, maximum: 3 }
  ] });
  assert.equal(exactThreeEach.scenarioCount, 256);
  assert.deepEqual(exactThreeEach.includedScenarioIds, []);
  assert.deepEqual(exactThreeEach.excludedScenarioIds, ['early-pressure', 'later-pressure']);
  assert.deepEqual(exactThreeEach.results.map(({ id, worstWaiting }) => [id, worstWaiting]), [
    ['robust', 2], ['best-fixed', 4], ['threshold', 2], ['completed-causal', 3]
  ]);
});

test('a broad total interval gives an explicit whole-space worst case', () => {
  const result = analyzeUncertainty(createExample('two-bursts'), { minimumTotal: 0, maximumTotal: 16 });
  assert.equal(result.scenarioCount, 6561);
  assert.deepEqual(result.results.map(({ id, worstWaiting }) => [id, worstWaiting]), [
    ['robust', 49], ['best-fixed', 49], ['threshold', 49], ['completed-causal', 49]
  ]);
  assert.deepEqual(result.results[0].witness.arrivals, Array(8).fill(2));
  assert.equal(result.results[0].witness.totalWaiting, 49);
  assert.ok(result.stateCount < result.scenarioCount);
  assert.deepEqual(result.includedScenarioIds, ['early-burst', 'late-burst']);
  assert.deepEqual(result.excludedScenarioIds, []);
});

test('the optional threshold is validated and controls only the declared threshold rule', () => {
  const caseData = createExample('threshold-trap');
  const constraints = { minimumTotal: 6, maximumTotal: 6 };
  assert.throws(() => analyzeUncertainty(caseData, constraints, { threshold: 0 }));
  assert.throws(() => analyzeUncertainty(caseData, constraints, { threshold: 3 }));
  const defaultResult = analyzeUncertainty(caseData, constraints);
  const alternateResult = analyzeUncertainty(caseData, constraints, { threshold: 1 });
  assert.equal(defaultResult.results.find(({ id }) => id === 'completed-causal').worstWaiting, 5);
  assert.equal(alternateResult.results.find(({ id }) => id === 'completed-causal').worstWaiting, 5);
  assert.notEqual(defaultResult.results.find(({ id }) => id === 'threshold').worstWaiting,
    alternateResult.results.find(({ id }) => id === 'threshold').worstWaiting);
});

test('case data and constraints remain unchanged and each result owns its returned witnesses', () => {
  const caseData = createExample('threshold-trap');
  const constraints = { minimumTotal: 6, maximumTotal: 6, ignored: true };
  const originalCase = JSON.stringify(caseData);
  const originalConstraints = JSON.stringify(constraints);
  const result = analyzeUncertainty(caseData, constraints);
  const expected = structuredClone(result);
  const siblingQueue = result.fixed[0].witness.trace[0].queueAfter;
  assert.equal(JSON.stringify(caseData), originalCase);
  assert.equal(JSON.stringify(constraints), originalConstraints);
  assert.equal('ignored' in result.constraints, false);
  result.constraints.minimumTotal = 0;
  result.fixed[0].witness.arrivals[0] = 99;
  result.fixed[1].witness.trace[0].queueAfter = 99;
  result.results[0].witness.trace[0].waitWorstRemaining = 99;
  result.includedScenarioIds.push('invented');
  assert.equal(result.fixed[0].witness.trace[0].queueAfter, siblingQueue);
  assert.deepEqual(analyzeUncertainty(caseData, constraints), expected);
  assert.throws(() => analyzeUncertainty(null, constraints));
  assert.throws(() => analyzeUncertainty(caseData, constraints, null));
  const emptyCase = {
    schemaVersion: 1,
    title: '无到达',
    scenarios: [{ id: 'empty', label: '无到达', arrivals: Array(8).fill(0) }]
  };
  const emptyResult = analyzeUncertainty(emptyCase, { minimumTotal: 0, maximumTotal: 0 });
  assert.equal(emptyResult.results.find(({ id }) => id === 'completed-causal').witness.firstUnseenMinute, null);
});
