import { compareFactorLedger, defaultFactorLedger, MAX_ROWS, MAX_CONSTRAINTS, MAX_ABSOLUTE_INPUT } from './engine.mjs';
import { renderFactorRegion } from './region-view.mjs';

const element = (id) => document.getElementById(id);
const sourceStatement = '合成数据 / 用户假设，不是实际测量或校准认证。';
const conflictMessage = '校准约束互相冲突，没有可行世界';
const modelNote = '每条实际值 = 报告值 + 本行自由有界偏移 + 两个共享因子的载荷加权和。同一个世界里的所有记录共用同一对因子值；因子上下界与所有联合校准约束必须同时满足。校准条带写作 min ≤ c₁ × f₁ + c₂ × f₂ ≤ max，包含边界，范围没有概率意义。线性目标在精确裁剪后的可行域上求极值，不把各组边际区间的任意端点拼成共同世界。命题使用严格大于，等于零不算成立；采用引擎的精确有理数判定，数值显示仅为近似，不据显示舍入值重新判断。空可行域不是稳健成立。';
const statusLabels = {
  robust: '稳健成立：所有允许世界中均成立',
  contradicted: '必不成立：所有允许世界中均不成立',
  ambiguous: '尚不确定：允许世界中既可成立，也可不成立'
};
const rowEditors = [];
const factorEditors = [];
const constraintEditors = [];
let referenceConstraints = [];
let rowNumber = 0;
let constraintNumber = 0;
let lastAnalysis = null;
let selectedClaim = 'difference';
let draftState = 'invalid';

function node(tag, text, className) {
  const created = document.createElement(tag);
  if (text !== undefined) created.textContent = String(text);
  if (className) created.className = className;
  return created;
}

function rationalText(exact) {
  return String(exact.numerator) + '/' + String(exact.denominator);
}

function formatNumber(value, exact) {
  if (!Number.isFinite(value)) throw new Error('引擎返回了无法显示的非有限数值。');
  if (value === 0 && exact && BigInt(exact.numerator) !== 0n) {
    return rationalText(exact) + '（精确值，数值显示下溢）';
  }
  const magnitude = Math.abs(value);
  return magnitude > 0 && (magnitude < 0.0001 || magnitude >= 10000000)
    ? value.toExponential() : String(value);
}

function intervalText(interval) {
  return '[' + formatNumber(interval.min, interval.exact?.min) + ', '
    + formatNumber(interval.max, interval.exact?.max) + ']';
}

function setError(message) {
  element('error-message').textContent = message;
  element('error-message').hidden = !message;
}

function matchesReference() {
  if (constraintEditors.length !== referenceConstraints.length) return false;
  return constraintEditors.every((editor, index) => {
    const reference = referenceConstraints[index];
    return ['min', 'max'].every((field) => editor[field].value.trim()
      && Number(editor[field].value) === reference[field])
      && factorEditors.every((factor) => editor.coefficients[factor.id].value.trim()
        && Number(editor.coefficients[factor.id].value) === (reference.coefficients[factor.id] ?? 0));
  });
}

function syncState() {
  const stale = draftState === 'invalid' && lastAnalysis !== null;
  const hasWorlds = lastAnalysis?.status === 'ready';
  element('export-json').disabled = draftState !== 'ready' || !hasWorlds;
  element('add-row').disabled = rowEditors.length >= MAX_ROWS;
  element('add-constraint').disabled = constraintEditors.length >= MAX_CONSTRAINTS;
  element('workspace').dataset.state = draftState;
  element('workspace').dataset.stale = String(stale);
  element('source-state').dataset.state = draftState;
  element('source-state').textContent = sourceStatement + (draftState === 'ready'
    ? '当前完整输入已分析，见证来自同一可行世界。'
    : draftState === 'infeasible' ? conflictMessage + '；当前草稿已保留，导出已禁用。'
      : lastAnalysis ? '当前草稿无效；下方保留上一次有效输入的分析与见证，已过期，不代表当前草稿。导出已禁用。'
        : '尚无有效分析，导出已禁用。');
  for (const name of ['difference', 'threshold']) {
    const button = element('claim-' + name);
    button.disabled = !hasWorlds;
    button.setAttribute('aria-pressed', String(name === selectedClaim));
    element('result-' + name).dataset.stale = String(stale);
  }
  for (const id of ['witness-min', 'witness-max', 'factor-plot']) element(id).dataset.stale = String(stale);
  element('calibration-off').setAttribute('aria-pressed', String(constraintEditors.length === 0));
  element('calibration-on').setAttribute('aria-pressed', String(matchesReference()));
}

