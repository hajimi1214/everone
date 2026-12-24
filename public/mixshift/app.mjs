import { validateMix } from './engine.mjs';
import { parseDelimited, stringifyDelimited } from '../seamjoin/csv.mjs';

const element = id => document.getElementById(id);
const initialModel = {
  total: 100,
  strata: [
    { id: 'center', label: '高条件率层', a: { success: 9, total: 10 }, b: { success: 8, total: 10 }, current: 65, min: 0, max: 100 },
    { id: 'edge', label: '低条件率层', a: { success: 4, total: 10 }, b: { success: 5, total: 10 }, current: 25, min: 0, max: 100 },
    { id: 'neutral', label: '相同条件率层', a: { success: 6, total: 10 }, b: { success: 6, total: 10 }, current: 10, min: 0, max: 30 }
  ]
};
let rows = structuredClone(initialModel.strata);
let result = null;
let dirty = true;
let revision = 0;
let worker = null;
let pendingRead = false;

function node(tag, value, className) {
  const created = document.createElement(tag);
  if (value !== undefined) created.textContent = value;
  if (className) created.className = className;
  return created;
}

function status(message) { element('status').textContent = message; }
function percent(value) { return (100 * value).toFixed(2) + '%'; }
function points(value) { return (value > 0 ? '+' : '') + (100 * value).toFixed(2) + ' 个百分点'; }
function direction(value) { return value === 'equal' ? '当前无方向：两边精确相等' : value === 'a' ? '当前 A 的标准化率更高' : '当前 B 的标准化率更高'; }

function updateActions() {
  const enabled = result !== null && !dirty && !worker && !pendingRead;
  for (const id of ['export-model', 'export-evidence', 'export-csv']) element(id).disabled = !enabled;
  document.querySelectorAll('[data-replay]').forEach(button => { button.disabled = !enabled; });
  element('analyze').disabled = worker !== null || pendingRead;
  element('add-stratum').disabled = rows.length >= 6;
  element('model-state').textContent = worker ? '正在枚举' : dirty ? '输入未应用 · 旧结果保留' : '当前输入已应用';
  element('result-content').dataset.stale = String(dirty);
}

function stopWorker() {
  if (worker) worker.terminate();
  worker = null;
}

function markDraft() {
  revision += 1;
  pendingRead = false;
  stopWorker();
  dirty = true;
  status('输入已改变。上次有效结果保留，但回放与导出关闭，直到重新精确枚举。');
  updateActions();
}

function inputField(index, key, label, value, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  const wrapper = node('label');
  wrapper.append(node('span', label, 'field-caption'));
  const input = node('input');
  input.type = key === 'label' ? 'text' : 'number';
  input.value = String(value);
  input.id = 'stratum-' + index + '-' + key;
  input.dataset.row = String(index);
  input.dataset.key = key;
  input.setAttribute('aria-label', '第 ' + (index + 1) + ' 层 ' + label);
  if (key === 'label') input.maxLength = 80;
  else { input.min = String(minimum); input.max = String(maximum); input.step = '1'; }
  input.addEventListener('input', markDraft);
  wrapper.append(input);
  return wrapper;
}

function valueAt(index, key) { return document.querySelector('[data-row="' + index + '"][data-key="' + key + '"]').value; }

function readModel() {
  return {
    total: element('total').value === '' ? NaN : Number(element('total').value),
    strata: rows.map((row, index) => {
      const readNumber = key => valueAt(index, key) === '' ? NaN : Number(valueAt(index, key));
      return {
        id: row.id, label: valueAt(index, 'label'),
        a: { success: readNumber('a-success'), total: readNumber('a-total') },
        b: { success: readNumber('b-success'), total: readNumber('b-total') },
        current: readNumber('current'), min: readNumber('min'), max: readNumber('max')
      };
    })
  };
}

