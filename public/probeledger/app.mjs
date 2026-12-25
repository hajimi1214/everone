import { analyzePairCouplingCompatibility as analyzeCouplingRange, conditionProbe, conditionProbePair, defaultProbeLedger, designProbeDirection, evaluateProbe, evaluateProbePair } from './engine.mjs';
import { renderProbeEnvelope } from './exposure-view.mjs';
import { renderNoiseRegion } from './noise-view.mjs';
import { renderReadingRegion } from './reading-view.mjs';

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
let lastDirection = null;
let lastPair = null;
let lastPairCondition = null;
let lastCouplingCompatibility = null;
let pairReadingValid = true;
let pairReadingCache = null;
let previousPairCoupling = 'independent';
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

function directionText(direction, analysis) {
  return analysis.model.baseModel.factors.map((factor) => {
    const exactValue = direction.exactCoefficients?.[factor.id];
    const value = direction.coefficients?.[factor.id] ?? 0;
    return formatNumber(value, exactValue) + ' × ' + factor.id;
  }).join(' + ');
}

function clearDirection(message = '等待当前目标的二维方向设计。') {
  lastDirection = null;
  if (element('direction-result')) element('direction-result').replaceChildren(node('p', '方向设计结果将在这里显示；它独立于有限候选排名。', 'empty-state'));
  if (element('direction-status')) element('direction-status').textContent = message;
  if (element('direction-plot')) renderProbeEnvelope(element('direction-plot'), null);
}

function clearPair(message = '等待完整的基础模型与候选列表。') {
  lastPair = null;
  lastPairCondition = null;
  lastCouplingCompatibility = null;
  pairReadingValid = true;
  pairReadingCache = null;
  element('pair-conditioning').hidden = true;
  element('pair-condition-result').replaceChildren();
  element('pair-coupling-range-result').replaceChildren();
  element('analyze-pair-coupling-range-button').disabled = true;
  if (element('pair-result')) element('pair-result').replaceChildren(node('p', '两条 measurement strip 的交集会在这里显示；顺序不改变同一 pair 的数学结果。', 'empty-state'));
  if (element('pair-status')) element('pair-status').textContent = message;
  syncExport();
}

function configurePairChoices(analysis) {
  const first = element('pair-first');
  const second = element('pair-second');
  const previousFirst = first.value;
  const previousSecond = second.value;
  const options = analysis.model.candidates.map(candidate => {
    const option = node('option', candidate.label + ' · |n|≤' + formatNumber(candidate.error));
    option.value = candidate.id;
    return option;
  });
  const createOptions = () => options.map(option => option.cloneNode(true));
  first.replaceChildren(...createOptions());
  second.replaceChildren(...createOptions());
  first.value = options.some(option => option.value === previousFirst) ? previousFirst : analysis.ranking.at(-1);
  second.value = options.some(option => option.value === previousSecond) ? previousSecond : analysis.ranking[0];
  first.disabled = false;
  second.disabled = false;
  element('pair-noise-coupling').disabled = false;
  syncPairCouplingControl();
  element('evaluate-pair-button').disabled = false;
}

function syncPairCouplingControl() {
  const coupling = element('pair-noise-coupling').value;
  const fraction = element('pair-shared-fraction');
  fraction.disabled = !modelValid || coupling === 'independent';
  if (coupling === 'independent') fraction.value = '0';
  element('pair-shared-fraction-value').value = fraction.value;
  element('pair-shared-fraction-value').textContent = fraction.value;
}

