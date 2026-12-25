import { compareLedger, defaultLedger } from './engine.mjs';

const element = (id) => document.getElementById(id);
const sourceStatement = '合成数据/用户假设，不是实际测量认证。';
const modelNote = '每条记录的实际值 = 报告值 + 该条自由有界偏移 + 共享校准偏移；所有记录使用同一个共享偏移。逐项偏移没有分布，也不称为统计独立。区间端点是用户声明的有界误差模型内的允许值，不是置信区间（CI）、概率或真实传感器认证。按组单独画的边际范围再相减，可能让同一共享 offset 同时取两个值，产生不可达的假歧义；联合差必须使用同一个 offset。边际区间差只是松界，端点不一定可达；联合极值见证才给出一份同时满足模型的世界。判断使用严格大于，等于边界不算成立；状态采用引擎的十进制有理数判断，不按显示值重新判定。';
const statusLabels = {
  robust: '稳健成立：在所有允许世界中均成立',
  contradicted: '必不成立：在所有允许世界中均不成立',
  ambiguous: '尚不确定：允许世界中既可成立，也可不成立'
};
const rowEditors = [];
let rowNumber = 0;
let lastAnalysis = null;
let selectedClaim = 'difference';
let draftValid = false;

function node(tag, text, className) {
  const created = document.createElement(tag);
  if (text !== undefined) created.textContent = String(text);
  if (className) created.className = className;
  return created;
}

