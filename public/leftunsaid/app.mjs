import { cellIds, createExample, validateCase, addAnnouncement } from './engine.mjs';

const element = (id) => document.getElementById(id);
const formatCount = (value) => value.toLocaleString('zh-CN');
const descriptions = new Map(cellIds.map((id) => {
  const [group, support, channel] = id.split('_');
  return [id, (group === 'a' ? 'A 点' : 'B 点') + ' · ' + (support === 'yes' ? '需支持' : '不需支持') + ' · ' + channel.toUpperCase()];
}));
const supportTerms = (group) => cellIds.filter((id) => id.includes('_yes_') && (!group || id.startsWith(group + '_')))
  .map((cell) => ({ cell, coefficient: 1 }));
const catalog = [
  { id: 'b-support', label: 'B 点需支持人数', terms: supportTerms('b'), value: 5 },
  { id: 'a-total', label: 'A 点总人数', terms: cellIds.filter((id) => id.startsWith('a_')).map((cell) => ({ cell, coefficient: 1 })), value: 6 },
  { id: 'x-support', label: 'X 类需支持人数', terms: cellIds.filter((id) => id.includes('_yes_') && id.endsWith('_x')).map((cell) => ({ cell, coefficient: 1 })), value: 4 },
  { id: 'b-x-support', label: 'B 点 X 类需支持人数', terms: [{ cell: 'b_yes_x', coefficient: 1 }], value: 3 }
];
let current = createExample('seed');
let baseCount = current.announcements.length;
let busy = false;
let worker = null;
let timeout = null;
let generation = 0;
let draftNumber = 1;