function redistribute(index, requested, slider) {
  let model;
  try { model = validateMix(readModel()); }
  catch (error) { slider.value = valueAt(index, 'current'); status('请先修正数值再使用守恒滑块：' + error.message); return; }
  const target = model.strata[index];
  requested = Math.max(target.min, Math.min(target.max, requested));
  const increase = requested - target.current;
  let remaining = Math.abs(increase);
  const next = model.strata.map(row => row.current);
  const others = Array.from({ length: next.length - 1 }, (_, offset) => (index + 1 + offset) % next.length);
  for (const other of others) {
    const row = model.strata[other];
    const available = increase > 0 ? next[other] - row.min : row.max - next[other];
    const amount = Math.min(remaining, available);
    next[other] += increase > 0 ? -amount : amount;
    remaining -= amount;
  }
  next[index] += (increase > 0 ? 1 : -1) * (Math.abs(increase) - remaining);
  next.forEach((value, rowIndex) => {
    document.querySelector('[data-row="' + rowIndex + '"][data-key="current"]').value = String(value);
    document.querySelector('[data-slider="' + rowIndex + '"]').value = String(value);
  });
  markDraft();
  status('已守住整数总量；补重顺序从下一层循环。此处是草稿，点击重新枚举后才更新结果。');
}

function renderRows() {
  const host = element('strata');
  host.replaceChildren();
  rows.forEach((row, index) => {
    const card = node('article', undefined, 'stratum');
    const title = node('div', undefined, 'stratum-title');
    title.append(inputField(index, 'label', '层 ' + (index + 1), row.label));
    const remove = node('button', '移除此层');
    remove.type = 'button';
    remove.disabled = rows.length <= 2;
    remove.addEventListener('click', () => {
      rows = readModel().strata.filter((entry, rowIndex) => rowIndex !== index);
      renderRows(); markDraft();
      status('已移除一层；请自行使当前权重重新合计为总量。不自动改写其他层。');
    });
    title.append(remove);
    const first = node('div', undefined, 'ratio-fields');
    first.append(inputField(index, 'a-success', 'A 成功数', row.a.success), inputField(index, 'a-total', 'A 总数', row.a.total, 1));
    const second = node('div', undefined, 'ratio-fields');
    second.append(inputField(index, 'b-success', 'B 成功数', row.b.success), inputField(index, 'b-total', 'B 总数', row.b.total, 1));
    const weight = node('div', undefined, 'weight-current');
    const slider = node('input', undefined, 'weight-slider');
    slider.type = 'range'; slider.min = String(row.min); slider.max = String(row.max); slider.step = '1'; slider.value = String(row.current);
    slider.id = 'stratum-' + index + '-slider';
    slider.dataset.slider = String(index);
    slider.setAttribute('aria-label', row.label + ' 当前共同权重，自动守恒');
    slider.addEventListener('input', () => redistribute(index, Number(slider.value), slider));
    weight.append(inputField(index, 'current', '当前整数权重', row.current, 0, 200), slider);
    const bounds = node('div', undefined, 'bound-fields');
    bounds.append(inputField(index, 'min', '允许最小', row.min, 0, 200), inputField(index, 'max', '允许最大', row.max, 0, 200));
    card.append(title, first, second, weight, bounds); host.append(card);
  });
  updateActions();
}

function applyModel(model, message) {
  rows = structuredClone(model.strata);
  element('total').value = String(model.total);
  markDraft(); renderRows();
  status(message);
}

function run() {
  let model;
  try { model = validateMix(readModel()); }
  catch (error) { dirty = true; updateActions(); status('未应用：' + error.message + ' 上次结果没有被覆盖。'); return; }
  revision += 1;
  const token = revision;
  stopWorker();
  worker = new Worker('./worker.mjs', { type: 'module' });
  updateActions();
  status('正在穷举全部允许整数配重，并精确比较有理数方向…');
  worker.onmessage = ({ data }) => {
    if (token !== revision) return;
    stopWorker();
    if (data.error) { dirty = true; updateActions(); status('未应用：' + data.error); return; }
    result = data.result;
    rows = structuredClone(result.model.strata);
    dirty = false;
    renderRows(); renderResult(); updateActions();
    status('完成：检查了 ' + result.feasibleCount.toLocaleString('zh-CN') + ' 个允许配重；所有结论只对当前有限模型成立。');
  };
  worker.onerror = event => {
    if (token !== revision) return;
    event.preventDefault(); stopWorker(); dirty = true; updateActions();
    status('本次计算中断，上次结果保留。可重新计算或收紧允许范围。');
  };
  worker.postMessage({ id: token, model });
}

function rateCard(host, witness) {
  host.replaceChildren();
  const rates = node('div', undefined, 'duo-rate');
  rates.append(node('span', 'A ' + percent(witness.aRate)), node('span', 'B ' + percent(witness.bRate)));
  host.append(rates, node('p', points(witness.difference), 'difference'));
}