function renderPairResult(result) {
  if (result.status !== 'ready') {
    element('pair-result').replaceChildren(node('p', '基础因子域为空或无共同可行世界；未生成虚构的 pair 宽度或证词。', 'empty-state'));
    return;
  }
  const summary = node('div', undefined, 'pair-summary');
  summary.append(node('h3', '同时满足两条测量带的最坏区间'));
  for (const [label, value] of [
    ['基线宽度', result.baseWidth],
    [result.firstCandidate.label + ' 单独', result.firstOnlyWidth],
    [result.secondCandidate.label + ' 单独', result.secondOnlyWidth],
    ['两测量联合', result.pairWidth]
  ]) {
    if (!value) continue;
    const row = node('p', undefined, 'pair-width-row');
    row.append(node('span', label), node('strong', scalarText(value)));
    summary.append(row);
  }
  const reads = (result.commonReadings ?? []).map(reading => scalarText(reading)).join('，');
  const couplingLabels = { independent: '独立矩形噪声', positive: '正向共享扰动 zonotope', negative: '反向共享扰动 zonotope' };
  summary.append(node('p', '联合噪声假设：' + couplingLabels[result.noiseCoupling]));
  if (result.noiseCoupling !== 'independent') summary.append(node('p', '共享扰动比例 α：' + scalarText(result.sharedFraction), 'direction-caveat'));
  summary.append(node('p', '两套极值世界共同兼容的假设读数：' + (reads || '缺少读数证词') + '。不是实际观测。'));
  summary.append(node('p', result.noiseCoupling === 'independent'
    ? '独立模型只声明两个边际范围；相关结构不能从范围本身推断。'
    : '共享扰动比例给出联合 zonotope；每条边际仍保持其原半宽。这是用户明确选择的噪声假设，不是由边际范围推出或从数据估计。', 'direction-caveat'));
  summary.append(node('p', 'pair 顺序只改变书写，不改变联合交集；重复同方向不保证带来收益。', 'direction-caveat'));
  const noiseFigure = node('figure', undefined, 'pair-noise-figure');
  noiseFigure.append(node('h3', '相同边际，允许的组合不同。'));
  const noiseSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  noiseSvg.id = 'pair-noise-plot';
  renderNoiseRegion(noiseSvg, result);
  noiseFigure.append(noiseSvg, node('figcaption', '这是单个世界的允许噪声域 N，不是差分域 2N。两轴分别除以各自半宽：形状可比较，图上面积不是概率，也不比较两条通道的实际误差大小。零半宽通道固定在 0。'));
  const readingFigure = node('figure', undefined, 'pair-reading-figure');
  readingFigure.append(node('h3', '两条测量可能读出哪些组合？'));
  const readingSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  readingSvg.id = 'pair-reading-plot';
  renderReadingRegion(readingSvg, result);
  readingFigure.append(readingSvg, node('figcaption', '填充区域是整份基础模型与联合噪声允许的未来读数对，不是噪声本身、概率或抽样轨迹；环点是 minimax 世界共同允许的一对假设读数。联合模型允许的边界按精确有理数计算，绘图仅供辨认。'));
  const worlds = node('div', undefined, 'pair-worlds');
  worlds.append(witnessContent(result.worldMin, '查看同读数下的最小目标世界'), witnessContent(result.worldMax, '查看同读数下的最大目标世界'));
  element('pair-result').replaceChildren(summary, noiseFigure, readingFigure, worlds);
}

function evaluatePair() {
  if (!modelValid || !lastAnalysis) return;
  try {
    const result = evaluateProbePair(lastAnalysis.model, element('pair-first').value, element('pair-second').value, {
      noiseCoupling: element('pair-noise-coupling').value,
      sharedFraction: Number(element('pair-shared-fraction').value)
    });
    if (result.status === 'ready') {
      lastPair = result;
      renderPairResult(result);
      resetPairReading();
      element('pair-status').textContent = '当前精确 pair 已评估；选择或导入新模型会清除这份结果。';
      setError('');
    } else {
      lastPair = null;
      renderPairResult(result);
      element('pair-status').textContent = '基础因子域不可行；没有产生双测量见证。';
    }
  } catch (error) {
    clearPair('pair 无效；原候选排名与单测量结果仍保持独立。');
    setError('双测量未应用：' + error.message);
  }
}