function configureNumber(control, label, value, nonnegative = false) {
  control.type = 'number';
  control.step = 'any';
  control.required = true;
  control.min = String(nonnegative ? 0 : -MAX_ABSOLUTE_INPUT);
  control.max = String(MAX_ABSOLUTE_INPUT);
  control.value = String(value);
  control.setAttribute('aria-label', label);
  return control;
}

function numberEditor(label, value, field, nonnegative = false) {
  const control = configureNumber(node('input'), label, value, nonnegative);
  control.dataset.field = field;
  control.addEventListener('input', analyze);
  return control;
}

function readNumber(control, label, nonnegative = false) {
  const value = Number(control.value);
  if (!control.value.trim() || control.validity?.badInput || !Number.isFinite(value)
    || Math.abs(value) > MAX_ABSOLUTE_INPUT || (nonnegative && value < 0)) {
    control.setAttribute('aria-invalid', 'true');
    throw new Error(label + (nonnegative ? '须为非负有限数值' : '须为有限数值')
      + '，不能为空，绝对值不得超过 ' + MAX_ABSOLUTE_INPUT + '。');
  }
  return value;
}

function readBounds(editor, label) {
  const min = readNumber(editor.min, label + '下界');
  const max = readNumber(editor.max, label + '上界');
  if (min > max) {
    editor.min.setAttribute('aria-invalid', 'true');
    editor.max.setAttribute('aria-invalid', 'true');
    throw new Error(label + '下界不能大于上界。');
  }
  return { min, max };
}

