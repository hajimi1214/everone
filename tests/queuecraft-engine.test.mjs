import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePolicies, createExample, evaluatePolicy, validateCase } from '../public/queuecraft/engine.mjs';

function manualTrace(arrivals, extraMinute) {
  let queue = 0;
  let minute = 0;
  const trace = [];
  while (minute < arrivals.length || queue > 0) {
    const currentArrivals = minute < arrivals.length ? arrivals[minute] : 0;
    const queueBefore = queue;
    const capacity = minute === extraMinute ? 2 : 1;
    const served = Math.min(queueBefore + currentArrivals, capacity);
    const queueAfter = queueBefore + currentArrivals - served;
    trace.push({ minute, arrivals: currentArrivals, queueBefore, capacity, served, queueAfter });
    queue = queueAfter;
    minute += 1;
  }
  return trace;
}

function allDeclaredPolicies() {
  return [
    ...Array.from({ length: 8 }, (_unused, minute) => ({ kind: 'fixed', minute })),
    { kind: 'threshold', threshold: 1 },
    { kind: 'threshold', threshold: 2 }
  ];
}

test('every trace conserves arrivals, service, queue, and waiting cost', () => {
  for (const kind of ['two-bursts', 'threshold-trap']) {
    const caseData = createExample(kind);
    for (const policy of allDeclaredPolicies()) {
      const result = evaluatePolicy(caseData, policy);
      for (const scenarioResult of result.scenarioResults) {
        const scenario = caseData.scenarios.find(({ id }) => id === scenarioResult.scenarioId);
        const reference = policy.kind === 'fixed' ? manualTrace(scenario.arrivals, policy.minute) : null;
        for (const [index, entry] of scenarioResult.trace.entries()) {
          assert.equal(entry.queueBefore + entry.arrivals, entry.served + entry.queueAfter);
          assert.equal(entry.waitingCost, entry.queueAfter);
          assert.ok(entry.served >= 0 && entry.served <= entry.capacity);
          if (reference) assert.deepEqual(
            { minute: entry.minute, arrivals: entry.arrivals, queueBefore: entry.queueBefore, capacity: entry.capacity, served: entry.served, queueAfter: entry.queueAfter },
            reference[index]
          );
          if (entry.usedExtra) assert.equal(entry.capacity, 2);
          if (entry.minute >= 8) {
            assert.equal(entry.arrivals, 0);
            assert.equal(entry.usedExtra, false);
          }
        }
        assert.equal(scenarioResult.trace.at(-1).queueAfter, 0);
      }
    }
  }
});

test('validation accepts only complete finite cases and returns a detached whitelist', () => {
  const source = createExample('two-bursts');
  assert.deepEqual(validateCase(source), source);
  const invalidCases = [
    null, [], { ...source, schemaVersion: 2 }, { ...source, title: 1 },
    { ...source, scenarios: [] }, { ...source, scenarios: source.scenarios.slice(0, 1).concat(source.scenarios) },
    { ...source, scenarios: [{ ...source.scenarios[0], id: source.scenarios[1].id }, source.scenarios[1]] },
    { ...source, scenarios: [{ ...source.scenarios[0], arrivals: [0, 1] }, source.scenarios[1]] },
    { ...source, scenarios: [{ ...source.scenarios[0], arrivals: [0, 1, 0, 0, 0, 0, 0, 3] }, source.scenarios[1]] }
  ];
  for (const invalidCase of invalidCases) assert.throws(() => validateCase(invalidCase));
  const detached = validateCase({ ...source, extra: true, scenarios: source.scenarios.map((scenario) => ({ ...scenario, extra: true })) });
  detached.scenarios[0].arrivals[0] = 2;
  assert.equal(source.scenarios[0].arrivals[0], 0);
  assert.equal('extra' in detached, false);
  assert.equal('extra' in detached.scenarios[0], false);
});

