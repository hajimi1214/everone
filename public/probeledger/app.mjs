import { conditionProbe, defaultProbeLedger, evaluateProbe } from './engine.mjs';
import { renderProbeEnvelope } from './exposure-view.mjs';

const element = (id) => document.getElementById(id);
const sourceStatement = '合成数据 / 用户假设，不是实际测量或传感器建议。';
const modelNote = '事前读数未知：y = a·z + n，|n| ≤ error。每个候选都比较连续全部可行读数下的最坏目标区间宽度；minimax 仅选择最坏宽度最小的候选，不承诺锁定命题真假。读数控件只查看条件结果，不参与候选排名。所有范围都是声明模型内的允许值，没有概率、置信区间或真实传感器认证含义；图仅用于可视化，计算不按图上网格枚举。';
const statusLabels = {
  robust: '所有允许世界中均成立',
  contradicted: '所有允许世界中均不成立',
  ambiguous: '允许世界中既可成立，也可不成立'
};
let lastAnalysis = null;
let lastCondition = null;
let selectedCandidateId = null;
let currentReading = null;
let modelValid = false;
let readingValid = false;
let readingInputSnapshot = '';
let readingOrigin = 'worst';
let sourceNotice = '';
let importSequence = 0;
const maximumImportBytes = 256 * 1024;

function node(tag, text, className) {
  const created = document.createElement(tag);
  if (text !== undefined) created.textContent = String(text);
  if (className) created.className = className;
  return created;
}

function fractionText(exact) {
  return String(exact.numerator) + '/' + String(exact.denominator);
}

function formatNumber(value, exact) {
  if (!Number.isFinite(value)) throw new Error('引擎返回了无法显示的非有限数值。');
  if (value === 0 && exact && BigInt(exact.numerator) !== 0n) return fractionText(exact);
  return String(value);
}

function intervalText(interval) {
  return '[' + formatNumber(interval.min, interval.exact?.min) + ', '
    + formatNumber(interval.max, interval.exact?.max) + ']';
}

function setError(message) {
  element('error-message').textContent = message;
  element('error-message').hidden = !message;
}

function readNumber(control, label) {
  control.removeAttribute('aria-invalid');
  const value = Number(control.value);
  if (!control.value.trim() || control.validity?.badInput || !Number.isFinite(value)) {
    control.setAttribute('aria-invalid', 'true');
    throw new Error(label + '须为有限数值，不能为空。');
  }
  return value;
}

function configureReadingControls() {
  const target = element('claim-target');
  const difference = node('option', '组间差 A−B / difference');
  difference.value = 'difference';
  const threshold = node('option', '阈值差 A−阈值 / threshold');
  threshold.value = 'threshold';
  target.replaceChildren(difference, threshold);
  target.setAttribute('aria-label', '要缩小区间的目标');
  const reading = element('reading-input');
  reading.type = 'number';
  reading.step = 'any';
  reading.required = true;
  reading.setAttribute('aria-label', '假设查看的测量读数，不用于候选排名');
  reading.setAttribute('aria-describedby', 'reading-status');
  const range = element('reading-range');
  range.type = 'range';
  range.step = 'any';
  range.setAttribute('aria-label', '在连续可行区间内查看测量读数');
  range.setAttribute('aria-describedby', 'reading-status');
  element('reading-status').setAttribute('role', 'status');
  element('reading-status').setAttribute('aria-live', 'polite');
  element('reset-reading-button').type = 'button';
  element('reset-reading-button').textContent = '查看最坏读数';
  element('goal-plot').setAttribute('viewBox', '0 0 720 320');
  element('goal-plot').setAttribute('role', 'img');
  element('goal-plot').setAttribute('aria-label', '测量可能读数与目标区间上下包络，叠加当前读数和最坏读数');
  element('export-json').type = 'button';
  element('export-json').disabled = true;
  element('error-message').setAttribute('role', 'alert');
  element('import-json').type = 'file';
  element('import-json').accept = '.json,application/json';
  element('reset-model').type = 'button';
}

function scalarText(scalar) {
  return formatNumber(scalar.value, scalar.exact);
}

function exactIntervalText(interval) {
  return '[' + fractionText(interval.exact.min) + ', ' + fractionText(interval.exact.max) + ']';
}

