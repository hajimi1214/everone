import { createDefaultDraft, moveVoice, validateDraft, VOICE_IDS } from './engine.mjs';

const subjectInput = document.getElementById('subject');
const voiceContainer = document.getElementById('voice-cards');
const pairedLabels = document.getElementById('paired-labels');
const status = document.getElementById('status');
const draftInput = document.getElementById('draft-file');
const saveButton = document.getElementById('save-button');

function makeExampleDraft() {
  const example = createDefaultDraft();
  example.subject = '一只没有把手的蓝色杯子';
  example.statements = [
    { voice: '甲', text: '蓝釉在窗边才显出细小的波纹。' },
    { voice: '乙', text: '拇指在原本该握住的地方停了一下。' },
    { voice: '丙', text: '它现在盛着一枚找不到门的钥匙。' }
  ];
  return example;
}

let draft = makeExampleDraft();
const composingInputs = new Set();
const labelPanels = ['次序 A · 起点', '次序 B · 另一次排列'].map(label => {
  const panel = document.createElement('article');
  panel.className = 'label-version';
  const title = document.createElement('h3');
  title.textContent = label;
  const subject = document.createElement('h4');
  subject.className = 'label-subject';
  const list = document.createElement('ol');
  panel.append(title, subject, list);
  return { panel, subject, list };
});
const moveBoard = document.createElement('div');
moveBoard.className = 'move-board';
pairedLabels.append(...labelPanels.map(({ panel }) => panel), moveBoard);

function updateExportState() {
  saveButton.disabled = true;
  if (composingInputs.size > 0) {
    status.textContent = '正在组合输入；完成后再检查 Unicode 码点长度。';
    return false;
  }
  try {
    validateDraft(draft);
    saveButton.disabled = false;
    status.textContent = '当前文字已同步到两张展签。';
    return true;
  } catch (error) {
    status.textContent = '待修正：' + error.message + '输入与展签已完整保留；修正后才能导出。';
    return false;
  }
}

function updatePanels() {
  const statements = new Map(draft.statements.map(statement => [statement.voice, statement]));
  [draft.orderA, draft.orderB].forEach((order, panelIndex) => {
    const panel = labelPanels[panelIndex];
    panel.subject.textContent = draft.subject;
    panel.list.replaceChildren(...order.map((voiceId, index) => {
      const statement = statements.get(voiceId);
      const item = document.createElement('li');
      item.classList.toggle('is-first', index === 0);
      item.classList.toggle('is-empty', !statement.text);
      const text = document.createElement('span');
      text.textContent = statement.text || '（此声部还没有填写）';
      const voice = document.createElement('span');
      voice.className = 'voice-mark';
      voice.textContent = '声部 ' + statement.voice + (index === 0 ? ' · 第一行' : '');
      item.append(text, voice);
      return item;
    }));
  });
}

function bindTextInput(input, maximum, updateDraft, counter) {
  const update = () => {
    updateDraft(input.value);
    if (counter) counter.textContent = Array.from(input.value).length + ' / ' + maximum + ' 码点';
    updatePanels();
    updateExportState();
  };
  input.addEventListener('compositionstart', () => {
    composingInputs.add(input);
    updateExportState();
  });
  input.addEventListener('input', event => {
    if (event.isComposing) composingInputs.add(input);
    update();
  });
  input.addEventListener('compositionend', () => {
    composingInputs.delete(input);
    update();
  });
}

function updateMoveControls() {
  const heading = document.createElement('strong');
  heading.textContent = '只调整次序 B · 两条展签始终复用同一份原话';
  moveBoard.replaceChildren(heading);
  for (let index = 0; index < draft.orderB.length; index += 1) {
    const voice = draft.orderB[index];
    const label = document.createElement('span');
    label.textContent = '第 ' + (index + 1) + ' 行 · 声部 ' + voice;
    const controls = document.createElement('div');
    controls.className = 'move-buttons';
    for (const [direction, caption] of [[-1, '↑ 向前'], [1, '↓ 向后']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'move-' + voice + '-' + direction;
      button.dataset.direction = String(direction);
      button.dataset.voice = voice;
      button.textContent = caption;
      button.setAttribute('aria-label', '把声部 ' + voice + (direction === -1 ? ' 向次序 B 开头移动' : ' 向次序 B 末尾移动'));
      button.disabled = direction === -1 ? index === 0 : index === draft.orderB.length - 1;
      button.addEventListener('click', () => {
        draft.orderB = moveVoice(draft.orderB, voice, direction);
        updatePanels();
        updateMoveControls();
        const newIndex = draft.orderB.indexOf(voice);
        const nextDirection = newIndex === 0 ? 1 : newIndex === draft.orderB.length - 1 ? -1 : direction;
        document.getElementById('move-' + voice + '-' + nextDirection)?.focus();
        if (updateExportState()) status.textContent = '重新排好次序 B；三句话和它们各自的声部没有改动。';
      });
      controls.append(button);
    }
    moveBoard.append(label, controls);
  }
}

function render() {
  composingInputs.clear();
  subjectInput.value = draft.subject;
  voiceContainer.replaceChildren();
  for (const voice of VOICE_IDS) {
    const statement = draft.statements.find((entry) => entry.voice === voice);
    const card = document.createElement('article');
    card.className = 'voice-card';
    const heading = document.createElement('div');
    heading.className = 'voice-head';
    const title = document.createElement('strong');
    title.textContent = '声部 ' + voice;
    const role = document.createElement('span');
    role.textContent = '不记录姓名';
    heading.append(title, role);
    const label = document.createElement('label');
    label.textContent = '写一句话';
    const input = document.createElement('textarea');
    input.rows = 2;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = statement.text;
    input.setAttribute('aria-label', '声部 ' + voice + ' 的一句话');
    const counter = document.createElement('span');
    counter.className = 'character-count';
    counter.textContent = Array.from(input.value).length + ' / 160 码点';
    bindTextInput(input, 160, value => {
      draft.statements.find((entry) => entry.voice === voice).text = value;
    }, counter);
    label.append(input);
    card.append(heading, label, counter);
    voiceContainer.append(card);
  }
  updatePanels();
  updateMoveControls();
  updateExportState();
}

bindTextInput(subjectInput, 60, value => {
  draft.subject = value;
});

document.getElementById('example-button').addEventListener('click', () => {
  draft = makeExampleDraft();
  render();
  status.textContent = '已载入示例。两边用同样的三个句子，只有次序不同。';
});

saveButton.addEventListener('click', () => {
  if (saveButton.disabled) return;
  try {
    const snapshot = validateDraft(draft);
    const blob = new Blob([JSON.stringify(snapshot, null, 2).concat(String.fromCharCode(10))], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'everone-sameorder.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = '本机草稿已导出；任何文字都没有上传。';
  } catch (error) {
    status.textContent = '导出失败；当前三句话和排列保留。' + error.message;
  }
});

document.getElementById('load-button').addEventListener('click', () => draftInput.click());
draftInput.addEventListener('change', async () => {
  const file = draftInput.files?.[0];
  if (!file) return;
  try {
    if (file.size > 65536) throw new RangeError('草稿文件不能超过 64 KiB。');
    const candidate = validateDraft(JSON.parse(await file.text()));
    draft = candidate;
    render();
    status.textContent = '已在本机恢复两种次序；没有姓名，也没有向服务器发送内容。';
  } catch (error) {
    status.textContent = '草稿读取失败；当前内容完整保留。' + error.message;
  } finally {
    draftInput.value = '';
  }
});

render();
status.textContent = '先读两版；它们的开头不同，却没有少一位作者的原话。';
