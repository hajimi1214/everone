export function createCausalReplay(document) {
  const element = (id) => document.getElementById(id);
  let current = null;
  let solution = null;
  let minute = 0;
  let scenarioId = '';
  let signature = '';

  function node(name, text, className) {
    const result = document.createElement(name);
    if (text !== undefined) result.textContent = text;
    if (className) result.className = className;
    return result;
  }

  function draw() {
    if (!current || !solution) return;
    const selected = current.scenarios.find((scenario) => scenario.id === scenarioId);
    const prefix = selected.arrivals.slice(0, minute + 1);
    const compatible = current.scenarios.filter((scenario) => prefix.every((arrival, index) => scenario.arrivals[index] === arrival));
    const decision = solution.decisions.find((entry) => entry.prefix.length === prefix.length
      && prefix.every((arrival, index) => entry.prefix[index] === arrival));
    const folded = element('hide-future').checked;
    element('replay-minute-label').textContent = '第 ' + (minute + 1) + ' 分钟';
    const worlds = current.scenarios.map((scenario) => {
      const active = compatible.some((entry) => entry.id === scenario.id);
      const row = node('div', undefined, 'prefix-world' + (active ? '' : ' excluded') + (scenario.id === scenarioId ? ' chosen' : ''));
      row.append(node('span', scenario.label + (scenario.id === scenarioId ? ' · 回放' : ''), 'scenario-name'));
      for (const [index, arrival] of scenario.arrivals.entries()) {
        const hidden = folded && index > minute;
        const cell = node('span', hidden ? '?' : String(arrival), 'arrival' + (hidden ? ' hidden-future' : '') + (index === minute ? ' current' : ''));
        cell.append(node('small', 'M' + (index + 1) + (hidden ? ' 未观测' : '')));
        row.append(cell);
      }
      return row;
    });
    element('prefix-worlds').replaceChildren(...worlds);
    element('prefix-status').textContent = '现在仅观测到 [' + prefix.join(', ') + ']；'
      + compatible.length + ' 个已声明情景仍无法被这个前缀排除：'
      + compatible.map((scenario) => scenario.label).join('；') + '。'
      + (compatible.length > 1 ? '切换这些情景的回放身份，当前动作不得改变。' : '只剩一个已声明情景，不表示现实未来已经确定。');
    const summary = element('decision-summary');
    const alternatives = element('decision-alternatives');
    summary.replaceChildren(); alternatives.replaceChildren();
    if (!decision) {
      summary.append(node('p', '该观测没有可用决策见证；不显示替代动作。'));
      return;
    }
    const action = !decision.tokenAvailable ? '额外机会已用完，继续基础服务' : decision.action === 'spend' ? '现在使用额外服务' : '继续等待，保留额外机会';
    summary.append(node('strong', action),
      node('p', '到达前等候 ' + decision.queueBefore + ' 人，本分钟到达后共 ' + decision.queueAfterArrivals + ' 人。'),
      node('p', '因果最优策略从现在起的最坏剩余代价：' + decision.worstRemaining + ' 人·分。'));
    for (const option of [
      { action: 'wait', label: decision.tokenAvailable ? '现在不使用' : '保持基础服务', value: decision.waitWorstRemaining },
      { action: 'spend', label: '现在使用额外服务', value: decision.spendWorstRemaining }
    ]) {
      const card = node('article', undefined, 'decision-option' + (decision.action === option.action ? ' recommended' : ''));
      card.append(node('span', option.label), node('strong', option.value === null ? '不可用' : option.value + ' 人·分'),
        node('p', option.value === null ? '没有剩余额外机会。' : '当前动作之后，各观测分支可继续按各自最优决策执行。'));
      alternatives.append(card);
    }
  }

  element('replay-scenario').addEventListener('change', (event) => { scenarioId = event.target.value; draw(); });
  element('replay-minute').addEventListener('input', (event) => { minute = Number(event.target.value); draw(); });
  element('hide-future').addEventListener('change', draw);
  return {
    render(caseData, causalSolution) {
      current = caseData; solution = causalSolution;
      const nextSignature = JSON.stringify(current.scenarios.map(({ id, label }) => ({ id, label })));
      if (nextSignature !== signature) {
        signature = nextSignature;
        if (!current.scenarios.some((scenario) => scenario.id === scenarioId)) scenarioId = current.scenarios[0].id;
        element('replay-scenario').replaceChildren(...current.scenarios.map((scenario) => {
          const option = node('option', scenario.label); option.value = scenario.id; return option;
        }));
        element('replay-scenario').value = scenarioId;
      }
      draw();
    },
    reset() { minute = 0; scenarioId = ''; signature = ''; element('replay-minute').value = '0'; }
  };
}
