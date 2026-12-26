import { analyzeDraft, surfaceInterlacement, validateDraft } from './engine.mjs';
import { renderPatternSvg } from './export.mjs';
import { deriveShaftPlan, renderWeavingWif } from './loom.mjs';
import { parseWeavingWif } from './wif.mjs';

const grid = document.querySelector('#loom');
const widthInput = document.querySelector('#columns');
const heightInput = document.querySelector('#rows');
const floatInput = document.querySelector('#max-float');
const shaftLimitInput = document.querySelector('#max-shafts');
const lockMode = document.querySelector('#lock-mode');
const paintMode = document.querySelector('#paint-mode');
const solveButton = document.querySelector('#solve');
const applyButton = document.querySelector('#apply-solution');
const exportOriginalButton = document.querySelector('#export-original');
const faceToggle = document.querySelector('#face-toggle');
const searchStatus = document.querySelector('#search-status');
const searchMetrics = document.querySelector('#search-metrics');
const fileInput = document.querySelector('#file-input');
const worker = new Worker('./worker.mjs', { type: 'module' });
let draft = makeDefaultDraft();
let startingDraft = structuredClone(draft);
let paintModeActive = true;
let viewingReverseFace = false;
let focusedIndex = 0;
let pendingSearch = null;
let solution = null;
let untouchedDraft = null;
let revision = 0;
let importGeneration = 0;

function makeDefaultDraft() {
  const columns = 12;
  const rows = 10;
  const locked = Array.from({ length: rows * columns }, (_, index) => index % columns === 1 && Math.floor(index / columns) % 2 === 0
    || index % columns === 7 && Math.floor(index / columns) % 2 === 1);
  const cells = Array.from({ length: rows }, (_, y) => Array.from({ length: columns }, (_, x) =>
    (Math.floor(x / 3) + Math.floor(y / 2)) % 2)).flat();
  for (let index = 0; index < locked.length; index += 1) {
    if (locked[index]) cells[index] = (index % columns + Math.floor(index / columns)) % 2;
  }
  return {
    schemaVersion: 1,
    columns,
    rows,
    maxFloat: 2,
    cells,
    locked
  };
}

function changed() {
  revision += 1;
  solution = null;
  untouchedDraft = null;
  applyButton.disabled = true;
  exportOriginalButton.hidden = true;
  render();
}

function currentAnalysis() {
  try {
    validateDraft(draft);
    return analyzeDraft(draft);
  } catch (error) {
    return { valid: false, violations: [], violationCount: 0, maxRowRun: null, maxColumnRun: null, violatingCells: [], error: error.message };
  }
}