function readDraft() {
  for (const control of element('workspace').querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid');
  element('threshold').removeAttribute('aria-invalid');
  const factors = factorEditors.map((factor) => ({ id: factor.id, ...readBounds(factor, '因子 ' + factor.id) }));
  const rows = rowEditors.map((row) => {
    if (!['A', 'B'].includes(row.group.value)) {
      row.group.setAttribute('aria-invalid', 'true');
      throw new Error('记录 ' + row.id + ' 的组别须为 A 或 B。');
    }
    return {
      id: row.id,
      group: row.group.value,
      value: readNumber(row.value, '记录 ' + row.id + ' 报告值'),
      uncertainty: readNumber(row.uncertainty, '记录 ' + row.id + ' 自由偏移半径', true),
      loadings: Object.fromEntries(factors.map((factor) => [factor.id,
        readNumber(row.loadings[factor.id], '记录 ' + row.id + ' 对 ' + factor.id + ' 的载荷')]))
    };
  });
  const constraints = constraintEditors.map((constraint) => ({
    id: constraint.id,
    coefficients: Object.fromEntries(factors.map((factor) => [factor.id,
      readNumber(constraint.coefficients[factor.id], '约束 ' + constraint.id + ' 对 ' + factor.id + ' 的系数')])),
    ...readBounds(constraint, '约束 ' + constraint.id)
  }));
  return { schemaVersion: 1, rows, factors, constraints, threshold: readNumber(element('threshold'), '阈值') };
}

function claimTitle(name, analysis) {
  return name === 'difference' ? 'A 组均值 > B 组均值'
    : 'A 组均值 > 阈值 ' + formatNumber(analysis.model.threshold);
}

function claimContent(name, analysis) {
  const claim = analysis.claims[name];
  if (!statusLabels[claim.status]) throw new Error('引擎返回了未知的结论状态。');
  const range = node('p', (name === 'difference' ? '联合差 A−B' : '阈值差 A−阈值')
    + ' 的允许区间：' + intervalText(claim.interval), 'result-range');
  if (claim.interval.exact) {
    range.title = '精确端点：' + rationalText(claim.interval.exact.min) + '，' + rationalText(claim.interval.exact.max);
  }
  const content = [node('h3', claimTitle(name, analysis)),
    node('p', statusLabels[claim.status], 'result-label'), range,
    node('p', '目标中的共享因子系数：' + analysis.model.factors.map((factor) => factor.id
      + ' × ' + formatNumber(claim.factorCoefficients[factor.id])).join(' + '), 'small-note')];
  if (name === 'difference' && analysis.groupMeanRanges) {
    content.push(node('p', 'A 的边际范围：' + intervalText(analysis.groupMeanRanges.A)
      + '；B 的边际范围：' + intervalText(analysis.groupMeanRanges.B)
      + '。边际范围仅作对照；联合差与见证必须共用同一对因子值。', 'small-note'));
  }
  return content;
}

function witnessContent(world, label, analysis) {
  const table = node('table', undefined, 'data-table');
  table.append(node('caption', '同一对共享因子值下，每条记录的允许偏移与实际值'));
  const heading = node('tr');
  for (const text of ['记录 ID', '组别', '报告值', '逐项偏移', '实际值']) {
    const cell = node('th', text);
    cell.scope = 'col';
    heading.append(cell);
  }
  const head = node('thead');
  head.append(heading);
  const body = node('tbody');
  for (const row of world.rows) {
    const entry = node('tr');
    for (const text of [row.id, row.group, formatNumber(row.value),
      formatNumber(row.error), formatNumber(row.actual)]) entry.append(node('td', text));
    body.append(entry);
  }
  table.append(head, body);
  const content = [node('h3', label + '世界 · ' + claimTitle(selectedClaim, analysis)),
    node('p', '目标差值：' + formatNumber(world.value, world.exactValue)),
    node('p', '共享因子取值：' + analysis.model.factors.map((factor) => factor.id
      + ' = ' + formatNumber(world.factorValues[factor.id])).join('；')),
    node('p', '组均值：A = ' + formatNumber(world.groupMeans.A) + '；B = ' + formatNumber(world.groupMeans.B))];
  if (world.exactValue) content.push(node('p', '目标差的精确值：' + rationalText(world.exactValue), 'small-note'));
  const wrap = node('div', undefined, 'table-wrap');
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', label + '世界的完整记录，窄屏可横向滚动');
  wrap.append(table);
  content.push(wrap);
  return content;
}

function renderWitnesses(analysis) {
  const claim = analysis.claims[selectedClaim];
  const minimum = witnessContent(claim.witnessMin, '最小', analysis);
  const maximum = witnessContent(claim.witnessMax, '最大', analysis);
  element('witness-min').replaceChildren(...minimum);
  element('witness-max').replaceChildren(...maximum);
}

function renderAnalysis(analysis) {
  if (analysis.status === 'infeasible') {
    for (const name of ['difference', 'threshold']) {
      element('result-' + name).replaceChildren(node('h3', claimTitle(name, analysis)),
        node('p', conflictMessage, 'result-label'),
        node('p', '没有可供检验的允许世界，不能把空集当作命题稳健成立。'));
    }
    for (const id of ['witness-min', 'witness-max']) {
      element(id).replaceChildren(node('h3', '没有可行见证'), node('p', conflictMessage + '。请核对因子边界与校准条带。'));
    }
  } else {
    const difference = claimContent('difference', analysis);
    const threshold = claimContent('threshold', analysis);
    renderWitnesses(analysis);
    element('result-difference').replaceChildren(...difference);
    element('result-threshold').replaceChildren(...threshold);
  }
  for (const name of ['difference', 'threshold']) {
    const status = analysis.claims?.[name].status ?? 'infeasible';
    element('result-' + name).dataset.state = status;
    element('result-' + name).dataset.status = status;
  }
  renderFactorRegion(element('factor-plot'), analysis, selectedClaim);
}

function analyze() {
  draftState = 'invalid';
  element('export-json').disabled = true;
  try {
    const analysis = compareFactorLedger(readDraft());
    renderAnalysis(analysis);
    lastAnalysis = analysis;
    draftState = analysis.status;
    setError(analysis.status === 'infeasible' ? conflictMessage + '。当前草稿已保留，导出已禁用。' : '');
  } catch (error) {
    setError('本次输入未应用：' + (error instanceof Error ? error.message : '模型无法完成分析。'));
  }
  syncState();
  return draftState === 'ready';
}

function appendCells(entry, controls) {
  for (const control of controls) {
    const cell = node('td');
    cell.append(control);
    entry.append(cell);
  }
}

function appendFactor(record) {
  const factor = { id: record.id, element: node('tr'),
    min: numberEditor('因子 ' + record.id + ' 下界', record.min, 'min'),
    max: numberEditor('因子 ' + record.id + ' 上界', record.max, 'max') };
  factor.element.dataset.factorId = record.id;
  const name = node('th', record.id);
  name.scope = 'row';
  factor.element.append(name);
  appendCells(factor.element, [factor.min, factor.max]);
  factorEditors.push(factor);
  element('factors-body').append(factor.element);
}

function appendRow(record) {
  const row = { id: record.id, element: node('tr'), group: node('select'),
    value: numberEditor('记录 ' + record.id + ' 报告值', record.value, 'value'),
    uncertainty: numberEditor('记录 ' + record.id + ' 自由偏移半径', record.uncertainty, 'uncertainty', true),
    loadings: Object.fromEntries(factorEditors.map((factor) => [factor.id,
      numberEditor('记录 ' + record.id + ' 对 ' + factor.id + ' 的载荷', record.loadings[factor.id] ?? 0, 'loading')])) };
  row.element.dataset.rowId = record.id;
  const name = node('th', record.id);
  name.scope = 'row';
  row.element.append(name);
  row.group.dataset.field = 'group';
  row.group.setAttribute('aria-label', '记录 ' + record.id + ' 组别');
  for (const group of ['A', 'B']) {
    const option = node('option', group + ' 组');
    option.value = group;
    row.group.append(option);
  }
  row.group.value = record.group;
  row.group.addEventListener('change', analyze);
  for (const factor of factorEditors) row.loadings[factor.id].dataset.factorId = factor.id;
  appendCells(row.element, [row.group, row.value, row.uncertainty, ...Object.values(row.loadings)]);
  const remove = node('button', '删除', 'remove-row');
  remove.type = 'button';
  remove.setAttribute('aria-label', '删除记录 ' + record.id);
  remove.addEventListener('click', (event) => {
    event.preventDefault();
    const index = rowEditors.indexOf(row);
    rowEditors.splice(index, 1);
    row.element.remove();
    analyze();
    (rowEditors[index]?.group ?? rowEditors[index - 1]?.group ?? element('add-row')).focus();
  });
  appendCells(row.element, [remove]);
  rowEditors.push(row);
  element('rows-body').append(row.element);
  return row;
}

function renderConstraintRows() {
  if (constraintEditors.length) {
    element('constraints-body').replaceChildren(...constraintEditors.map((constraint) => constraint.element));
    return;
  }
  const empty = node('tr');
  const message = node('td', '没有联合校准约束；可行域仅由两个因子的上下界限定。', 'small-note');
  message.colSpan = 6;
  empty.append(message);
  element('constraints-body').replaceChildren(empty);
}

function appendConstraint(record) {
  const constraint = { id: record.id, element: node('tr'),
    min: numberEditor('约束 ' + record.id + ' 下界', record.min, 'min'),
    max: numberEditor('约束 ' + record.id + ' 上界', record.max, 'max'),
    coefficients: Object.fromEntries(factorEditors.map((factor) => [factor.id,
      numberEditor('约束 ' + record.id + ' 对 ' + factor.id + ' 的系数', record.coefficients[factor.id] ?? 0, 'coefficient')])) };
  constraint.element.dataset.constraintId = record.id;
  const name = node('th', record.id);
  name.scope = 'row';
  constraint.element.append(name);
  for (const factor of factorEditors) constraint.coefficients[factor.id].dataset.factorId = factor.id;
  appendCells(constraint.element, [...Object.values(constraint.coefficients), constraint.min, constraint.max]);
  const remove = node('button', '删除', 'remove-row');
  remove.type = 'button';
  remove.setAttribute('aria-label', '删除校准约束 ' + record.id);
  remove.addEventListener('click', (event) => {
    event.preventDefault();
    const index = constraintEditors.indexOf(constraint);
    constraintEditors.splice(index, 1);
    renderConstraintRows();
    analyze();
    (constraintEditors[index]?.min ?? constraintEditors[index - 1]?.min ?? element('add-constraint')).focus();
  });
  appendCells(constraint.element, [remove]);
  constraintEditors.push(constraint);
  renderConstraintRows();
  return constraint;
}

function loadConstraints(records) {
  const copied = structuredClone(records);
  constraintEditors.length = 0;
  for (const record of copied) appendConstraint(record);
  renderConstraintRows();
}

function loadModel(source) {
  const model = structuredClone(source);
  rowEditors.length = 0;
  factorEditors.length = 0;
  element('rows-body').replaceChildren();
  element('factors-body').replaceChildren();
  for (const factor of model.factors) appendFactor(factor);
  for (const record of model.rows) appendRow(record);
  loadConstraints(model.constraints);
  configureNumber(element('threshold'), '比较阈值', model.threshold);
}

for (const id of ['add-row', 'add-constraint', 'calibration-on', 'calibration-off', 'export-json']) element(id).type = 'button';
element('export-json').disabled = true;
element('calibration-off').textContent = '预设：无联合约束';
element('calibration-on').textContent = '预设：参考约束';
element('calibration-off').title = '清空校准约束，仅保留两个因子的矩形边界。';
element('calibration-on').title = '加载一条参考校准约束的副本。';
element('model-note').textContent = modelNote;
element('source-state').setAttribute('role', 'status');
element('source-state').setAttribute('aria-live', 'polite');
element('error-message').setAttribute('role', 'alert');
if (element('add-factor')) {
  element('add-factor').type = 'button';
  element('add-factor').disabled = true;
  element('add-factor').textContent = '固定两个共享因子';
  element('add-factor').title = '此模型恰好使用两个共享因子；可编辑其边界与各行载荷。';
}

for (const name of ['difference', 'threshold']) {
  const button = element('claim-' + name);
  button.type = 'button';
  button.setAttribute('aria-controls', 'witness-min witness-max factor-plot');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    if (lastAnalysis?.status !== 'ready') return;
    selectedClaim = name;
    renderWitnesses(lastAnalysis);
    renderFactorRegion(element('factor-plot'), lastAnalysis, selectedClaim);
    syncState();
  });
}