function syncExport() {
  element('export-json').disabled = !modelValid || !readingValid || !lastCondition || !pairReadingValid;
}

function invalidatePairReading() {
  lastPairCondition = null;
  lastCouplingCompatibility = null;
  pairReadingValid = false;
  element('pair-condition-result').replaceChildren(node('p', '双读数已编辑；重新计算前不展示旧条件区间，证词导出已禁用。', 'empty-state'));
  element('pair-coupling-range-result').replaceChildren();
  element('pair-reading-status').textContent = '当前是未计算的双读数草稿；事前 pair 评估与单测量排名保持不变。';
  syncExport();
}

function renderPairCouplingCompatibility(result) {
  const output = element('pair-coupling-range-result');
  if (result.status !== 'ready') {
    output.replaceChildren(node('p', '基础因子域为空；在此实验中没有可供筛查的共享比例。', 'empty-state'));
    return;
  }
  const sections = [];
  for (const [mode, label] of [['positive', '正向共享扰动'], ['negative', '反向共享扰动']]) {
    const branch = result[mode];
    const section = node('section', undefined, 'pair-coupling-result');
    section.append(node('h5', label));
    if (branch.status !== 'ready') {
      section.append(node('p', '此方向下没有任何相容的共享比例 α。'));
    } else {
      const range = node('p', '模型内相容范围：α ∈ [' + formatNumber(branch.sharedFractionRange.min, branch.sharedFractionRange.exact.min)
        + ', ' + formatNumber(branch.sharedFractionRange.max, branch.sharedFractionRange.exact.max) + ']', 'claim-interval');
      range.title = '精确端点：' + exactIntervalText(branch.sharedFractionRange);
      const witnesses = node('div', undefined, 'pair-coupling-witnesses');
      witnesses.append(witnessContent(branch.witnesses.minimum.world, '查看下端点的完整可行世界'),
        witnessContent(branch.witnesses.maximum.world, '查看上端点的完整可行世界'));
      section.append(range, witnesses);
    }
    sections.push(section);
  }
  sections.push(node('p', '区间中的每个 α 都在二维有限凸模型里允许产生这对读数；区间外的 α 都不允许。可行范围可能是宽区间或单点，数据不足时本身不会把 α 识别为唯一值。', 'direction-caveat'));
  output.replaceChildren(...sections);
}

function analyzePairCouplingCompatibility() {
  if (!modelValid || !lastPair) return;
  conditionPairReading();
  if (!pairReadingValid || !lastPairCondition) return;
  try {
    const result = analyzeCouplingRange(lastAnalysis.model, lastPair.firstCandidate.id, lastPair.secondCandidate.id,
      ...lastPairCondition.commonReadings.map(reading => reading.exact));
    lastCouplingCompatibility = result;
    renderPairCouplingCompatibility(result);
    element('pair-reading-status').textContent += ' 正向和反向 α 可行范围是独立模型分支，不是同一条连续曲线。';
    setError('');
  } catch (error) {
    lastCouplingCompatibility = null;
    element('pair-coupling-range-result').replaceChildren(node('p', '共享比例分析未应用：' + error.message, 'error-message'));
    setError('双读数共享比例分析失败：' + error.message);
  }
  syncExport();
}