function render() {
  grid.replaceChildren();
  grid.style.setProperty('--columns', String(draft.columns));
  grid.style.setProperty('--rows', String(draft.rows));
  const analysis = currentAnalysis();
  const violationCells = new Set(analysis.violatingCells ?? []);
  faceToggle.textContent = viewingReverseFace ? '翻回正面' : '翻至反面';
  faceToggle.setAttribute('aria-pressed', String(viewingReverseFace));
  draft.cells.forEach((value, index) => {
    const visibleValue = surfaceInterlacement(value, viewingReverseFace ? 'back' : 'front');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cell';
    button.dataset.value = String(visibleValue);
    button.setAttribute('aria-label', `第${Math.floor(index / draft.columns) + 1}行、第${index % draft.columns + 1}列，${visibleValue ? '经线在上' : '纬线在上'}${draft.locked[index] ? '，已锁定' : ''}`);
    button.setAttribute('aria-pressed', String(Boolean(draft.locked[index])));
    button.tabIndex = index === focusedIndex ? 0 : -1;
    if (draft.locked[index]) button.classList.add('locked');
    if (violationCells.has(index)) button.classList.add('violation');
    if (solution && solution.cells[index] !== value) button.classList.add('suggested');
    button.addEventListener('click', () => {
      focusedIndex = index;
      if (paintModeActive) {
        if (!draft.locked[index]) draft.cells[index] = 1 - draft.cells[index];
      } else {
        draft.locked[index] = !draft.locked[index];
      }
      changed();
      grid.children[index]?.focus();
    });
    button.addEventListener('keydown', event => {
      const row = Math.floor(index / draft.columns);
      const column = index % draft.columns;
      const destinations = {
        ArrowLeft: row * draft.columns + (column + draft.columns - 1) % draft.columns,
        ArrowRight: row * draft.columns + (column + 1) % draft.columns,
        ArrowUp: ((row + draft.rows - 1) % draft.rows) * draft.columns + column,
        ArrowDown: ((row + 1) % draft.rows) * draft.columns + column,
        Home: row * draft.columns,
        End: row * draft.columns + draft.columns - 1
      };
      if (event.key in destinations) {
        event.preventDefault();
        focusedIndex = destinations[event.key];
        grid.children[focusedIndex]?.focus();
      }
    });
    grid.append(button);
  });
  document.querySelector('#change-count').textContent = solution ? String(solution.changes.length) : '—';
  document.querySelector('#row-run').textContent = analysis.maxRowRun === null ? '未封顶' : `${analysis.maxRowRun} 格`;
  document.querySelector('#column-run').textContent = analysis.maxColumnRun === null ? '未封顶' : `${analysis.maxColumnRun} 格`;
  const shaftPlan = deriveShaftPlan(draft);
  document.querySelector('#shaft-count').textContent = String(shaftPlan.shafts);
  const nextShafts = solution ? deriveShaftPlan({ ...draft, cells: solution.cells }).shafts : null;
  document.querySelector('#wif-compat-note').textContent = draft.cells.some((value, index) =>
    value === 0 && draft.cells.slice(Math.floor(index / draft.columns) * draft.columns,
      (Math.floor(index / draft.columns) + 1) * draft.columns).every((candidate) => candidate === 0))
    ? '当前稿有全纬下穿空梭；WIF 导出将追加一片未穿经的空综，保留每一梭而不使用 treadle=0 哨兵。'
    : '当前稿每梭都有提升综片；导出的 WIF 只含已显示的独立提升序列。';
  document.querySelector('#shaft-summary').textContent = nextShafts === null
    ? `当前组织图需要至少 ${shaftPlan.shafts} 片独立提升综片。左边第一列是经线 1；最上面一行是第 1 梭。`
    : `当前需要 ${shaftPlan.shafts} 片独立综片；这次修补候选需要 ${nextShafts} 片。改动更少的交点，不一定适配综片更少的机构。`;
  const groups = document.querySelector('#shaft-groups');
  groups.replaceChildren();
  shaftPlan.shaftColumns.forEach((columns, index) => {
    const item = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = `综 ${index + 1}`;
    item.append(label, document.createTextNode(` ← 经线 ${columns.join('、')}`));
    groups.append(item);
  });
  const status = document.querySelector('#weave-status');
  status.classList.toggle('warning', Boolean(analysis.violationCount));
  status.textContent = analysis.error
    ? `织纹无效：${analysis.error}`
    : analysis.violationCount
      ? `有 ${analysis.violationCount} 个超长循环窗口（橙框标出涉及格子）；当前格图仍完整，可继续编辑或寻找改线方案。`
      : '经、纬线两面的离散浮长均不超过 F；组织图符合约束，但没有纱线或上机认证。';
}

function populateDimensions() {
  for (let value = 4; value <= 16; value += 1) {
    const width = document.createElement('option');
    width.value = String(value);
    width.textContent = String(value);
    widthInput.append(width);
    const height = width.cloneNode(true);
    heightInput.append(height);
  }
}

function populateFloatOptions() {
  const limit = Math.min(draft.columns, draft.rows) - 1;
  const current = draft.maxFloat;
  floatInput.replaceChildren();
  for (let value = 1; value <= limit; value += 1) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = String(value);
    floatInput.append(option);
  }
  draft.maxFloat = Math.min(current, limit);
  floatInput.value = String(draft.maxFloat);
}

function populateShaftOptions() {
  const previous = shaftLimitInput.value;
  shaftLimitInput.replaceChildren();
  const unrestricted = document.createElement('option');
  unrestricted.value = '';
  unrestricted.textContent = '不设上限';
  shaftLimitInput.append(unrestricted);
  for (let value = 1; value <= draft.columns; value += 1) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = String(value);
    shaftLimitInput.append(option);
  }
  shaftLimitInput.value = previous && Number(previous) <= draft.columns ? previous : '';
}

function resizeDraft(columns, rows) {
  const old = draft;
  const cells = [];
  const locked = [];
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const sourceX = Math.min(old.columns - 1, Math.floor(x * old.columns / columns));
      const sourceY = Math.min(old.rows - 1, Math.floor(y * old.rows / rows));
      const source = sourceY * old.columns + sourceX;
      cells.push(old.cells[source]);
      locked.push(old.locked[source]);
    }
  }
  draft = { schemaVersion: 1, columns, rows, maxFloat: Math.min(old.maxFloat, columns - 1, rows - 1), cells, locked };
  focusedIndex = Math.min(focusedIndex, cells.length - 1);
  widthInput.value = String(columns);
  heightInput.value = String(rows);
  populateFloatOptions();
  populateShaftOptions();
  changed();
  searchStatus.textContent = '网格尺寸已变；已按相对位置重采样原图，锁定状态随格复制。';
}

