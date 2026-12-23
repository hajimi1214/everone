import { analyzeUncertainty, validateUncertainty } from './uncertainty.mjs';

const policyLabels = {
  robust: '约束集合上的因果最优',
  'best-fixed': '约束集合上的最优固定时刻',
  threshold: '所选队列阈值',
  'completed-causal': '原前缀策略 + 明确回退'
};

export function createUncertaintyView(document, { onAddWitness }) {
  const element = (id) => document.getElementById(id);
  let currentCase = null;
  let currentThreshold = 2;
  let signature = '';
  let result = null;
  let selectedId = 'robust';
  let minute = 0;

  function node(name, text, className) {
    const output = document.createElement(name);
    if (text !== undefined) output.textContent = text;
    if (className) output.className = className;
    return output;
  }

  function readConstraints() {
    const value = (id) => element(id).value === '' ? NaN : Number(element(id).value);
    const constraints = { minimumTotal: value('minimum-total'), maximumTotal: value('maximum-total') };
    if (element('segment-constraints').checked) {
      const splitMinute = value('split-minute');
      constraints.segments = [
        { startMinute: 0, endMinute: splitMinute, minimum: value('early-minimum'), maximum: value('early-maximum') },
        { startMinute: splitMinute, endMinute: 8, minimum: value('late-minimum'), maximum: value('late-maximum') }
      ];
    }
    return validateUncertainty(constraints);
  }

  function markPending(message) {
    result = null;
    element('uncertainty-status').textContent = message;
    element('uncertainty-cards').replaceChildren();
    element('uncertainty-witness').hidden = true;
    element('uncertainty-coverage').textContent = '';
  }

  function drawDecision() {
    const selected = result?.results.find((entry) => entry.id === selectedId);
    if (!selected) return;
    const entry = selected.witness.trace[minute];
    element('uncertainty-minute-label').textContent = 'M' + (minute + 1);
    for (const [index, row] of [...element('uncertainty-trace').querySelectorAll('tbody tr')].entries()) {
      row.classList.toggle('selected-minute', index === minute);
    }
    const summary = element('uncertainty-decision');
    const observed = selected.witness.arrivals.slice(0, minute + 1);
    const prefix = '只观察到 [' + observed.join(', ') + ']；';
    if (selectedId === 'robust') {
      const action = !entry.tokenAvailable ? '额外机会已用完' : entry.usedExtra ? '现在使用额外服务' : '现在等待';
      summary.textContent = prefix + action + '。从当前分钟起，不用额外服务的最坏剩余成本为 '
        + entry.waitWorstRemaining + ' 人·分；现在使用为 '
        + (entry.spendWorstRemaining === null ? '不可用' : entry.spendWorstRemaining + ' 人·分')
        + '。后续仍可按新观测决策；只考虑能完成总人数'
        + (result.constraints.segments ? '及时段总量' : '') + '约束的顺序。';
    } else {
      summary.textContent = prefix + (entry.usedExtra ? '本分钟使用额外服务。' : '本分钟基础服务。')
        + (selectedId === 'completed-causal' ? '一旦前缀不在原情景树中，永久转为队列 ≥ 2 时使用；不把新未来身份交给策略。'
          : '这条完整事后路径使本规则达到所示最坏值，不是把未来提前提供给规则。');
    }
  }

  function drawWitness() {
    const selected = result.results.find((entry) => entry.id === selectedId);
    const witness = selected.witness;
    element('uncertainty-witness').hidden = false;
    element('uncertainty-witness-title').textContent = policyLabels[selectedId] + ' · 一条最坏完整路径';
    element('uncertainty-path').textContent = '[' + witness.arrivals.join(', ') + '] · 累计 ' + witness.totalWaiting + ' 人·分';
    const firstUnseen = witness.firstUnseenMinute;
    const handpicked = currentCase.scenarios.some((scenario) => scenario.arrivals.every((arrival, index) => arrival === witness.arrivals[index]));
    element('uncertainty-path-note').textContent = (handpicked ? '这条顺序已在上方手选情景中。'
      : '这条到达顺序不在上方手选情景中，但满足当前总量'
        + (result.constraints.segments ? '及时段' : '') + '约束。')
      + (selectedId === 'completed-causal' ? firstUnseen === null ? '本路径没有触发回退。' : 'M' + (firstUnseen + 1) + ' 首次出现未列前缀，开始使用明确回退规则。' : '');
    const table = node('table');
    table.append(node('caption', '先到达、再决策、后服务；M8 后基础排空，尾部成本同样计入。'));
    const head = node('thead'); const heading = node('tr');
    const labels = ['分钟', '已到达总数'];
    if (result.constraints.segments) labels.push('当前时段累计到达');
    labels.push('本分到达', '到达前等候', '服务能力', '已服务', '服务后等候', '本分成本');
    for (const label of labels) {
      const cell = node('th', label); cell.scope = 'col'; heading.append(cell);
    }
    head.append(heading); const body = node('tbody'); let observedTotal = 0;
    for (const entry of witness.trace) {
      observedTotal += entry.arrivals;
      const row = node('tr', undefined, entry.minute === firstUnseen && selectedId === 'completed-causal' ? 'first-unseen' : undefined);
      const values = [entry.minute < 8 ? 'M' + (entry.minute + 1) : 'M' + (entry.minute + 1) + ' 排空', observedTotal];
      if (result.constraints.segments) values.push(entry.segmentTotal ?? '—');
      values.push(entry.arrivals, entry.queueBefore, entry.capacity + (entry.usedExtra ? ' · 额外' : ''),
        entry.served, entry.queueAfter, entry.waitingCost);
      for (const value of values) row.append(node('td', String(value)));
      body.append(row);
    }
    table.append(head, body); element('uncertainty-trace').replaceChildren(table);
    element('add-uncertainty-witness').disabled = handpicked || currentCase.scenarios.length >= 8;
    element('add-uncertainty-witness').textContent = handpicked ? '这条路径已在上方情景中'
      : currentCase.scenarios.length >= 8 ? '上方已达八条情景上限' : '把这条反例加入上方情景族 ↑';
    drawDecision();
  }

  function selectPolicy(id) {
    selectedId = id;
    for (const card of [...element('uncertainty-cards').children]) {
      const selected = card.dataset.policy === selectedId;
      card.classList.toggle('selected', selected);
      card.querySelector('button').setAttribute('aria-pressed', String(selected));
    }
    drawWitness();
  }

  function calculate() {
    try {
      const constraints = readConstraints();
      const next = analyzeUncertainty(currentCase, constraints, { threshold: currentThreshold });
      result = next;
      element('uncertainty-status').textContent = '已精确覆盖 ' + next.scenarioCount.toLocaleString('zh-CN')
        + ' 种完整到达顺序；因果求解缓存了 ' + next.stateCount + ' 个压缩状态。这里每个策略都在同一约束集合上比较。';
      element('uncertainty-coverage').textContent = '总到达 ' + constraints.minimumTotal + '—' + constraints.maximumTotal
        + ' 人，每分钟 0—2 人。原手选情景 ' + next.includedScenarioIds.length + ' 条仍在集合中，'
        + next.excludedScenarioIds.length + ' 条被此约束排除。'
        + (next.excludedScenarioIds.length ? '这不是原情景族的超集，不能称为原保证的扩展。' : '只要不排除原情景，新增未来只能保持或提高因果最优的最坏成本。')
        + '上方面板与这里的数字针对不同集合，不能直接当作策略进步或退步。';
      if (constraints.segments) {
        const first = constraints.segments[0]; const second = constraints.segments[1];
        element('uncertainty-coverage').textContent += ' 前 ' + first.endMinute + ' 分钟合计 '
          + first.minimum + '—' + first.maximum + ' 人；后 ' + (8 - first.endMinute) + ' 分钟合计 '
          + second.minimum + '—' + second.maximum + ' 人。时段边界是附加假设，不是由总量推出或来自实时观测。';
      }
      element('uncertainty-cards').replaceChildren(...next.results.map((entry) => {
        const card = node('article', undefined, 'policy-card'); card.dataset.policy = entry.id;
        card.append(node('h4', policyLabels[entry.id]), node('strong', entry.worstWaiting + ' 人·分'));
        const detail = entry.id === 'robust' ? '当分钟到达可见；余下顺序受总量和已启用的时段约束。'
          : entry.id === 'best-fixed' ? '最优固定分钟：' + next.bestFixedMinutes.map((value) => 'M' + (value + 1)).join('、')
            : entry.id === 'threshold' ? '到达后队列 ≥ ' + currentThreshold + ' 时使用。'
              : '保留原树动作；新前缀后明确回退到队列 ≥ 2。这是补全策略，不是原策略天然覆盖新未来。';
        card.append(node('p', detail));
        const button = node('button', '查看这条规则的反例'); button.type = 'button';
        button.addEventListener('click', () => selectPolicy(entry.id)); card.append(button);
        return card;
      }));
      if (!next.results.some((entry) => entry.id === selectedId)) selectedId = 'robust';
      selectPolicy(selectedId);
    } catch (error) {
      markPending('未求解：' + error.message + ' 上方生效情景不变。');
    }
  }

  for (const id of ['minimum-total', 'maximum-total', 'split-minute', 'early-minimum', 'early-maximum', 'late-minimum', 'late-maximum']) {
    element(id).addEventListener('input', () => markPending('约束草稿已变化；请重新求解。不沿用旧数值。上方情景保持不变。'));
  }
  element('segment-constraints').addEventListener('change', () =>
    markPending('时段约束开关已变化；请重新求解。不沿用旧结果。'));
  element('solve-uncertainty').addEventListener('click', calculate);
  element('uncertainty-minute').addEventListener('input', (event) => { minute = Number(event.target.value); drawDecision(); });
  element('add-uncertainty-witness').addEventListener('click', () => {
    if (!result) return;
    const selected = result.results.find((entry) => entry.id === selectedId);
    onAddWitness([...selected.witness.arrivals]);
  });

  return {
    reset(caseData, constraints) {
      const totals = caseData.scenarios.map(({ arrivals }) => arrivals.reduce((sum, arrival) => sum + arrival, 0));
      const settings = constraints ?? { minimumTotal: Math.min(...totals), maximumTotal: Math.max(...totals) };
      const splitMinute = constraints?.segments?.[0].endMinute ?? 4;
      const sumsFor = (startMinute, endMinute) => caseData.scenarios.map(({ arrivals }) =>
        arrivals.slice(startMinute, endMinute).reduce((sum, arrival) => sum + arrival, 0));
      const earlyTotals = sumsFor(0, splitMinute); const lateTotals = sumsFor(splitMinute, 8);
      const ranges = constraints?.segments ?? [
        { startMinute: 0, endMinute: splitMinute, minimum: Math.min(...earlyTotals), maximum: Math.max(...earlyTotals) },
        { startMinute: splitMinute, endMinute: 8, minimum: Math.min(...lateTotals), maximum: Math.max(...lateTotals) }
      ];
      element('minimum-total').value = String(settings.minimumTotal);
      element('maximum-total').value = String(settings.maximumTotal);
      element('segment-constraints').checked = constraints === undefined || constraints.segments !== undefined;
      element('split-minute').value = String(splitMinute);
      element('early-minimum').value = String(ranges[0].minimum);
      element('early-maximum').value = String(ranges[0].maximum);
      element('late-minimum').value = String(ranges[1].minimum);
      element('late-maximum').value = String(ranges[1].maximum);
      selectedId = 'robust'; minute = 0; element('uncertainty-minute').value = '0'; signature = '';
    },
    update(caseData, threshold) {
      const nextSignature = JSON.stringify({ caseData, threshold });
      if (signature === nextSignature) return;
      signature = nextSignature; currentCase = caseData; currentThreshold = threshold; calculate();
    },
    snapshot() {
      return result ? { constraints: { ...result.constraints }, threshold: currentThreshold, analysis: structuredClone(result) } : null;
    }
  };
}