function offsetFraction(exact, offset) {
  const [coefficient, exponent = '0'] = String(offset).toLowerCase().split('e');
  const decimalPlaces = coefficient.includes('.') ? coefficient.length - coefficient.indexOf('.') - 1 : 0;
  const power = Number(exponent) - decimalPlaces;
  const offsetNumerator = BigInt(coefficient.replace('.', '')) * (power > 0 ? 10n ** BigInt(power) : 1n);
  const offsetDenominator = power < 0 ? 10n ** BigInt(-power) : 1n;
  let numerator = BigInt(exact.numerator) * offsetDenominator + offsetNumerator * BigInt(exact.denominator);
  let denominator = BigInt(exact.denominator) * offsetDenominator;
  let divisor = numerator < 0n ? -numerator : numerator;
  let remainder = denominator;
  while (remainder !== 0n) [divisor, remainder] = [remainder, divisor % remainder];
  numerator /= divisor;
  denominator /= divisor;
  return { numerator: String(numerator), denominator: String(denominator) };
}

function measurementText(candidate, analysis) {
  return analysis.model.baseModel.factors.map((factor) =>
    formatNumber(candidate.coefficients[factor.id] ?? 0) + ' × ' + factor.id).join(' + ');
}

function selectedCandidate() {
  return lastAnalysis?.candidates.find((candidate) => candidate.id === selectedCandidateId);
}

function metric(parent, label, scalar) {
  const text = node('span', label + '：' + scalarText(scalar), 'candidate-metric');
  text.title = '精确值：' + fractionText(scalar.exact);
  parent.append(text);
}

function baselineContent(analysis) {
  const claim = analysis.base.claims[analysis.model.target];
  const title = analysis.model.target === 'difference' ? '组间差 D = A−B'
    : '阈值差 T = A−' + formatNumber(analysis.model.baseModel.threshold);
  const range = node('p', '基线目标区间：' + intervalText(claim.interval), 'claim-interval');
  range.title = '精确端点：' + exactIntervalText(claim.interval);
  return [node('h3', title), range, node('p', '基线命题（目标 > 0）：' + statusLabels[claim.status]),
    node('p', '逐项自由偏移留下的宽度下限：' + scalarText(analysis.irreducibleWidth), 'small-note')];
}

function candidateCards(analysis) {
  const best = analysis.candidates.find((candidate) => candidate.id === analysis.ranking[0]).worstCaseWidth.exact;
  return analysis.ranking.map((id, index) => {
    const candidate = analysis.candidates.find((entry) => entry.id === id);
    if (!candidate) throw new Error('候选排名引用了不存在的传感器。');
    const card = node('button', undefined, 'candidate-card');
    card.type = 'button';
    card.dataset.candidateId = candidate.id;
    card.dataset.rank = String(index + 1);
    const width = candidate.worstCaseWidth.exact;
    const minimax = BigInt(width.numerator) * BigInt(best.denominator)
      === BigInt(best.numerator) * BigInt(width.denominator);
    card.dataset.minimax = String(minimax);
    card.setAttribute('aria-controls', 'candidate-detail reading-status goal-plot');
    card.append(node('span', String(index + 1).padStart(2, '0') + ' · ' + candidate.label, 'candidate-name'),
      node('span', 'y = ' + measurementText(candidate, analysis) + ' + n；|n| ≤ ' + formatNumber(candidate.error), 'candidate-formula'),
      node('span', '连续可行读数：' + intervalText(candidate.readingRange), 'candidate-range'));
    metric(card, '事前最坏宽度 / worst-case width', candidate.worstCaseWidth);
    metric(card, '最坏宽度减少 / width reduction', candidate.widthReduction);
    const worst = node('span', '最坏读数 y = ' + scalarText(candidate.worstCaseReading)
      + '，目标区间 ' + intervalText(candidate.worstCaseInterval), 'candidate-worst');
    worst.title = '精确读数：' + fractionText(candidate.worstCaseReading.exact)
      + '；精确目标区间：' + exactIntervalText(candidate.worstCaseInterval);
    card.append(worst);
    if (minimax) card.append(node('span', 'minimax · 最小最坏宽度（可并列）', 'candidate-badge'));
    card.addEventListener('click', () => selectCandidate(candidate.id));
    return card;
  });
}

function witnessContent(world, title) {
  if (!world) return null;
  const details = node('details', undefined, 'conditional-witness');
  details.append(node('summary', title), node('pre',
    JSON.stringify(world, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2), 'witness-json'));
  return details;
}