function rationalText(exact) {
  return exact ? String(exact.numerator) + '/' + String(exact.denominator) : '';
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

function syncState() {
  element('export-json').disabled = !draftValid || !lastAnalysis;
  element('workspace').dataset.stale = String(!draftValid && lastAnalysis !== null);
  element('source-state').dataset.state = draftValid ? 'ready' : 'invalid';
  element('source-state').textContent = sourceStatement + (draftValid
    ? '当前完整输入已分析。'
    : lastAnalysis ? '当前草稿无效；下方保留上一次有效分析与见证，不代表当前草稿。导出已禁用。'
      : '尚无有效分析，导出已禁用。');
  for (const name of ['difference', 'threshold']) {
    const button = element('claim-' + name);
    button.disabled = !lastAnalysis;
    button.setAttribute('aria-pressed', String(name === selectedClaim));
    element('result-' + name).dataset.stale = String(!draftValid && lastAnalysis !== null);
  }
}

function configureNumber(control, label, value, minimum) {
  control.type = 'number';
  control.step = 'any';
  control.required = true;
  control.value = String(value);
  control.setAttribute('aria-label', label);
  if (minimum !== undefined) control.min = String(minimum);
}

function readNumber(control, label, nonnegative = false) {
  const value = Number(control.value);
  if (!control.value.trim() || control.validity?.badInput || !Number.isFinite(value)
    || (nonnegative && value < 0)) {
    control.setAttribute('aria-invalid', 'true');
    throw new Error(label + (nonnegative ? '须为大于等于零的有限数值。' : '须为有限数值，不能为空。'));
  }
  return value;
}

function readDraft() {
  const controls = [element('threshold'), element('shared-min'), element('shared-max'),
    ...rowEditors.flatMap((row) => [row.group, row.value, row.uncertainty])];
  for (const control of controls) control.removeAttribute('aria-invalid');
  const rows = rowEditors.map((row, index) => {
    if (!['A', 'B'].includes(row.group.value)) {
      row.group.setAttribute('aria-invalid', 'true');
      throw new Error('第 ' + (index + 1) + ' 行组别须为 A 或 B。');
    }
    return {
      id: row.id,
      group: row.group.value,
      value: readNumber(row.value, '第 ' + (index + 1) + ' 行报告值'),
      uncertainty: readNumber(row.uncertainty, '第 ' + (index + 1) + ' 行误差界', true)
    };
  });
  const sharedOffset = {
    min: readNumber(element('shared-min'), '共享校准下界'),
    max: readNumber(element('shared-max'), '共享校准上界')
  };
  if (sharedOffset.min > sharedOffset.max) {
    element('shared-min').setAttribute('aria-invalid', 'true');
    element('shared-max').setAttribute('aria-invalid', 'true');
    throw new Error('共享校准下界不能大于上界。');
  }
  const threshold = readNumber(element('threshold'), '阈值');
  if (!rows.some((row) => row.group === 'A') || !rows.some((row) => row.group === 'B')) {
    throw new Error('A、B 两组都须至少保留一条记录，才能定义组均值。');
  }
  return { schemaVersion: 1, rows, sharedOffset, threshold };
}

function claimTitle(name, analysis) {
  return name === 'difference' ? 'A 组均值 > B 组均值'
    : 'A 组均值 > 阈值 ' + formatNumber(analysis.model.threshold);
}

function claimContent(name, analysis) {
  const claim = analysis.claims[name];
  if (!statusLabels[claim.status]) throw new Error('引擎返回了未知的结论状态。');
  const range = node('p', (name === 'difference' ? '联合差 A−B' : '阈值差 A−阈值')
    + ' 的允许区间：' + intervalText(claim.interval), 'claim-interval');
  if (claim.interval.exact) {
    range.title = '精确端点：' + rationalText(claim.interval.exact.min)
      + '，' + rationalText(claim.interval.exact.max);
  }
  const content = [node('h3', claimTitle(name, analysis)), range,
    node('p', statusLabels[claim.status], 'claim-status')];
  if (name === 'difference' && analysis.groupMeanRanges && analysis.naiveDifference) {
    const attainable = analysis.naiveDifference.attainable;
    const description = attainable === true ? '共享漂移已固定，边际差与联合差一致。'
      : attainable === false ? '端点非可达共同世界；它可能将同一个共享偏移同时取成两个值。'
        : '边际区间差只是松界，未提供世界见证。';
    const label = attainable === false ? '忽略共享依赖的区间差（仅松界，非可达见证）' : '边际区间差';
    const note = node('p', undefined, 'small-note');
    const detail = node('small', 'A 的边际范围：' + intervalText(analysis.groupMeanRanges.A)
      + '；B 的边际范围：' + intervalText(analysis.groupMeanRanges.B)
      + '。' + label + '：' + intervalText(analysis.naiveDifference) + '。' + description);
    detail.style.color = 'var(--muted, #59636a)';
    note.append(detail);
    content.push(note);
  }
  return content;
}

function witnessContent(world, label, analysis) {
  const value = node('p', '目标差值（value）：' + formatNumber(world.value, world.exactValue));
  if (world.exactValue) value.title = '精确值：' + rationalText(world.exactValue);
  const table = node('table', undefined, 'data-table');
  table.append(node('caption', '此世界每条记录的偏移与实际值'));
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
    for (const text of [row.id, row.group, formatNumber(row.reported),
      formatNumber(row.error), formatNumber(row.actual)]) entry.append(node('td', text));
    body.append(entry);
  }
  table.append(head, body);
  return [node('h3', label + '世界 · ' + claimTitle(selectedClaim, analysis)), value,
    node('p', '共享校准偏移（sharedOffset）：' + formatNumber(world.sharedOffset)),
    node('p', '组均值（groupMeans）：A = ' + formatNumber(world.groupMeans.A)
      + '；B = ' + formatNumber(world.groupMeans.B)), table];
}

function prepareWitnesses(analysis) {
  const claim = analysis.claims[selectedClaim];
  return {
    min: witnessContent(claim.witnessMin, '最小', analysis),
    max: witnessContent(claim.witnessMax, '最大', analysis)
  };
}

function renderWitnesses(content) {
  element('witness-min').replaceChildren(...content.min);
  element('witness-max').replaceChildren(...content.max);
}

function analyze() {
  draftValid = false;
  element('export-json').disabled = true;
  try {
    const analysis = compareLedger(readDraft());
    const difference = claimContent('difference', analysis);
    const threshold = claimContent('threshold', analysis);
    const witnesses = prepareWitnesses(analysis);
    element('result-difference').replaceChildren(...difference);
    element('result-threshold').replaceChildren(...threshold);
    element('result-difference').dataset.status = analysis.claims.difference.status;
    element('result-threshold').dataset.status = analysis.claims.threshold.status;
    renderWitnesses(witnesses);
    lastAnalysis = analysis;
    draftValid = true;
    setError('');
  } catch (error) {
    setError('本次输入未应用：' + (error instanceof Error ? error.message : '模型无法完成分析。'));
  }
  syncState();
  return draftValid;
}