function replay(weights) {
  if (dirty || !result) return;
  const model = structuredClone(result.model);
  model.strata.forEach((row, index) => { row.current = weights[index]; });
  applyModel(model, '已采用见证权重；层内分子分母、总量及边界保持原样。');
  run();
}

function replayButton(host, label, weights) {
  const button = node('button', label);
  button.type = 'button'; button.dataset.replay = 'true';
  button.addEventListener('click', () => replay(weights)); host.append(button);
}

function renderResult() {
  element('result-empty').hidden = true; element('result-content').hidden = false;
  const headline = element('headline'); headline.replaceChildren(node('h3', direction(result.baselineDirection)));
  const opposingSigns = result.strata.some(row => row.rateDifference < 0) && result.strata.some(row => row.rateDifference > 0);
  headline.append(node('p', opposingSigns
    ? '层内比较方向不一致，共同标准权重会影响汇总的比较；下面只搜索你允许的有限配重。'
    : '各层比较没有正负交叉。两边使用同一份非负权重时，单向的层内差异不可能汇成严格反向。'));
  rateCard(element('baseline-numbers'), result.baseline);
  element('baseline-detail').textContent = '共同权重 [' + result.baseline.weights.join(' / ') + ']；精确 A−B = ' + result.baseline.exactDifference.numerator + ' / ' + result.baseline.exactDifference.denominator + '。显示百分比仅是四舍五入。';
  const oppositeHost = element('opposite-numbers'); const oppositeDetail = element('opposite-detail');
  if (result.opposite.found) {
    rateCard(oppositeHost, result.opposite);
    oppositeDetail.textContent = '最少移动 ' + result.opposite.moved + ' 个整数配重单位，得到 [' + result.opposite.weights.join(' / ') + ']。移出量 = Σ|新−旧| / 2；不是移动真实个人或样本。';
    replayButton(oppositeHost, '采用最近反向见证', result.opposite.weights);
  } else {
    oppositeHost.replaceChildren(node('p', result.baselineDirection === 'equal' ? '当前无严格方向' : '允许范围内没有严格反向', 'notice'));
    oppositeDetail.textContent = result.baselineDirection === 'equal' ? '当前已经精确相等，因此不定义“反向”。仍可回放最小和最大差值，比较相等两侧。' : '全部允许整数配重都已检查。零差只算相等，不算反转；这个无解结论不延伸到其他权重网格或其他边界。';
  }
  if (result.tie.found && result.baselineDirection !== 'equal') {
    oppositeDetail.textContent += ' 最近的精确相等另需移动 ' + result.tie.moved + ' 单位；相等不是严格反转。';
    replayButton(oppositeHost, '采用最近相等见证', result.tie.weights);
  }
  const rangeHost = element('range-numbers'); rangeHost.replaceChildren(node('p', points(result.minimum.difference) + ' 至 ' + points(result.maximum.difference), 'range'));
  replayButton(rangeHost, '采用 A−B 最小见证', result.minimum.weights);
  replayButton(rangeHost, '采用 A−B 最大见证', result.maximum.weights);
  element('range-detail').textContent = result.feasibleCount.toLocaleString('zh-CN') + ' 个配重中精确取得的端点，不是置信区间或现实预测。';
  const ledger = element('contributions'); ledger.replaceChildren();
  result.strata.forEach((row, index) => {
    const tr = node('tr');
    const before = result.baseline.weights[index];
    const after = result.opposite.found ? result.opposite.weights[index] : null;
    [row.label, row.a.success + '/' + row.a.total, row.b.success + '/' + row.b.total, points(row.rateDifference),
      String(before), points(before / result.model.total * row.rateDifference), after === null ? '无反向见证' : String(after),
      after === null ? '—' : points(after / result.model.total * row.rateDifference)].forEach(value => tr.append(node('td', value)));
    ledger.append(tr);
  });
  renderChart();
}