element('threshold').addEventListener('input', analyze);
element('add-row').addEventListener('click', (event) => {
  event.preventDefault();
  if (rowEditors.length >= MAX_ROWS) return;
  let id;
  do { rowNumber += 1; id = 'row-' + rowNumber; } while (rowEditors.some((row) => row.id === id));
  const group = rowEditors.some((row) => row.group.value === 'B') ? 'A' : 'B';
  const row = appendRow({ id, group, value: 0, uncertainty: 0, loadings: {} });
  analyze();
  row.value.focus();
});

element('add-constraint').addEventListener('click', (event) => {
  event.preventDefault();
  if (constraintEditors.length >= MAX_CONSTRAINTS) return;
  let id;
  do { constraintNumber += 1; id = 'constraint-' + constraintNumber; } while (constraintEditors.some((constraint) => constraint.id === id));
  const factor = lastAnalysis?.model.factors[0] ?? defaultFactorLedger().factors[0];
  const constraint = appendConstraint({ id, coefficients: { [factor.id]: 1 }, min: factor.min, max: factor.max });
  analyze();
  constraint.coefficients[factor.id].focus();
});

for (const enabled of [false, true]) {
  element(enabled ? 'calibration-on' : 'calibration-off').addEventListener('click', (event) => {
    event.preventDefault();
    loadConstraints(enabled ? referenceConstraints : []);
    analyze();
  });
}

