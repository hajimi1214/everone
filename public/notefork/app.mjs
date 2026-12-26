import { prepareMerge, finishMerge } from './adapter.mjs';

const find = id => document.getElementById(id);
const namespace = 'http://www.w3.org/2000/svg';
const sides = ['base', 'left', 'right'];
const labels = { same: '两份一致', left: '仅左份变化', right: '仅右份变化', conflict: '双边冲突' };
const staged = {};
const activeNames = {};
const generations = { base: 0, left: 0, right: 0 };
let prepared = null;
let resolutions = {};
let selectedKey = null;
let regionFilter = undefined;
let stagedChanged = false;
let previewUrl = null;
let previewGeneration = 0;

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

function svgNode(tag, attributes = {}) {
  const result = document.createElementNS(namespace, tag);
  for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, value);
  return result;
}

function status(message) { find('status').textContent = message; }
function format(state) { return state.present ? JSON.stringify(state.value, null, 2) : '（该字段不存在：不是空文本）'; }
function conflictsLeft() {
  return prepared === null ? 0 : prepared.comparison.entries.filter(entry =>
    entry.status === 'conflict' && !Object.hasOwn(resolutions, entry.key)).length;
}

function updateGates() {
  const confirmed = find('origin-confirm').checked;
  find('compare').disabled = !confirmed || sides.some(side => !staged[side]);
  const remaining = conflictsLeft();
  const ready = prepared !== null && !stagedChanged && confirmed && remaining === 0;
  find('export-report').disabled = !ready;
  find('export-document').disabled = !ready;
  find('preview-file').disabled = prepared === null;
  find('clear-preview').disabled = previewUrl === null;
  find('conflicts-only').disabled = prepared === null;
  find('staging-status').textContent = stagedChanged && prepared !== null
    ? '有新的待比较文件；下方仍保留上次完整结果，重新比较前不导出。'
    : '三份文件与共同底稿确认完成后才可比较；坏文件不会替换先前内容。';
  find('summary').textContent = prepared === null ? '等待完整比较'
    : prepared.comparison.entries.length + ' 项 · ' + prepared.regions.length + ' 区域 · ' + remaining + ' 项冲突未决';
  find('export-state').textContent = prepared === null ? '尚无可导出内容'
    : stagedChanged ? '待重新比较' : !confirmed ? '需确认共同底稿前提' : remaining ? remaining + ' 项冲突未决' : '全部分歧已作明确选择';
}

function drawRegions() {
  const svg = find('photo-view');
  svg.replaceChildren();
  if (prepared === null) return;
  const { width, height } = prepared.photo;
  svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
  svg.hidden = false;
  svg.removeAttribute('hidden');
  find('photo-empty').hidden = true;
  svg.append(svgNode('rect', { width, height, fill: '#e8e4d8' }));
  if (previewUrl) svg.append(svgNode('image', { href: previewUrl, width, height, preserveAspectRatio: 'none' }));
  prepared.regions.forEach((region, index) => {
    const active = regionFilter === region.key;
    const rect = svgNode('rect', { x: region.x, y: region.y, width: region.width, height: region.height,
      fill: active ? '#d9a24b55' : '#294f7222', stroke: active ? '#b9672a' : '#294f72',
      'stroke-width': Math.max(width, height) / 250, tabindex: '0', role: 'button',
      'aria-label': '区域 ' + (index + 1) + '，位置 ' + region.x + '，' + region.y,
      'aria-pressed': String(active) });
    const select = () => { regionFilter = region.key; selectedKey = null; render(); };
    rect.addEventListener('click', select);
    rect.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); select(); } });
    svg.append(rect);
    const text = svgNode('text', { x: region.x + 5, y: region.y + 20, fill: '#16334c',
      'font-size': Math.max(width, height) / 32, 'pointer-events': 'none' });
    text.textContent = String(index + 1);
    svg.append(text);
  });
  const list = find('region-list');
  list.replaceChildren();
  const filters = [{ label: '所有位置', key: undefined }, { label: '条目与整张照片', key: null },
    ...prepared.regions.map((region, index) => ({ label: '区域 ' + (index + 1) + ' · ' + region.x + ',' + region.y, key: region.key }))];
  for (const filter of filters) {
    const button = node('button', 'region-button' + (regionFilter === filter.key ? ' selected' : ''), filter.label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(regionFilter === filter.key));
    button.addEventListener('click', () => { regionFilter = filter.key; selectedKey = null; render(); });
    list.append(button);
  }
}