function renderPairCondition(result) {
  const summary = node('div', undefined, 'pair-summary');
  const readings = result.commonReadings.map(reading => scalarText(reading)).join('，');
  summary.append(node('h3', '当前假设双读数：(' + readings + ')'));
  summary.append(node('p', '精确读数：(' + result.commonReadings.map(reading => fractionText(reading.exact)).join('，') + ')'));
  const readingFigure = node('figure', undefined, 'pair-reading-figure');
  readingFigure.append(node('h3', '这对假设读数，与可达区域相对在哪？'));
  const readingSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  readingSvg.id = 'pair-condition-reading-plot';
  renderReadingRegion(readingSvg, result, result.commonReadings);
  readingFigure.append(readingSvg, node('figcaption', result.status === 'ready'
    ? '环点落在允许域内；目标区间来自完整精确交集。'
    : '环点位于共同可达域之外。二维图只帮助看见矛盾的方向；精确联合可行性判定由线性不等式计算，不依赖图形像素。'));
  if (result.status !== 'ready') {
    summary.append(node('p', result.infeasibilityCause === 'base-model-infeasible'
      ? '基础因子可行域为空。' : '这对读数位于联合可达域之外。', 'claim-interval'),
    node('p', result.infeasibilityCause === 'base-model-infeasible'
      ? '当前基础账本本身没有共同可行世界；这条错误不能归咎于两次读数。'
      : '当前读数不能同时来自声明的基础账本、测量方向和联合噪声假设；未生成区间或极值世界，也不能据此判断哪条假设有误。'));
    for (const violation of result.readingViolations ?? []) {
      summary.append(node('p', '精确分离：' + fractionText(violation.firstCoefficient.exact) + '·y₁ + '
        + fractionText(violation.secondCoefficient.exact) + '·y₂ ≤ ' + fractionText(violation.limit.exact)
        + '；当前左侧 ' + fractionText(violation.readingProjection.exact)
        + '，超出 ' + fractionText(violation.excess.exact) + '。任何模型内的读数对都不能违反此界。', 'measurement-constraint'));
    }
    element('pair-condition-result').replaceChildren(summary, readingFigure);
    return;
  }
  const range = node('p', '条件目标区间：' + intervalText(result.interval), 'claim-interval');
  range.title = '精确端点：' + exactIntervalText(result.interval);
  const status = BigInt(result.interval.exact.min.numerator) > 0n ? 'robust'
    : BigInt(result.interval.exact.max.numerator) <= 0n ? 'contradicted' : 'ambiguous';
  summary.append(range, node('p', '此双读数的剩余宽度：' + scalarText(result.width)),
    node('p', '目标 > 0：' + statusLabels[status]),
    node('p', '事前最坏宽度仍为 ' + scalarText(lastPair.pairWidth) + '；当前条件宽度不参与候选排名。', 'direction-caveat'));
  const region = witnessContent(result.factorRegion, '查看当前兼容因子域的精确顶点');
  summary.append(region);
  const figure = node('figure', undefined, 'pair-noise-figure');
  figure.append(node('h3', '此双读数下，极值世界的噪声位置'));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.id = 'pair-condition-noise-plot';
  renderNoiseRegion(svg, result);
  figure.append(svg, node('figcaption', '同一个单世界允许域 N，标记现在属于当前双读数的条件极值世界，不是上方事前最坏读数的证词。各轴按通道半宽归一化；面积不是概率。'));
  const worlds = node('div', undefined, 'pair-worlds');
  worlds.append(witnessContent(result.worldMin, '查看此双读数下的最小目标世界'), witnessContent(result.worldMax, '查看此双读数下的最大目标世界'));
  element('pair-condition-result').replaceChildren(summary, figure, readingFigure, worlds);
}

function conditionPairReading() {
  if (!modelValid || !lastPair) return;
  try {
    const readings = ['pair-reading-first', 'pair-reading-second'].map((id, index) => {
      const control = element(id);
      const value = readNumber(control, index === 0 ? '第一次假设读数' : '第二次假设读数');
      return pairReadingCache?.[index]?.text === control.value ? pairReadingCache[index].exact : value;
    });
    const result = conditionProbePair(lastAnalysis.model, lastPair.firstCandidate.id, lastPair.secondCandidate.id, ...readings, {
      noiseCoupling: lastPair.noiseCoupling, sharedFraction: lastPair.sharedFraction.value
    });
    renderPairCondition(result);
    lastPairCondition = result;
    pairReadingValid = true;
    element('pair-reading-status').textContent = result.status === 'ready'
      ? '当前双读数已有精确兼容区间和两套极值世界，可随完整证词导出。没有接入仪器。'
      : '当前双读数在声明模型内无解；可导出这个不兼容结果，不会附上虚构区间或世界。';
    if (pairReadingCache?.some(reading => reading !== null)) element('pair-reading-status').textContent += ' 未编辑的最坏读数保留引擎精确分数，输入框仅显示 Number 近似。';
    setError('');
  } catch (error) {
    invalidatePairReading();
    element('pair-reading-status').textContent = '双读数未应用：' + error.message;
  }
  syncExport();
}