function conditionContent(analysis, candidate, condition) {
  const interval = condition.interval;
  const status = BigInt(interval.exact.min.numerator) > 0n ? 'robust'
    : BigInt(interval.exact.max.numerator) <= 0n ? 'contradicted' : 'ambiguous';
  const lower = offsetFraction(condition.reading.exact, -candidate.error);
  const upper = offsetFraction(condition.reading.exact, candidate.error);
  const range = node('p', '当前条件目标区间：' + intervalText(interval), 'claim-interval');
  range.title = '精确端点：' + exactIntervalText(interval);
  const width = node('p', '当前条件宽度：' + scalarText(condition.width), 'conditional-width');
  width.title = '精确值：' + fractionText(condition.width.exact);
  return [node('h3', candidate.label + ' · 当前读数下的条件结果'),
    node('p', '假设查看 y = ' + scalarText(condition.reading)
      + '（精确：' + fractionText(condition.reading.exact) + '）'),
    node('p', '测量条带（含端点）：' + fractionText(lower) + ' ≤ '
      + measurementText(candidate, analysis) + ' ≤ ' + fractionText(upper), 'measurement-constraint'),
    range, width, node('p', '仅此读数下，目标 > 0：' + statusLabels[status], 'claim-status'),
    node('p', '事前排名仍比较全部连续可行读数；当前条件结果不参与排名，不代表实际测量或推断。', 'small-note'),
    witnessContent(condition.witnessMin, '查看当前条件下的最小目标世界'),
    witnessContent(condition.witnessMax, '查看当前条件下的最大目标世界')].filter(Boolean);
}

function prepareCondition(analysis, candidate, reading) {
  const condition = conditionProbe(analysis.model, candidate.id, reading);
  if (condition.status !== 'ready') throw new Error('该读数没有可行世界，请在候选的可行读数区间内输入。');
  const detail = conditionContent(analysis, candidate, condition);
  const plot = element('goal-plot').cloneNode(false);
  renderProbeEnvelope(plot, candidate, condition);
  return { condition, detail, plot };
}

function syncState() {
  element('export-json').disabled = !modelValid || !readingValid || !lastCondition;
  element('workspace').dataset.stale = String(!modelValid);
  element('source-state').dataset.state = modelValid ? 'ready' : 'invalid';
  element('source-state').textContent = sourceStatement + (modelValid
    ? '当前模型的事前 minimax 排名有效；读数只更新条件结果。'
    : lastAnalysis ? '当前模型草稿无效；保留上一次完整分析，导出已禁用。' : '尚无有效分析。') + sourceNotice;
  element('candidate-detail').dataset.stale = String(!modelValid || !readingValid);
  element('goal-plot').dataset.stale = String(!modelValid || !readingValid);
  for (const card of element('candidate-list').querySelectorAll('[data-candidate-id]')) {
    const selected = card.dataset.candidateId === selectedCandidateId;
    card.setAttribute('aria-pressed', String(selected));
    card.dataset.selected = String(selected);
    card.disabled = !modelValid;
  }
  for (const id of ['reading-input', 'reset-reading-button']) element(id).disabled = !modelValid;
  const range = selectedCandidate()?.readingRange;
  element('reading-range').disabled = !modelValid || !range || range.min === range.max;
}

function commitCondition(candidate, prepared, origin, replaceInput = true) {
  element('candidate-detail').replaceChildren(...prepared.detail);
  element('goal-plot').replaceWith(prepared.plot);
  lastCondition = prepared.condition;
  currentReading = lastCondition.reading;
  selectedCandidateId = candidate.id;
  readingValid = true;
  readingOrigin = origin;
  const input = element('reading-input');
  input.min = String(candidate.readingRange.min);
  input.max = String(candidate.readingRange.max);
  if (replaceInput) input.value = String(currentReading.value);
  input.removeAttribute('aria-invalid');
  readingInputSnapshot = input.value;
  const range = element('reading-range');
  range.min = String(candidate.readingRange.min);
  range.max = String(candidate.readingRange.max);
  range.value = String(currentReading.value);
  range.setAttribute('aria-valuetext', '假设读数 ' + scalarText(currentReading)
    + '，精确值 ' + fractionText(currentReading.exact));
  element('reading-status').textContent = '当前假设读数：' + scalarText(currentReading)
    + '；连续可行区间 ' + intervalText(candidate.readingRange) + '。'
    + (origin === 'worst' ? '默认采用引擎最坏读数的精确分数；输入框和滑条仅作数值显示。'
      : '手动读数按输入 Number 的规范十进制对应有理数解释。')
    + '读数改变不影响事前排名。';
  setError('');
  syncState();
}

function applyModel(source) {
  const analysis = evaluateProbe(source);
  if (analysis.status !== 'ready') throw new Error('模型没有共同可行世界，未替换当前模型。');
  const candidate = analysis.candidates.find((entry) => entry.id === analysis.ranking[0]);
  if (!candidate) throw new Error('模型没有可显示的候选排名。');
  const baseline = baselineContent(analysis);
  const cards = candidateCards(analysis);
  const prepared = prepareCondition(analysis, candidate, candidate.worstCaseReading.exact);
  lastAnalysis = analysis;
  modelValid = true;
  sourceNotice = '';
  element('claim-target').value = analysis.model.target;
  element('factor-note').textContent = 'z = (' + analysis.model.baseModel.factors.map(factor => factor.id).join(', ') + ')。候选只测共享因子，各条原始测量的自由偏移仍留在账本里。';
  element('baseline-result').replaceChildren(...baseline);
  element('candidate-list').replaceChildren(...cards);
  commitCondition(candidate, prepared, 'worst');
  element('workspace').hidden = false;
}