function appendRow(record) {
  const row = { id: record.id, element: node('tr'), group: node('select'),
    value: node('input'), uncertainty: node('input') };
  row.element.dataset.rowId = record.id;
  row.group.dataset.field = 'group';
  row.group.setAttribute('aria-label', '记录 ' + record.id + ' 组别');
  for (const group of ['A', 'B']) {
    const option = node('option', group + ' 组');
    option.value = group;
    row.group.append(option);
  }
  row.group.value = record.group;
  configureNumber(row.value, '记录 ' + record.id + ' 报告值', record.value);
  configureNumber(row.uncertainty, '记录 ' + record.id + ' 误差界（±）', record.uncertainty, 0);
  row.value.dataset.field = 'value';
  row.uncertainty.dataset.field = 'uncertainty';
  for (const control of [row.group, row.value, row.uncertainty]) {
    const cell = node('td');
    cell.append(control);
    row.element.append(cell);
    control.addEventListener(control === row.group ? 'change' : 'input', analyze);
  }
  const remove = node('button', '删除');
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
  const action = node('td');
  action.append(remove);
  row.element.append(action);
  rowEditors.push(row);
  element('rows-body').append(row.element);
  return row;
}

element('add-row').type = 'button';
element('export-json').type = 'button';
element('export-json').disabled = true;
element('model-note').textContent = modelNote;
element('source-state').setAttribute('role', 'status');
element('error-message').setAttribute('role', 'alert');
for (const name of ['difference', 'threshold']) {
  const button = element('claim-' + name);
  button.type = 'button';
  button.textContent = name === 'difference' ? '查看组间差见证' : '查看阈值差见证';
  button.setAttribute('aria-controls', 'witness-min witness-max');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    if (!lastAnalysis) return;
    selectedClaim = name;
    renderWitnesses(prepareWitnesses(lastAnalysis));
    syncState();
  });
}

element('add-row').addEventListener('click', (event) => {
  event.preventDefault();
  let id;
  do { rowNumber += 1; id = 'row-' + rowNumber; } while (rowEditors.some((row) => row.id === id));
  const row = appendRow({ id, group: 'A', value: 0, uncertainty: 0 });
  analyze();
  row.value.focus();
});

element('export-json').addEventListener('click', (event) => {
  event.preventDefault();
  if (!draftValid || !lastAnalysis || !analyze()) return;
  try {
    const testimony = {
      format: 'everone-boundaryledger-evidence', schemaVersion: 1, source: sourceStatement,
      selectedClaim, model: lastAnalysis.model, claims: lastAnalysis.claims,
      groupMeanRanges: lastAnalysis.groupMeanRanges, naiveDifference: lastAnalysis.naiveDifference,
      modelNote
    };
    const json = JSON.stringify(testimony, (_key, value) => typeof value === 'bigint' ? String(value) : value, 2);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
    const link = node('a');
    link.href = url;
    link.download = 'boundary-ledger-evidence.json';
    link.hidden = true;
    try { document.body.append(link); link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  } catch (error) {
    setError('JSON 证词导出失败：' + (error instanceof Error ? error.message : '浏览器未能创建文件。'));
  }
});

try {
  const initial = defaultLedger();
  element('rows-body').replaceChildren();
  for (const record of initial.rows) appendRow(record);
  configureNumber(element('threshold'), '比较阈值', initial.threshold);
  configureNumber(element('shared-min'), '共享校准下界', initial.sharedOffset.min);
  configureNumber(element('shared-max'), '共享校准上界', initial.sharedOffset.max);
  for (const id of ['threshold', 'shared-min', 'shared-max']) element(id).addEventListener('input', analyze);
  element('workspace').hidden = false;
  analyze();
} catch (error) {
  setError('初始化未完成：' + (error instanceof Error ? error.message : '无法读取默认模型。'));
  syncState();
}
