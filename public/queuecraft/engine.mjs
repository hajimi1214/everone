const horizonMinutes = 8;
const maximumArrival = 2;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function validateText(value, label) {
  if (typeof value !== 'string') throw new TypeError(`${label}必须是字符串。`);
  return value;
}

function policyId(policy) {
  return policy.kind === 'fixed' ? `fixed-${policy.minute}` : `threshold-${policy.threshold}`;
}

function validatePolicy(source) {
  requireRecord(source, '策略');
  if (source.kind === 'fixed') {
    if (!Number.isInteger(source.minute) || source.minute < 0 || source.minute >= horizonMinutes) {
      throw new RangeError('固定策略的额外服务分钟必须是 0 到 7 的整数。');
    }
    return { kind: 'fixed', minute: source.minute };
  }
  if (source.kind === 'threshold') {
    if (source.threshold !== 1 && source.threshold !== 2) {
      throw new RangeError('阈值策略必须使用阈值 1 或 2。');
    }
    return { kind: 'threshold', threshold: source.threshold };
  }
  throw new RangeError('策略类型必须是 fixed 或 threshold。');
}

function simulateScenario(scenario, policy) {
  let queue = 0;
  let tokenUnused = true;
  const trace = [];
  let minute = 0;
  let totalWaiting = 0;

  while (minute < horizonMinutes || queue > 0) {
    const arrivals = minute < horizonMinutes ? scenario.arrivals[minute] : 0;
    const queueBefore = queue;
    const queueAfterArrivals = queueBefore + arrivals;
    const fixedUse = policy.kind === 'fixed' && policy.minute === minute;
    const thresholdUse = policy.kind === 'threshold' && minute < horizonMinutes
      && queueAfterArrivals >= policy.threshold;
    const usedExtra = tokenUnused && (fixedUse || thresholdUse);
    const capacity = usedExtra ? 2 : 1;
    const served = Math.min(queueAfterArrivals, capacity);
    const queueAfter = queueAfterArrivals - served;
    const waitingCost = queueAfter;

    trace.push({
      minute,
      arrivals,
      queueBefore,
      capacity,
      served,
      queueAfter,
      waitingCost,
      usedExtra
    });
    totalWaiting += waitingCost;
    queue = queueAfter;
    if (usedExtra) tokenUnused = false;
    minute += 1;
  }

  return { scenarioId: scenario.id, totalWaiting, trace };
}

export function validateCase(source) {
  requireRecord(source, '情景集');
  if (source.schemaVersion !== 1) throw new RangeError('情景集版本必须是 1。');
  const title = validateText(source.title, '情景集标题');
  if (!Array.isArray(source.scenarios) || source.scenarios.length < 1 || source.scenarios.length > 8) {
    throw new RangeError('情景数量必须是 1 到 8 个。');
  }

  const scenarioIds = new Set();
  const scenarios = source.scenarios.map((sourceScenario) => {
    requireRecord(sourceScenario, '情景');
    const id = validateText(sourceScenario.id, '情景 ID');
    if (id.length === 0 || scenarioIds.has(id)) throw new RangeError('情景 ID 必须非空且不能重复。');
    const label = validateText(sourceScenario.label, '情景名称');
    if (!Array.isArray(sourceScenario.arrivals) || sourceScenario.arrivals.length !== horizonMinutes) {
      throw new RangeError('每个情景必须包含 8 个到达数。');
    }
    const arrivals = sourceScenario.arrivals.map((arrival) => {
      if (!Number.isInteger(arrival) || arrival < 0 || arrival > maximumArrival) {
        throw new RangeError('每分钟到达数必须是 0 到 2 的整数。');
      }
      return arrival;
    });
    scenarioIds.add(id);
    return { id, label, arrivals };
  });

  return { schemaVersion: 1, title, scenarios };
}

export function evaluatePolicy(caseData, policy) {
  const validatedCase = validateCase(caseData);
  const validatedPolicy = validatePolicy(policy);
  const scenarioResults = validatedCase.scenarios.map((scenario) => simulateScenario(scenario, validatedPolicy));
  const totalWaitingValues = scenarioResults.map(({ totalWaiting }) => totalWaiting);
  const worstWaiting = Math.max(...totalWaitingValues);
  const bestWaiting = Math.min(...totalWaitingValues);
  const worstScenarioIds = scenarioResults
    .filter(({ totalWaiting }) => totalWaiting === worstWaiting)
    .map(({ scenarioId }) => scenarioId);
  return {
    policy: { ...validatedPolicy },
    scenarioResults: scenarioResults.map((scenarioResult) => ({
      scenarioId: scenarioResult.scenarioId,
      totalWaiting: scenarioResult.totalWaiting,
      trace: scenarioResult.trace.map((entry) => ({ ...entry }))
    })),
    worstWaiting,
    bestWaiting,
    worstScenarioIds
  };
}

export function comparePolicies(caseData, policies) {
  const validatedCase = validateCase(caseData);
  if (!Array.isArray(policies) || policies.length === 0) {
    throw new RangeError('策略列表必须至少包含一条策略。');
  }
  const results = policies.map((policy) => evaluatePolicy(validatedCase, policy));
  const bestWorstWaiting = Math.min(...results.map(({ worstWaiting }) => worstWaiting));
  const bestPolicyIds = results
    .filter(({ worstWaiting }) => worstWaiting === bestWorstWaiting)
    .map(({ policy }) => policyId(policy));
  const scenarioRegret = validatedCase.scenarios.map((scenario) => {
    const scenarioValues = results.map((result) => ({
      policyId: policyId(result.policy),
      totalWaiting: result.scenarioResults.find(({ scenarioId }) => scenarioId === scenario.id).totalWaiting
    }));
    const bestScenarioWaiting = Math.min(...scenarioValues.map(({ totalWaiting }) => totalWaiting));
    return {
      scenarioId: scenario.id,
      bestWaiting: bestScenarioWaiting,
      policies: scenarioValues.map(({ policyId: id, totalWaiting }) => ({
        policyId: id,
        totalWaiting,
        regret: totalWaiting - bestScenarioWaiting
      }))
    };
  });
  return {
    results,
    bestWorstWaiting,
    bestPolicyIds,
    scenarioRegret
  };
}

export function createExample(kind = 'two-bursts') {
  if (kind === 'information-fork') {
    return validateCase({
      schemaVersion: 1,
      title: '相同开场，不同未来',
      scenarios: [
        { id: 'early-pressure', label: '眼前接续到达，后段零星', arrivals: [2, 2, 0, 0, 0, 0, 2, 0] },
        { id: 'later-pressure', label: '眼前暂歇，后段接续到达', arrivals: [2, 0, 0, 0, 2, 2, 0, 0] }
      ]
    });
  }
  if (kind === 'two-bursts') {
    return validateCase({
      schemaVersion: 1,
      title: '两次突发到达',
      scenarios: [
        { id: 'early-burst', label: '前段突发', arrivals: [0, 2, 2, 0, 0, 0, 0, 0] },
        { id: 'late-burst', label: '后段突发', arrivals: [0, 0, 0, 0, 0, 2, 2, 0] }
      ]
    });
  }
  if (kind === 'threshold-trap') {
    return validateCase({
      schemaVersion: 1,
      title: '阈值规则的陷阱',
      scenarios: [
        { id: 'first-burst', label: '第一次突发更早', arrivals: [0, 2, 0, 0, 2, 2, 0, 0] },
        { id: 'shifted-burst', label: '第一次突发再晚一分钟', arrivals: [0, 0, 2, 0, 2, 2, 0, 0] }
      ]
    });
  }
  throw new RangeError('未知的候场示例。');
}