function showDetail(entry) {
  find('field-detail').hidden = entry === undefined;
  if (!entry) return;
  const field = prepared.fields.find(candidate => candidate.key === entry.key);
  find('detail-label').textContent = field.label;
  find('detail-region').textContent = field.regionKey === null ? '条目 / 整张照片' : '固定位置 / 非记录 ID';
  find('detail-key').textContent = entry.key;
  find('detail-status').textContent = labels[entry.status];
  for (const side of sides) find(side + '-value').textContent = format(entry[side]);
  find('resolution-panel').hidden = entry.status !== 'conflict';
  const choice = resolutions[entry.key]?.choice;
  for (const input of document.querySelectorAll('input[name="resolution"]')) input.checked = input.value === choice;
  find('clear-resolution').disabled = !choice;
  const result = entry.status === 'conflict' ? choice ? entry[choice] : null : entry.result;
  find('result-value').textContent = result === null ? '尚未裁决，不生成定稿。' : format(result);
  find('result-source').textContent = choice ? ' · 已选择 ' + choice.toUpperCase() : entry.status === 'conflict' ? ' · 待选择' : ' · 自动比较规则';
}

function render() {
  updateGates();
  if (prepared === null) return;
  find('photo-dimensions').textContent = prepared.photo.width + ' × ' + prepared.photo.height;
  find('photo-checksum').textContent = prepared.photo.checksum;
  find('photo-algorithm').textContent = prepared.photo.algorithm;
  find('identity').textContent = prepared.identity + '；仅比较导出记录，不验证源图字节或记录身份。';
  drawRegions();
  const entries = prepared.comparison.entries.filter(entry => {
    const field = prepared.fields.find(candidate => candidate.key === entry.key);
    return (regionFilter === undefined || field.regionKey === regionFilter)
      && (!find('conflicts-only').checked || entry.status === 'conflict');
  });
  find('field-count').textContent = entries.length + ' 项';
  find('region-context').textContent = regionFilter === undefined ? '所有位置' : regionFilter === null ? '条目与整张照片' : regionFilter;
  const list = find('field-list');
  list.replaceChildren();
  if (!entries.some(entry => entry.key === selectedKey)) selectedKey = entries[0]?.key ?? null;
  for (const entry of entries) {
    const field = prepared.fields.find(candidate => candidate.key === entry.key);
    const button = node('button', 'field-button' + (entry.key === selectedKey ? ' selected' : ''));
    button.type = 'button';
    button.setAttribute('aria-pressed', String(entry.key === selectedKey));
    button.append(node('span', 'field-name', field.label), node('span', 'entry-status',
      labels[entry.status] + (resolutions[entry.key] ? ' · 已裁决' : '')));
    button.addEventListener('click', () => { selectedKey = entry.key; render(); });
    list.append(button);
  }
  if (!entries.length) list.append(node('p', 'empty-copy', '此筛选下没有字段。'));
  showDetail(entries.find(entry => entry.key === selectedKey));
}