function resetPairReading() {
  if (!lastPair) return;
  element('pair-conditioning').hidden = false;
  pairReadingCache = lastPair.commonReadings.map((reading, index) => {
    const control = element(index === 0 ? 'pair-reading-first' : 'pair-reading-second');
    control.disabled = false;
    control.value = String(reading.value);
    control.removeAttribute('aria-invalid');
    element(index === 0 ? 'pair-reading-first-label' : 'pair-reading-second-label').textContent = (index === 0 ? 'y₁ · ' : 'y₂ · ')
      + (index === 0 ? lastPair.firstCandidate.label : lastPair.secondCandidate.label);
    return { text: control.value, exact: reading.exact };
  });
  element('condition-pair-button').disabled = false;
  element('reset-pair-reading-button').disabled = false;
  element('analyze-pair-coupling-range-button').disabled = false;
  conditionPairReading();
}

function renderDirectionResult(result, analysis) {
  if (result.status !== 'ready') {
    element('direction-result').replaceChildren(node('h3', '当前模型不可设计'), node('p', '基础因子区域为空，未生成方向、读数范围或宽度。原有有限候选结果不会被替换。'), node('p', '方法：' + result.method, 'direction-caveat'));
    renderProbeEnvelope(element('direction-plot'), null);
    return;
  }
  const width = node('div', undefined, 'direction-metric');
  width.append(node('span', '最坏剩余宽度'), node('strong', scalarText(result.worstCaseWidth)));
  const reduction = node('div', undefined, 'direction-metric');
  reduction.append(node('span', '相对基线减少'), node('strong', scalarText(result.widthReduction)));
  const range = node('div', undefined, 'direction-metric');
  range.append(node('span', '全部可行读数'), node('strong', intervalText(result.readingRange)));
  const exactCoefficients = node('p', 'a = ' + directionText(result, analysis), 'direction-coefficients');
  exactCoefficients.title = '系数精确值：' + analysis.model.baseModel.factors.map(factor => factor.id + ' = ' + fractionText(result.exactCoefficients[factor.id])).join('，');
  const box = node('p', '共享差分域与 ‖d‖∞ ≤ ' + scalarText(result.boxHalfWidth) + ' 的目标支撑：' + scalarText(result.boxSupport), 'direction-caveat');
  const method = node('p', (result.boxInactive ? '该盒约束未收紧目标；' : '该盒约束收紧了目标；') + '方向由二维分段线性对偶构造：' + result.method + '。', 'direction-caveat');
  const minimumWorld = witnessContent(result.worstCaseWitnessMin, '查看最坏读数下的最小目标世界');
  const maximumWorld = witnessContent(result.worstCaseWitnessMax, '查看最坏读数下的最大目标世界');
  element('direction-result').replaceChildren(node('h3', '连续 minimax 方向'), exactCoefficients, width, reduction, range, box, method, minimumWorld, maximumWorld);
  renderProbeEnvelope(element('direction-plot'), result);
}

