import { analyzePassage } from './engine.mjs';
import { createHandoffPacket } from './transport.mjs';

const form = document.querySelector('#handoff-form');
const recordA = document.querySelector('#record-a');
const recordB = document.querySelector('#record-b');
const profile = document.querySelector('#profile');
const repairMode = document.querySelector('#repair-mode');
const exportButton = document.querySelector('#export-button');
const packetExportButton = document.querySelector('#packet-export-button');
const packetPreview = document.querySelector('#packet-preview');
const packetModeNote = document.querySelector('#packet-mode-note');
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
    ? '源文本副本与搜索键分开交接'
    : '接收端只得到已经变换的字段';
  const summaries = comparisonCard.querySelectorAll('.mode-comparison span');
  summaries[0].textContent = '只交接最终字段；扩大接收范围不会额外提供任何源文本。最终字段相同，也无法判断源文本原来是否相同。';
  summaries[1].textContent = result.repair.mode === 'carry-original'
    ? (result.original.a === result.original.b ? '源文本副本随行；这次两个源文本本来相同，不制造区别。' : '源文本副本随行；两份原始码位序列可以分别读取。规范等价不等同于语义不同。')
    : '此模式才从源重新发送完整文本；本次未携带原文。';
  const packet = createHandoffPacket(input);
  packetPreview.textContent = JSON.stringify(packet, null, 2);
  packetModeNote.textContent = input.repairMode === 'carry-original'
    ? '本次发送：2 个搜索键 + 2 个原文副本。字段一致性可复算，来源真实性不能据此认证。'
    : '本次发送：2 个搜索键，没有原文。完整证书不属于交接包，接收页不会读取它。';
  resultTag.textContent = '当前已应用：' + input.profile + ' · ' + input.repairMode;
  message.textContent = result.repair.explanation + ' 只描述当前合成文本路径，不推断真实身份。';
  exportButton.disabled = dirty;
  packetExportButton.disabled = dirty;
}

function currentInput() {
  return { a: recordA.value, b: recordB.value, profile: profile.value, repairMode: repairMode.value };
}

function markDraft() {
  dirty = true;
  exportButton.disabled = true;
  packetExportButton.disabled = true;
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
    packetExportButton.disabled = true;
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

function downloadJson(value, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

packetExportButton.addEventListener('click', () => {
  if (dirty) return;
  downloadJson(createHandoffPacket(appliedInput), 'name-passage-handoff-' + (appliedInput.repairMode === 'carry-original' ? 'with-original' : 'keys-only') + '.json');
});

exportButton.addEventListener('click', () => {
  if (dirty) return;
  const certificate = {
    work: '留名 / Name Passage',
    input: { ...appliedInput },
    result: appliedResult,
    boundary: 'Synthetic string transformation only; equal fields do not prove a record or identity merge.'
  };
  downloadJson(certificate, 'name-passage-certificate.json');
});

render(appliedResult, appliedInput);