test('evaluation returns detached traces and leaves the case and policy unchanged', () => {
  const caseData = createExample('two-bursts');
  const policy = { kind: 'fixed', minute: 1 };
  const originalCase = JSON.stringify(caseData);
  const originalPolicy = JSON.stringify(policy);
  const result = evaluatePolicy(caseData, policy);
  result.policy.minute = 7;
  result.scenarioResults[0].trace[0].queueAfter = 999;
  result.worstScenarioIds.push('fake');
  assert.equal(JSON.stringify(caseData), originalCase);
  assert.equal(JSON.stringify(policy), originalPolicy);
  assert.equal(evaluatePolicy(caseData, policy).scenarioResults[0].trace[0].queueAfter, 0);
  assert.notStrictEqual(result.policy, policy);
  assert.notStrictEqual(result.scenarioResults[0].trace, result.scenarioResults[1].trace);
});

test('fixed and threshold policies expose exact totals from the engine', () => {
  const caseData = createExample('two-bursts');
  const fixed = evaluatePolicy(caseData, { kind: 'fixed', minute: 1 });
  const threshold = evaluatePolicy(caseData, { kind: 'threshold', threshold: 2 });
  assert.deepEqual(fixed.scenarioResults.map(({ totalWaiting }) => totalWaiting), [1, 4]);
  assert.deepEqual(threshold.scenarioResults.map(({ totalWaiting }) => totalWaiting), [1, 1]);
  assert.equal(fixed.worstWaiting, 4);
  assert.equal(fixed.bestWaiting, 1);
  assert.deepEqual(threshold.worstScenarioIds, ['early-burst', 'late-burst']);
  assert.equal(threshold.scenarioResults[0].trace[1].usedExtra, true);
});

test('comparison identifies minimax policies among every fixed minute and threshold rule', () => {
  const comparison = comparePolicies(createExample('threshold-trap'), allDeclaredPolicies());
  assert.equal(comparison.bestWorstWaiting, Math.min(...comparison.results.map(({ worstWaiting }) => worstWaiting)));
  assert.deepEqual(comparison.bestPolicyIds, ['fixed-4']);
  const fixedFour = comparison.results.find(({ policy }) => policy.kind === 'fixed' && policy.minute === 4);
  assert.equal(fixedFour.worstWaiting, comparison.bestWorstWaiting);
  assert.equal(comparison.scenarioRegret.length, 2);
  assert.deepEqual(comparison.scenarioRegret.map(({ bestWaiting }) => bestWaiting), [2, 2]);
});

test('worst scenario IDs witness every policy result including ties', () => {
  const result = evaluatePolicy(createExample('threshold-trap'), { kind: 'threshold', threshold: 2 });
  assert.equal(result.worstWaiting, 4);
  assert.deepEqual(result.worstScenarioIds, ['first-burst', 'shifted-burst']);
  for (const scenarioResult of result.scenarioResults) {
    if (result.worstScenarioIds.includes(scenarioResult.scenarioId)) {
      assert.equal(scenarioResult.totalWaiting, result.worstWaiting);
    }
  }
});

test('examples are detached and preserve their declared arrival families', () => {
  const first = createExample('two-bursts');
  const second = createExample('two-bursts');
  first.scenarios[0].arrivals[1] = 0;
  assert.deepEqual(second.scenarios.map(({ arrivals }) => arrivals), [
    [0, 2, 2, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 2, 2, 0]
  ]);
  assert.deepEqual(createExample('threshold-trap').scenarios.map(({ arrivals }) => arrivals), [
    [0, 2, 0, 0, 2, 2, 0, 0],
    [0, 0, 2, 0, 2, 2, 0, 0]
  ]);
  assert.throws(() => createExample('unknown'));
});

test('malformed policies are rejected before evaluation or comparison', () => {
  const caseData = createExample('two-bursts');
  const invalidPolicies = [
    null, [], {}, { kind: 'fixed', minute: -1 }, { kind: 'fixed', minute: 8 },
    { kind: 'fixed', minute: 1.5 }, { kind: 'threshold', threshold: 0 },
    { kind: 'threshold', threshold: 3 }, { kind: 'other', minute: 1 }
  ];
  for (const policy of invalidPolicies) {
    assert.throws(() => evaluatePolicy(caseData, policy));
    assert.throws(() => comparePolicies(caseData, [policy]));
  }
  assert.throws(() => comparePolicies(caseData, []));
  assert.throws(() => comparePolicies(caseData, null));
});