function designDirection() {
  if (!modelValid || !lastAnalysis) return;
  try {
    const error = readNumber(element('direction-error'), '方向测量噪声半宽');
    const budget = readNumber(element('direction-budget'), '系数预算');
    const result = designProbeDirection(lastAnalysis.model, error, budget);
    lastDirection = result.status === 'ready' ? result : null;
    renderDirectionResult(result, lastAnalysis);
    element('direction-status').textContent = result.status === 'ready'
      ? '已按当前目标、当前二维因子域计算；改变模型或目标后结果会清除。'
      : '当前模型没有可行基础区域，方向设计未应用。';
    setError('');
  } catch (error) {
    clearDirection('输入无效；没有覆盖上一次有限候选分析。');
    setError('连续方向未应用：' + error.message);
  }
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
  syncExport();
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
  for (const id of ['direction-error', 'direction-budget', 'design-direction-button']) if (element(id)) element(id).disabled = !modelValid;
  for (const id of ['pair-first', 'pair-second', 'pair-noise-coupling', 'evaluate-pair-button']) if (element(id)) element(id).disabled = !modelValid || !lastAnalysis?.model.candidates.length;
  for (const id of ['pair-reading-first', 'pair-reading-second', 'condition-pair-button', 'reset-pair-reading-button']) element(id).disabled = !modelValid || !lastPair;
  element('analyze-pair-coupling-range-button').disabled = !modelValid || !lastPair;
  if (element('pair-shared-fraction')) syncPairCouplingControl();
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
  clearDirection();
  clearPair();
  modelValid = true;
  sourceNotice = '';
  element('claim-target').value = analysis.model.target;
  element('factor-note').textContent = 'z = (' + analysis.model.baseModel.factors.map(factor => factor.id).join(', ') + ')。候选只测共享因子，各条原始测量的自由偏移仍留在账本里。';
  element('baseline-result').replaceChildren(...baseline);
  element('candidate-list').replaceChildren(...cards);
  configurePairChoices(analysis);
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
  if (!modelValid || !readingValid || !lastCondition || !pairReadingValid) return;
  if (element('reading-input').value !== readingInputSnapshot && !updateReading(element('reading-input'))) return;
  try {
    const candidate = selectedCandidate();
    const testimony = {
      format: 'everone-probeledger-evidence', schemaVersion: 1, source: sourceStatement,
      model: lastAnalysis.model, analysis: lastAnalysis,
      directionDesign: lastDirection,
      pairDesign: lastPair,
      pairCondition: lastPairCondition,
      pairCouplingCompatibility: lastCouplingCompatibility,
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
  element('design-direction-button').addEventListener('click', designDirection);
  element('evaluate-pair-button').addEventListener('click', evaluatePair);
  element('condition-pair-button').addEventListener('click', conditionPairReading);
  element('reset-pair-reading-button').addEventListener('click', resetPairReading);
  element('analyze-pair-coupling-range-button').addEventListener('click', analyzePairCouplingCompatibility);
  for (const [index, id] of ['pair-reading-first', 'pair-reading-second'].entries()) element(id).addEventListener('input', () => {
    if (pairReadingCache) pairReadingCache[index] = null;
    invalidatePairReading();
  });
  for (const id of ['pair-first', 'pair-second']) element(id).addEventListener('change', () => clearPair('候选组合已变更；请重新评估 pair。'));
  element('pair-noise-coupling').addEventListener('change', () => {
    const coupling = element('pair-noise-coupling').value;
    if (coupling !== 'independent' && previousPairCoupling === 'independent') element('pair-shared-fraction').value = '1';
    previousPairCoupling = coupling;
    syncPairCouplingControl();
    clearPair('联合噪声假设已变更；请重新评估 pair。');
  });
  element('pair-shared-fraction').addEventListener('input', () => {
    syncPairCouplingControl();
    clearPair('共享扰动比例已变更；请重新评估 pair。');
  });
  applyModel(defaultProbeLedger());
} catch (error) {
  if (element('error-message')) setError('初始化未完成：' + error.message);
  if (element('export-json')) element('export-json').disabled = true;
}