element('export-json').addEventListener('click', (event) => {
  event.preventDefault();
  if (draftState !== 'ready' || !analyze()) return;
  try {
    const claim = lastAnalysis.claims[selectedClaim];
    const testimony = structuredClone({
      format: 'everone-factorledger-evidence', schemaVersion: 1, source: sourceStatement,
      selectedClaim, model: lastAnalysis.model, claims: lastAnalysis.claims,
      factors: lastAnalysis.model.factors,
      witness: { claim: selectedClaim, min: claim.witnessMin, max: claim.witnessMax },
      factorRegion: lastAnalysis.factorRegion, groupMeanRanges: lastAnalysis.groupMeanRanges,
      numberSemantics: lastAnalysis.numberSemantics, modelNote
    });
    const json = JSON.stringify(testimony, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const link = node('a');
    link.href = url;
    link.download = 'factor-ledger-evidence.json';
    link.hidden = true;
    try { document.body.append(link); link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  } catch (error) {
    setError('JSON 证词导出失败：' + (error instanceof Error ? error.message : '浏览器未能创建文件。'));
  }
});

try {
  const initial = structuredClone(defaultFactorLedger());
  referenceConstraints = structuredClone(initial.constraints.slice(0, 1));
  loadModel(initial);
  element('workspace').hidden = false;
  analyze();
} catch (error) {
  for (const id of ['result-difference', 'result-threshold', 'witness-min', 'witness-max']) {
    element(id).replaceChildren(node('p', '初始化未完成，尚无有效分析。'));
  }
  setError('初始化未完成：' + (error instanceof Error ? error.message : '无法读取默认模型。'));
  syncState();
}