function reportSearch(result, expectedRevision) {
  pendingSearch = null;
  solveButton.disabled = false;
  solveButton.textContent = '寻找最少改动';
  if (revision !== expectedRevision) {
    searchStatus.textContent = '搜索期间织纹有过编辑；旧方案已丢弃，请对当前设计重新搜索。';
    return;
  }
  if (result.error) {
    searchStatus.textContent = `搜索失败：${result.error}`;
    return;
  }
  if (result.status === 'infeasible') {
    const reason = result.maxShafts === null ? '浮长或锁格条件无可行织纹'
      : `在不超过 ${result.maxShafts} 片独立综片时，浮长、锁格与容量不能同时满足`;
    searchStatus.textContent = `已穷尽搜索：${reason}。如需重试，请解除上限或改变图样。`;
  } else if (result.status === 'unknown') {
    const shaftHint = result.maxShafts === null ? '' : `且最多 ${result.maxShafts} 片综`;
    searchStatus.textContent = `本次节点预算内尚未找到浮长、锁格${shaftHint}都满足的方案，也未证明不可能。解锁格子、放宽上限或增加预算后再试。`;
  } else {
    solution = result;
    applyButton.disabled = false;
    const proof = result.status === 'optimal' ? '全局最优已证' : '当前可行，尚非最优证明';
    const cap = result.maxShafts === null ? '' : `，最多 ${result.maxShafts} 片综`;
    searchStatus.textContent = `${proof}：改动 ${result.upperBound} 格；全局下界 ${result.lowerBound} 格${cap}。绿色边缘标出建议翻转处，可先预览再决定。`;
  }
  searchMetrics.replaceChildren();
  const values = [['结论', result.status], ['已检查节点', result.nodes], ['最少改动上界', result.upperBound ?? '—'], ['全局下界', result.lowerBound ?? '—']];
  for (const [label, value] of values) {
    const span = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = String(value);
    span.append(document.createTextNode(`${label} `), strong);
    searchMetrics.append(span);
  }
  render();
}

populateDimensions();
widthInput.value = String(draft.columns);
heightInput.value = String(draft.rows);
populateFloatOptions();
populateShaftOptions();
render();

paintMode.addEventListener('click', () => {
  paintModeActive = true;
  paintMode.classList.add('active');
  lockMode.classList.remove('active');
  paintMode.setAttribute('aria-pressed', 'true');
  lockMode.setAttribute('aria-pressed', 'false');
});
lockMode.addEventListener('click', () => {
  paintModeActive = false;
  lockMode.classList.add('active');
  paintMode.classList.remove('active');
  lockMode.setAttribute('aria-pressed', 'true');
  paintMode.setAttribute('aria-pressed', 'false');
});
faceToggle.addEventListener('click', () => {
  viewingReverseFace = !viewingReverseFace;
  render();
});
widthInput.addEventListener('change', () => resizeDraft(Number(widthInput.value), draft.rows));
heightInput.addEventListener('change', () => resizeDraft(draft.columns, Number(heightInput.value)));
floatInput.addEventListener('change', () => {
  draft.maxFloat = Number(floatInput.value);
  changed();
});
shaftLimitInput.addEventListener('change', changed);

solveButton.addEventListener('click', () => {
  if (pendingSearch) return;
  const expectedRevision = revision;
  const id = crypto.randomUUID();
  pendingSearch = { id, expectedRevision };
  solveButton.disabled = true;
  solveButton.textContent = '正在搜索候选…';
  applyButton.disabled = true;
  searchMetrics.replaceChildren();
  const maxNodes = Number(document.querySelector('#node-budget').value);
  const maxShafts = shaftLimitInput.value === '' ? null : Number(shaftLimitInput.value);
  const shaftHint = maxShafts === null ? '' : `；综片上限 ${maxShafts}`;
  searchStatus.textContent = `搜索至多 ${maxNodes.toLocaleString('zh-CN')} 个节点${shaftHint}；页面仍可编辑。若图样在搜索期间改变，本次结果会丢弃。`;
  worker.postMessage({ id, draft: structuredClone(draft), maxNodes, maxShafts });
});
worker.addEventListener('message', event => {
  if (!pendingSearch || event.data.id !== pendingSearch.id) return;
  if (event.data.error) reportSearch({ error: event.data.error }, pendingSearch.expectedRevision);
  else reportSearch(event.data.result, pendingSearch.expectedRevision);
});
worker.addEventListener('error', event => {
  if (!pendingSearch) return;
  reportSearch({ error: event.message || '后台搜索器无法运行' }, pendingSearch.expectedRevision);
});

