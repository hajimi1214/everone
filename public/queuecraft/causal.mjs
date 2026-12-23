import { evaluatePolicy, validateCase } from './engine.mjs';

const horizonMinutes = 8;

function buildTrie(scenarios) {
  const root = { children: new Map() };
  for (const scenario of scenarios) {
    let parent = root;
    const prefix = [];
    for (const [minute, arrivals] of scenario.arrivals.entries()) {
      prefix.push(arrivals);
      if (!parent.children.has(arrivals)) {
        parent.children.set(arrivals, {
          id: 'prefix-' + prefix.join('-'),
          minute,
          prefix: [...prefix],
          possibleScenarioIds: [],
          children: new Map()
        });
      }
      parent = parent.children.get(arrivals);
      parent.possibleScenarioIds.push(scenario.id);
    }
  }
  return root;
}

function findForesight(caseData) {
  const fixedResults = Array.from({ length: horizonMinutes }, (_unused, minute) =>
    evaluatePolicy(caseData, { kind: 'fixed', minute }));
  const scenarioResults = caseData.scenarios.map((scenario, scenarioIndex) => {
    let minute = 0;
    let totalWaiting = fixedResults[0].scenarioResults[scenarioIndex].totalWaiting;
    for (let candidate = 1; candidate < horizonMinutes; candidate += 1) {
      const candidateWaiting = fixedResults[candidate].scenarioResults[scenarioIndex].totalWaiting;
      if (candidateWaiting < totalWaiting) {
        totalWaiting = candidateWaiting;
        minute = candidate;
      }
    }
    return { scenarioId: scenario.id, totalWaiting, minute };
  });
  return {
    worstWaiting: Math.max(...scenarioResults.map(({ totalWaiting }) => totalWaiting)),
    scenarioResults
  };
}

export function synthesizePolicy(caseData) {
  const validatedCase = validateCase(caseData);
  const root = buildTrie(validatedCase.scenarios);
  const memo = new Map();

  function solve(node, queueBefore, tokenAvailable) {
    const key = node.id + ':' + queueBefore + ':' + tokenAvailable;
    if (memo.has(key)) return memo.get(key);
    const queueAfterArrivals = queueBefore + node.prefix[node.minute];

    function actionCost(spend) {
      const queueAfter = Math.max(0, queueAfterArrivals - (spend ? 2 : 1));
      const continuation = node.minute === horizonMinutes - 1
        ? queueAfter * (queueAfter - 1) / 2
        : Math.max(...[...node.children.values()].map((child) =>
          solve(child, queueAfter, tokenAvailable && !spend).worstRemaining));
      return queueAfter + continuation;
    }

    const waitWorstRemaining = actionCost(false);
    const spendWorstRemaining = tokenAvailable ? actionCost(true) : null;
    const action = tokenAvailable && spendWorstRemaining < waitWorstRemaining ? 'spend' : 'wait';
    const result = {
      action,
      waitWorstRemaining,
      spendWorstRemaining,
      worstRemaining: action === 'spend' ? spendWorstRemaining : waitWorstRemaining
    };
    memo.set(key, result);
    return result;
  }

  const worstWaiting = Math.max(...[...root.children.values()].map((node) =>
    solve(node, 0, true).worstRemaining));
  const reachedDecisions = new Map();
  const scenarioResults = validatedCase.scenarios.map((scenario) => {
    let node = root;
    let queue = 0;
    let tokenAvailable = true;
    let minute = 0;
    let totalWaiting = 0;
    const trace = [];
    while (minute < horizonMinutes || queue > 0) {
      const arrivals = minute < horizonMinutes ? scenario.arrivals[minute] : 0;
      const queueBefore = queue;
      const queueAfterArrivals = queueBefore + arrivals;
      let usedExtra = false;
      if (minute < horizonMinutes) {
        node = node.children.get(arrivals);
        const choice = solve(node, queueBefore, tokenAvailable);
        if (!reachedDecisions.has(node.id)) {
          reachedDecisions.set(node.id, {
            id: node.id,
            minute,
            prefix: [...node.prefix],
            possibleScenarioIds: [...node.possibleScenarioIds],
            queueBefore,
            queueAfterArrivals,
            tokenAvailable,
            ...choice
          });
        }
        usedExtra = choice.action === 'spend';
      }
      const capacity = usedExtra ? 2 : 1;
      const served = Math.min(queueAfterArrivals, capacity);
      const queueAfter = queueAfterArrivals - served;
      const waitingCost = queueAfter;
      trace.push({ minute, arrivals, queueBefore, capacity, served, queueAfter, waitingCost, usedExtra });
      totalWaiting += waitingCost;
      queue = queueAfter;
      if (usedExtra) tokenAvailable = false;
      minute += 1;
    }
    return { scenarioId: scenario.id, totalWaiting, trace };
  });
  const decisions = [...reachedDecisions.values()].sort((first, second) =>
    first.minute - second.minute || first.id.localeCompare(second.id));
  const foresight = findForesight(validatedCase);
  return {
    worstWaiting,
    scenarioResults,
    worstScenarioIds: scenarioResults.filter(({ totalWaiting }) => totalWaiting === worstWaiting)
      .map(({ scenarioId }) => scenarioId),
    decisions,
    foresight,
    informationGap: worstWaiting - foresight.worstWaiting
  };
}
