import assert from 'node:assert/strict';
import test from 'node:test';
import { synthesizePolicy } from '../public/queuecraft/causal.mjs';
import { createExample, evaluatePolicy } from '../public/queuecraft/engine.mjs';

function makeCase(sequences) {
  return {
    schemaVersion: 1,
    title: '因果决策测试',
    scenarios: sequences.map((arrivals, index) => ({
      id: 'scenario-' + index,
      label: '情景 ' + (index + 1),
      arrivals: [...arrivals]
    }))
  };
}

function ambiguityCase() {
  return makeCase([
    [2, 2, 0, 0, 0, 0, 2, 0],
    [2, 0, 0, 0, 2, 2, 0, 0]
  ]);
}

function manualWaiting(arrivals, spendMinute) {
  let queue = 0;
  let totalWaiting = 0;
  for (let minute = 0; minute < arrivals.length || queue > 0; minute += 1) {
    queue += arrivals[minute] ?? 0;
    queue = Math.max(0, queue - (minute === spendMinute ? 2 : 1));
    totalWaiting += queue;
  }
  return totalWaiting;
}

function enumeratePolicyTrees(sequences) {
  let bestWorst = Infinity;
  const spendMinutes = [];
  function visit(scenarioIndex) {
    if (scenarioIndex < sequences.length) {
      for (let minute = -1; minute < 8; minute += 1) {
        spendMinutes[scenarioIndex] = minute;
        visit(scenarioIndex + 1);
      }
      return;
    }
    const actions = new Map();
    for (const [index, arrivals] of sequences.entries()) {
      for (let minute = 0; minute < 8; minute += 1) {
        const prefix = arrivals.slice(0, minute + 1).join(',');
        const action = spendMinutes[index] === minute;
        if (actions.has(prefix) && actions.get(prefix) !== action) return;
        actions.set(prefix, action);
      }
    }
    const worst = Math.max(...sequences.map((arrivals, index) => manualWaiting(arrivals, spendMinutes[index])));
    bestWorst = Math.min(bestWorst, worst);
  }
  visit(0);
  return bestWorst;
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

test('one reached decision per observed prefix shares actions and complete possible-scenario sets', () => {
  const caseData = ambiguityCase();
  caseData.scenarios.push({ ...caseData.scenarios[0], id: 'duplicate-path' });
  const result = synthesizePolicy(caseData);
  const prefixKeys = result.decisions.map(({ prefix }) => prefix.join(','));
  const expectedPrefixes = new Set(caseData.scenarios.flatMap(({ arrivals }) =>
    arrivals.map((_unused, minute) => arrivals.slice(0, minute + 1).join(','))));
  assert.equal(new Set(prefixKeys).size, result.decisions.length);
  assert.equal(new Set(result.decisions.map(({ id }) => id)).size, result.decisions.length);
  assert.deepEqual(new Set(prefixKeys), expectedPrefixes);
  for (const decision of result.decisions) {
    assert.equal(decision.prefix.length, decision.minute + 1);
    assert.deepEqual(decision.possibleScenarioIds, caseData.scenarios.filter(({ arrivals }) =>
      arrivals.slice(0, decision.minute + 1).join(',') === decision.prefix.join(',')).map(({ id }) => id));
    for (const scenarioId of decision.possibleScenarioIds) {
      const scenarioResult = result.scenarioResults.find((candidate) => candidate.scenarioId === scenarioId);
      const entry = scenarioResult.trace[decision.minute];
      assert.equal(entry.usedExtra, decision.action === 'spend');
      assert.equal(entry.queueBefore, decision.queueBefore);
      assert.equal(entry.queueBefore + entry.arrivals, decision.queueAfterArrivals);
      assert.equal(decision.tokenAvailable, !scenarioResult.trace.slice(0, decision.minute).some(({ usedExtra }) => usedExtra));
      assert.equal(decision.spendWorstRemaining === null, !decision.tokenAvailable);
    }
    const availableValues = [decision.waitWorstRemaining, decision.spendWorstRemaining].filter((value) => value !== null);
    assert.equal(decision.worstRemaining, Math.min(...availableValues));
    if (decision.waitWorstRemaining === decision.spendWorstRemaining) assert.equal(decision.action, 'wait');
    const actualWorstRemaining = Math.max(...decision.possibleScenarioIds.map((scenarioId) =>
      result.scenarioResults.find((candidate) => candidate.scenarioId === scenarioId).trace
        .slice(decision.minute).reduce((total, entry) => total + entry.waitingCost, 0)));
    assert.equal(decision.worstRemaining, actualWorstRemaining);
  }
  const reversed = synthesizePolicy({ ...caseData, scenarios: [...caseData.scenarios].reverse() });
  assert.deepEqual(reversed.decisions.map(({ prefix, action }) => ({ prefix, action })),
    result.decisions.map(({ prefix, action }) => ({ prefix, action })));
});

test('sample causal optima cannot exceed any declared fixed or threshold policy', () => {
  const policies = [
    ...Array.from({ length: 8 }, (_unused, minute) => ({ kind: 'fixed', minute })),
    { kind: 'threshold', threshold: 1 },
    { kind: 'threshold', threshold: 2 }
  ];
  for (const kind of ['two-bursts', 'threshold-trap']) {
    const caseData = createExample(kind);
    const result = synthesizePolicy(caseData);
    for (const policy of policies) assert.ok(result.worstWaiting <= evaluatePolicy(caseData, policy).worstWaiting);
    assert.ok(result.foresight.worstWaiting <= result.worstWaiting);
    for (const foresight of result.foresight.scenarioResults) {
      const scenario = caseData.scenarios.find(({ id }) => id === foresight.scenarioId);
      const costs = Array.from({ length: 8 }, (_unused, minute) => manualWaiting(scenario.arrivals, minute));
      assert.equal(foresight.totalWaiting, Math.min(...costs));
      assert.equal(foresight.minute, costs.indexOf(Math.min(...costs)));
    }
  }
});

test('ambiguous first arrivals force causal cost 3 versus foresight 2', () => {
  const result = synthesizePolicy(ambiguityCase());
  assert.equal(result.worstWaiting, 3);
  assert.equal(result.foresight.worstWaiting, 2);
  assert.equal(result.informationGap, 1);
  assert.deepEqual(result.foresight.scenarioResults, [
    { scenarioId: 'scenario-0', totalWaiting: 2, minute: 0 },
    { scenarioId: 'scenario-1', totalWaiting: 2, minute: 4 }
  ]);
  assert.equal(result.decisions[0].action, 'wait');
  assert.equal(result.decisions[0].waitWorstRemaining, 3);
  assert.equal(result.decisions[0].spendWorstRemaining, 4);
  assert.deepEqual(result.scenarioResults.map(({ totalWaiting }) => totalWaiting), [3, 2]);
  assert.deepEqual(result.worstScenarioIds, ['scenario-0']);
});

test('prefix dynamic programming matches independent exhaustive policy-tree enumeration', () => {
  const cases = [
    ambiguityCase(),
    createExample('threshold-trap'),
    makeCase([[0, 0, 0, 0, 2, 2, 2, 2]]),
    makeCase([
      [0, 2, 0, 0, 0, 0, 2, 0],
      [1, 0, 2, 0, 0, 2, 0, 0],
      [2, 0, 0, 0, 2, 2, 0, 0]
    ]),
    makeCase([
      [1, 2, 0, 0, 2, 0, 0, 0],
      [1, 2, 0, 2, 0, 0, 0, 0],
      [1, 2, 0, 0, 2, 0, 2, 0]
    ])
  ];
  for (const caseData of cases) {
    assert.equal(synthesizePolicy(caseData).worstWaiting,
      enumeratePolicyTrees(caseData.scenarios.map(({ arrivals }) => arrivals)));
  }
});

test('deterministic replay conserves queues and exactly includes the baseline drain tail', () => {
  const caseData = makeCase([
    [2, 2, 2, 2, 2, 2, 2, 2],
    [2, 2, 2, 2, 2, 2, 2, 1]
  ]);
  const result = synthesizePolicy(caseData);
  for (const [scenarioIndex, scenarioResult] of result.scenarioResults.entries()) {
    let previousQueue = 0;
    let tokenUses = 0;
    for (const entry of scenarioResult.trace) {
      assert.deepEqual(Object.keys(entry).sort(),
        ['minute', 'arrivals', 'queueBefore', 'capacity', 'served', 'queueAfter', 'waitingCost', 'usedExtra'].sort());
      assert.equal(entry.queueBefore, previousQueue);
      assert.equal(entry.arrivals, entry.minute < 8 ? caseData.scenarios[scenarioIndex].arrivals[entry.minute] : 0);
      assert.equal(entry.queueBefore + entry.arrivals, entry.served + entry.queueAfter);
      assert.equal(entry.served, Math.min(entry.queueBefore + entry.arrivals, entry.capacity));
      assert.equal(entry.capacity, entry.usedExtra ? 2 : 1);
      assert.equal(entry.waitingCost, entry.queueAfter);
      if (entry.usedExtra) tokenUses += 1;
      if (entry.minute >= 8) assert.equal(entry.usedExtra, false);
      previousQueue = entry.queueAfter;
    }
    assert.ok(tokenUses <= 1);
    assert.equal(previousQueue, 0);
    assert.equal(scenarioResult.totalWaiting, scenarioResult.trace.reduce((total, entry) => total + entry.waitingCost, 0));
    const queueAfterHorizon = scenarioResult.trace[7].queueAfter;
    assert.equal(scenarioResult.trace.slice(8).reduce((total, entry) => total + entry.waitingCost, 0),
      queueAfterHorizon * (queueAfterHorizon - 1) / 2);
    const spendMinute = scenarioResult.trace.find(({ usedExtra }) => usedExtra)?.minute;
    assert.deepEqual(scenarioResult, evaluatePolicy(caseData, { kind: 'fixed', minute: spendMinute }).scenarioResults[scenarioIndex]);
  }
  assert.equal(result.worstWaiting, Math.max(...result.scenarioResults.map(({ totalWaiting }) => totalWaiting)));
  assert.deepEqual(result.worstScenarioIds, result.scenarioResults
    .filter(({ totalWaiting }) => totalWaiting === result.worstWaiting).map(({ scenarioId }) => scenarioId));
});

test('zero arrivals deterministically wait through every tie without spending', () => {
  const caseData = makeCase([Array(8).fill(0), Array(8).fill(0)]);
  const result = synthesizePolicy(caseData);
  assert.equal(result.worstWaiting, 0);
  assert.equal(result.foresight.worstWaiting, 0);
  assert.equal(result.informationGap, 0);
  assert.equal(result.decisions.length, 8);
  assert.deepEqual(result.worstScenarioIds, ['scenario-0', 'scenario-1']);
  for (const decision of result.decisions) {
    assert.equal(decision.action, 'wait');
    assert.equal(decision.tokenAvailable, true);
    assert.equal(decision.waitWorstRemaining, 0);
    assert.equal(decision.spendWorstRemaining, 0);
  }
  for (const scenarioResult of result.scenarioResults) {
    assert.equal(scenarioResult.trace.length, 8);
    assert.ok(scenarioResult.trace.every(({ usedExtra }) => !usedExtra));
  }
  assert.deepEqual(synthesizePolicy(caseData), result);
});

test('full validation precedes synthesis and frozen inputs and returned witnesses stay detached', () => {
  const caseData = freezeDeep(ambiguityCase());
  const original = JSON.stringify(caseData);
  const result = synthesizePolicy(caseData);
  const expected = structuredClone(result);
  const siblingQueue = result.scenarioResults[1].trace[0].queueBefore;
  const siblingPrefix = result.decisions[1].prefix[0];
  result.scenarioResults[0].trace[0].queueBefore = 99;
  result.decisions[0].prefix[0] = 99;
  result.decisions[0].possibleScenarioIds.push('fake');
  result.worstScenarioIds.push('fake');
  result.foresight.scenarioResults[0].minute = 99;
  assert.equal(result.scenarioResults[1].trace[0].queueBefore, siblingQueue);
  assert.equal(result.decisions[1].prefix[0], siblingPrefix);
  assert.equal(JSON.stringify(caseData), original);
  assert.deepEqual(synthesizePolicy(caseData), expected);
  const invalidCases = [
    null, [], {}, { ...caseData, schemaVersion: 2 }, { ...caseData, title: 1 },
    { ...caseData, scenarios: [] }, { ...caseData, scenarios: Array(9).fill(caseData.scenarios[0]) },
    { ...caseData, scenarios: [...caseData.scenarios, caseData.scenarios[0]] },
    { ...caseData, scenarios: [caseData.scenarios[0], { ...caseData.scenarios[1], label: null }] },
    { ...caseData, scenarios: [caseData.scenarios[0], { ...caseData.scenarios[1], arrivals: [0] }] },
    ...[-1, 3, 0.5, NaN].map((arrival) => ({
      ...caseData,
      scenarios: [caseData.scenarios[0], { ...caseData.scenarios[1], arrivals: [arrival, 0, 0, 0, 0, 0, 0, 0] }]
    }))
  ];
  for (const invalidCase of invalidCases) assert.throws(() => synthesizePolicy(invalidCase));
});
