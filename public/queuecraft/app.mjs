import { createExample, validateCase, evaluatePolicy } from './engine.mjs';
import { synthesizePolicy } from './causal.mjs';
import { createCausalReplay } from './causal-view.mjs';
import { createUncertaintyView } from './uncertainty-view.mjs';
import { validateUncertainty } from './uncertainty.mjs';

const element = (id) => document.getElementById(id);
const replay = createCausalReplay(document);
const uncertainty = createUncertaintyView(document, { onAddWitness: addUncertaintyWitness });
let current = createExample('information-fork');
let fixedMinute = 0;
let threshold = 2;
let selectedPolicyId = 'causal';
let selectedScenarioId = '';
let analysis = null;

function node(name, text, className) {
  const result = document.createElement(name);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function notify(text) { element('notice').textContent = text; }
function scenarioName(id) { return current.scenarios.find((scenario) => scenario.id === id).label; }

function compute(caseData = current, selectedThreshold = threshold) {
  const fixed = Array.from({ length: 8 }, (_unused, minute) => evaluatePolicy(caseData, { kind: 'fixed', minute }));
  const bestCost = Math.min(...fixed.map((result) => result.worstWaiting));
  return {
    fixed,
    scenarioBestWaiting: caseData.scenarios.map((scenario) => Math.min(...fixed.map((result) =>
      result.scenarioResults.find((entry) => entry.scenarioId === scenario.id).totalWaiting))),
    bestFixed: fixed.find((result) => result.worstWaiting === bestCost),
    bestFixedMinutes: fixed.filter((result) => result.worstWaiting === bestCost).map(({ policy }) => policy.minute),
    threshold: evaluatePolicy(caseData, { kind: 'threshold', threshold: selectedThreshold }),
    optimal: synthesizePolicy(caseData)
  };
}

function policyEntries() {
  const optimal = analysis.optimal;
  return [
    { id: 'chosen-fixed', label: '手选固定 · 第 ' + (fixedMinute + 1) + ' 分钟', result: analysis.fixed[fixedMinute], detail: '预先选定时刻，不能按队列改变。' },
    { id: 'best-fixed', label: '八个固定时刻中的最优', result: analysis.bestFixed, detail: '最优时刻：' + analysis.bestFixedMinutes.map((minute) => 'M' + (minute + 1)).join('、') + '；并列取最早见证。' },
    { id: 'threshold', label: '阈值 · 到达后队列 ≥ ' + threshold, result: analysis.threshold, detail: '首个达到门槛的分钟使用。' },
    { id: 'causal', label: '不偷看未来的因果最优', result: { ...optimal, bestWaiting: Math.min(...optimal.scenarioResults.map((result) => result.totalWaiting)) }, detail: '完整前缀树上反向求解；同一观测只作一个动作。' }
  ];
}

function renderScenarios() {
  element('case-title').textContent = current.title;
  element('scenario-list').replaceChildren(...current.scenarios.map((scenario) => {
    const card = node('article', undefined, 'scenario-card');
    const top = node('div', undefined, 'scenario-label');
    top.append(node('strong', scenario.label), node('span', scenario.id));
    const bars = node('div', undefined, 'arrival-bars');
    for (const [index, arrival] of scenario.arrivals.entries()) {
      const cell = node('label', undefined, 'arrival-cell');
      const input = node('input');
      input.type = 'number'; input.min = '0'; input.max = '2'; input.step = '1'; input.value = String(arrival);
      input.setAttribute('aria-label', scenario.label + ' · 第 ' + (index + 1) + ' 分钟到达');
      input.addEventListener('change', () => {
        const value = input.value === '' ? NaN : Number(input.value);
        if (!Number.isInteger(value) || value < 0 || value > 2) {
          input.value = String(current.scenarios.find((entry) => entry.id === scenario.id).arrivals[index]);
          notify('未应用：每分钟到达必须是 0、1 或 2 人。已恢复此格的生效数值，原结果保持。');
          return;
        }
        const candidate = validateCase({ ...current, scenarios: current.scenarios.map((entry) => ({
          ...entry,
          arrivals: entry.arrivals.map((previous, minute) => entry.id === scenario.id && minute === index ? value : previous)
        })) });
        const nextAnalysis = compute(candidate);
        current = candidate; analysis = nextAnalysis;
        element('example').value = 'custom'; selectedScenarioId = ''; renderResults();
        notify('已应用这一格并重算整棵情景树；编辑焦点保持在原输入。所有结论只对当前情景集合成立。');
      });
      cell.append(input, node('small', 'M' + (index + 1))); bars.append(cell);
    }
    card.append(top, bars); return card;
  }));
}

function renderTrace() {
  const selected = policyEntries().find((entry) => entry.id === selectedPolicyId);
  const result = selected.result;
  element('selected-policy-label').textContent = selected.label;
  element('worst-cost').textContent = String(result.worstWaiting);
  element('worst-scenarios').textContent = '最坏情景：' + result.worstScenarioIds.map(scenarioName).join('；')
    + '。默认展示一条最坏路径，也可检查其他已声明情景。';
  if (!current.scenarios.some((scenario) => scenario.id === selectedScenarioId)) selectedScenarioId = result.worstScenarioIds[0];
  const scenarioResult = result.scenarioResults.find((entry) => entry.scenarioId === selectedScenarioId);
  const selector = node('div', undefined, 'witness-selector');
  selector.setAttribute('role', 'group'); selector.setAttribute('aria-label', '选择完整路径情景');
  for (const scenario of current.scenarios) {
    const button = node('button', scenario.label + (result.worstScenarioIds.includes(scenario.id) ? ' · 最坏' : ''));
    button.type = 'button'; button.setAttribute('aria-pressed', String(scenario.id === selectedScenarioId));
    button.addEventListener('click', () => { selectedScenarioId = scenario.id; renderTrace(); }); selector.append(button);
  }
  const table = node('table');
  const caption = node('caption', scenarioName(selectedScenarioId) + ' · 本路径累计等待 ' + scenarioResult.totalWaiting + ' 人·分');
  const head = node('thead'); const heading = node('tr');
  for (const label of ['分钟', '到达前等候', '到达', '服务前合计', '能力', '服务', '服务后等候', '本分成本']) {
    const cell = node('th', label); cell.scope = 'col'; heading.append(cell);
  }
  head.append(heading); const body = node('tbody');
  for (const entry of scenarioResult.trace) {
    const values = [entry.minute < 8 ? entry.minute + 1 : (entry.minute + 1) + ' · 排空', entry.queueBefore,
      entry.arrivals, entry.queueBefore + entry.arrivals, entry.capacity + (entry.usedExtra ? ' · 额外' : ''), entry.served, entry.queueAfter, entry.waitingCost];
    const row = node('tr');
    for (const [index, value] of values.entries()) row.append(node('td', String(value), index === 6 ? 'queue' : ''));
    body.append(row);
  }
  table.append(caption, head, body); element('trace').replaceChildren(selector, table);
}

function renderResults() {
  element('fixed-minute-label').textContent = '第 ' + (fixedMinute + 1) + ' 分钟';
  element('fixed-minute').value = String(fixedMinute); element('threshold').value = String(threshold);
  element('fixed-frontier').replaceChildren(...analysis.fixed.map((result) => {
    const minute = result.policy.minute;
    const button = node('button', 'M' + (minute + 1), analysis.bestFixedMinutes.includes(minute) ? 'best' : '');
    button.type = 'button'; button.setAttribute('aria-pressed', String(minute === fixedMinute));
    button.setAttribute('aria-label', '固定第 ' + (minute + 1) + ' 分钟，最坏 ' + result.worstWaiting + ' 人·分');
    button.append(node('strong', String(result.worstWaiting)));
    button.addEventListener('click', () => { fixedMinute = minute; selectedPolicyId = 'chosen-fixed'; selectedScenarioId = ''; renderResults(); });
    return button;
  }));
  element('policy-cards').replaceChildren(...policyEntries().map((entry) => {
    const card = node('article', undefined, 'policy-card' + (selectedPolicyId === entry.id ? ' selected' : ''));
    card.append(node('h4', entry.label), node('p', entry.detail), node('strong', entry.result.worstWaiting + ' 人·分'),
      node('small', '情景间范围：' + entry.result.bestWaiting + '—' + entry.result.worstWaiting));
    const regret = entry.result.scenarioResults.map((scenarioResult, scenarioIndex) =>
      scenarioName(scenarioResult.scenarioId) + ' +' + (scenarioResult.totalWaiting - analysis.scenarioBestWaiting[scenarioIndex])).join('；');
    card.append(node('p', '情景后悔值 · 各情景内最优固定时刻作参照：' + regret));
    const button = node('button', '查看完整路径'); button.type = 'button'; button.setAttribute('aria-pressed', String(selectedPolicyId === entry.id));
    button.addEventListener('click', () => { selectedPolicyId = entry.id; selectedScenarioId = ''; renderResults(); });
    card.append(button); return card;
  }));
  const thresholdCost = analysis.threshold.worstWaiting;
  const fixedCost = analysis.bestFixed.worstWaiting;
  element('comparison-insight').textContent = '所选阈值的最坏等待 ' + thresholdCost + '，八个固定时刻中的最优为 ' + fixedCost
    + ' 人·分。' + (thresholdCost > fixedCost ? '此情景族确实反驳了“等到有队列就更好”：阈值输给了一个预定时刻。'
      : thresholdCost < fixedCost ? '此情景族中，观测队列的阈值比任何单一固定时刻都好。' : '二者在当前最坏目标上持平，不代表逐情景相同。')
    + ' 不偷看未来的完整因果策略可达 ' + analysis.optimal.worstWaiting + ' 人·分。';
  element('foresight-cost').textContent = analysis.optimal.foresight.worstWaiting + ' 人·分';
  element('information-gap').textContent = '若每条未来各自预先选最好时刻，再取最坏，得到这个不可执行下界。因果最优 '
    + analysis.optimal.worstWaiting + ' − 完美未来下界 ' + analysis.optimal.foresight.worstWaiting
    + ' = ' + analysis.optimal.informationGap + ' 人·分；差距仅在此声明模型与情景族下成立。';
  renderTrace(); replay.render(current, analysis.optimal); uncertainty.update(current, threshold);
}

function addUncertaintyWitness(arrivals) {
  if (current.scenarios.length >= 8 || current.scenarios.some((scenario) =>
    scenario.arrivals.every((arrival, index) => arrival === arrivals[index]))) return;
  let suffix = 1;
  while (current.scenarios.some(({ id }) => id === 'counterexample-' + suffix)) suffix += 1;
  const candidate = validateCase({ ...current, scenarios: [...current.scenarios, {
    id: 'counterexample-' + suffix, label: '约束反例 ' + suffix, arrivals
  }] });
  const nextAnalysis = compute(candidate);
  current = candidate; analysis = nextAnalysis;
  element('example').value = 'custom'; selectedScenarioId = ''; renderScenarios(); renderResults();
  notify('已将真实计算出的反例加入情景族并重算策略；总人数约束保持。新策略仍只保证当前集合，不把加入一条当成覆盖全部未来。');
}

function loadCase(source, example = 'custom', settings = null) {
  const candidate = validateCase(source);
  const constraints = settings === null ? undefined : validateUncertainty(settings.constraints);
  const nextThreshold = settings === null ? 2 : settings.threshold;
  if (nextThreshold !== 1 && nextThreshold !== 2) throw new RangeError('阈值必须是 1 或 2。');
  const nextAnalysis = compute(candidate, nextThreshold);
  current = candidate; analysis = nextAnalysis;
  fixedMinute = 0; threshold = nextThreshold; selectedPolicyId = 'causal'; selectedScenarioId = '';
  uncertainty.reset(candidate, constraints);
  element('example').value = example; replay.reset(); renderScenarios(); renderResults();
  notify('已重算 ' + current.scenarios.length + ' 个情景的前缀树；因果最坏 ' + analysis.optimal.worstWaiting + ' 人·分。不为未声明的未来背书。');
}

element('example').addEventListener('change', (event) => loadCase(createExample(event.target.value), event.target.value));
element('fixed-minute').addEventListener('input', (event) => {
  fixedMinute = Number(event.target.value); selectedPolicyId = 'chosen-fixed'; selectedScenarioId = ''; renderResults();
});
element('threshold').addEventListener('change', (event) => {
  threshold = Number(event.target.value); selectedPolicyId = 'threshold'; selectedScenarioId = ''; analysis = compute(); renderResults();
});
element('export').addEventListener('click', () => {
  const output = { format: 'everone-queuecraft', version: 1, case: validateCase(current), analysis: {
    scope: '有限已声明情景族；同一到达前缀使用同一动作；确定性 minimax；不赋概率、不外推现实。',
    fixed: analysis.fixed, selectedThreshold: analysis.threshold, causal: analysis.optimal
  }, uncertainty: uncertainty.snapshot() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
  const link = node('a'); link.href = url; link.download = 'queuecraft-policy-witness.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('已导出情景与策略见证；已求解的约束随独立分析快照附带。重新导入时只接受输入并从头重算；未求解的约束草稿不导出。');
});
element('import').addEventListener('change', async (event) => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > 256000) throw new Error('文件大于 256 KB。');
    const input = JSON.parse(await file.text());
    if (input?.format !== 'everone-queuecraft' || input.version !== 1) throw new Error('不是版本 1 的候场情景文件。');
    loadCase(input.case, 'custom', input.uncertainty ?? null);
  } catch (error) { notify('导入失败，当前生效情景不变：' + error.message); }
  event.target.value = '';
});

loadCase(current, 'information-fork');