async function loadBranch(side, event) {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  const generation = ++generations[side];
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('超过 2 MiB 上限');
    const text = await file.text();
    if (generation !== generations[side]) return;
    const document = JSON.parse(text);
    prepareMerge(document, document, document);
    staged[side] = document;
    activeNames[side] = file.name;
    stagedChanged = true;
    find(side + '-name').textContent = file.name;
    find(side + '-state').textContent = '单份结构通过，等待三方一致性比较';
    status('已读取 ' + file.name + '；先前比较仍保留，点击比较后才采用新三份内容。');
    updateGates();
  } catch (error) {
    if (generation !== generations[side]) return;
    find(side + '-state').textContent = '未替换已有文件：' + error.message;
    status('读取失败；当前完整比较与裁决均保留。' + error.message);
  }
}

function clearPreview() {
  previewGeneration += 1;
  previewUrl = null;
  find('preview-status').textContent = '未选择参考图；只显示固定区域的位置，不读取源文件路径。';
}

find('compare').addEventListener('click', () => {
  if (!find('origin-confirm').checked) return;
  try {
    const next = prepareMerge(...sides.map(side => staged[side]));
    prepared = next;
    resolutions = {};
    selectedKey = next.comparison.entries.find(entry => entry.status === 'conflict')?.key ?? null;
    regionFilter = undefined;
    stagedChanged = false;
    clearPreview();
    find('active-files').textContent = sides.map(side => side.toUpperCase() + '：' + activeNames[side]).join(' / ');
    status('三份结构一致，按固定位置比较完成。请查看每项差异并明确选择冲突内容。');
    render();
  } catch (error) { status('未接受新比较；先前结果与裁决保留。' + error.message); }
});

for (const side of sides) find(side + '-file').addEventListener('change', event => { void loadBranch(side, event); });
find('origin-confirm').addEventListener('change', updateGates);
find('conflicts-only').addEventListener('change', render);
for (const input of document.querySelectorAll('input[name="resolution"]')) input.addEventListener('change', () => {
  if (!prepared || !selectedKey) return;
  resolutions[selectedKey] = { choice: input.value };
  render();
});
find('clear-resolution').addEventListener('click', () => {
  delete resolutions[selectedKey];
  render();
});

find('preview-file').addEventListener('change', async event => {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (!file || prepared === null) return;
  const generation = ++previewGeneration;
  const comparison = prepared;
  try {
    if (file.size > 20 * 1024 * 1024 || !['image/png', 'image/jpeg'].includes(file.type)) throw new Error('须为 20 MiB 内的 PNG/JPEG');
    const url = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(reader.result));
      reader.addEventListener('error', () => reject(reader.error ?? new Error('读取参考图失败')));
      reader.readAsDataURL(file);
    });
    if (generation !== previewGeneration || comparison !== prepared) return;
    const image = new Image();
    image.src = url;
    await image.decode();
    if (generation !== previewGeneration || comparison !== prepared) return;
    if (image.naturalWidth !== prepared.photo.width || image.naturalHeight !== prepared.photo.height) throw new Error('参考图尺寸与记录不一致');
    previewUrl = url;
    find('preview-status').textContent = '用户选择的本地参考图；尺寸符合，但未核对图像字节或 checksum。';
    render();
  } catch (error) {
    if (generation === previewGeneration) find('preview-status').textContent = '未替换旧参考图：' + error.message;
  }
});
find('clear-preview').addEventListener('click', () => { clearPreview(); render(); });

function download(value, name) {
  if (prepared === null || stagedChanged || !find('origin-confirm').checked || conflictsLeft()) return;
  const blob = new Blob([JSON.stringify(value, null, 2) + String.fromCharCode(10)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = node('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status('已另存 ' + name + '。文件包含笔记内容，请按私密研究资料管理；候选原生回导未验证。');
}

for (const [id, key, name] of [['export-report', 'report', 'merge-report.json'],
  ['export-document', 'document', 'merged.tropy.json']]) {
  find(id).addEventListener('click', () => {
    try { download(finishMerge(prepared, resolutions)[key], name); }
    catch (error) { status('导出未完成，先前内容保留：' + error.message); }
  });
}

updateGates();