applyButton.addEventListener('click', () => {
  if (!solution) return;
  const savedOriginal = structuredClone(draft);
  const adoptedChanges = solution.changes.length;
  const provedOptimal = solution.status === 'optimal';
  draft = { ...draft, cells: [...solution.cells], locked: [...draft.locked] };
  changed();
  untouchedDraft = savedOriginal;
  exportOriginalButton.hidden = false;
  searchStatus.textContent = `已采用这组 ${adoptedChanges} 格的最少改动${provedOptimal ? '（已证全局最优）' : '（搜索有限，尚非最优证明）'}；未改原稿保存在内存，点击下方按钮可另存 JSON。`;
  solution = null;
  render();
});

function download(draftToSave, name) {
  const cleanDraft = validateDraft(draftToSave);
  const blob = new Blob([`${JSON.stringify(cleanDraft, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
document.querySelector('#export').addEventListener('click', () => {
  try { download(draft, 'floatkeeper-design.json'); }
  catch (error) { searchStatus.textContent = `导出失败：${error.message}`; }
});
document.querySelector('#export-svg').addEventListener('click', () => {
  try {
    const svg = renderPatternSvg(draft);
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'floatkeeper-pattern.svg';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  } catch (error) {
    searchStatus.textContent = `SVG 导出失败：${error.message}`;
  }
});
document.querySelector('#export-wif').addEventListener('click', () => {
  try {
    const wif = renderWeavingWif(draft);
    const url = URL.createObjectURL(new Blob([wif], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'floatkeeper-drawdown.wif';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    searchStatus.textContent = '已导出当前组织图的 WIF 1.1；仅含直接系综表示，不含锁格、浮长目标、最优性声明或物理制造认证。';
  } catch (error) {
    searchStatus.textContent = `WIF 导出失败：${error.message}`;
  }
});
exportOriginalButton.addEventListener('click', () => {
  if (!untouchedDraft) return;
  try { download(untouchedDraft, 'floatkeeper-original.json'); }
  catch (error) { searchStatus.textContent = `原稿导出失败：${error.message}`; }
});
document.querySelector('#load-design').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const generation = ++importGeneration;
  const selectedRevision = revision;
  const selectedFile = fileInput.files?.[0];
  fileInput.value = '';
  if (!selectedFile) return;
  if (selectedFile.size > 262144) {
    searchStatus.textContent = '图样文件超过 256 KiB 上限；原图未改动。';
    return;
  }
  try {
    const sourceText = await selectedFile.text();
    if (generation !== importGeneration) return;
    if (selectedRevision !== revision) {
      searchStatus.textContent = '读取文件期间你修改了图样；未替换当前稿，请再次选择文件以明确导入。';
      return;
    }
    const importedFromWif = selectedFile.name.toLowerCase().endsWith('.wif')
      || /^\uFEFF?\s*\[WIF\]/i.test(sourceText);
    const wifImport = importedFromWif
      ? parseWeavingWif(sourceText, { maxFloat: draft.maxFloat }) : null;
    const candidate = validateDraft(wifImport?.draft ?? JSON.parse(sourceText));
    const analysis = analyzeDraft(candidate);
    draft = structuredClone(candidate);
    widthInput.value = String(draft.columns);
    heightInput.value = String(draft.rows);
    populateFloatOptions();
    populateShaftOptions();
    focusedIndex = 0;
    changed();
    const importedMessage = importedFromWif
      ? `WIF ${candidate.columns} 经 × ${candidate.rows} 梭已导入；颜色和原织机参数不属于当前二值交点模型。${wifImport.warnings.length ? ` ${wifImport.warnings.length} 项说明见下方。` : ''}`
      : 'JSON 图样完整导入；源文件未更改。';
    searchStatus.textContent = analysis.violationCount
      ? `${importedMessage} 发现 ${analysis.violationCount} 个浮长窗口违例，可限制综片后最小改动。`
      : `${importedMessage} 织纹已满足当前浮长目标。`;
    searchMetrics.replaceChildren();
    if (wifImport?.warnings.length) {
      const warning = document.createElement('span');
      warning.textContent = wifImport.warnings.join('；');
      searchMetrics.append(warning);
    }
  } catch (error) {
    if (generation !== importGeneration) return;
    searchStatus.textContent = `导入失败，原图完整保留：${error.message}`;
  }
});
document.querySelector('#reset').addEventListener('click', () => {
  draft = structuredClone(startingDraft);
  widthInput.value = String(draft.columns);
  heightInput.value = String(draft.rows);
  populateFloatOptions();
  populateShaftOptions();
  focusedIndex = 0;
  changed();
  searchStatus.textContent = '恢复本次打开页面时的初始织纹；没有改动已导出的文件。';
});
