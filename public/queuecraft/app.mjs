import { createExample, validateCase, comparePolicies, evaluatePolicy } from './engine.mjs';

const element = (id) => document.getElementById(id);
let current = createExample('two-bursts');
let fixedMinute = 0;
let threshold = 2;
let selectedPolicy = { kind: 'threshold', threshold: 2 };

function node(name, text, className) { const result = document.createElement(name); if (text !== undefined) result.textContent = text; if (className) result.className = className; return result; }
function policyList() { return [{ kind: 'fixed', minute: fixedMinute }, { kind: 'threshold', threshold: 1 }, { kind: 'threshold', threshold: 2 }]; }
function label(policy) { return policy.kind === 'fixed' ? '固定 · 第 ' + (policy.minute + 1) + ' 分钟' : '阈值 · 队列 ≥ ' + policy.threshold; }
function format(value) { return Number(value.toFixed(3)).toString(); }
function notify(text) { element('notice').textContent = text; }

function renderScenarios() {
  element('scenario-list').replaceChildren(...current.scenarios.map((scenario) => {
    const card = node('article', undefined, 'scenario-card');
    const top = node('div', undefined, 'scenario-label'); top.append(node('strong', scenario.label), node('span', scenario.id)); card.append(top);
    const bars = node('div', undefined, 'arrival-bars');
    scenario.arrivals.forEach((arrival, index) => {
      const cell = node('label', undefined, 'arrival-cell'); const input = node('input'); input.type = 'number'; input.min = '0'; input.max = '2'; input.step = '1'; input.value = String(arrival); input.setAttribute('aria-label', scenario.label + ' · 第 ' + (index + 1) + ' 分钟到达');
      input.addEventListener('change', () => { input.value = String(Math.max(0, Math.min(2, Math.trunc(Number(input.value) || 0)))); scenario.arrivals[index] = Number(input.value); renderAll(); });
      cell.append(input, node('small', 'M' + (index + 1))); bars.append(cell);
    }); card.append(bars); return card;
  }));
}

function renderPolicies(comparison) {
  element('policy-cards').replaceChildren(...comparison.results.map((result) => {
    const card = node('article', undefined, 'policy-card' + (JSON.stringify(result.policy) === JSON.stringify(selectedPolicy) ? ' selected' : ''));
    card.append(node('h4', label(result.policy)), node('small', '最坏情景：' + result.worstScenarioIds.join('、')), node('strong', format(result.worstWaiting) + ' 人·分'), node('p', '全部情景范围：' + format(result.bestWaiting) + '—' + format(result.worstWaiting)));
    const select = node('button', '查看这条路径'); select.type = 'button'; select.addEventListener('click', () => { selectedPolicy = { ...result.policy }; renderAll(); }); card.append(select); return card;
  }));
}

function renderTrace(result) {
  element('selected-policy-label').textContent = label(result.policy);
  element('worst-cost').textContent = format(result.worstWaiting);
  element('worst-scenarios').textContent = '最坏情景：' + result.worstScenarioIds.join('、') + '。这不是平均值；它是当前情景族中最差的一条完整见证。';
  const scenarioId = result.worstScenarioIds[0]; const scenario = current.scenarios.find((candidate) => candidate.id === scenarioId); const trace = result.scenarioResults.find((candidate) => candidate.scenarioId === scenarioId)?.trace || [];
  const table = node('table'); const head = node('thead'); const row = node('tr');
  for (const heading of ['分钟', '到达', '服务前队列', '本分钟能力', '服务', '服务后队列', '等待成本']) { const cell = node('th', heading); cell.scope = 'col'; row.append(cell); } head.append(row);
  const body = node('tbody'); for (const entry of trace) { const cells = [entry.minute + 1, entry.arrivals, entry.queueBefore, entry.capacity + (entry.usedExtra ? ' · 额外' : ''), entry.served, entry.queueAfter, entry.waitingCost]; const line = node('tr'); cells.forEach((value, index) => { const cell = node('td', String(value)); if (index === 5) cell.className = 'queue'; line.append(cell); }); body.append(line); }
  table.append(head, body); element('trace').replaceChildren(node('p', '情景：' + scenario.label, 'small-note'), table);
}

function renderAll() {
  current = validateCase(current); renderScenarios();
  element('fixed-minute-label').textContent = '第 ' + (fixedMinute + 1) + ' 分钟'; element('fixed-minute').value = String(fixedMinute); element('threshold').value = String(threshold);
  const comparison = comparePolicies(current, policyList()); renderPolicies(comparison);
  const selected = evaluatePolicy(current, selectedPolicy); renderTrace(selected);
  notify('在 ' + current.scenarios.length + ' 个虚构到达情景中比较 ' + comparison.results.length + ' 条声明的规则；没有概率假设。');
}

element('example').addEventListener('change', (event) => { current = createExample(event.target.value); fixedMinute = 0; threshold = 2; selectedPolicy = { kind: 'threshold', threshold: 2 }; renderAll(); });
element('fixed-minute').addEventListener('input', (event) => { fixedMinute = Number(event.target.value); selectedPolicy = { kind: 'fixed', minute: fixedMinute }; renderAll(); });
element('threshold').addEventListener('change', (event) => { threshold = Number(event.target.value); selectedPolicy = { kind: 'threshold', threshold }; renderAll(); });
element('export').addEventListener('click', () => { const url = URL.createObjectURL(new Blob([JSON.stringify({ format: 'everone-queuecraft', version: 1, case: validateCase(current) }, null, 2)], { type: 'application/json' })); const link = node('a'); link.href = url; link.download = 'queuecraft-case.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); notify('已导出独立到达情景 JSON；不包含真实队列记录。'); });
element('import').addEventListener('change', async (event) => { const file = event.target.files[0]; if (!file) return; try { if (file.size > 64000) throw new Error('文件大于 64 KB。'); const input = JSON.parse(await file.text()); if (input?.format !== 'everone-queuecraft' || input.version !== 1) throw new Error('不是版本 1 的候场情景文件。'); current = validateCase(input.case); renderAll(); } catch (error) { notify('导入失败，当前情景不变：' + error.message); } event.target.value = ''; });
renderAll();
