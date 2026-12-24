import { analyzePassage } from './engine.mjs';

const form = document.querySelector('#handoff-form');
const recordA = document.querySelector('#record-a');
const recordB = document.querySelector('#record-b');
const profile = document.querySelector('#profile');
const repairMode = document.querySelector('#repair-mode');
const exportButton = document.querySelector('#export-button');
const message = document.querySelector('#message');
const passageStrip = document.querySelector('#passage-strip');
const collisionCard = document.querySelector('#collision-card');
const comparisonCard = document.querySelector('#comparison-card');
const codepointPanel = document.querySelector('#codepoint-panel');
const stageLog = document.querySelector('#stage-log');
const receiptSearchNote = document.querySelector('#receipt-search-note');
const resultTag = document.querySelector('.result-tag');
const defaults = { a: 'gödel', b: 'godél', profile: 'mark-strip', repairMode: 'widen' };
let appliedInput = { ...defaults };
let appliedResult = analyzePassage(appliedInput);
let dirty = false;

function pointText(points) {
  return points.map(({ character, codePoint }) => (character === ' ' ? 'SPACE' : character) + ' ' + codePoint).join(' · ');
}

function setValues(container, values) {
  container.querySelectorAll('.stage-record code').forEach((code, index) => {
    code.textContent = values[index === 0 ? 'a' : 'b'];
  });
}

function render(result, input) {
  const [transfer, final] = [result.stages.at(-1), result.repair.downstreamValue];
  const stages = [...passageStrip.querySelectorAll('.passage-stage')];
  setValues(stages[0], result.original);
  setValues(stages[1], transfer.value);
  setValues(stages[2], input.repairMode === 'carry-original' ? result.repair.sourceCopies : final);
  receiptSearchNote.textContent = input.repairMode === 'carry-original'
    ? '附带的 search key：' + result.repair.searchKey.a + ' / ' + result.repair.searchKey.b
    : '回执字段：' + final.a + ' / ' + final.b;
  stages[1].querySelector('small').textContent = result.collision.sameAtStage === 'source'
    ? '输入前已经相同'
    : result.collision.sameAtStage
    ? '首次相同值：' + result.collision.sameValue
    : '当前路径没有相同字段';
  stages[2].querySelector('small').textContent = input.repairMode === 'carry-original'
    ? '原文由源重新携带，search key 单独保留'
    : '扩大接收范围，已丢差异不会回来';
  for (const key of ['a', 'b']) {
    const values = codepointPanel.querySelector('[data-record="' + key + '"]').querySelectorAll('dd');
    values[0].textContent = result.original[key];
    values[1].textContent = pointText(result.codePoints[key]);
    values[2].textContent = transfer.value[key];
  }
  const sourceStep = document.createElement('li');
  const sourceHeading = document.createElement('strong');
  sourceHeading.textContent = '00 · 输入源文本';
  const sourcePairs = document.createElement('div');
  for (const key of ['a', 'b']) {
    const item = document.createElement('p');
    item.textContent = key.toUpperCase() + ' · “' + result.original[key] + '” · 码位：' + pointText(result.codePoints[key]) + ' · 删除码位：无';
    sourcePairs.append(item);
  }
  sourceStep.append(sourceHeading, sourcePairs);
  stageLog.replaceChildren(sourceStep, ...result.stages.map((stage, index) => {
    const entry = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = String(index + 1).padStart(2, '0') + ' · ' + stage.label;
    const pairs = document.createElement('div');
    for (const key of ['a', 'b']) {
      const item = document.createElement('p');
      const removed = stage.removedCodePoints[key].map(({ codePoint }) => codePoint).join(' · ') || '无';
      item.textContent = key.toUpperCase() + ' · “' + stage.value[key] + '” · 当前码位：' + pointText(stage.codePoints[key]) + ' · 移除码位：' + removed;
      pairs.append(item);
    }
    entry.append(heading, pairs);
    return entry;
  }));
  collisionCard.querySelector('h3').textContent = result.collision.sameAtStage === 'source'
    ? '源文本起点就已经相同'
    : result.collision.sameAtStage
    ? '首次相同站点：' + result.stages.find(({ id }) => id === result.collision.sameAtStage).label
    : '当前路径没有字段碰撞';
  collisionCard.querySelector('p').textContent = result.collision.sameValue === null
    ? '两个最终字段仍不同；当前规则没有让它们变成相同值。'
    : result.collision.sameAtStage === 'source'
      ? '两项输入一开始就是同一个字符串；后续相等不应归因于变换。'
      : input.profile === 'nfc-control'
      ? '两个码位序列是规范等价文本；NFC 将它们规范组合。这里只统一编码形式，不表示删掉名字信息、判断同一身份或真实记录合并。'
      : '两个合成源字符串在本路径都变成「' + result.collision.sameValue + '」。字段碰撞不是身份判断，也不表示记录合并。';
  comparisonCard.querySelector('h3').textContent = result.repair.mode === 'carry-original'
    ? '原文随行，才有可分开的回执'
    : '扩大接收范围，不能补回原文';
  const summaries = comparisonCard.querySelectorAll('.mode-comparison span');
  summaries[0].textContent = result.repair.mode === 'widen'
    ? '下游只见最终字段，不足以恢复上游丢失的区别。'
    : '只依据中转字段时，搜索键仍可能一样。';
  summaries[1].textContent = result.repair.mode === 'carry-original'
    ? '从源重新携带的两个原文仍然有区别。'
    : '重新从源携带原文才保有两种形式；本次并未携带。';
  resultTag.textContent = '当前已应用：' + input.profile + ' · ' + input.repairMode;
  message.textContent = result.repair.explanation + ' 只描述当前合成文本路径，不推断真实身份。';
  exportButton.disabled = dirty;
}

function currentInput() {
  return { a: recordA.value, b: recordB.value, profile: profile.value, repairMode: repairMode.value };
}

function markDraft() {
  dirty = true;
  exportButton.disabled = true;
  message.textContent = '有未应用草稿；当前三站、碰撞结论与导出证书保持上一份有效结果，直到选择“应用交接”。';
}

function applyDraft() {
  try {
    const nextInput = currentInput();
    const nextResult = analyzePassage(nextInput);
    appliedInput = nextInput;
    appliedResult = nextResult;
    dirty = false;
    render(nextResult, nextInput);
    message.textContent = '已应用这次合成交接。字段变化仅说明此变换下的字符串，不代表真实个人或记录的合并。';
  } catch (error) {
    dirty = true;
    exportButton.disabled = true;
    message.textContent = error.message + '；保留上一份有效结果，不导出未验证草稿。';
  }
}

form.addEventListener('input', markDraft);
form.addEventListener('change', markDraft);
form.addEventListener('submit', (event) => { event.preventDefault(); applyDraft(); });

for (const button of document.querySelectorAll('[data-example]')) {
  button.addEventListener('click', () => {
    const canonical = button.dataset.example === 'canonical';
    recordA.value = canonical ? 'José' : defaults.a;
    recordB.value = canonical ? 'Jose\u0301' : defaults.b;
    profile.value = canonical ? 'nfc-control' : 'mark-strip';
    repairMode.value = 'widen';
    markDraft();
  });
}

exportButton.addEventListener('click', () => {
  if (dirty) return;
  const certificate = {
    work: '留名 / Name Passage',
    input: { ...appliedInput },
    result: appliedResult,
    boundary: 'Synthetic string transformation only; equal fields do not prove a record or identity merge.'
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'name-passage-certificate.json';
  link.click();
  URL.revokeObjectURL(url);
});

render(appliedResult, appliedInput);