function renderChart() {
  const host = element('chart'); host.replaceChildren(node('h3', '同一总量里的配重挪移'));
  const entries = [['当前', result.baseline.weights], ['差值最小', result.minimum.weights], ['差值最大', result.maximum.weights]];
  if (result.opposite.found) entries.splice(1, 0, ['最近反向', result.opposite.weights]);
  for (const [label, weights] of entries) {
    const line = node('div', undefined, 'bar-row'); line.append(node('span', label, 'bar-label'));
    const track = node('div', undefined, 'bar-track');
    weights.forEach((weight, index) => {
      const segment = node('span', weight ? String(weight) : '', 'bar-fill');
      segment.style.flexGrow = String(weight); segment.dataset.tone = String(index);
      segment.title = result.model.strata[index].label + '：' + weight;
      track.append(segment);
    });
    line.append(track); host.append(line);
  }
  const legend = node('div', undefined, 'legend');
  result.model.strata.forEach((row, index) => { const label = node('span', row.label); label.dataset.tone = String(index); legend.append(label); });
  host.append(legend);
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = node('a'); link.download = filename; link.href = url;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportData(kind) {
  if (!result || dirty || worker || pendingRead) return;
  const model = result.model;
  if (kind === 'csv') {
    const table = {
      headers: ['layer', 'a_success', 'a_total', 'b_success', 'b_total', 'current', 'min', 'max'],
      rows: model.strata.map(row => [row.label, row.a.success, row.a.total, row.b.success, row.b.total, row.current, row.min, row.max].map(String))
    };
    const serialized = stringifyDelimited(table);
    download('mixshift-weights.csv', serialized.text, 'text/csv;charset=utf-8');
    status('已另存 CSV；其中 ' + serialized.escapedCells + ' 格因表格公式前缀加上单引号。JSON 保留精确名称。');
  } else {
    const envelope = { format: 'everone-mixshift', schemaVersion: 1, model };
    if (kind === 'evidence') Object.assign(envelope, { result, objective: 'minimum-half-L1-integer-weight-change-for-strict-opposite', limits: { maxStrata: 6, maxTotal: 200, maxFeasible: 1000000 } });
    download(kind === 'evidence' ? 'mixshift-evidence.json' : 'mixshift-model.json', JSON.stringify(envelope, null, 2), 'application/json');
  }
}

function parseModel(content, filename) {
  if (filename.toLowerCase().endsWith('.json')) {
    const parsed = JSON.parse(content);
    if (parsed?.format !== 'everone-mixshift' || parsed.schemaVersion !== 1) throw new TypeError('不是支持的换重模型文件。');
    return validateMix(parsed.model);
  }
  const table = parseDelimited(content);
  const expected = ['layer', 'a_success', 'a_total', 'b_success', 'b_total', 'current', 'min', 'max'];
  if (JSON.stringify(table.headers) !== JSON.stringify(expected)) throw new TypeError('CSV 表头须与导出的配重模板完全一致。');
  const strata = table.rows.map((row, index) => {
    const values = row.slice(1).map(value => {
      if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new TypeError('CSV 数值须为十进制非负整数字符串，不省略或猜测。');
      return Number(value);
    });
    return { id: 'csv-' + (index + 1), label: row[0], a: { success: values[0], total: values[1] }, b: { success: values[2], total: values[3] }, current: values[4], min: values[5], max: values[6] };
  });
  return validateMix({ total: strata.reduce((sum, row) => sum + row.current, 0), strata });
}

async function importFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  revision += 1; const token = revision;
  stopWorker(); pendingRead = true; updateActions(); status('正在本机校验文件，未替换当前输入…');
  try {
    if (file.size > 65536) throw new RangeError('模型文件须在 64 KiB 以内。');
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (token !== revision) return;
    const model = parseModel(content, file.name);
    pendingRead = false;
    applyModel(model, '文件已完整校验；正在复算，不信任文件中旧的结果字段。');
    run();
  } catch (error) {
    if (token === revision) { pendingRead = false; updateActions(); status('未导入：' + error.message + ' 当前输入和上次有效结果未被覆盖。'); }
  } finally { event.target.value = ''; }
}

document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const model = structuredClone(initialModel);
  if (button.dataset.preset === 'no-reversal') { model.strata[0].min = 60; model.strata[1].max = 40; }
  if (button.dataset.preset === 'dominance') model.strata[1].a.success = 6;
  applyModel(model, '已明确载入合成模型；这不是观测数据。'); run();
}));
element('total').addEventListener('input', markDraft);
element('analyze').addEventListener('click', run);
element('add-stratum').addEventListener('click', () => {
  if (rows.length >= 6) return;
  rows = readModel().strata;
  rows.push({ id: 'layer-' + Date.now(), label: '新增层', a: { success: 1, total: 2 }, b: { success: 1, total: 2 }, current: 0, min: 0, max: 0 });
  markDraft(); renderRows();
});
element('import').addEventListener('change', importFile);
for (const kind of ['model', 'evidence', 'csv']) element('export-' + kind).addEventListener('click', () => exportData(kind));
renderRows(); run();