function node(name, text, className) {
  const result = document.createElement(name);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function notify(text) { element('notice').textContent = text; }
function expression(terms) {
  return terms.map(({ cell, coefficient }) => (coefficient === 1 ? '' : coefficient + ' × ') + descriptions.get(cell)).join(' + ');
}

function syncControls() {
  element('undo').disabled = busy || current.announcements.length <= baseCount;
  element('compose-add').disabled = busy || current.announcements.length >= 16;
  for (const button of element('catalog-buttons').querySelectorAll('button')) {
    button.disabled = busy || current.announcements.length >= 16 || current.announcements.some(({ id }) => id === button.dataset.id);
  }
}

function renderAnnouncements() {
  element('announcement-count').textContent = current.announcements.length + ' 张';
  element('target-label').textContent = current.target.label;
  element('announcement-stack').replaceChildren(...current.announcements.map((announcement, index) => {
    const card = node('article', undefined, 'announcement-card');
    const description = node('div');
    description.append(node('strong', announcement.label + ' = ' + announcement.value + ' 人'),
      node('small', expression(announcement.terms)), node('small', index < baseCount ? '案例既有公告' : '本页试叠草稿'));
    card.append(description); return card;
  }));
  if (!current.announcements.length) element('announcement-stack').append(node('p', '没有公告约束；只有总人数为 12 的模型前提。', 'small-note'));
  syncControls();
}

function populationCard(population, index, analysis) {
  const card = node('article', undefined, 'population-card');
  const targetValue = current.target.terms.reduce((total, term) => total + population[term.cell] * term.coefficient, 0);
  card.append(node('h4', (analysis.unique ? '相容分配 ' : index === 0 ? '目标最小的世界 ' : '目标最大的世界 ') + (index + 1) + ' · 目标 = ' + targetValue));
  const table = node('table');
  const caption = node('caption', '12 个虚构记录的八格分配'); caption.className = 'sr-only';
  const head = node('thead'); const heading = node('tr');
  for (const text of ['属性格子', '人数']) { const cell = node('th', text); cell.scope = 'col'; heading.append(cell); }
  head.append(heading); const body = node('tbody');
  for (const id of cellIds) {
    const row = node('tr'); const name = node('td', descriptions.get(id));
    const value = node('td', String(population[id]));
    if (current.target.terms.some((term) => term.cell === id)) value.className = 'target-cell';
    row.append(name, value); body.append(row);
  }
  table.append(caption, head, body); card.append(table); return card;
}

function renderAnalysis(analysis, witness) {
  element('compatible-count').textContent = formatCount(analysis.compatibleCount);
  element('target-range').textContent = !analysis.compatibleCount ? '无相容分配'
    : analysis.unique ? String(analysis.minTarget) + ' 人' : analysis.minTarget + '—' + analysis.maxTarget + ' 人';
  element('target-state').textContent = !analysis.compatibleCount ? '公告互相矛盾；这不是目标被识别。'
    : analysis.unique ? '仅在给定有限模型和公告下唯一确定，不是现实个体识别结论。'
      : analysis.targetValues.length + ' 个可能目标值；范围中并非每个整数都一定可行，详见下方。';
  const proof = element('lock-proof'); proof.replaceChildren(); proof.className = 'lock-proof';
  if (!analysis.compatibleCount) {
    proof.classList.add('incompatible');
    proof.append(node('p', '没有任何十二人分配能同时满足这些公告。请撤回最后一张草稿或检查模型；不能从空集宣称目标只有一个值。'));
  } else if (analysis.unique) {
    proof.classList.add('locked');
    const ids = witness?.proof?.announcementIds || [];
    proof.append(node('p', '唯一目标值的一个不可再逐项删减的公告集合：' + (ids.length
      ? ids.map((id) => current.announcements.find((entry) => entry.id === id)?.label || id).join('；') : '仅模型前提') + '。'),
      node('p', '它是有限枚举给出的约束见证，不保证最少公告数，也不表示每张公告单独披露目标。'));
  } else {
    proof.append(node('p', '当前允许的目标值：' + analysis.targetValues.map(({ value }) => value).join('、') + '。下方两份人口都满足每一张公告，却给出不同目标值。'));
  }
  element('counterexamples').replaceChildren(...analysis.examples.map((population, index) => populationCard(population, index, analysis)));
  element('counterexample-note').textContent = !analysis.compatibleCount ? '没有相容的世界，不显示替代人口。'
    : analysis.unique ? '人口分配仍可能不同，但目标值已不能不同。' : '两份见证的目标值不同，不是随机抽样。';
  notify('已完整枚举 ' + formatCount(50388) + ' 种总和为 12 的八格分配；保留 '
    + formatCount(analysis.compatibleCount) + ' 种。分配计数不是概率，也不按现实人口可能性加权。');
}

function compute() {
  generation += 1;
  const request = generation;
  if (worker) worker.terminate();
  clearTimeout(timeout);
  busy = true; renderAnnouncements();
  element('target-range').textContent = '正在枚举';
  element('target-state').textContent = '旧结果已清除，等待本次完整相容集。';
  element('compatible-count').textContent = '—';
  element('lock-proof').replaceChildren(); element('counterexamples').replaceChildren();
  element('counterexample-note').textContent = '计算本次约束后再显示见证。';
  notify('在独立线程中完整枚举。页面不会上传或保存资料。');
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  function finish() { clearTimeout(timeout); worker?.terminate(); worker = null; busy = false; syncControls(); }
  worker.onmessage = (event) => {
    if (request !== generation) return;
    finish();
    if (event.data.ok) renderAnalysis(event.data.analysis, event.data.witness);
    else {
      element('target-range').textContent = '未完成计算';
      notify('计算未完成：' + event.data.error + '。保留公告输入，不用旧结果代替。');
    }
  };
  worker.onerror = () => {
    if (request !== generation) return;
    finish(); element('target-range').textContent = '计算出错';
    notify('计算线程未能完成。公告仍保留，但本页没有可用结论。');
  };
  timeout = setTimeout(() => {
    if (request !== generation) return;
    finish(); element('target-range').textContent = '超时，未给结论';
    notify('本次计算超过 8 秒，已停止；没有把未完成搜索称为无解。请减少公告或换案例。');
  }, 8000);
  worker.postMessage(current);
}

function replaceCase(source, fixedCount) {
  const candidate = validateCase(source);
  if (!Number.isInteger(fixedCount) || fixedCount < 0 || fixedCount > candidate.announcements.length) throw new Error('既有公告数量不符合模型。');
  current = candidate; baseCount = fixedCount; compute();
}

function append(announcement) {
  try { const candidate = addAnnouncement(current, announcement); replaceCase(candidate, baseCount); }
  catch (error) { notify('未加入草稿：' + error.message); }
}

for (const announcement of catalog) {
  const button = node('button', announcement.label + ' = ' + announcement.value + ' 人');
  button.type = 'button'; button.dataset.id = announcement.id;
  button.append(node('small', '加入本页约束 · 查看组合后果'));
  button.addEventListener('click', () => append(announcement)); element('catalog-buttons').append(button);
}
for (const id of cellIds) {
  const label = node('label'); const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.value = id;
  label.append(checkbox, node('span', descriptions.get(id))); element('compose-cells').append(label);
}
element('compose-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const terms = [...element('compose-cells').querySelectorAll('input:checked')].map((checkbox) => ({ cell: checkbox.value, coefficient: 1 }));
  let id;
  do { id = 'draft-' + draftNumber; draftNumber += 1; } while (current.announcements.some((entry) => entry.id === id));
  append({ id, label: element('compose-label').value, terms, value: Number(element('compose-value').value) });
});
element('undo').addEventListener('click', () => {
  if (busy || current.announcements.length <= baseCount) return;
  replaceCase({ ...current, announcements: current.announcements.slice(0, -1) }, baseCount);
});
element('case-picker').addEventListener('change', (event) => {
  const next = createExample(event.target.value);
  replaceCase(next, createExample('seed').announcements.length);
});
element('export').addEventListener('click', () => {
  const output = { format: 'everone-leftunsaid', version: 1, fixedAnnouncementCount: baseCount, case: validateCase(current) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
  const link = node('a'); link.href = url; link.download = 'left-unsaid-case.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('已导出独立模型文件；只有约束输入，没有个人记录，也没有安全认证。');
});
element('import').addEventListener('change', async (event) => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > 64000) throw new Error('文件大于 64 KB。');
    const input = JSON.parse(await file.text());
    if (input?.format !== 'everone-leftunsaid' || input.version !== 1) throw new Error('不是版本 1 的余白模型文件。');
    replaceCase(input.case, input.fixedAnnouncementCount);
  } catch (error) { notify('导入失败，原模型不变：' + error.message); }
  event.target.value = '';
});

compute();