function selectCandidate(id) {
  if (!modelValid) return;
  const candidate = lastAnalysis.candidates.find((entry) => entry.id === id);
  if (!candidate) return;
  try {
    const prepared = prepareCondition(lastAnalysis, candidate, candidate.worstCaseReading.exact);
    commitCondition(candidate, prepared, 'worst');
  } catch (error) {
    setError('候选未切换：' + error.message);
  }
}

function updateReading(control) {
  if (!modelValid) return false;
  try {
    const candidate = selectedCandidate();
    let reading = readNumber(control, '假设测量读数');
    if (control === element('reading-range')) {
      if (reading === candidate.readingRange.min) reading = candidate.readingRange.exact.min;
      else if (reading === candidate.readingRange.max) reading = candidate.readingRange.exact.max;
    }
    const prepared = prepareCondition(lastAnalysis, candidate, reading);
    commitCondition(candidate, prepared, control === element('reading-range') ? 'range' : 'input',
      control !== element('reading-input'));
    return true;
  } catch (error) {
    readingValid = false;
    control.setAttribute('aria-invalid', 'true');
    element('reading-status').textContent = '本次读数未应用；保留上一次有效条件结果与图，已过期，不代表当前输入。事前排名仍有效，导出已禁用。';
    setError('读数无效：' + error.message);
    syncState();
    return false;
  }
}

async function importModel(file) {
  if (!file) return;
  const sequence = ++importSequence;
  element('import-json').value = '';
  try {
    if (file.size > maximumImportBytes) throw new Error('JSON 文件不能超过 256 KiB。');
    const text = await file.text();
    if (sequence !== importSequence) return;
    const payload = JSON.parse(text);
    const source = payload && Object.hasOwn(payload, 'baseModel') ? payload : payload?.model;
    if (!source) throw new Error('文件须为完整实验模型，或含 model 的 JSON 证词。');
    applyModel(source);
    sourceNotice = '本地 JSON 已完整验证并应用；读数已重置为所选候选的最坏读数。';
    syncState();
  } catch (error) {
    if (sequence !== importSequence) return;
    sourceNotice = '本次导入失败，未覆盖原模型、排名或假设读数。';
    setError('导入未应用：' + error.message);
    syncState();
  }
}

function exportEvidence() {
  if (!modelValid || !readingValid || !lastCondition) return;
  if (element('reading-input').value !== readingInputSnapshot && !updateReading(element('reading-input'))) return;
  try {
    const candidate = selectedCandidate();
    const testimony = {
      format: 'everone-probeledger-evidence', schemaVersion: 1, source: sourceStatement,
      model: lastAnalysis.model, analysis: lastAnalysis,
      selectedCandidateId, selectedCandidate: { id: candidate.id, label: candidate.label },
      condition: lastCondition, readingOrigin, modelNote
    };
    const json = JSON.stringify(testimony, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const link = node('a');
    link.href = url;
    link.download = 'probe-ledger-evidence.json';
    link.hidden = true;
    try { document.body.append(link); link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  } catch (error) {
    setError('JSON 证词导出失败：' + error.message);
  }
}

try {
  configureReadingControls();
  if (element('model-note')) element('model-note').textContent = modelNote;
  element('claim-target').addEventListener('change', () => {
    importSequence += 1;
    try {
      const target = element('claim-target').value;
      if (!['difference', 'threshold'].includes(target)) throw new Error('目标须为 difference 或 threshold。');
      applyModel({ ...lastAnalysis.model, target });
    } catch (error) {
      modelValid = false;
      setError('目标未应用：' + error.message);
      syncState();
    }
  });
  for (const id of ['reading-input', 'reading-range']) {
    element(id).addEventListener('input', () => updateReading(element(id)));
  }
  element('reset-reading-button').addEventListener('click', () => selectCandidate(selectedCandidateId));
  element('import-json').addEventListener('change', () => importModel(element('import-json').files?.[0]));
  element('reset-model').addEventListener('click', () => {
    importSequence += 1;
    try { applyModel(defaultProbeLedger()); }
    catch (error) { setError('默认模型未应用：' + error.message); }
  });
  element('export-json').addEventListener('click', exportEvidence);
  applyModel(defaultProbeLedger());
} catch (error) {
  if (element('error-message')) setError('初始化未完成：' + error.message);
  if (element('export-json')) element('export-json').disabled = true;
}
