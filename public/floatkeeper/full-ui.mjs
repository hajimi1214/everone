import {createFullProject, MAX_CHECKPOINTS, MAX_CHECKPOINT_NAME_LENGTH, MAX_PROJECT_BYTES, MAX_SEQUENCE_SUBSET_SHAFTS, readFullProject} from './full-project.mjs';
import {traceFloatTarget} from './target-trace.mjs';
import {inspectAdaCadHandoff} from './adacad-preflight.mjs';
import {inspectWeavePointHandoff} from './weavepoint-preflight.mjs';
import {validateProtectedRegions, protectedCellMask, countProtectedChanges} from './protected-regions.mjs';
import {createHandoffPackage, readHandoffPackage, createHandoffReviewPackage, readHandoffReviewPackage,
  readReadingProgressPackage, readThreadingRepairPackage, readThreeWayMergePackage, MAX_HANDOFF_BYTES} from './handoff-package.mjs';
import {createHandoffReviewRecord, MAX_HANDOFF_REVIEW_RECORD_BYTES} from './handoff-record.mjs';
import {handoffColorSummary, formatHandoffColor} from './handoff-review.mjs';
import {createFullProjectPackage, readFullProjectPackage} from './full-package.mjs';
import {createSequenceRecord, verifySequenceRecord} from './sequence-record.mjs';
import {createSequenceHandoffPackage} from './sequence-handoff-package.mjs';
import {createPeriodDiagnosticRecord} from './period-diagnostic.mjs';
import {createCandidatePackage, readCandidatePackage} from './candidate-package.mjs';
import {paginateCandidateChanges, CANDIDATE_CHANGE_PAGE_SIZE} from './candidate-change-pages.mjs';
import {createPickReader} from './pick-reader.mjs';
import {parseReadingProgress} from './reading-progress.mjs';
import {createWorkspace} from './workspace.mjs';
import {knownDraftAttribution} from './sample-attribution.mjs';
import {createRevisionRecord, verifyRevisionRecord} from './full-review.mjs';
import {createProjectRecoveryStore} from './project-recovery.mjs';
import {createMegadoHandoff, suggestMegadoFilename, MEGADO_WIF_HELP} from './megado-handoff.mjs';
import {analyzeMegadoHeddleStock} from './megado-heddles.mjs';
import {createMegadoHeddleWorksheet} from './megado-worksheet.mjs';
import {createMegadoThreadingWorksheet} from './megado-threading-worksheet.mjs';
import {normalizeExplicitEmptyActions, MAX_SHAFTS_AND_TREADLES, MAX_WIF_BYTES, readRawWifSections,
  parseWholeWifForSequenceRecord} from './whole-wif.mjs';
import {createActionNormalizationRecord, verifyActionNormalizationRecord, createActionNormalizationPackage,
  readActionNormalizationPackage} from './action-normalization-record.mjs';
import {createBitmapWif, createTc2BitmapTiff, createTc2HandoffPackage, minimumShaftsForBinaryDrawdown, parseBinaryDrawdownText, readTc2HandoffPackage, resampleBinaryDrawdown, thresholdBitmapPixels,
  transformBinaryDrawdown} from './bitmap-wif.mjs';
import {createBinaryBitmapPng} from './bitmap-png.mjs';
import {buildBitmapAuditView, compareBitmapCells} from './bitmap-audit.mjs';
import {createBitmapAuditRecord, createBitmapReferenceRecord, readBitmapAuditRecord} from './bitmap-audit-record.mjs';
import {ADACAD_RECOVERY_LIMITS, createAdaCadRecoveredWif, createAdaCadRecoveryPackage, estimateAdaCadRecoveryPackageBytes, inspectAdaCadRestoration, readAdaCadDraftRecovery, readAdaCadRecoveryPackage, readAdaCadShare} from './adacad-recovery.mjs';
import {compareThreadingImpact, createThreadingImpactHtml} from './threading-impact.mjs';
import {createWarpWindingPlanner} from './warp-winding.mjs';
import {createWarpWindingSheet} from './warp-winding-sheet.mjs';
import {createTextWeaveDraft} from './text-to-weave.mjs';

const DRAWDOWN_ORIENTATION_LABELS = Object.freeze({original: '原样', 'mirror-horizontal': '左右镜像',
  'mirror-vertical': '上下镜像', 'rotate-180': '旋转 180°', transpose: '转置',
  'rotate-90-clockwise': '顺时针 90°', 'rotate-90-counterclockwise': '逆时针 90°', 'anti-transpose': '反转置'});
const byId = (id) => document.getElementById(id);
const MAX_BYTES = MAX_WIF_BYTES;
const MAX_REVISION_RECORD_BYTES = 1024 * 1024;
const INLINE_NUMBER_LIMIT = 8;
const PICK_ACTION_KEY_LIMIT = 16;
const DEFAULT_SEQUENCE_DOMAIN = 'per-pick-single-shaft-toggle';
const SUBSET_SEQUENCE_DOMAIN = 'per-pick-original-shaft-subsets';
const encoder = new TextEncoder();
const state = {source: '', original: '', previous: '', structuralPrevious: '', structuralPreviousPickChange: null,
  threadingUndo: null, name: '', model: null, analysis: null, candidate: null,
  colors: null, colorMode: 'source', sheetSource: '', treadleDelivery: null, progressPackage: null, threadingRepairPackage: null,
  review: null, handoff: null, handoffMerge: null, checkpointReview: null, checkpoints: [], targetSearch: null, traceTarget: null,
  nearestPeriodDiagnostic: null, floatViews: new Map(), motifs: null, reduction: null, treadleReduction: null,
  lockedPicks: new Set(), protectedRegions: [], protectedMask: new Uint8Array(), pickEditorRow: null, pickEditorModel: null,
  detailSize: 16, detailWindow: null, detailFits: new Map(), overlays: true, regionDragMode: false,
  regionSelection: null, regionDrag: null,
  editRevision: 0, exportedRevision: 0, pending: null, pendingProjectExport: null, profile: null, tabby: null,
  bitmapDraft: null, bitmapReference: null, bitmapAudit: null, bitmapAuditRecordSha256: null, adacadRecovery: null,
  actionNormalizationVerification: 0, actionAuditPage: 0, actionAuditModel: null,
  preview: false, face: false, axis: 'weft', row: 0, column: 0, limit: 3, start: 0, end: 0, maxChanges: 8, maxChangedCells: null, sequenceActionDomain: DEFAULT_SEQUENCE_DOMAIN,
  busy: false, operation: 0, worker: null, reject: null, raster: null, fit: null, local: null, selectedViolation: -1};
let requestId = 0;
let drawFrame = null;
let textWeaveRevision = 0;
let adacadRecoveryRevision = 0;
let adacadRecoveryMatches = [];
const adacadRecoveryShaftCounts = new WeakMap();
const textStructureReadRevision = {fill: 0, background: 0};
let textFillStructure = null;
let textBackgroundStructure = null;
let handoffOperation = null;
let treadleSourceOperation = null;
const recovery = {record: null, version: null, enabled: false, ready: false, busy: false,
  generation: 0, timer: null, savedRevision: null, confirmDelete: false, error: ''};
let recoveryStore;
let megadoResult = null;
let megadoSource = '';
let megadoStock = null;
const sequenceTradeoff = {evidence: null, index: 0};
const changeNavigation = {candidate: null, page: 0, pageCount: 0};
const candidatePicks = {full: null, partial: null, rows: new Set(), controls: []};
const threadingImpact = {source: null, result: null, sha256: ''};
const repeatSeam = {original: null, rows: null, columns: null, result: null, page: 0,
  discovery: null, suggestedRange: false};
const warpWinding = {source: null, planner: null, options: null, plan: null, index: 0, renderedIndex: -1};
const workspace = createWorkspace({document, onChange: () => {
  renderWorkspaceNext();
  scheduleDraw();
}});
const pickReader = createPickReader({document, storage: () => window.localStorage,
  download: (text, suffix) => download(text, 'application/json;charset=utf-8', suffix),
  downloadBinary: (bytes, mime, suffix) => download(bytes, mime, suffix)});

function say(message, error = false) {
  byId('task-status').textContent = message;
  byId('task-status').dataset.tone = error ? 'error' : 'normal';
}

function stopWorker() {
  state.worker?.terminate();
  state.worker = null;
  if (state.reject) state.reject(new DOMException('任务已取消', 'AbortError'));
  state.reject = null;
}

function begin(message) {
  if (treadleSourceOperation === state.operation && state.treadleDelivery) {
    state.treadleDelivery.notice = '上次原稿核对已被新任务取代；当前稿未改。';
    state.treadleDelivery.error = false;
  }
  if (handoffOperation === state.operation) byId('handoff-status').textContent = '回导核对已被新任务取代。'
    + (state.handoff ? ' 下方仍是上次成功核对。' : '');
  state.operation += 1;
  stopWorker();
  state.profile = null;
  state.busy = true;
  byId('repair-progress').hidden = true;
  byId('repair-progress').value = 0;
  say(message);
  controls();
  return state.operation;
}

function beginReadOnlyTask(message) {
  state.operation += 1;
  stopWorker();
  state.busy = true;
  byId('repair-progress').hidden = true;
  byId('repair-progress').value = 0;
  say(message);
  controls();
  return state.operation;
}

function request(payload, operation, onProgress = null) {
  return new Promise((resolve, reject) => {
    if (operation !== state.operation) { reject(new DOMException('旧任务已停止', 'AbortError')); return; }
    const worker = new Worker(new URL('./full-worker.mjs', import.meta.url), {type: 'module'});
    state.worker = worker;
    state.reject = reject;
    const id = ++requestId;
    function finishRequest(error, value) {
      worker.terminate();
      if (state.worker === worker) { state.worker = null; state.reject = null; }
      if (operation !== state.operation) reject(new DOMException('旧任务已停止', 'AbortError'));
      else if (error) reject(error);
      else resolve(value);
    }
    worker.onmessage = ({data}) => {
      if (!data || data.id !== id) return;
      if (data.progress) {
        if (operation === state.operation) onProgress?.(data.progress);
        return;
      }
      if (data.error) finishRequest(new Error(data.error));
      else finishRequest(null, data);
    };
    worker.onerror = (event) => { event.preventDefault(); finishRequest(new Error('全稿 worker 未能完成任务：' + (event.message || '请检查模块是否可访问。'))); };
    worker.onmessageerror = () => finishRequest(new Error('未能读取 worker 返回的数据，当前稿保留。'));
    try { worker.postMessage({...payload, id}); } catch (error) { finishRequest(error); }
  });
}

function finish(operation, error) {
  if (operation !== state.operation) return;
  state.busy = false;
  if (error && error.name !== 'AbortError') say(error.message + ' 当前已载入稿保持不变。', true);
  controls();
}

function validResponse(result) {
  const {model, analysis} = result;
  if (!model || !analysis || !Number.isInteger(model.columns) || !Number.isInteger(model.rows)
    || model.columns < 1 || model.rows < 1 || !Array.isArray(model.cells)
    || model.cells.length !== model.columns * model.rows || !Array.isArray(analysis.violations)
    || analysis.columns !== model.columns || analysis.rows !== model.rows) throw new Error('worker 返回的完整稿数据不一致。');
  return result;
}

function sourceSize(source) {
  if (typeof source !== 'string' || !source.length || encoder.encode(source).byteLength > MAX_BYTES) {
    throw new RangeError('WIF 来源须为非空 UTF-8 文本，且不超过 8 MiB。');
  }
}

async function loadSource(source, settings, operation) {
  sourceSize(source);
  const result = validResponse(await request({type: 'load', source, limit: settings.limit,
    ...(settings.treadlePlan ? {treadlePlan: settings.treadlePlan, treadlePlanWif: settings.originalSource ?? source,
      ...(settings.treadleSourceWif ? {treadleSourceWif: settings.treadleSourceWif} : {})} : {})}, operation));
  if (settings.end !== null && settings.end >= result.model.rows) throw new RangeError('工程中的梭范围超出本份 WIF。');
  return result;
}

function renderBitmapDraft() {
  const draft = state.bitmapDraft;
  const matrixInput = draft?.inputKind === 'matrix';
  const textWeaveInput = draft?.textWeaveRevision !== undefined;
  const controlsPanel = byId('bitmap-draft-controls');
  controlsPanel.hidden = !draft;
  const current = bitmapDraftIsCurrent(draft);
  byId('bitmap-open').disabled = !current || state.busy || Boolean(state.pending);
  byId('bitmap-png-download').hidden = draft?.inputKind !== 'bitmap';
  byId('bitmap-png-guidance').hidden = draft?.inputKind !== 'bitmap';
  byId('bitmap-png-download').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-download').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-package-download').disabled = byId('bitmap-tc2-download').disabled;
  if (!draft) return;
  draft.conversionReady = false;
  const conversion = matrixInput ? null : bitmapConversion();
  const source = matrixInput
    ? {columns: draft.sourceColumns, rows: draft.sourceRows, cells: draft.sourceCells}
    : {columns: draft.sourceColumns, rows: draft.sourceRows,
      cells: thresholdBitmapPixels({pixels: draft.pixels, columns: draft.sourceColumns, rows: draft.sourceRows, ...conversion}).cells};
  let cells;
  let oriented;
  let resamplingMethod = 'none';
  try {
    oriented = transformBinaryDrawdown(source, draft.orientation);
    if (byId('drawdown-resample-mode').value === 'custom') {
      resamplingMethod = byId('drawdown-resample-method').value;
      cells = resampleBinaryDrawdown(oriented, Number(byId('drawdown-resample-columns').value),
        Number(byId('drawdown-resample-rows').value), resamplingMethod);
    } else cells = oriented;
    const capacityText = byId('drawdown-shaft-capacity').value.trim();
    const targetCapacity = capacityText ? Number(capacityText) : null;
    if (targetCapacity !== null && (!Number.isSafeInteger(targetCapacity) || targetCapacity < 1 || targetCapacity > 1024)) {
      throw new RangeError('机台综片上限须为空或 1–1024 的整数。');
    }
    const minimumShafts = minimumShaftsForBinaryDrawdown(cells);
    draft.resamplingSourceColumns = oriented.columns;
    draft.resamplingSourceRows = oriented.rows;
    draft.resamplingMethod = resamplingMethod;
    draft.minimumShafts = minimumShafts;
    draft.targetShaftCapacity = targetCapacity;
  } catch (error) {
    byId('bitmap-open').disabled = true;
    byId('bitmap-png-download').disabled = true;
    byId('bitmap-tc2-download').disabled = true;
    byId('bitmap-tc2-package-download').disabled = true;
    byId('bitmap-use-reference').disabled = true;
    byId('bitmap-status').textContent = '转换设置无效：' + error.message + ' 当前稿未改变。';
    return;
  }
  draft.conversionReady = true;
  draft.cells = cells.cells;
  draft.columns = cells.columns; draft.rows = cells.rows;
  byId('bitmap-import-eyebrow').textContent = textWeaveInput ? 'TEXT TO WEAVE / 文字织稿转 WIF'
    : matrixInput ? 'TEXT MATRIX / 文本矩阵转 WIF' : 'PIXEL TO CROSSING / 本机位图转 WIF';
  byId('bitmap-import-title').textContent = textWeaveInput ? '核对文字织稿的输出网格' : matrixInput ? '一位，一处交点' : '一像素，一处交点';
  byId('bitmap-import-description').textContent = matrixInput
    ? '纯文本 0/1 不经猜测；方向和目标网格都要明确选择。黑格对应经线在上，行是纬梭，列是经线。来源矩阵不包含实体穿综或织机信息。'
    : '仅接收不超过 1024 × 1024 像素的 PNG、JPEG、BMP 或 GIF。透明区域按白色合成；可调阈值、反色和镜像，再明确选择方向、目标经／梭数和取样法。JPEG 抗锯齿仍由阈值决定，不会自动去除白点。';
  byId('drawdown-resample-custom').hidden = byId('drawdown-resample-mode').value !== 'custom';
  byId('bitmap-resample-source-panel').hidden = resamplingMethod === 'none';
  if (resamplingMethod !== 'none') {
    byId('bitmap-resample-source-caption').textContent = '方向变换后 · ' + oriented.columns + ' 经 × ' + oriented.rows + ' 梭';
    renderBinaryGrid(byId('bitmap-resample-source-preview'), oriented);
  }
  const preview = byId('bitmap-preview');
  renderBinaryGrid(preview, cells);
  byId('bitmap-preview-caption').textContent = resamplingMethod === 'none'
    ? (matrixInput ? '矩阵方向 · ' + DRAWDOWN_ORIENTATION_LABELS[draft.orientation] : '方向变换后的网格')
    : '最终输出 · ' + draft.columns + ' 经 × ' + draft.rows + ' 梭';
  byId('drawdown-text-orientation-control').hidden = false;
  for (const id of ['bitmap-threshold-control', 'bitmap-invert-control', 'bitmap-mirror-control', 'bitmap-flip-control']) {
    byId(id).hidden = matrixInput;
  }
  byId('bitmap-threshold-readout').textContent = String(conversion?.threshold ?? 128);
  const blackPixels = cells.cells.reduce((sum, value) => sum + value, 0);
  byId('bitmap-status').textContent = draft.columns + ' 经 × ' + draft.rows + ' 梭 · 黑格 ' + blackPixels
    + (resamplingMethod === 'none' ? ' · 保留方向变换后的原网格尺寸。'
      : ' · ' + (resamplingMethod === 'nearest' ? '最近邻' : '面积多数') + ' · '
        + draft.resamplingSourceColumns + ' × ' + draft.resamplingSourceRows + ' → ' + draft.columns + ' × ' + draft.rows)
    + (matrixInput ? ' · 方向和分辨率都按明确选择；不会自动猜测。' : ' · 方向变换先于重采样。')
    + ' · 固定该图样时，按完整经线历史分组精确需要 ' + draft.minimumShafts + ' 片综。'
    + (draft.targetShaftCapacity === null ? ' 此数不代表具体机台适配。'
      : draft.minimumShafts > draft.targetShaftCapacity
        ? ' 高于你填写的机台上限 ' + draft.targetShaftCapacity + '；生成时不改组织也不压缩综数。'
        : ' 未超过你填写的数量上限 ' + draft.targetShaftCapacity + '；其他机构限制仍需核对。')
    + (draft.textWeaveRevision !== undefined && !current ? ' 文字、字体或组织选择已变化；请重新排版后再生成 WIF。' : '');
  byId('bitmap-use-reference').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-download').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-package-download').disabled = byId('bitmap-tc2-download').disabled;
}

function renderBinaryGrid(canvas, drawdown) {
  canvas.width = drawdown.columns; canvas.height = drawdown.rows;
  const context = canvas.getContext('2d');
  const image = context.createImageData(drawdown.columns, drawdown.rows);
  for (let index = 0; index < drawdown.cells.length; index += 1) {
    const value = drawdown.cells[index] ? 0 : 255;
    image.data[index * 4] = value; image.data[index * 4 + 1] = value; image.data[index * 4 + 2] = value; image.data[index * 4 + 3] = 255;
  }
  context.putImageData(image, 0, 0);
}

function textWeaveSettings() {
  const pattern = (selected, id) => selected
    ? {columns: selected.columns, rows: selected.rows, cells: selected.cells} : byId(id).value;
  return {text: byId('text-weave-value').value, columns: Number(byId('text-weave-ends').value),
    fontFamily: byId('text-weave-font').value, fontSize: Number(byId('text-weave-font-size').value),
    threshold: Number(byId('text-weave-threshold').value),
    fillStructure: pattern(textFillStructure, 'text-weave-fill-pattern'),
    backgroundStructure: pattern(textBackgroundStructure, 'text-weave-background-pattern')};
}

function bitmapDraftIsCurrent(draft = state.bitmapDraft) {
  if (!draft) return false;
  const matrixCurrent = draft.inputKind !== 'matrix' || (draft.sourceText === byId('drawdown-text-value').value
    && draft.sourceColumns === Number(byId('drawdown-text-columns').value)
    && draft.orientation === byId('drawdown-text-orientation').value);
  return matrixCurrent && (draft.textWeaveRevision === undefined || draft.textWeaveRevision === textWeaveRevision);
}

function renderTextWeaveSources() {
  byId('text-weave-fill-source').textContent = textFillStructure
    ? '文字区：' + textFillStructure.name + ' · ' + textFillStructure.columns + ' 经 × ' + textFillStructure.rows + ' 梭周期格。'
    : '文字区：当前编辑的 0/1 周期矩阵。';
  byId('text-weave-background-source').textContent = textBackgroundStructure
    ? '背景：' + textBackgroundStructure.name + ' · ' + textBackgroundStructure.columns + ' 经 × '
      + textBackgroundStructure.rows + ' 梭周期格。'
    : '背景：当前编辑的 0/1 周期矩阵。';
  byId('text-weave-fill-clear').hidden = !textFillStructure;
  byId('text-weave-background-clear').hidden = !textBackgroundStructure;
  byId('text-weave-fill-pattern').disabled = Boolean(textFillStructure);
  byId('text-weave-background-pattern').disabled = Boolean(textBackgroundStructure);
}

function invalidateTextWeave() {
  textWeaveRevision += 1;
  byId('text-weave-status').textContent = '排版参数或组织来源已更改；请重新预览。上次二值图仍可查看，不会自动套用新设置。';
  if (state.bitmapDraft?.textWeaveRevision !== undefined) {
    if (state.bitmapDraft.textWeaveRevision === textWeaveRevision - 1) renderBitmapDraft();
    controls();
  }
}

function setTextWeaveStructure(kind, next) {
  textStructureReadRevision[kind] += 1;
  if (kind === 'fill') textFillStructure = next;
  else textBackgroundStructure = next;
  renderTextWeaveSources();
  invalidateTextWeave();
}

function useCurrentDraftAsTextWeaveStructure(kind) {
  if (!state.model) return;
  setTextWeaveStructure(kind, {name: '当前稿 · 仅取二值组织', columns: state.model.columns, rows: state.model.rows,
    cells: Uint8Array.from(state.model.cells)});
}

async function readTextWeaveStructureFile(kind, file) {
  if (!file) return;
  if (state.busy || state.pending) return;
  const revision = ++textStructureReadRevision[kind];
  const label = kind === 'fill' ? '文字区' : '背景';
  try {
    if (!Number.isSafeInteger(file.size) || file.size > MAX_BYTES) throw new RangeError(label + ' WIF 超过 8 MiB。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (revision !== textStructureReadRevision[kind]) return;
    const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    const model = parseWholeWifForSequenceRecord(source);
    setTextWeaveStructure(kind, {name: file.name, columns: model.columns, rows: model.rows,
      cells: Uint8Array.from(model.cells)});
    byId('text-weave-status').textContent = label + ' WIF 已在本机完整解析；只会按周期读取其二值组织，不嵌入来源文件或文字。重新预览后才能生成 WIF。';
  } catch (error) {
    if (revision !== textStructureReadRevision[kind]) return;
    byId('text-weave-status').textContent = label + ' WIF 未载入：' + error.message + ' 原有组织选择与当前稿未改变。';
    say(label + ' WIF 未载入：' + error.message, true);
  }
}

function previewTextWeave() {
  if (state.busy || state.pending) return;
  try {
    const result = createTextWeaveDraft(textWeaveSettings());
    const mask = {columns: result.columns, rows: result.rows, cells: result.textMask};
    const weave = {columns: result.columns, rows: result.rows, cells: result.cells};
    const sourceText = Array.from({length: result.rows}, (_unused, row) =>
      result.cells.subarray(row * result.columns, (row + 1) * result.columns).join('')).join('\n');
    renderBinaryGrid(byId('text-weave-mask-preview'), mask);
    renderBinaryGrid(byId('text-weave-draft-preview'), weave);
    byId('text-weave-previews').hidden = false;
    byId('text-weave-mask-caption').textContent = '二值文字轮廓 · ' + result.columns + ' 经 × ' + result.rows + ' 梭';
    byId('text-weave-draft-caption').textContent = '文字区与背景组织 · ' + result.columns + ' 经 × ' + result.rows + ' 梭';
    byId('drawdown-text-columns').value = String(result.columns);
    byId('drawdown-text-value').value = sourceText;
    byId('drawdown-text-orientation').value = 'original';
    byId('drawdown-resample-mode').value = 'source';
    state.bitmapDraft = {name: '文字组织', inputKind: 'matrix', ...weave, sourceCells: result.cells, pixels: null,
      sourceText, sourceColumns: result.columns, sourceRows: result.rows, orientation: 'original', textWeaveRevision};
    renderBitmapDraft();
    byId('drawdown-text-status').textContent = '已从文字织稿填入二值矩阵；可在下方核对输出，也可在此另行编辑和解析。';
    byId('text-weave-status').textContent = '已按宽度自动换行 · 字体 ' + result.fontFamily + ' · 字号 '
      + result.requestedFontSize + '→' + result.renderedFontSize + ' · ' + result.lines.length + ' 行 × '
      + result.lineHeight + ' 梭线间距 · 文字阈值 ' + result.threshold + '。核对两幅预览，再从下方生成 WIF；文字本身不进入 WIF。'
      + (result.textMask.includes(1) ? '' : ' 此阈值下未检出文字像素；请调整字号或阈值。');
  } catch (error) {
    byId('text-weave-status').textContent = '文字稿未生成：' + error.message + ' 上一份有效输入与当前工作台保持不变。';
    say('文字织稿未生成：' + error.message, true);
  }
}

function selectedAdaCadRecoveryDraft() {
  const recovery = state.adacadRecovery;
  const value = byId('adacad-recovery-draft').value;
  if (value === '') return null;
  const index = Number(value);
  return recovery && Number.isSafeInteger(index) ? recovery.recoverable[index] ?? null : null;
}

function renderAdaCadRecoveryExports(draft = selectedAdaCadRecoveryDraft()) {
  const idle = !state.busy && !state.pending;
  const restoration = draft ? inspectAdaCadRestoration(draft) : null;
  const loom = restoration?.loom;
  const colors = restoration?.colors;
  const keepLoom = loom?.status === 'available';
  if (draft && !keepLoom && !adacadRecoveryShaftCounts.has(draft)) {
    adacadRecoveryShaftCounts.set(draft, minimumShaftsForBinaryDrawdown({columns: draft.columns, rows: draft.rows, cells: draft.cells}));
  }
  const shafts = keepLoom ? loom.shafts : draft ? adacadRecoveryShaftCounts.get(draft) : null;
  const wifAllowed = idle && Boolean(draft) && shafts <= MAX_SHAFTS_AND_TREADLES;
  byId('adacad-recovery-open').disabled = !wifAllowed;
  byId('adacad-recovery-download').disabled = !wifAllowed;
  byId('adacad-recovery-png').disabled = !idle || !draft;
  const packageInfo = byId('adacad-recovery-package-info');
  const packageButton = byId('adacad-recovery-package');
  packageInfo.hidden = !adacadRecoveryMatches.length;
  packageButton.disabled = !idle || !adacadRecoveryMatches.length;
  if (adacadRecoveryMatches.length) {
    try {
      const estimate = estimateAdaCadRecoveryPackageBytes(adacadRecoveryMatches);
      packageInfo.textContent = '打包当前筛选命中的 ' + adacadRecoveryMatches.length + ' 份稿格；预计不超过 '
        + (estimate / 1024 / 1024).toFixed(1) + ' MiB。超过 32 MiB 会在生成前拒绝。PNG 保留每个交点原尺寸，包内附 SHA-256 索引；.ada 不上传或打包。';
    } catch (error) {
      packageButton.disabled = true;
      packageInfo.textContent = error.message;
    }
  } else packageInfo.textContent = '';
  const note = byId('adacad-recovery-export-info');
  note.hidden = !draft;
  note.textContent = !draft ? '' : shafts > MAX_SHAFTS_AND_TREADLES
    ? '按相同经线历史分组需 ' + shafts + ' 综，超过全稿工作台的 ' + MAX_SHAFTS_AND_TREADLES + ' 综上限。可直接另存 PNG，不改格、不缩放。'
    : (keepLoom
      ? 'WIF 保留已存穿综与' + (loom.kind === 'frame' ? '系综、踏法 · ' + shafts + ' 综 / ' + loom.treadles + ' 踏。' : '逐梭提综 · ' + shafts + ' 综。')
      : 'WIF 按相同经线历史重建 ' + shafts + ' 综，不保留原穿综。' + (loom?.status === 'invalid' ? ' ' + loom.reason : ''))
      + (colors?.status === 'available' ? ' 保留已存经纬 RGB 色序。'
        : colors?.status === 'invalid' ? ' 不导出色序：' + colors.reason : ' 无可导出的已存色序。')
      + (state.adacadRecovery?.sourceFormat === 'recovery-png-zip'
        ? ' 从 PNG 交接包重建的 WIF 保持像素列序，不含综踏和色序。'
        : ' WIF 经线按 AdaCAD 端号约定逆序编码；PNG 保持已存像素次序。');
}

function renderAdaCadRecoveryPreview() {
  const draft = selectedAdaCadRecoveryDraft();
  renderAdaCadRecoveryExports(draft);
  byId('adacad-recovery-audit').disabled = !draft || !state.bitmapReference || state.busy || Boolean(state.pending);
  byId('adacad-recovery-preview').hidden = !draft;
  if (!draft) return;
  byId('adacad-recovery-caption').textContent = draft.name + ' · ' + draft.columns + ' 经 × ' + draft.rows
    + ' 梭 · ' + (draft.sourceEncoding === 'complete-loom' ? '由完整 Loom 重建' : '已存稿格') + ' · 黑色＝经线在上';
  renderBinaryGrid(byId('adacad-recovery-grid'), draft);
}

function renderAdaCadRecovery() {
  const recovery = state.adacadRecovery;
  const profile = recovery?.sourceFormat === 'recovery-png-zip' ? '本机 PNG 交接 ZIP'
    : recovery?.version === null ? '无版本号的 AdaCAD 旧式文件' : 'AdaCAD ' + recovery?.version;
  const select = byId('adacad-recovery-draft');
  select.replaceChildren();
  const search = byId('adacad-recovery-search');
  const query = search.value.trim().normalize('NFKC').toLocaleLowerCase();
  const matches = (recovery?.recoverable ?? []).flatMap((draft, index) => {
    const searchable = [draft.name, draft.nodeId, draft.draftId, draft.columns + '×' + draft.rows,
      draft.columns + ' x ' + draft.rows, draft.columns + ' 经 ' + draft.rows + ' 梭']
      .join(' ').normalize('NFKC').toLocaleLowerCase();
    return searchable.includes(query) ? [{draft, index}] : [];
  });
  adacadRecoveryMatches = matches.map(match => match.draft);
  for (const {draft, index} of matches) {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = draft.name + ' · 节点 ' + (draft.nodeId ?? '—') + ' · '
      + draft.columns + ' 经 × ' + draft.rows + ' 梭';
    select.append(option);
  }
  if (recovery?.recoverable.length) {
    if (!matches.length) {
      select.value = '';
      select.disabled = true;
      byId('adacad-recovery-draft-info').textContent = '没有匹配「' + search.value.trim() + '」的完整织稿；'
        + '共保留 ' + recovery.recoverable.length + ' 份已验证稿格，源文件与当前工程均未改变。';
      renderAdaCadRecoveryPreview();
      return;
    }
    const previousIndex = Number(select.dataset.selectedIndex);
    const selectedIndex = matches.some(match => match.index === previousIndex) ? previousIndex : matches[0].index;
    select.value = String(selectedIndex);
    select.dataset.selectedIndex = String(selectedIndex);
    const firstSkipped = recovery.skipped.slice(0, 3).map(item => item.name + '：' + item.skippedReason.replace(/。$/u, '')).join('；');
    byId('adacad-recovery-draft-info').textContent = profile + ' · 已保存的完整二值稿 ' + recovery.recoverable.length
      + (query ? ' · 匹配 ' + matches.length + ' 份' : '')
      + (recovery.skipped.length ? ' · 未导出 ' + recovery.skipped.length + ' 个空白稿格／运算图节点' : '')
      + (firstSkipped ? ' · ' + firstSkipped : '')
      + '。见预览下方的 WIF 保留项；不重放运算图。';
    byId('adacad-recovery-status').textContent = recovery.shareId === undefined
      ? recovery.sourceFormat === 'recovery-png-zip'
        ? '已校验 PNG 交接 ZIP 的文件、SHA-256 与 0/255 像素顺序；可以查看、另存 WIF 或再次交接。当前工程未改动。'
        : '本机已完整读取 JSON；来源 .ada 和现有 Floatkeeper 稿均未修改或上传。'
      : '已读取 AdaCAD 分享 #' + recovery.shareId + ' 的已存稿；当前稿未改动或上传。';
    select.disabled = false;
    renderAdaCadRecoveryPreview();
    return;
  }
  if (recovery?.missingSavedDrafts) {
    renderAdaCadRecoveryPreview();
    select.disabled = true;
    const missingFields = recovery.missingSavedFields?.join('、') || 'draft_nodes';
    byId('adacad-recovery-status').textContent = '已读取 AdaCAD 分享 #' + recovery.shareId
      + '（版本 ' + recovery.version + '），但分享文件缺少 ' + missingFields
      + '；没有可恢复的已保存稿格，未生成 WIF。';
    byId('adacad-recovery-draft-info').textContent = '运算图或失败的远程保存不会包含可重建的完整交点；不会从链接 ID、材料或节点名称猜补。';
    return;
  }
  renderAdaCadRecoveryPreview();
  select.disabled = true;
  if (recovery) byId('adacad-recovery-status').textContent = '已读取 ' + profile + '；包含 '
    + recovery.draftNodeCount + ' 个已保存稿节点，未找到可以不猜补交点的完整二值种子稿。';
  byId('adacad-recovery-draft-info').textContent = recovery?.skipped.length
    ? '工程结构已识别，但没有可直接导出的完整二值种子稿。运算图节点不含已计算稿格；本工具不会重新执行 AdaCAD 运算。'
    : '';
}

function revealAdaCadRecovery() {
  byId('source-tools').open = true;
  byId('adacad-recovery').open = true;
}

async function readAdaCadRecoveryFile(file) {
  if (!file || state.busy || state.pending) return;
  revealAdaCadRecovery();
  const revision = ++adacadRecoveryRevision;
  try {
    if (!Number.isSafeInteger(file.size) || file.size > ADACAD_RECOVERY_LIMITS.bytes) {
      throw new RangeError('AdaCAD 项目超过 32 MiB；没有读取或截断。');
    }
    const sourceText = new TextDecoder('utf-8', {fatal: true}).decode(new Uint8Array(await file.arrayBuffer()));
    if (revision !== adacadRecoveryRevision) return;
    const recovery = readAdaCadDraftRecovery(sourceText);
    if (revision !== adacadRecoveryRevision) return;
    delete byId('adacad-recovery-draft').dataset.selectedIndex;
    state.adacadRecovery = recovery;
    renderAdaCadRecovery();
  } catch (error) {
    if (revision !== adacadRecoveryRevision) return;
    byId('adacad-recovery-status').textContent = '项目未读取：' + error.message + ' 当前工作台与上一份有效救援清单保持不变。';
    say('AdaCAD 救援读取失败：' + error.message + ' 当前工作台保持不变。', true);
  } finally {
    if (revision === adacadRecoveryRevision) {
      byId('adacad-recovery-share-read').disabled = state.busy || Boolean(state.pending);
    }
  }
}

async function readAdaCadRecoveryPackageFile(file) {
  if (!file || state.busy || state.pending) return;
  revealAdaCadRecovery();
  const revision = ++adacadRecoveryRevision;
  try {
    if (!Number.isSafeInteger(file.size) || file.size > MAX_HANDOFF_BYTES) {
      throw new RangeError('PNG 交接 ZIP 须不超过 32 MiB；没有读取或截断。');
    }
    const recovery = await readAdaCadRecoveryPackage(file);
    if (revision !== adacadRecoveryRevision) return;
    delete byId('adacad-recovery-draft').dataset.selectedIndex;
    state.adacadRecovery = {...recovery, sourceName: file.name};
    renderAdaCadRecovery();
  } catch (error) {
    if (revision !== adacadRecoveryRevision) return;
    byId('adacad-recovery-status').textContent = 'PNG 交接 ZIP 未读取：' + error.message
      + ' 当前工作台与上一份有效救援清单保持不变。';
    say('AdaCAD PNG 交接包读取失败：' + error.message + ' 当前工作台保持不变。', true);
  }
}

async function readAdaCadShareLink() {
  if (state.busy || state.pending) return;
  const value = byId('adacad-recovery-share-url').value.trim();
  if (!value) {
    byId('adacad-recovery-status').textContent = '请粘贴公开的 AdaCAD 分享链接；本机项目与现有救援清单未改变。';
    byId('adacad-recovery-share-url').focus();
    return;
  }
  const revision = ++adacadRecoveryRevision;
  const button = byId('adacad-recovery-share-read');
  button.disabled = true;
  byId('adacad-recovery-status').textContent = '正在从 AdaCAD 公开读取该分享 ID；不会发送本机稿件…';
  try {
    const recovery = await readAdaCadShare(value, {fetchImpl: fetch});
    if (revision !== adacadRecoveryRevision) return;
    delete byId('adacad-recovery-draft').dataset.selectedIndex;
    state.adacadRecovery = recovery;
    renderAdaCadRecovery();
  } catch (error) {
    if (revision !== adacadRecoveryRevision) return;
    byId('adacad-recovery-status').textContent = 'AdaCAD 分享未读取：' + error.message + ' 当前 Floatkeeper 稿与上一份有效救援清单保持不变。';
    say('AdaCAD 分享未读取：' + error.message + ' 当前工作台保持不变。', true);
  } finally {
    if (revision === adacadRecoveryRevision) button.disabled = state.busy || Boolean(state.pending);
  }
}

function adaCadRecoveryWif(draft) {
  return createAdaCadRecoveredWif(draft).source;
}

async function openAdaCadRecoveryDraft() {
  const draft = selectedAdaCadRecoveryDraft();
  if (!draft || state.busy || state.pending) return;
  try {
    const source = adaCadRecoveryWif(draft);
    const bytes = encoder.encode(source);
    const file = {name: 'adacad-recovered-node-' + (draft.nodeId ?? draft.index + 1) + '.wif',
      size: bytes.byteLength, arrayBuffer: async () => bytes};
    await openFile(file, 3, {focusInspect: true});
  } catch (error) {
    say('恢复出的 WIF 未打开：' + error.message + ' 当前工程保持不变。', true);
  }
}

function downloadAdaCadRecoveryDraft() {
  const draft = selectedAdaCadRecoveryDraft();
  if (!draft || state.busy || state.pending) return;
  try {
    const source = adaCadRecoveryWif(draft);
    const name = 'adacad-recovered-node-' + (draft.nodeId ?? draft.index + 1) + '.wif';
    download(source, 'text/plain;charset=utf-8', '', name);
    byId('adacad-recovery-status').textContent = '已发起另存 ' + name + '；浏览器是否将下载写入磁盘须另行确认。来源工程与工作台稿件未改动。';
  } catch (error) {
    byId('adacad-recovery-status').textContent = '恢复 WIF 未生成：' + error.message + ' 来源工程与工作台稿件未改动。';
    say('恢复 WIF 未生成：' + error.message, true);
  }
}

function downloadAdaCadRecoveryPng() {
  const draft = selectedAdaCadRecoveryDraft();
  if (!draft || state.busy || state.pending) return;
  try {
    const png = createBinaryBitmapPng(draft);
    const name = 'adacad-recovered-node-' + (draft.nodeId ?? draft.index + 1) + '.png';
    download(png, 'image/png', '', name);
    byId('adacad-recovery-status').textContent = '已发起下载 ' + name + '：' + draft.columns + ' 经 × '
      + draft.rows + ' 梭，原保存顺序，黑色＝经线在上。来源文件与当前工程未改动。';
  } catch (error) {
    byId('adacad-recovery-status').textContent = '恢复 PNG 未生成：' + error.message;
  }
}

async function downloadAdaCadRecoveryPackage() {
  const drafts = [...adacadRecoveryMatches];
  if (!drafts.length || state.busy || state.pending) return;
  const operation = begin('正在预检当前筛选中的 ' + drafts.length + ' 份已保存稿，并生成逐格 PNG 交接 ZIP；来源工程和当前稿不变…');
  try {
    const archive = await createAdaCadRecoveryPackage(drafts);
    if (operation !== state.operation) return;
    download(archive.bytes, 'application/zip', '', 'adacad-saved-drawdowns.zip');
    byId('adacad-recovery-status').textContent = '已发起另存 PNG 交接 ZIP：' + archive.count
      + ' 份稿格、' + archive.totalCrossings.toLocaleString() + ' 个交点；包内 manifest 列出尺寸、节点 ID、源稿名与 SHA-256。'
      + '是否落盘由浏览器确认；.ada、当前工程和原稿均未改动或上传。';
  } catch (error) {
    if (operation !== state.operation) return;
    byId('adacad-recovery-status').textContent = 'PNG 交接 ZIP 未生成：' + error.message
      + ' 未生成部分下载，来源工程与工作台保持不变。';
    finish(operation, error);
    return;
  }
  finish(operation);
}

function bitmapConversion() {
  return {threshold: Number(byId('bitmap-threshold').value), invert: byId('bitmap-invert').checked,
    mirrorHorizontal: byId('bitmap-mirror').checked, flipVertical: byId('bitmap-flip').checked,
    orientation: byId('drawdown-text-orientation').value};
}

function readDrawdownText() {
  if (state.busy || state.pending) return;
  const text = byId('drawdown-text-value').value;
  const columns = Number(byId('drawdown-text-columns').value);
  try {
    const parsed = parseBinaryDrawdownText(text, columns);
    byId('drawdown-resample-mode').value = 'source';
    state.bitmapDraft = {name: '文本矩阵', inputKind: 'matrix', columns: parsed.columns, rows: parsed.rows,
      cells: parsed.cells, sourceCells: Uint8Array.from(parsed.cells), pixels: null, sourceText: text,
      sourceColumns: columns, sourceRows: parsed.rows, orientation: byId('drawdown-text-orientation').value};
    renderBitmapDraft();
    byId('drawdown-text-status').textContent = '已解析 ' + parsed.columns + ' 经 × ' + parsed.rows
      + ' 梭；检查预览后再生成 WIF。';
    say('文本矩阵已解析；先检查逐格预览，再生成独立 WIF。');
  } catch (error) {
    byId('drawdown-text-status').textContent = '矩阵未读取：' + error.message + ' 当前稿未改变。';
    say('矩阵未读取：' + error.message + ' 当前稿未改变。', true);
  }
}

function bitmapReference(draft) {
  const name = Array.from(draft.name).filter(character => character.charCodeAt(0) >= 32
    && character.charCodeAt(0) !== 127).join('').trim().slice(0, 80) || '未命名位图';
  const reference = {name: draft.inputKind === 'matrix'
    ? draft.tc2SourceName ?? (draft.textWeaveRevision === undefined ? 'text-matrix-' + draft.orientation : 'local-text-to-weave') : name,
    columns: draft.columns, rows: draft.rows, cells: Uint8Array.from(draft.cells)};
  if (draft.inputKind === 'matrix' && draft.tc2Conversion) {
    reference.conversion = draft.tc2Conversion;
  } else if (draft.inputKind !== 'matrix') {
    reference.conversion = {...bitmapConversion(), resampling: {sourceColumns: draft.resamplingSourceColumns,
      sourceRows: draft.resamplingSourceRows, outputColumns: draft.columns, outputRows: draft.rows, method: draft.resamplingMethod}};
  }
  return reference;
}

function invalidateTc2PackageProvenance() {
  if (state.bitmapDraft?.tc2SourceName) {
    delete state.bitmapDraft.tc2SourceName;
    delete state.bitmapDraft.tc2Conversion;
  }
}

function useBitmapReference() {
  if (!state.bitmapDraft || state.busy || state.pending) return;
  if (!bitmapDraftIsCurrent(state.bitmapDraft)) {
    say('二值输入已变化；请重新生成并核对预览。', true);
    return;
  }
  state.bitmapReference = bitmapReference(state.bitmapDraft);
  state.bitmapAudit = null;
  state.bitmapAuditRecordSha256 = null;
  renderBitmapAudit();
  byId('bitmap-audit-title').focus();
  say('已将二值预览设为核验基准；未生成 WIF，当前工作台未改变。');
}

function downloadTc2Bitmap() {
  const draft = state.bitmapDraft;
  if (!draft || state.busy || state.pending) return;
  if (!bitmapDraftIsCurrent(draft)) { say('二值输入已变化；请重新预览后再导出。', true); return; }
  const matrixInput = draft.inputKind === 'matrix';
  try {
    const tiff = createTc2BitmapTiff({columns: draft.columns, rows: draft.rows, cells: draft.cells});
    const stem = (matrixInput ? 'text-matrix' : draft.name.replace(/[.][^.]+$/u, ''))
      .normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+|[.-]+$/gu, '').slice(0, 100) || 'drawdown';
    download(tiff.bytes, 'image/tiff', '', stem + '-tc2.tif');
    say('已另存 1-bit 黑白 TIFF：' + tiff.columns + ' 经 × ' + tiff.rows
      + ' 梭。TC2 按图像底行到顶行读取，因此文件图像底行对应预览第 1 梭；当前工程与 WIF 未改变。');
  } catch (error) {
    say('TC2 TIFF 未导出：' + error.message + ' 当前预览与工程未改变。', true);
  }
}

function downloadNormalizedBitmapPng() {
  const draft = state.bitmapDraft;
  if (!draft || draft.inputKind !== 'bitmap' || state.busy || state.pending) return;
  if (!draft.conversionReady || !bitmapDraftIsCurrent(draft)) {
    say('像素转换设置已改变；请重建预览后另存 PNG。', true);
    return;
  }
  try {
    const png = createBinaryBitmapPng({columns: draft.columns, rows: draft.rows, cells: draft.cells});
    const stem = draft.name.replace(/[.][^.]+$/u, '').normalize('NFC')
      .replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+|[.-]+$/gu, '').slice(0, 100) || 'drawdown';
    download(png, 'image/png', '', stem + '-ada-import.png');
    say('已另存归一化 PNG：' + draft.columns + ' 经 × ' + draft.rows + ' 梭，灰阶仅含黑 0／白 255。它逐格对应当前预览，可在 AdaCAD 的 bitmap draft 入口继续设计；原图、WIF 和当前工程均未改动。');
  } catch (error) {
    say('归一化 PNG 未导出：' + error.message + ' 当前预览与工程未改变。', true);
  }
}

async function downloadTc2Handoff() {
  const draft = state.bitmapDraft;
  if (!draft || state.busy || state.pending) return;
  if (!bitmapDraftIsCurrent(draft)) { say('文字组织输入已变化；请重新预览后再导出。', true); return; }
  const matrixInput = draft.inputKind === 'matrix';
  if (matrixInput && (draft.sourceText !== byId('drawdown-text-value').value
    || draft.sourceColumns !== Number(byId('drawdown-text-columns').value)
    || draft.orientation !== byId('drawdown-text-orientation').value)) {
    say('矩阵内容、尺寸或方向已改变；请重新解析并核对预览。', true);
    return;
  }
  try {
    const reference = bitmapReference(draft);
    const archive = await createTc2HandoffPackage({columns: reference.columns, rows: reference.rows,
      cells: reference.cells, sourceName: reference.name,
      ...(reference.conversion ? {conversion: reference.conversion} : {})});
    const stem = (matrixInput ? 'text-matrix' : draft.name.replace(/[.][^.]+$/u, ''))
      .normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.-]+|[.-]+$/gu, '').slice(0, 96) || 'drawdown';
    download(archive, 'application/zip', '', stem + '-tc2-handoff.zip');
    say('已打包 TC2 交接 ZIP：TIFF、逐梭人工复核页、最终二值格网、说明和 SHA-256 清单；当前工程与 WIF 未改变。');
  } catch (error) {
    say('TC2 交接包未导出：' + error.message + ' 当前预览与工程未改变。', true);
  }
}

const bitmapHypothesisLabels = {identity: '原方向', horizontal: '水平镜像', vertical: '垂直翻转', both: '水平 + 垂直翻转',
  inverse: '反色', 'horizontal-inverse': '水平镜像 + 反色', 'vertical-inverse': '垂直翻转 + 反色',
  'both-inverse': '水平 + 垂直翻转 + 反色'};

function renderBitmapAudit() {
  const reference = state.bitmapReference;
  const panel = byId('bitmap-audit');
  panel.hidden = !reference;
  renderBitmapAuditInspector();
  const idle = !state.busy && !state.pending;
  byId('bitmap-audit-file').disabled = !idle;
  byId('bitmap-audit-wif').disabled = !idle || !reference;
  byId('bitmap-audit-ada').disabled = !idle || !reference;
  byId('adacad-recovery-audit').disabled = !idle || !reference || !selectedAdaCadRecoveryDraft();
  byId('bitmap-reference-download').disabled = !idle || !reference;
  byId('bitmap-audit-clear').disabled = !idle;
  byId('bitmap-audit-run').disabled = !idle || !reference || !state.model;
  byId('bitmap-audit-download').disabled = !idle || !state.bitmapAudit?.result || !state.bitmapAudit?.sha256;
  renderBitmapReconciliation(idle);
  if (!reference) return;
  byId('bitmap-audit-reference').textContent = '二值基准：' + reference.name + ' · ' + reference.columns + ' 经 × ' + reference.rows + ' 梭'
    + (reference.conversion ? ' · ' + bitmapReferenceConversionLabel(reference.conversion) : ' · 未记录图像转换')
    + (state.bitmapAuditRecordSha256 ? ' · 已有关联回读 WIF 指纹' : '');
  const audit = state.bitmapAudit;
  byId('bitmap-audit-target').textContent = audit
    ? (audit.kind === 'ada' ? '核验对象（AdaCAD 已保存稿格）：'
      : audit.detached ? '核验对象（只读文件）：' : '核验对象（工作台当前稿）：') + audit.name
    : '核验对象：尚未选择';
  if (!audit) {
    byId('bitmap-audit-status').textContent = '可核验回导 WIF、AdaCAD 完整已保存稿，或工作台当前稿。'
      + (state.bitmapAuditRecordSha256 ? ' 比较后将核对是否为记录中的同一份 WIF。' : '');
    return;
  }
  const {result, model, sha256} = audit;
  if (!result) {
    byId('bitmap-audit-status').textContent = '尺寸不一致：二值基准为 ' + reference.columns + ' 经 × '
      + reference.rows + ' 梭，' + (audit.kind === 'ada' ? '选中稿格' : '被核验的 WIF') + '为 ' + model.columns + ' 经 × ' + model.rows
      + ' 梭。未逐格比较；不会裁切或缩放。';
    return;
  }
  const best = result.bestTransforms.map(key => bitmapHypothesisLabels[key]).join('、');
  const witnesses = result.transforms[0].mismatches.map(mismatch => '第 ' + mismatch.row + ' 梭／第 '
    + mismatch.column + ' 经（基准 ' + mismatch.expected + ' → 回读 ' + mismatch.actual + '）').join('；');
  const identity = audit.kind === 'ada' ? '按 .ada 内已存次序读取，不重算运算图或应用 CAD 视图原点。'
    : state.bitmapAuditRecordSha256
    ? sha256 === state.bitmapAuditRecordSha256
      ? '被核验 WIF 的 SHA-256 与记录一致。'
      : '被核验 WIF 的 SHA-256 与记录不同；下面是所选文件的新重算结果。'
    : '';
  byId('bitmap-audit-status').textContent = identity + (result.identityMismatchCount === 0
    ? '原方向逐格一致：' + (reference.columns * reference.rows) + ' 个交点无差异。'
    : '原方向逐格不一致：' + result.identityMismatchCount + ' 处不同；' + (result.exact
      ? '在“' + best + '”下可以逐格对齐（仅诊断，不改稿）。'
      : '有限变换中最少仍有 ' + result.bestMismatchCount + ' 处不同（' + best + '）。')
      + ' 原方向交点举例：' + witnesses);
}

function canRetryBitmapPairs(audit) {
  return Boolean(audit?.model?.treadling && audit.reconciliation?.status === 'unrepresentable' && !audit.triedPairs);
}

function renderBitmapReconciliation(idle) {
  const audit = state.bitmapAudit;
  const eligible = Boolean(state.bitmapReference && audit?.wifSource && audit.result?.identityMismatchCount && !audit.result.exact);
  byId('bitmap-reconcile').hidden = !eligible;
  byId('bitmap-reconcile-run').disabled = !eligible || !idle || Boolean(audit?.reconciliation);
  const canRetry = eligible && canRetryBitmapPairs(audit);
  byId('bitmap-reconcile-pair-option').hidden = !canRetry;
  byId('bitmap-reconcile-pairs').disabled = !canRetry || !idle;
  const result = eligible ? audit.reconciliation : null;
  const floats = byId('bitmap-reconcile-floats');
  const before = result?.status === 'reconciled' ? audit.analysis : null;
  const after = result?.status === 'reconciled' ? audit.candidateAnalysis : null;
  floats.hidden = !before || !after;
  if (before && after) {
    byId('bitmap-reconcile-float-limit').textContent = '非周期 F=' + before.limit;
    byId('bitmap-reconcile-before-warp').textContent = before.longestWarp ?? '不定';
    byId('bitmap-reconcile-after-warp').textContent = after.longestWarp ?? '不定';
    byId('bitmap-reconcile-before-weft').textContent = before.longestWeft ?? '不定';
    byId('bitmap-reconcile-after-weft').textContent = after.longestWeft ?? '不定';
    byId('bitmap-reconcile-before-violations').textContent = String(before.violationCount);
    byId('bitmap-reconcile-after-violations').textContent = String(after.violationCount);
  }
  const save = byId('bitmap-reconcile-download');
  save.hidden = result?.status !== 'reconciled' || !audit.candidateAnalysis;
  save.disabled = save.hidden || !idle;
  const status = byId('bitmap-reconcile-status');
  const witnesses = byId('bitmap-reconcile-witnesses');
  status.dataset.tone = result?.status === 'unrepresentable' || audit?.reconciliationError ? 'error' : 'normal';
  witnesses.replaceChildren();
  witnesses.hidden = true;
  if (!eligible) { status.textContent = ''; return; }
  if (audit.reconciliationError) { status.textContent = audit.reconciliationError; return; }
  if (!result) {
    status.textContent = '先求解，再自行决定是否下载；不会覆盖文件或当前工程。';
    return;
  }
  if (result.status === 'reconciled') {
    const picks = result.changedRows.slice(0, 12).join('、');
    status.textContent = result.changedCells + ' 处差异已归零，改动 ' + result.changedRows.length
      + ' 梭（' + picks + (result.changedRows.length > 12 ? ' 等' : '')
      + '）。副本重解析后全部交点与基准一致；原回导文件与当前工程未改。';
    if (before && after) status.textContent += ' 同一 F=' + before.limit + ' 扫描，超限段 '
      + before.violationCount + ' → ' + after.violationCount + '。';
    if (result.newPairs?.length) {
      status.textContent += ' ' + result.newPairs.length + ' 梭使用原稿未用过的双踏组合；请核对是否能同时踩下。'
        + (result.newPairs.length > 12 ? ' 以下列出前 12 梭。' : '');
      for (const {pick, treadles} of result.newPairs.slice(0, 12)) {
        const item = document.createElement('li');
        item.textContent = '第 ' + pick + ' 梭：踏板 ' + treadles.join(' + ');
        witnesses.append(item);
      }
      witnesses.hidden = false;
    }
  } else if (result.status === 'unrepresentable') {
    status.textContent = result.blockedRows.length + ' 梭无法用原穿综及所列动作域表达；没有生成部分稿。'
      + (result.blockedRows.length > 12 ? ' 以下列出前 12 梭。' : '');
    for (const {pick, reason} of result.blockedRows.slice(0, 12)) {
      const item = document.createElement('li');
      item.textContent = '第 ' + pick + ' 梭：' + reason;
      witnesses.append(item);
    }
    witnesses.hidden = false;
  } else status.textContent = '回导稿已与二值基准一致；没有生成副本。';
}

async function reconcileAuditedWif(allowNewPairs = false) {
  const audit = state.bitmapAudit;
  const reference = state.bitmapReference;
  if (!audit?.wifSource || !audit.result?.identityMismatchCount || audit.result.exact
    || !reference || state.busy || state.pending
    || (allowNewPairs ? !canRetryBitmapPairs(audit) : Boolean(audit.reconciliation))) return;
  const {columns, rows, cells} = reference;
  audit.reconciliationError = null;
  audit.triedPairs = allowNewPairs;
  audit.candidateAnalysis = null;
  const operation = begin(allowNewPairs ? '正在查找精确匹配的原踏板双踏组合…'
    : '正在保留回导稿穿综，按原方向二值基准重建逐梭动作…');
  try {
    const {reconciliation} = await request({type: 'reconcile-bitmap-wif', source: audit.wifSource,
      reference: {columns, rows, cells}, allowNewPairs}, operation);
    if (operation !== state.operation || audit !== state.bitmapAudit || reference !== state.bitmapReference) return;
    audit.reconciliation = reconciliation;
    if (reconciliation.status === 'reconciled') {
      const candidate = validResponse(await request({type: 'load', source: reconciliation.source,
        limit: audit.analysis?.limit ?? state.limit}, operation));
      if (operation !== state.operation || audit !== state.bitmapAudit || reference !== state.bitmapReference) return;
      audit.candidateAnalysis = candidate.analysis;
    }
    say('回导 WIF 校正已计算；结果显示在二值核验面板。当前工程未改。');
  } catch (error) {
    if (operation === state.operation) {
      audit.reconciliation = null;
      audit.candidateAnalysis = null;
      audit.reconciliationError = '未生成校正 WIF：' + error.message;
    }
  } finally { finish(operation); }
}

function downloadReconciledBitmapWif() {
  const audit = state.bitmapAudit;
  if (state.busy || state.pending || audit?.reconciliation?.status !== 'reconciled' || !audit.candidateAnalysis) return;
  const name = (audit.name.replace(/[.]wif$/iu, '') || 'floatkeeper') + '-bitmap-corrected.wif';
  download(audit.reconciliation.source, 'text/plain;charset=utf-8', '', name);
  say('已另存校正 WIF 副本；原回导文件与当前工程未改。');
}

function renderBitmapAuditInspector() {
  const canvas = byId('bitmap-audit-preview');
  const audit = state.bitmapAudit;
  const visible = Boolean(audit?.result);
  byId('bitmap-audit-figure').hidden = !visible;
  canvas.hidden = !visible;
  if (!visible || audit.inspector) return;
  const select = byId('bitmap-audit-hypothesis');
  select.replaceChildren(...audit.result.transforms.map(({key, mismatchCount}) => {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = bitmapHypothesisLabels[key] + ' · ' + mismatchCount + ' 处不同';
    return option;
  }));
  select.value = 'identity';
  selectBitmapHypothesis('identity');
}

function selectBitmapHypothesis(key) {
  const audit = state.bitmapAudit;
  const reference = state.bitmapReference;
  if (!audit?.result || !audit.result.transforms.some(option => option.key === key)) return;
  const {columns, rows} = reference;
  const view = buildBitmapAuditView({expected: reference.cells, actual: audit.model.cells, columns, rows, key});
  audit.inspector = view;
  const canvas = byId('bitmap-audit-preview');
  canvas.width = columns; canvas.height = rows;
  const image = canvas.getContext('2d').createImageData(columns, rows);
  const palette = [[255, 255, 255, 255], [34, 41, 35, 255], [188, 89, 52, 255]];
  for (let index = 0; index < view.received.length; index += 1) {
    const color = view.aligned[index] === view.received[index] ? view.received[index] : 2;
    image.data.set(palette[color], index * 4);
  }
  canvas.getContext('2d').putImageData(image, 0, 0);
  byId('bitmap-audit-row').max = String(rows);
  byId('bitmap-audit-column').max = String(columns);
  locateBitmapAuditCell(view.offsets[0] ?? 0);
}

function bitmapAuditRank(offsets, index) {
  let start = 0, end = offsets.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (offsets[middle] < index) start = middle + 1;
    else end = middle;
  }
  return start;
}

function drawBitmapAuditDetail(canvas, cells, view, columns, rows, row, column) {
  const width = Math.min(columns, 17), height = Math.min(rows, 11), size = 22;
  const left = Math.max(0, Math.min(columns - width, column - Math.floor(width / 2)));
  const top = Math.max(0, Math.min(rows - height, row - Math.floor(height / 2)));
  canvas.width = width * size; canvas.height = height * size;
  const context = canvas.getContext('2d');
  for (let localRow = 0; localRow < height; localRow += 1) {
    for (let localColumn = 0; localColumn < width; localColumn += 1) {
      const index = (top + localRow) * columns + left + localColumn;
      const pixelLeft = localColumn * size, pixelTop = localRow * size;
      context.fillStyle = cells[index] ? '#222923' : '#ffffff';
      context.fillRect(pixelLeft, pixelTop, size, size);
      context.strokeStyle = '#8b9a91'; context.lineWidth = .6;
      context.strokeRect(pixelLeft + .5, pixelTop + .5, size - 1, size - 1);
      if (view.aligned[index] !== view.received[index]) {
        context.fillStyle = '#bc5934';
        context.fillRect(pixelLeft + 2, pixelTop + 2, 4, 4);
      }
    }
  }
  context.strokeStyle = '#009dad'; context.lineWidth = 2.5;
  context.strokeRect((column - left) * size + 1.5, (row - top) * size + 1.5, size - 3, size - 3);
}

function locateBitmapAuditCell(index) {
  const view = state.bitmapAudit?.inspector;
  if (!view || !Number.isSafeInteger(index) || index < 0 || index >= view.received.length) return;
  const {columns, rows} = state.bitmapReference;
  const row = Math.floor(index / columns), column = index % columns;
  const rank = bitmapAuditRank(view.offsets, index);
  const differs = view.offsets[rank] === index;
  const {horizontal, vertical, invert} = view.transform;
  view.index = index;
  byId('bitmap-audit-row').value = String(row + 1);
  byId('bitmap-audit-column').value = String(column + 1);
  byId('bitmap-audit-prev').disabled = rank === 0;
  byId('bitmap-audit-next').disabled = rank + Number(differs) >= view.offsets.length;
  const marker = byId('bitmap-audit-marker');
  marker.style.left = ((column + .5) / columns * 100) + '%';
  marker.style.top = ((row + .5) / rows * 100) + '%';
  byId('bitmap-audit-cell').textContent = '第 ' + (row + 1) + ' 梭／第 ' + (column + 1) + ' 经：基准 '
    + view.aligned[index] + ' → 回读 ' + view.received[index] + '。'
    + (differs ? '第 ' + (rank + 1) + ' / ' + view.offsets.length + ' 处差异。' : '此格一致；全稿 ' + view.offsets.length + ' 处差异。')
    + (horizontal || vertical || invert ? ' 基准原坐标：第 ' + (vertical ? rows - row : row + 1)
      + ' 梭／第 ' + (horizontal ? columns - column : column + 1) + ' 经' + (invert ? '（已反色显示）。' : '。') : '');
  drawBitmapAuditDetail(byId('bitmap-audit-expected'), view.aligned, view, columns, rows, row, column);
  drawBitmapAuditDetail(byId('bitmap-audit-received'), view.received, view, columns, rows, row, column);
}

function stepBitmapAuditCell(direction) {
  const view = state.bitmapAudit?.inspector;
  if (!view) return;
  const rank = bitmapAuditRank(view.offsets, view.index);
  const next = direction < 0 ? rank - 1 : rank + Number(view.offsets[rank] === view.index);
  locateBitmapAuditCell(view.offsets[next]);
}

async function auditBitmapTarget({model, analysis, name, bytes, detached, wifSource}, operation) {
  const reference = state.bitmapReference;
  const sameSize = model.columns === reference.columns && model.rows === reference.rows;
  const digest = sameSize ? await crypto.subtle.digest('SHA-256', bytes) : null;
  if (operation !== state.operation) return;
  const result = sameSize ? compareBitmapCells({expected: reference.cells, actual: model.cells,
    columns: model.columns, rows: model.rows}) : null;
  const sha256 = digest && Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  state.bitmapAudit = {model, analysis, name, detached, result, sha256, wifSource};
    say(!result ? '二值基准与被核验的 WIF 尺寸不一致；工作台当前稿未改变。'
    : result.identityMismatchCount === 0 ? '原方向逐格一致；工作台当前稿未改变。'
      : '原方向存在差异；工作台当前稿未改变。', !result || result.identityMismatchCount !== 0);
}

function showAdaCadBitmapAudit() {
  if (!state.bitmapReference || state.busy || state.pending) return;
  revealAdaCadRecovery();
  byId('adacad-recovery-file').focus();
}

function auditAdaCadRecoveryDraft() {
  const model = selectedAdaCadRecoveryDraft();
  const reference = state.bitmapReference;
  if (!model || !reference || state.busy || state.pending) return;
  const result = model.columns === reference.columns && model.rows === reference.rows
    ? compareBitmapCells({expected: reference.cells, actual: model.cells, columns: model.columns, rows: model.rows}) : null;
  state.bitmapAudit = {kind: 'ada', model, name: model.name + ' · 节点 ' + (model.nodeId ?? '—'), detached: true, result};
  renderBitmapAudit();
  byId('bitmap-audit-title').focus();
}

async function runBitmapAudit() {
  if (!state.bitmapReference || !state.model || state.busy || state.pending) return;
  const operation = begin('正在比较二值基准与工作台当前稿…');
  let failure;
  try {
    await auditBitmapTarget({model: state.model, analysis: state.analysis, name: state.name,
      bytes: encoder.encode(state.source), detached: false}, operation);
  } catch (error) { failure = error; }
  finally { finish(operation, failure); }
}

function downloadBitmapAuditRecord() {
  const audit = state.bitmapAudit;
  if (!state.bitmapReference || !audit?.result || !audit.sha256 || state.busy || state.pending) return;
  try {
    const record = createBitmapAuditRecord({reference: state.bitmapReference, audit: audit.result, currentWifSha256: audit.sha256});
    download(JSON.stringify(record, null, 2) + '\n', 'application/json;charset=utf-8', '', 'floatkeeper-bitmap-audit.json');
    say('已下载二值核验 JSON；指纹来自实际参与比较的 WIF，不含 WIF 文本或原图／矩阵字节。');
  } catch (error) { say('二值核验记录未导出：' + error.message, true); }
}

function bitmapReferenceConversionLabel(conversion) {
  return ['阈值 ' + conversion.threshold,
    conversion.invert ? '反色' : '',
    conversion.mirrorHorizontal ? '水平镜像' : '',
    conversion.flipVertical ? '垂直翻转' : '',
    conversion.orientation !== 'original' ? DRAWDOWN_ORIENTATION_LABELS[conversion.orientation] : '原方向',
    conversion.resampling && conversion.resampling.method !== 'none'
      ? (conversion.resampling.method === 'nearest' ? '最近邻' : '面积多数') + '重采样' : '未重采样']
    .filter(Boolean).join(' · ');
}

function downloadBitmapReference() {
  if (!state.bitmapReference || state.busy || state.pending) return;
  try {
    const record = createBitmapReferenceRecord({reference: state.bitmapReference});
    download(JSON.stringify(record, null, 2) + '\n', 'application/json;charset=utf-8', '', 'floatkeeper-bitmap-reference.json');
    say('已导出可复用二值基准 JSON；可随校正 PNG 交给上传后的回导核验。只包含组织网格和转换设置，不含原图或 WIF；不判定差异来源。');
  } catch (error) { say('可复用二值基准未导出：' + error.message, true); }
}

async function loadBitmapAuditRecord(file) {
  if (!file || state.busy || state.pending) return;
  const operation = begin('正在读取二值核验 JSON…');
  try {
    if (file.size > 2 * 1024 * 1024) throw new RangeError('二值核验记录超过 2 MiB；没有读取。');
    const text = new TextDecoder('utf-8', {fatal: true}).decode(new Uint8Array(await file.arrayBuffer()));
    const record = readBitmapAuditRecord(text);
    if (operation !== state.operation) return;
    state.bitmapReference = record.reference;
    state.bitmapAudit = null;
    state.bitmapAuditRecordSha256 = record.currentWifSha256;
    say(record.referenceOnly
      ? '已载入可复用二值基准 ' + record.reference.columns + ' 经 × ' + record.reference.rows
        + ' 梭及转换设置；不含原图或 WIF。请选入 CAD 回导 WIF 复核。'
      : '已载入 WIF 回读二值基准记录；请选择要重新核验的 WIF。');
  } catch (error) {
    if (operation === state.operation) say('二值核验记录未载入：' + error.message + ' 当前稿未改变。', true);
  } finally { finish(operation); }
}

async function auditBitmapWifFile(file) {
  if (!file || !state.bitmapReference || state.busy || state.pending) return;
  const operation = begin('正在只读读取回导 WIF；当前工程不会替换…');
  try {
    if (file.size > MAX_BYTES) throw new RangeError('回导 WIF 超过 8 MiB；没有读取。');
    const bytes = await file.arrayBuffer();
    const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    const result = await loadSource(source, {limit: state.limit, start: 0, end: null, maxChanges: state.maxChanges}, operation);
    if (operation !== state.operation) return;
    await auditBitmapTarget({model: result.model, analysis: result.analysis, name: file.name,
      bytes, detached: true, wifSource: source}, operation);
  } catch (error) {
    if (operation === state.operation) say('回导 WIF 未核验：' + error.message + ' 当前工程未改变。'
      + (state.bitmapAudit ? ' 面板仍显示上一次成功读取的文件。' : ''), true);
  } finally { finish(operation); }
}

async function readBitmapFile(file) {
  if (!file || state.busy || state.pending) return;
  const operation = begin('正在本机读取位图；当前稿暂不替换…');
  let image;
  try {
    if (file.size > 16 * 1024 * 1024) throw new RangeError('位图文件超过 16 MiB；没有解码。');
    if (!isBitmapFile(file)) {
      throw new TypeError('只接受 PNG、JPEG、BMP 或 GIF 位图。');
    }
    const decoder = globalThis.createImageBitmap;
    if (typeof decoder !== 'function') throw new Error('当前浏览器没有可用的本机位图解码器。');
    image = await decoder(file);
    if (operation !== state.operation) return;
    if (!Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height)
      || image.width < 1 || image.height < 1 || image.width > 1024 || image.height > 1024) {
      throw new RangeError('位图宽高必须各在 1–1024 像素内；不会静默缩放。');
    }
    const columns = image.width; const rows = image.height;
    const canvas = document.createElement('canvas'); canvas.width = columns; canvas.height = rows;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, columns, rows).data;
    state.bitmapDraft = {name: file.name, inputKind: 'bitmap', columns, rows, sourceColumns: columns, sourceRows: rows,
      orientation: 'original', pixels: new Uint8ClampedArray(pixels), cells: null};
    byId('bitmap-threshold').value = 128; byId('bitmap-invert').checked = false;
    byId('bitmap-mirror').checked = false; byId('bitmap-flip').checked = false;
    byId('drawdown-text-orientation').value = 'original';
    byId('drawdown-resample-mode').value = 'source';
    byId('drawdown-resample-method').value = 'nearest';
    renderBitmapDraft();
    say('已读取位图；检查预览后，可仅设为核验基准，或生成独立 WIF。');
  } catch (error) {
    if (operation === state.operation) say('位图未读取：' + error.message + ' 当前稿未改变。', true);
  } finally {
    image?.close?.();
    finish(operation);
  }
}

function isBitmapFile(file) {
  return Boolean(file && (['image/png', 'image/jpeg', 'image/bmp', 'image/gif'].includes(file.type)
    || /[.](?:png|jpe?g|bmp|gif)$/iu.test(file.name)));
}

async function importBitmap() {
  const draft = state.bitmapDraft;
  if (!draft || state.busy || state.pending) return;
  if (!bitmapDraftIsCurrent(draft)) {
    say('二值输入已变化；请重新预览后再生成 WIF。', true);
    return;
  }
  const matrixInput = draft.inputKind === 'matrix';
  const inputLabel = draft.textWeaveRevision !== undefined ? '文字组织' : matrixInput ? '文本矩阵' : '位图';
  const operation = begin('正在生成并重读' + inputLabel + ' WIF；当前稿暂不替换…');
  try {
    const reference = bitmapReference(draft);
    const generated = createBitmapWif({columns: reference.columns, rows: reference.rows, cells: reference.cells,
      sourceName: reference.name, ...(reference.conversion ? {conversion: reference.conversion} : {})});
    const settings = {limit: 3, start: 0, end: generated.rows - 1, maxChanges: 8, bitmapReference: reference,
      reductionTarget: draft.targetShaftCapacity};
    const result = await loadSource(generated.source, settings, operation);
    if (operation !== state.operation) return;
    const name = (draft.name.replace(/[.][^.]+$/u, '') || 'drawdown') + (matrixInput ? '-matrix.wif' : '-bitmap.wif');
    if (hasUnexportedWork()) {
      state.pending = {result, source: generated.source, name, settings};
      renderReplacement();
      say(inputLabel + '已生成并通过完整 WIF 重读；当前工程仍未保存，请先保留或明确替换。');
      byId('replace-cancel').focus();
      finish(operation);
      return;
    }
    commit(result, generated.source, name, settings);
    const reductionHint = settings.reductionTarget && generated.shafts > settings.reductionTarget
      ? generated.shafts <= 12 && settings.reductionTarget <= 12
        ? '已将 ' + settings.reductionTarget + ' 综预选为少综重穿综目标；选择「03 全稿修补」即可比较独立候选。'
        : '该目标超出当前有界重穿综求解范围（最多 12 片原综）；没有自动压缩或改稿。'
      : '';
    say('已打开' + inputLabel + ' WIF：' + generated.columns + ' 经 × ' + generated.rows + ' 梭，共 '
      + generated.shafts + ' 个等价经线历史。' + (reductionHint ? ' ' + reductionHint : '') + assessment(result.analysis));
  } catch (error) { say(inputLabel + ' WIF 未生成：' + error.message + ' 当前稿未改变。', true); }
  finish(operation);
}

function resetReductionChoice() {
  byId('reduction-allow-plain-weave').checked = false;
  state.reduction = null;
  state.treadleReduction = null;
}

function setReductionTargetHint(target) {
  if (!Number.isSafeInteger(target) || target < 1 || target > 12) return;
  const select = byId('reduction-shafts');
  if (!Array.from(select.options).some(option => Number(option.value) === target)) {
    const option = document.createElement('option');
    option.value = String(target);
    option.textContent = target + ' 综 · 目标机台上限';
    select.append(option);
  }
  select.value = String(target);
}

function commit(result, source, name, settings) {
  stopRecoveryForProject(settings.recoveryVersion ?? null);
  resetReductionChoice();
  if (settings.reductionTarget < result.model.shafts) setReductionTargetHint(settings.reductionTarget);
  state.regionSelection = null; state.regionDrag = null; setRegionDragMode(false, false);
  state.source = source; state.original = settings.originalSource ?? source;
  state.bitmapDraft = null;
  if (settings.bitmapReference) state.bitmapReference = settings.bitmapReference;
  if (settings.bitmapReference) state.bitmapAuditRecordSha256 = null;
  state.bitmapAudit = null;
  renderBitmapDraft();
  renderBitmapAudit();
  state.treadleDelivery = settings.treadlePlan ? {source: settings.originalSource ?? source, snapshot: result.treadleDelivery,
    record: result.treadleDelivery.record, baselineVerified: Boolean(settings.originalSource),
    sourceWif: settings.treadleSourceWif ?? null, verification: result.treadleDelivery?.verification ?? null,
    notice: '', error: false} : null;
  state.progressPackage = settings.importedProgressPackage ?? null;
  state.threadingRepairPackage = settings.importedThreadingRepairPackage ?? null;
  state.threadingUndo = settings.threadingUndo ?? null;
  state.structuralPrevious = settings.structuralPreviousSource ?? '';
  state.structuralPreviousPickChange = settings.structuralPreviousPickChange ?? null;
  state.previous = state.threadingUndo?.previousSource
    ?? (settings.previousSource && settings.previousSource !== source ? settings.previousSource : '');
  if (state.structuralPrevious) state.previous = '';
  state.name = name;
  byId('handoff-use-profile').checked = false;
  byId('profile-max-changed-cells').value = '';
  byId('profile-preserve-period').checked = false;
  state.checkpoints = Array.isArray(settings.checkpoints) ? settings.checkpoints.map(checkpoint => ({...checkpoint})) : [];
  state.checkpointReview = null;
  byId('sample-provenance').hidden = !knownDraftAttribution(source);
  byId('sample-provenance-weavedraft').hidden = !/^1=Original WIF sample: weaveDraft R package 0\.1\.0\.$/mu.test(source);
  const atwaterSample = settings.atwaterSample === true;
  byId('tabby-sample-guide').hidden = !atwaterSample;
  byId('tabby-action-first').value = atwaterSample ? '5' : '';
  byId('tabby-action-second').value = atwaterSample ? '6' : '';
  if (atwaterSample) {
    byId('tabby-every').value = '1';
    byId('tabby-placement').value = 'before';
    byId('tabby-cadence').value = 'alternating';
    byId('tabby-order').value = 'first-second';
  }
  byId('tabby-color-a').value = '';
  byId('tabby-color-b').value = '';
  state.motifs = null;
  byId('motif-match-colors').checked = false;
  byId('sheet-shaft-order').value = settings.shaftOrder?.join(', ') ?? ''; state.sheetSource = source;
  state.lockedPicks = new Set(settings.lockedPicks ?? []);
  state.protectedRegions = validateProtectedRegions(settings.protectedRegions ?? [], result.model.columns, result.model.rows);
  state.protectedMask = protectedCellMask(state.protectedRegions, result.model.columns, result.model.rows);
  for (const id of ['region-start-row', 'region-end-row', 'region-start-column', 'region-end-column']) byId(id).value = 1;
  state.detailWindow = null; state.detailFits.clear();
  state.editRevision = settings.recoveryVersion ? 1 : 0; state.exportedRevision = 0;
  if (settings.recoveryVersion) recovery.savedRevision = state.editRevision;
  state.pending = null; state.pendingProjectExport = null; state.profile = null; state.tabby = null;
  state.pickEditorModel = null;
  state.model = result.model; state.analysis = result.analysis;
  state.candidate = settings.candidatePackage ? result.candidate : null; state.preview = Boolean(state.candidate);
  state.colors = result.colors ?? null; state.review = null; state.handoff = null; state.handoffMerge = null; state.checkpointReview = null; state.targetSearch = null; state.traceTarget = null;
  byId('handoff-record-status').textContent = ''; byId('handoff-record-status').dataset.tone = 'normal';
  byId('handoff-status').textContent = handoffPrompt;
  byId('handoff-shaft-order').value = '';
  state.row = 0; state.column = 0; state.limit = settings.limit; state.start = settings.start;
  state.end = settings.end ?? result.model.rows - 1; state.maxChanges = settings.maxChanges; state.selectedViolation = -1;
  state.maxChangedCells = settings.maxChangedCells ?? null;
  state.sequenceActionDomain = settings.sequenceActionDomain ?? DEFAULT_SEQUENCE_DOMAIN;
  byId('sequence-budget').value = state.maxChangedCells === null ? '' : String(state.maxChangedCells);
  invalidateRaster(); render(); workspace.show(atwaterSample ? 'deliver' : state.candidate ? 'compare' : 'inspect');
  if (atwaterSample) byId('tabby-title').focus();
  restoreImportedHandoffReview(settings);
}

function restoreImportedHandoffReview(settings) {
  const bundle = settings.handoffReviewPackage;
  if (!bundle) return;
  state.handoff = {review: bundle.review, source: state.source, returnedSource: bundle.returnedWif,
    rawReturnedSource: bundle.returnedWif, returnedName: 'returned.wif', visible: 25,
    selectedRows: new Set(), mappedOrder: bundle.returnedShaftOrder ?? null};
  useHandoffProfile(bundle.review.profileComparison?.limits);
  byId('handoff-status').textContent = '已从复核包载入当前稿与回导稿；两份 WIF 均已在本机重算。';
  byId('handoff-record-status').textContent = '复核包中的 JSON 已随两份 WIF 重新核验。';
  renderHandoff(); controls();
  workspace.show('deliver');
  byId('handoff-title').focus();
}

async function openFile(file, defaultFloatLimit = 3, {atwaterSample = false, recoveryVersion = null, focusInspect = false, sampleSequenceDomain} = {}) {
  if (!file) return;
  const operation = begin('正在本机读取并完整检查文件；当前稿暂不替换…');
  try {
    const zipName = !recoveryVersion && /[.]zip$/i.test(file.name);
    if (file.size > (zipName ? MAX_HANDOFF_BYTES : MAX_PROJECT_BYTES)) {
      throw new RangeError(zipName ? '交接包超过 32 MiB；没有载入或截断。' : '工程超过 32 MiB；没有载入或截断。');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (operation !== state.operation) return;
    const isZip = zipName || bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
    let settings; let checkedCandidate = null;
    if (isZip) {
      let tc2Package;
      try { tc2Package = await readTc2HandoffPackage(bytes); } catch { tc2Package = null; }
      if (operation !== state.operation) return;
      if (tc2Package) {
        const sourceText = Array.from({length: tc2Package.drawdown.rows}, (_unused, row) =>
          Array.from(tc2Package.drawdown.cells.slice(row * tc2Package.drawdown.columns,
            (row + 1) * tc2Package.drawdown.columns)).join('')).join('\n');
        byId('drawdown-text-columns').value = String(tc2Package.drawdown.columns);
        byId('drawdown-text-value').value = sourceText;
        byId('drawdown-text-orientation').value = 'original';
        byId('drawdown-resample-mode').value = 'source';
        state.bitmapDraft = {name: tc2Package.name, inputKind: 'matrix', columns: tc2Package.drawdown.columns,
          rows: tc2Package.drawdown.rows, cells: Uint8Array.from(tc2Package.drawdown.cells),
          sourceCells: Uint8Array.from(tc2Package.drawdown.cells), pixels: null, sourceText,
          sourceColumns: tc2Package.drawdown.columns, sourceRows: tc2Package.drawdown.rows, orientation: 'original',
          tc2SourceName: tc2Package.name, tc2Conversion: tc2Package.drawdown.conversion};
        renderBitmapDraft();
        byId('drawdown-text-status').textContent = '已核对 TC2 交接 ZIP：manifest、SHA-256、TIFF 与格网一致'
          + (tc2Package.reviewAvailable ? '、人工复核页一致；' : '；旧版包未附人工复核页；')
          + tc2Package.drawdown.columns + ' 经 × ' + tc2Package.drawdown.rows + ' 梭。'
          + (tc2Package.drawdown.conversion
            ? ' 来源像素转换：阈值 ' + tc2Package.drawdown.conversion.threshold
              + '、方向 ' + tc2Package.drawdown.conversion.orientation + '、重采样 '
              + (tc2Package.drawdown.conversion.resampling?.method ?? '未记录') + '。'
            : ' 包中未声明位图阈值、源方向或重采样。')
          + '可继续本机复核或另存。';
        say('已核对 TC2 交接 ZIP 并还原最终格网预览；当前完整 WIF 与工程未改变。');
        finish(operation);
        return;
      }
      let fullPackage;
      try { fullPackage = await readFullProjectPackage(bytes); } catch { fullPackage = null; }
      if (fullPackage) {
        const project = readFullProject(fullPackage.projectText);
        settings = {...project, start: project.startPick, end: project.endPick, projectPackage: true};
      } else {
        let reviewPackage;
        try { reviewPackage = await readCandidatePackage(bytes); } catch { reviewPackage = null; }
        if (operation !== state.operation) return;
        if (reviewPackage) {
          checkedCandidate = validResponse(await request({type: 'candidate-review',
            currentWif: reviewPackage.currentWif, candidateWif: reviewPackage.candidateWif,
            reviewText: reviewPackage.reviewText,
            currentSha256: reviewPackage.manifest.files['current.wif'].sha256,
            candidateSha256: reviewPackage.manifest.files['candidate.wif'].sha256}, operation));
          if (operation !== state.operation) return;
          settings = {...checkedCandidate.settings, source: reviewPackage.currentWif, candidatePackage: true};
        } else {
          let progressPackage;
          try { progressPackage = await readReadingProgressPackage(bytes); } catch { progressPackage = null; }
          if (operation !== state.operation) return;
          if (progressPackage) {
            settings = {source: progressPackage.currentWif, limit: defaultFloatLimit, start: 0, end: null, maxChanges: 8,
              shaftOrder: progressPackage.shaftOrder, risingShed: progressPackage.risingShed,
              importedPackage: true, importedProgressPackage: progressPackage};
          } else {
            let threadingRepairPackage;
            try { threadingRepairPackage = await readThreadingRepairPackage(bytes); } catch { threadingRepairPackage = null; }
            if (operation !== state.operation) return;
            if (threadingRepairPackage) {
              const {shaftOrder, risingShed} = parseReadingProgress(threadingRepairPackage.progressText).identity;
              settings = {source: threadingRepairPackage.currentWif, limit: defaultFloatLimit, start: 0, end: null,
                maxChanges: 8, shaftOrder, risingShed, importedPackage: true, importedThreadingRepairPackage: threadingRepairPackage};
            } else {
              let reviewHandoff;
              try { reviewHandoff = await readHandoffReviewPackage(bytes); } catch { reviewHandoff = null; }
              if (operation !== state.operation) return;
              if (reviewHandoff) {
                settings = {source: reviewHandoff.currentWif, limit: reviewHandoff.record.scope.floatLimit,
                  start: 0, end: null, maxChanges: 8, handoffReviewPackage: reviewHandoff,
                  importedReviewPackage: true};
              } else {
                const bundle = await readHandoffPackage(bytes);
                if (operation !== state.operation) return;
                settings = {source: bundle.currentWif, limit: bundle.floatLimit ?? 3, start: 0, end: null, maxChanges: 8,
                  shaftOrder: bundle.shaftOrder, risingShed: bundle.risingShed, importedPackage: true,
                  treadlePlan: bundle.treadlePlan, megadoFilename: bundle.manifest.megadoFilename,
                  defaultPackageLimit: bundle.floatLimit === undefined};
              }
            }
          }
        }
      }
    } else {
      if (bytes.byteLength > MAX_PROJECT_BYTES) throw new RangeError('工程超过 32 MiB；没有载入或截断。');
      const sourceText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
      const clean = sourceText.startsWith(String.fromCharCode(0xfeff)) ? sourceText.slice(1) : sourceText;
      const isProject = recoveryVersion || /[.]json$/i.test(file.name) || clean.trimStart().startsWith('{');
      const project = isProject ? readFullProject(JSON.parse(clean)) : null;
      if (recoveryVersion && !project) throw new Error('本机恢复副本不是完整工程。');
      settings = project ? {...project, start: project.startPick, end: project.endPick, recoveryVersion}
        : {source: sourceText, limit: defaultFloatLimit, start: 0, end: null, maxChanges: 8, atwaterSample,
          sequenceActionDomain: sampleSequenceDomain};
    }
    const result = checkedCandidate ?? await loadSource(settings.source, settings, operation);
    if (operation !== state.operation) return;
    if (settings.importedPackage && (result.model.risingShed !== settings.risingShed
      || settings.shaftOrder && settings.shaftOrder.length !== result.model.shafts)) {
      throw new RangeError('交接包声明的综位数量或升沉综方向与 WIF 不一致；未载入。');
    }
    if (settings.megadoFilename && result.model.mode !== 'liftplan') {
      throw new Error('Megado 预检包应包含纯 LIFTPLAN WIF；未载入。');
    }
    if (settings.treadlePlan && !result.treadleDelivery?.record) {
      throw new Error('踏板配置交付记录未通过完整 WIF 复核；未载入。');
    }
    if (hasUnexportedWork()) {
      state.pending = {result, source: settings.source, name: settings.megadoFilename ?? file.name, settings};
      renderReplacement();
      say('新文件已验证，但尚未替换。请先保留当前工程，或明确放弃。');
      finish(operation);
      byId('replace-cancel').focus();
      return;
    }
    commit(result, settings.source, settings.megadoFilename ?? file.name, settings);
    if (focusInspect) workspace.show('inspect', {focus: true});
    say((recoveryVersion ? '已从本机副本恢复 ' : '已完整载入 ') + result.model.columns + ' 经 × ' + result.model.rows + ' 梭；未截断。'
      + packageImportNote(settings) + assessment(result.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function openBundledSample(path, name, defaultFloatLimit = 3, options) {
  if (state.busy || state.pending) return;
  const operation = begin('正在读取本站开放样稿；当前稿暂不替换…');
  try {
    const response = await fetch(new URL(path, import.meta.url));
    if (!response.ok) throw new Error('本站 WIF 样稿暂不可用；可联网后重试，或从本机打开下载的 WIF。');
    const bytes = await response.arrayBuffer();
    if (operation !== state.operation) return;
    if (bytes.byteLength > MAX_BYTES) throw new RangeError('样稿文件超过 WIF 大小限制；未载入。');
    await openFile({name, size: bytes.byteLength, arrayBuffer: async () => bytes}, defaultFloatLimit, options);
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function openSample() {
  await openBundledSample('./samples/pankratz-herringbone.wif', 'pankratz-herringbone.wif');
}

async function openWeaveDraftSample({focusInspect = false} = {}) {
  await openBundledSample('./samples/weavedraft-diamond-liftplan.wif', 'weavedraft-diamond-liftplan.wif', 2,
    {focusInspect, sampleSequenceDomain: focusInspect ? SUBSET_SEQUENCE_DOMAIN : undefined});
}

async function openAtwaterSample() {
  await openBundledSample('./samples/atwater-turkey-foot.wif', 'atwater-turkey-foot.wif', 3, {atwaterSample: true});
}

function packageImportNote(settings) {
  if (settings.importedThreadingRepairPackage) return '已核对单经修复交接包的文件字节；请在逐梭阅读台重算前缀并确认是否采用登记。'
    + (settings.shaftOrder ? '已带入包内声明的综位顺序，实际位置仍须自核。' : '未声明机台综位。')
    + '工程不携带修前／后关系，请另外保存原 ZIP。';
  if (settings.importedProgressPackage) return '现场续织包中的 WIF 已通过字节校验；待织清单、完整清单和现场进度 JSON 只在你打开逐梭阅读台后按当前稿身份核对，不执行包内 HTML，也不修改工程。';
  if (settings.megadoFilename) return 'Megado 预检包字节校验一致；已载入 ' + settings.megadoFilename
    + ' 作为新稿。阅读单和清点单请解压查看，未执行包内 HTML，也未恢复库存或实体综位输入。';
  if (settings.treadlePlan && settings.originalSource) return '完整工程已恢复踏板配置来源记录；正在对随工程保存的基准 WIF 重新核对摘要、系综、逐梭动作上限与全部交点。'
    + '当前稿与该基准不同时会标记为已修改并停用配置交付，不重新求解。';
  if (settings.treadlePlan) return '这是踏板配置交付包：已校验生成 WIF 的字节、实际踏板数与每梭同时踩踏上限。'
    + '已恢复配置记录与浮长上限，未执行包内 HTML。配置前原稿不在包内，尚未核对原稿等价；可在下方另选原稿核对。'
    + '本次以包内 WIF 为新起点，不恢复原工程历史。';
  if (settings.candidatePackage) return '候选审阅包已通过字节校验和完整组织复算；已恢复浮长上限、可改范围和保护设置，候选仍未采用。'
    + '不恢复发送者的最初原稿、撤销历史或求解证书。保存工程不含此未采用候选；继续交接请另存候选审阅 ZIP。';
  if (settings.projectPackage) return '完整工程包已通过字节校验；恢复原稿、当前稿、保护设置'
    + (settings.previousSource ? '和最近一次采用前版本，可撤销一次。' : '；本包没有可撤销的上一版。')
    + '包内阅读单不执行，当前阅读单会从当前 WIF 重新生成；不恢复机台综位声明或本机梭位书签。';
  return settings.importedPackage ? '交接包文件字节校验一致；只载入 WIF，未执行包内 HTML。'
    + (settings.shaftOrder ? '已恢复用户声明的综位顺序，实际位置仍须自核。' : '包内未声明机台综位。')
    + (settings.defaultPackageLimit ? '旧包未记录浮长上限，按默认 F=3 重新分析。' : '已恢复浮长上限 F=' + settings.limit + '。')
    + '交接包不含最初原稿、保护设置或工程历史；本次将包内 WIF 作为新起点。' : settings.importedReviewPackage
      ? '回导复核包已校验五份固定文件，并以两份 WIF 重新计算 HTML、综号映射与 JSON；当前稿与回导稿均未自动采用。' : '';
}

function currentView() {
  const candidate = state.preview && state.candidate?.model ? state.candidate : null;
  return {model: candidate ? candidate.model : state.model, analysis: candidate ? candidate.analysis : state.analysis};
}

function shortPickCycle(model) {
  const rows = Array.from({length: model.rows}, (_unused, row) =>
    model.cells.slice(row * model.columns, (row + 1) * model.columns).join(''));
  for (let period = 1; period <= Math.min(2, model.rows); period += 1) {
    if (rows.every((pattern, row) => pattern === rows[row % period])) return period;
  }
  return null;
}

function repeatingPickPeriod(model) {
  if (!model || model.rows < 2) return null;
  const rows = Array.from({length: model.rows}, (_unused, row) =>
    model.cells.slice(row * model.columns, (row + 1) * model.columns).join(''));
  for (let period = 2; period < model.rows; period += 1) {
    if (model.rows % period === 0 && rows.every((pattern, row) => pattern === rows[row % period])) return period;
  }
  return null;
}

function periodProfileContext() {
  return {source: state.source, model: state.model,
    limits: ['warp-face-limit', 'warp-back-limit', 'weft-face-limit', 'weft-back-limit']
      .map(id => byId(id).value).join('|'),
    preservedPeriod: byId('profile-preserve-period').checked, budget: byId('profile-max-changed-cells').value,
    start: state.start, end: state.end, locked: [...state.lockedPicks].join(','),
    protected: JSON.stringify(state.protectedRegions)};
}

function periodProfileContextMatches(previous, current) {
  return previous && previous.source === current.source && previous.model === current.model
    && previous.limits === current.limits && previous.preservedPeriod === current.preservedPeriod
    && previous.budget === current.budget && previous.start === current.start && previous.end === current.end
    && previous.locked === current.locked && previous.protected === current.protected;
}

function clearNearestPeriodDiagnostic() {
  state.nearestPeriodDiagnostic = null;
  byId('period-nearest-panel').hidden = true;
  byId('period-nearest-summary').textContent = '';
  byId('period-nearest-spans').replaceChildren();
}

function renderNearestPeriodDiagnostic() {
  const diagnostic = state.nearestPeriodDiagnostic;
  const panel = byId('period-nearest-panel');
  const nearest = diagnostic?.result;
  if (!nearest?.spans?.length) { panel.hidden = true; return; }
  panel.hidden = false;
  byId('period-nearest-summary').textContent = '最低罚分 ' + nearest.minimumPenalty + ' · 改格 ' + nearest.minimumChangedCells
    + ' · 显示前 ' + nearest.spans.length + ' 段'
    + (nearest.omittedSpanCount ? ' · 其余 ' + nearest.omittedSpanCount + ' 段未列出' : '') + '。';
  byId('period-nearest-spans').replaceChildren(...nearest.spans.map(span => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '候选假设位置 · ' + spanLabel(span) + ' · 上限 ' + span.limit + ' 格';
    button.addEventListener('click', () => {
      if (!periodProfileContextMatches(diagnostic.context, periodProfileContext())) return;
      state.preview = false;
      jumpTo(span);
      say('最近周期候选假设位置：' + spanLabel(span)
        + '。画布仍显示当前原稿；相同坐标不证明原稿此处超限，且没有生成或采用候选。');
      byId('detail-current').focus();
    });
    item.append(button);
    return item;
  }));
}

async function downloadNearestPeriodDiagnostic() {
  const diagnostic = state.nearestPeriodDiagnostic;
  if (!diagnostic || state.busy || state.pending
    || !periodProfileContextMatches(diagnostic.context, periodProfileContext())) return;
  const exportButton = byId('period-nearest-download');
  exportButton.disabled = true;
  try {
    const budget = readProfileChangedCellBudget();
    const record = await createPeriodDiagnosticRecord({source: state.source,
      floatProfile: readProfile(), preservePeriod: repeatingPickPeriod(state.model),
      startPick: state.start, endPick: state.end, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions.map(region => ({...region})),
      ...(budget === null ? {} : {maxChangedCells: budget})});
    if (!periodProfileContextMatches(diagnostic.context, periodProfileContext())) {
      throw new Error('诊断约束在导出期间发生变化；请重新运行并确认本机当前值。');
    }
    download(JSON.stringify(record, null, 2) + '\n', 'application/json;charset=utf-8', '-period-diagnostic.json');
    byId('period-nearest-export-status').textContent = '已另存来源指纹绑定的无解诊断 JSON；不含 WIF 文本、路径或候选。接收方可用 verify-period-diagnostic 本机重算。';
  } catch (error) {
    byId('period-nearest-export-status').textContent = '诊断未导出：' + error.message;
  } finally {
    exportButton.disabled = false;
  }
}

function repairable(model = state.model) {
  return Boolean(model && (model.mode === 'liftplan' && Array.isArray(model.liftplan)
    || ['tieup', 'both'].includes(model.mode) && Array.isArray(model.tieup) && Array.isArray(model.treadling)));
}

function assessment(analysis) {
  if (!analysis) return '';
  const maximum = Math.max(analysis.longestWarp ?? Infinity, analysis.longestWeft ?? Infinity);
  return '限制 ' + analysis.limit + ' 格，最大段 ' + (Number.isFinite(maximum) ? maximum : '不定')
    + '；剩余 ' + analysis.violationCount + ' 段，' + (analysis.valid ? '本次非周期浮长检查达标。' : '非通过，仍有超长段。');
}

const profileFields = [['warp-face-limit', '经面'], ['warp-back-limit', '经背'],
  ['weft-face-limit', '纬面'], ['weft-back-limit', '纬背']];

function profileKeyFromId(id) {
  return id.replace(/-([a-z])/gu, (_match, letter) => letter.toUpperCase()).replace(/Limit$/u, '');
}

function readProfile() {
  const profile = {};
  for (const [id] of profileFields) {
    const value = Number(byId(id).value);
    if (!Number.isSafeInteger(value) || value < 1 || value > 64) throw new RangeError('四类阈值都须为 1–64 格的整数。');
    profile[profileKeyFromId(id)] = value;
  }
  return profile;
}

function useHandoffProfile(profile) {
  if (!profile) return;
  for (const [id] of profileFields) byId(id).value = profile[profileKeyFromId(id)];
  byId('handoff-use-profile').checked = true;
}

function selectedHandoffProfile() {
  return byId('handoff-use-profile').checked ? readProfile() : undefined;
}

function sameHandoffProfile(left, right) {
  if (!left || !right) return !left && !right;
  return profileFields.every(([id]) => left[profileKeyFromId(id)] === right[profileKeyFromId(id)]);
}

function updateHandoffProfileControls(idle) {
  const selected = byId('handoff-use-profile');
  selected.disabled = !idle;
  byId('handoff-edit-profile').disabled = !idle;
  let limits;
  let error = '';
  try { limits = selectedHandoffProfile(); } catch (invalid) { error = invalid.message; }
  const review = state.handoff?.review;
  const needsRescan = Boolean(review && (error || review.floatComparison.limit !== state.limit
    || !sameHandoffProfile(limits, review.profileComparison?.limits)));
  const rescan = byId('handoff-rescan');
  rescan.hidden = !needsRescan;
  rescan.disabled = !idle || !needsRescan || Boolean(error);
  const description = error || (limits ? '将按修补面板中的同一组上限：'
    + profileFields.map(([id, label]) => label + ' ' + limits[profileKeyFromId(id)] + ' 格').join(' · ') + '。'
    : '将按统一上限 F=' + state.limit + ' 核对。');
  byId('handoff-profile-settings').textContent = description + (needsRescan
    ? ' 当前仍显示上次核对和上次实际判据。' : '');
}

function profileCounts(analysis) {
  const counts = Object.fromEntries(profileFields.map(([id]) => [id, 0]));
  for (const span of analysis.violations) {
    const id = span.profileKey.replace(/([A-Z])/gu, '-$1').toLowerCase() + '-limit';
    if (Object.hasOwn(counts, id)) counts[id] += 1;
  }
  return counts;
}

function profileSummary(analysis) {
  const counts = profileCounts(analysis);
  return profileFields.map(([id, label]) => label + ' F=' + analysis.limits[profileKeyFromId(id)]
    + '：' + counts[id] + ' 段').join('；');
}

function renderProfile() {
  const status = byId('profile-status');
  if (!state.profile) {
    status.textContent = '尚未检查；没有改动当前稿。';
    return;
  }
  const {before, after} = state.profile;
  status.textContent = '当前稿：' + profileSummary(before)
    + (after ? '。候选：' + profileSummary(after) : '')
    + '。这是四类二值浮线阈值的读图比较，不是毫米、纱线材料或织机适配判断。';
}

async function analyzeProfile() {
  if (!state.source || state.busy || state.pending) return;
  let profile;
  try { profile = readProfile(); } catch (error) { say(error.message, true); return; }
  const operation = begin('正在按四类读图阈值扫描当前稿；不改变全局 F 或工程…');
  try {
    const result = await request({type: 'profile', source: state.source,
      candidateSource: state.candidate?.source ?? null, profile}, operation);
    if (operation !== state.operation) return;
    state.profile = result.profile; renderProfile();
    say('四类阈值剖面已完成；它只标记当前稿' + (state.profile.after ? '与未采用候选' : '')
      + '，没有改变工程或求解器。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function downloadProfile() {
  if (!state.profile || !state.source || state.busy || state.pending) return;
  const profile = state.profile; const source = state.source; const candidateSource = state.candidate?.source ?? null;
  try {
    const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value)).then(bytes =>
      Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
    const [inputSha256, candidateSha256] = await Promise.all([digest(source), candidateSource ? digest(candidateSource) : null]);
    if (state.profile !== profile || state.source !== source || (state.candidate?.source ?? null) !== candidateSource) {
      say('阈值剖面已改变，未导出旧记录。', true); return;
    }
    const scan = analysis => ({columns: analysis.columns, rows: analysis.rows, periodic: analysis.periodic,
      limits: {...analysis.limits}, longestByProfile: {...analysis.longestByProfile},
      violations: analysis.violations.map(span => ({axis: span.axis, line: span.line, start: span.start,
        length: span.length, value: span.value, profileKey: span.profileKey, limit: span.limit,
        ...(span.unbounded ? {unbounded: true} : {})}))});
    const report = {format: 'everone-floatkeeper-float-profile', version: 1,
      semantics: 'four independent binary run-length thresholds for warp/weft face/back; read-only profile, not a repair objective',
      scope: {columns: state.model.columns, rows: state.model.rows, currentWif: {sha256: inputSha256},
        ...(candidateSha256 ? {candidateWif: {sha256: candidateSha256}} : {})},
      profile: {limits: {...profile.limits}, current: scan(profile.before),
        ...(profile.after ? {candidate: scan(profile.after)} : {})},
      claims: ['Coordinates are zero-based line/start indices in the complete WIF drawdown.',
        'Face labels follow Floatkeeper’s binary display convention; they are not physical front/back measurements.',
        'The report contains no WIF text, local path, user identity, material conversion, loom instruction, or repair certificate.']};
    download(JSON.stringify(report, null, 2) + '\n', 'application/json;charset=utf-8', '-float-profile.json');
    say('已导出四类阈值剖面 JSON；不含 WIF 文本或本机路径。');
  } catch (error) { say('阈值剖面下载失败：' + error.message, true); }
}

function repeatSeamCandidate() {
  const candidate = state.candidate;
  return candidate?.source && candidate.model?.rows === state.model.rows
    && candidate.model?.columns === state.model.columns && !hasUnappliedCandidatePicks() ? candidate : null;
}

function repeatSeamDirection() {
  return byId('repeat-seam-direction').value;
}

function repeatSeamThresholds(direction) {
  return direction === 'warp-block'
    ? {weftFace: Number(byId('weft-face-limit').value), weftBack: Number(byId('weft-back-limit').value)}
    : {warpFace: Number(byId('warp-face-limit').value), warpBack: Number(byId('warp-back-limit').value)};
}

function repeatSeamKey(direction, span) {
  return direction === 'warp-block' ? span.line + ':' + span.boundary : String(span.column);
}

function repeatSeamColumnLabel(direction, span, before, after) {
  const length = entry => entry ? entry.unbounded ? '无界' : entry.length + ' 格' : '未超限';
  const location = direction === 'warp-block'
    ? '第 ' + (span.line + 1) + ' 梭 · 经线 ' + span.boundary + '/' + (span.boundary + 1) + ' 接缝'
    : '第 ' + (span.column + 1) + ' 根经线';
  return location + ' · ' + length(before) + (after === undefined ? '' : ' → ' + length(after));
}

function renderRepeatSeamPage() {
  const snapshot = repeatSeam.result;
  const entries = snapshot?.entries ?? [];
  const pageCount = Math.ceil(entries.length / 100);
  repeatSeam.page = Math.max(0, Math.min(repeatSeam.page, pageCount - 1));
  const start = repeatSeam.page * 100;
  const selector = byId('repeat-seam-column');
  selector.replaceChildren();
  for (const entry of entries.slice(start, start + 100)) {
    selector.add(new Option(repeatSeamColumnLabel(snapshot.direction, entry.span, entry.before, entry.after), entry.key));
  }
  selector.value = entries[start]?.key ?? '';
  const pageStatus = byId('repeat-seam-page-status');
  pageStatus.hidden = entries.length <= 100;
  pageStatus.textContent = entries.length > 100 ? '定位项 ' + (start + 1) + '–' + Math.min(start + 100, entries.length)
    + ' / ' + entries.length + '；定位列表每页 100 条。' : (entries.length ? '共 ' + entries.length + ' 条接缝定位项。' : '');
  byId('repeat-seam-page-previous').hidden = entries.length <= 100;
  byId('repeat-seam-page-next').hidden = entries.length <= 100;
  byId('repeat-seam-page-previous').disabled = state.busy || !entries.length || repeatSeam.page === 0;
  byId('repeat-seam-page-next').disabled = state.busy || (repeatSeam.page + 1) * 100 >= entries.length;
  byId('repeat-seam-evidence').hidden = entries.length === 0;
  if (entries.length) renderRepeatSeamEvidence();
}

function renderRepeatDiscovery(idle) {
  const repeats = repeatSeam.discovery?.repeats;
  byId('repeat-discover').disabled = !idle;
  byId('repeat-discovery').hidden = !repeats;
  if (!repeats) return;
  const describe = ({period, fullCopies, remainder}, unit) => period + ' ' + unit + '一循环，'
    + fullCopies + ' 遍完整' + (remainder ? '，末尾还有 ' + remainder + ' ' + unit + '匹配开头' : '');
  byId('repeat-discovery-status').textContent = '梭序：' + (repeats.picks ? describe(repeats.picks, '梭') : '未找到')
    + '；经线：' + (repeats.ends ? describe(repeats.ends, '根') : '未找到') + '。';
  for (const [axis, label, unit] of [['picks', '梭序', '梭'], ['ends', '经线', '根']]) {
    const button = byId('repeat-discovery-' + axis);
    button.hidden = !repeats[axis];
    button.disabled = !idle;
    if (repeats[axis]) button.textContent = '检查 ' + repeats[axis].period + ' ' + unit + '一循环的' + label + '接缝';
  }
}

async function discoverRepeatSeams() {
  if (!state.model || state.busy || state.pending) return;
  const source = state.source;
  const operation = begin('正在识别当前稿的梭序与经线组织周期…');
  try {
    const {repeats} = await request({type: 'repeat-discovery', source}, operation);
    repeatSeam.discovery = {source, repeats};
    say('组织周期识别已完成；当前稿未改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function inspectDiscoveredRepeat(axis) {
  const suggestion = repeatSeam.discovery;
  const period = suggestion?.repeats[axis]?.period;
  if (!period || suggestion.source !== state.source || state.busy || state.pending) return;
  byId('repeat-seam-direction').value = axis === 'ends' ? 'warp-block' : 'pick-sequence';
  byId('repeat-seam-first').value = '1';
  byId('repeat-seam-last').value = String(period);
  repeatSeam.suggestedRange = true;
  void analyzeRepeatSeam();
}

function renderRepeatSeam(idle) {
  const rows = state.model?.rows ?? null;
  const columns = state.model?.columns ?? null;
  const direction = repeatSeamDirection();
  byId('repeat-seam-title').textContent = direction === 'warp-block'
    ? '重复经线段 · 检查单元间纬向浮线' : '重复梭序 · 检查末梭接回首梭';
  byId('repeat-seam-tail').textContent = direction === 'warp-block' ? '定位接缝左侧经线' : '跳到当前稿末梭';
  byId('repeat-seam-head').textContent = direction === 'warp-block' ? '定位接缝右侧经线' : '跳到当前稿首梭';
  const first = byId('repeat-seam-first'); const last = byId('repeat-seam-last');
  if (repeatSeam.original !== state.original || repeatSeam.rows !== rows || repeatSeam.columns !== columns) {
    repeatSeam.original = state.original; repeatSeam.rows = rows; repeatSeam.columns = columns; repeatSeam.result = null;
    first.value = ''; last.value = '';
  }
  if (repeatSeam.discovery && repeatSeam.discovery.source !== state.source) {
    if (repeatSeam.suggestedRange) { first.value = ''; last.value = ''; }
    repeatSeam.discovery = null; repeatSeam.suggestedRange = false;
  }
  renderRepeatDiscovery(idle);
  first.max = direction === 'warp-block' ? columns ?? 1 : rows ?? 1;
  last.max = first.max; last.placeholder = String(first.max);
  byId('repeat-seam-first-label').textContent = direction === 'warp-block' ? '重复单元起始经线' : '重复单元起始梭';
  byId('repeat-seam-last-label').textContent = direction === 'warp-block' ? '重复单元结束经线' : '重复单元结束梭';
  byId('repeat-seam').hidden = !rows;
  for (const id of ['repeat-seam-direction', 'repeat-seam-first', 'repeat-seam-last', 'repeat-seam-scan', 'repeat-seam-column',
    'repeat-seam-tail', 'repeat-seam-head', 'candidate-repeat-seam']) byId(id).disabled = !idle;
  const limits = repeatSeamThresholds(direction);
  const firstFace = direction === 'warp-block' ? '纬面' : '经面';
  const secondFace = direction === 'warp-block' ? '纬背' : '经背';
  byId('repeat-seam-limits').textContent = '沿用' + (limits[direction === 'warp-block' ? 'weftFace' : 'warpFace']
    && limits[direction === 'warp-block' ? 'weftBack' : 'warpBack']
    ? firstFace + '上限 ' + Object.values(limits)[0] + ' 格、' + secondFace + '上限 ' + Object.values(limits)[1] + ' 格。'
    : firstFace + '／' + secondFace + '上限。')
    + ' 两项均可在「四类浮长上限」修改。';
  const candidate = rows ? repeatSeamCandidate() : null;
  byId('candidate-repeat-seam').hidden = !candidate;
  const snapshot = repeatSeam.result;
  if (snapshot && (snapshot.source !== state.source || snapshot.candidate !== candidate
    || snapshot.direction !== direction || Object.keys(limits).some(key => snapshot.before[key] !== limits[key]))) repeatSeam.result = null;
  if (!repeatSeam.result) {
    byId('repeat-seam-evidence').hidden = true;
    byId('repeat-seam-status').textContent = '尚未检查当前稿与范围。'
      + (state.candidate && !candidate ? ' 当前候选尺寸不同，或逐梭选择待复扫；只检查当前稿。' : '');
  } else renderRepeatSeamPage();
}

function renderRepeatSeamEvidence() {
  const snapshot = repeatSeam.result;
  if (!snapshot) return;
  const key = byId('repeat-seam-column').value;
  const entry = snapshot.entries.find(item => item.key === key);
  if (!entry) return;
  const span = entry.before ?? entry.after;
  const direction = snapshot.direction;
  const vertical = direction === 'pick-sequence';
  const count = Math.min(6, vertical ? snapshot.before.lastRow - snapshot.before.firstRow + 1
    : snapshot.before.period);
  function strip(side, model, detail) {
    const band = byId('repeat-seam-' + side + '-strip');
    const summary = byId('repeat-seam-' + side + '-span');
    band.replaceChildren();
    const ranges = vertical
      ? [[snapshot.before.lastRow - count + 1, 'tail'], [snapshot.before.firstRow, 'head']]
      : [[span.boundary - count, 'tail'], [span.boundary, 'head']];
    for (const [start, part] of ranges) {
      const group = document.createElement('div'); group.className = 'repeat-seam-band';
      group.dataset.part = part;
      for (let offset = 0; offset < count; offset += 1) {
        const position = start + offset;
        const cell = document.createElement('span');
        const row = vertical ? position : span.line;
        const column = vertical ? span.column : position;
        cell.dataset.value = String(model.cells[row * model.columns + column]);
        cell.dataset.over = String(Boolean(detail && (detail.unbounded || (part === 'tail'
          ? position >= (vertical ? snapshot.before.lastRow + 1 - detail.tailLength : span.boundary - detail.tailLength)
          : position < (vertical ? snapshot.before.firstRow + detail.headLength : span.boundary + detail.headLength)))));
        cell.textContent = String(position + 1);
        group.append(cell);
      }
      band.append(group);
    }
    const face = vertical ? detail?.value === 1 : detail?.value === 0;
    const name = vertical ? face ? '经面' : '经背' : face ? '纬面' : '纬背';
    const line = vertical ? '这根经线' : '第 ' + ((detail ?? span).line + 1) + ' 梭的纬线';
    summary.textContent = !detail ? line + '的接缝未超限。'
      : detail.unbounded ? name + '：所选重复单元在此线全为同态，重复时无有限上限。'
      : name + ' ' + detail.length + ' 格（末段 ' + detail.tailLength + ' + 首段 ' + detail.headLength + '；上限 '
        + detail.limit + '）。' + (detail.hidden ? '两段分开都不超限。' : '');
  }
  strip('current', state.model, entry.before);
  byId('repeat-seam-candidate').hidden = !snapshot.after;
  if (snapshot.after) strip('candidate', snapshot.candidate.model, entry.after);
}

async function analyzeRepeatSeam() {
  if (!state.model || state.busy || state.pending) return;
  const source = state.source; const candidate = repeatSeamCandidate();
  const direction = repeatSeamDirection();
  const first = Number(byId('repeat-seam-first').value || 1) - 1;
  const last = Number(byId('repeat-seam-last').value || (direction === 'warp-block' ? state.model.columns : state.model.rows)) - 1;
  const options = direction === 'warp-block'
    ? {direction, firstColumn: first, lastColumn: last, ...repeatSeamThresholds(direction)}
    : {direction, firstRow: first, lastRow: last, ...repeatSeamThresholds(direction)};
  repeatSeam.result = null;
  const operation = begin(direction === 'warp-block'
    ? '正在按重复经线段扫描各完整块间的纬向接缝…' : '正在检查重复梭序的经向浮长…');
  try {
    const {before, after} = await request({type: 'repeat-seam', source, candidateSource: candidate?.source, options}, operation);
    const beforeByKey = new Map(before.violations.map(span => [repeatSeamKey(direction, span), span]));
    const afterByKey = new Map((after?.violations ?? []).map(span => [repeatSeamKey(direction, span), span]));
    const keys = [...new Set([...beforeByKey.keys(), ...afterByKey.keys()])];
    const entries = keys.map(key => ({key, span: beforeByKey.get(key) ?? afterByKey.get(key),
      before: beforeByKey.get(key) ?? null, after: after ? (afterByKey.get(key) ?? null) : undefined}));
    entries.sort((left, right) => direction === 'warp-block'
      ? left.span.line - right.span.line || left.span.boundary - right.span.boundary
      : left.span.column - right.span.column);
    repeatSeam.result = {direction, source, candidate, before, after, entries};
    repeatSeam.page = 0;
    renderRepeatSeamPage();
    const report = scan => direction === 'warp-block'
      ? '按 ' + (last - first + 1) + ' 根经线为一周期，找到 ' + scan.boundaries.length + ' 条完整周期接缝；纬面 '
        + scan.counts.weftFace + '、纬背 ' + scan.counts.weftBack + ' 段超限（其中 ' + scan.hiddenCount
        + ' 段两侧分开不超限，' + scan.unboundedCount + ' 段无限延续）'
      : '第 ' + (first + 1) + '–' + (last + 1) + ' 梭 → 下一遍第 ' + (first + 1) + ' 梭；经面 '
        + scan.counts.warpFace + '、经背 ' + scan.counts.warpBack + ' 段超限（其中 ' + scan.hiddenCount
        + ' 段两侧分开不超限，' + scan.unboundedCount + ' 段无限延续）';
    byId('repeat-seam-status').textContent = '当前稿：' + report(before)
      + (after ? '；未采用候选：' + report(after) : state.candidate ? '；本次未比较候选' : '')
      + (!entries.length ? direction === 'warp-block' && before.boundaries.length === 0
        ? ' 此稿中没有完整的相邻下一周期，未给出零浮长结论。' : ' 没有超限接缝。' : '。');
    byId('repeat-seam-strip-help').textContent = direction === 'warp-block'
      ? '竖线是相邻重复经线单元之间的接缝。每段只显示两侧各最多 6 根经线；橙色下划线标出跨缝超限格。跳转只选择交点，不修改 WIF。'
      : '竖线是两遍纬梭单元之间的接缝。每段只显示两侧各最多 6 梭；橙色下划线标出跨缝超限格。跳转只选择交点，不修改 WIF。';
    say('重复段接缝检查已完成；没有改动当前 WIF。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function locateRepeatSeam(end) {
  if (state.busy || state.pending || !repeatSeam.result) return;
  const snapshot = repeatSeam.result;
  const key = byId('repeat-seam-column').value;
  const entry = snapshot.entries.find(item => item.key === key);
  if (!entry) return;
  const span = entry.before ?? entry.after;
  const detail = entry.before ?? entry.after;
  if (snapshot.direction === 'warp-block') {
    state.row = span.line;
    state.column = end ? span.boundary - 1 : span.boundary;
    state.face = detail.value === 1;
    state.axis = 'weft';
  } else {
    state.column = span.column;
    state.row = end ? snapshot.before.lastRow : snapshot.before.firstRow;
    state.face = detail.value === 0;
    state.axis = 'warp';
  }
  state.traceTarget = null; state.detailWindow = null; state.preview = false;
  state.selectedViolation = -1;
  invalidateRaster(); workspace.show('inspect'); render();
  say('已跳到当前稿第 ' + (state.row + 1) + ' 梭、第 ' + (state.column + 1) + ' 根经线；接缝候选未采用。');
  const editor = byId('pick-treadles');
  (editor.disabled ? byId('selection-readout') : editor).scrollIntoView?.({block: 'center'});
  (editor.disabled ? byId('full-grid') : editor).focus();
}

async function downloadSequenceReport() {
  const candidate = state.candidate;
  if (!candidate?.sequence?.complete || state.busy || state.pending || hasUnappliedCandidatePicks()) return;
  const source = state.source;
  const candidateSource = candidate.source ?? source;
  try {
    const report = await createSequenceRecord({source, candidateSource, model: state.model, candidateModel: candidate.model,
      evidence: candidate.sequence, comparison: candidate.comparison, beforePenalty: candidate.beforePenalty,
      afterPenalty: candidate.afterPenalty, changes: candidate.changes, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions});
    if (state.candidate !== candidate || state.source !== source || hasUnappliedCandidatePicks()) { say('求解候选或逐梭选择已改变，证书未导出。', true); return; }
    download(JSON.stringify(report, null, 2) + '\n', 'application/json;charset=utf-8',
      report.format === 'everday-floatkeeper-sequence-record' ? '-sequence-record.json' : '-sequence-certificate.json');
    say('已单独导出本次有限动作域求解记录；不含 WIF 文本或本机路径。');
  } catch (error) { say('求解记录下载失败：' + error.message, true); }
}

async function createSequenceHandoffArchive(candidate = state.candidate, source = state.source) {
  if (!candidate?.sequence?.complete || typeof candidate.source !== 'string') throw new TypeError('没有完整的序列求解候选。');
  const record = await createSequenceRecord({source, candidateSource: candidate.source, model: state.model,
    candidateModel: candidate.model, evidence: candidate.sequence, comparison: candidate.comparison,
    beforePenalty: candidate.beforePenalty, afterPenalty: candidate.afterPenalty, changes: candidate.changes,
    lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions});
  return createSequenceHandoffPackage({sourceWif: source, candidateWif: candidate.source,
    recordText: JSON.stringify(record, null, 2) + '\n'});
}

async function downloadSequenceHandoff() {
  const candidate = state.candidate; const source = state.source;
  if (!candidate?.sequence?.complete || state.busy || state.pending || hasUnappliedCandidatePicks()) return;
  try {
    const archive = await createSequenceHandoffArchive(candidate, source);
    if (state.candidate !== candidate || state.source !== source || hasUnappliedCandidatePicks()) { say('求解候选或逐梭选择已改变；交接包未导出。', true); return; }
    download(archive, 'application/zip', '-sequence-handoff.zip');
    say('求解交接 ZIP 已打包：原 WIF、候选、JSON 记录与哈希清单。接收者仍须在本机重放后明确采用；包不签名作者身份。');
  } catch (error) { say('求解交接包生成失败：' + error.message, true); }
}

async function replaySequenceRecordFile(file) {
  if (!file || !state.model || state.busy || state.pending) return;
  const source = state.source;
  const operation = begin('正在本机重放求解记录与原 WIF；不会替换已采用稿…');
  try {
    if (file.size > 2 * 1024 * 1024) throw new RangeError('求解记录超过 2 MiB；没有读取或采用。');
    const recordText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation || state.source !== source) return;
    const {sequenceVerification: result} = await request({type: 'verify-sequence-record', source, recordText}, operation);
    if (operation !== state.operation || state.source !== source) return;
    if (result?.verified !== true || result.record?.complete !== true || !result.candidate?.model
      || typeof result.candidate.source !== 'string' || !Array.isArray(result.candidate.changes)
      || !result.candidate.sequence?.complete || !result.candidate.comparison) {
      throw new Error('求解记录重放未返回完整候选；当前原稿不变。');
    }
    validResponse({model: result.candidate.model, analysis: result.candidate.analysis});
    sourceSize(result.candidate.source);
    ensureProtected(result.candidate.model, '求解记录重放');
    state.candidate = {...result.candidate, sequenceRecord: result.record};
    state.preview = true; state.traceTarget = null; state.selectedViolation = -1;
    invalidateRaster(); render(); workspace.show('compare', {focus: true});
    byId('sequence-record-status').textContent = '重放通过：当前原 WIF 指纹、完整动作域搜索、保护条件、最低罚分、最少改格与候选 WIF 指纹都一致。候选未采用。';
    say('求解记录已在本机独立重放；完整候选进入普通对照，当前 WIF 仍未采用或改写。' + assessment(result.candidate.analysis));
  } catch (error) {
    if (operation === state.operation && state.source === source) {
      byId('sequence-record-status').textContent = '重放未通过：' + error.message + ' 当前已采用 WIF 保持不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}

async function receiveSequenceHandoffPackage(file) {
  if (!file || !state.model || state.busy || state.pending) return;
  const source = state.source; const operation = begin('正在 worker 中核验序列交接 ZIP，并重放完整求解…');
  try {
    if (file.size > MAX_HANDOFF_BYTES) throw new RangeError('序列交接 ZIP 超过 32 MiB；当前稿不变。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (operation !== state.operation || state.source !== source) return;
    const {sequencePackage: result} = await request({type: 'verify-sequence-package', bytes}, operation);
    if (operation !== state.operation || state.source !== source) return;
    if (result?.verified !== true || result.sourceWif !== source) {
      throw new RangeError('交接包来源 WIF 与当前已采用原稿不是同一份字节；候选未接收，当前稿不变。');
    }
    if (!result.candidate?.model || typeof result.candidate.source !== 'string' || !result.candidate.sequence?.complete) {
      throw new TypeError('交接包重放未返回完整候选；当前稿不变。');
    }
    validResponse({model: result.candidate.model, analysis: result.candidate.analysis});
    sourceSize(result.candidate.source); ensureProtected(result.candidate.model, '序列交接 ZIP');
    state.candidate = {...result.candidate, sequenceRecord: result.record};
    state.preview = true; state.traceTarget = null; state.selectedViolation = -1;
    invalidateRaster(); render(); workspace.show('compare', {focus: true});
    byId('sequence-record-status').textContent = '交接 ZIP 通过：manifest 哈希、源 WIF、求解记录精确重放、保护与候选字节均一致。候选未采用。';
    say('序列交接 ZIP 已在本机完整重放；候选进入普通对照，原 WIF 未被替换。' + assessment(result.candidate.analysis));
  } catch (error) {
    if (operation === state.operation && state.source === source) {
      byId('sequence-record-status').textContent = '交接 ZIP 未接收：' + error.message + ' 当前原稿保持不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}

function profileScanRecord(scan) {
  return {limit: scan.limit, periodic: scan.periodic, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0)};
}

async function buildCandidateReport() {
  const candidate = state.candidate;
  if (!candidate?.model || !candidate.source || state.busy || state.pending || hasUnappliedCandidatePicks()) return null;
  const source = state.source; const candidateSource = candidate.source;
  const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value)).then(bytes =>
    Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
  const [currentWifSha256, candidateWifSha256] = await Promise.all([digest(source), digest(candidateSource)]);
  if (state.candidate !== candidate || state.source !== source || hasUnappliedCandidatePicks()) {
    say('候选已改变，未导出旧审阅记录。', true); return null;
  }
  const comparison = candidate.comparison; const pattern = structurePatternComparison(state.model, candidate.model);
  const changes = (candidate.changes ?? []).map(change => ({row: change.row,
    before: [...change.before], after: [...change.after], changedCells: change.changedCells}));
  const scannedProfile = candidate.floatProfile ?? candidate.sequence?.profile;
  const profileComparison = scannedProfile ? {limits: {...scannedProfile.limits},
    before: {counts: {...scannedProfile.before.counts}, longest: {...scannedProfile.before.longest},
      violationCount: scannedProfile.before.violationCount, penalty: scannedProfile.before.penalty},
    after: {counts: {...scannedProfile.after.counts}, longest: {...scannedProfile.after.longest},
      violationCount: scannedProfile.after.violationCount, penalty: scannedProfile.after.penalty}} : null;
  const tieupChanges = (candidate.tieupChanges ?? []).map(change => ({treadle: change.treadle,
    before: [...change.before], after: [...change.after]}));
  const floatChanges = comparison?.floatChanges ? {
    counts: {...comparison.floatChanges.counts},
    entries: comparison.floatChanges.entries.map(entry => ({kind: entry.kind, axis: entry.axis, line: entry.line,
      value: entry.value, before: entry.before.map(span => ({...span})), after: entry.after.map(span => ({...span})),
      beforePenalty: entry.beforePenalty, afterPenalty: entry.afterPenalty,
      beforeLongest: entry.beforeLongest, afterLongest: entry.afterLongest}))
  } : null;
  const version = profileComparison ? 3 : tieupChanges.length ? 2 : 1;
  const report = {format: 'everone-floatkeeper-candidate-review', version,
    identity: {currentWifSha256, candidateWifSha256, columns: state.model.columns, picks: state.model.rows,
      mode: state.model.mode, risingShed: state.model.risingShed},
    scope: {floatLimit: state.limit, editablePicks: {start: state.start, end: state.end, zeroBasedInclusive: true},
      lockedPicks: [...state.lockedPicks].sort((left, right) => left - right),
      protectedRegions: state.protectedRegions.map(region => ({...region})),
      ...(profileComparison ? {floatProfile: profileComparison.limits} : {})},
    comparison: {before: profileScanRecord(comparison.before), after: profileScanRecord(comparison.after),
      changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount,
      changedPicks: changes.length, ...(profileComparison ? {floatProfile: profileComparison} : {})},
    actions: tieupChanges.length ? [] : changes, ...((tieupChanges.length || version === 3) ? {tieupChanges} : {}), floatChanges,
    patternFingerprint: {before: pattern.before, after: pattern.after,
      unchangedRows: pattern.unchangedRows, unchangedColumns: pattern.unchangedColumns},
    claims: ['This record describes an unadopted finite candidate; it does not change the current WIF or project.',
      'SHA-256 matches external WIF bytes but does not prove source, optimality, loom compatibility, or physical performance.',
      'Pattern fingerprint counts binary row/column histories only; it is not pattern recognition or an aesthetic score.',
      ...(tieupChanges.length ? ['Version 2 records explicit TIEUP edits separately from affected effective liftplan rows.'] : []),
      ...(profileComparison ? ['Version 3 separately records all four float caps and the complete non-periodic scans of both WIFs; those scans do not assert the candidate passes.'] : []),
      'The record contains no WIF text, local path, Notes, colors, user identity, or machine instructions.']};
  return {reviewText: JSON.stringify(report, null, 2) + '\n', currentWif: source, candidateWif: candidateSource};
}

async function downloadCandidateReport() {
  if (state.busy || state.pending) return;
  try {
    const result = await buildCandidateReport();
    if (!result) return;
    download(result.reviewText, 'application/json;charset=utf-8', '-candidate-review.json');
    say('已导出未采用候选审阅 JSON；不含 WIF 文本或本机路径。');
  } catch (error) { say('候选审阅下载失败：' + error.message, true); }
}

async function downloadCandidatePackage() {
  if (state.busy || state.pending) return;
  const result = await buildCandidateReport();
  if (!result) return;
  const candidate = state.candidate; const source = state.source;
  let operation = null;
  try {
    const report = JSON.parse(result.reviewText);
    operation = begin('正在把未采用候选审阅清单写入交接 ZIP；当前稿不变…');
    const {review} = await request({type: 'candidate-sheet', project: candidateReviewProject(candidate),
      name: (state.name || '未命名织稿') + ' · 未采用候选',
      identity: {currentSha256: report.identity.currentWifSha256, candidateSha256: report.identity.candidateWifSha256}}, operation);
    if (operation !== state.operation) return;
    if (typeof review?.html !== 'string') throw new Error('候选审阅清单未完整返回。');
    const archive = await createCandidatePackage({...result, reviewHtml: review.html});
    if (state.source !== result.currentWif || state.candidate?.source !== result.candidateWif) {
      say('候选已改变，未导出旧候选 ZIP。', true); return;
    }
    download(archive, 'application/zip', '-candidate-review.zip');
    say('已打包当前稿、未采用候选、审阅 JSON 与静态清单 HTML；没有采用候选或标记工程已保存。');
  } catch (error) {
    if (operation === null) say('候选审阅 ZIP 下载失败：' + error.message, true);
    else finish(operation, new Error('候选审阅 ZIP 下载失败：' + error.message));
    return;
  }
  finish(operation);
}

function candidateReviewProject(candidate) {
  const profile = candidate.floatProfile ?? candidate.sequence?.profile;
  return {candidateSource: candidate.source, currentSource: state.source, limit: state.limit,
    ...(profile ? {floatProfile: {...profile.limits}} : {}),
    lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions.map(region => ({...region}))};
}

async function downloadCandidateSheet() {
  if (state.busy || state.pending || hasUnappliedCandidatePicks() || !state.candidate?.model || !state.candidate.source) return;
  const candidate = state.candidate; const source = state.source;
  const operation = begin('正在独立 worker 中生成未采用候选审阅清单；当前稿不变…');
  try {
    const candidateSource = candidate.source;
    const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value)).then(bytes =>
      Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
    const [currentSha256, candidateSha256] = await Promise.all([digest(source), digest(candidateSource)]);
    if (operation !== state.operation) return;
    if (state.candidate !== candidate || state.source !== source || candidate.source !== candidateSource) {
      say('清单核对期间稿件已改变；没有生成过期身份。', true); finish(operation); return;
    }
    const {review} = await request({type: 'candidate-sheet', project: candidateReviewProject(candidate),
      name: (state.name || '未命名织稿') + ' · 未采用候选', identity: {currentSha256, candidateSha256}}, operation);
    if (operation !== state.operation) return;
    if (typeof review?.html !== 'string') throw new Error('候选审阅清单未完整返回。');
    if (state.candidate !== candidate || state.source !== source) {
      say('候选已改变，未导出旧候选清单。', true); return;
    }
    download(review.html, 'text/html;charset=utf-8', '-candidate-review.html');
    say('已下载未采用候选审阅清单；不含 WIF 文本，当前稿未改变。');
  } catch (error) { finish(operation, new Error('候选审阅清单未导出：' + error.message)); return; }
  finish(operation);
}

function downloadCandidate() {
  if (!state.candidate?.source || state.busy || state.pending || hasUnappliedCandidatePicks()) return;
  download(state.candidate.source, 'text/plain;charset=utf-8', '-candidate.wif');
  say('已另存未采用候选 WIF；当前稿、候选状态、工程保存状态和撤销历史均未改变。请在目标软件核对后再决定是否采用。');
}

function getWorkspaceNext() {
  if (!state.analysis) return null;
  const view = workspace.view;
  const {limit, violationCount} = state.analysis;
  if (view === 'deliver') return {
    stage: '05 / 交付当前稿', tone: 'done',
    text: 'WIF 用于回到织造软件；要保留原稿、保护和设置，请另存工程。未采用的候选不会混入当前稿。',
    label: '下载当前 WIF', control: 'download-current',
    secondary: {label: '保存工程 JSON', control: 'download-project'}};
  if (view === 'compare' && state.candidate?.model) {
    const candidate = state.candidate;
    const count = candidate.comparison?.changedCellCount;
    const comparison = candidate.sequence?.profile ?? candidate.floatProfile;
    const before = comparison?.before.violationCount ?? candidate.comparison?.before.violationCount ?? violationCount;
    const after = comparison?.after.violationCount ?? candidate.analysis.violationCount;
    const cap = comparison ? '四类上限' : 'F=' + candidate.analysis.limit;
    const dirty = hasUnappliedCandidatePicks();
    return {
      stage: '04 / 候选未采用', tone: 'review',
      text: dirty ? '逐梭取舍尚未复扫，不能导出或采用。请在候选对照中完成复扫。'
        : cap + ' · 超限 ' + before + ' → ' + after + ' 段'
          + (Number.isFinite(count) ? '，改变 ' + count + ' 个交点。' : '。')
          + '先核对局部纹样，再另存候选或采用；当前 WIF 仍未改变。',
      label: '另存候选 WIF', control: 'download-candidate',
      secondary: {label: '采用为当前稿', control: 'accept-candidate'}};
  }
  if (limit !== state.limit) return {
    stage: '01 / 更新诊断', tone: 'action',
    text: '上限已改为 ' + state.limit + ' 格；先重新分析，再根据新的超限结果决定是否修补。',
    label: '按新上限分析', control: 'analyze'};
  if (view !== 'repair' && state.candidate?.model) return {
    stage: '04 / 有稿待核对', tone: 'review',
    text: '有一份未采用的候选。先核对改了哪些梭、哪些浮线，再决定要不要采用。',
    label: '继续对照候选', view: 'compare'};
  if (view === 'repair') {
    const scope = '第 ' + (state.start + 1) + '–' + (state.end + 1) + ' 梭 · 保护 '
      + state.lockedPicks.size + ' 梭／' + state.protectedRegions.length + ' 块。';
    const domain = state.model.mode === 'liftplan'
      ? state.sequenceActionDomain === SUBSET_SEQUENCE_DOMAIN ? '原有综片任意组合' : '每梭至多增删一片综'
      : '现有单踏板与原稿已用组合';
    return repairable() ? {
      stage: '03 / 生成候选', tone: 'action',
      text: scope + '用「' + domain + '」同时检查全稿经纬两向，不自动采用。',
      label: '按 F=' + limit + ' 试修', control: 'solve-sequence-strict',
      secondary: {label: '保护纹样', view: 'protect'}} : {
      stage: '03 / 仅检查', tone: 'done', text: '当前稿无法按原动作域生成修补候选，仍可带走当前 WIF。',
      label: '去导出与核对', view: 'deliver'};
  }
  if (!violationCount) return {
    stage: '01 / 检查完成', tone: 'done',
    text: '按统一上限 ' + limit + ' 格，全稿没有超限浮线。无需为了这次检查修改织稿。',
    label: '去导出与核对', view: 'deliver'};
  if (!repairable()) return {
    stage: '01 / 检查完成', tone: 'done',
    text: '发现 ' + violationCount + ' 段超限浮线。本稿没有可供修补的动作表示，可以保留原稿并核对回导。',
    label: '去导出与核对', view: 'deliver'};
  return {
    stage: view === 'protect' ? '02 / 保护纹样' : '01 / 检查完成', tone: 'action',
    text: '按统一上限 ' + limit + ' 格，发现 ' + violationCount + ' 段超限浮线。重要纹样可先加保护；试修不会改写当前稿。',
    label: '去设置修补', view: 'repair',
    secondary: view === 'inspect' ? {label: '先保护纹样', view: 'protect'} : null};
}

function renderWorkspaceNext() {
  const next = getWorkspaceNext();
  const rail = byId('workspace-next');
  rail.hidden = !next;
  rail.dataset.tone = next?.tone ?? 'action';
  byId('workspace-next-stage').textContent = next?.stage ?? '';
  byId('workspace-next-text').textContent = next?.text ?? '';
  for (const [id, action] of [['workspace-next-action', next], ['workspace-next-secondary', next?.secondary]]) {
    const button = byId(id);
    button.hidden = !action;
    button.disabled = !workspaceActionAvailable(action);
    button.textContent = action?.label ?? '';
  }
}

function workspaceActionAvailable(action) {
  return Boolean(action && !state.busy && !state.pending && (!action.control || !byId(action.control).disabled));
}

for (const [id, secondary] of [['workspace-next-action', false], ['workspace-next-secondary', true]]) {
  byId(id).addEventListener('click', () => {
    const next = getWorkspaceNext();
    const action = secondary ? next?.secondary : next;
    if (!workspaceActionAvailable(action)) return;
    if (action.control) byId(action.control).click();
    else workspace.show(action.view, {focus: true});
  });
}

function controls() {
  if (state.nearestPeriodDiagnostic
    && !periodProfileContextMatches(state.nearestPeriodDiagnostic.context, periodProfileContext())) {
    clearNearestPeriodDiagnostic();
  }
  const loaded = Boolean(state.model);
  const idle = loaded && !state.busy && !state.pending;
  renderColorwayControls(idle);
  renderManualPaintControls(idle);
  candidateChangeControls(idle);
  if (state.sheetSource !== state.source) {
    state.sheetSource = state.source;
    byId('sheet-shaft-order').value = '';
  }
  for (const id of ['sheet-shaft-order', 'sheet-order-forward', 'sheet-order-reverse', 'sheet-order-clear']) {
    byId(id).disabled = !idle;
  }
  byId('open-direct-tie-sample-entry').disabled = state.busy || Boolean(state.pending);
  byId('open-direct-tie-sample').disabled = state.busy || Boolean(state.pending);
  byId('export-shaft-order-trials').disabled = !idle || !state.model || state.model.shafts < 2;
  for (const id of ['threading-impact-column', 'threading-impact-observed', 'threading-impact-preview']) byId(id).disabled = !idle;
  byId('threading-impact-download').disabled = !idle || !threadingImpact.result;
  renderSheetOrder();
  renderThreadingImpact();
  for (const id of ['region-first', 'region-last', 'region-window', 'region-start-row', 'region-end-row',
    'region-start-column', 'region-end-column', 'protect-region', 'find-motifs', 'region-drag-toggle']) byId(id).disabled = !idle || state.preview
      || (id === 'region-drag-toggle' && state.protectedRegions.length >= 64);
  byId('protect-region').disabled ||= state.protectedRegions.length >= 64;
  byId('motif-match-colors').disabled = !idle || state.preview || !state.colors?.complete;
  byId('motif-color-note').textContent = state.colors?.complete
    ? '色序完整，可同时核对各根经线和各梭纬线的 RGB；默认不启用。比较的是 0–255 归一化数值，不区分同 RGB 的调色板编号，不判断纱线材质或成布外观。'
    : '当前没有完整经纬 RGB，不能使用同色序匹配；未知颜色不会当作“相同”。二值组织匹配仍可用。';
  for (const item of byId('protected-regions').children) {
    item.children[1].disabled = !idle; item.children[2].disabled = !idle;
  }
  byId('source-file').disabled = Boolean(state.pending);
  byId('adacad-recovery-file').disabled = Boolean(state.pending);
  byId('adacad-recovery-share-url').disabled = Boolean(state.pending);
  byId('adacad-recovery-share-read').disabled = state.busy || Boolean(state.pending);
  byId('adacad-recovery-draft').disabled = !state.adacadRecovery?.recoverable.length;
  renderAdaCadRecoveryExports();
  byId('bitmap-file').disabled = state.busy || Boolean(state.pending);
  for (const id of ['drawdown-text-columns', 'drawdown-text-value', 'drawdown-text-preview', 'drawdown-text-orientation',
    'drawdown-resample-mode', 'drawdown-resample-columns', 'drawdown-resample-rows', 'drawdown-resample-method']) {
    byId(id).disabled = state.busy || Boolean(state.pending);
  }
  for (const id of ['bitmap-threshold', 'bitmap-invert', 'bitmap-mirror', 'bitmap-flip']) {
    byId(id).disabled = state.busy || Boolean(state.pending) || !state.bitmapDraft;
  }
  byId('bitmap-open').disabled = state.busy || Boolean(state.pending) || !state.bitmapDraft?.conversionReady || !bitmapDraftIsCurrent();
  byId('bitmap-png-download').hidden = state.bitmapDraft?.inputKind !== 'bitmap';
  byId('bitmap-png-guidance').hidden = state.bitmapDraft?.inputKind !== 'bitmap';
  byId('bitmap-png-download').disabled = byId('bitmap-open').disabled;
  byId('bitmap-use-reference').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-download').disabled = byId('bitmap-open').disabled;
  byId('bitmap-tc2-package-download').disabled = byId('bitmap-tc2-download').disabled;
  byId('text-weave-preview').disabled = state.busy || Boolean(state.pending);
  byId('text-weave-fill-current').disabled = state.busy || Boolean(state.pending) || !loaded;
  byId('text-weave-background-current').disabled = state.busy || Boolean(state.pending) || !loaded;
  renderBitmapAudit();
  byId('open-sample').disabled = state.busy || Boolean(state.pending);
  byId('open-weavedraft-sample').disabled = state.busy || Boolean(state.pending);
  byId('open-atwater-sample').disabled = state.busy || Boolean(state.pending);
  for (const id of ['analyze', 'axis-weft', 'axis-warp', 'face-front', 'face-back', 'line-number', 'float-limit', 'start-pick', 'end-pick', 'max-changes', 'view-current', 'detail-row', 'detail-column', 'detail-go', 'detail-center', 'detail-size', 'detail-overlays', 'color-mode', 'candidate-float-filter', 'review-float-filter', 'candidate-float-more', 'review-float-more']) byId(id).disabled = !idle;
  for (const [id] of profileFields) byId(id).disabled = !idle;
  byId('float-profile-controls').hidden = !loaded;
  byId('analyze-profile').disabled = !idle;
  byId('download-profile').disabled = !idle || !state.profile;
  renderProfile();
  renderRepeatSeam(idle);
  byId('source-color-option').disabled = !state.colors?.available;
  byId('cancel-task').hidden = !state.busy;
  if (!state.busy) byId('repair-progress').hidden = true;
  byId('repair').disabled = !idle || !repairable() || state.maxChanges === 0;
  byId('improve-draft').disabled = !idle || !repairable();
  byId('allow-plain-weave').disabled = !idle;
  byId('repair-rounds').disabled = !idle;
  repairRoundChoice();
  const unappliedPickSelection = hasUnappliedCandidatePicks();
  byId('download-sequence-report').disabled = !loaded || state.busy || state.pending || unappliedPickSelection
    || !state.candidate?.sequence?.complete;
  byId('sequence-record-file').disabled = !idle || !loaded;
  byId('sequence-record-label').setAttribute('aria-disabled', String(!idle || !loaded));
  byId('download-sequence-package').disabled = !idle || unappliedPickSelection || !state.candidate?.sequence?.complete;
  byId('sequence-package-file').disabled = !idle || !loaded;
  byId('sequence-package-label').setAttribute('aria-disabled', String(!idle || !loaded));
  byId('download-candidate-report').disabled = !idle || unappliedPickSelection || !state.candidate?.model || !state.candidate?.source;
  byId('download-candidate').disabled = !idle || unappliedPickSelection || !state.candidate?.model || !state.candidate?.source;
  byId('download-candidate-sheet').disabled = !idle || unappliedPickSelection || !state.candidate?.model || !state.candidate?.source;
  byId('download-candidate-package').disabled = !idle || unappliedPickSelection || !state.candidate?.model || !state.candidate?.source;
  byId('sequence-budget-panel').hidden = state.model?.mode !== 'liftplan';
  byId('sequence-action-domain-panel').hidden = state.model?.mode !== 'liftplan';
  byId('sequence-action-domain').disabled = !idle || state.model?.mode !== 'liftplan';
  byId('sequence-action-domain').value = state.sequenceActionDomain;
  byId('sequence-budget').disabled = !idle || state.model?.mode !== 'liftplan';
  byId('sequence-budget').max = state.model?.cells.length ?? 0;
  const budgetValid = renderSequenceBudget();
  const canSolveProfile = loaded && ['liftplan', 'tieup', 'both'].includes(state.model?.mode);
  byId('profile-budget-panel').hidden = !loaded || state.model?.mode === 'liftplan';
  byId('profile-max-changed-cells').max = state.model?.cells.length ?? 0;
  byId('profile-max-changed-cells').disabled = !idle || !canSolveProfile || state.model?.mode === 'liftplan';
  const sourcePeriod = repeatingPickPeriod(state.model);
  byId('profile-preserve-period').disabled = !idle || !canSolveProfile || state.model?.mode === 'liftplan' || sourcePeriod === null;
  byId('profile-preserve-period-help').textContent = sourcePeriod === null
    ? '输入稿没有可保留的非平凡精确梭序周期' : '保留原稿的 ' + sourcePeriod + ' 梭循环';
  const profileBudgetValid = state.model?.mode === 'liftplan' ? true : renderProfileChangedCellBudget();
  byId('solve-sequence-profile').hidden = !canSolveProfile;
  byId('solve-sequence-profile').disabled = !idle || !canSolveProfile || !budgetValid || !profileBudgetValid;
  byId('open-profile-controls').hidden = !loaded;
  byId('profile-solve-help').textContent = canSolveProfile
    ? '沿用首末梭、实际动作域和已有保护。原生踏板只使用本稿单踏板／已用踏板组合；原生提综只使用所选综片切换域。默认候选精确最少改格；可选按输入稿检测到的重复梭序周期搜索，并在该约束内最少改格。仍需人工对照设计意图，不重穿综或改系综。'
    : '四类阈值可以检查任意稿；严格联动求解需要完整原生踏板／提综表示。';
  byId('solve-sequence').disabled = !idle || !repairable() || !budgetValid;
  byId('solve-sequence').textContent = state.model?.mode === 'liftplan' && state.maxChangedCells !== null
    ? '在 ' + state.maxChangedCells + ' 格上限内求解' : '整段求最低罚分';
  byId('solve-sequence-strict').disabled = !idle || !repairable() || !budgetValid;
  renderSequenceTradeoff();
  renderShaftReduction();
  renderTreadleReduction();
  renderTreadleDelivery();
  renderTabbyPlanner();
  renderCheckpoints();
  byId('sequence-eligibility').textContent = state.model?.mode === 'both'
    ? '双表示踏法域：各单踏板与本稿已用踏板组合。按原系综同步重建提综，不单独搜索任意提综，也不删掉任一表示。'
    : state.model?.mode === 'tieup'
    ? '踏法域：各单踏板与本稿已用的踏板组合。区间内可联动任意梭数；局部搜索的 0–8 梭限制不适用于本按钮。'
    : state.model?.mode === 'liftplan'
      ? state.sequenceActionDomain === 'per-pick-original-shaft-subsets'
        ? '提综域：每梭保持原动作，或 XOR 切换原有综片的任意子集；精确枚举，不重新穿综。超过 12 片综直接拒绝，不返回近似结果。'
        : '提综域：每梭保持原动作，或相对本次当前稿只增／删一片原编号综。可联动多梭，不受局部 0–8 梭限制；不搜索任意综片子集。'
      : '完整载入有效 WIF 后可按原有踏法或原生提综动作域求解。';
  const target = selectedTarget();
  byId('search-target').disabled = !idle || !target;
  byId('target-context').textContent = !loaded ? '点选当前稿的一段超长浮线。'
    : !repairable() ? '当前没有可编辑的原生动作。'
      : state.preview ? '搜索以当前稿为准；切回当前稿可选择另一段。'
        : state.analysis.limit !== state.limit ? '上限已更改，请先重新分析全稿。'
          : target ? spanLabel(target) + '。仅检索选区内未保护的一梭；不会自动采用。'
            : '在超长段列表点选一段，或将光标移到该段内。';
  for (const option of byId('target-options').children) option.lastElementChild.disabled = !idle || state.preview;
  byId('download-original').disabled = !loaded;
  byId('download-project').disabled = !idle;
  byId('download-project-package').disabled = !idle;
  byId('download-current').disabled = !idle;
  const hasIncompleteActionRows = Object.values(state.model?.actionRowDiagnostics ?? {})
    .some(diagnostics => diagnostics.explicitEmptyRows.length > 0 || diagnostics.missingRows.length > 0);
  byId('normalize-empty-actions').disabled = !idle || state.preview || !hasIncompleteActionRows;
  byId('download-action-normalization-report').disabled = !idle || state.preview || !hasIncompleteActionRows;
  byId('download-action-normalization-package').disabled = !idle || state.preview || !hasIncompleteActionRows;
  byId('verify-action-normalization').disabled = !idle || !byId('action-normalization-record-file').files?.length
    || !byId('action-normalization-source-file').files?.length || !byId('action-normalization-output-file').files?.length;
  byId('download-liftplan').disabled = !idle;
  byId('download-adacad-project').disabled = !idle;
  byId('append-adacad-project').disabled = !idle;
  byId('download-adacad-structure').disabled = !idle;
  byId('megado-check').disabled = !idle;
  renderMegadoExportControls();
  byId('download-pick-sheet').disabled = !idle;
  renderWarpWinding(idle);
  byId('open-pick-reader').disabled = !idle;
  byId('download-handoff-package').disabled = !idle;
  byId('handoff-file').disabled = !idle;
  byId('handoff-file-label').setAttribute('aria-disabled', String(!idle));
  byId('handoff-shaft-order').disabled = !idle || !state.handoff;
  const paletteRepair = state.handoff?.review?.paletteRepair;
  byId('repair-handoff-palette-entries').disabled = !idle || paletteRepair?.status !== 'eligible';
  byId('download-handoff-palette-entries').disabled = !idle || paletteRepair?.status !== 'ready'
    || state.handoff?.source !== state.source;
  const merge = state.handoffMerge;
  const mergeCurrent = Boolean(state.handoff && merge && state.handoff.source === state.source
    && merge.localSource === state.source && merge.returnedSource === state.handoff.returnedSource
    && Array.isArray(merge.review?.entries));
  const mergePages = mergeCurrent ? Math.max(1, Math.ceil(merge.review.entries.length / handoffMergePageSize)) : 0;
  byId('handoff-merge-previous').disabled = !idle || !mergeCurrent || merge.page <= 0;
  byId('handoff-merge-next').disabled = !idle || !mergeCurrent || merge.page + 1 >= mergePages;
  byId('handoff-merge-base-file').disabled = !idle || !state.handoff || state.handoff.source !== state.source;
  byId('handoff-merge-base-label').setAttribute('aria-disabled', String(!idle || !state.handoff || state.handoff.source !== state.source));
  byId('handoff-merge-mapping-edit').disabled = !idle || !mergeCurrent || !merge.review.explicitTreadleMap;
  updateMergeTreadleMappingControls();
  byId('handoff-merge-preview').disabled = !idle || !mergeCurrent || !merge?.review;
  byId('download-handoff-merge-record').disabled = !idle || !mergeCurrent || !merge?.preview;
  byId('download-handoff-merge-package').disabled = !idle || !mergeCurrent || !merge?.preview;
  byId('open-handoff-merge-package-file').disabled = !idle || !loaded;
  byId('open-handoff-merge-package-label').setAttribute('aria-disabled', String(!idle || !loaded));
  byId('verify-handoff-merge-record-file').disabled = !idle || !mergeCurrent || !merge?.preview;
  byId('verify-handoff-merge-record-label').setAttribute('aria-disabled', String(!idle || !mergeCurrent || !merge?.preview));
  byId('handoff-merge-adopt').disabled = !idle || !mergeCurrent || !merge?.preview
    || merge.preview.source === state.source;
  const suggestedShaftOrder = uniqueHandoffShaftOrder(state.handoff);
  byId('fill-handoff-shaft-order').hidden = !suggestedShaftOrder;
  byId('fill-handoff-shaft-order').disabled = !idle || !suggestedShaftOrder;
  byId('normalize-handoff-shafts').disabled = !idle || !canNormalizeHandoff(state.handoff);
  byId('download-normalized-handoff').disabled = !idle || !state.handoff?.shaftOrder;
  byId('adopt-handoff').disabled = !idle || !state.handoff || !state.handoff.review.sameDimensions;
  updateHandoffProfileControls(idle);
  const patchSelection = state.handoff?.selectedRows?.size ?? 0;
  const includesLockedPick = [...(state.handoff?.selectedRows ?? [])].some(row => state.lockedPicks.has(row));
  byId('preview-handoff-picks').disabled = !idle || patchSelection === 0 || includesLockedPick
    || !canAdoptHandoffPicks(state.handoff) || !byId('handoff-rescan').hidden;
  byId('preview-handoff-picks').textContent = '预览所选 ' + patchSelection + ' 梭';
  byId('download-handoff').disabled = !idle || !state.handoff;
  byId('download-handoff-record').disabled = !idle || !state.handoff;
  byId('download-handoff-review-package').disabled = !idle || !state.handoff;
  byId('verify-handoff-record-file').disabled = !idle || !state.handoff;
  byId('verify-handoff-record-label').setAttribute('aria-disabled', String(!idle || !state.handoff));
  byId('handoff-clear').disabled = !idle || !state.handoff;
  byId('handoff-more').disabled = !idle;
  for (const row of byId('handoff-rows').children) {
    row.lastElementChild.lastElementChild.disabled = !idle;
    row.children[0].children[0].disabled = !idle;
  }
  byId('review').disabled = !idle;
  byId('review-eligibility').textContent = state.model?.mode === 'both'
    ? '双表示累计清单以原踏板编号列出全部已采用修订；提综按原系综同步，两个表示在完整重解析时逐梭核对。'
    : '从文件第 1 梭开始编号；清单包含全部已采用修订，不受本次自动搜索选区限制。';
  byId('download-review').disabled = !idle || !state.review;
  byId('download-review-record').disabled = !idle || !state.review;
  byId('verify-review-record-file').disabled = !idle || !state.review;
  byId('verify-review-record-label').setAttribute('aria-disabled', String(!idle || !state.review));
  byId('undo-adoption').disabled = !idle || (!state.previous && !state.structuralPrevious);
  byId('undo-adoption').textContent = state.threadingUndo ? '撤销单经穿综修正'
    : state.structuralPrevious ? '撤销结构变更' : '撤销上次采用';
  byId('workspace-save').disabled = !idle;
  byId('workspace-undo').disabled = !idle || (!state.previous && !state.structuralPrevious);
  byId('workspace-undo').textContent = state.threadingUndo ? '撤销单经穿综修正'
    : state.structuralPrevious ? '撤销结构变更' : '撤销采用';
  byId('download-project').disabled = !idle || Boolean(state.pendingProjectExport);
  byId('download-project-package').disabled = !idle || Boolean(state.pendingProjectExport || state.pending);
  byId('replace-save').disabled = state.busy || !state.pending || Boolean(state.pendingProjectExport);
  byId('confirm-project-export').disabled = state.busy || !state.pendingProjectExport;
  byId('dismiss-project-export').disabled = state.busy || !state.pendingProjectExport;
  renderProjectExportConfirmation();
  renderRecovery();
  document.body.dataset.loaded = String(loaded);
  workspace.render({candidateAvailable: Boolean(state.candidate?.model)});
  const sessionState = byId('workspace-state');
  sessionState.dataset.tone = state.candidate?.model ? 'candidate' : hasUnexportedWork() ? 'unsaved' : 'normal';
  sessionState.textContent = !loaded ? '文件仅在本机处理，不自动保存。'
    : state.pending ? '替换尚未确认 · 当前工程仍保留'
      : state.busy ? '正在计算 · 当前稿未改'
        : state.analysis.limit !== state.limit ? '显示 F=' + state.analysis.limit + ' 的旧诊断 · 请分析全稿'
          : state.candidate?.model ? '候选未采用 · 下载和阅读仍使用当前稿'
            : hasUnexportedWork() ? '工程有未导出更改 · 请保存工程'
              : '当前已采用稿 · 无未导出的工程更改';
  const locked = state.lockedPicks.has(state.row);
  byId('lock-pick').disabled = !idle || !repairable();
  byId('pick-treadles').disabled = !idle || !repairable() || locked;
  syncPickActionKeys();
  byId('pick-repeat-period').disabled = byId('pick-treadles').disabled;
  byId('preview-pick').disabled = byId('pick-treadles').disabled;
  byId('lock-pick').setAttribute('aria-pressed', String(locked));
  byId('lock-pick').textContent = locked ? '解除这一梭的保护' : '保护这一梭';
  byId('view-candidate').disabled = !idle || !state.candidate?.model;
  byId('accept-candidate').disabled = !idle || unappliedPickSelection || !state.candidate?.source || !state.candidate?.model
    || !state.candidate.changes?.length || state.candidate.status === 'liftplan-only';
  byId('bad-line').disabled = !idle || byId('bad-line').options.length < 2;
  const hasViolations = loaded && currentView().analysis?.violations.length > 0;
  byId('previous-violation').disabled = !idle || !hasViolations;
  byId('next-violation').disabled = !idle || !hasViolations;
  for (const [id, pressed] of [['view-current', !state.preview], ['view-candidate', state.preview], ['face-front', !state.face], ['face-back', state.face], ['axis-weft', state.axis === 'weft'], ['axis-warp', state.axis === 'warp']]) byId(id).setAttribute('aria-pressed', String(pressed));
  byId('repair-eligibility').textContent = !loaded ? '载入后，可诊断全稿与选择候选范围。'
    : !repairable() ? '当前没有可编辑动作；原稿仍可下载。'
      : state.model.mode === 'both' ? '双表示修补沿用原穿综与系综，只搜索原踏板动作；同时更新对应提综行，完整重解析不一致就拒绝。'
      : state.model.mode === 'liftplan' ? '保留穿综和原生 LIFTPLAN；每个可改梭只加或删一片综，联合检查经纬浮长。有限贪心，不保证全部达标。'
        : '保留穿综和系综，仅在指定梭范围内寻找局部踏法改进；不保证全部达标。';
  const lifting = state.model?.mode === 'liftplan';
  byId('pick-action-label').textContent = lifting ? '受动综片编号（逗号分隔，留空表示无动作）' : '踏板编号（逗号分隔，留空表示不踩）';
  const tieupPreview = state.candidate?.status === 'tieup-manual';
  const repeatPreview = state.candidate?.status === 'repeat-manual';
  byId('current-action-heading').textContent = tieupPreview ? '原受动综片' : lifting ? '当前受动综片' : '当前踏板';
  byId('candidate-action-heading').textContent = repeatPreview ? '同步后的动作' : tieupPreview ? '候选受动综片' : lifting ? '候选受动综片' : '候选踏板';
  byId('repair').textContent = lifting ? '找提综候选' : '找踏法候选';
  renderTieupRepair();
  renderMotifMatches();
  renderWorkspaceNext();
}

function hasUnexportedWork() {
  return Boolean(state.model && state.editRevision !== state.exportedRevision);
}

function renderProjectExportConfirmation() {
  const pending = state.pendingProjectExport;
  byId('project-export-confirmation').hidden = !pending;
  if (!pending) return;
  const canContinue = Boolean(pending.continueWithReplacement && state.pending
    && pending.source === state.source && pending.revision === state.editRevision);
  byId('project-export-confirmation-text').textContent = '浏览器已收到下载请求，但网页无法知道文件是否真正落盘。'
    + (canContinue ? '请在下载目录找到本次工程 JSON 后确认；确认后会继续打开已选的新文件。'
      : pending.continueWithReplacement ? '请在下载目录找到本次工程 JSON 后确认。若期间工程有新改动，确认只记录这份下载的版本，新文件不会替换当前工程。'
        : '找到本次 ' + pending.format + ' 文件后再确认；否则请保留“未保存”状态。');
  byId('confirm-project-export').textContent = canContinue
    ? '确认文件已落盘并继续打开新文件' : '确认这份工程文件已落盘';
}

function renderReplacement() {
  byId('replace-panel').hidden = !state.pending;
  if (!state.pending) return;
  const unexported = hasUnexportedWork();
  if (state.pending.settings.revertThreading) {
    byId('replace-details').textContent = '撤销将恢复修前 WIF，并将它作为工程基准。保护范围不变；修正稿的命名快照、踏板交付及未采用候选不会带入，需保留时请先下载当前工程。'
      + '这不会撤回实织或迁移现场登记；若已经按修正稿继续织，请先核对实物与独立的进度文件。';
    byId('replace-confirm').textContent = unexported ? '放弃未导出更改，撤销穿综修正' : '确认撤销穿综修正';
    return;
  }
  if (state.pending.settings.threadingDraft) {
    byId('replace-details').textContent = '修正稿通过已登记梭与当前工程保护的核验。打开后保留这份修前 WIF 的一步撤销；不合并旧穿综、命名快照、未采用候选或更早的撤销历史。'
      + '要保留这些内容，请先下载旧工程。进入新工程后，打开逐梭阅读台重新核验并确认旧登记。';
    byId('replace-confirm').textContent = unexported ? '放弃未导出更改，打开修正工程' : '确认打开独立修正工程';
    return;
  }
  if (state.pending.settings.rethreaded) {
    byId('replace-details').textContent = '将少综稿作为独立新工程打开，需要重新穿综。当前工程、原稿和未采用候选不会合并进去；要保留当前工程，请先保存到本机。新稿以新的穿综和提综为起点，保留当前保护范围，清空旧修补预算与撤销记录。选择前不替换任何稿件。';
    byId('replace-confirm').textContent = unexported ? '放弃未导出更改，打开少综新工程' : '确认打开少综独立工程';
    return;
  }
  byId('replace-details').textContent = '当前“' + state.name + (unexported ? '”有尚未导出的改动或设置。' : '”的工程已确认保存。')
    + '新文件“' + state.pending.name + '”已验证成功；选择前不会替换任何稿件。'
    + packageImportNote(state.pending.settings);
  byId('replace-confirm').textContent = unexported ? '放弃当前未导出工作，打开新文件' : '已确认工程文件已保存，打开新文件';
}

function applyPendingSource() {
  if (!state.pending || state.busy) return;
  const {result, source, name, settings, handoffAdoption} = state.pending;
  commit(result, source, name, settings);
  if (settings.revertThreading) {
    markProjectEdited();
    render();
    byId('open-pick-reader').focus();
    say('已恢复修前 WIF 和基准；当前保护不变，现场登记没有迁移。' + assessment(state.analysis));
    return;
  }
  if (settings.threadingDraft) {
    state.column = settings.threadingDraft.column - 1;
    state.row = (settings.threadingDraft.changedPicks[0] ?? (settings.threadingDraft.progress.nextPick + 1)) - 1;
    state.axis = 'warp';
    markProjectEdited();
    render();
    byId('open-pick-reader').focus();
    say('已打开独立修正工程，并定位到修正的经线。旧登记尚未套用；在逐梭阅读台核验后再确认续接。' + assessment(state.analysis));
    return;
  }
  if (handoffAdoption || settings.rethreaded) markProjectEdited();
  controls();
  say((settings.recoveryVersion ? '已按你的选择恢复本机副本。' : '已按你的选择打开新文件。')
    + packageImportNote(settings) + assessment(state.analysis));
}

function settingsUI() {
  const rows = state.model?.rows ?? 1;
  byId('float-limit').value = state.limit; byId('limit-readout').textContent = state.limit + ' 格';
  for (const [id, value] of [['start-pick', state.start], ['end-pick', state.end]]) { byId(id).max = rows; byId(id).value = value + 1; }
  byId('start-readout').textContent = state.start + 1; byId('end-readout').textContent = state.end + 1;
  byId('max-changes').value = state.maxChanges; byId('changes-readout').textContent = state.maxChanges;
}

function invalidateRaster() { state.raster = null; }

function sourceColorsShown() { return state.colorMode === 'source' && state.colors?.available; }

function colorLiteral(color) {
  return color ? '#' + color.map(value => value.toString(16).padStart(2, '0')).join('') : '未提供 / 无法读取';
}

function renderSourceColors() {
  const source = sourceColorsShown();
  byId('color-mode').value = source ? 'source' : 'structure';
  byId('warp-legend').hidden = Boolean(source); byId('weft-legend').hidden = Boolean(source);
  byId('source-color-legend').hidden = !source;
  byId('color-readout').hidden = !source;
  const privateSections = state.model?.privateSections ?? [];
  byId('source-private-status').hidden = privateSections.length === 0;
  byId('source-private-status').textContent = privateSections.length
    ? 'WIF 1.1 私有节（' + privateSections.map(section => '[' + section.name + ']').join('、')
      + '）已随源文件原始字节保留；本工具不解释或同步其专属数据。修改组织后这些数据可能不再匹配，请在目标 CAD 检查。' : '';
  const multiShaftEnds = state.model?.threading?.filter(entry => Array.isArray(entry) && entry.length > 1).length ?? 0;
  const parseWarnings = state.model?.warnings ?? [];
  const interchangeWarnings = multiShaftEnds
    ? ['当前有 ' + multiShaftEnds + ' 根经线穿入多片综；跨软件回导时请重新核对 THREADING 和全部交点，某些 WIF 编辑器可能只保留一片综。']
    : [];
  const allWarnings = [...parseWarnings, ...interchangeWarnings];
  byId('source-parse-status').hidden = allWarnings.length === 0;
  byId('source-parse-status').textContent = allWarnings.length
    ? 'WIF 兼容提示：' + allWarnings.join(' ') : '';
  renderActionAudit();
  if (!state.model) return;
  const colors = state.colors;
  let message = !colors?.available ? '未读到可用原稿色，使用结构蓝白；没有补造纱线色。'
    : !source ? '当前为结构蓝白；可切换原稿纱线色，显示设置不改变 WIF。'
      : (colors.complete ? '已读取全部经纬原稿色。' : '原稿配色不完整，缺色交点用中性灰。')
        + (state.overlays ? '浮长和改格叠加会染色；关闭标注可看未叠加 RGB。' : '显示未经标注染色的原稿 RGB 平涂。');
  if (colors?.warnings.length) message += ' ' + colors.warnings.join(' ');
  byId('source-color-status').textContent = message;
  for (const [axis, position] of [['warp', state.column], ['weft', state.row]]) {
    const color = colors?.[axis]?.[position] ?? null;
    byId(axis + '-color-swatch').style.backgroundColor = color ? colorLiteral(color) : '#b2b2b2';
    byId(axis + '-color-value').textContent = colorLiteral(color);
  }
}

function renderActionAudit() {
  const panel = byId('source-action-audit');
  const list = byId('source-action-audit-list');
  const model = state.model;
  if (state.actionAuditModel !== model) {
    state.actionAuditModel = model;
    state.actionAuditPage = 0;
  }
  const pageSize = 48;
  if (!model) {
    panel.hidden = true;
    list.replaceChildren();
    return;
  }
  const sections = [
    ['TIEUP', '踏板系综', '踏板'],
    ['TREADLING', '逐梭踏法', '梭'],
    ['LIFTPLAN', '逐梭提综', '梭']
  ];
  const issues = [];
  for (const [name, label, unit] of sections) {
    const diagnostics = model.actionRowDiagnostics?.[name];
    if (!diagnostics) continue;
    for (const row of diagnostics.explicitEmptyRows ?? []) issues.push({name, label, unit, row, kind: 'explicit'});
    for (const row of diagnostics.missingRows ?? []) issues.push({name, label, unit, row, kind: 'missing'});
  }
  panel.hidden = issues.length === 0;
  list.replaceChildren();
  if (!issues.length) return;
  byId('source-action-audit-summary').textContent = '发现 ' + issues.length + ' 条空值或缺失动作；解析按零动作保留，组织图因此可能不是原作者意图。';
  const pageCount = Math.ceil(issues.length / pageSize);
  state.actionAuditPage = Math.max(0, Math.min(state.actionAuditPage, pageCount - 1));
  const start = state.actionAuditPage * pageSize;
  byId('source-action-audit-page-status').textContent = '第 ' + (state.actionAuditPage + 1) + ' / ' + pageCount + ' 页 · 显示 ' + (start + 1)
    + '–' + Math.min(issues.length, start + pageSize) + ' / ' + issues.length + ' 项';
  byId('source-action-audit-previous').hidden = pageCount < 2;
  byId('source-action-audit-next').hidden = pageCount < 2;
  byId('source-action-audit-previous').disabled = state.actionAuditPage === 0;
  byId('source-action-audit-next').disabled = state.actionAuditPage + 1 >= pageCount;
  for (const issue of issues.slice(start, start + pageSize)) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    const kind = issue.kind === 'explicit' ? '显式空值' : '缺失项（按零动作）';
    let dependent = '';
    if (issue.name === 'TIEUP') {
      const picks = model.treadling?.flatMap((pick, index) => pick.includes(issue.row) ? [index + 1] : []) ?? [];
      dependent = picks.length ? ' · 被第 ' + picks.slice(0, 8).join('、') + ' 梭引用' + (picks.length > 8 ? '等' : '') : ' · 当前无梭引用';
    }
    label.textContent = '[' + issue.name + '] 第 ' + issue.row + ' ' + issue.unit + '：' + kind + dependent;
    const locate = document.createElement('button');
    locate.type = 'button'; locate.className = 'button ghost'; locate.textContent = '定位';
    locate.setAttribute('aria-label', '定位 [' + issue.name + '] 第 ' + issue.row + ' 项');
    locate.addEventListener('click', () => {
      if (state.busy || state.pending) return;
      if (issue.name === 'TIEUP') {
        byId('tieup-empty-treadle').value = String(issue.row);
        renderTieupRepair();
        byId('tieup-empty-treadle').focus();
        return;
      }
      state.row = issue.row - 1; state.axis = 'weft'; state.selectedViolation = -1; state.traceTarget = null;
      render(); byId('pick-treadles').focus();
    });
    item.append(label, locate);
    list.append(item);
  }
}

byId('source-action-audit-previous').addEventListener('click', () => {
  if (state.actionAuditPage === 0) return;
  state.actionAuditPage -= 1;
  renderActionAudit();
});
byId('source-action-audit-next').addEventListener('click', () => {
  state.actionAuditPage += 1;
  renderActionAudit();
});

let checkedAdaCadModel = null;
let checkedWeavePointModel = null;
let weavePointResult = null;
function renderAdaCadHandoff() {
  const panel = byId('adacad-handoff');
  panel.hidden = !state.model;
  if (!state.model) return;
  if (checkedAdaCadModel === state.model) return;
  const result = inspectAdaCadHandoff(state.model);
  checkedAdaCadModel = state.model;
  byId('adacad-handoff-summary').textContent = '源码固定至 AdaCAD ' + result.profile.version
    + '（' + result.profile.commit.slice(0, 7) + '）。已在未登录的公开工作区用合成 WIF 实测到 Firebase Storage 上传请求；本项预检只在本页本机检查解析结果，不会访问目标站点。';
  const list = byId('adacad-handoff-findings');
  list.replaceChildren();
  for (const finding of result.findings) {
    const item = document.createElement('li');
    item.dataset.severity = finding.severity;
    item.textContent = finding.text;
    list.append(item);
  }
  byId('adacad-wif-source').href = result.profile.source;
  byId('adacad-file-source').href = result.profile.fileService;
  byId('adacad-workspace-source').href = result.profile.workspaceService;
  byId('adacad-upload-source').href = result.profile.uploadService;
}

function renderWeavePointMode() {
  const select = byId('weavepoint-mode');
  const readout = byId('weavepoint-mode-readout');
  if (!weavePointResult || weavePointResult.status !== 'dual') {
    readout.textContent = '';
    return;
  }
  const declaredMode = select.value || null;
  const preservation = byId('weavepoint-preservation').value || null;
  const returnedMode = state.handoff?.source === state.source ? state.handoff.review.after.mode : null;
  const result = inspectWeavePointHandoff(state.model, {declaredMode, preservation, returnedMode});
  byId('weavepoint-handoff-save').textContent = result.saveInstruction
    + (result.returnCheck ? ' ' + result.returnCheck.text : '');
  readout.textContent = !declaredMode ? '先查看 WeavePoint 9 当前工作模式，再选择；这里没有默认推断。'
    : !preservation ? '已声明当前模式为 ' + result.modes.find(item => item.id === declaredMode).label
      + '；请选择要保存当前模式还是两种表示。'
      : result.modes.find(item => item.id === declaredMode).text;
}

function renderWeavePointHandoff() {
  const panel = byId('weavepoint-handoff');
  panel.hidden = !state.model;
  if (!state.model) {
    checkedWeavePointModel = null; weavePointResult = null;
    return;
  }
  if (checkedWeavePointModel !== state.model) {
    weavePointResult = inspectWeavePointHandoff(state.model);
    checkedWeavePointModel = state.model;
    byId('weavepoint-handoff-summary').textContent = weavePointResult.summary;
    byId('weavepoint-handoff-save').textContent = weavePointResult.saveInstruction;
    byId('weavepoint-handoff-claims').replaceChildren(
      ...weavePointResult.claims.map(text => { const item = document.createElement('li'); item.textContent = text; return item; })
    );
    const select = byId('weavepoint-mode');
    select.replaceChildren(...[{id: '', label: '先选择目标软件当前模式'}, ...weavePointResult.modes].map(mode => {
      const option = document.createElement('option'); option.value = mode.id; option.textContent = mode.label; return option;
    }));
    byId('weavepoint-preservation').replaceChildren(...[
      {id: '', label: '先声明保存方式'},
      {id: 'current', label: '只保留所选当前模式'},
      {id: 'both', label: '同时保留两种表示'}
    ].map(item => { const option = document.createElement('option'); option.value = item.id; option.textContent = item.label; return option; }));
    select.hidden = weavePointResult.status !== 'dual';
    byId('weavepoint-mode-label').hidden = weavePointResult.status !== 'dual';
    byId('weavepoint-preservation').hidden = weavePointResult.status !== 'dual';
    byId('weavepoint-preservation-label').hidden = weavePointResult.status !== 'dual';
    byId('weavepoint-manual').href = weavePointResult.profile.manual;
  }
  renderWeavePointMode();
}

function renderMegadoHandoff() {
  const panel = byId('megado-handoff');
  panel.hidden = !state.model;
  byId('megado-support-link').href = 'https://www.louetdobby.com/dobby-looms/megado-1';
  byId('megado-help-link').href = MEGADO_WIF_HELP;
  if (!state.model) {
    megadoResult = null;
    megadoSource = '';
    megadoStock = null;
    renderMegadoExportControls();
    return;
  }
  if (megadoSource !== state.source) {
    megadoSource = state.source;
    megadoResult = null;
    megadoStock = null;
    byId('megado-stock-positions').value = '';
    byId('megado-filename').value = suggestMegadoFilename(state.name);
    byId('megado-capacity').value = '';
  }
  byId('megado-check').disabled = state.busy || Boolean(state.pending);
  const current = megadoResult?.source === state.source
    && megadoResult.filename === byId('megado-filename').value
    && megadoResult.shaftCapacity === Number(byId('megado-capacity').value);
  byId('megado-results').hidden = !megadoResult;
  byId('megado-download-wif').disabled = !current || megadoResult.status !== 'ready'
    || state.busy || Boolean(state.pending);
  byId('megado-download-report').disabled = !current || state.busy || Boolean(state.pending);
  byId('megado-stock-build').disabled = !current || megadoResult?.status !== 'ready'
    || state.busy || Boolean(state.pending);
  byId('megado-stock-reserve').disabled = !current || state.busy || Boolean(state.pending);
  if (!megadoResult) {
    byId('megado-stock-results').hidden = true;
    renderMegadoExportControls();
    return;
  }
  const result = megadoResult;
  const ready = result.status === 'ready';
  byId('megado-summary').dataset.tone = ready ? 'normal' : 'blocked';
  byId('megado-summary').textContent = (ready ? '可另存独立 LIFTPLAN WIF：' : '预检未通过：')
    + result.filename + ' · ' + result.original.columns + ' 经 × ' + result.original.rows
    + ' 梭 · 源稿 ' + result.original.shafts + ' 综 / ' + (result.original.mode === 'liftplan' ? '原生 LIFTPLAN'
      : result.original.mode === 'both' ? '一致双表示' : 'TIEUP + TREADLING')
    + (result.output ? ' · 导出保留 ' + result.output.emptyPicks + ' 梭空动作' : '');
  const populate = (id, entries, fallback) => {
    const list = byId(id);
    list.replaceChildren(...(entries.length ? entries.map(entry => {
      const item = document.createElement('li');
      item.textContent = typeof entry === 'string' ? entry : '[' + entry.section + '] ' + entry.description;
      return item;
    }) : [Object.assign(document.createElement('li'), {textContent: fallback})]));
  };
  populate('megado-inventory', result.inventory, '未发现本预检列出的颜色、间距、厚度、符号或私有数据节。');
  populate('megado-warnings', result.warnings, '未发现需额外提示的 WIF 条件；仍须在目标机台确认。');
  populate('megado-blockers', result.blockers, '');
  byId('megado-blocker-group').hidden = result.blockers.length === 0;
  renderMegadoStock();
}

function runMegadoPreflight() {
  if (!state.model || state.busy || state.pending) return;
  try {
    megadoResult = {...createMegadoHandoff(state.source, {filename: byId('megado-filename').value,
      shafts: Number(byId('megado-capacity').value)}), source: state.source};
    megadoSource = state.source;
    megadoStock = null;
    renderMegadoHandoff();
    say(megadoResult.status === 'ready'
      ? 'Megado 预检完成；WIF 和交接清单只会下载，不更改当前稿。'
      : 'Megado 预检列出未通过项；未生成可上机 WIF。');
  } catch (error) {
    megadoResult = null;
    byId('megado-results').hidden = true;
    say('Megado WIF 预检失败：' + error.message + ' 当前稿未改。', true);
  }
}

function currentMegadoResult() {
  const result = megadoResult;
  if (!result || result.source !== state.source || result.filename !== byId('megado-filename').value
    || result.shaftCapacity !== Number(byId('megado-capacity').value)) return null;
  return result;
}

function megadoTextFingerprint(source) {
  return crypto.subtle.digest('SHA-256', encoder.encode(source)).then(bytes =>
    Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join(''));
}

function megadoStockSnapshot() {
  if (!megadoStock) return null;
  return JSON.stringify({filename: megadoStock.filename, capacity: megadoStock.capacity,
    shaftPositions: megadoStock.shaftPositions, reservePerShaft: megadoStock.reservePerShaft,
    installedCounts: megadoStock.installedCounts, inputTexts: megadoStock.inputTexts, result: megadoStock.result});
}

function renderMegadoExportControls() {
  const preflight = currentMegadoResult();
  const ready = preflight?.status === 'ready' && !state.busy && !state.pending
    && megadoStock?.source === state.source && megadoStock.filename === preflight.filename
    && megadoStock.capacity === preflight.shaftCapacity && Boolean(megadoStock.result);
  byId('megado-stock-print').disabled = !ready;
  byId('megado-download-package').disabled = !ready || !megadoStock.shaftPositions;
}

function renderMegadoStock() {
  const panel = byId('megado-stock-results');
  const stock = megadoStock;
  panel.hidden = !stock;
  renderMegadoExportControls();
  if (!stock || stock.source !== state.source || !stock.result) return;
  const {result} = stock;
  const rows = byId('megado-stock-rows');
  const builtRows = result.records.map(record => {
    const row = document.createElement('tr');
    const entries = [
      record.position === null ? '未声明机台位置' : String(record.position),
      record.sourceShaft === null ? '本稿不使用' : 'WIF ' + record.sourceShaft,
      String(record.required) + ' 根'
    ];
    for (const value of entries) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const available = document.createElement('td');
    if (record.position !== null && record.required > 0) {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.step = '1';
      input.inputMode = 'numeric';
      input.setAttribute('aria-label', '机台物理综位 ' + record.position + ' 已装综丝数量');
      input.setAttribute('data-inventory-position', String(record.position));
      input.value = stock.inputTexts[record.position - 1] ?? '';
      input.addEventListener('input', event => {
        if (megadoStock?.source !== state.source) return;
        megadoStock.inputTexts[record.position - 1] = event.currentTarget.value;
        byId('megado-stock-result').textContent = '数量输入有变化；点击“核对输入的实有数”后才更新逐框差额。';
      });
      available.append(input);
    } else available.textContent = record.position === null ? '先声明实体位置' : '不需核对';
    row.append(available);
    const minimum = document.createElement('td');
    minimum.textContent = String(record.minimum) + ' 根' + (record.reserve ? '（含预留 ' + record.reserve + '）' : '');
    row.append(minimum);
    const shortage = document.createElement('td');
    shortage.textContent = record.shortfall === null ? '未知' : String(record.shortfall) + ' 根';
    row.append(shortage);
    return row;
  });
  rows.replaceChildren(...builtRows);
  byId('megado-stock-compare').disabled = result.status === 'needs-physical-order'
    || result.status === 'over-capacity' || state.busy || Boolean(state.pending);
  byId('megado-heddle-stock').dataset.status = result.status === 'sufficient' ? 'sufficient'
    : result.status === 'shortage' ? 'shortage' : 'unknown';
  const summary = { 'needs-physical-order': 'WIF 每综需求已计数；在上方声明从织者侧到后梁的完整实体位置映射后，才能把编号对应到本机综框。',
    'needs-inventory': 'WIF 每综需求已列出；数量栏为空或未完整输入，暂不能判定库存够用或短缺。',
    shortage: '按你输入的逐框实有数与预留目标，至少短缺 ' + result.totalShortfall + ' 根。盈余只属于各自综框，不会自动抵消其它综框短缺。',
    sufficient: '按你输入的逐框实有数与预留目标，没有数量短缺。此结果只比较数字，未检验综丝实物状态、布局或可用性。',
    'over-capacity': 'WIF 声明的综片数量超过所选机型；没有截短综片，也没有计算实体库存。' };
  byId('megado-stock-summary').textContent = result.status === 'over-capacity' ? summary[result.status]
    : (result.columns + ' 经 · WIF 逐综需求总计 ' + result.requiredTotal + ' 根' + summary[result.status]);
  byId('megado-stock-result').textContent = result.status === 'needs-inventory'
    ? '填入每个使用综框上实际已有的综丝数量，再点击“核对输入的实有数”。未填不会按零处理。'
    : result.status === 'shortage' || result.status === 'sufficient' ? summary[result.status] : '';
}

function readMegadoShaftPositions(capacity) {
  const raw = byId('megado-stock-positions').value.trim();
  if (!raw) return null;
  const parts = raw.split(/[，,]/u).map(value => value.trim());
  if (parts.length !== state.model.shafts) {
    throw new RangeError('须按源 WIF 综号 1–' + state.model.shafts
      + ' 的顺序为每片综填写一个实际 Megado 位置，未用源综可留空。');
  }
  const usedShafts = new Set(state.model.threading.flatMap(entry => Array.isArray(entry) ? entry : [entry]));
  const assigned = new Set();
  return parts.map((part, index) => {
    if (!part || part === '—' || part === '-') {
      if (usedShafts.has(index + 1)) throw new RangeError('源 WIF 综 ' + (index + 1)
        + ' 已有经线穿入，须明确映射到一个实际 Megado 位置。');
      return null;
    }
    if (!/^[0-9]+$/u.test(part)) throw new TypeError('实体综位只能填写 1–' + capacity + ' 的位置整数；未用源综可留空。');
    const position = Number(part);
    if (!Number.isSafeInteger(position) || position < 1 || position > capacity) {
      throw new RangeError('实体综位须在 1–' + capacity + ' 之间；WIF 和库存输入未改变。');
    }
    if (assigned.has(position)) throw new TypeError('每个源 WIF 综须映射到不同实体综位；重复位置会产生错框库存结论。');
    assigned.add(position);
    return position;
  });
}

function buildMegadoStockList() {
  const preflight = currentMegadoResult();
  if (!preflight || preflight.status !== 'ready' || state.busy || state.pending) return;
  try {
    const shaftPositions = readMegadoShaftPositions(preflight.shaftCapacity);
    const reservePerShaft = Number(byId('megado-stock-reserve').value);
    const installedCounts = Array(preflight.shaftCapacity).fill(null);
    const result = analyzeMegadoHeddleStock(state.source, {capacity: preflight.shaftCapacity,
      shaftPositions, installedCounts, reservePerShaft});
    megadoStock = {source: state.source, filename: preflight.filename, capacity: preflight.shaftCapacity,
      shaftPositions: shaftPositions ? [...shaftPositions] : null, reservePerShaft, installedCounts: [...installedCounts],
      inputTexts: Array(preflight.shaftCapacity).fill(''), result};
    renderMegadoStock();
    say(result.status === 'needs-physical-order'
      ? '已从完整 WIF 穿综表统计每综用量。必须由你声明本机物理综位，才能核对实体综框库存。'
      : '已从完整 WIF 穿综表统计每综用量；请按你声明的实体位置填写实际库存。没有自动猜测综号方向。');
  } catch (error) {
    megadoStock = null;
    byId('megado-stock-results').hidden = true;
    say('综丝库存预检未生成：' + error.message + ' 当前 WIF 未改变。', true);
  }
}

function compareMegadoStock(announce = true) {
  const preflight = currentMegadoResult();
  if (!preflight || !megadoStock || megadoStock.source !== state.source || state.busy || state.pending) return false;
  try {
    const shaftPositions = readMegadoShaftPositions(preflight.shaftCapacity);
    const reservePerShaft = Number(byId('megado-stock-reserve').value);
    if (JSON.stringify(shaftPositions) !== JSON.stringify(megadoStock.shaftPositions)
      || reservePerShaft !== megadoStock.reservePerShaft) {
      throw new Error('WIF→实体综位映射或预留数已变化；请重新生成清点表，避免按旧编号计算。');
    }
    const installedCounts = [...megadoStock.installedCounts];
    for (const record of megadoStock.result.records) {
      if (record.position === null || record.required === 0) continue;
      const text = megadoStock.inputTexts[record.position - 1].trim();
      if (!text) { installedCounts[record.position - 1] = null; continue; }
      if (!/^(?:0|[1-9][0-9]*)$/u.test(text) || !Number.isSafeInteger(Number(text))) {
        throw new Error('实体位置 ' + record.position + ' 的实有综丝数须为非负安全整数。');
      }
      installedCounts[record.position - 1] = Number(text);
    }
    const result = analyzeMegadoHeddleStock(state.source, {capacity: preflight.shaftCapacity,
      shaftPositions, installedCounts, reservePerShaft});
    megadoStock.installedCounts = installedCounts;
    megadoStock.result = result;
    renderMegadoStock();
    if (announce) say(result.status === 'shortage' ? '已核对你输入的库存；至少短缺 ' + result.totalShortfall + ' 根，逐框差额已列出。'
      : result.status === 'sufficient' ? '按你的输入和自行声明的预留数，目前未见数量短缺；没有检查综丝的实体状态。'
        : '库存对照不完整；未知数量仍为未知，没有按零处理。');
    return true;
  } catch (error) {
    if (announce) say(error.message + ' 当前 WIF、综位声明和库存输入仍保留。', true);
    return false;
  }
}

async function createMegadoWorksheet(preflight, stock) {
  const [sourceWifSha256, targetWifSha256] = await Promise.all([
    megadoTextFingerprint(preflight.source), megadoTextFingerprint(preflight.output.source)
  ]);
  return createMegadoHeddleWorksheet({filename: preflight.filename, sourceWifSha256, targetWifSha256,
    capacity: preflight.shaftCapacity, reservePerShaft: stock.reservePerShaft, comparison: stock.result});
}

function readMegadoThreadingSegmentWidth() {
  const raw = byId('megado-threading-segment').value.trim();
  if (!/^[1-9][0-9]*$/u.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) > 4096) {
    throw new RangeError('每段经线数须为 1–4096 的整数。');
  }
  return Number(raw);
}

function readWarpWindingOptions() {
  const rawLength = byId('warp-winding-length').value.trim();
  if (byId('warp-winding-length').validity?.badInput || (rawLength && !/^(?:\d{1,4}(?:\.\d{1,3})?|\.\d{1,3})$/u.test(rawLength))) {
    throw new RangeError('单根整经长度须在 0.001–1000 米内，最多三位小数。');
  }
  return {endsPerBout: Number(byId('warp-winding-width').value), order: byId('warp-winding-order').value,
    lengthPerEndMm: rawLength ? Math.round(Number(rawLength) * 1000) : null};
}

async function createWarpWindingHtml(source, sourceName, options) {
  const plan = createWarpWindingPlanner(source)(options);
  const sourceWifSha256 = await megadoTextFingerprint(source);
  return createWarpWindingSheet(plan, {sourceName, sourceWifSha256});
}

async function downloadMegadoMaterials(packaged) {
  const preflight = currentMegadoResult();
  if (preflight?.status !== 'ready' || !megadoStock || state.busy || state.pending) return;
  if (!compareMegadoStock(false) || packaged && !megadoStock.shaftPositions) {
    say('库存输入或源综映射尚未通过复核，未导出。', true);
    return;
  }
  const stockSnapshot = megadoStockSnapshot();
  const floatLimit = state.limit;
  let segmentWidth;
  let warpWindingOptions;
  try {
    segmentWidth = readMegadoThreadingSegmentWidth();
    if (packaged) warpWindingOptions = readWarpWindingOptions();
  }
  catch (error) { say(error.message + ' 当前工程与库存输入未变，未导出。', true); return; }
  const operation = begin(packaged ? '正在从同一目标 WIF 整理逐梭单与综丝清点单…' : '正在生成离线综丝清点单…');
  const checkCurrent = () => {
    if (currentMegadoResult() !== preflight || megadoStockSnapshot() !== stockSnapshot || state.limit !== floatLimit
      || readMegadoThreadingSegmentWidth() !== segmentWidth
      || packaged && JSON.stringify(readWarpWindingOptions()) !== JSON.stringify(warpWindingOptions)) {
      throw new Error('WIF、浮长上限、穿综／整经设置或库存输入已变化，未下载。');
    }
  };
  try {
    const worksheet = await createMegadoWorksheet(preflight, JSON.parse(stockSnapshot));
    if (operation !== state.operation) return;
    checkCurrent();
    if (packaged) {
      const currentWif = preflight.output.source;
      const {sheet} = await request({type: 'pick-sheet', source: currentWif, limit: floatLimit}, operation);
      if (operation !== state.operation) return;
      validatePickSheet(sheet, null);
      const warpWindingHtml = await createWarpWindingHtml(currentWif, preflight.filename, warpWindingOptions);
      if (operation !== state.operation) return;
      const archive = await createHandoffPackage({currentWif, sheetHtml: sheet.html, heddleStockHtml: worksheet.html,
        threadingHtml: createMegadoThreadingWorksheet({filename: preflight.filename, source: currentWif,
          targetWifSha256: await megadoTextFingerprint(currentWif), capacity: preflight.shaftCapacity,
          shaftPositions: JSON.parse(stockSnapshot).shaftPositions, segmentWidth}).html, warpWindingHtml,
        megadoFilename: preflight.filename, risingShed: sheet.risingShed, floatLimit});
      if (operation !== state.operation) return;
      checkCurrent();
      download(archive, 'application/zip', '', preflight.filename.slice(0, -4) + '-megado.zip');
      say('已下载 Megado 预检包：目标 WIF、逐梭阅读单、色序分束单、分段穿综单、综丝清点单与文件校验清单。库存数和机台映射仍须自行核对。');
    } else {
      download(worksheet.html, 'text/html;charset=utf-8', '', worksheet.filename);
      say('已下载离线 Megado 综丝清点单。清单绑定源稿与目标 WIF 指纹；纸面记录不写回工程。');
    }
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

let renderedHandoff = null;
let renderedHandoffRows = 0;
let renderedHandoffFocus = '';
const handoffColorPageSize = 24;
const handoffColorView = {comparison: null, paletteRepair: null, page: 0};

function renderHandoffColorPage() {
  const {comparison} = handoffColorView;
  const filter = byId('handoff-color-filter').value;
  const entries = comparison.entries.filter(entry => filter === 'all'
    || (filter === 'changed' ? entry.kind === 'changed' : entry.kind !== 'changed'));
  const start = handoffColorView.page * handoffColorPageSize;
  const visible = entries.slice(start, start + handoffColorPageSize);
  const rows = byId('handoff-color-rows'); rows.replaceChildren();
  for (const entry of visible) {
    const row = document.createElement('tr');
    row.dataset.kind = entry.kind;
    const label = document.createElement('th'); label.setAttribute('scope', 'row');
    label.textContent = '第 ' + (entry.index + 1) + (entry.axis === 'warp' ? ' 根经线' : ' 梭');
    row.append(label);
    for (const color of [entry.current, entry.returned]) {
      const cell = document.createElement('td');
      cell.textContent = formatHandoffColor(color);
      row.append(cell);
    }
    rows.append(row);
  }
  byId('handoff-color-page').textContent = visible.length
    ? '显示 ' + (start + 1) + '–' + (start + visible.length) + ' / ' + entries.length + ' 项'
    : '此筛选没有记录。';
  byId('handoff-color-prev').disabled = start === 0;
  byId('handoff-color-next').disabled = start + visible.length >= entries.length;
}

function renderHandoffColors(comparison, paletteRepair = null) {
  if (handoffColorView.comparison === comparison && handoffColorView.paletteRepair === paletteRepair) return;
  handoffColorView.comparison = comparison;
  handoffColorView.paletteRepair = paletteRepair;
  handoffColorView.page = 0;
  byId('handoff-colors').hidden = !comparison;
  byId('handoff-color-details').hidden = !comparison?.entries.length;
  byId('handoff-color-details').open = false;
  if (!comparison) { byId('handoff-color-rows').replaceChildren(); return; }
  const summary = byId('handoff-color-summary');
  summary.textContent = handoffColorSummary(comparison);
  summary.dataset.colorStatus = comparison.entries.some(entry => entry.kind === 'changed') ? 'changed' : comparison.status;
  byId('handoff-color-filter').value = summary.dataset.colorStatus === 'changed' ? 'changed' : 'all';
  renderHandoffColorPage();
  if (comparison.status !== 'incomplete' || !paletteRepair) {
    byId('handoff-palette-repair').hidden = true;
    byId('download-handoff-palette-entries').hidden = true;
    return;
  }
  const repair = paletteRepair;
  byId('handoff-palette-repair').hidden = false;
  byId('repair-handoff-palette-entries').disabled = state.busy || state.pending || repair.status !== 'eligible';
  byId('download-handoff-palette-entries').hidden = repair?.status !== 'ready' || typeof repair.source !== 'string';
  byId('download-handoff-palette-entries').disabled = state.busy || state.pending || repair?.status !== 'ready';
  byId('handoff-palette-repair-summary').textContent = repair.status === 'eligible'
    ? '仅提议补入 [COLOR PALETTE].Entries=' + repair.value
        + '，重解析确认 ' + repair.restoredColors?.warp + ' 根经线和 ' + repair.restoredColors?.weft + ' 梭颜色可读、完整组织与逐线动作不变。请只另存副本，不会采用。'
        : repair.status === 'ready' ? '已生成副本：仅补入 [COLOR PALETTE].Entries=' + repair.value
          + '；重解析确认 ' + repair.warp + ' 根经线和 ' + repair.weft + ' 梭颜色完整可读、组织和动作不变。请另存，不会采用。'
          : '未安全生成副本：' + repair.reason;
  if (repair.status === 'eligible' && !byId('handoff-palette-repair-status').textContent) {
    byId('handoff-palette-repair-status').textContent = '仅识别到 [COLOR PALETTE].Entries 缺失才显示这个独立修补动作。';
  }
}

function drawHandoffCompare(canvasId, cells, columns, rows, windowRow, windowColumn, focusRow, focusColumn) {
  const canvas = byId(canvasId);
  const context = canvas.getContext('2d');
  const size = 16;
  const cellSize = canvas.width / size;
  context.clearRect(0, 0, canvas.width, canvas.height);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const absoluteRow = windowRow + row; const absoluteColumn = windowColumn + column;
      if (absoluteRow >= rows || absoluteColumn >= columns) continue;
      context.fillStyle = cells[absoluteRow * columns + absoluteColumn] ? '#28496a' : '#f1ebdc';
      context.fillRect(column * cellSize, row * cellSize, cellSize, cellSize);
      if (absoluteRow === focusRow && absoluteColumn === focusColumn) {
        context.strokeStyle = '#b45f24'; context.lineWidth = 2;
        context.strokeRect(column * cellSize + 1, row * cellSize + 1, cellSize - 2, cellSize - 2);
      }
    }
  }
  canvas.setAttribute('aria-label', '第 ' + (windowRow + 1) + '–' + Math.min(rows, windowRow + size)
    + ' 梭、第 ' + (windowColumn + 1) + '–' + Math.min(columns, windowColumn + size)
    + ' 根经线；琥珀框标出第 ' + (focusRow + 1) + ' 梭、第 ' + (focusColumn + 1) + ' 根经线。行从上向下为梭，列从左向右为经线。');
}

function renderHandoffProfile(profile, snapshot) {
  byId('handoff-profile-result').hidden = !profile;
  const table = byId('handoff-profile-rows');
  table.replaceChildren();
  if (!profile) return;
  const {limits, before, returned} = profile;
  const verdict = byId('handoff-profile-verdict');
  verdict.dataset.match = String(returned.violationCount === 0);
  verdict.textContent = '四类上限：当前稿 ' + (before.violationCount ? before.violationCount + ' 段超限' : '全部达标')
    + ' → 回导稿 ' + (returned.violationCount ? returned.violationCount + ' 段超限' : '全部达标') + '。';
  for (const [id, label] of profileFields) {
    const key = profileKeyFromId(id);
    const row = document.createElement('tr');
    const heading = document.createElement('th'); heading.setAttribute('scope', 'row'); heading.textContent = label;
    row.append(heading);
    const cap = document.createElement('td'); cap.textContent = limits[key] + ' 格'; row.append(cap);
    for (const [side, scan] of [['当前稿', before], ['回导稿', returned]]) {
      const cell = document.createElement('td');
      cell.textContent = '最长 ' + scan.longest[key] + ' 格 · ' + scan.counts[key] + ' 段超限';
      const witness = scan.firstViolations[key];
      if (witness) {
        const detail = document.createElement('small');
        const warp = key.startsWith('warp');
        const rowNumber = warp ? witness.start : witness.line;
        const columnNumber = warp ? witness.line : witness.start;
        detail.textContent = '首段起点：第 ' + rowNumber + ' 梭、第 ' + columnNumber
          + ' 根经线 · ' + witness.length + ' 格';
        cell.append(detail);
        if (snapshot.review.sameDimensions) {
          const locate = document.createElement('button');
          locate.type = 'button';
          locate.className = 'button ghost handoff-profile-locate';
          locate.textContent = '定位首段';
          locate.setAttribute('aria-label', '定位首段：' + side + label + '，第 ' + rowNumber + ' 梭、第 ' + columnNumber + ' 根经线');
          locate.addEventListener('click', () => {
            if (state.handoff !== snapshot || state.busy || state.pending) return;
            snapshot.focus = {row: rowNumber - 1, column: columnNumber - 1, witness: side + label};
            renderHandoff(); workspace.show('deliver');
            byId('handoff-visual-title').focus();
          });
          cell.append(locate);
        }
      }
      row.append(cell);
    }
    table.append(row);
  }
}

function handoffFocusKey(focus) {
  return focus ? focus.row + ':' + focus.column + ':' + (focus.witness ?? '') : '';
}

function renderHandoff() {
  if (state.handoff && state.handoff.source !== state.source) {
    state.handoff = null;
    state.handoffMerge = null;
    byId('handoff-status').textContent = '当前稿已改变，旧核对已清除。';
  }
  const snapshot = state.handoff;
  byId('handoff-results').hidden = !snapshot;
  byId('handoff-shaft-normalizer').hidden = !canNormalizeHandoff(snapshot);
  renderHandoffColors(snapshot?.review.colorComparison ?? null, snapshot?.review.paletteRepair ?? null);
  if (!snapshot) {
    if (renderedHandoff) {
      byId('handoff-rows').replaceChildren(); byId('handoff-structure').replaceChildren();
      byId('handoff-summary').textContent = ''; byId('handoff-orientation').textContent = '';
      byId('handoff-orientation-rows').replaceChildren();
      byId('handoff-float-rows').replaceChildren(); byId('handoff-count').textContent = '';
      renderHandoffProfile(null);
      byId('handoff-visual').hidden = true;
    }
    renderThreeWayHandoff();
    renderedHandoff = null; renderedHandoffFocus = ''; return;
  }
  const {review, visible} = snapshot;
  if (renderedHandoff === snapshot && renderedHandoffRows === visible
    && renderedHandoffFocus === handoffFocusKey(snapshot.focus)) {
    renderThreeWayHandoff(); return;
  }
  renderedHandoff = snapshot; renderedHandoffRows = visible;
  renderedHandoffFocus = handoffFocusKey(snapshot.focus);
  const mapped = Boolean(snapshot.shaftOrder || snapshot.mappedOrder);
  const mappedOrder = snapshot.shaftOrder ?? snapshot.mappedOrder;
  const suggestion = byId('handoff-shaft-suggestion');
  const shaftMatch = mapped ? null : review.shaftCorrespondence;
  suggestion.hidden = !shaftMatch || shaftMatch.status === 'unavailable';
  const basis = shaftMatch?.basis === 'threading-and-actions' ? '原经线穿综位置与逐梭有效受动综片' : '原经线穿综位置';
  const summarizeIds = ids => ids.length > 5 ? ids.slice(0, 4).join('、') + ' 等 ' + ids.length + ' 片' : ids.join('、');
  if (shaftMatch?.status === 'unique') {
    suggestion.textContent = '按' + basis + '找到唯一综号对应。填入后请核对再重排；这只对照数字稿件，不确定机台综框位置。';
  } else if (shaftMatch?.status === 'ambiguous') {
    const groups = shaftMatch.ambiguous.slice(0, 3).map(group => '当前 ' + summarizeIds(group.current)
      + ' ↔ 回导 ' + summarizeIds(group.returned));
    const omitted = shaftMatch.ambiguous.length - groups.length;
    suggestion.textContent = '按' + basis + '仍不能唯一配对：' + groups.join('；')
      + (omitted ? '；还有 ' + omitted + ' 组' : '') + '。不会填入猜测，请根据来源手填对应。';
  } else if (shaftMatch?.status === 'no-match') {
    suggestion.textContent = '找不到能让原坐标逐根经线穿综一致的置换。不同之处不能仅靠重编号消除。';
  } else suggestion.textContent = '';
  byId('handoff-shaft-applied').hidden = !mapped;
  byId('handoff-shaft-applied').textContent = mapped ? '正在核对归一副本。按当前稿综号 1 起排列，对应回导综号：'
    + mappedOrder.join(', ') + '。'
    + (snapshot.shaftOrder ? '再次输入时仍从原回导文件开始；重选原文件可恢复原核对。' : '此复核包中的回导稿已经是归一副本；不再对它重复重排。') : '';
  byId('download-normalized-handoff').hidden = !snapshot.shaftOrder;
  byId('adopt-handoff').textContent = mapped ? '采用归一副本为当前稿' : '采用回导稿为当前稿';
  const dimensions = model => model.columns + ' 经 × ' + model.rows + ' 梭';
  const verdict = !review.sameDimensions ? '尺寸不同，不裁切或对齐比较交点。'
    : review.sameCrossings ? '全部交点按原坐标相同。'
      : review.changedCells.toLocaleString('zh-CN') + ' 个交点不同，涉及 ' + review.changedRows.length + ' 梭。';
  byId('handoff-summary').textContent = '当前已采用稿 ' + dimensions(review.before) + ' → 回导稿 '
    + dimensions(review.after) + '：' + verdict + (review.sameText ? ' 两份 UTF-8 解码文本相同。' : ' 两份文件文本不同。');
  byId('handoff-summary').dataset.match = String(review.sameCrossings === true);
  const hypotheses = review.orientationHypotheses.filter(entry => entry.compatibleDimensions);
  if (review.sameCrossings === true) {
    byId('handoff-orientation').textContent = '原梭／经顺序已经逐格相同；方向网格评分不改变原顺序结论。';
  } else if (!hypotheses.length) {
    byId('handoff-orientation').textContent = '尺寸与轴互换尺寸均不吻合，未作方向假设比较。';
  } else {
    const minimum = Math.min(...hypotheses.map(entry => entry.changedCells));
    const best = hypotheses.filter(entry => entry.changedCells === minimum);
    const count = review.before.rows * review.before.columns;
    const saving = review.changedCells === null ? ''
      : minimum < review.changedCells ? '；比原顺序少 ' + (review.changedCells - minimum) + ' 个不同交点'
        : '；未比原顺序减少不同交点';
    byId('handoff-orientation').textContent = '只读方向线索：八种原／倒序及轴互换假设中最低 '
      + minimum + ' / ' + count + ' 个不同交点' + saving + '。最低假设' + (best.length > 1 ? '并列：' : '：')
      + best.map(entry => entry.label).join('、') + '；不作转换，也不改变原坐标核对或采用条件。';
  }
  const orientationRows = byId('handoff-orientation-rows'); orientationRows.replaceChildren();
  for (const entry of review.orientationHypotheses) {
    const row = document.createElement('tr');
    for (const value of [entry.label, entry.compatibleDimensions ? entry.changedCells.toLocaleString('zh-CN') : '尺寸不适用']) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    orientationRows.append(row);
  }
  const floatComparison = review.floatComparison;
  renderHandoffProfile(review.profileComparison, snapshot);
  byId('handoff-float-heading').textContent = '同一浮长上限下的全稿对照 · F = ' + floatComparison.limit;
  const floatTable = byId('handoff-float-rows'); floatTable.replaceChildren();
  const floatMetrics = [
    ['超长浮线段', 'violationCount'],
    ['超限段总超出交点数', 'excessLengthSum'],
    ['最长经向连续段', 'longestWarp'],
    ['最长纬向连续段', 'longestWeft'],
    ['超长经段 / 纬段', 'orientation'],
    ['达到本次 F 上限', 'valid'],
  ];
  for (const [label, key] of floatMetrics) {
    const row = document.createElement('tr');
    const values = [label, ...[floatComparison.before, floatComparison.returned].map(result => {
      if (key === 'orientation') return result.warpViolationCount + ' / ' + result.weftViolationCount;
      if (key === 'valid') return result.valid ? '是' : '否';
      const value = result[key]; return value === null ? '不定' : value;
    })];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    floatTable.append(row);
  }
  const structure = byId('handoff-structure'); structure.replaceChildren();
  for (const entry of review.structure) {
    if (entry.id === 'colors' && review.colorComparison) continue;
    const item = document.createElement('li');
    item.textContent = entry.label + '：' + (entry.same ? '相同' : '不同');
    if (entry.detail && (!entry.same || entry.id === 'colors')) {
      const detail = document.createElement('small'); detail.textContent = entry.detail; item.append(detail);
    }
    item.dataset.match = String(entry.same); structure.append(item);
  }
  const rows = byId('handoff-rows'); rows.replaceChildren();
  for (const change of review.changedRows.slice(0, visible)) {
    const row = document.createElement('tr');
    const pickCell = document.createElement('td');
    const select = document.createElement('input');
    select.type = 'checkbox'; select.checked = snapshot.selectedRows?.has(change.row) ?? false;
    select.disabled = state.lockedPicks.has(change.row);
    select.setAttribute('aria-label', '选择预览回导稿第 ' + (change.row + 1) + ' 梭');
    select.addEventListener('change', () => {
      if (state.handoff !== snapshot || state.busy || state.pending) return;
      snapshot.selectedRows ??= new Set();
      if (select.checked) snapshot.selectedRows.add(change.row); else snapshot.selectedRows.delete(change.row);
      controls();
    });
    const ranges = change.ranges.map(range => range.start === range.end
      ? String(range.start + 1) : (range.start + 1) + '–' + (range.end + 1)).join('、');
    pickCell.textContent = change.row + 1; pickCell.append(select); row.append(pickCell);
    for (const value of [change.changedCells, ranges]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    const action = document.createElement('td'); const button = document.createElement('button');
    button.type = 'button'; button.className = 'button ghost'; button.textContent = '并排查看';
    button.setAttribute('aria-label', '并排查看当前稿与回导稿：第 ' + (change.row + 1) + ' 梭、第 ' + (change.ranges[0].start + 1) + ' 根经线');
    button.addEventListener('click', () => {
      if (state.handoff !== snapshot || state.busy || state.pending) return;
      snapshot.focus = {row: change.row, column: change.ranges[0].start};
      state.row = change.row; state.column = change.ranges[0].start; state.preview = false;
      state.selectedViolation = -1; state.traceTarget = null; state.detailWindow = null;
      invalidateRaster(); render(); byId('handoff-visual-title').focus();
    });
    action.append(button); row.append(action); rows.append(row);
  }
  byId('handoff-differences').hidden = !review.changedRows.length;
  const hasVisualCompare = review.sameDimensions && (snapshot.focus || review.changedCells > 0)
    && review.afterCells?.length === review.after.columns * review.after.rows;
  byId('handoff-visual').hidden = !hasVisualCompare;
  if (hasVisualCompare) {
    const focus = snapshot.focus ?? {row: review.changedRows[0].row, column: review.changedRows[0].ranges[0].start};
    const windowRow = Math.max(0, Math.min(review.before.rows - 16, focus.row - 8));
    const windowColumn = Math.max(0, Math.min(review.before.columns - 16, focus.column - 8));
    byId('handoff-visual-position').textContent = '同一窗口：梭 ' + (windowRow + 1) + '–' + Math.min(review.before.rows, windowRow + 16)
      + '，经线 ' + (windowColumn + 1) + '–' + Math.min(review.before.columns, windowColumn + 16)
      + '；标记第 ' + (focus.row + 1) + ' 梭、第 ' + (focus.column + 1) + ' 根经线'
      + (focus.witness ? '（' + focus.witness + '首段起点）。' : '的差异。');
    drawHandoffCompare('handoff-current-grid', state.model.cells, review.before.columns, review.before.rows,
      windowRow, windowColumn, focus.row, focus.column);
    drawHandoffCompare('handoff-returned-grid', review.afterCells, review.after.columns, review.after.rows,
      windowRow, windowColumn, focus.row, focus.column);
  }
  byId('handoff-count').textContent = '显示 ' + Math.min(visible, review.changedRows.length) + ' / '
    + review.changedRows.length + ' 个变化梭；范围含两端。选择“并排查看”可核对同坐标的两份实格。';
  byId('handoff-more').hidden = visible >= review.changedRows.length;
  renderThreeWayHandoff();
}

const handoffMergePageSize = 24;
let renderedMergeTreadleMap;
let renderedMergeTreadleMapping;
let mergeMappingInputs = [];

function validReturnedTreadleMap(map, explicit = false) {
  if (map === undefined) return true;
  if (!Array.isArray(map) || map.length !== state.model?.treadles
    || map.length < 2 || map.length > MAX_SHAFTS_AND_TREADLES) return false;
  return new Set(map).size === map.length
    && [...map].every(treadle => Number.isSafeInteger(treadle) && treadle >= 1 && treadle <= map.length)
    && (explicit || map.some((treadle, index) => treadle !== index + 1));
}

function renderMergeTreadleMap(map, explicit = false) {
  if (map === renderedMergeTreadleMap) return;
  renderedMergeTreadleMap = map;
  const details = byId('handoff-merge-treadle-map');
  details.hidden = !map;
  details.open = false;
  const body = byId('handoff-merge-treadle-map-rows');
  body.replaceChildren();
  if (!map) return;
  byId('handoff-merge-treadle-map-summary').textContent = '查看 CAD → 本机踏板编号对照（' + map.length + ' 项'
    + (explicit ? ' · 操作者已确认' : '') + '）';
  for (const [index, localTreadle] of map.entries()) {
    const row = document.createElement('tr');
    const returned = document.createElement('th');
    returned.setAttribute('scope', 'row'); returned.textContent = String(index + 1);
    const local = document.createElement('td'); local.textContent = String(localTreadle);
    row.append(returned, local); body.append(row);
  }
}

function pendingMergeTreadleMapping() {
  const {handoff, handoffMerge: merge} = state;
  return handoff && merge && handoff.source === state.source && merge.localSource === state.source
    && merge.returnedSource === handoff.returnedSource && merge.treadleMappingChoices && !merge.review ? merge : null;
}

function selectedMergeTreadleMap(merge) {
  const map = merge.treadleMappingSelection;
  return map && validReturnedTreadleMap(map, true) && map.every((id, index) => merge.treadleMappingChoices[index].includes(id))
    ? [...map] : null;
}

function updateMergeTreadleMappingControls() {
  const merge = pendingMergeTreadleMapping();
  const busy = Boolean(state.busy || state.pending);
  byId('handoff-merge-mapping-confirm').disabled = busy || !merge || !selectedMergeTreadleMap(merge);
  for (const input of mergeMappingInputs) input.disabled = busy || !merge;
  if (!merge) return;
  const selection = merge.treadleMappingSelection.filter(id => id !== null);
  const message = new Set(selection).size !== selection.length ? '本机踏板号有重复；每个编号只能用一次。'
    : selection.length < merge.treadleMappingChoices.length ? '已对号 ' + selection.length + ' / '
      + merge.treadleMappingChoices.length + '；请填完剩余踏板号。' : '每个本机踏板号恰好使用一次，可以确认。';
  const status = byId('handoff-merge-mapping-status');
  if (status.textContent !== message) status.textContent = message;
}

function formatTreadleChoices(choices) {
  const ranges = [];
  for (const number of [...choices].sort((left, right) => left - right)) {
    const last = ranges.at(-1);
    if (last && last.end + 1 === number) last.end = number;
    else ranges.push({start: number, end: number});
  }
  return ranges.map(({start, end}) => start === end ? String(start) : start + '–' + end).join('、');
}

function renderMergeTreadleMapping(merge) {
  if (renderedMergeTreadleMapping === merge) return;
  renderedMergeTreadleMapping = merge;
  byId('handoff-merge-mapping').hidden = !merge;
  const body = byId('handoff-merge-mapping-rows');
  body.replaceChildren();
  mergeMappingInputs = [];
  if (merge) for (const [index, choices] of merge.treadleMappingChoices.entries()) {
    const row = document.createElement('tr');
    const returned = document.createElement('th');
    returned.setAttribute('scope', 'row'); returned.textContent = String(index + 1);
    const local = document.createElement('td');
    if (choices.length === 1) local.textContent = choices[0] + ' · 唯一匹配';
    else {
      const input = document.createElement('input');
      input.type = 'text'; input.size = 4; input.setAttribute('inputmode', 'numeric');
      input.setAttribute('aria-label', 'CAD 踏板 ' + (index + 1) + ' 对应的本机踏板号');
      input.value = String(merge.treadleMappingSelection[index] ?? '');
      const hint = document.createElement('span');
      hint.id = 'handoff-merge-mapping-hint-' + (index + 1);
      hint.textContent = '可填 ' + formatTreadleChoices(choices);
      input.setAttribute('aria-describedby', hint.id);
      input.addEventListener('input', () => {
        if (pendingMergeTreadleMapping() !== merge || state.busy || state.pending) return;
        const id = Number(input.value);
        const valid = /^[1-9]\d*$/u.test(input.value) && choices.includes(id);
        merge.treadleMappingSelection[index] = valid ? id : null;
        input.setAttribute('aria-invalid', String(Boolean(input.value) && !valid));
        byId('handoff-merge-status').textContent = '共同基线：' + merge.baseName + ' · 请确认重复系综踏板的一一对应。';
        updateMergeTreadleMappingControls();
      });
      mergeMappingInputs.push(input); local.append(input, hint);
    }
    row.append(returned, local); body.append(row);
  }
  updateMergeTreadleMappingControls();
}

function renderThreeWayHandoff() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  if (merge?.preview && (merge.preview.limit !== state.limit
    || JSON.stringify(merge.preview.lockedPicks) !== JSON.stringify([...state.lockedPicks].sort((left, right) => left - right))
    || JSON.stringify(merge.preview.protectedRegions) !== JSON.stringify(state.protectedRegions))) {
    merge.preview = null;
    merge.message = '浮长上限或保护条件已改变；旧合并预览作废，请按新条件重新扫描全稿。';
  }
  const available = Boolean(handoff && handoff.source === state.source);
  const alignmentPanel = byId('handoff-merge-alignment');
  const alignmentPending = Boolean(available && merge?.alignmentCandidates && !merge.review);
  alignmentPanel.hidden = !alignmentPending;
  if (alignmentPending) {
    const candidates = merge.alignmentCandidates;
    const best = candidates.reduce((maximum, candidate) => Math.max(maximum, candidate.exactAnchorRows), 0);
    const bestCount = candidates.filter(candidate => candidate.exactAnchorRows === best).length;
    const deletion = merge.alignmentKind === 'deletion';
    byId('handoff-merge-alignment-summary').textContent = '共同基线 ' + merge.reviewRows + ' 梭，CAD 回导 ' + merge.returnedRows
      + ' 梭。每种可能' + (deletion ? '删除的基线梭' : '插入的回导梭') + '均列出与基线可精确对应的锚点数；最高分 ' + best + ' / ' + merge.reviewRows
      + '，有 ' + bestCount + ' 个并列位置。分数仅作参照，不能确定梭身份。';
    const select = byId('handoff-merge-inserted-pick');
    const selectedValue = merge.insertionSelection ?? '';
    select.replaceChildren();
    const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = deletion ? '先选择被删除的基线梭' : '先选择插入位置';
    select.append(placeholder);
    for (const candidate of candidates) {
      const option = document.createElement('option');
      const pick = deletion ? candidate.baseDeletedPick : candidate.returnedInsertedPick;
      option.value = String(pick - 1);
      option.textContent = (deletion ? '基线第 ' + pick + ' 梭被删除' : '回导第 ' + pick + ' 梭为新增梭') + ' · 精确锚点 '
        + candidate.exactAnchorRows + (candidate.best ? ' · 并列最高' : '');
      select.append(option);
    }
    select.value = selectedValue;
    select.disabled = state.busy || state.pending;
    byId('handoff-merge-align-confirm').disabled = state.busy || state.pending || selectedValue === '';
  }
  const current = Boolean(available && merge?.review && merge.localSource === state.source
    && merge.returnedSource === handoff.returnedSource);
  const treadleMapping = pendingMergeTreadleMapping();
  byId('handoff-three-way').hidden = !available;
  byId('handoff-merge-review').hidden = !current;
  byId('handoff-merge-mapping-edit').hidden = !(current && merge.review.explicitTreadleMap);
  byId('handoff-merge-preview-results').hidden = !merge?.preview || !current;
  renderMergeTreadleMapping(treadleMapping);
  renderMergeTreadleMap(current ? merge.review.returnedTreadleMap : undefined, current && merge.review.explicitTreadleMap);
  if (!merge || !current) {
    byId('handoff-merge-conflict-rows').replaceChildren();
    byId('handoff-merge-summary').textContent = '';
    byId('handoff-merge-preview-status').textContent = '';
    byId('handoff-merge-result-summary').textContent = '';
    byId('handoff-merge-source-status').textContent = '';
    byId('handoff-merge-metrics').replaceChildren();
    if (treadleMapping) byId('handoff-merge-status').textContent = '共同基线：' + merge.baseName + ' · 请确认重复系综踏板的一一对应。';
    else if (available && !alignmentPending) byId('handoff-merge-status').textContent = '选择共同基线 WIF；基线只用于本机比较，不上传或替换当前稿。';
    return;
  }
  const {review} = merge;
  const counts = review.counts;
  byId('handoff-merge-status').textContent = '共同基线：' + merge.baseName + ' · 已在本机重解析三份 WIF；当前稿与回导稿均未更改。';
  byId('handoff-merge-summary').textContent = '总计 ' + review.rows + ' 梭：两边未改 ' + counts.unchanged
    + '；仅本机改 ' + counts.localOnly + '；仅 CAD 改 ' + counts.returnedOnly + '；双方动作与交点一致 ' + counts.converged
    + '；差集不重叠且逐经线复算一致的动作自动汇合 ' + counts.composed
    + '；不同梭级结果冲突 ' + counts.conflict + '。仅 CAD 改的梭自动纳入（保护梭除外）；冲突默认保留本机。'
    + (review.insertedPick ? ' 新增梭：CAD 第 ' + review.insertedPick.returnedPick + ' 梭 · '
      + (review.insertedPick.mode === 'liftplan' ? '提综 ' : '踏板 ')
      + (review.insertedPick.actions.length ? review.insertedPick.actions.join('、') : '空动作')
      + ' · ' + review.insertedPick.raisedCrossings + ' 根经线为经上；其后的梭按对应关系移动。' : '')
    + (review.returnedDeletedPick ? ' 删除梭：基线第 ' + review.returnedDeletedPick + ' 梭已按确认位置移除；其后的梭按对应关系移动。' : '')
    + (review.returnedTreadleMap ? (review.explicitTreadleMap ? ' 已按操作者确认的一一对应换算 CAD 踏板号。相同织面不代表动作编号相同；交点不变的动作改动仍会单独比较。'
      : ' 已按每块踏板唯一且完全相同的系综集合，将 CAD 踏板号换算为本机号。')
      + ' 审阅与候选沿用本机踏板号和系综；CAD 实际改动的梭仍按换算后的动作与交点比较。' : '');
  const sourceChanges = review.sourceSectionChanges;
  const sectionNames = values => values.length ? values.map(name => name === 'FILE PREFIX' ? '文件节前缀' : '[' + name + ']').join('、') : '无';
  byId('handoff-merge-source-status').textContent = '非动作 WIF 节原文变化（概览只列节名；可展开逐字原文）：CAD 独有 '
    + sectionNames(sourceChanges.returnedOnly) + '；双方不同 ' + sectionNames(sourceChanges.divergent)
    + '；本机独有 ' + sectionNames(sourceChanges.localOnly) + '；双方相同 ' + sectionNames(sourceChanges.converged)
    + '。候选从本机稿保留这些章节，不会隐式带入 CAD 文本；踏法动作按逐梭表审阅（不比较动作行注释／排版）。';
  const sectionPanel = byId('handoff-merge-section-panel');
  const sectionControls = byId('handoff-merge-sections');
  const returnableSections = review.selectableReturnedSections;
  sectionPanel.hidden = returnableSections.length === 0;
  sectionControls.replaceChildren();
  for (const name of returnableSections) {
    const inputLabel = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = merge.returnedSections.has(name);
    checkbox.disabled = state.busy || state.pending;
    const category = review.sourceSectionChanges.divergent.includes(name) ? '双方不同：替换为 CAD 原文'
      : 'CAD 独有：从 CAD 加入';
    const text = document.createElement('span');
    text.textContent = ' [' + name + '] · ' + category;
    inputLabel.append(checkbox, text);
    checkbox.addEventListener('change', () => {
      if (state.handoffMerge !== merge || state.handoff !== handoff || state.busy || state.pending) return;
      if (checkbox.checked) merge.returnedSections.add(name);
      else merge.returnedSections.delete(name);
      merge.preview = null;
      merge.message = '非动作 WIF 节选择已改变；旧候选作废，请重新复核全稿。';
      renderThreeWayHandoff(); controls();
    });
    const details = document.createElement('details');
    details.className = 'handoff-section-raw';
    const summary = document.createElement('summary');
    summary.textContent = '展开本机／CAD 原文';
    details.append(summary);
    details.addEventListener('toggle', () => {
      if (!details.open || details.dataset.loaded === 'true' || state.handoffMerge !== merge
        || state.handoff !== handoff || state.busy || state.pending) return;
      merge.sectionTexts ??= {
        local: readRawWifSections(merge.localSource),
        returned: readRawWifSections(merge.returnedSource)
      };
      for (const [headingText, raw] of [['本机当前稿', merge.sectionTexts.local.get(name)],
        ['CAD 回导稿', merge.sectionTexts.returned.get(name)]]) {
        const column = document.createElement('section');
        const heading = document.createElement('h5');
        heading.textContent = headingText;
        const content = document.createElement('pre');
        content.textContent = raw ?? '（此版本没有该节）';
        column.append(heading, content);
        details.append(column);
      }
      details.dataset.loaded = 'true';
    });
    sectionControls.append(inputLabel, details);
  }
  const entries = review.entries;
  const pages = Math.max(1, Math.ceil(entries.length / handoffMergePageSize));
  merge.page = Math.max(0, Math.min(merge.page, pages - 1));
  const start = merge.page * handoffMergePageSize;
  const visible = entries.slice(start, start + handoffMergePageSize);
  const body = byId('handoff-merge-conflict-rows'); body.replaceChildren();
  for (const entry of visible) {
    const row = document.createElement('tr');
    const number = document.createElement('th'); number.setAttribute('scope', 'row'); number.textContent = String(entry.row + 1);
    row.append(number);
    const relation = document.createElement('td');
    relation.textContent = ({'local-only': '本机独有', 'returned-only': 'CAD 独有',
      converged: '双方汇合', composed: '独立动作汇合', conflict: '梭级冲突'})[entry.kind];
    relation.dataset.mergeKind = entry.kind;
    row.append(relation);
    const rangeText = ranges => ranges.length ? ranges.map(range => range.start === range.end
      ? String(range.start + 1) : (range.start + 1) + '–' + (range.end + 1)).join('、') : '无';
    const actionText = actions => [
      actions.treadling === null ? '' : '踏板 [' + actions.treadling.join(',') + ']',
      actions.liftplan === null ? '' : '提综 [' + actions.liftplan.join(',') + ']'
    ].filter(Boolean).join(' / ') || '空动作';
    const branchText = (count, ranges, changed, baseActions, branchActions) => count + ' 格 · ' + rangeText(ranges)
      + (changed ? ' · 动作 ' + actionText(baseActions) + ' → ' + actionText(branchActions) : '');
    for (const value of [branchText(entry.localChangedCells, entry.localRanges, entry.localActionChanged,
      entry.baseActions, entry.localActions),
    branchText(entry.returnedChangedCells, entry.returnedRanges, entry.returnedActionChanged,
      entry.baseActions, entry.returnedActions),
    branchText(entry.branchDisagreementCells, entry.branchDisagreementRanges, entry.branchActionsDiffer,
      entry.localActions, entry.returnedActions)]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    const choiceCell = document.createElement('td'); const label = document.createElement('label');
    if (entry.kind === 'conflict') {
      label.textContent = '使用 CAD 行';
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
      checkbox.checked = merge.returnedConflictRows.has(entry.row);
      checkbox.disabled = state.busy || state.pending || state.lockedPicks.has(entry.row);
      checkbox.setAttribute('aria-label', '冲突梭第 ' + (entry.row + 1) + ' 梭使用 CAD 回导动作');
      if (state.lockedPicks.has(entry.row)) label.textContent = '保护梭：保留本机';
      checkbox.addEventListener('change', () => {
        if (state.handoffMerge !== merge || state.handoff !== handoff || state.busy || state.pending) return;
        if (checkbox.checked) merge.returnedConflictRows.add(entry.row);
        else merge.returnedConflictRows.delete(entry.row);
        merge.preview = null;
        merge.message = '冲突选择已改；旧合并预览作废，请重新扫描全稿。';
        renderThreeWayHandoff(); controls();
      });
      label.append(checkbox);
    } else if (entry.kind === 'composed') {
      const actionLabel = entry.baseActions.treadling === null ? '提综' : '踏板';
      label.textContent = state.lockedPicks.has(entry.row) ? '保护梭：保留本机'
        : '自动汇合 ' + actionLabel + ' [' + entry.composedActions.join(',') + ']';
    } else if (entry.kind === 'returned-only') {
      label.textContent = state.lockedPicks.has(entry.row) ? '保护梭：保留本机' : '自动纳入 CAD';
    } else if (entry.kind === 'local-only') label.textContent = '保留本机';
    else label.textContent = '双方同结果：保留本机';
    choiceCell.append(label); row.append(choiceCell); body.append(row);
  }
  byId('handoff-merge-page').textContent = entries.length
    ? '显示 ' + (start + 1) + '–' + (start + visible.length) + ' / ' + entries.length + ' 个改动梭 · '
      + review.conflictRows.length + ' 个冲突；未勾选的冲突梭保留本机'
    : '两边没有逐梭动作／交点改动；无需合并。';
  byId('handoff-merge-previous').disabled = state.busy || merge.page === 0;
  byId('handoff-merge-next').disabled = state.busy || merge.page + 1 >= pages;
  byId('handoff-merge-preview-status').textContent = merge.preview
    ? '合并候选已重解析；来源和当前选择绑定，改变任一选项会清除这份预览。'
    : merge.message ?? '先确认上方逐梭分歧，再运行全稿复核。此步骤不会采用候选。';
  if (!merge.preview) {
    byId('handoff-merge-result-summary').textContent = '';
    byId('handoff-merge-metrics').replaceChildren();
    return;
  }
  const preview = merge.preview;
  byId('handoff-merge-result-summary').textContent = '已独立重算合并稿：写入 CAD 来源动作 ' + preview.selectedRows.length
    + ' 梭；本机交点改 ' + preview.changedCells + ' 格、涉及 ' + preview.changedRows.length + ' 梭；自动纳入 CAD-only '
    + preview.automaticallyImportedRows.length
    + ' 梭，因本机保护梭跳过 ' + preview.skippedLockedRows.length + ' 梭；显式采用 CAD 冲突 '
    + preview.returnedConflictRows.length + ' 梭，自动汇合独立动作差集 ' + preview.automaticallyComposedRows.length
    + ' 梭；显式采用 CAD 非动作节 '
    + (preview.selectedReturnedSections.length ? preview.selectedReturnedSections.map(name => '[' + name + ']').join('、') : '无')
    + '；冲突保留本机 ' + preview.keptLocalConflictRows.length
    + ' 梭。必须分别查看浮长变化，不能只凭“无冲突”推断组织安全。'
    + (preview.metrics.merged.violationCount > Math.max(preview.metrics.local.violationCount, preview.metrics.returned.violationCount)
      ? ' 注意：合并稿的超长段数量高于两份分支。' : '');
  const metricFields = [
    ['超长浮线段', metric => metric.violationCount],
    ['超限段总超出交点数', metric => metric.excessLengthSum],
    ['最长经向连续段', metric => metric.longestWarp],
    ['最长纬向连续段', metric => metric.longestWeft],
    ['超限经段 / 纬段', metric => metric.warpViolationCount + ' / ' + metric.weftViolationCount],
    ['达到同一 F 上限', metric => metric.valid ? '是' : '否'],
  ];
  const metrics = byId('handoff-merge-metrics'); metrics.replaceChildren();
  for (const [labelText, read] of metricFields) {
    const row = document.createElement('tr');
    for (const value of [labelText, ...['local', 'returned', 'merged'].map(key => read(preview.metrics[key]))]) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    metrics.append(row);
  }
}

const handoffPrompt = '选择目标 CAD 重新导出的 WIF；当前稿不会被替换。';
function canNormalizeHandoff(handoff) {
  const review = handoff?.review;
  const shaftFields = new Set(['threading', 'tieup', 'effectiveLiftplan']);
  return Boolean(review?.sameDimensions && review.before.shafts === review.after.shafts
    && (handoff.shaftOrder || review.structure.some(item => shaftFields.has(item.id) && !item.same)));
}

function uniqueHandoffShaftOrder(handoff) {
  return canNormalizeHandoff(handoff) && !handoff.shaftOrder && !handoff.mappedOrder
    && handoff.review.shaftCorrespondence?.status === 'unique'
    ? handoff.review.shaftCorrespondence.order : null;
}

function canAdoptHandoffPicks(handoff) {
  const required = new Set(['threading', 'shafts', 'treadles', 'tieup', 'mode', 'risingShed']);
  return Boolean(handoff?.review?.sameDimensions && handoff.review.structure
    .filter(item => required.has(item.id)).every(item => item.same));
}

function readHandoffShaftOrder() {
  const raw = byId('handoff-shaft-order').value.trim();
  const count = state.handoff?.review?.after?.shafts ?? 0;
  const tokens = raw.split(/[，,\s]+/u);
  if (!raw || tokens.length !== count || tokens.some(token => !/^[0-9]+$/u.test(token))) {
    throw new RangeError('按当前稿 WIF 综号 1–' + count + ' 的顺序，填写对应回导 WIF 综号的完整置换。');
  }
  const order = tokens.map(Number);
  if (order.some(shaft => !Number.isSafeInteger(shaft) || shaft < 1 || shaft > count)
    || new Set(order).size !== count) throw new RangeError('回导综号须恰好是 1–' + count + ' 的完整置换。');
  return order;
}

async function normalizeHandoffShafts() {
  const handoff = state.handoff;
  if (!handoff || state.busy || state.pending || handoff.source !== state.source || !canNormalizeHandoff(handoff)) return;
  let shaftOrder;
  try { shaftOrder = readHandoffShaftOrder(); }
  catch (error) { say(error.message, true); return; }
  const rawReturnedSource = handoff.rawReturnedSource ?? handoff.returnedSource;
  const operation = begin('正在按显式综号映射重排回导副本，并复核格纹不变…');
  try {
    const {handoffShaftNormalization: normalized, handoff: review} = await request({type: 'normalize-handoff-shafts',
      source: handoff.source, returnedSource: rawReturnedSource, shaftOrder, limit: handoff.review.floatComparison.limit,
      floatProfile: handoff.review.profileComparison?.limits}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.source !== handoff.source) return;
    if (typeof normalized?.source !== 'string' || !Array.isArray(normalized.sourceShaftOrder)
      || normalized.sourceShaftOrder.length !== shaftOrder.length
      || normalized.sourceShaftOrder.some((shaft, index) => shaft !== shaftOrder[index])) {
      throw new Error('Worker 没有返回与显式映射一致的归一稿。');
    }
    sourceSize(normalized.source);
    const previousCells = handoff.review.afterCells;
    if (!review?.sameDimensions || !Array.isArray(review.structure) || !Array.isArray(review.changedRows)
      || typeof review.html !== 'string' || !Array.isArray(review.afterCells) || review.afterCells.length !== previousCells.length
      || review.afterCells.some((cell, index) => cell !== previousCells[index])) {
      throw new Error('重排后的逐格回导复核不一致；原核对保持不变。');
    }
    state.handoff = {...handoff, returnedSource: normalized.source, review, visible: 25,
      selectedRows: new Set(), focus: null, shaftOrder: [...shaftOrder]};
    state.handoffMerge = null;
    byId('handoff-record-status').textContent = '';
    byId('handoff-record-status').dataset.tone = 'normal';
    render();
    say('已按显式映射重排回导副本 ' + shaftOrder.join(', ') + '，复算全部交点未改变；当前稿未动。请查看新的穿综／系综结构对照。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function checkHandoff(file) {
  if (!file || !state.model || state.busy || state.pending) return;
  let floatProfile;
  try { floatProfile = selectedHandoffProfile(); }
  catch (error) { byId('handoff-status').textContent = '未核对新文件：' + error.message; say(error.message, true); return; }
  byId('handoff-record-status').textContent = '';
  byId('handoff-palette-repair-summary').textContent = '';
  byId('handoff-palette-repair-status').textContent = '';
  const operation = begin('正在本机解析回导 WIF 并逐格核对；不替换当前稿…');
  handoffOperation = operation;
  byId('handoff-status').textContent = '正在完整读取回导文件…';
  try {
    if (file.size > MAX_BYTES) throw new RangeError('回导 WIF 超过 8 MiB，没有截断核对。');
    const returnedSource = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    sourceSize(returnedSource);
    const {handoff} = await request({type: 'handoff', source: state.source, returnedSource, limit: state.limit, floatProfile}, operation);
    if (operation !== state.operation) return;
    if (!handoff || !Array.isArray(handoff.changedRows) || !Array.isArray(handoff.structure)
      || typeof handoff.html !== 'string' || !sameHandoffProfile(floatProfile, handoff.profileComparison?.limits)) {
      throw new Error('回导核对结果不完整或未按所选浮长上限返回。');
    }
    state.handoffMerge = null;
    state.handoff = {review: handoff, source: state.source, returnedSource, rawReturnedSource: returnedSource,
      returnedName: file.name, visible: 25, selectedRows: new Set()};
    byId('handoff-shaft-order').value = '';
    byId('handoff-status').textContent = '已在本机核对“' + file.name + '”。仅对照当前已采用稿，不含预览候选。';
    render(); say('回导核对已完成，当前稿、候选、保护梭和工程保持不变。');
  } catch (error) {
    if (operation === state.operation) byId('handoff-status').textContent = '未能核对：' + error.message
      + (state.handoff ? ' 下方仍是上次成功核对，不是本文件的结果。' : ' 当前稿未变。');
    finish(operation, error); return;
  } finally {
    if (handoffOperation === operation) handoffOperation = null;
  }
  finish(operation);
}

async function rescanHandoffThresholds() {
  const handoff = state.handoff;
  if (!handoff || state.busy || state.pending || handoff.source !== state.source) return;
  let floatProfile;
  try { floatProfile = selectedHandoffProfile(); } catch (error) { say(error.message, true); return; }
  const operation = begin('正在按新阈值复核两份完整 WIF；任何稿件都不会改变…');
  try {
    const {handoff: review} = await request({type: 'handoff', source: handoff.source, returnedSource: handoff.returnedSource,
      limit: state.limit, floatProfile, returnedShaftOrder: handoff.shaftOrder ?? handoff.mappedOrder ?? null}, operation);
    if (operation !== state.operation || state.handoff !== handoff) return;
    if (typeof review?.html !== 'string' || !sameHandoffProfile(floatProfile, review.profileComparison?.limits)) {
      throw new Error('核对结果未按所选浮长上限返回。');
    }
    state.handoff = {...handoff, review};
    byId('handoff-record-status').textContent = '';
    byId('handoff-status').textContent = '已按当前浮长判据重新核对两份稿；未替换当前稿。';
    render();
    say('已完成浮长复核；当前稿与回导文件保持不变。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function raster(model = currentView().model, analysis = currentView().analysis) {
  state.raster ??= new Map();
  const cached = state.raster.get(model);
  const source = sourceColorsShown();
  if (cached && cached.analysis === analysis && cached.face === state.face && cached.overlays === state.overlays
    && cached.sourceColors === source && cached.colors === state.colors) return cached;
  const mask = new Uint8Array(model.cells.length);
  for (const span of state.overlays ? analysis.violations : []) {
    const length = span.axis === 'warp' ? model.rows : model.columns;
    for (let offset = 0; offset < span.length; offset += 1) {
      const position = (span.start + offset) % length;
      mask[span.axis === 'warp' ? position * model.columns + span.line : span.line * model.columns + position] = 1;
    }
  }
  const imageCanvas = document.createElement('canvas'); imageCanvas.width = model.columns; imageCanvas.height = model.rows;
  const context = imageCanvas.getContext('2d');
  const image = context.createImageData(model.columns, model.rows);
  for (let index = 0; index < model.cells.length; index += 1) {
    const dark = Boolean(model.cells[index]) !== state.face;
    let color = source ? (dark ? state.colors.warp[index % model.columns] : state.colors.weft[Math.floor(index / model.columns)]) ?? [178, 178, 178]
      : dark ? [40, 73, 106] : [241, 235, 220];
    let overlay = mask[index] ? dark ? [142, 67, 49] : [226, 167, 130] : null;
    if (state.overlays && model !== state.model && model.cells[index] !== state.model.cells[index]) overlay = dark ? [158, 104, 26] : [246, 194, 93];
    if (overlay) color = source ? color.map((value, component) => Math.round(.55 * value + .45 * overlay[component])) : overlay;
    const pixel = index * 4;
    image.data[pixel] = color[0]; image.data[pixel + 1] = color[1]; image.data[pixel + 2] = color[2]; image.data[pixel + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const result = {model, analysis, face: state.face, overlays: state.overlays, sourceColors: source, colors: state.colors, canvas: imageCanvas, image};
  state.raster.set(model, result);
  return result;
}

function canvasContext(canvas) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = Math.min(Number(byId('canvas-scale').value), window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(bounds.width * ratio)); const height = Math.max(1, Math.round(bounds.height * ratio));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d'); context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width / ratio, height / ratio); context.imageSmoothingEnabled = false;
  return {context, width: bounds.width, height: bounds.height};
}

function detailFrame() {
  const columns = Math.min(state.detailSize, state.model.columns);
  const rows = Math.min(state.detailSize, state.model.rows);
  const previous = state.detailWindow;
  let row = previous?.rows === rows ? previous.row : -1;
  let column = previous?.columns === columns ? previous.column : -1;
  if (row < 0 || state.row < row || state.row >= row + rows) row = Math.max(0, Math.min(state.model.rows - rows, state.row - Math.floor(rows / 2)));
  if (column < 0 || state.column < column || state.column >= column + columns) column = Math.max(0, Math.min(state.model.columns - columns, state.column - Math.floor(columns / 2)));
  state.detailWindow = {row, column, rows, columns};
  return state.detailWindow;
}

function drawProtectedRegions(context, frame, left, top, scale) {
  const preview = state.overlays ? activeMotifs() : null;
  const pending = preview ? [preview.region, ...[...preview.selected].map(index => preview.matches[index]),
    ...(preview.focus === null ? [] : [preview.matches[preview.focus]])] : [];
  if (state.regionSelection) pending.push(state.regionSelection);
  if (state.regionDrag) {
    const first = state.regionDrag.start; const last = state.regionDrag.current;
    pending.push({startRow: Math.min(first.row, last.row), endRow: Math.max(first.row, last.row),
      startColumn: Math.min(first.column, last.column), endColumn: Math.max(first.column, last.column)});
  }
  const entries = [...(state.overlays ? state.protectedRegions.map(region => [region, false]) : []),
    ...(!state.preview ? pending.map(region => [region, true]) : [])];
  if (!entries.length) return;
  for (const [region, temporary] of entries) {
    const row = Math.max(region.startRow, frame.row); const column = Math.max(region.startColumn, frame.column);
    const lastRow = Math.min(region.endRow + 1, frame.row + frame.rows);
    const lastColumn = Math.min(region.endColumn + 1, frame.column + frame.columns);
    if (lastRow <= row || lastColumn <= column) continue;
    const horizontal = left + (column - frame.column) * scale; const vertical = top + (row - frame.row) * scale;
    const width = (lastColumn - column) * scale; const height = (lastRow - row) * scale;
    context.fillStyle = temporary ? 'rgba(8,126,137,0.08)' : 'rgba(197,135,43,0.14)'; context.fillRect(horizontal, vertical, width, height);
    context.setLineDash([4, 3]); context.strokeStyle = '#fff8e9'; context.lineWidth = 4;
    context.strokeRect(horizontal, vertical, width, height);
    context.strokeStyle = temporary ? '#087e89' : '#a96317'; context.lineWidth = 2; context.strokeRect(horizontal, vertical, width, height);
    context.setLineDash([]);
  }
}

function tracedTarget() {
  return state.traceTarget ?? selectedTarget();
}

function spanBounds(span) {
  return span.axis === 'warp'
    ? {row: span.start, column: span.line, rows: span.length, columns: 1}
    : {row: span.line, column: span.start, rows: 1, columns: span.length};
}

function outsideFrame(span, frame) {
  const bounds = spanBounds(span);
  return bounds.row < frame.row || bounds.column < frame.column
    || bounds.row + bounds.rows > frame.row + frame.rows
    || bounds.column + bounds.columns > frame.column + frame.columns;
}

function drawTargetTrace(context, model, frame, left, top, scale) {
  const target = tracedTarget();
  if (!target || !state.overlays) return;
  const outline = (span, dashed) => {
    const bounds = spanBounds(span);
    const row = Math.max(bounds.row, frame.row); const column = Math.max(bounds.column, frame.column);
    const endRow = Math.min(bounds.row + bounds.rows, frame.row + frame.rows);
    const endColumn = Math.min(bounds.column + bounds.columns, frame.column + frame.columns);
    if (row >= endRow || column >= endColumn) return;
    const inset = dashed ? 0 : Math.min(3, Math.max(0, (scale - 2) / 6));
    const horizontal = left + (column - frame.column) * scale + inset;
    const vertical = top + (row - frame.row) * scale + inset;
    const width = (endColumn - column) * scale - inset * 2; const height = (endRow - row) * scale - inset * 2;
    context.setLineDash(dashed ? [4, 3] : []);
    context.strokeStyle = '#fff'; context.lineWidth = dashed ? 3 : 4;
    context.strokeRect(horizontal, vertical, width, height);
    context.strokeStyle = dashed ? '#7753a5' : '#087e89'; context.lineWidth = dashed ? 1.5 : 2;
    context.strokeRect(horizontal, vertical, width, height);
    if (!dashed) {
      const warp = span.axis === 'warp';
      const before = warp ? row > bounds.row : column > bounds.column;
      const after = warp ? endRow < bounds.row + bounds.rows : endColumn < bounds.column + bounds.columns;
      const arrowSize = Math.min(4, Math.max(2, scale / 3));
      for (const [continued, end] of [[before, false], [after, true]]) {
        if (!continued) continue;
        const tipX = warp ? horizontal + width / 2 : horizontal + (end ? width : 0);
        const tipY = warp ? vertical + (end ? height : 0) : vertical + height / 2;
        const direction = end ? -1 : 1;
        context.beginPath();
        context.moveTo(tipX + (warp ? -arrowSize : direction * arrowSize), tipY + (warp ? direction * arrowSize : -arrowSize));
        context.lineTo(tipX, tipY);
        context.lineTo(tipX + (warp ? arrowSize : direction * arrowSize), tipY + (warp ? direction * arrowSize : arrowSize));
        context.stroke();
      }
    }
    context.setLineDash([]);
  };
  outline(target, true);
  for (const span of traceFloatTarget(model, target).segments) outline(span, false);
}

function drawDetailChart(id, image, frame) {
  const canvas = byId(id);
  state.detailFits.delete(id);
  const {context, width, height} = canvasContext(canvas);
  const scale = Math.min((width - 100) / frame.columns, (height - 60) / frame.rows);
  if (scale <= 0) return;
  const left = 36 + (width - 100 - frame.columns * scale) / 2;
  const top = 43 + (height - 60 - frame.rows * scale) / 2;
  const chartWidth = frame.columns * scale;
  const chartHeight = frame.rows * scale;
  state.detailFits.set(id, {left, top, scale, width: chartWidth, height: chartHeight, ...frame});
  context.drawImage(image.canvas, frame.column, frame.row, frame.columns, frame.rows, left, top, chartWidth, chartHeight);
  if (scale >= 5) {
    context.strokeStyle = 'rgba(245,248,240,0.3)'; context.lineWidth = .5; context.beginPath();
    for (let column = 0; column <= frame.columns; column += 1) { context.moveTo(left + column * scale, top); context.lineTo(left + column * scale, top + chartHeight); }
    for (let row = 0; row <= frame.rows; row += 1) { context.moveTo(left, top + row * scale); context.lineTo(left + chartWidth, top + row * scale); }
    context.stroke();
  }
  const selectedX = left + (state.column - frame.column) * scale;
  const selectedY = top + (state.row - frame.row) * scale;
  context.fillStyle = 'rgba(255,255,255,0.13)';
  context.fillRect(selectedX, top, scale, chartHeight); context.fillRect(left, selectedY, chartWidth, scale);
  context.strokeStyle = '#fff'; context.lineWidth = 3; context.strokeRect(selectedX, selectedY, scale, scale);
  context.strokeStyle = '#192f24'; context.lineWidth = 1; context.strokeRect(selectedX, selectedY, scale, scale);
  drawProtectedRegions(context, frame, left, top, scale);
  drawTargetTrace(context, image.model, frame, left, top, scale);
  context.font = '10px system-ui'; context.textAlign = 'center'; context.fillStyle = '#52624e';
  context.fillText('经 / 综', left - 12, top - 24);
  const columnStride = Math.max(1, Math.ceil(24 / scale));
  for (let column = 0; column < frame.columns; column += 1) {
    const sourceColumn = column + frame.column;
    if (column % columnStride !== 0 && sourceColumn !== state.column && column !== frame.columns - 1) continue;
    context.fillStyle = sourceColumn === state.column ? '#172f21' : '#697663';
    context.fillText(String(sourceColumn + 1), left + (column + .5) * scale, top - 24);
    const threading = image.model.threading[sourceColumn];
    const label = Array.isArray(threading)
      ? threading.length > INLINE_NUMBER_LIMIT ? threading.length + '综' : threading.join('+')
      : String(threading);
    context.fillText(label, left + (column + .5) * scale, top - 8, Math.max(4, scale * columnStride - 2));
  }
  context.textAlign = 'left'; context.fillStyle = '#52624e'; context.fillText(image.model.treadling ? '踏板' : '提综', left + chartWidth + 7, top - 8);
  const rowStride = Math.max(1, Math.ceil(14 / scale));
  for (let row = 0; row < frame.rows; row += 1) {
    const sourceRow = row + frame.row;
    if (sourceRow >= image.model.rows) continue;
    if (state.lockedPicks.has(sourceRow)) { context.fillStyle = '#254cf1'; context.fillRect(left - 5, top + row * scale, 3, Math.max(2, scale)); }
    if (row % rowStride !== 0 && sourceRow !== state.row && row !== frame.rows - 1) continue;
    context.fillStyle = sourceRow === state.row ? '#172f21' : '#697663'; context.textAlign = 'right';
    context.fillText(String(sourceRow + 1), left - 9, top + (row + .5) * scale + 3);
    const picks = image.model.treadling?.[sourceRow] ?? image.model.effectiveLiftplan[sourceRow] ?? [];
    const label = picks.length > INLINE_NUMBER_LIMIT ? picks.length + (image.model.treadling ? '踏' : '综') : picks.join('+') || '—';
    context.textAlign = 'left'; context.fillText(label.length > 7 ? label.slice(0, 6) + '…' : label, left + chartWidth + 7, top + (row + .5) * scale + 3);
  }
  const target = tracedTarget();
  const trace = target ? traceFloatTarget(image.model, target) : null;
  canvas.setAttribute('aria-label', (id === 'detail-current' ? '当前稿' : '候选') + '二维局部组织，第 ' + (frame.row + 1) + '–' + (frame.row + frame.rows) + ' 梭，第 ' + (frame.column + 1) + '–' + (frame.column + frame.columns) + ' 根经线；选中第 ' + (state.row + 1) + ' 梭、第 ' + (state.column + 1) + ' 根经线。'
    + (trace ? '跟踪' + spanLabel(target) + '；同面最长剩余 ' + trace.longest + ' 格。' : ''));
}

function summarizeNumbers(numbers, empty = '无') {
  if (numbers.length <= INLINE_NUMBER_LIMIT) return numbers.join(' + ') || empty;
  return numbers.slice(0, 4).join(' + ') + ' … ' + numbers.slice(-2).join(' + ') + '（共 ' + numbers.length + ' 个）';
}

function selectedPickAction(model) {
  const treadles = model.treadling?.[state.row];
  return Array.isArray(treadles) ? ['踏板', treadles] : ['受动综片', model.effectiveLiftplan[state.row]];
}

function renderNumberDetails(prefix, entries) {
  const details = byId(prefix + '-number-details');
  details.hidden = !entries.some(([, numbers]) => numbers.length > INLINE_NUMBER_LIMIT);
  if (details.hidden) details.open = false;
  const values = byId(prefix + '-number-values');
  const text = details.hidden ? '' : entries.map(([label, numbers]) => label + '：' + (numbers.join(' + ') || '无')).join('\n');
  if (values.textContent !== text) values.textContent = text;
}

function drawDetail() {
  const frame = detailFrame();
  drawDetailChart('detail-current', raster(state.model, state.analysis), frame);
  const candidate = state.candidate?.model ? state.candidate : null;
  if (candidate) drawDetailChart('detail-candidate', raster(candidate.model, candidate.analysis), frame);
  let changes = 0;
  if (candidate) for (let row = frame.row; row < frame.row + frame.rows; row += 1) {
    for (let column = frame.column; column < frame.column + frame.columns; column += 1) {
      const index = row * state.model.columns + column;
      if (state.model.cells[index] !== candidate.model.cells[index]) changes += 1;
    }
  }
  byId('detail-range').textContent = '窗口：第 ' + (frame.row + 1) + '–' + (frame.row + frame.rows) + ' 梭 · 第 ' + (frame.column + 1) + '–' + (frame.column + frame.columns) + ' 根经线' + (candidate ? ' · 此窗口内改 ' + changes + ' 格（不是全稿总数）' : '。预览候选后，在相同窗口并排比较。');
  const target = tracedTarget();
  byId('target-trace-readout').hidden = !target;
  if (target) {
    const currentTrace = traceFloatTarget(state.model, target);
    const candidateTrace = candidate ? traceFloatTarget(candidate.model, target) : null;
    const clipped = [target, ...currentTrace.segments, ...(candidateTrace?.segments ?? [])].some(span => outsideFrame(span, frame));
    const front = target.axis === 'warp' ? target.value === 1 : target.value === 0;
    byId('target-trace-readout').textContent = '跟踪' + spanLabel(target) + '。当前同面最长 ' + currentTrace.longest + ' 格'
      + (candidateTrace ? ' → 候选 ' + candidateTrace.longest + ' 格（' + candidateTrace.segments.length + ' 段仍与原位置相交）' : '') + '。'
      + (state.overlays ? '紫色虚框为原位置，青色实框为同面残段；达标后仍保留。' : '标注已关闭，跟踪数值保留。')
      + (clipped ? '目标或残段向窗口外延续；箭头标出残段延续，不是断点。' : '')
      + (front === state.face ? '当前显示另一面；线框仅标记所跟踪面的投影位置。' : '');
  }
  const index = state.row * state.model.columns + state.column;
  const crossing = value => Boolean(value) !== state.face ? '经上' : '纬上';
  const [currentLabel, currentNumbers] = selectedPickAction(state.model);
  const actionEntries = [['当前' + currentLabel, currentNumbers]];
  let comparison = '';
  if (candidate) {
    const [candidateLabel, candidateNumbers] = selectedPickAction(candidate.model);
    actionEntries.push(['候选' + candidateLabel, candidateNumbers]);
    comparison = ' → 候选' + crossing(candidate.model.cells[index]) + '，' + candidateLabel + ' ' + summarizeNumbers(candidateNumbers);
    if (currentLabel === candidateLabel && Math.max(currentNumbers.length, candidateNumbers.length) > INLINE_NUMBER_LIMIT) {
      const currentSet = new Set(currentNumbers);
      const candidateSet = new Set(candidateNumbers);
      const added = candidateNumbers.filter(number => !currentSet.has(number));
      const removed = currentNumbers.filter(number => !candidateSet.has(number));
      if (added.length || removed.length) {
        comparison += '；增加 ' + summarizeNumbers(added) + '，移除 ' + summarizeNumbers(removed);
        actionEntries.push(['增加', added], ['移除', removed]);
      }
    }
  }
  byId('detail-readout').textContent = '第 ' + (state.row + 1) + ' 梭 · 第 ' + (state.column + 1) + ' 根经线 · '
    + (state.face ? '背面' : '正面') + '：当前' + crossing(state.model.cells[index]) + '，' + currentLabel + ' ' + summarizeNumbers(currentNumbers)
    + comparison + (state.lockedPicks.has(state.row) ? '。这一梭已保护。' : '。');
  if (state.protectedMask[index]) byId('detail-readout').textContent += '此交点在保护块内。';
  renderNumberDetails('detail', actionEntries);
}

function draw() {
  drawFrame = null;
  if (!state.model) return;
  drawSequenceTradeoff();
  drawShaftReduction();
  drawDetail();
  const image = raster(); const {model} = image;
  const main = canvasContext(byId('full-grid'));
  const scale = Math.min((main.width - 48) / model.columns, (main.height - 43) / model.rows);
  if (scale <= 0) return;
  const width = model.columns * scale; const height = model.rows * scale;
  const left = 32 + (main.width - 48 - width) / 2; const top = 18 + (main.height - 43 - height) / 2;
  state.fit = {left, top, scale, width, height};
  const context = main.context; context.drawImage(image.canvas, left, top, width, height);
  context.fillStyle = '#566255'; context.font = '10px system-ui'; context.textAlign = 'center';
  for (const column of [...new Set([0, Math.floor((model.columns - 1) / 2), model.columns - 1])]) context.fillText(String(column + 1), left + (column + 0.5) * scale, top - 5);
  context.textAlign = 'right';
  for (const row of [...new Set([0, Math.floor((model.rows - 1) / 2), model.rows - 1])]) context.fillText(String(row + 1), left - 5, top + (row + 0.5) * scale + 3);
  context.strokeStyle = 'rgba(24,72,47,0.60)'; context.lineWidth = 1; context.setLineDash([4, 3]);
  context.strokeRect(left - 1, top + state.start * scale, width + 2, (state.end - state.start + 1) * scale); context.setLineDash([]);
  context.fillStyle = '#254cf1';
  for (const row of state.lockedPicks) context.fillRect(left - 7, top + row * scale, 4, Math.max(2, scale));
  context.fillStyle = 'rgba(255,255,255,0.20)';
  if (state.axis === 'weft') context.fillRect(left, top + state.row * scale, width, Math.max(1, scale));
  else context.fillRect(left + state.column * scale, top, Math.max(1, scale), height);
  const cellX = left + (state.column + 0.5) * scale; const cellY = top + (state.row + 0.5) * scale;
  context.strokeStyle = '#fff'; context.lineWidth = 3; context.strokeRect(cellX - Math.max(3, scale / 2), cellY - Math.max(3, scale / 2), Math.max(6, scale), Math.max(6, scale));
  context.strokeStyle = '#182e22'; context.lineWidth = 1; context.strokeRect(cellX - Math.max(3, scale / 2), cellY - Math.max(3, scale / 2), Math.max(6, scale), Math.max(6, scale));
  drawProtectedRegions(context, {row: 0, column: 0, rows: model.rows, columns: model.columns}, left, top, scale);
  drawTargetTrace(context, model, {row: 0, column: 0, rows: model.rows, columns: model.columns}, left, top, scale);
  const local = canvasContext(byId('line-grid'));
  const length = state.axis === 'weft' ? model.columns : model.rows; const position = state.axis === 'weft' ? state.column : state.row;
  const count = Math.min(24, length); const start = Math.max(0, Math.min(length - count, position - Math.floor(count / 2)));
  const cellWidth = (local.width - 12) / count; state.local = {start, count, cellWidth};
  for (let offset = 0; offset < count; offset += 1) {
    const along = start + offset; const index = state.axis === 'weft' ? state.row * model.columns + along : along * model.columns + state.column; const pixel = index * 4;
    local.context.fillStyle = 'rgb(' + Array.from(image.image.data.slice(pixel, pixel + 3)).join(',') + ')'; local.context.fillRect(6 + offset * cellWidth, 4, cellWidth, 26);
    if (along === position) { local.context.strokeStyle = '#172f21'; local.context.lineWidth = 2; local.context.strokeRect(6 + offset * cellWidth, 3, cellWidth, 28); }
  }
  local.context.fillStyle = '#52624e'; local.context.font = '10px system-ui'; local.context.textAlign = 'left'; local.context.fillText(String(start + 1), 6, 42);
  local.context.textAlign = 'right'; local.context.fillText(String(start + count), local.width - 6, 42);
  byId('local-readout').textContent = '当前线的第 ' + (start + 1) + '–' + (start + count) + ' 个交点。点选格带，或用方向键移动。';
}

function scheduleDraw() { if (drawFrame === null) drawFrame = requestAnimationFrame(draw); }

function jumpTo(span, index = -1) {
  state.traceTarget = {...span};
  state.face = span.axis === 'warp' ? span.value === 0 : span.value === 1;
  state.detailWindow = null; invalidateRaster();
  state.axis = span.axis;
  if (span.axis === 'warp') { state.column = span.line; state.row = span.start; } else { state.row = span.line; state.column = span.start; }
  state.selectedViolation = index; render();
}

function spanLabel(span) {
  const kind = span.axis === 'warp' ? '经' : '纬'; const front = span.axis === 'warp' ? span.value === 1 : span.value === 0;
  return (front ? '正面' : '背面') + kind + '浮：从第 ' + (span.start + 1) + (span.axis === 'warp' ? ' 梭' : ' 根经线') + '起，连续 ' + span.length + ' 格';
}

function selectedTarget() {
  if (!repairable() || state.preview || state.analysis.limit !== state.limit) return null;
  const line = state.axis === 'warp' ? state.column : state.row;
  const position = state.axis === 'warp' ? state.row : state.column;
  return state.analysis.violations.find(span => span.axis === state.axis && span.line === line
    && position >= span.start && position < span.start + span.length) ?? null;
}

const targetLabels = {'shortest': '目标段最短', 'least-change': '改格更少', 'non-worsening': '全稿罚分不升'};

function renderTargetSearch() {
  if (state.targetSearch && !state.preview) {
    const selected = selectedTarget(); const target = state.targetSearch.target;
    if (!selected || selected.axis !== target.axis || selected.line !== target.line
      || selected.start !== target.start || selected.length !== target.length || selected.value !== target.value) {
      state.targetSearch = null;
    }
  }
  if (state.renderedTargetSearch === state.targetSearch) return;
  const search = state.targetSearch;
  state.renderedTargetSearch = search;
  byId('target-results').hidden = !search;
  const list = byId('target-options'); list.replaceChildren();
  if (!search) return;
  byId('target-summary').textContent = spanLabel(search.target) + '。检查 ' + search.editablePicks + ' 个可改梭、'
    + search.evaluations.toLocaleString('zh-CN') + ' 个单梭动作；'
    + (search.shorteningCount ? search.shorteningCount.toLocaleString('zh-CN') + ' 个动作可缩短，显示有代表性的方案。'
      : search.editablePicks ? '该动作范围内没有能缩短它的单梭改法。' : '目标不在可改梭范围内，或相关梭均已保护。');
  for (const option of search.options) {
    const card = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = targetLabels[option.kind] + ' · 第 ' + (option.row + 1) + ' 梭';
    const effect = document.createElement('p'); effect.className = 'muted';
    effect.textContent = '原浮线最长剩余 ' + option.remaining + ' 格（' + (option.remaining <= search.limit ? '原段不再超长' : '原段仍超长')
      + '），改 ' + option.changedCells + ' 格。';
    const tradeoff = document.createElement('p'); tradeoff.className = 'muted target-tradeoff';
    tradeoff.dataset.worse = String(option.afterPenalty > search.beforePenalty);
    tradeoff.textContent = '全稿超限罚分 ' + search.beforePenalty + ' → ' + option.afterPenalty
      + (option.afterPenalty > search.beforePenalty ? '（上升）' : '') + '。';
    const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'button ghost';
    preview.textContent = '预览第 ' + (option.row + 1) + ' 梭 · ' + targetLabels[option.kind];
    preview.addEventListener('click', () => {
      if (state.busy || state.pending || state.targetSearch !== search) return;
      void repair({row: option.row, picks: option.picks}, {search, option});
    });
    card.append(title, effect, tradeoff, preview); list.append(card);
  }
}

function inspect() {
  if (!state.model) return;
  const {model, analysis} = currentView(); const weft = state.axis === 'weft'; const line = weft ? state.row : state.column;
  byId('line-number').max = weft ? model.rows : model.columns; byId('line-number').value = line + 1;
  byId('line-label').textContent = weft ? '纬梭' : '经线'; byId('line-readout').textContent = (line + 1) + ' / ' + (weft ? model.rows : model.columns);
  const value = model.cells[state.row * model.columns + state.column]; const raised = Boolean(value) !== state.face;
  const threading = [model.threading?.[state.column]].flat().filter(number => number != null);
  const [actionLabel, actionNumbers] = selectedPickAction(model);
  byId('selection-readout').textContent = '第 ' + (state.row + 1) + ' 梭 · 第 ' + (state.column + 1) + ' 根经线 · '
    + (state.face ? '背面' : '正面') + (raised ? '经上' : '纬上') + '。来源综号 ' + summarizeNumbers(threading, '—')
    + '；' + actionLabel + ' ' + summarizeNumbers(actionNumbers);
  renderNumberDetails('selection', [['来源综号', threading], [actionLabel, actionNumbers]]);
  byId('full-grid').setAttribute('aria-label', '完整组织图，' + model.columns + ' 经线、' + model.rows + ' 梭；选中第 ' + (state.row + 1) + ' 梭、第 ' + (state.column + 1) + ' 根经线。方向键移动。');
  const badLines = new Map();
  for (const span of analysis.violations) if (span.axis === state.axis) badLines.set(span.line, (badLines.get(span.line) ?? 0) + 1);
  const select = byId('bad-line'); select.replaceChildren();
  const orderedBadLines = [...badLines].sort((first, second) => first[0] - second[0]);
  select.add(new Option(badLines.size
    ? badLines.size > 100 ? '问题线过多（' + badLines.size + ' 条）；用滑块或上一段／下一段' : '选择一条线（' + badLines.size + ' 条有问题）'
    : '此方向没有超长段', ''));
  const visibleBadLines = orderedBadLines.length > 100
    ? [...new Map([orderedBadLines[0], orderedBadLines.at(-1), ...(badLines.has(line) ? [[line, badLines.get(line)]] : [])].map(entry => [entry[0], entry])).values()]
    : orderedBadLines;
  for (const [badLine, count] of visibleBadLines) select.add(new Option('第 ' + (badLine + 1) + (weft ? ' 梭' : ' 根经线') + ' · ' + count + ' 段', String(badLine)));
  if (badLines.has(line)) select.value = String(line);
  const spans = analysis.violations.filter((span) => span.axis === state.axis && span.line === line);
  byId('line-count').textContent = '(' + spans.length + ')'; byId('line-empty').hidden = spans.length > 0;
  byId('line-empty').textContent = '这条线没有超过本次分析上限 ' + analysis.limit + ' 格的连续段。';
  const list = byId('line-violations'); list.replaceChildren();
  for (const span of spans) {
    const item = document.createElement('li'); const button = document.createElement('button'); button.type = 'button'; button.textContent = spanLabel(span);
    button.setAttribute('aria-current', String((weft ? state.column : state.row) >= span.start && (weft ? state.column : state.row) < span.start + span.length));
    button.addEventListener('click', () => jumpTo(span, analysis.violations.indexOf(span))); item.append(button); list.append(item);
  }
}

const floatChangeLabels = {introduced: '新出现超长', resolved: '原处不再超长', reshaped: '范围 / 分合有变'};

function floatRanges(spans) {
  return spans.length ? spans.map(span => (span.start + 1) + '–' + (span.start + span.length)
    + '（' + span.length + '格）').join('、') : '无超长段';
}

function locateFloatChange(prefix, comparison, entry, span, after) {
  if (state.busy || state.pending) return;
  if (prefix === 'candidate' && state.candidate?.comparison !== comparison) return;
  if (prefix === 'review' && state.review?.comparison !== comparison) return;
  state.preview = prefix === 'candidate' && after;
  if (state.preview) setRegionDragMode(false, false);
  jumpTo(span);
  const label = prefix === 'candidate' ? after ? '候选' : '当前稿' : '已采用当前稿';
  say('定位' + label + '：' + spanLabel(span) + '。' + floatChangeLabels[entry.kind] + '，本组罚分 '
    + entry.beforePenalty + ' → ' + entry.afterPenalty + '；不代表全稿已达标。');
  byId('detail-current').focus();
}

function renderFloatChanges(prefix, comparison) {
  const changes = comparison?.floatChanges;
  byId(prefix + '-float-ledger').hidden = !changes;
  let view = state.floatViews.get(prefix);
  if (!changes) { state.floatViews.delete(prefix); return; }
  if (view?.comparison !== comparison) {
    view = {comparison, filter: 'all', visible: 25, rendered: ''};
    state.floatViews.set(prefix, view);
  }
  const key = view.filter + ':' + view.visible;
  if (view.rendered === key) return;
  view.rendered = key;
  byId(prefix + '-float-filter').value = view.filter;
  const {counts} = changes;
  const worsenCount = changes.entries.filter(entry => entry.afterPenalty > entry.beforePenalty).length;
  byId(prefix + '-float-summary').textContent = '原处不再超长 ' + counts.resolved + ' 段 · 新出现 ' + counts.introduced
    + ' 段 · 范围或分合有变 ' + counts.reshaped + ' 组（其中罚分增加 '
    + changes.entries.filter(entry => entry.kind === 'reshaped' && entry.afterPenalty > entry.beforePenalty).length
    + ' 组）· 完全未变 ' + counts.unchanged + ' 段。';
  const risk = entry => entry.afterPenalty > entry.beforePenalty ? 0 : entry.kind === 'introduced' ? 1 : entry.kind === 'reshaped' ? 2 : 3;
  const entries = changes.entries.filter(entry => view.filter === 'all'
    || (view.filter === 'worsened' ? entry.afterPenalty > entry.beforePenalty : entry.kind === view.filter))
    .sort((left, right) => risk(left) - risk(right) || (left.axis === right.axis ? 0 : left.axis === 'warp' ? -1 : 1)
      || left.line - right.line || (left.after[0]?.start ?? left.before[0].start) - (right.after[0]?.start ?? right.before[0].start));
  byId(prefix + '-float-count').textContent = '已显示 ' + Math.min(view.visible, entries.length) + ' / ' + entries.length
    + ' 组；全部变化中有 ' + worsenCount + ' 组罚分增加。坐标范围包含两端。';
  const rows = byId(prefix + '-float-rows'); rows.replaceChildren();
  const snapshot = view;
  for (const entry of entries.slice(0, view.visible)) {
    const row = document.createElement('tr');
    row.dataset.worse = String(entry.afterPenalty > entry.beforePenalty);
    const front = entry.axis === 'warp' ? entry.value === 1 : entry.value === 0;
    const values = [floatChangeLabels[entry.kind], (front ? '正面' : '背面') + (entry.axis === 'warp' ? '经浮 · 经线 ' : '纬浮 · 第 ')
      + (entry.line + 1) + (entry.axis === 'warp' ? '' : ' 梭'), floatRanges(entry.before), floatRanges(entry.after),
      entry.beforePenalty + ' → ' + entry.afterPenalty];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    const actions = document.createElement('td');
    for (const [spans, after] of [[entry.before, false], [entry.after, true]]) {
      if (prefix === 'review' && !after) continue;
      for (const span of spans) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'button ghost';
        const side = prefix === 'review' ? '当前' : after ? '候选' : '当前';
        button.textContent = side + ' ' + (span.start + 1) + '–' + (span.start + span.length);
        button.setAttribute('aria-label', '定位' + side + ' ' + spanLabel(span));
        button.addEventListener('click', () => {
          if (state.floatViews.get(prefix) !== snapshot) return;
          locateFloatChange(prefix, comparison, entry, span, after);
        });
        actions.append(button);
      }
    }
    if (!actions.children.length) actions.textContent = '原稿坐标见左列；当前已不再超长';
    row.append(actions); rows.append(row);
  }
  byId(prefix + '-float-more').hidden = view.visible >= entries.length;
}

function readSequenceBudget() {
  if (state.model?.mode !== 'liftplan') return null;
  const raw = byId('sequence-budget').value.trim();
  if (byId('sequence-budget').validity?.badInput) throw new RangeError('请输入完整的交点数量，或清空以取消上限。');
  if (!raw) return null;
  const value = Number(raw);
  if (!/^[0-9]+$/u.test(raw) || !Number.isSafeInteger(value) || value < 0 || value > state.model.cells.length) {
    throw new RangeError('改格上限须为 0–' + state.model.cells.length + ' 的整数；留空才是不设上限。');
  }
  return value;
}

function reductionKey() {
  return JSON.stringify([state.limit, [...state.lockedPicks].sort((first, second) => first - second),
    state.protectedRegions, Number(byId('reduction-shafts').value)]);
}

function reductionFloatKey(view) {
  return JSON.stringify([view?.key, byId('reduction-allow-plain-weave').checked]);
}

function structurePatternCounts(model) {
  const rows = new Set(); const columns = new Set();
  for (let row = 0; row < model.rows; row += 1) {
    let pattern = '';
    for (let column = 0; column < model.columns; column += 1) pattern += model.cells[row * model.columns + column];
    rows.add(pattern);
  }
  for (let column = 0; column < model.columns; column += 1) {
    let pattern = '';
    for (let row = 0; row < model.rows; row += 1) pattern += model.cells[row * model.columns + column];
    columns.add(pattern);
  }
  return {rows: rows.size, columns: columns.size};
}

function structurePatternComparison(before, after) {
  const beforePatterns = structurePatternCounts(before); const afterPatterns = structurePatternCounts(after);
  let unchangedRows = 0; let unchangedColumns = 0;
  for (let row = 0; row < before.rows; row += 1) {
    let unchanged = true;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) { unchanged = false; break; }
    }
    if (unchanged) unchangedRows += 1;
  }
  for (let column = 0; column < before.columns; column += 1) {
    let unchanged = true;
    for (let row = 0; row < before.rows; row += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) { unchanged = false; break; }
    }
    if (unchanged) unchangedColumns += 1;
  }
  return {before: beforePatterns, after: afterPatterns, unchangedRows, unchangedColumns};
}

function structurePatternLabel(before, after) {
  const comparison = structurePatternComparison(before, after);
  return '二值结构指纹：完整梭行型 ' + comparison.before.rows + ' → ' + comparison.after.rows
    + ' 种、经线历史 ' + comparison.before.columns + ' → ' + comparison.after.columns + ' 种；逐梭未变 '
    + comparison.unchangedRows + '/' + before.rows + '，逐经线未变 ' + comparison.unchangedColumns + '/' + before.columns
    + '。这是重复模式统计，不是花样识别、审美评分或成布预测。';
}

function reductionEligibility() {
  if (!state.model) return '打开完整稿后可比较；每根经线须只穿一片综，最多 12 片实际穿经的原综。';
  const threading = state.model.threading.map(entry => [].concat(entry));
  if (threading.some(entry => entry.length !== 1)) return '当前有一根经线穿多片综；此合并域不支持，不会擅自取其中一片综。';
  const used = new Set(threading.flat()).size;
  if (used > 12) return '当前有 ' + used + ' 片实际穿经的原综，超过 12 片有界分组上限；不抽取局部或近似。';
  if (state.preview) return '先切回当前稿，或明确采用修补候选，再从当前稿比较重新穿综。';
  return '';
}

function reductionWindow(view = state.reduction) {
  const columns = Math.min(16, state.model.columns); const rows = Math.min(16, state.model.rows);
  return {columns, rows,
    firstRow: Math.max(0, Math.min(state.model.rows - rows, view.row - Math.floor(rows / 2))),
    firstColumn: Math.max(0, Math.min(state.model.columns - columns, view.column - Math.floor(columns / 2)))};
}

function renderShaftReduction() {
  const reason = reductionEligibility(); const idle = Boolean(state.model && !state.busy && !state.pending);
  byId('reduction-shafts').disabled = !idle;
  byId('reduction-allow-plain-weave').disabled = !idle;
  byId('reduce-shafts').disabled = !idle || Boolean(reason);
  byId('reduction-eligibility').textContent = reason || '从完整当前稿出发：在最多 '
    + byId('reduction-shafts').value + ' 片新综内，精确最少改变经纬交点；浮长仅另行重扫，不进入这个最小化目标。';
  if (state.reduction && (state.reduction.input !== state.source || state.reduction.key !== reductionKey())) state.reduction = null;
  const view = state.reduction; const base = view?.result;
  const floatResult = view?.floatKey === reductionFloatKey(view) ? view.floatResult : null;
  const result = view?.display === 'float' && floatResult ? floatResult : base;
  byId('reduction-results').hidden = !result;
  byId('reduction-preview').hidden = result?.status !== 'optimal';
  byId('reduction-floats').hidden = result?.status !== 'optimal';
  byId('reduction-structure').hidden = result?.status !== 'optimal';
  byId('download-reduction').disabled = !idle || result?.status !== 'optimal';
  byId('open-reduction').disabled = !idle || result?.status !== 'optimal';
  byId('reduce-shafts-float').disabled = !idle || base?.status !== 'optimal';
  byId('reduce-shafts-float').textContent = floatResult ? '查看已算出的按 F 方案' : '按当前 F 重选提综，先满足浮长';
  byId('reduction-float-base').disabled = !idle || !floatResult || view.display !== 'float';
  byId('reduction-float-status').textContent = !base ? '先算出少综分组；此操作保持新综分组不变，只重新选择每梭升起哪些新综，目标是先满足当前 F，再少改交点。'
    : floatResult ? (view.display === 'float' ? '当前显示按 F 重选结果；可切回最少改格方案，两个结果都不会自动替换当前稿。'
      : '已算出按 F 重选结果；当前仍显示最少改格方案。点击按钮再次切换显示。')
      : '保持当前新综分组，只重新选择逐梭提综；精确先满足当前 F，再最少改交点。';
  byId('reduction-pick').disabled = !idle || result?.status !== 'optimal';
  byId('reduction-overview-changes').disabled = !idle || result?.status !== 'optimal';
  byId('reduction-protect-window').disabled = !idle || result?.status !== 'optimal' || state.preview;
  byId('reduction-groups').replaceChildren();
  if (!result) return;
  if (result.status !== 'optimal') {
    byId('reduction-status').textContent = view?.display === 'float'
      ? result.reason === 'protected-crossing-conflict'
        ? '固定新综分组与保护交点冲突，无法为每梭选择合法提综；最少改格稿仍保留，当前稿未改。'
        : '当前保护范围与平纹保护下没有可行逐梭动作；可收窄保护或显式允许纯平纹后重算。当前稿未改。'
      : '在保持每个原综经线不拆分、保留当前保护交点的合并域中，最多 '
        + view.target + ' 综不可行。原稿和已有候选都未改；这不排除拆分原同综关系或其他重新设计。';
    return;
  }
  byId('reduction-status').textContent = (view?.display === 'float' ? '按当前 F 重选逐梭提综：' : '') + '原稿实际用 ' + result.sourceShafts.length + ' 综 → 新稿 '
    + result.shaftCount + ' 综（上限 ' + view.target + '）：精确最少改 ' + result.changedCells.toLocaleString('zh-CN')
    + ' / ' + state.model.cells.length.toLocaleString('zh-CN') + ' 个交点、涉及 ' + result.changedPicks + ' 梭。当前稿未改。';
  byId('reduction-float-cost').hidden = view?.display !== 'float';
  if (view?.display === 'float') byId('reduction-float-cost').textContent = '固定这组 '
    + result.shaftCount + ' 综分组，在全体新综逐梭动作中精确搜索：罚分 ' + result.minimumPenalty
    + '，改 ' + result.minimumChangedCells.toLocaleString('zh-CN') + ' 格；'
    + (result.feasible ? '当前 F 的超长段为零。' : '仍有浮长超限。')
    + '两个方案目标不同，各自精确；均未替换当前稿。';
  byId('reduction-floats').textContent = 'F=' + state.limit + ' 独立重扫：超长段 '
    + result.comparison.before.violationCount + ' → ' + result.analysis.violationCount + '；新稿经／纬最长 '
    + result.analysis.longestWarp + '／' + result.analysis.longestWeft + ' 格。'
    + (result.analysis.valid ? '格数规则下没有超限段，仍不证明可织。' : '仍有超限段；重新穿综最少改格不等于修好浮长。');
  if (view.structureResult !== result) {
    view.structure = {before: structurePatternCounts(state.model), after: structurePatternCounts(result.model)};
    view.structureResult = result;
  }
  const {before: beforeStructure, after: afterStructure} = view.structure;
  byId('reduction-structure').textContent = '组织结构指纹（仅二值统计）：原稿梭行型 ' + beforeStructure.rows
    + ' → 候选 ' + afterStructure.rows + '；原稿经线历史 ' + beforeStructure.columns + ' → 候选 '
    + afterStructure.columns + '。这是变化证据，不是花样保留证明。';
  for (const group of result.shaftGroups) {
    const row = document.createElement('tr');
    for (const value of [group.shaft, group.sourceShafts.join(' + '), group.warpEnds.length]) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    byId('reduction-groups').append(row);
  }
  const choice = byId('reduction-pick');
  if (view.rendered !== result) {
    choice.replaceChildren();
    view.changedRows = [];
    for (let row = 0; row < state.model.rows; row += 1) {
      let changed = 0; let first = -1;
      for (let column = 0; column < state.model.columns; column += 1) {
        const index = row * state.model.columns + column;
        if (state.model.cells[index] !== result.model.cells[index]) { changed += 1; if (first < 0) first = column; }
      }
      if (!changed) continue;
      view.changedRows.push({row, first});
      const option = document.createElement('option'); option.value = row;
      option.textContent = '第 ' + (row + 1) + ' 梭 · ' + changed + ' 格改变'; choice.append(option);
    }
    if (!view.changedRows.length) {
      const option = document.createElement('option'); option.value = 0; option.textContent = '交点未改，检查第 1 梭'; choice.append(option);
    }
    view.row ??= view.changedRows[0]?.row ?? 0; view.column ??= view.changedRows[0]?.first ?? 0;
    view.currentRowOption = null; view.rendered = result;
  }
  const listed = choice.options.length && [...choice.options].some(option => Number(option.value) === view.row);
  if (view.currentRowOption && Number(view.currentRowOption.value) !== view.row) {
    view.currentRowOption.remove(); view.currentRowOption = null;
  }
  if (!listed) {
    const option = document.createElement('option'); option.value = view.row;
    option.textContent = '第 ' + (view.row + 1) + ' 梭 · 无改格（当前定位）';
    choice.append(option); view.currentRowOption = option;
  }
  choice.value = view.row;
  const frame = reductionWindow(view); let changed = 0; let protectedCount = 0;
  for (let row = frame.firstRow; row < frame.firstRow + frame.rows; row += 1) {
    for (let column = frame.firstColumn; column < frame.firstColumn + frame.columns; column += 1) {
      const index = row * state.model.columns + column;
      if (state.model.cells[index] !== result.model.cells[index]) changed += 1;
      if (state.protectedMask[index] || state.lockedPicks.has(row)) protectedCount += 1;
    }
  }
  byId('reduction-window-impact').textContent = '当前窗口实际改变 ' + changed + ' / ' + frame.rows * frame.columns
    + ' 个交点；已有硬保护 ' + protectedCount + ' 格。可把原组织范围送到保护步骤，再明确确认；查看不会改变稿件。';
  const index = view.row * state.model.columns + view.column;
  byId('reduction-readout').textContent = '第 ' + (view.row + 1) + ' 梭、第 ' + (view.column + 1) + ' 根经线：原综 '
    + [].concat(state.model.threading[view.column]).join('+') + ' → 新综 ' + result.threading[view.column]
    + '；正面当前' + (state.model.cells[index] ? '经上' : '纬上') + ' → 少综稿'
    + (result.cells[index] ? '经上' : '纬上') + '。';
}

function reductionOverviewImages(view, result) {
  const changes = byId('reduction-overview-changes').checked;
  const cached = view.overviews;
  if (cached?.result === result && cached.colorMode === state.colorMode && cached.colors === state.colors
    && cached.changes === changes) return cached.images;
  const images = [state.model, result.model].map((model, side) => {
    const canvas = document.createElement('canvas'); canvas.width = model.columns; canvas.height = model.rows;
    const context = canvas.getContext('2d'); const image = context.createImageData(model.columns, model.rows);
    for (let index = 0; index < model.cells.length; index += 1) {
      const value = model.cells[index];
      let color = state.colorMode === 'source' && state.colors?.available
        ? (value ? state.colors.warp[index % model.columns] : state.colors.weft[Math.floor(index / model.columns)]) : null;
      color ??= value ? [40, 77, 103] : [240, 233, 219];
      if (side && changes && value !== state.model.cells[index]) {
        color = color.map((component, axis) => Math.round(.35 * component + .65 * [211, 101, 31][axis]));
      }
      const pixel = index * 4;
      image.data[pixel] = color[0]; image.data[pixel + 1] = color[1];
      image.data[pixel + 2] = color[2]; image.data[pixel + 3] = 255;
    }
    context.putImageData(image, 0, 0); return canvas;
  });
  view.overviews = {result, colorMode: state.colorMode, colors: state.colors, changes, images};
  return images;
}

function drawReductionOverview(view, result, window) {
  const images = reductionOverviewImages(view, result); view.overviewFrames = {};
  for (const [side, id] of ['reduction-overview-before', 'reduction-overview-after'].entries()) {
    const {context, width, height} = canvasContext(byId(id));
    const scale = Math.min((width - 40) / state.model.columns, (height - 32) / state.model.rows);
    if (scale <= 0) continue;
    const drawnWidth = scale * state.model.columns; const drawnHeight = scale * state.model.rows;
    const left = 28 + (width - 40 - drawnWidth) / 2; const top = 8 + (height - 32 - drawnHeight) / 2;
    view.overviewFrames[id] = {left, top, scale, width: drawnWidth, height: drawnHeight};
    context.drawImage(images[side], left, top, drawnWidth, drawnHeight);
    drawProtectedRegions(context, {row: 0, column: 0, rows: state.model.rows, columns: state.model.columns}, left, top, scale);
    const rectangle = [left + window.firstColumn * scale, top + window.firstRow * scale, window.columns * scale, window.rows * scale];
    context.strokeStyle = '#fff'; context.lineWidth = 4; context.strokeRect(...rectangle);
    context.strokeStyle = '#186c55'; context.lineWidth = 2; context.strokeRect(...rectangle);
    context.fillStyle = '#566255'; context.font = '10px system-ui'; context.textAlign = 'left';
    context.fillText('1', left, height - 5); context.textAlign = 'right';
    context.fillText(String(state.model.columns), left + drawnWidth, height - 5);
    context.fillText('1', left - 5, top + 8); context.fillText(String(state.model.rows), left - 5, top + drawnHeight);
  }
}

function drawShaftReduction() {
  const view = state.reduction; const result = view?.display === 'float' ? view.floatResult : view?.result;
  if (result?.status !== 'optimal') return;
  const frame = reductionWindow(view); const {firstRow, firstColumn, rows, columns} = frame;
  drawReductionOverview(view, result, frame);
  byId('reduction-range').textContent = '同一窗口：第 ' + (firstRow + 1) + '–' + (firstRow + rows)
    + ' 梭，第 ' + (firstColumn + 1) + '–' + (firstColumn + columns) + ' 根经线。';
  view.frames = {};
  for (const [id, model] of [['reduction-before', state.model], ['reduction-after', result.model]]) {
    const {context, width, height} = canvasContext(byId(id));
    const scale = Math.min((width - 32) / columns, (height - 28) / rows); if (scale <= 0) continue;
    view.frames[id] = {firstRow, firstColumn, rows, columns, scale};
    for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) {
      const absoluteRow = firstRow + row; const absoluteColumn = firstColumn + column;
      const index = absoluteRow * model.columns + absoluteColumn; const value = model.cells[index];
      const color = state.colorMode === 'source' && state.colors?.available
        ? (value ? state.colors.warp[absoluteColumn] : state.colors.weft[absoluteRow]) : null;
      context.fillStyle = color ? 'rgb(' + color.join(',') + ')' : value ? '#284d67' : '#f0e9db';
      context.fillRect(22 + column * scale, 8 + row * scale, scale, scale);
      if (state.model.cells[index] !== result.model.cells[index]) {
        context.strokeStyle = '#d3651f'; context.lineWidth = 1.5;
        context.strokeRect(22 + column * scale + 1, 8 + row * scale + 1, Math.max(1, scale - 2), Math.max(1, scale - 2));
      }
      if (absoluteRow === view.row && absoluteColumn === view.column) {
        context.strokeStyle = '#fff'; context.lineWidth = 3;
        context.strokeRect(22 + column * scale, 8 + row * scale, scale, scale);
        context.strokeStyle = '#223c2d'; context.lineWidth = 1;
        context.strokeRect(22 + column * scale, 8 + row * scale, scale, scale);
      }
    }
    context.fillStyle = '#566255'; context.font = '10px system-ui'; context.textAlign = 'left';
    context.fillText(String(firstColumn + 1), 22, height - 4); context.textAlign = 'right';
    context.fillText(String(firstColumn + columns), 22 + columns * scale, height - 4);
  }
}

async function reduceShafts() {
  if (state.busy || state.pending || reductionEligibility()) return;
  const input = state.source; const key = reductionKey(); const target = Number(byId('reduction-shafts').value);
  const operation = begin('正在完整枚举原综的合并分组与最少改格；当前稿不变，可取消…');
  try {
    const {reduction} = await request({type: 'reduce-shafts', source: input, targetShafts: target, limit: state.limit,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions}, operation);
    if (operation !== state.operation) return;
    if (!reduction || !['optimal', 'infeasible'].includes(reduction.status)
      || reduction.scope !== 'merge-source-shafts-no-splitting') throw new Error('重新穿综结果不完整，当前稿不变。');
    if (reduction.status === 'optimal') {
      sourceSize(reduction.source); validResponse(reduction); ensureProtected(reduction.model, '少综稿');
      if (reduction.model.shafts > target || reduction.changedCells !== reduction.comparison.changedCellCount
        || reduction.minimumChangedCells !== reduction.changedCells) throw new Error('少综稿未通过维数和实际改格复核。');
    }
    state.reduction = {input, key, target, result: reduction}; render();
    say(reduction.status === 'optimal' ? '重新穿综方案已算出，精确最少改 ' + reduction.changedCells
      + ' 格。当前稿未改；请在少综对照中检查浮长与花块，再下载或打开独立新工程。'
      : '当前保护与原同综不拆分条件下，目标综数不可行；没有改变当前稿。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function reduceShaftsFloat() {
  const view = state.reduction;
  if (state.busy || state.pending || !view?.result || view.result.status !== 'optimal') return;
  const key = reductionFloatKey(view);
  if (view.floatResult && view.floatKey === key) {
    view.display = 'float'; view.rendered = null; render();
    say('已切回已计算的当前 F 方案；逐梭提综分组固定，当前稿未改。');
    return;
  }
  const input = state.source;
  const operation = begin('正在固定少综分组、精确重选逐梭提综以满足当前 F；当前稿不变，可取消…');
  try {
    const response = await request({type: 'reduce-shafts-float', source: input, reduction: view.result,
      limit: state.limit, lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions,
      allowPlainWeave: byId('reduction-allow-plain-weave').checked}, operation);
    if (operation !== state.operation) return;
    const result = response.reduction;
    if (!result || !['optimal', 'infeasible'].includes(result.status)
      || result.scope !== 'fixed-rethreaded-threading-all-picks') throw new Error('按 F 重选结果不完整，当前稿不变。');
    if (result.status === 'optimal') {
      sourceSize(result.source); validResponse(result); ensureProtected(result.model, '按 F 重选少综稿');
      if (result.minimumChangedCells !== result.comparison.changedCellCount
        || result.minimumPenalty !== result.comparison.after.violationCount) throw new Error('按 F 重选结果未通过完整复扫。');
    }
    state.reduction = {...view, floatResult: result, floatKey: key, display: 'float', rendered: null}; render();
    say(result.status === 'optimal' ? '按 F 重选方案已算出：浮长罚分 ' + result.minimumPenalty
      + '，改 ' + result.changedCells + ' 格。' + (result.plainWeaveGuard ? '已排除纯平纹结果。' : '')
      + '当前稿未改；可切回最少改格方案比较。'
      : '固定少综分组与保护约束下，按当前 F 无可行逐梭提综；当前稿未改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function renderTreadleReduction() {
  const loaded = Boolean(state.model);
  const idle = loaded && !state.busy && !state.pending;
  const result = state.treadleReduction;
  byId('treadle-limit').disabled = !idle;
  byId('treadle-press-limit').disabled = !idle;
  byId('reduce-treadles').disabled = !idle;
  byId('download-treadle-wif').disabled = !idle || result?.status !== 'feasible';
  byId('download-treadle-sheet').disabled = !idle || result?.status !== 'feasible';
  byId('download-treadle-package').disabled = !idle || result?.status !== 'feasible';
  byId('treadle-reduction-results').hidden = !result;
  if (!result) return;
  if (result.status !== 'feasible') {
    byId('treadle-reduction-status').textContent = result.status === 'infeasible'
      ? result.proof === 'one-treadle-per-distinct-lift-set'
        ? '当前稿有 ' + result.distinctPatterns + ' 种不同受动综片集合，超过 ' + result.maxTreadles + ' 踏且每梭只踩一踏的上限。'
        : result.proof === 'one-and-two-treadle-union-capacity'
          ? result.distinctPatterns + ' 种逐梭受动综片超过所限踏板在每梭最多两踏时的组合上界 ' + result.maximumEncodablePatterns + '。'
          : '完整有限踏板模式搜索结束：在最多 ' + result.maxTreadles + ' 踏、每梭最多两踏的组合中没有方案。'
      : '当前为未知，原因：' + (result.reason === 'treadle-pattern-limit' ? '踏板候选超过上限。'
        : result.reason === 'intersection-enumeration-budget' ? '枚举受动综片交集闭包达到计算预算。'
          : result.reason === 'pair-combination-limit' ? '候选踏板对的组合超过计算预算。'
            : result.proof === 'search-operation-limit' ? '逐项搜索操作达到计算预算。'
              : '有限搜索状态达到计算上限。') + '未知不代表不可行。';
    byId('treadle-tieup-rows').replaceChildren();
    byId('treadle-pick-rows').replaceChildren();
    return;
  }
  byId('treadle-reduction-status').textContent = '找到 ' + result.actualTreadles + ' 个新踏板（上限 '
    + result.maxTreadles + '），每梭最多同时踩 ' + result.maxPressed + ' 踏；'
    + result.distinctPatterns + ' 种原逐梭受动综片集合全部复现，穿综和 ' + state.model.cells.length
    + ' 个交点不变。' + (result.minimumProven ? ' 已在该 WIF 每梭最多 ' + result.maxPressed + ' 踏的有限模式域中证明踏板数最少。'
      : ' 找到可行方案，但本次有限搜索未证明踏板数最少'
        + (result.minimumSearchReason ? '（' + (result.minimumSearchReason === 'search-state-limit' ? '状态预算耗尽'
          : result.minimumSearchReason === 'search-operation-limit' ? '操作预算耗尽'
            : result.minimumSearchReason === 'pair-combination-limit' ? '踏板对上限'
              : result.minimumSearchReason === 'intersection-enumeration-budget' ? '踏板交集枚举上限'
                : result.minimumSearchReason === 'treadle-pattern-limit' ? '候选踏板模式上限'
                  : result.minimumSearchReason === 'WIF-no-op-treadle-required' ? '空梭由 WIF 无动作踏板占位规则保留'
                    : '搜索预算未知') + '）。' : '。'))
    + '这不验证物理机台动作或实织。';
  byId('treadle-tieup-rows').replaceChildren(...result.tieup.map((pick, index) => {
    const row = document.createElement('tr');
    for (const value of [index + 1, pick.join(', ') || '空系综']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    return row;
  }));
  byId('treadle-pick-rows').replaceChildren(...result.treadling.map((pick, index) => {
    const row = document.createElement('tr');
    for (const value of [index + 1, pick.join(' + ') || '不踩', state.model.effectiveLiftplan[index].join(', ') || '无受动综片']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    return row;
  }));
}

function tabbyActionValues(id, maximum, label) {
  const raw = byId(id).value.trim();
  if (!raw) throw new RangeError(label + '不能为空。');
  const values = raw.split(',').map(value => Number(value.trim()));
  if (values.some(value => !Number.isSafeInteger(value) || value < 1 || value > maximum)
    || new Set(values).size !== values.length) {
    throw new RangeError(label + '须为 1–' + maximum + ' 的不重复整数，使用逗号分隔。');
  }
  return values;
}

function tabbyPlanCurrent() {
  return state.tabby && state.tabby.source === state.source && state.tabby.revision === state.editRevision
    ? state.tabby : null;
}

function tabbyRule(plan) {
  const first = plan.order === 'second-first' ? 'B' : 'A';
  const before = plan.placement === 'before';
  const boundary = before ? '每组（' + plan.every + ' 个原稿梭）前' : '每满 ' + plan.every + ' 个原稿梭后';
  return (plan.options.cadence === 'alternating'
    ? '交替单梭：' + boundary + '补 1 梭，从 Tabby ' + first + ' 开始，A/B 逐组交替'
    : '每组一对：' + boundary + '补 2 梭，组内顺序 ' + first + ' → ' + (first === 'A' ? 'B' : 'A'))
    + (before ? '；首组与末尾不足一组也补' : '；从原稿梭开始，只在组间补入') + '，末梭后不插。';
}

function tabbyStructureAdvisory({validPlainWeave, nonAlternatingPairsA, nonAlternatingPairsB, sameStateEnds}) {
  const basis = '平纹结构检查：按当前穿综换算 A/B 动作的交点，';
  const scope = '只检查稿上交点，不验证实织布面。';
  if (validPlainWeave) return basis + '符合平纹交替。' + scope;
  const issues = [];
  for (const [label, pairs] of [['A', nonAlternatingPairsA], ['B', nonAlternatingPairsB]]) {
    if (pairs.length) issues.push(label + ' 梭有 ' + pairs.length + ' 对相邻经端同态（首处第 ' + pairs[0] + '–' + (pairs[0] + 1) + ' 经端）');
  }
  if (sameStateEnds.length) issues.push('A/B 在 ' + sameStateEnds.length + ' 根经端上同态（首处第 ' + sameStateEnds[0] + ' 经端）');
  return basis + '未构成平纹：' + issues.join('；') + '。仍可按这些动作扩展和导出。' + scope;
}

function tabbyRowSource(row) {
  return row.kind === 'pattern' ? '原稿第 ' + (row.sourceRow + 1) + ' 梭'
    : '新增 Tabby ' + (row.tabbyIndex === 0 ? 'A' : 'B');
}

function renderTabbyPlanner() {
  const panel = byId('tabby-panel');
  const loaded = Boolean(state.model);
  panel.hidden = !loaded;
  const idle = loaded && !state.busy && !state.pending;
  const kind = state.model?.mode === 'liftplan' ? 'shafts' : 'treadles';
  const label = kind === 'shafts' ? '受动综片' : '踏板';
  byId('tabby-action-kind').textContent = label;
  byId('tabby-action-kind-secondary').textContent = label;
  byId('tabby-action-first').setAttribute('aria-label', 'Tabby A ' + label + '编号');
  byId('tabby-action-second').setAttribute('aria-label', 'Tabby B ' + label + '编号');
  byId('tabby-action-first').placeholder = kind === 'shafts' ? '例如 1,3' : '例如 1';
  byId('tabby-action-second').placeholder = kind === 'shafts' ? '例如 2,4' : '例如 2';
  for (const id of ['tabby-every', 'tabby-placement', 'tabby-cadence', 'tabby-order', 'tabby-action-first', 'tabby-action-second', 'tabby-color-a', 'tabby-color-b']) {
    const control = byId(id);
    if (control) control.disabled = !idle;
  }
  byId('tabby-build').disabled = !idle;
  const plan = tabbyPlanCurrent();
  byId('tabby-result').hidden = !plan;
  byId('tabby-download-wif').disabled = !idle || !plan;
  byId('tabby-download-json').disabled = !idle || !plan;
  byId('tabby-download-html').disabled = !idle || !plan;
  byId('tabby-clear').disabled = !idle || !plan;
  if (!plan) return;
  byId('tabby-summary').textContent = '原稿 ' + plan.sourceRows + ' 梭，插入 ' + plan.insertedRows
    + ' 梭，扩展为 ' + plan.totalRows + ' 梭；F=' + plan.limit + ' 下有 ' + plan.analysis.violationCount
    + ' 个超长段，未改写当前 WIF。' + tabbyRule(plan);
  byId('tabby-structure').textContent = tabbyStructureAdvisory(plan.tabbyStructure);
  byId('tabby-preview-rows').replaceChildren(...plan.rows.map((row, index) => {
    const tr = document.createElement('tr');
    const values = [index + 1, tabbyRowSource(row),
      row.action.join(' + ') || '空动作', row.liftplan.join(' + ') || '无'];
    for (const value of values) { const td = document.createElement('td'); td.textContent = String(value); tr.append(td); }
    return tr;
  }));
}

async function buildTabbyPlan() {
  if (!state.model || state.busy || state.pending) return;
  const kind = state.model.mode === 'liftplan' ? 'shafts' : 'treadles';
  const maximum = kind === 'shafts' ? state.model.shafts : state.model.treadles;
  try {
    const every = Number(byId('tabby-every').value);
    if (!Number.isSafeInteger(every) || every < 1 || every > 64) throw new RangeError('补入间隔须为 1–64 个原稿梭。');
    const placement = byId('tabby-placement')?.value || 'after';
    if (placement !== 'before' && placement !== 'after') throw new RangeError('补入位置须为组前或组后。');
    const cadence = byId('tabby-cadence')?.value || 'pair';
    if (cadence !== 'alternating' && cadence !== 'pair') throw new RangeError('补入节奏须为交替单梭或每组一对。');
    const firstAction = tabbyActionValues('tabby-action-first', maximum, 'Tabby A ' + (kind === 'shafts' ? '综片' : '踏板'));
    const secondAction = tabbyActionValues('tabby-action-second', maximum, 'Tabby B ' + (kind === 'shafts' ? '综片' : '踏板'));
    if (JSON.stringify(firstAction) === JSON.stringify(secondAction)) throw new RangeError('Tabby A 与 Tabby B 不能是完全相同的动作。');
    const source = state.source; const revision = state.editRevision;
    const options = {every, placement, cadence, firstAction, secondAction, order: byId('tabby-order').value};
    const operation = begin('正在按明确的 tabby 梭序扩展并复扫全稿；当前稿不变…');
    try {
      const response = await request({type: 'tabby-plan', source, limit: state.limit, options}, operation);
      if (operation !== state.operation) return;
      if (!response.tabby || response.tabby.sourceRows !== state.model.rows) throw new Error('tabby 扩展结果与当前稿尺寸不一致。');
      state.tabby = {...response.tabby, source, revision, options}; render();
      say('tabby 扩展梭序已生成；当前 WIF 未改，可下载阅读单 JSON 或 HTML。');
    } catch (error) { finish(operation, error); return; }
    finish(operation);
  } catch (error) { say(error.message + ' 当前稿与已有结果保留。', true); }
}

function readTabbyColorId(id) {
  const raw = byId(id).value.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('tabby 颜色须是有效的正数 WIF 调色板 ID。');
  return value;
}

async function exportTabby() {
  const plan = tabbyPlanCurrent();
  if (!plan || state.busy || state.pending) return;
  let colorA; let colorB;
  try { colorA = readTabbyColorId('tabby-color-a'); colorB = readTabbyColorId('tabby-color-b'); }
  catch (error) { say(error.message + ' 当前稿和计划保留。', true); return; }
  if ((colorA === null) !== (colorB === null)) {
    say('要指定 tabby 纬纱颜色时，请同时填写 A 与 B 的 WIF 调色板 ID。', true);
    return;
  }
  const source = plan.source;
  const revision = plan.revision;
  const operation = begin('正在生成并完整重读扩展 WIF；原稿不改…');
  try {
    const response = await request({type: 'tabby-export', source, limit: plan.limit,
      options: {...plan.options, tabbyColorA: colorA, tabbyColorB: colorB}}, operation);
    if (operation !== state.operation) return;
    if (state.tabby !== plan || state.source !== source || state.editRevision !== revision) {
      throw new Error('扩展期间当前稿或 tabby 计划改变；丢弃旧导出。');
    }
    if (typeof response.tabbyWif?.source !== 'string' || !response.tabbyWif.source
      || response.tabbyWif.totalRows !== plan.totalRows) throw new Error('扩展 WIF 未通过完整交点和梭数复核。');
    sourceSize(response.tabbyWif.source);
    download(response.tabbyWif.source, 'text/plain;charset=utf-8', '-tabby-expanded.wif');
    say('已另存扩展稿 WIF · ' + plan.sourceRows + ' → ' + plan.totalRows + ' 梭；当前稿和工程不变。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function tabbyPlanRecord(plan) {
  return {format: 'everone-floatkeeper-tabby-plan', formatVersion: 1, sourceName: state.name,
    sourceRows: plan.sourceRows, totalRows: plan.totalRows, columns: plan.columns, shafts: plan.shafts,
    treadles: plan.treadles, risingShed: plan.risingShed, limit: plan.limit, every: plan.every,
    placement: plan.placement, cadence: plan.options.cadence, order: plan.order,
    actionKind: plan.actionKind, tabbyActions: plan.tabbyActions, tabbyStructure: plan.tabbyStructure,
    rows: plan.rows, cells: plan.cells, analysis: plan.analysis};
}

function tabbyHtml(plan) {
  const escape = value => String(value).replace(/[&<>"']/gu, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
  const actionLabel = plan.actionKind === 'shafts' ? '受动综片' : '踏板';
  const rows = plan.rows.map((row, index) => '<tr><th scope="row">' + (index + 1) + '</th><td>'
    + escape(tabbyRowSource(row))
    + '</td><td>' + escape(row.action.join(' + ') || '空动作') + '</td><td>'
    + escape(row.liftplan.join(' + ') || '无') + '</td></tr>').join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"
    + '<title>补纬 · Tabby 扩展梭序</title><style>body{font:14px system-ui,sans-serif;color:#24332c;margin:2rem;line-height:1.5}h1{font:600 1.8rem Georgia,serif}table{border-collapse:collapse;width:100%;max-width:70rem}th,td{border-bottom:1px solid #ccd5ce;padding:.45rem;text-align:left}thead{background:#edf1eb}small{color:#5c6b62}</style></head><body><main>'
    + '<h1>补纬 · Tabby 扩展梭序</h1><p>来源：' + escape(state.name) + ' · 原稿 ' + plan.sourceRows + ' 梭 → 扩展 ' + plan.totalRows + ' 梭 · F=' + plan.limit + '</p>'
    + '<p>' + escape(tabbyRule(plan)) + '这是根据用户明确动作生成的阅读计划，不改写原 WIF，也不证明材料、机台或实织结果。</p>'
    + '<p>' + escape(tabbyStructureAdvisory(plan.tabbyStructure)) + '</p>'
    + '<p><strong>全稿复扫：</strong>经向最长 ' + plan.analysis.longestWarp + ' 格 · 纬向最长 ' + plan.analysis.longestWeft + ' 格 · 超长段 ' + plan.analysis.violationCount + '</p>'
    + '<table><thead><tr><th>扩展梭</th><th>来源</th><th>' + actionLabel + '</th><th>受动综片</th></tr></thead><tbody>' + rows + '</tbody></table></main></body></html>';
}


async function reduceTreadles() {
  if (state.busy || state.pending || !state.model) return;
  const maxTreadles = Number(byId('treadle-limit').value);
  const maxPressed = Number(byId('treadle-press-limit').value);
  if (!Number.isSafeInteger(maxTreadles) || maxTreadles < 1 || maxTreadles > 64
    || ![1, 2].includes(maxPressed)) {
    say('请设置 1–64 踏，以及每梭最多同时踩 1 或 2 踏。', true);
    return;
  }
  const input = state.source;
  const operation = begin('正在搜索原受动综片的踏板配置并重解析 WIF；当前稿不变，可取消…');
  try {
    const response = await request({type: 'reduce-treadles', source: input, maxTreadles, maxPressed}, operation);
    if (operation !== state.operation) return;
    const result = response.treadleReduction;
    if (!result || !['feasible', 'infeasible', 'unknown'].includes(result.status)
      || result.maxTreadles !== maxTreadles || result.maxPressed !== maxPressed) {
      throw new Error('踏板配置结果不完整，当前稿不变。');
    }
    if (result.status === 'feasible') {
      sourceSize(result.source);
      if (!Array.isArray(result.tieup) || result.tieup.length < 1 || result.tieup.length > maxTreadles
        || !Array.isArray(result.treadling) || result.treadling.length !== state.model.rows
        || result.columns !== state.model.columns || result.rows !== state.model.rows
        || result.shaftCount !== state.model.shafts || result.risingShed !== state.model.risingShed
        || result.treadling.some(pick => !Array.isArray(pick) || pick.length > maxPressed)) {
        throw new Error('踏板配置未通过界面结构复核，当前稿不变。');
      }
      if (state.source !== input) throw new Error('计算期间来源稿改变，已丢弃旧踏板配置。');
    }
    state.treadleReduction = result;
    render();
    say(result.status === 'feasible' ? '踏板配置已完成，当前稿未改。请先核对完整逐梭表，再下载独立 WIF。'
      : result.status === 'infeasible' ? '当前声明上限内没有踏板配置；当前稿未改。' : '本次搜索超过计算预算，结果为未知；当前稿未改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function downloadTreadleReduction() {
  const result = state.treadleReduction;
  if (!result || result.status !== 'feasible' || state.busy || state.pending) return;
  download(result.source, 'text/plain;charset=utf-8', '-treadle-reduced.wif');
  say('已下载独立踏板配置 WIF；当前稿与工程未替换。请在目标软件核对踏板编号、同时踩踏动作与实际设备后再决定使用。');
}

async function downloadTreadlePickSheet(packaged = false, fromDelivery = false) {
  const delivery = fromDelivery ? state.treadleDelivery : null;
  if (fromDelivery && (!delivery || delivery.source !== state.source)) return;
  const result = delivery ? {...delivery.snapshot, ...delivery.record, status: 'feasible',
    source: delivery.source, shaftCount: delivery.snapshot.shafts} : state.treadleReduction;
  if (!result || result.status !== 'feasible' || state.busy || state.pending) return;
  const operation = begin('正在生成与这份踏板 WIF 配套的织机旁打印单；当前稿不变…');
  try {
    const {sheet} = await request({type: 'treadle-sheet', source: result.source,
      configuration: {maxTreadles: result.maxTreadles, maxPressed: result.maxPressed}, limit: state.limit}, operation);
    if (operation !== state.operation) return;
    if ((delivery ? state.treadleDelivery !== delivery || delivery.source !== state.source
      : state.treadleReduction !== result) || typeof sheet?.html !== 'string'
      || sheet.columns !== result.columns || sheet.rows !== result.rows || sheet.shafts !== result.shaftCount
      || sheet.treadles !== result.actualTreadles || sheet.maxTreadles !== result.maxTreadles
      || sheet.maxPressed !== result.maxPressed || sheet.risingShed !== result.risingShed
      || sheet.tieup.length !== result.tieup.length || sheet.treadling.length !== result.treadling.length
      || sheet.picks.some((pick, row) => pick.length !== state.model.effectiveLiftplan[row].length
        || pick.some(shaft => !state.model.effectiveLiftplan[row].includes(shaft)))) {
      throw new Error('打印阅读单与踏板方案未能逐项对齐；未下载。');
    }
    if (packaged) {
      const record = delivery ? delivery.record : (await request({type: 'create-treadle-record',
        sourceWif: state.source, generatedWif: result.source, maxTreadles: result.maxTreadles,
        maxPressed: result.maxPressed}, operation)).record;
      if (operation !== state.operation) return;
      if (!record) throw new Error('未能生成与这份 WIF 对齐的踏板配置记录；未下载。');
      const archive = await createHandoffPackage({currentWif: result.source, sheetHtml: sheet.html,
        shaftOrder: null, risingShed: sheet.risingShed, floatLimit: state.limit, treadlePlan: record});
      if (operation !== state.operation) return;
      download(archive, 'application/zip', '-treadle-handoff.zip');
    } else {
      download(sheet.html, 'text/html;charset=utf-8', '-treadle-pick-sheet.html');
    }
    say(packaged ? '已打包同一份踏板 WIF、织机旁阅读单与 SHA-256 清单；附带配置上限及原稿／生成稿 SHA-256，可重新打开配置交付。当前稿、工程及撤销历史未改；不验证硬件。'
      : '已下载与当前踏板配置同稿的逐梭阅读单；当前稿、工程及撤销历史未改。单页说明不验证实际踏板硬件。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

let renderedTreadleDelivery = null;
function renderTreadleDelivery() {
  const delivery = state.treadleDelivery;
  byId('treadle-delivery').hidden = !delivery;
  if (!delivery) { renderedTreadleDelivery = null; return; }
  const current = delivery.source === state.source;
  const idle = current && !state.busy && !state.pending;
  for (const id of ['verify-treadle-source-file', 'download-delivery-sheet', 'download-delivery-package']) {
    byId(id).disabled = !idle;
  }
  byId('verify-treadle-source-label').setAttribute('aria-disabled', String(!idle));
  byId('treadle-delivery-tables').hidden = !current;
  const record = delivery.record;
  byId('treadle-delivery-summary').textContent = current
    ? '已恢复 ' + record.actualTreadles + ' 踏配置 · 声明上限 ' + record.maxTreadles + ' 踏 · 每梭最多同时踩 '
      + record.maxPressed + ' 踏。完整 WIF 已重解析，每梭动作与这些上限一致；没有重新求解或声称踏板数最少。'
    : '当前 WIF 已改变，这份交付记录不再描述当前稿；已停用原稿核对和配置交付下载。撤销回到完全相同的 WIF，或重新打开原 ZIP 后才能使用。';
  const verification = delivery.verification;
  byId('treadle-delivery-verification').textContent = !current ? '记录仅保留作参考，不能据此核对改稿。'
    : delivery.notice || (verification ? '原稿核对通过：两份文件 SHA-256 均与记录相符；'
      + verification.crossings + ' 个交点、完整穿综、综号、升沉方向及每梭实际受动综片全部相同。'
      : delivery.baselineVerified ? '工程保存的生成 WIF 已与 generatedWifSha256 精确核对，且完整动作上限通过；ZIP 未保存压缩前 WIF，尚未证明配置前后组织等价。'
        : '配置前原稿尚未核对：ZIP 只含原稿指纹，不含原稿本身。字节校验与动作上限复核不能单独证明改编前后等价。');
  byId('treadle-delivery-verification').dataset.tone = current && delivery.error ? 'error' : 'normal';
  if (renderedTreadleDelivery === delivery) return;
  renderedTreadleDelivery = delivery;
  byId('treadle-source-hash').textContent = record.sourceWifSha256;
  byId('treadle-generated-hash').textContent = record.generatedWifSha256;
  const snapshot = delivery.snapshot;
  function tableRows(id, entries) {
    byId(id).replaceChildren(...entries.map(values => {
      const row = document.createElement('tr');
      for (const value of values) {
        const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
      }
      return row;
    }));
  }
  tableRows('delivery-tieup-rows', snapshot.tieup.map((pick, index) => [index + 1, pick.join(', ') || '空系综']));
  tableRows('delivery-pick-rows', snapshot.treadling.map((pick, index) => [index + 1,
    pick.join(' + ') || '不踩', snapshot.picks[index].join(', ') || '无受动综片']));
}

async function verifyTreadleSourceFile(file) {
  const delivery = state.treadleDelivery;
  if (!file || state.busy || state.pending || !delivery || delivery.source !== state.source) return;
  delivery.verification = null; delivery.error = false; delivery.notice = '正在核对配置前原稿；不会替换当前稿…';
  const operation = begin('正在本机核对配置前原稿的指纹、穿综、逐梭受动综片和完整交点…');
  treadleSourceOperation = operation;
  try {
    if (file.size > MAX_BYTES) throw new RangeError('配置前原稿超过 8 MiB。');
    const bytes = await file.arrayBuffer();
    if (operation !== state.operation) return;
    if (bytes.byteLength > MAX_BYTES) throw new RangeError('配置前原稿超过 8 MiB。');
    const sourceWif = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    const {verification} = await request({type: 'verify-treadle-source', sourceWif,
      currentWif: delivery.source, record: delivery.record}, operation);
    if (operation !== state.operation) return;
    if (state.treadleDelivery !== delivery || state.source !== delivery.source || !verification?.verified) {
      throw new Error('当前稿或配置记录已改变，本次原稿核对无效。');
    }
    const changed = delivery.sourceWif !== sourceWif;
    delivery.verification = verification; delivery.sourceWif = sourceWif; delivery.baselineVerified = true; delivery.notice = '';
    if (changed) markProjectEdited();
    say('配置前原稿与生成稿指纹和完整组织核对通过。保存完整工程 JSON / ZIP 会一并保存这份原稿以便离线重核；它不验证作者身份、织机或实织。');
  } catch (error) {
    if (operation === state.operation) {
      delivery.error = true; delivery.notice = '未通过原稿核对：' + error.message + ' 当前稿未改。';
    }
    if (treadleSourceOperation === operation) treadleSourceOperation = null;
    finish(operation, error); return;
  }
  if (treadleSourceOperation === operation) treadleSourceOperation = null;
  finish(operation);
}

function renderSequenceBudget() {
  const input = byId('sequence-budget');
  try {
    const budget = readSequenceBudget();
    input.setAttribute('aria-invalid', 'false');
    byId('sequence-budget-status').textContent = budget === null ? '未设置改格上限。'
      : '整段提综这一次最多净改 ' + budget + ' / ' + state.model.cells.length + ' 格。0 格只保留本次当前稿。';
    return true;
  } catch (error) {
    input.setAttribute('aria-invalid', 'true');
    byId('sequence-budget-status').textContent = error.message;
    return false;
  }
}

function sequenceBudgetState() {
  const budget = readSequenceBudget();
  return budget === null ? {} : {maxChangedCells: budget};
}

function readProfileChangedCellBudget() {
  if (!state.model || state.model.mode === 'liftplan') return null;
  const input = byId('profile-max-changed-cells');
  const raw = input.value.trim();
  if (input.validity?.badInput) throw new RangeError('请输入完整的交点数量，或清空以取消四类求解上限。');
  if (!raw) return null;
  const value = Number(raw);
  if (!/^[0-9]+$/u.test(raw) || !Number.isSafeInteger(value) || value < 0 || value > state.model.cells.length) {
    throw new RangeError('四类求解的改格上限须为 0–' + state.model.cells.length + ' 的整数；留空才是不设上限。');
  }
  return value;
}

function renderProfileChangedCellBudget() {
  const input = byId('profile-max-changed-cells');
  try {
    const budget = readProfileChangedCellBudget();
    input.setAttribute('aria-invalid', 'false');
    byId('profile-budget-status').textContent = budget === null ? '未设置改格上限。'
      : '四类严格求解最多净改 ' + budget + ' / ' + state.model.cells.length + ' 个交点；超过精确最低改格数时不生成候选。';
    return true;
  } catch (error) {
    input.setAttribute('aria-invalid', 'true');
    byId('profile-budget-status').textContent = error.message;
    return false;
  }
}

function sequenceProfileBudgetState() {
  if (state.model?.mode === 'liftplan') return sequenceBudgetState();
  const budget = readProfileChangedCellBudget();
  return budget === null ? {} : {maxChangedCells: budget};
}

function sequenceDomainState() {
  return state.sequenceActionDomain === DEFAULT_SEQUENCE_DOMAIN ? {} : {sequenceActionDomain: state.sequenceActionDomain};
}

function validateSequenceTradeoffs(candidate) {
  const evidence = candidate.sequence;
  if (!evidence?.budgetConstrained) return;
  const points = evidence.tradeoffs;
  if (!Array.isArray(points) || !points.length || points.length > state.model.cells.length + 1
    || points[0].changedCells !== 0 || points[0].minimumPenalty !== candidate.beforePenalty) {
    throw new Error('预算取舍记录缺失或与输入稿不符，保留当前稿。');
  }
  let previousEdits = -1; let previousPenalty = Infinity;
  for (const point of points) {
    if (!Number.isSafeInteger(point.changedCells) || point.changedCells <= previousEdits
      || point.changedCells > evidence.maxChangedCells || !Number.isSafeInteger(point.minimumPenalty)
      || point.minimumPenalty < 0 || point.minimumPenalty >= previousPenalty) {
      throw new Error('预算取舍断点不是完整递增改格／递减罚分记录，保留当前稿。');
    }
    previousEdits = point.changedCells; previousPenalty = point.minimumPenalty;
  }
  if (previousEdits !== evidence.minimumChangedCells || previousPenalty !== evidence.minimumPenalty) {
    throw new Error('预算取舍终点与重建候选不一致，保留当前稿。');
  }
}

function renderSequenceTradeoff() {
  const evidence = state.candidate?.sequence;
  const visible = Boolean(evidence?.budgetConstrained && evidence.tradeoffs?.length);
  byId('sequence-tradeoff').hidden = !visible;
  if (!visible) { sequenceTradeoff.evidence = null; return; }
  if (sequenceTradeoff.evidence !== evidence) {
    sequenceTradeoff.evidence = evidence; sequenceTradeoff.index = evidence.tradeoffs.length - 1;
  }
  const points = evidence.tradeoffs; const index = sequenceTradeoff.index; const point = points[index];
  const lastCap = points[index + 1] ? points[index + 1].changedCells - 1 : evidence.maxChangedCells;
  const choice = byId('sequence-tradeoff-choice');
  choice.max = points.length - 1; choice.value = index;
  choice.disabled = state.busy || Boolean(state.pending) || points.length === 1;
  choice.setAttribute('aria-valuetext', '最多改 ' + point.changedCells + ' 格，最低罚分 ' + point.minimumPenalty);
  byId('sequence-tradeoff-position').textContent = (index + 1) + ' / ' + points.length;
  byId('sequence-tradeoff-summary').textContent = '一次计算完整覆盖 0–' + evidence.maxChangedCells
    + ' 格上限，共 ' + points.length + ' 个断点。横轴为相对本次输入的改格上限，纵轴为最低剩余罚分；橙色为正在查看的断点。';
  byId('sequence-tradeoff-readout').textContent = '最多改 ' + point.changedCells
    + (lastCap > point.changedCells ? '–' + lastCap : '') + ' 格：最低罚分 ' + point.minimumPenalty
    + '，比输入少 ' + (points[0].minimumPenalty - point.minimumPenalty) + '；达到此值最少需改 '
    + point.changedCells + ' 格。' + (index === points.length - 1
      ? '上方候选就是这个终点。' : '上方仍是原预算的终点候选，不是这个断点的图样。');
  byId('sequence-tradeoff-previous').disabled = state.busy || Boolean(state.pending) || index === 0;
  byId('sequence-tradeoff-next').disabled = state.busy || Boolean(state.pending) || index === points.length - 1;
  byId('sequence-tradeoff-use').disabled = state.busy || Boolean(state.pending)
    || point.changedCells === state.maxChangedCells;
}

function renderCandidateProfile(profile) {
  const table = byId('candidate-profile');
  const rows = byId('candidate-profile-rows');
  table.hidden = !profile;
  rows.replaceChildren();
  if (!profile) return;
  for (const [key, label] of [['warpFace', '经面'], ['warpBack', '经背'],
    ['weftFace', '纬面'], ['weftBack', '纬背']]) {
    const row = document.createElement('tr');
    for (const value of [label, profile.limits[key], profile.before.longest[key] + ' → ' + profile.after.longest[key],
      profile.before.counts[key] + ' → ' + profile.after.counts[key] + ' 段']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    rows.append(row);
  }
}

function drawSequenceTradeoff() {
  if (byId('sequence-tradeoff').hidden || !sequenceTradeoff.evidence) return;
  const evidence = sequenceTradeoff.evidence; const points = evidence.tradeoffs;
  const canvas = byId('sequence-tradeoff-chart');
  const width = Math.max(240, canvas.getBoundingClientRect().width); const height = 180;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d'); context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const plotWidth = width - 72; const plotHeight = height - 56;
  const maxPenalty = Math.max(1, points[0].minimumPenalty); const maxEdits = Math.max(1, evidence.maxChangedCells);
  const horizontal = edits => 52 + edits / maxEdits * plotWidth;
  const vertical = penalty => 20 + (maxPenalty - penalty) / maxPenalty * plotHeight;
  context.strokeStyle = '#bac5b4'; context.lineWidth = 1; context.beginPath();
  context.moveTo(52, 16); context.lineTo(52, height - 30); context.lineTo(width - 16, height - 30); context.stroke();
  context.fillStyle = '#566255'; context.font = '11px system-ui'; context.textAlign = 'right';
  context.fillText(String(points[0].minimumPenalty), 45, 23); context.fillText('0', 45, height - 33);
  context.textAlign = 'left'; context.fillText('0 格', 52, height - 10);
  context.textAlign = 'right'; context.fillText(evidence.maxChangedCells + ' 格', width - 18, height - 10);
  context.beginPath(); context.moveTo(horizontal(0), vertical(points[0].minimumPenalty));
  for (let index = 1; index < points.length; index += 1) {
    context.lineTo(horizontal(points[index].changedCells), vertical(points[index - 1].minimumPenalty));
    context.lineTo(horizontal(points[index].changedCells), vertical(points[index].minimumPenalty));
  }
  context.lineTo(horizontal(evidence.maxChangedCells), vertical(points.at(-1).minimumPenalty));
  context.strokeStyle = '#285a45'; context.lineWidth = 2; context.stroke();
  const selected = points[sequenceTradeoff.index];
  context.fillStyle = '#a96317'; context.fillRect(horizontal(selected.changedCells) - 4, vertical(selected.minimumPenalty) - 4, 8, 8);
}

function repairRoundChoice() {
  const history = state.candidate?.iterative;
  const choice = byId('repair-round-choice');
  const checkpoint = history?.checkpoints?.[Number(choice.value)];
  const enabled = Boolean(checkpoint) && !state.busy && !state.pending;
  choice.disabled = !enabled;
  byId('preview-repair-round').disabled = !enabled || checkpoint.round === history.selectedRound;
  if (!checkpoint) { byId('repair-round-summary').textContent = ''; return; }
  const selected = checkpoint.round === history.selectedRound;
  byId('repair-round-summary').textContent = (selected ? '当前预览：' : '尚未预览：')
    + (checkpoint.round ? '第 ' + checkpoint.round + ' 轮' : '本次输入稿（第 0 轮）')
    + ' · 净改 ' + checkpoint.changedPicks + ' 梭 / ' + checkpoint.changedCells + ' 格 · 剩余罚分 '
    + checkpoint.penalty + '。' + (selected ? '当前已采用稿未改变。' : '点击预览后才替换候选；当前候选未改变。');
}

function renderRepairTradeoff(history) {
  byId('repair-tradeoff').hidden = !history?.checkpoints?.length;
  if (!history?.checkpoints?.length) return;
  const choice = byId('repair-round-choice');
  const points = byId('tradeoff-points');
  choice.replaceChildren(); points.replaceChildren();
  const maxEdits = Math.max(1, ...history.checkpoints.map(checkpoint => checkpoint.changedCells));
  const maxPenalty = Math.max(1, ...history.trajectory);
  byId('tradeoff-edits-max').textContent = String(maxEdits);
  byId('tradeoff-penalty-max').textContent = String(maxPenalty);
  for (const checkpoint of history.checkpoints) {
    const option = document.createElement('option');
    option.value = String(checkpoint.round);
    option.textContent = (checkpoint.round ? '第 ' + checkpoint.round + ' 轮' : '输入稿')
      + ' · ' + checkpoint.changedCells + ' 改格 · ' + checkpoint.penalty + ' 罚分';
    choice.append(option);
    const point = document.createElement('span');
    point.style.left = checkpoint.changedCells / maxEdits * 100 + '%';
    point.style.bottom = checkpoint.penalty / maxPenalty * 100 + '%';
    point.dataset.selected = String(checkpoint.round === history.selectedRound);
    points.append(point);
  }
  choice.value = String(history.selectedRound);
  repairRoundChoice();
}

function candidateUI() {
  const candidate = state.candidate; byId('candidate-panel').hidden = !candidate;
  byId('candidate-pattern').hidden = !candidate?.model;
  byId('sequence-evidence').hidden = !candidate?.sequence?.complete;
  byId('iterative-result').hidden = !candidate?.iterative;
  byId('iterative-guard-warning').hidden = !candidate?.iterative?.plainWeaveGuard
    || candidate.iterative.selectedRound !== candidate.iterative.rounds;
  renderRepairTradeoff(candidate?.iterative);
  renderSequenceTradeoff();
  renderCandidateProfile(candidate?.sequence?.profile ?? candidate?.floatProfile);
  byId('candidate-plain-warning').hidden = true;
  renderFloatChanges('candidate', candidate?.comparison);
  byId('violation-legend').hidden = !state.overlays;
  byId('change-legend').hidden = !state.overlays || !state.preview || !candidate?.model;
  renderCandidateChanges(candidate?.model && typeof candidate.source === 'string' && candidate.status !== 'liftplan-only' ? candidate : null);
  if (!candidate) return;
  if (candidate.status === 'liftplan-only' || !candidate.model || typeof candidate.source !== 'string') {
    byId('candidate-summary').textContent = '仅 LIFTPLAN：只读诊断，不生成可采用的踏法候选。';
    byId('candidate-details').textContent = '原稿下载仍可使用；当前来源没有被改写。'; return;
  }
  byId('candidate-pattern').textContent = structurePatternLabel(state.model, candidate.model);
  const comparison = candidate.comparison;
  const becamePlainWeave = candidate.model.columns > 1 && candidate.model.rows > 1
    && candidate.analysis.longestWarp === 1 && candidate.analysis.longestWeft === 1
    && (state.analysis.longestWarp > 1 || state.analysis.longestWeft > 1);
  const candidatePeriod = candidate.sequence && shortPickCycle(candidate.model);
  const lostPickCycle = candidatePeriod && candidate.sequence && !shortPickCycle(state.model);
  const warning = byId('candidate-plain-warning');
  warning.hidden = !becamePlainWeave && !lostPickCycle;
  if (becamePlainWeave) {
    warning.textContent = '注意：这份候选的经纬两向最长都只有 1 格，整稿已变为平纹交织。浮长归零不代表保住原设计；蕾丝、斜纹等原组织可能被抹掉。若需要保留原花纹，请不要直接采用，先切回当前稿并保护相应花块再修补。';
  } else if (lostPickCycle) {
    warning.textContent = '图样变化预警：候选的二值逐梭图按 ' + candidatePeriod + ' 梭重复；输入稿不符合这类短循环。严格浮长可行与改格最少不代表保留斜纹、花梭等长程组织。先对照候选图样；不符合设计意图时不要采用，可保护需要保留的区域后重算。';
  }
  const changedRows = candidate.status === 'manual' ? candidate.changes.length
    : comparison?.changedRowCount ?? new Set(candidate.changes.map((change) => change.row)).size;
  const changedCells = comparison?.changedCellCount;
  const profile = candidate.floatProfile;
  byId('candidate-summary').textContent = '已改 ' + changedRows + ' 梭、改 ' + (changedCells ?? '—') + ' 格、剩余 ' + candidate.analysis.violationCount + ' 段。' + assessment(candidate.analysis)
    + (profile ? ' 四类上限另计：' + profile.before.violationCount + ' → ' + profile.after.violationCount + ' 段超限。' : '');
    const method = candidate.repeat ? '已把第 ' + (candidate.repeat.sourcePick + 1) + ' 梭动作同步到周期 ' + candidate.repeat.period
      + ' 梭的 ' + candidate.repeat.copyCount + ' 个完整副本；每个副本的原动作已先核对一致。不是自动发现周期。'
      : candidate.target ? spanLabel(candidate.target.span) + '，这段最长剩余 ' + candidate.target.remaining
    + ' 格；只改一梭，不代表其他浮线达标。'
    : candidate.sequence ? '已完整求解当前有限行模式序列：'
      + (candidate.sequence.profile ? '按四类独立严格上限、先检查零罚分可行再最少改格。'
        : (candidate.sequence.budgetConstrained ? '限制最多改 ' + candidate.sequence.maxChangedCells + ' 格；' : '')
      + '先最小全稿罚分，再最少改格。')
      + (candidate.sequence.mode === 'liftplan'
        ? candidate.sequence.domain === 'per-pick-original-shaft-subsets' ? '每梭精确枚举原有综片的任意 XOR 子集；不是重新穿综或物理机台最优。'
          : '每梭最多增／删一片综；不是任意提综集合的最优。'
        : '不是所有系综动作或织造方案的最优。')
      : candidate.iterative ? '多轮贪心修补，同一梭可在后续轮再改。不是最优证明；更少改格的方案可能存在。'
        : candidate.status === 'imported-review' ? '外部候选已由两份完整 WIF 重新计算动作、改格、浮长、保护与结构指纹；未恢复发送者的搜索或最优性结论。'
          : candidate.status === 'manual' ? '手工逐梭预览，可使罚分上升。'
            : candidate.status === 'tieup-manual' ? '你为一个空系综踏板明确填写了综片；这不是根据花纹推导出的答案。受影响梭和交点均已通过完整 WIF 重算。'
              : candidate.status === 'selected-candidate' ? '按人工选择复扫全部交点；不继承原候选的最优性、严格上限或求解记录。'
                : candidate.status === 'handoff-picks' ? '仅复制所选 CAD 回导梭的动作，保留当前稿的颜色和其他来源内容。浮长检查的是这份组合，不是整份回导结果。'
                : '这是有限局部搜索，不是最优证明。';
  byId('candidate-details').textContent = '当前稿 ' + state.analysis.violationCount + ' 段 → 候选 ' + candidate.analysis.violationCount + ' 段；超限罚分 '
    + candidate.beforePenalty + ' → ' + candidate.afterPenalty + '。' + method
    + (state.overlays ? '改格叠加橙色标注。' : '已隐藏浮长与改格标注，显示未叠加配色。')
    + (candidate.changes.length ? '可先另存未采用候选或审阅包；采用后才替换当前稿。' : '没有产生逐梭动作改动，不提供采用。');
  if (candidate.iterative) {
    const result = candidate.iterative;
    const reasons = {'penalty-zero': '本次全稿非周期浮长已在上限内',
      'local-minimum': '单步邻域没有继续降低罚分的动作，不表示其他修法无解',
      'round-limit': '已到所选轮数，未搜索完其他修法',
      'candidate-budget': '已到计算预算，保留已完成轮次的候选',
      'plain-weave-guard': '下一步会让两向最大浮长都降至 1；默认保留本次最后一个非平纹稿',
      'no-editable-picks': '没有未保护的可改梭'};
    byId('iterative-stop').textContent = (result.selectedRound === result.rounds
      ? '完成 ' + result.rounds + ' 轮 · '
      : '已回看第 ' + result.selectedRound + ' 轮（总搜索 ' + result.rounds + ' 轮）· ')
      + (reasons[result.stopReason] ?? '本次有界搜索已停止：' + result.stopReason) + '。';
    byId('iterative-penalty').textContent = candidate.beforePenalty + ' → ' + candidate.afterPenalty;
    const chart = byId('iterative-trajectory'); chart.replaceChildren();
    const maximum = Math.max(1, ...result.trajectory);
    result.trajectory.forEach((penalty, round) => {
      const bar = document.createElement('li');
      bar.style.height = Math.max(2, penalty / maximum * 100) + '%';
      bar.setAttribute('aria-label', (round ? '第 ' + round + ' 轮' : '输入稿') + '：罚分 ' + penalty);
      bar.title = (round ? '第 ' + round + ' 轮' : '输入稿') + ' · ' + penalty;
      bar.dataset.selected = String(round === result.selectedRound);
      chart.append(bar);
    });
    byId('iterative-counts').textContent = '从左到右为输入稿和每个已完成轮次的真实罚分，橙色为当前预览轮次。'
      + result.candidateEvaluations.toLocaleString('zh-CN') + ' 次计入预算的候选探查；净改 '
      + changedRows + ' 梭、' + changedCells + ' 格（相对本次输入）。花块外的样式与纱线特性不在优化目标内。';
  }
  if (candidate.sequence) {
    const result = candidate.sequence;
    const alreadyMeetsLimit = result.method === 'zero-window-pruned-dp' && result.patternCount === 0;
    byId('sequence-evidence-title').textContent = result.profile ? '四类上限 · 严格有限动作域'
      : alreadyMeetsLimit ? '原稿已达标，无需改格' : '这次搜索，走完了有限动作域';
    byId('sequence-minimum').textContent = result.minimumPenalty;
    byId('sequence-edits').textContent = result.minimumChangedCells;
    byId('sequence-evidence').dataset.feasible = String(result.minimumPenalty === 0);
    byId('sequence-conclusion').textContent = result.profile
      ? '经面、经背、纬面、纬背四类连续段均未超过各自上限；候选在这份当前稿、明确动作域、可改梭范围与保护内达到'
        + (result.profile.preservedPickPeriod ? '所保留循环约束下的改格最少。' : '改格最少。')
      : result.minimumPenalty === 0
      ? '在下面明确的动作域与保护约束内，可以满足 F=' + state.limit + '；此候选达到最低罚分 0，并在达到 0 的序列中改格最少。'
      : '最低罚分仍为 ' + result.minimumPenalty + '：在下面明确的动作域、首末梭范围和保护约束内，不存在全部浮长达到 F='
        + state.limit + ' 的序列。改变约束可能改变结论；不表示织稿在其他方法下不可修。';
    if (result.budgetConstrained) byId('sequence-conclusion').textContent = '加上相对本次输入最多改 '
      + result.maxChangedCells + ' 个交点的硬约束后：' + byId('sequence-conclusion').textContent;
    byId('sequence-scope').textContent = '本次以载入的当前稿计算改格；第 ' + (result.startPick + 1) + '–' + (result.endPick + 1)
      + ' 梭可变，区外固定。' + (result.profile ? '四类独立严格上限下，按交点数求精确最小改动；'
        : alreadyMeetsLimit
        ? '原稿的经向与纬向均未超限；零格已是最小改动，无需枚举其他路径。'
        : result.patternCount + ' 种二值行模式，'
      + (result.boundCertified ? result.certifiedBudgets.toLocaleString('zh-CN') + ' 个逐改格预算上下界闭合，'
        : result.states.toLocaleString('zh-CN') + (result.mode === 'liftplan' ? ' 个峰值可达状态，' : ' 个记忆状态，'))
      + '实际评估 ' + result.evaluated.toLocaleString('zh-CN') + ' 次转移。')
      + (result.budgetConstrained ? (result.boundCertified
        ? '单综分离窗下界与完整原动作域乐观上界逐个改格预算相等。'
        : '峰值 ' + result.labels.toLocaleString('zh-CN') + ' 个非支配标签；') + '净改 '
        + result.minimumChangedCells + ' / 上限 ' + result.maxChangedCells + ' 格。' : '')
      + (result.profile ? result.profile.preservedPickPeriod
        ? '严格保留输入稿 ' + result.profile.preservedPickPeriod + ' 梭二值循环；在该约束内最少改格，不推断图样审美。'
        : '目标是最少改格，不是罚分。'
        : '罚分为两向超限总超出量，不是段数或物理长度。');
    byId('sequence-domain').textContent = result.profile
      ? '逐梭保持原提综动作或 XOR 切换原有综片；完整 DP 同时检查四类经／纬正反面窗口。结果只对当前二值上限、单一 LIFTPLAN、有界动作域、范围和保护精确；不改变穿综，不换算纱线物性或物理长度。'
      : result.mode === 'liftplan'
      ? result.domain === 'per-pick-original-shaft-subsets'
        ? '本次原生提综域：每个可改梭保持本次输入动作，或 XOR 切换原有综片的任意子集。保护交点按多综穿综的实际 OR 关系冻结；相同二值行合并。没有改穿综、升沉方向或创造踏板；不声称重新穿综、物理机台或花块样式最优。'
        : '本次原生提综域：每个可改梭保持本次输入动作，或只增／删一片原编号综。保护交点按多综穿综的实际 OR 关系冻结。相同二值行合并，未改行保留原动作。没有改穿综、升沉方向或创造踏板；不是任意综片子集的最优，也不约束花块外样式。'
      : '动作域只含当前 WIF 各单踏板与已用踏板组合，不包含所有踏板子集、新系综或穿综改变。同一二值行可用多个动作表达时，未改行保持原动作，改行使用确定的原编号表达。不是织机或材料证明。';
    if (result.profile && result.mode !== 'liftplan') byId('sequence-domain').textContent =
      '逐梭只在原 WIF 的单踏板与已用踏板组合中选择，保留 TIEUP 和 THREADING；完整 DP 同时检查四类经／纬正反面窗口。结果只对本机稿、原踏板域、范围和保护精确，不增加踏板或修改系综。';
  }
}

function canSelectCandidatePicks(candidate) {
  return Boolean(candidate?.model && candidate.source && candidate.changes.length >= 2
    && candidate.status !== 'imported-review' && candidate.status !== 'handoff-picks'
    && !candidate.structuralPickChange && !candidate.tieupChanges?.length
    && !candidate.sequence?.profile
    && candidate.model.mode === state.model?.mode
    && candidate.model.rows === state.model.rows && candidate.model.columns === state.model.columns
    && candidate.changes.every(change => change.changedCells > 0));
}

function hasUnappliedCandidatePicks() {
  return Boolean(candidatePicks.full && state.candidate === candidatePicks.full
    && candidatePicks.rows.size !== candidatePicks.full.changes.length);
}

function candidatePickControls(idle) {
  const {full, partial, rows} = candidatePicks;
  const showingPartial = Boolean(partial && state.candidate === partial);
  const available = Boolean(full && (state.candidate === full || showingPartial));
  const unapplied = hasUnappliedCandidatePicks();
  byId('candidate-pick-selection').hidden = !available;
  byId('candidate-pick-selection-column').hidden = !available || showingPartial;
  byId('candidate-pick-selection-reset').hidden = showingPartial;
  byId('candidate-pick-selection-reset').disabled = !idle || !unapplied;
  byId('candidate-pick-selection-preview').hidden = showingPartial;
  byId('candidate-pick-selection-preview').disabled = !idle || !unapplied || rows.size === 0;
  byId('candidate-pick-selection-back').hidden = !showingPartial;
  byId('candidate-pick-selection-back').disabled = !idle;
  for (const input of candidatePicks.controls) input.disabled = !idle;
  const status = byId('candidate-pick-selection-status');
  const message = !available ? '' : showingPartial
    ? '保留 ' + rows.size + ' / ' + full.changes.length + ' 梭改动；超限段从完整候选的 ' + full.analysis.violationCount
      + ' 段变为 ' + partial.analysis.violationCount + ' 段。未采用，可返回完整候选。'
    : '保留 ' + rows.size + ' / ' + full.changes.length + ' 梭。' + (unapplied
      ? '画面仍是完整候选；请先复扫勾选梭，或恢复全选，再另存或采用。'
      : '可取消任意梭的改动；复扫会核对是否重新出现超限浮线。');
  if (status.textContent !== message) status.textContent = message;
}

function candidateChangeControls(idle) {
  const {page, pageCount} = changeNavigation;
  byId('candidate-changes-previous').disabled = !idle || page === 0;
  byId('candidate-changes-next').disabled = !idle || page + 1 >= pageCount;
  byId('candidate-changes-pick').disabled = !idle || pageCount < 2;
  byId('candidate-changes-go').disabled = !idle || pageCount < 2;
  candidatePickControls(idle);
}

function renderCandidateChanges(candidate, focusRow = null) {
  const body = byId('candidate-changes');
  const pick = byId('candidate-changes-pick');
  candidatePicks.controls = [];
  if (!candidate || candidate !== candidatePicks.full && candidate !== candidatePicks.partial) {
    candidatePicks.full = canSelectCandidatePicks(candidate) ? candidate : null;
    candidatePicks.partial = null;
    candidatePicks.rows = new Set(candidatePicks.full?.changes.map(change => change.row) ?? []);
  }
  const canChoose = Boolean(candidate && candidate === candidatePicks.full);
  if (changeNavigation.candidate !== candidate) {
    changeNavigation.candidate = candidate;
    changeNavigation.page = 0;
    pick.value = '';
    byId('candidate-changes-lookup-status').textContent = '';
  }
  const page = paginateCandidateChanges(candidate?.changes ?? [], changeNavigation.page);
  changeNavigation.page = page.page;
  changeNavigation.pageCount = page.pageCount;
  byId('candidate-changes-pagination').hidden = page.pageCount < 2;
  const status = byId('candidate-changes-page-status');
  const summary = page.pageCount > 1 ? '第 ' + (page.page + 1) + ' / ' + page.pageCount
    + ' 组 · 变更 ' + page.start + '–' + page.end + ' / ' + page.total : '';
  if (status.textContent !== summary) status.textContent = summary;
  pick.max = candidate?.model.rows ?? 1;
  candidateChangeControls(Boolean(state.model) && !state.busy && !state.pending);
  body.replaceChildren();
  for (const change of page.items) {
    const row = document.createElement('tr'); const cell = document.createElement('td'); const button = document.createElement('button'); button.type = 'button';
    button.textContent = change.deleted ? (change.row + 1) + ' · 删除' : change.inserted ? (change.row + 1) + ' · 新增' : String(change.row + 1);
    button.addEventListener('click', () => {
      if (state.busy || state.pending) return;
      state.preview = true; setRegionDragMode(false, false); state.axis = 'weft'; state.row = change.row; state.selectedViolation = -1;
      const offset = change.row * state.model.columns;
      const column = state.model.cells.slice(offset, offset + state.model.columns)
        .findIndex((value, index) => value !== candidate.model.cells[offset + index]);
      if (column >= 0) state.column = column;
      state.detailWindow = null;
      render(); byId('detail-current').focus();
    }); cell.append(button); row.append(cell);
    const before = document.createElement('td');
    before.textContent = summarizeNumbers(change.before);
    const after = document.createElement('td');
    after.textContent = summarizeNumbers(change.after);
    if (Math.max(change.before.length, change.after.length) > INLINE_NUMBER_LIMIT) {
      const details = document.createElement('details');
      details.className = 'number-details';
      const summary = document.createElement('summary');
      summary.textContent = '核对完整编号';
      const values = document.createElement('p');
      values.textContent = '当前：' + (change.before.join(' + ') || '无') + '\n候选：' + (change.after.join(' + ') || '无');
      details.append(summary, values);
      after.append(details);
    }
    const changedCells = document.createElement('td');
    changedCells.textContent = String(change.changedCells);
    row.append(before, after, changedCells);
    if (canChoose) {
      const choiceCell = document.createElement('td');
      const label = document.createElement('label'); label.className = 'candidate-pick-choice';
      const input = document.createElement('input'); input.type = 'checkbox';
      input.setAttribute('aria-label', '保留第 ' + (change.row + 1) + ' 梭改动');
      input.checked = candidatePicks.rows.has(change.row);
      input.disabled = state.busy || Boolean(state.pending);
      input.addEventListener('change', () => {
        if (state.candidate !== candidate || state.busy || state.pending) return;
        if (input.checked) candidatePicks.rows.add(change.row);
        else candidatePicks.rows.delete(change.row);
        controls();
      });
      candidatePicks.controls.push(input);
      label.append(input); choiceCell.append(label); row.append(choiceCell);
    }
    body.append(row);
    if (change.row === focusRow) button.focus();
  }
}

async function previewSelectedCandidatePicks() {
  const full = candidatePicks.full;
  const rows = [...candidatePicks.rows].sort((left, right) => left - right);
  if (!hasUnappliedCandidatePicks() || !rows.length || state.busy || state.pending) return;
  const operation = begin('正在合成勾选梭并重新扫描全稿；当前稿未改。');
  try {
    const {candidate} = await request({type: 'select-candidate-picks', source: state.source,
      candidateSource: full.source, rows, limit: state.limit,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions}, operation);
    if (operation !== state.operation || state.candidate !== full) return;
    if (candidate?.status !== 'selected-candidate' || candidate.sequence || candidate.iterative
      || candidate.analysis?.limit !== state.limit || candidate.changes?.length !== rows.length
      || candidate.changes.some((change, index) => change.row !== rows[index])) {
      throw new Error('逐梭取舍未返回与选择相符的复扫结果。');
    }
    sourceSize(candidate.source); validResponse(candidate); ensureProtected(candidate.model, '逐梭取舍');
    candidatePicks.partial = candidate; state.candidate = candidate; state.preview = true;
    state.traceTarget = null; state.selectedViolation = -1; invalidateRaster(); render();
    say('已复扫 ' + rows.length + ' 梭人工候选；未采用。' + assessment(candidate.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
  byId('workspace-title').focus();
}

byId('candidate-pick-selection-preview').addEventListener('click', () => { void previewSelectedCandidatePicks(); });
byId('candidate-pick-selection-back').addEventListener('click', () => {
  if (!candidatePicks.full || state.candidate !== candidatePicks.partial || state.busy || state.pending) return;
  state.candidate = candidatePicks.full; state.preview = true; candidatePicks.partial = null;
  candidatePicks.rows = new Set(candidatePicks.full.changes.map(change => change.row));
  invalidateRaster(); render(); byId('workspace-title').focus();
  say('已返回完整候选并恢复全选；当前 WIF 未改。');
});
byId('candidate-pick-selection-reset').addEventListener('click', () => {
  if (!hasUnappliedCandidatePicks() || state.busy || state.pending) return;
  candidatePicks.rows = new Set(candidatePicks.full.changes.map(change => change.row));
  renderCandidateChanges(state.candidate); controls();
  byId('workspace-title').focus();
});

function regionLabel(region) {
  return '第 ' + (region.startRow + 1) + '–' + (region.endRow + 1) + ' 梭 × 第 '
    + (region.startColumn + 1) + '–' + (region.endColumn + 1) + ' 根经线';
}

function regionKey(region) {
  return [region.startRow, region.endRow, region.startColumn, region.endColumn].join(':');
}

function renderMotifPreview(region, index) {
  const columns = region.endColumn - region.startColumn + 1;
  const rows = region.endRow - region.startRow + 1;
  const source = raster(state.model, state.analysis).image;
  const canvas = document.createElement('canvas');
  canvas.className = 'motif-preview'; canvas.width = columns; canvas.height = rows;
  canvas.style.width = columns * 5 + 'px'; canvas.style.height = rows * 5 + 'px';
  const context = canvas.getContext('2d');
  const image = context.createImageData(columns, rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const sourcePixel = ((region.startRow + row) * state.model.columns + region.startColumn + column) * 4;
      const targetPixel = (row * columns + column) * 4;
      image.data.set(source.data.subarray(sourcePixel, sourcePixel + 4), targetPixel);
    }
  }
  context.putImageData(image, 0, 0);
  const frame = document.createElement('div');
  frame.className = 'motif-preview-frame'; frame.tabIndex = 0;
  frame.setAttribute('role', 'img');
  frame.setAttribute('aria-label', '匹配 ' + (index + 1) + ' 的当前组织预览：' + regionLabel(region)
    + '，' + rows + ' 梭 × ' + columns + ' 根经线；行从上向下为梭，列从左向右为经线；颜色与主画布当前'
    + (state.face ? '背面' : '正面') + '一致。方向键逐格滚动，Shift 加方向键每次滚动 8 格。');
  frame.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown');
  canvas.setAttribute('aria-hidden', 'true');
  frame.addEventListener('keydown', event => {
    const direction = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = 5 * (event.shiftKey ? 8 : 1);
    frame.scrollLeft = Math.max(0, (frame.scrollLeft || 0) + direction[0] * step);
    frame.scrollTop = Math.max(0, (frame.scrollTop || 0) + direction[1] * step);
  });
  frame.append(canvas);
  return frame;
}

function setRegionDragMode(enabled, announce = true) {
  state.regionDragMode = Boolean(enabled && state.model && !state.busy && !state.pending && !state.preview);
  if (!state.regionDragMode && state.regionDrag) state.regionSelection = state.regionDrag.previousSelection;
  state.regionDrag = null;
  byId('region-drag-toggle').setAttribute('aria-pressed', String(state.regionDragMode));
  byId('region-drag-toggle').textContent = state.regionDragMode ? '退出画布拖框选区' : '在组织图拖框选区域';
  byId('region-drag-help').textContent = state.regionDragMode
    ? '拖框模式已开：在全稿图或放大图按住左键／单指，从一个交点拖到另一个。青绿色框只是未确认范围；仍须点击“保护这块组织”。键盘定位和数字输入仍可用。'
    : '直接输入梭号／经线号，或开启拖框，在全稿图与放大图上按住拖过要保留的组织。拖框只填入并预览矩形；仍须点击“保护这块组织”确认。退出拖框模式可照常点选定位。';
  for (const id of ['full-grid', 'detail-current', 'detail-candidate']) {
    byId(id).classList.toggle('region-selecting', state.regionDragMode);
  }
  if (announce) say(state.regionDragMode
    ? '拖框已开启；选区不会自动加锁，拖动后仍须明确确认保护。'
    : '已退出拖框；当前保护和 WIF 未改。');
}

function pointInCanvas(canvasId, event, clamp = false) {
  if (!state.model) return null;
  const fit = canvasId === 'full-grid' ? state.fit : state.detailFits.get(canvasId);
  if (!fit) return null;
  const bounds = event.currentTarget.getBoundingClientRect();
  let x = event.clientX - bounds.left - fit.left;
  let y = event.clientY - bounds.top - fit.top;
  const {width, height} = fit;
  if (!clamp && (x < 0 || y < 0 || x >= width || y >= height)) return null;
  x = Math.max(0, Math.min(width - Number.EPSILON, x));
  y = Math.max(0, Math.min(height - Number.EPSILON, y));
  return {row: (fit.row ?? 0) + Math.floor(y / fit.scale),
    column: (fit.column ?? 0) + Math.floor(x / fit.scale)};
}

function finishRegionDrag(event) {
  const drag = state.regionDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const point = pointInCanvas(drag.canvas, event, true);
  if (!point) {
    state.regionSelection = drag.previousSelection;
    state.regionDrag = null; scheduleDraw(); return;
  }
  const start = drag.start;
  const region = {startRow: Math.min(start.row, point.row), endRow: Math.max(start.row, point.row),
    startColumn: Math.min(start.column, point.column), endColumn: Math.max(start.column, point.column)};
  state.regionDrag = null; state.regionSelection = region;
  byId('region-start-row').value = region.startRow + 1;
  byId('region-end-row').value = region.endRow + 1;
  byId('region-start-column').value = region.startColumn + 1;
  byId('region-end-column').value = region.endColumn + 1;
  state.row = point.row; state.column = point.column; state.selectedViolation = -1; state.traceTarget = null;
  if (state.motifs) state.motifs.stale = true;
  render();
  say('已选第 ' + (region.startRow + 1) + '–' + (region.endRow + 1) + ' 梭 × 第 '
    + (region.startColumn + 1) + '–' + (region.endColumn + 1) + ' 根经线。尚未保护；检查青绿色框后点击“保护这块组织”。');
}

function readRegionForm() {
  const values = ['start-row', 'end-row', 'start-column', 'end-column'].map(ending => {
    const raw = byId('region-' + ending).value.trim();
    if (!/^[0-9]+$/u.test(raw)) throw new RangeError('保护范围须填写稿内的整数梭号与经线号。');
    return Number(raw) - 1;
  });
  const region = {startRow: Math.min(values[0], values[1]), endRow: Math.max(values[0], values[1]),
    startColumn: Math.min(values[2], values[3]), endColumn: Math.max(values[2], values[3])};
  return validateProtectedRegions([region], state.model.columns, state.model.rows)[0];
}

function activeMotifs() {
  if (!state.model || !state.motifs || state.motifs.stale || state.motifs.source !== state.source) return null;
  if (state.motifs.includeColors !== byId('motif-match-colors').checked) return null;
  try { return regionKey(readRegionForm()) === regionKey(state.motifs.region) ? state.motifs : null; }
  catch { return null; }
}

function renderMotifMatches() {
  const preview = activeMotifs();
  byId('motif-results').hidden = !preview;
  if (!preview) {
    byId('motif-status').textContent = state.motifs ? '模板范围、匹配方式或当前稿已改变，请重新查找。原有保护不变。'
      : '先填好一块范围，再查找。查找和勾选都不会修改 WIF 或保护。';
    byId('motif-matches').replaceChildren();
    for (const id of ['protect-motifs', 'motif-select-page', 'motif-clear', 'motif-previous', 'motif-next']) byId(id).disabled = true;
    return;
  }
  const idle = !state.busy && !state.pending && !state.preview;
  const keys = new Set(state.protectedRegions.map(regionKey));
  for (const index of preview.selected) if (keys.has(regionKey(preview.matches[index]))) preview.selected.delete(index);
  const remaining = 64 - state.protectedRegions.length;
  const start = preview.page * 24;
  const visible = preview.matches.slice(start, start + 24);
  byId('motif-status').textContent = (preview.includeColors ? '二值组织 + 经纬 RGB 色序。' : '仅二值组织，不比较色序。')
    + '模板：' + regionLabel(preview.region) + '。共 ' + preview.totalMatches
    + ' 处逐格相同（含模板自身，允许相叠）。' + (preview.truncated ? '仅列出前 ' + preview.matches.length
      + ' 处；可缩小稿件或扩大模板后重查，未列出的位置不会被保护。' : '')
    + '已勾选 ' + preview.selected.size + ' 块，还可新增 ' + remaining + ' 块。';
  byId('motif-matches').replaceChildren(...visible.map((region, offset) => {
    const index = start + offset; const protectedAlready = keys.has(regionKey(region));
    const item = document.createElement('li'); const label = document.createElement('label');
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox';
    checkbox.checked = preview.selected.has(index);
    checkbox.disabled = !idle || protectedAlready || (!checkbox.checked && preview.selected.size >= remaining);
    checkbox.setAttribute('aria-label', '勾选匹配 ' + (index + 1) + '：' + regionLabel(region));
    checkbox.addEventListener('change', () => {
      if (!activeMotifs() || state.busy || state.pending || state.preview || protectedAlready) return;
      if (checkbox.checked && preview.selected.size < remaining) preview.selected.add(index);
      else preview.selected.delete(index);
      renderMotifMatches(); scheduleDraw();
      byId('motif-matches').children[offset]?.children[0].children[0].focus();
    });
    const text = document.createElement('span');
    text.textContent = (index + 1) + '. ' + regionLabel(region) + (protectedAlready ? ' · 已保护同一范围' : '');
    label.append(checkbox, text);
    const locate = document.createElement('button'); locate.type = 'button'; locate.className = 'button ghost';
    locate.textContent = '定位'; locate.disabled = !idle;
    locate.setAttribute('aria-label', '定位匹配 ' + (index + 1));
    locate.addEventListener('click', () => {
      if (!activeMotifs() || state.busy || state.pending || state.preview) return;
      preview.focus = index; state.row = region.startRow; state.column = region.startColumn;
      state.detailWindow = null; state.selectedViolation = -1; state.traceTarget = null; render();
      byId('detail-current').focus();
    });
    item.append(label, locate, renderMotifPreview(region, index)); return item;
  }));
  const additions = visible.filter((region, offset) => !keys.has(regionKey(region)) && !preview.selected.has(start + offset)).length;
  byId('motif-select-page').textContent = '勾选本页（新增 ' + additions + ' 块）';
  byId('motif-select-page').disabled = !idle || !additions || preview.selected.size + additions > remaining;
  byId('motif-clear').disabled = !idle || !preview.selected.size;
  byId('protect-motifs').disabled = !idle || !preview.selected.size || preview.selected.size > remaining;
  byId('protect-motifs').textContent = '保护勾选的 ' + preview.selected.size + ' 块';
  byId('motif-page').textContent = '第 ' + (preview.page + 1) + ' / ' + Math.ceil(preview.matches.length / 24)
    + ' 页 · 每页最多 24 处';
  byId('motif-previous').disabled = !idle || !preview.page;
  byId('motif-next').disabled = !idle || start + visible.length >= preview.matches.length;
}

async function findMotifs() {
  if (!state.model || state.busy || state.pending || state.preview) return;
  let region;
  try { region = readRegionForm(); } catch (error) { say(error.message, true); return; }
  const source = state.source;
  const includeColors = byId('motif-match-colors').checked;
  if (includeColors && !state.colors?.complete) {
    say('同色序匹配需要全部经纬线的有效 RGB；未知颜色不作相同处理。请明确切回二值组织匹配。', true); return;
  }
  const operation = begin('正在独立 worker 中查找完全相同的组织块；不会添加保护或修改稿件…');
  try {
    const result = await request({type: 'motifs', source, region, includeColors}, operation);
    if (operation !== state.operation) return;
    const matches = result.motifs?.matches;
    if (!Array.isArray(matches) || !matches.length || matches.length > 512
      || !Number.isSafeInteger(result.motifs.totalMatches) || result.motifs.totalMatches < matches.length
      || regionKey(result.motifs.region) !== regionKey(region)
      || result.motifs.includeColors !== includeColors) throw new Error('匹配返回不完整。');
    for (let start = 0; start < matches.length; start += 64) {
      validateProtectedRegions(matches.slice(start, start + 64), state.model.columns, state.model.rows);
    }
    state.motifs = {...result.motifs, source, selected: new Set(), page: 0, focus: null};
    render(); say('已找到 ' + result.motifs.totalMatches + ' 处相同组织' + (includeColors ? '与经纬 RGB 色序' : '（未比较色序）')
      + '；尚未勾选、尚未保护，当前 WIF 未改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function updateProtection(regions) {
  state.protectedRegions = validateProtectedRegions(regions, state.model.columns, state.model.rows);
  state.protectedMask = protectedCellMask(state.protectedRegions, state.model.columns, state.model.rows);
  markProjectEdited(); state.review = null; state.targetSearch = null; state.traceTarget = null;
  state.candidate = null; state.preview = false; invalidateRaster(); render();
}

function ensureProtected(model, action) {
  if (state.lockedPicks.size) {
    if (state.model.columns !== model.columns || state.model.rows !== model.rows) {
      throw new RangeError(action + '无法保持已保护梭，因为稿件尺寸改变。请先解除梭保护；当前稿未改。');
    }
    let count = 0;
    let first = null;
    for (const row of state.lockedPicks) {
      const offset = row * state.model.columns;
      for (let column = 0; column < state.model.columns; column += 1) {
        if (state.model.cells[offset + column] === model.cells[offset + column]) continue;
        count += 1;
        first ??= {row, column};
      }
    }
    if (count) throw new RangeError(action + '会改变 ' + count + ' 个已保护梭交点，首处为第 '
      + (first.row + 1) + ' 梭、第 ' + (first.column + 1) + ' 根经线。请先解除相应梭保护；当前稿未改。');
  }
  if (!state.protectedRegions.length) return;
  const change = countProtectedChanges(state.model, model, state.protectedRegions);
  if (change.count) throw new RangeError(action + '会改变 ' + change.count + ' 个保护交点，首处为第 '
    + (change.first.row + 1) + ' 梭、第 ' + (change.first.column + 1) + ' 根经线。请先解除相应保护；当前稿未改。');
}

function renderProtectedRegions() {
  for (const ending of ['start', 'end']) {
    byId('region-' + ending + '-row').max = state.model?.rows ?? 1;
    byId('region-' + ending + '-column').max = state.model?.columns ?? 1;
  }
  if (state.renderedProtectedRegions === state.protectedRegions) return;
  state.renderedProtectedRegions = state.protectedRegions;
  const count = state.protectedMask.reduce((total, value) => total + value, 0);
  byId('region-status').textContent = '已保护 ' + state.protectedRegions.length + ' 块、' + count
    + ' 个交点（重叠只计一次）。最多 64 块；只保留当前二值交织关系，不推断成布花纹。';
  byId('protected-regions').replaceChildren(...state.protectedRegions.map((region, index) => {
    const item = document.createElement('li'); const label = document.createElement('span');
    label.textContent = (index + 1) + '. ' + regionLabel(region);
    const locate = document.createElement('button'); locate.type = 'button'; locate.className = 'button ghost';
    locate.textContent = '定位'; locate.setAttribute('aria-label', '定位保护块 ' + (index + 1));
    locate.addEventListener('click', () => {
      if (state.busy || state.pending) return;
      state.row = region.startRow; state.column = region.startColumn; state.detailWindow = null;
      state.selectedViolation = -1; state.traceTarget = null; render(); byId('detail-current').focus();
    });
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'button ghost';
    remove.textContent = '解除'; remove.setAttribute('aria-label', '解除保护块 ' + (index + 1));
    remove.addEventListener('click', () => {
      if (state.busy || state.pending) return;
      updateProtection(state.protectedRegions.filter((_region, position) => position !== index));
      byId('protect-region').focus();
      say('已解除这一块保护，当前 WIF 未改；旧候选已清除。');
    });
    item.append(label, locate, remove); return item;
  }));
}

function readPickActionInput() {
  const raw = byId('pick-treadles').value.trim();
  const tokens = raw ? raw.split(/[，,]/u).map(token => token.trim()) : [];
  return tokens.every(token => /^[0-9]+$/u.test(token)) ? tokens.map(Number) : null;
}

function syncPickActionKeys() {
  const box = byId('pick-action-keys');
  if (box.hidden) return;
  const action = new Set(readPickActionInput());
  for (const key of box.children) {
    key.disabled = byId('pick-treadles').disabled;
    key.setAttribute('aria-pressed', String(action.has(Number(key.textContent))));
  }
}

function renderPickActionKeys(lifting) {
  const box = byId('pick-action-keys');
  const count = lifting ? state.model.shafts : state.model.treadles;
  const nextKey = lifting + ':' + count;
  if (box.dataset.layout === nextKey) return;
  box.dataset.layout = nextKey;
  box.hidden = count < 1 || count > PICK_ACTION_KEY_LIMIT;
  if (box.hidden) { box.replaceChildren(); return; }
  const label = lifting ? '综片' : '踏板';
  box.setAttribute('aria-label', '点选这一梭的' + label);
  box.replaceChildren(...Array.from({length: count}, (_, index) => {
    const id = index + 1;
    const key = document.createElement('button');
    key.className = 'button secondary'; key.type = 'button'; key.textContent = String(id);
    key.setAttribute('aria-label', label + ' ' + id);
    key.addEventListener('click', () => {
      const input = byId('pick-treadles');
      if (input.disabled) return;
      const action = readPickActionInput();
      if (!action || new Set(action).size !== action.length
        || action.some(value => !Number.isSafeInteger(value) || value < 1 || value > count)) {
        say('请先修正动作框中的编号：使用不重复且在 1–' + count + ' 内的整数。', true);
        return;
      }
      input.value = (action.includes(id) ? action.filter(value => value !== id) : [...action, id]).join(',');
      syncPickActionKeys();
    });
    return key;
  }));
}

function renderPickEditor() {
  if (!state.model) return;
  const lifting = state.model.mode === 'liftplan';
  const local = (lifting ? state.model.liftplan[state.row] : state.model.treadling?.[state.row]) ?? [];
  if (state.pickEditorRow !== state.row || state.pickEditorModel !== state.model) {
    const input = byId('pick-treadles');
    input.value = local.join(',');
    input.rows = local.length > INLINE_NUMBER_LIMIT ? 4 : 1;
    state.pickEditorRow = state.row; state.pickEditorModel = state.model;
  }
  renderPickActionKeys(lifting);
  byId('pick-edit-context').textContent = '第 ' + (state.row + 1) + ' 梭 · 当前' + (lifting ? '受动综片 ' : '踏板 ') + summarizeNumbers(local)
    + (state.lockedPicks.has(state.row) ? ' · 已保护' : '');
  byId('locked-summary').textContent = '已保护 ' + state.lockedPicks.size + ' 梭；保护覆盖自动搜索选区。';
  const list = byId('locked-picks');
  list.replaceChildren(...[...state.lockedPicks].sort((first, second) => first - second).map(row => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'button ghost'; button.textContent = '第 ' + (row + 1) + ' 梭';
    button.addEventListener('click', () => { state.row = row; state.axis = 'weft'; render(); byId('lock-pick').focus(); });
    return button;
  }));
}

function renderTieupRepair() {
  const diagnostics = state.model?.actionRowDiagnostics?.TIEUP;
  const explicitRows = diagnostics?.explicitEmptyRows ?? [];
  const missingRows = diagnostics?.missingRows ?? [];
  const emptyRows = [...new Set([...explicitRows, ...missingRows])].sort((left, right) => left - right);
  const available = emptyRows.filter(treadle => state.model?.treadling?.some(pick => pick.includes(treadle)));
  const panel = byId('tieup-repair');
  panel.hidden = available.length === 0 || !['tieup', 'both'].includes(state.model?.mode);
  const select = byId('tieup-empty-treadle');
  const previous = Number(select.value);
  select.replaceChildren(...available.map(treadle => {
    const option = document.createElement('option');
    option.value = String(treadle); option.textContent = '第 ' + treadle + ' 踏板'
      + (missingRows.includes(treadle) ? '（缺失，按零动作）' : '（显式空值）');
    return option;
  }));
  const tieupChanges = state.candidate?.tieupChanges ?? [];
  byId('tieup-change-summary').hidden = tieupChanges.length === 0;
  byId('tieup-review-limit').hidden = tieupChanges.length === 0;
  if (tieupChanges.length) {
    byId('tieup-change-summary').textContent = tieupChanges.map(change => '踏板 ' + change.treadle
      + '：空系综 → 综片 ' + change.after.join(' + ')).join('；') + '。实际受影响梭：'
      + state.candidate.changes.map(change => String(change.row + 1)).join('、') + '。这是人工输入值，不是从原稿推断出的答案。';
  }
  if (panel.hidden) return;
  const treadle = available.includes(previous) ? previous : available[0];
  select.value = String(treadle);
  const dependentPicks = state.model.treadling.flatMap((pick, index) => pick.includes(treadle) ? [index + 1] : []);
  byId('tieup-repair-context').textContent = '第 ' + treadle + ' 踏板当前是空系综；填写它要提起的原编号综片。只改这一行系综，不改逐梭踏板、穿综或方向。';
  byId('tieup-edit-impact').textContent = '当前由' + dependentPicks.map(row => '第 ' + row + ' 梭').join('、')
    + '引用。预览会计算这些梭所有实际受影响的交点；无交点影响时不生成候选。';
  const canEdit = !state.busy && !state.pending && !state.preview;
  select.disabled = !canEdit;
  byId('tieup-edit-shafts').disabled = !canEdit;
  byId('preview-tieup-edit').disabled = !canEdit || dependentPicks.length === 0;
}

function renderReview() {
  renderFloatChanges('review', state.review?.comparison);
  if (state.renderedReview === state.review) return;
  state.renderedReview = state.review;
  const review = state.review;
  byId('review-results').hidden = !review;
  byId('review-rows').replaceChildren();
  if (!review) return;
  const {comparison} = review;
  byId('review-summary').textContent = '原稿 → 已采用当前稿：动作或交点有变 ' + review.rows.length + ' 梭；其中交点改变 '
    + comparison.changedRowCount + ' 梭、' + comparison.changedCellCount + ' 格。超长段 '
    + comparison.before.violationCount + ' → ' + comparison.after.violationCount + '。' + assessment(comparison.after);
  byId('review-before-action').textContent = '原稿' + review.actionLabel;
  byId('review-after-action').textContent = '当前' + review.actionLabel;
  byId('review-empty').hidden = review.rows.length > 0;
  for (const change of review.rows) {
    const row = document.createElement('tr');
    const ranges = change.changedEnds.map(([first, last]) => first === last ? String(first) : first + '–' + last).join('、');
    for (const value of [change.pick, change.before.join(' + ') || '无', change.after.join(' + ') || '无',
      change.changedCells, ranges || '无交点改变', change.protected ? '是（当前）' : '—']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    byId('review-rows').append(row);
  }
}

function selectedCheckpoint() {
  const index = Number(byId('checkpoint-select').value);
  return Number.isSafeInteger(index) && index >= 0 && index < state.checkpoints.length
    ? state.checkpoints[index] : null;
}

function renderCheckpoints() {
  const panel = byId('checkpoint-panel');
  const loaded = Boolean(state.model);
  const idle = loaded && !state.busy && !state.pending;
  panel.hidden = !loaded;
  const select = byId('checkpoint-select');
  const current = select.value;
  select.replaceChildren();
  for (const [index, checkpoint] of state.checkpoints.entries()) {
    const option = document.createElement('option');
    option.value = String(index); option.textContent = checkpoint.name; select.append(option);
  }
  if (state.checkpoints.length) {
    const selectedIndex = Number(current);
    select.value = Number.isSafeInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < state.checkpoints.length
      ? String(selectedIndex) : '0';
  }
  select.disabled = !idle || !state.checkpoints.length;
  byId('checkpoint-name').disabled = !idle || state.checkpoints.length >= MAX_CHECKPOINTS;
  byId('checkpoint-save').disabled = !idle || state.checkpoints.length >= MAX_CHECKPOINTS;
  byId('checkpoint-compare').disabled = !idle || !selectedCheckpoint();
  const checkpoint = selectedCheckpoint();
  byId('checkpoint-restore').disabled = !idle || !checkpoint || checkpoint.source === state.source;
  byId('checkpoint-delete').disabled = !idle || !selectedCheckpoint();
  byId('checkpoint-export').disabled = !idle || !selectedCheckpoint();
  const review = state.checkpointReview;
  if (!review) {
    byId('checkpoint-detail').replaceChildren();
    byId('checkpoint-status').textContent = state.checkpoints.length
      ? '已保存 ' + state.checkpoints.length + ' / ' + MAX_CHECKPOINTS + ' 个版本；快照含完整 WIF，随工程 ZIP 保存。'
      : '保存当前已采用稿的命名版本，之后可与当前稿对照或恢复；不会自动替换当前稿。';
    return;
  }
  const verdict = !review.sameDimensions ? '尺寸不同，不能按坐标比较交点。'
    : review.sameCrossings ? '全部交点按原坐标相同。'
      : review.changedCells + ' 个交点不同，涉及 ' + review.changedRows.length + ' 梭。';
  byId('checkpoint-status').textContent = '版本“' + review.name + '”与当前稿：' + verdict
    + (review.sameText ? ' 两份 WIF 文本也相同。' : ' 仅比较，不替换任何稿件。');
  const detail = byId('checkpoint-detail');
  detail.replaceChildren();
  const heading = document.createElement('h4'); heading.textContent = '结构差异'; detail.append(heading);
  const structure = document.createElement('ul');
  for (const item of review.structure.filter(entry => !entry.same)) {
    const row = document.createElement('li');
    row.textContent = item.label + (item.detail ? '：' + item.detail : '：发生改变');
    structure.append(row);
  }
  if (!structure.children.length) {
    const row = document.createElement('li'); row.textContent = '未发现已解析结构差异。'; structure.append(row);
  }
  detail.append(structure);
  if (review.changedRows.length) {
    const changesHeading = document.createElement('h4');
    changesHeading.textContent = '交点变化梭（显示前 200 梭，共 ' + review.changedRows.length + ' 梭）';
    detail.append(changesHeading);
    const table = document.createElement('table');
    const head = document.createElement('thead'); const headingRow = document.createElement('tr');
    for (const label of ['原梭号', '变化交点', '经线范围']) {
      const cell = document.createElement('th'); cell.scope = 'col'; cell.textContent = label; headingRow.append(cell);
    }
    head.append(headingRow); table.append(head);
    const body = document.createElement('tbody');
    for (const item of review.changedRows.slice(0, 200)) {
      const row = document.createElement('tr');
      const ranges = item.ranges.map(range => range.start === range.end
        ? String(range.start + 1) : (range.start + 1) + '–' + (range.end + 1)).join('、');
      for (const value of [String(item.row + 1), String(item.changedCells), ranges || '—']) {
        const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
      }
      body.append(row);
    }
    table.append(body); detail.append(table);
  }
}

function checkpointName() {
  const name = byId('checkpoint-name').value.trim();
  if (!name || name.length > MAX_CHECKPOINT_NAME_LENGTH) {
    throw new RangeError('版本名称须为 1–' + MAX_CHECKPOINT_NAME_LENGTH + ' 个字符。');
  }
  if (state.checkpoints.some(checkpoint => checkpoint.name === name)) throw new RangeError('版本名称已存在，请换一个名称。');
  return name;
}

function saveCheckpoint() {
  if (!state.model || state.busy || state.pending || state.checkpoints.length >= MAX_CHECKPOINTS) return;
  try {
    const name = checkpointName();
    const checkpoints = [...state.checkpoints, {name, source: state.source}];
    createFullProject({source: state.source, originalSource: state.original, limit: state.limit,
      startPick: state.start, endPick: state.end, maxChanges: state.maxChanges, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions,
      ...(state.threadingUndo ? {threadingUndo: state.threadingUndo} : {previousSource: state.previous || null}),
      checkpoints, ...(state.treadleDelivery ? {treadlePlan: state.treadleDelivery.record,
        ...(state.treadleDelivery.sourceWif ? {treadleSourceWif: state.treadleDelivery.sourceWif} : {})} : {}),
      ...sequenceBudgetState()});
    state.checkpoints = checkpoints;
    byId('checkpoint-name').value = '';
    state.checkpointReview = null; markProjectEdited();
    render();
    say('已保存版本“' + name + '”；当前稿未替换。保存工程或完整工程 ZIP 才会把快照带走。');
  } catch (error) { say(error.message, true); }
}

function deleteCheckpoint() {
  if (state.busy || state.pending) return;
  const checkpoint = selectedCheckpoint();
  if (!checkpoint) return;
  state.checkpoints = state.checkpoints.filter(item => item !== checkpoint);
  state.checkpointReview = null; markProjectEdited(); render();
  say('已删除版本“' + checkpoint.name + '”；当前稿未改变。保存工程后才会更新工程文件。');
}

function exportCheckpoint() {
  if (state.busy || state.pending) return;
  const checkpoint = selectedCheckpoint();
  if (!checkpoint) return;
  try {
    sourceSize(checkpoint.source);
    const index = state.checkpoints.indexOf(checkpoint) + 1;
    const safeName = checkpoint.name.replace(/[<>:"/\\|?*\u0000-\u001F]/gu, '-')
      .replace(/\s+/gu, '-').replace(/-+/gu, '-').replace(/^[. -]+|[. -]+$/gu, '').slice(0, 64) || 'version';
    download(checkpoint.source, 'text/plain;charset=utf-8', '-snapshot-' + String(index).padStart(2, '0')
      + '-' + safeName + '.wif');
    say('已另存命名版本“' + checkpoint.name + '”为独立 WIF 副本；当前稿、快照、工程保存状态与撤销均未改变。请检查保留下来的源备注，并在目标 CAD 核对。');
  } catch (error) { say('命名版本未导出：' + error.message + ' 当前稿未改变。', true); }
}

async function compareCheckpoint() {
  const checkpoint = selectedCheckpoint();
  if (!checkpoint || state.busy || state.pending) return;
  const current = state.source; const operation = begin('正在对照版本快照与当前稿；不会替换任何稿件…');
  try {
    const result = await request({type: 'handoff', source: checkpoint.source, returnedSource: current, limit: state.limit}, operation);
    if (operation !== state.operation || state.source !== current || selectedCheckpoint() !== checkpoint) return;
    if (!result.handoff || typeof result.handoff.sameDimensions !== 'boolean'
      || !Array.isArray(result.handoff.changedRows)) throw new Error('版本对照结果不完整。');
    state.checkpointReview = {name: checkpoint.name, ...result.handoff};
    render();
    say('已完成版本“' + checkpoint.name + '”与当前稿的本机对照；未替换任何稿件。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function restoreCheckpoint() {
  const checkpoint = selectedCheckpoint();
  if (!checkpoint || state.busy || state.pending || checkpoint.source === state.source) return;
  const previous = state.source; const operation = begin('正在恢复版本“' + checkpoint.name + '”；先完整重解析…');
  try {
    const result = await loadSource(checkpoint.source, {limit: state.limit, start: state.start, end: state.end}, operation);
    if (operation !== state.operation) return;
    ensureProtected(result.model, '恢复版本');
    resetReductionChoice();
    if (state.motifs) state.motifs.stale = true;
    state.previous = previous; state.threadingUndo = null; state.source = checkpoint.source;
    state.model = result.model; state.analysis = result.analysis;
    state.colors = result.colors ?? null; markProjectEdited(); state.review = null; state.handoff = null; state.handoffMerge = null;
    state.checkpointReview = null; state.targetSearch = null; state.traceTarget = null; state.candidate = null; state.preview = false;
    if (state.treadleDelivery?.source !== checkpoint.source) state.treadleDelivery = null;
    invalidateRaster(); render(); workspace.show('deliver', {focus: true});
    say('已恢复版本“' + checkpoint.name + '”；当前稿成为一步撤销前版本，仍需保存工程。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function projectRecord() {
  return createFullProject({source: state.source, originalSource: state.original, limit: state.limit,
    startPick: state.start, endPick: state.end, maxChanges: state.maxChanges, lockedPicks: [...state.lockedPicks],
    ...sequenceDomainState(),
    protectedRegions: state.protectedRegions,
    ...(state.threadingUndo ? {threadingUndo: state.threadingUndo}
      : state.structuralPrevious ? {structuralPreviousSource: state.structuralPrevious,
        structuralPreviousPickChange: state.structuralPreviousPickChange}
        : {previousSource: state.previous || null}),
    ...(state.checkpoints.length ? {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))} : {}),
    ...(state.treadleDelivery ? {treadlePlan: state.treadleDelivery.record,
      ...(state.treadleDelivery.sourceWif ? {treadleSourceWif: state.treadleDelivery.sourceWif} : {})} : {}),
    ...sequenceBudgetState()});
}

function remapStructuralPicks(picks, change, reverse = false) {
  if (!change) return [...picks];
  return picks.flatMap(row => {
    const delta = change.kind === 'insertion'
      ? reverse ? row === change.pick ? [] : [row - Number(row > change.pick)]
        : [row + Number(row >= change.pick)]
      : reverse ? [row + Number(row >= change.pick)]
        : row === change.pick ? [] : [row - Number(row > change.pick)];
    return delta;
  });
}

function remapStructuralRegions(regions, change, reverse = false) {
  if (!change) return regions.map(region => ({...region}));
  const mapRow = row => change.kind === 'insertion'
    ? reverse ? row - Number(row > change.pick) : row + Number(row >= change.pick)
    : reverse ? row + Number(row >= change.pick) : row - Number(row > change.pick);
  return regions.map(region => ({...region, startRow: mapRow(region.startRow), endRow: mapRow(region.endRow)}));
}

function renderRecovery() {
  const blocked = recovery.busy || state.busy || Boolean(state.pending);
  const owned = !recovery.record || recovery.record.version === recovery.version;
  byId('project-recovery').hidden = !state.model && !recovery.record;
  const toggle = byId('recovery-toggle');
  toggle.hidden = !state.model || !owned || recovery.confirmDelete;
  toggle.disabled = blocked || !recovery.ready;
  toggle.textContent = recovery.enabled ? '暂停本机恢复' : '启用本机恢复';
  for (const [id, confirm] of [['recovery-open', false], ['recovery-delete', false],
    ['recovery-delete-confirm', true], ['recovery-delete-cancel', true]]) {
    const button = byId(id);
    button.hidden = !recovery.record || recovery.confirmDelete !== confirm;
    button.disabled = blocked;
  }
  const status = byId('recovery-status');
  status.dataset.tone = recovery.error ? 'error' : 'normal';
  const stored = recovery.record ? '已保留「' + recovery.record.name + '」· '
    + new Date(recovery.record.savedAt).toLocaleString('zh-CN') + '。' : '暂无副本。';
  status.textContent = recovery.error ? recovery.error + ' ' + stored
    : recovery.confirmDelete ? '只删除浏览器中的副本，不改变当前稿，也不删除已导出的文件。' + stored
      : !recovery.ready ? '正在检查本机存储…'
        : recovery.busy ? '正在处理本机副本…'
          : recovery.enabled && recovery.savedRevision !== state.editRevision ? '有新改动，等待本机写入。' + stored
            : recovery.enabled ? '自动更新已开启。' + stored
              : !owned && state.model ? stored + '先恢复或删除这份副本，才能为当前稿启用恢复。'
                : '自动更新未开启。' + stored;
}

async function readRecoverySlot() {
  try {
    recoveryStore ??= createProjectRecoveryStore(window.indexedDB);
    recovery.record = await recoveryStore.read();
    recovery.ready = true;
  } catch (error) {
    recovery.error = error.message || '无法读取本机恢复副本。';
  }
  renderRecovery();
}

function clearRecoveryTimer() {
  if (recovery.timer !== null) clearTimeout(recovery.timer);
  recovery.timer = null;
}

function stopRecoveryForProject(version) {
  clearRecoveryTimer();
  recovery.generation += 1;
  recovery.version = version;
  recovery.enabled = false;
  recovery.savedRevision = null;
  recovery.confirmDelete = false;
}

function scheduleRecoveryWrite() {
  if (!recovery.enabled) return;
  clearRecoveryTimer();
  recovery.timer = setTimeout(() => { recovery.timer = null; void writeRecovery(); }, 400);
}

function markProjectEdited() {
  state.editRevision += 1;
  if (!state.bitmapAudit?.detached) state.bitmapAudit = null;
  scheduleRecoveryWrite();
  renderRecovery();
  renderBitmapAudit();
}

async function writeRecovery() {
  if (!state.model || !recovery.enabled || recovery.busy || recovery.savedRevision === state.editRevision) return;
  const {generation, version} = recovery;
  const revision = state.editRevision;
  recovery.busy = true;
  renderRecovery();
  try {
    const projectText = JSON.stringify(projectRecord()) + '\n';
    recovery.record = await recoveryStore.write(version, {name: state.name.trim().slice(0, 160) || '未命名织稿', projectText});
    if (generation === recovery.generation) {
      recovery.version = recovery.record.version;
      recovery.savedRevision = revision;
    }
  } catch (error) {
    recovery.error = '自动更新已暂停：' + error.message;
    if (error.code === 'RECOVERY_CONFLICT') {
      recovery.version = null;
      recovery.savedRevision = null;
      await readRecoverySlot();
    }
    recovery.enabled = false;
    clearRecoveryTimer();
  } finally {
    recovery.busy = false;
    if (recovery.savedRevision !== state.editRevision) scheduleRecoveryWrite();
    renderRecovery();
  }
}

byId('recovery-toggle').addEventListener('click', () => {
  if (!state.model || !recovery.ready || recovery.busy || state.busy || state.pending
    || recovery.record && recovery.record.version !== recovery.version) return;
  recovery.error = '';
  recovery.enabled = !recovery.enabled;
  if (recovery.enabled) void writeRecovery();
  else clearRecoveryTimer();
  renderRecovery();
});
byId('recovery-open').addEventListener('click', () => {
  if (!recovery.record || recovery.busy || state.busy || state.pending) return;
  const {version, name, projectText} = recovery.record;
  const bytes = encoder.encode(projectText);
  recovery.error = '';
  void openFile({name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer}, 3, {recoveryVersion: version});
});
byId('recovery-delete').addEventListener('click', () => {
  recovery.confirmDelete = true;
  renderRecovery();
  byId('recovery-delete-cancel').focus();
});
byId('recovery-delete-cancel').addEventListener('click', () => {
  recovery.confirmDelete = false;
  renderRecovery();
  byId('recovery-delete').focus();
});
byId('recovery-delete-confirm').addEventListener('click', async () => {
  if (!recovery.confirmDelete || !recovery.record || recovery.busy || state.busy || state.pending) return;
  const {version} = recovery.record;
  stopRecoveryForProject(null);
  recovery.error = '';
  recovery.busy = true;
  renderRecovery();
  try {
    await recoveryStore.remove(version);
    recovery.record = null;
    say('已删除本机恢复副本，当前稿和导出的文件未改变。');
  } catch (error) {
    recovery.error = error.message;
    if (error.code === 'RECOVERY_CONFLICT') await readRecoverySlot();
  } finally {
    recovery.busy = false;
    renderRecovery();
  }
});

async function reviewChanges() {
  if (!state.model || state.busy || state.pending) return;
  const operation = begin('正在核对最初原稿与已采用当前稿；不把未采用候选混入清单…');
  try {
    const result = await request({type: 'review', project: projectRecord(), name: state.name}, operation);
    if (operation !== state.operation) return;
    if (!result.review?.comparison || !Array.isArray(result.review.rows) || typeof result.review.html !== 'string') {
      throw new Error('累计修订清单未完整返回。');
    }
    state.review = result.review; render();
    say('已生成原稿到当前稿的累计修订清单；未采用候选不列入。' + assessment(result.review.comparison.after));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function render() {
  renderDirectTieSampleEntry();
  if (state.nearestPeriodDiagnostic
    && !periodProfileContextMatches(state.nearestPeriodDiagnostic.context, periodProfileContext())) {
    clearNearestPeriodDiagnostic();
  }
  settingsUI();
  if (!state.review) byId('revision-record-status').textContent = '';
  renderProtectedRegions();
  renderSourceColors();
  renderAdaCadHandoff();
  renderWeavePointHandoff();
  renderMegadoHandoff();
  renderHandoff();
  renderReview();
  renderTargetSearch();
  renderReplacement();
  const hasCandidate = Boolean(state.candidate?.model);
  byId('detail-candidate-panel').hidden = !hasCandidate;
  byId('detail-views').classList.toggle('has-candidate', hasCandidate);
  byId('detail-row').max = state.model?.rows ?? 1; byId('detail-row').value = state.row + 1;
  byId('detail-column').max = state.model?.columns ?? 1; byId('detail-column').value = state.column + 1;
  if (state.model) {
    const {model, analysis} = currentView(); byId('grid-empty').hidden = true; byId('source-name').textContent = state.name;
    byId('source-meta').textContent = model.columns + ' 根经线 × ' + model.rows + ' 梭 · ' + model.shafts + ' 综 · ' + (model.mode === 'liftplan' ? '原生提综（踏板不参与）' : model.treadles + ' 踏板') + ' · '
      + (model.risingShed ? '升综' : '沉综') + ' · ' + (state.preview ? '候选预览，尚未采用' : state.source !== state.original ? '当前为已编辑稿' : '原稿');
    byId('source-mechanism').hidden = model.mode !== 'both';
    byId('source-mechanism').textContent = model.mode === 'both'
      ? '双表示一致：本稿同时含踏法与提综。修补以原踏板动作为准，按原系综同步更新提综；保留两份表示，不重新穿综或绑踏板。' : '';
    byId('longest-warp').textContent = analysis.longestWarp === null ? '不定' : analysis.longestWarp + ' 格';
    byId('longest-weft').textContent = analysis.longestWeft === null ? '不定' : analysis.longestWeft + ' 格';
    byId('violation-count').textContent = analysis.violationCount.toLocaleString('zh-CN');
    byId('violating-cells').textContent = analysis.violatingCellCount.toLocaleString('zh-CN'); inspect(); scheduleDraw();
  }
  candidateUI(); renderPickEditor(); renderTieupRepair(); controls();
}

async function analyze() {
  if (!state.model || state.busy) return;
  const operation = begin('正在独立 worker 中重新扫描全稿…');
  try {
    const result = validResponse(await request({type: 'analyze', source: state.source, limit: state.limit}, operation));
    if (operation !== state.operation) return;
    state.model = result.model; state.analysis = result.analysis; state.candidate = null; state.preview = false; invalidateRaster(); render();
    say('全稿分析完成。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function searchTarget() {
  const target = selectedTarget();
  if (!target || state.busy || state.pending) return;
  const operation = begin('正在枚举该段相关梭的原生动作；当前稿不变…');
  try {
    const {targetSearch} = await request({type: 'target', source: state.source, limit: state.limit,
      startPick: state.start, endPick: state.end, lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions, target}, operation);
    if (operation !== state.operation) return;
    if (!targetSearch?.target || !Array.isArray(targetSearch.options)) throw new Error('单梭修法未完整返回。');
    state.targetSearch = targetSearch; render();
    say(targetSearch.options.length ? '已找到单梭修法；可以比较该段剩余长度与全稿罚分。' : '限定单梭动作搜索完成；当前稿未改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function repair(edit = null, targeted = null, sequence = false, iterative = false, strictBound = false, strictProfile = false) {
  if (!state.model || state.busy || !repairable()) return;
  clearNearestPeriodDiagnostic();
  let budget = {};
  try {
    if (strictProfile) budget = sequenceProfileBudgetState();
    else if (sequence) budget = sequenceBudgetState();
  }
  catch (error) { say(error.message + ' 当前稿与候选保留。', true); return; }
  const maxRounds = Number(byId('repair-rounds').value);
  const tieupEdit = edit?.tieupEdit ?? null;
  const operation = begin(tieupEdit ? '正在修补一只空系综踏板并复算其全部受影响梭…' : iterative ? '正在多轮降低全稿罚分；当前稿不变，可取消…'
    : strictProfile ? '正在精确搜索同时满足四类浮长上限的原生动作序列；当前稿不变，可取消…'
      : sequence && strictBound ? '正在精确检查是否存在经纬双向零罚分序列；当前稿不变，可取消…'
    : sequence ? '正在完整求解允许的行模式序列；当前稿不变，可取消…'
    : edit ? '正在重算这一梭对全稿的影响…' : '正在限定范围内寻找逐梭动作候选；当前稿不变，可取消…');
  try {
    const result = validResponse(await request({type: tieupEdit ? 'tieup-edit' : iterative ? 'improve' : sequence ? 'sequence' : edit ? 'edit' : 'repair', source: state.source, limit: state.limit,
      startPick: state.start, endPick: state.end, maxChanges: state.maxChanges, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions, ...(strictProfile ? {strictProfile: readProfile(),
        ...(byId('profile-preserve-period').checked ? {preservePeriod: repeatingPickPeriod(state.model)} : {})} : {}), ...(iterative ? {maxRounds,
        allowPlainWeave: byId('allow-plain-weave').checked} : {}), ...(sequence ? {requireZeroPenalty: strictBound} : {}),
      ...budget, ...(sequence && state.model?.mode === 'liftplan' ? {actionDomain: state.sequenceActionDomain} : {}), ...(tieupEdit ?? edit)}, operation, progress => {
      byId('repair-progress').value = progress.rounds;
      byId('repair-progress').max = maxRounds;
      byId('repair-progress').hidden = false;
      say('多轮修补 · 已完成 ' + progress.rounds + ' / 最多 ' + maxRounds + ' 轮 · 罚分 '
        + progress.initialPenalty + ' → ' + progress.penalty + '。当前稿未变；取消会舍弃本次计算。');
    }));
    if (operation !== state.operation) return;
    if (result.sequenceInfeasible !== undefined) {
      const infeasible = result.sequenceInfeasible;
      const strictOnly = infeasible?.method === 'zero-window-pruned-dp' && infeasible.minimumPenalty === null
        && state.model?.mode === 'liftplan' && !Object.hasOwn(budget, 'maxChangedCells');
      if ((!strictBound && !strictProfile) || !infeasible || !strictOnly && !strictProfile && (!Number.isSafeInteger(infeasible.minimumPenalty) || infeasible.minimumPenalty < 1
        || !Number.isSafeInteger(infeasible.violationCount) || infeasible.violationCount < 1
        || !Number.isSafeInteger(infeasible.longestWarp) || !Number.isSafeInteger(infeasible.longestWeft))
        || strictProfile && (!infeasible.profile || !Number.isSafeInteger(infeasible.violationCount)
          || (infeasible.preservedPickPeriod ?? null) !== (byId('profile-preserve-period').checked
            ? repeatingPickPeriod(state.model) : null)
          || (infeasible.profileInfeasible ? infeasible.minimumChangedCells !== null
            : !Number.isSafeInteger(infeasible.minimumChangedCells)))) {
        throw new Error('严格上限的不可行性结果不完整；当前稿未变。');
      }
      state.nearestPeriodDiagnostic = infeasible.nearestPeriodResult
        ? {context: periodProfileContext(), result: infeasible.nearestPeriodResult} : null;
      state.candidate = null; state.preview = false; state.traceTarget = null; invalidateRaster(); render();
      renderNearestPeriodDiagnostic();
      say(strictProfile ? (infeasible.profileInfeasible
        ? '四类上限在本次动作域、选区与保护条件下不可行'
          + (infeasible.preservedPickPeriod ? '；保持原稿 ' + infeasible.preservedPickPeriod + ' 梭精确循环时'
            + (infeasible.nearestPeriodResult
              ? '最低罚分仍为 ' + infeasible.nearestPeriodResult.minimumPenalty + '，最接近的周期候选至少改 '
                + infeasible.nearestPeriodResult.minimumChangedCells + ' 格；剩余超限段：'
                + Object.entries(infeasible.nearestPeriodResult.counts)
                  .filter(([_key, count]) => count > 0)
                  .map(([key, count]) => ({warpFace: '经面', warpBack: '经背', weftFace: '纬面', weftBack: '纬背'}[key] + ' ' + count + ' 段'))
                  .join('、') + '。'
              : '没有可行的精确周期动作序列。')
            : '；现稿仍有 ' + infeasible.violationCount + ' 段超限。')
        : '四类上限存在严格解，但' + (infeasible.preservedPickPeriod
          ? '在保留原稿 ' + infeasible.preservedPickPeriod + ' 梭周期内，' : '')
          + '至少需改 ' + infeasible.minimumChangedCells + ' 格，超过当前硬改格上限。')
        + '原稿未变，未生成候选。'
        : '严格双向 F=' + state.limit + ' 在本次动作域、选区与保护条件下不可行：'
        + (strictOnly ? '已排除零罚分解，未计算最低正罚分；可用「整段求最低罚分」查看折中候选。'
          : '精确整段搜索的最低罚分为 ' + infeasible.minimumPenalty + '，仍有 ' + infeasible.violationCount + ' 段超限；最优路径最长经向 '
            + infeasible.longestWarp + ' 格、纬向 ' + infeasible.longestWeft + ' 格。') + '当前稿未变，未生成候选。');
      finish(operation); return;
    }
    const candidate = result.candidate;
    if (!candidate || !Array.isArray(candidate.changes)) throw new Error('worker 没有返回完整候选状态。');
    if (sequence && (!candidate.sequence?.complete || (!strictProfile && candidate.sequence.minimumPenalty !== candidate.afterPenalty)
      || candidate.sequence.minimumChangedCells !== candidate.comparison?.changedCellCount)) throw new Error('整段求解证据不完整，不采用候选。');
    if (sequence && candidate.sequence.requireZeroPenalty !== strictBound) throw new Error('严格双向上限选择与求解记录不一致。');
    if (strictBound && candidate.sequence.minimumPenalty !== 0) throw new Error('严格双向候选仍有超限罚分，未展示或采用。');
    if (strictProfile && (!candidate.sequence.profile || candidate.sequence.profile.after.violationCount !== 0
      || candidate.sequence.profile.maxChangedCells !== budget.maxChangedCells
      || (candidate.sequence.profile.preservedPickPeriod ?? null) !== (byId('profile-preserve-period').checked
        ? repeatingPickPeriod(state.model) : null)
      || (candidate.sequence.preservedPickPeriod ?? null) !== (byId('profile-preserve-period').checked
        ? repeatingPickPeriod(state.model) : null))) {
      throw new Error('四类严格候选约束与报告不一致。');
    }
    if ((strictBound || strictProfile) && candidate.changes.length === 0) {
      state.candidate = null; state.preview = false; state.traceTarget = null; invalidateRaster(); render();
      say(strictProfile ? '当前稿已经符合四类浮长上限；改格为零，无需生成或采用候选。'
        : '当前稿已经满足 F=' + state.limit + ' 的经纬双向全稿上限；无需生成或采用候选。');
      finish(operation); return;
    }
    if (Object.hasOwn(budget, 'maxChangedCells') && (candidate.sequence.budgetConstrained !== true
      || candidate.sequence.maxChangedCells !== budget.maxChangedCells
      || candidate.comparison.changedCellCount > budget.maxChangedCells)) throw new Error('候选没有满足所选改格上限，保留当前稿。');
    if (!strictProfile) validateSequenceTradeoffs(candidate);
    if (candidate.status !== 'liftplan-only') { sourceSize(candidate.source); validResponse(candidate); ensureProtected(candidate.model, '这份候选'); }
    if (candidate.iterative) renderRepairTradeoff(candidate.iterative);
    if (targeted) {
      const {search, option} = targeted; const span = search.target;
      if (candidate.beforePenalty !== search.beforePenalty || candidate.afterPenalty !== option.afterPenalty
        || candidate.changes.length !== 1 || candidate.changes[0].row !== option.row
        || candidate.comparison.changedCellCount !== option.changedCells
        || traceFloatTarget(candidate.model, span).longest !== option.remaining) throw new Error('单梭修法未通过全稿复算。');
      state.traceTarget = {...span};
      state.face = span.axis === 'warp' ? span.value === 0 : span.value === 1;
      const offset = option.row * state.model.columns;
      state.row = option.row; state.axis = span.axis;
      state.column = span.axis === 'warp' ? span.line : span.start + candidate.model.cells
        .slice(offset + span.start, offset + span.start + span.length).findIndex((value, index) => value !== state.model.cells[offset + span.start + index]);
      state.detailWindow = null;
      candidate.target = {span, remaining: option.remaining};
    }
    state.model = result.model; state.analysis = result.analysis; state.candidate = candidate;
    state.preview = Boolean(candidate.model); if (state.preview) setRegionDragMode(false, false);
    state.selectedViolation = -1; invalidateRaster(); render();
    if (candidate.model) workspace.show('compare', {focus: true});
    say(candidate.status === 'liftplan-only' ? '只读模式：不提供踏法修补。'
      : sequence ? (strictProfile ? '四类严格搜索已找到零罚分候选；候选未采用。'
        : strictBound ? (candidate.sequence.method === 'zero-window-pruned-dp' && candidate.sequence.patternCount === 0
        ? '原稿已符合双向浮长上限，零格改动。' : '严格双向整段搜索已找到零罚分候选；候选未采用。')
        : '有限动作域整段搜索已完成；最低罚分 ' + candidate.sequence.minimumPenalty + '，候选未采用。') + assessment(candidate.analysis)
        : iterative ? '多轮修补已停止；净改 ' + candidate.changes.length + ' 梭，候选未采用。' + assessment(candidate.analysis)
          : '候选已计算，未采用。' + assessment(candidate.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
  if (targeted) byId('detail-current').focus();
}

async function previewRepairRound() {
  const history = state.candidate?.iterative;
  const round = Number(byId('repair-round-choice').value);
  if (state.busy || state.pending || !history?.checkpoints?.[round] || round === history.selectedRound) return;
  const operation = begin('正在回放第 ' + round + ' 轮并重算完整 WIF；不重新搜索，当前稿不变…');
  try {
    const result = validResponse(await request({type: 'repair-round', source: state.source, limit: state.limit,
      iterative: history, round, startPick: state.start, endPick: state.end,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions}, operation));
    if (operation !== state.operation) return;
    const candidate = result.candidate;
    const checkpoint = history.checkpoints[round];
    if (!candidate?.model || candidate.iterative?.selectedRound !== round
      || candidate.afterPenalty !== checkpoint.penalty
      || candidate.comparison?.changedCellCount !== checkpoint.changedCells
      || candidate.changes?.length !== checkpoint.changedPicks) {
      throw new Error('所选轮次未通过完整稿核对，保留原候选。');
    }
    sourceSize(candidate.source); validResponse(candidate); ensureProtected(candidate.model, '所选轮次');
    state.candidate = candidate; state.preview = true; state.traceTarget = null;
    state.selectedViolation = -1; invalidateRaster(); render();
    workspace.show('compare', {focus: true});
    say('已预览' + (round ? '第 ' + round + ' 轮' : '本次未修改输入稿') + '：净改 '
      + checkpoint.changedCells + ' 格，罚分 ' + checkpoint.penalty + '。尚未采用。' + assessment(candidate.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function acceptCandidate() {
  const candidate = state.candidate;
  if (state.busy || state.pending || hasUnappliedCandidatePicks() || !candidate?.model || !candidate.source || !candidate.changes.length || candidate.status === 'liftplan-only') return;
  const operation = begin('正在重新读取候选完整 WIF，成功后才采用…');
  try {
    const structuralPickChange = candidate.structuralPickChange ?? null;
    const structuralAdoption = Boolean(structuralPickChange);
    const structuralLocks = remapStructuralPicks([...state.lockedPicks], structuralPickChange);
    const structuralRegions = remapStructuralRegions(state.protectedRegions, structuralPickChange);
    const settings = {limit: state.limit, start: structuralAdoption ? 0 : state.start,
      end: structuralAdoption ? candidate.model.rows - 1 : state.end, maxChanges: state.maxChanges,
      lockedPicks: structuralLocks, protectedRegions: structuralRegions,
      ...(structuralAdoption ? {originalSource: candidate.source, structuralPreviousSource: state.source,
        structuralPreviousPickChange: structuralPickChange} : {})};
    if (structuralAdoption) settings.checkpoints = [];
    const result = await loadSource(candidate.source, settings, operation);
    if (operation !== state.operation) return;
    if (!structuralAdoption) ensureProtected(result.model, '采用候选');
    if (structuralAdoption && Number.isSafeInteger(settings.maxChangedCells)) {
      settings.maxChangedCells = Math.min(settings.maxChangedCells, result.model.cells.length);
    }
    const projectBudget = structuralAdoption && Number.isSafeInteger(settings.maxChangedCells)
      ? {maxChangedCells: settings.maxChangedCells} : sequenceBudgetState();
    if (structuralAdoption) {
      createFullProject({source: candidate.source, originalSource: candidate.source, limit: state.limit,
        startPick: settings.start, endPick: settings.end, maxChanges: state.maxChanges,
        lockedPicks: structuralLocks, protectedRegions: structuralRegions,
        structuralPreviousSource: state.source, structuralPreviousPickChange: structuralPickChange, ...projectBudget});
    }
    resetReductionChoice();
    state.previous = structuralAdoption ? '' : state.source; state.structuralPrevious = structuralAdoption ? settings.structuralPreviousSource : '';
    state.structuralPreviousPickChange = structuralAdoption ? structuralPickChange : null;
    state.threadingUndo = null; state.source = candidate.source;
    if (structuralAdoption) state.treadleDelivery = null;
    if (structuralAdoption) {
      state.original = candidate.source; state.start = 0; state.end = result.model.rows - 1;
      state.lockedPicks = new Set(structuralLocks); state.protectedRegions = structuralRegions;
      state.protectedMask = protectedCellMask(structuralRegions, result.model.columns, result.model.rows);
      state.checkpoints = [];
    }
    state.model = result.model; state.analysis = result.analysis; markProjectEdited(); state.review = null; state.handoff = null; state.handoffMerge = null; state.checkpointReview = null; state.targetSearch = null;
    useHandoffProfile(candidate.sequence?.profile?.limits);
    state.candidate = null; state.preview = false;
    if (state.motifs) state.motifs.stale = true;
    invalidateRaster(); render(); workspace.show('deliver', {focus: true});
    say((structuralAdoption ? '已采用含梭序变更的交接候选；工程已切换到新梭序基准，变更前稿可撤销恢复。'
      : '已采用候选；最初载入原稿仍单独保留。') + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function undoAdoption() {
  if (state.busy || state.pending || (!state.previous && !state.structuralPrevious)) return;
  const threadingUndo = state.threadingUndo;
  const structuralUndo = Boolean(state.structuralPrevious && !state.previous);
  const structuralPickChange = state.structuralPreviousPickChange;
  const source = state.previous || state.structuralPrevious;
  const operation = begin('正在重读上一版完整 WIF…');
  try {
    const restoredRows = structuralUndo ? state.model.rows + (structuralPickChange.kind === 'insertion' ? -1 : 1) : null;
    const result = await loadSource(source, {limit: state.limit, end: structuralUndo ? restoredRows - 1 : state.end}, operation);
    if (operation !== state.operation) return;
    if (!structuralUndo) ensureProtected(result.model, '撤销');
    if (threadingUndo) {
      const settings = {limit: state.limit, start: state.start, end: state.end, maxChanges: state.maxChanges,
        lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions,
        shaftOrder: readSheetOrder(), ...sequenceBudgetState(), ...sequenceDomainState(), revertThreading: true};
      state.pending = {result, source, name: state.name, settings};
      renderReplacement();
      say('修前 WIF 已通过当前保护范围的检查；请确认是否恢复。');
      finish(operation);
      byId('replace-cancel').focus();
      return;
    }
    resetReductionChoice();
    if (state.motifs) state.motifs.stale = true;
    state.source = source; state.original = structuralUndo ? source : state.original;
    state.previous = ''; state.structuralPrevious = ''; state.structuralPreviousPickChange = null;
    if (structuralUndo) {
      state.start = 0; state.end = result.model.rows - 1;
      state.lockedPicks = new Set(remapStructuralPicks([...state.lockedPicks], structuralPickChange, true));
      state.protectedRegions = validateProtectedRegions(
        remapStructuralRegions(state.protectedRegions, structuralPickChange, true), result.model.columns, result.model.rows);
      state.protectedMask = protectedCellMask(state.protectedRegions, result.model.columns, result.model.rows);
    }
    state.model = result.model; state.analysis = result.analysis; markProjectEdited(); state.review = null; state.handoff = null; state.handoffMerge = null; state.checkpointReview = null; state.targetSearch = null; state.traceTarget = null;
    state.candidate = null; state.preview = false; invalidateRaster(); render();
    say((structuralUndo ? '已撤销结构变更，恢复结构变更前稿。' : '已撤销上次采用；')
      + '当前保护梭不变。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function adoptHandoff() {
  const handoff = state.handoff;
  if (!handoff || state.busy || state.pending || handoff.source !== state.source
    || !handoff.review.sameDimensions) return;
  const operation = begin('正在重新解析已核对的回导稿；当前稿尚未替换…');
  const settings = {limit: state.limit, start: state.start, end: state.end, maxChanges: state.maxChanges,
    lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions,
    ...(state.checkpoints.length ? {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))} : {}),
    originalSource: state.original, ...sequenceDomainState(),
    previousSource: state.source === handoff.returnedSource ? null : state.source,
    ...(state.checkpoints.length ? {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))} : {}), ...sequenceBudgetState()};
  try {
    const result = await loadSource(handoff.returnedSource, settings, operation);
    if (operation !== state.operation) return;
    ensureProtected(result.model, '采用回导稿');
    createFullProject({source: handoff.returnedSource, originalSource: state.original, limit: state.limit,
      startPick: state.start, endPick: state.end, maxChanges: state.maxChanges,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions,
      ...(state.treadleDelivery ? {treadlePlan: state.treadleDelivery.record} : {}),
      previousSource: state.source === handoff.returnedSource ? null : state.source,
      ...(state.checkpoints.length ? {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))} : {}), ...sequenceBudgetState()});
    if (hasUnexportedWork()) {
      state.pending = {result, source: handoff.returnedSource, name: handoff.returnedName, settings, handoffAdoption: true};
      renderReplacement(); say('回导稿已复核，但当前工程仍有未导出工作。请先保留当前、下载工程或明确放弃。');
      finish(operation); byId('replace-cancel').focus(); return;
    }
    const previous = state.source;
    commit(result, handoff.returnedSource, state.name, settings);
    state.previous = previous;
    if (previous !== handoff.returnedSource) markProjectEdited();
    render();
    say('已采用回导稿为当前稿；原稿仍保留，可继续修补或撤销。' + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function previewHandoffPicks() {
  const handoff = state.handoff;
  const rows = [...(handoff?.selectedRows ?? [])].sort((left, right) => left - right);
  if (!handoff || !rows.length || state.busy || state.pending || handoff.source !== state.source
    || rows.some(row => state.lockedPicks.has(row)) || !canAdoptHandoffPicks(handoff) || !byId('handoff-rescan').hidden) return;
  const floatProfile = handoff.review.profileComparison?.limits;
  const operation = begin('正在逐格复核所选回导梭，并重新扫描组合后的全稿；当前稿未改。');
  try {
    const {candidate} = await request({type: 'select-candidate-picks', source: handoff.source,
      candidateSource: handoff.returnedSource, rows, limit: state.limit, floatProfile, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.source !== handoff.source) return;
    if (candidate?.status !== 'selected-candidate' || candidate.analysis?.limit !== state.limit
      || !sameHandoffProfile(candidate.floatProfile?.limits, floatProfile) || candidate.changes?.length !== rows.length
      || candidate.changes.some((change, index) => change.row !== rows[index])) {
      throw new Error('选择性回导未返回与选择相符的全稿复扫结果。');
    }
    sourceSize(candidate.source); validResponse(candidate); ensureProtected(candidate.model, '选择性回导');
    state.candidate = {...candidate, status: 'handoff-picks'};
    const offset = rows[0] * state.model.columns;
    state.row = rows[0]; state.column = candidate.model.cells.slice(offset, offset + state.model.columns)
      .findIndex((value, column) => value !== state.model.cells[offset + column]);
    state.preview = true; state.traceTarget = null; state.selectedViolation = -1; state.detailWindow = null;
    setRegionDragMode(false, false); invalidateRaster(); render(); workspace.show('compare', {focus: true});
    say('已复扫 ' + rows.length + ' 梭回导组合；当前稿未改，采用前请查看浮长与改格。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

function formatByteSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KiB';
  return (bytes / 1024 / 1024).toFixed(2) + ' MiB';
}

function download(contents, type, suffix, exactFilename = null) {
  const stem = (state.name || 'floatkeeper').replace(/[.](wif|json|zip)$/i, '').replace(/-(project-package|handoff)$/iu, '');
  const blob = new Blob([typeof contents === 'string' ? encoder.encode(contents) : contents], {type}); const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = exactFilename ?? stem + suffix; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

const colorwayDraft = {source: null, file: null, result: null};
const manualColorDraft = {source: null, result: null, history: [], edits: 0};

function renderColorwayControls(idle) {
  if (colorwayDraft.source !== state.source) {
    Object.assign(colorwayDraft, {source: state.source, file: null, result: null});
    byId('colorway-status').textContent = state.source ? '选择另一份 WIF 作为配色来源。' : '先载入底稿，再选择配色 WIF。';
  }
  for (const id of ['colorway-axis', 'colorway-alignment', 'colorway-donor']) byId(id).disabled = !idle;
  byId('colorway-result').hidden = !colorwayDraft.result;
  byId('colorway-download').disabled = !idle || !colorwayDraft.result;
}

function renderManualPaintControls(idle) {
  if (manualColorDraft.source !== state.source) {
    Object.assign(manualColorDraft, {source: state.source, result: null, history: [], edits: 0});
    byId('colorway-paint-status').textContent = state.source
      ? '选择经线／纬梭、WIF 编号范围和 RGB；每次预览都保留上一份未采用的色段。'
      : '先载入底稿，再选一个编号范围和颜色。';
  }
  const axis = byId('colorway-paint-axis').value;
  const maximum = state.model ? axis === 'warp' ? state.model.columns : state.model.rows : 1;
  const start = byId('colorway-paint-start'); const end = byId('colorway-paint-end');
  start.max = String(maximum); end.max = String(maximum);
  for (const id of ['colorway-paint-axis', 'colorway-paint-start', 'colorway-paint-end', 'colorway-paint-rgb', 'colorway-paint-preview']) {
    byId(id).disabled = !idle;
  }
  byId('colorway-paint-result').hidden = !manualColorDraft.result;
  byId('colorway-paint-undo').disabled = !idle || !manualColorDraft.history.length;
  byId('colorway-paint-clear').disabled = !idle || !manualColorDraft.result;
  byId('colorway-paint-download').disabled = !idle || !manualColorDraft.result;
}

function paintColorway(canvas, model, colors) {
  canvas.width = model.columns;
  canvas.height = model.rows;
  const context = canvas.getContext('2d');
  const image = context.createImageData(model.columns, model.rows);
  for (let row = 0; row < model.rows; row += 1) {
    for (let column = 0; column < model.columns; column += 1) {
      const index = row * model.columns + column;
      const rgb = model.cells[index] ? colors.warp[column] : colors.weft[row];
      const offset = index * 4;
      image.data[offset] = rgb?.[0] ?? 178;
      image.data[offset + 1] = rgb?.[1] ?? 178;
      image.data[offset + 2] = rgb?.[2] ?? 178;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
}

async function previewColorway(file) {
  if (!file || !state.source || state.busy || state.pending) return;
  colorwayDraft.file = file;
  colorwayDraft.result = null;
  const source = state.source;
  const options = {axis: byId('colorway-axis').value, alignment: byId('colorway-alignment').value};
  const status = byId('colorway-status');
  status.textContent = '正在核对 ' + file.name + ' 的色序…';
  const operation = beginReadOnlyTask('正在套用配色并核对所有交点；底稿不改…');
  try {
    if (!file.size || file.size > MAX_BYTES) throw new RangeError('配色稿须为非空 UTF-8 WIF，且不超过 8 MiB。');
    const donor = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    const {colorway} = await request({type: 'apply-wif-colorway', source, donor, options}, operation);
    if (operation !== state.operation || source !== state.source) return;
    paintColorway(byId('colorway-before'), state.model, colorway.before);
    paintColorway(byId('colorway-after'), state.model, colorway.after);
    colorwayDraft.result = colorway;
    const applied = [['warp', '经线'], ['weft', '纬梭']].filter(([axis]) => Object.hasOwn(colorway.repeats, axis))
      .map(([axis, label]) => label + ' × ' + colorway.repeats[axis] + ' 遍（' + colorway.changed[axis] + ' 项颜色变化）');
    status.textContent = file.name + ' · ' + applied.join('、') + '。已核对 ' + colorway.crossings.toLocaleString('zh-CN')
      + ' 个交点与全部穿综、踏法／提综，均与当前稿相同。';
    say('配色预览已完成，可另存独立 WIF；原稿和当前工程未改。');
  } catch (error) {
    if (operation === state.operation) status.textContent = error.message + ' 当前稿未改。';
    finish(operation, error);
    return;
  }
  finish(operation);
}

async function previewDirectColorRange() {
  if (!state.source || state.busy || state.pending) return;
  const axis = byId('colorway-paint-axis').value;
  const start = Number(byId('colorway-paint-start').value);
  const end = Number(byId('colorway-paint-end').value);
  const rgb = /^#([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/iu.exec(byId('colorway-paint-rgb').value)
    ?.slice(1).map(channel => Number.parseInt(channel, 16));
  const source = manualColorDraft.result?.source ?? state.source;
  if (!['warp', 'weft'].includes(axis) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || !rgb || manualColorDraft.history.length >= 64) {
    byId('colorway-paint-status').textContent = manualColorDraft.history.length >= 64
      ? '单份累积预览最多 64 段 RGB 赋值；另存并重新载入 WIF 后可继续。'
      : '请填写有效的 WIF 方向、1 起始整数范围和 RGB 十六进制色值。';
    return;
  }
  const origin = state.source;
  const operation = beginReadOnlyTask('正在涂色并复扫完整 WIF；组织、动作及当前工程不改…');
  try {
    const {paintedColor} = await request({type: 'paint-wif-color-range', source,
      selection: {axis, start, end, rgb}}, operation);
    if (operation !== state.operation || origin !== state.source) return;
    paintColorway(byId('colorway-paint-before'), state.model, paintedColor.before);
    paintColorway(byId('colorway-paint-after'), state.model, paintedColor.after);
    manualColorDraft.history.push(manualColorDraft.result);
    manualColorDraft.result = paintedColor;
    manualColorDraft.edits = manualColorDraft.history.length;
    const label = axis === 'warp' ? '经线' : '纬梭';
    const color = '#' + rgb.map(channel => channel.toString(16).padStart(2, '0')).join('');
    byId('colorway-paint-status').textContent = '第 ' + start + '–' + end + ' ' + label + ' → ' + color
      + '；本次实际更改经线 ' + paintedColor.changed.warp + ' 项、纬梭 ' + paintedColor.changed.weft
      + ' 项 · 已累计 ' + manualColorDraft.edits + ' 段。全部 ' + paintedColor.crossings.toLocaleString('zh-CN')
      + ' 个交点、穿综、系综、踏法／提综均未变化。';
    say('RGB 色段已进入累积未采用预览，可继续添加色段或另存独立 WIF；当前稿未改变。');
  } catch (error) {
    if (operation === state.operation) byId('colorway-paint-status').textContent = error.message + ' 当前稿与累积预览未改变。';
    finish(operation, error);
    return;
  }
  finish(operation);
}

function undoDirectColorRange() {
  if (state.busy || state.pending || state.source !== manualColorDraft.source || !manualColorDraft.history.length) return;
  manualColorDraft.result = manualColorDraft.history.pop();
  manualColorDraft.edits = manualColorDraft.history.length;
  if (manualColorDraft.result) {
    paintColorway(byId('colorway-paint-before'), state.model, manualColorDraft.result.before);
    paintColorway(byId('colorway-paint-after'), state.model, manualColorDraft.result.after);
    byId('colorway-paint-status').textContent = '已撤销上一色段；仍保留 ' + manualColorDraft.edits
      + ' 段未采用预览。当前稿仍未改动，可继续追加或另存。';
  } else {
    byId('colorway-paint-status').textContent = '已撤销唯一色段；预览恢复到底稿，没有待另存的配色改动。';
  }
  say(manualColorDraft.result ? '已撤销上一段未采用 RGB；先前预览仍可继续编辑。'
    : '已撤销直接 RGB 预览；当前 WIF 未改。');
  controls();
}

function clearDirectColorRanges() {
  if (state.busy || state.pending || state.source !== manualColorDraft.source || !manualColorDraft.result) return;
  Object.assign(manualColorDraft, {result: null, history: [], edits: 0});
  byId('colorway-paint-status').textContent = '已清空全部未采用 RGB 色段；底稿从未改动。可重新绘制并预览。';
  say('已清空累积 RGB 预览；底稿与工程未改变。');
  controls();
}

byId('colorway-donor').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = '';
  void previewColorway(file);
});
for (const id of ['colorway-axis', 'colorway-alignment']) {
  byId(id).addEventListener('change', () => { void previewColorway(colorwayDraft.file); });
}
byId('colorway-download').addEventListener('click', () => {
  if (state.busy || state.pending || state.source !== colorwayDraft.source || !colorwayDraft.result) return;
  download(colorwayDraft.result.source, 'text/plain;charset=utf-8', '-colorway.wif');
  say('已发起下载配色 WIF；当前稿未改变。');
});
byId('colorway-paint-axis').addEventListener('change', () => { controls(); });
byId('colorway-paint-preview').addEventListener('click', () => { void previewDirectColorRange(); });
byId('colorway-paint-undo').addEventListener('click', undoDirectColorRange);
byId('colorway-paint-clear').addEventListener('click', clearDirectColorRanges);
byId('colorway-paint-download').addEventListener('click', () => {
  if (state.busy || state.pending || state.source !== manualColorDraft.source || !manualColorDraft.result) return;
  download(manualColorDraft.result.source, 'text/plain;charset=utf-8', '-manual-colors.wif');
  say('已发起下载累积 RGB 配色 WIF；当前稿未改变。');
});

async function downloadActionNormalizationReport() {
  if (!state.source || state.busy || state.pending || state.preview) return;
  const source = state.source;
  try {
    const normalized = normalizeExplicitEmptyActions(source);
    if (normalized === source) {
      say('当前稿没有显式空值或缺失动作行；没有生成兼容化记录。'); return;
    }
    if (state.source !== source) {
      say('当前稿已改变，未导出旧的兼容化记录。', true); return;
    }
    const report = await createActionNormalizationRecord({sourceWif: source, normalizedWif: normalized});
    if (state.source !== source) { say('当前稿已改变，未导出旧的兼容化记录。', true); return; }
    download(JSON.stringify(report, null, 2) + '\n', 'application/json;charset=utf-8', '', 'floatkeeper-action-normalization.json');
    say('已下载兼容化记录 JSON；含补零行、两份 WIF 指纹和重解析语义，不含 WIF 文本。');
  } catch (error) { say('兼容化记录未导出：' + error.message + ' 当前稿未改变。', true); }
}

async function downloadActionNormalizationPackage() {
  if (!state.source || state.busy || state.pending || state.preview) return;
  const source = state.source;
  try {
    const normalized = normalizeExplicitEmptyActions(source);
    if (normalized === source) { say('当前稿没有显式空值或缺失动作行；没有生成兼容化交接包。'); return; }
    const archive = await createActionNormalizationPackage({sourceWif: source, normalizedWif: normalized});
    if (state.source !== source) { say('当前稿已改变，未导出旧的兼容化交接包。', true); return; }
    download(archive, 'application/zip', '', 'floatkeeper-action-normalization.zip');
    say('已打包源 WIF、完整零动作 WIF、兼容化记录和 manifest；原稿未改变。');
  } catch (error) { say('兼容化交接包未导出：' + error.message + ' 当前稿未改变。', true); }
}

async function verifyActionNormalizationFiles() {
  const recordFile = byId('action-normalization-record-file').files?.[0];
  const sourceFile = byId('action-normalization-source-file').files?.[0];
  const normalizedFile = byId('action-normalization-output-file').files?.[0];
  if (!recordFile || !sourceFile || !normalizedFile || state.busy || state.pending) return;
  const operation = ++state.actionNormalizationVerification;
  byId('action-normalization-verify-status').textContent = '正在本机重算两份 WIF 与记录；不读取或替换当前工程…';
  try {
    if (recordFile.size > 1024 * 1024) throw new RangeError('兼容化记录超过 1 MiB；未读取。');
    for (const [file, label] of [[sourceFile, '原稿'], [normalizedFile, '兼容化稿']]) {
      if (file.size > MAX_BYTES) throw new RangeError(label + ' WIF 超过 8 MiB；未读取。');
    }
    const [recordText, sourceBytes, normalizedBytes] = await Promise.all([
      recordFile.arrayBuffer(), sourceFile.arrayBuffer(), normalizedFile.arrayBuffer()
    ]);
    const decode = bytes => new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    const verified = await verifyActionNormalizationRecord({record: decode(recordText),
      sourceWif: decode(sourceBytes), normalizedWif: decode(normalizedBytes)});
    if (operation !== state.actionNormalizationVerification) return;
    const count = Object.values(verified.record.sections).reduce((total, section) => total
      + section.zeroedRows.length + section.insertedRows.length, 0);
    byId('action-normalization-verify-status').textContent = '复核通过：记录指纹与所选原稿／兼容化稿一致；'
      + count + ' 条空值或缺失行均按零动作处理，重新解析后交点与全部动作表示保持一致。未认证文件来源、CAD 或织机兼容性。';
  } catch (error) {
    if (operation === state.actionNormalizationVerification) {
      byId('action-normalization-verify-status').textContent = '复核未通过：' + error.message
        + ' 没有采用文件或更改当前工程。';
    }
  }
}

async function verifyActionNormalizationPackageFile() {
  const file = byId('action-normalization-package-file').files?.[0];
  if (!file || state.busy || state.pending) return;
  const operation = ++state.actionNormalizationVerification;
  byId('action-normalization-verify-status').textContent = '正在读取 ZIP 并重算其中三份文件；不替换当前工程…';
  try {
    const verified = await readActionNormalizationPackage(file);
    if (operation !== state.actionNormalizationVerification) return;
    const count = Object.values(verified.record.sections).reduce((total, section) => total
      + section.zeroedRows.length + section.insertedRows.length, 0);
    byId('action-normalization-verify-status').textContent = 'ZIP 复核通过：manifest、三份文件指纹和完整动作语义一致；'
      + count + ' 条空值或缺失行按零动作处理。当前工程未改变；不认证文件来源、CAD 或织机兼容性。';
  } catch (error) {
    if (operation === state.actionNormalizationVerification) {
      byId('action-normalization-verify-status').textContent = 'ZIP 复核未通过：' + error.message
        + ' 没有采用文件或更改当前工程。';
    }
  }
}

const sourceDropzone = byId('source-dropzone');
function openSourceInput(file) {
  if (file && /[.]ada$/iu.test(file.name)) return readAdaCadRecoveryFile(file);
  return isBitmapFile(file) ? readBitmapFile(file) : openFile(file);
}
let dragDepth = 0;
sourceDropzone.addEventListener('dragenter', event => {
  event.preventDefault();
  if (state.busy || state.pending) return;
  dragDepth += 1; sourceDropzone.classList.toggle('is-dragging', true);
});
sourceDropzone.addEventListener('dragover', event => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
sourceDropzone.addEventListener('dragleave', event => {
  event.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) sourceDropzone.classList.toggle('is-dragging', false);
});
sourceDropzone.addEventListener('drop', event => {
  event.preventDefault(); dragDepth = 0; sourceDropzone.classList.toggle('is-dragging', false);
  if (state.busy || state.pending) return;
  const file = event.dataTransfer?.files?.[0];
  void openSourceInput(file);
});
byId('source-file').addEventListener('change', (event) => { const file = event.target.files?.[0]; event.target.value = ''; void openSourceInput(file); });
byId('adacad-recovery-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void readAdaCadRecoveryFile(file);
});
byId('adacad-recovery-package-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void readAdaCadRecoveryPackageFile(file);
});
byId('adacad-recovery-search').addEventListener('input', () => { renderAdaCadRecovery(); });
byId('adacad-recovery-share-read').addEventListener('click', () => { void readAdaCadShareLink(); });
byId('adacad-recovery-draft').addEventListener('change', () => {
  byId('adacad-recovery-draft').dataset.selectedIndex = byId('adacad-recovery-draft').value;
  renderAdaCadRecoveryPreview();
});
byId('adacad-recovery-audit').addEventListener('click', auditAdaCadRecoveryDraft);
byId('adacad-recovery-open').addEventListener('click', () => { void openAdaCadRecoveryDraft(); });
byId('adacad-recovery-download').addEventListener('click', downloadAdaCadRecoveryDraft);
byId('adacad-recovery-png').addEventListener('click', downloadAdaCadRecoveryPng);
byId('adacad-recovery-package').addEventListener('click', () => { void downloadAdaCadRecoveryPackage(); });
byId('bitmap-file').addEventListener('change', event => { const file = event.target.files?.[0]; event.target.value = ''; void readBitmapFile(file); });
byId('drawdown-text-preview').addEventListener('click', readDrawdownText);
byId('text-weave-preview').addEventListener('click', previewTextWeave);
for (const id of ['text-weave-value', 'text-weave-ends', 'text-weave-font', 'text-weave-font-size',
  'text-weave-threshold', 'text-weave-fill-pattern', 'text-weave-background-pattern']) {
  byId(id).addEventListener('input', () => {
    if (id === 'text-weave-fill-pattern' && textFillStructure
      || id === 'text-weave-background-pattern' && textBackgroundStructure) return;
    invalidateTextWeave();
  });
}
byId('text-weave-fill-current').addEventListener('click', () => useCurrentDraftAsTextWeaveStructure('fill'));
byId('text-weave-background-current').addEventListener('click', () => useCurrentDraftAsTextWeaveStructure('background'));
byId('text-weave-fill-clear').addEventListener('click', () => setTextWeaveStructure('fill', null));
byId('text-weave-background-clear').addEventListener('click', () => setTextWeaveStructure('background', null));
byId('text-weave-fill-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void readTextWeaveStructureFile('fill', file);
});
byId('text-weave-background-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void readTextWeaveStructureFile('background', file);
});
for (const id of ['drawdown-text-columns', 'drawdown-text-value']) byId(id).addEventListener('input', () => {
  if (state.bitmapDraft?.inputKind !== 'matrix') return;
  invalidateTc2PackageProvenance();
  byId('drawdown-text-status').textContent = '文本或经线数已修改；当前预览仍是上次解析结果，请重新解析后再生成。';
  renderBitmapDraft();
});
byId('drawdown-text-orientation').addEventListener('change', () => {
  const draft = state.bitmapDraft;
  if (!draft) return;
  if (draft.inputKind === 'matrix' && (draft.sourceText !== byId('drawdown-text-value').value
    || draft.sourceColumns !== Number(byId('drawdown-text-columns').value))) {
    byId('drawdown-text-status').textContent = '矩阵文本或经线数已修改；请先重新解析，再检查方向预览。';
    renderBitmapDraft();
    return;
  }
  if (draft.orientation !== byId('drawdown-text-orientation').value) invalidateTc2PackageProvenance();
  draft.orientation = byId('drawdown-text-orientation').value;
  renderBitmapDraft();
  if (draft.inputKind === 'matrix') {
    byId('drawdown-text-status').textContent = '已按“' + DRAWDOWN_ORIENTATION_LABELS[draft.orientation]
      + '”更新逐格预览；可继续核对或生成独立 WIF。';
  }
});
byId('drawdown-resample-mode').addEventListener('change', () => {
  invalidateTc2PackageProvenance();
  if (state.bitmapDraft && byId('drawdown-resample-mode').value === 'custom') {
    byId('drawdown-resample-columns').value = String(state.bitmapDraft.columns);
    byId('drawdown-resample-rows').value = String(state.bitmapDraft.rows);
  }
  renderBitmapDraft();
});
for (const id of ['drawdown-resample-columns', 'drawdown-resample-rows', 'drawdown-resample-method']) {
  byId(id).addEventListener('input', () => { invalidateTc2PackageProvenance(); renderBitmapDraft(); });
}
byId('drawdown-shaft-capacity').addEventListener('input', renderBitmapDraft);
byId('bitmap-threshold').addEventListener('input', renderBitmapDraft);
for (const id of ['bitmap-invert', 'bitmap-mirror', 'bitmap-flip']) byId(id).addEventListener('change', renderBitmapDraft);
byId('bitmap-open').addEventListener('click', () => { void importBitmap(); });
byId('bitmap-png-download').addEventListener('click', downloadNormalizedBitmapPng);
byId('bitmap-tc2-download').addEventListener('click', downloadTc2Bitmap);
byId('bitmap-tc2-package-download').addEventListener('click', () => { void downloadTc2Handoff(); });
byId('bitmap-use-reference').addEventListener('click', useBitmapReference);
byId('bitmap-audit-run').addEventListener('click', runBitmapAudit);
byId('bitmap-audit-hypothesis').addEventListener('change', event => selectBitmapHypothesis(event.target.value));
byId('bitmap-audit-next').addEventListener('click', () => stepBitmapAuditCell(1));
byId('bitmap-audit-prev').addEventListener('click', () => stepBitmapAuditCell(-1));
byId('bitmap-audit-locate').addEventListener('submit', event => {
  event.preventDefault();
  const reference = state.bitmapReference;
  if (!reference) return;
  const row = Number(byId('bitmap-audit-row').value), column = Number(byId('bitmap-audit-column').value);
  if (Number.isInteger(row) && Number.isInteger(column) && row >= 1 && row <= reference.rows
    && column >= 1 && column <= reference.columns) locateBitmapAuditCell((row - 1) * reference.columns + column - 1);
});
byId('bitmap-audit-preview').addEventListener('click', event => {
  const reference = state.bitmapReference;
  if (!reference) return;
  const rect = event.currentTarget.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const row = Math.max(0, Math.min(reference.rows - 1, Math.floor((event.clientY - rect.top) / rect.height * reference.rows)));
  const column = Math.max(0, Math.min(reference.columns - 1, Math.floor((event.clientX - rect.left) / rect.width * reference.columns)));
  locateBitmapAuditCell(row * reference.columns + column);
});
byId('bitmap-reconcile-run').addEventListener('click', () => { void reconcileAuditedWif(); });
byId('bitmap-reconcile-pairs').addEventListener('click', () => { void reconcileAuditedWif(true); });
byId('bitmap-reconcile-download').addEventListener('click', downloadReconciledBitmapWif);
byId('bitmap-audit-ada').addEventListener('click', showAdaCadBitmapAudit);
byId('bitmap-audit-download').addEventListener('click', () => { void downloadBitmapAuditRecord(); });
byId('bitmap-reference-download').addEventListener('click', downloadBitmapReference);
byId('bitmap-audit-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void loadBitmapAuditRecord(file);
});
byId('bitmap-audit-wif').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void auditBitmapWifFile(file);
});
byId('bitmap-audit-clear').addEventListener('click', () => {
  if (state.busy || state.pending) return;
  state.bitmapReference = null; state.bitmapAudit = null; state.bitmapAuditRecordSha256 = null;
  renderBitmapAudit();
  say('已清除本页二值核验基准；当前 WIF 未改变。');
});
byId('analyze-profile').addEventListener('click', () => { void analyzeProfile(); });
byId('download-profile').addEventListener('click', () => { void downloadProfile(); });
byId('repeat-seam-scan').addEventListener('click', () => { void analyzeRepeatSeam(); });
byId('repeat-discover').addEventListener('click', () => { void discoverRepeatSeams(); });
for (const axis of ['picks', 'ends']) byId('repeat-discovery-' + axis).addEventListener('click', () => inspectDiscoveredRepeat(axis));
byId('repeat-seam-column').addEventListener('change', renderRepeatSeamEvidence);
for (const id of ['repeat-seam-first', 'repeat-seam-last']) byId(id).addEventListener('input', () => {
  repeatSeam.result = null; repeatSeam.suggestedRange = false; controls();
});
byId('repeat-seam-direction').addEventListener('change', () => {
  byId('repeat-seam-first').value = ''; byId('repeat-seam-last').value = '';
  repeatSeam.result = null; repeatSeam.page = 0; repeatSeam.suggestedRange = false; controls();
});
byId('repeat-seam-page-previous').addEventListener('click', () => {
  if (state.busy || state.pending || repeatSeam.page === 0) return;
  repeatSeam.page -= 1; renderRepeatSeamPage();
});
byId('repeat-seam-page-next').addEventListener('click', () => {
  if (state.busy || state.pending || (repeatSeam.page + 1) * 100 >= (repeatSeam.result?.entries.length ?? 0)) return;
  repeatSeam.page += 1; renderRepeatSeamPage();
});
byId('repeat-seam-tail').addEventListener('click', () => locateRepeatSeam(true));
byId('repeat-seam-head').addEventListener('click', () => locateRepeatSeam(false));
byId('candidate-repeat-seam').addEventListener('click', () => {
  const panel = byId('repeat-seam'); panel.open = true;
  panel.scrollIntoView?.({block: 'start'}); byId('repeat-seam-title').focus();
});
for (const [id] of profileFields) byId(id).addEventListener('input', () => {
  state.profile = null;
  renderProfile();
  controls();
});
byId('open-profile-controls').addEventListener('click', () => {
  const panel = byId('float-profile-controls'); panel.open = true;
  panel.scrollIntoView?.({behavior: 'smooth', block: 'start'});
  byId('float-profile-summary').focus();
});
byId('solve-sequence-profile').addEventListener('click', () => { void repair(null, null, true, false, true, true); });
byId('open-sample').addEventListener('click', () => { void openSample(); });
byId('open-direct-tie-sample-entry').addEventListener('click', () => { void openSample(); });
byId('open-weavedraft-sample').addEventListener('click', () => { void openWeaveDraftSample({focusInspect: true}); });
byId('open-atwater-sample').addEventListener('click', () => { void openAtwaterSample(); });
byId('workspace-save').addEventListener('click', downloadProject);
byId('workspace-undo').addEventListener('click', undoAdoption);
byId('checkpoint-save').addEventListener('click', saveCheckpoint);
byId('checkpoint-delete').addEventListener('click', deleteCheckpoint);
byId('checkpoint-compare').addEventListener('click', () => { void compareCheckpoint(); });
byId('checkpoint-restore').addEventListener('click', () => { void restoreCheckpoint(); });
byId('checkpoint-export').addEventListener('click', exportCheckpoint);
byId('checkpoint-select').addEventListener('change', () => { state.checkpointReview = null; renderCheckpoints(); });
for (const [id, view] of [['nav-workbench', 'inspect'], ['nav-handoff', 'deliver']]) {
  byId(id).addEventListener('click', event => {
    event.preventDefault(); workspace.show(view);
    byId(view === 'deliver' ? 'handoff-title' : 'workspace-title').focus();
  });
}
byId('cancel-task').addEventListener('click', () => {
  if (treadleSourceOperation === state.operation && state.treadleDelivery) {
    state.treadleDelivery.notice = '已取消原稿核对；当前稿未改。';
    state.treadleDelivery.error = false; treadleSourceOperation = null;
  }
  if (handoffOperation === state.operation) byId('handoff-status').textContent = '已取消回导核对；当前稿未变。'
    + (state.handoff ? ' 下方仍是上次成功核对。' : '');
  state.operation += 1; stopWorker(); state.busy = false; say('已取消；当前载入稿和已有原稿保持不变。'); controls();
});
byId('analyze').addEventListener('click', analyze);
byId('repair').addEventListener('click', () => { void repair(); });
byId('improve-draft').addEventListener('click', () => { void repair(null, null, false, true); });
byId('repair-round-choice').addEventListener('change', repairRoundChoice);
byId('preview-repair-round').addEventListener('click', () => { void previewRepairRound(); });
byId('allow-plain-weave').addEventListener('change', () => {
  state.candidate = null; state.preview = false; invalidateRaster(); render();
  say(byId('allow-plain-weave').checked
    ? '已允许下一次多轮搜索预览全平纹候选；候选仍不会自动采用。'
    : '已启用平纹保护：下一步会抹掉非平纹组织时，多轮搜索停在前一份稿。');
});
byId('solve-sequence').addEventListener('click', () => { void repair(null, null, true); });
byId('solve-sequence-strict').addEventListener('click', () => { void repair(null, null, true, false, true); });
byId('sequence-action-domain').addEventListener('change', event => {
  if (state.busy || state.pending || state.model?.mode !== 'liftplan') return;
  const domain = event.target.value;
  if (domain === state.sequenceActionDomain || ![DEFAULT_SEQUENCE_DOMAIN, SUBSET_SEQUENCE_DOMAIN].includes(domain)) return;
  if (domain === SUBSET_SEQUENCE_DOMAIN && state.model.shafts > MAX_SEQUENCE_SUBSET_SHAFTS) {
    event.target.value = state.sequenceActionDomain;
    say('此稿超过 ' + MAX_SEQUENCE_SUBSET_SHAFTS + ' 片综，不能选择任意原综片子集。保留单综片动作域。');
    return;
  }
  state.sequenceActionDomain = domain; state.candidate = null; state.preview = false; state.review = null;
  markProjectEdited();
  invalidateRaster(); render();
  say(state.sequenceActionDomain === 'per-pick-original-shaft-subsets'
    ? '已切换到任意原综片子集精确搜索；保存工程可保留此设置。'
    : '已切回单综片动作域；当前稿未改。');
});
byId('reduce-shafts').addEventListener('click', () => { void reduceShafts(); });
byId('reduce-shafts-float').addEventListener('click', () => { void reduceShaftsFloat(); });
byId('reduce-treadles').addEventListener('click', () => { void reduceTreadles(); });
byId('download-treadle-wif').addEventListener('click', downloadTreadleReduction);
byId('download-treadle-sheet').addEventListener('click', () => { void downloadTreadlePickSheet(); });
byId('download-treadle-package').addEventListener('click', () => { void downloadTreadlePickSheet(true); });
byId('download-delivery-sheet').addEventListener('click', () => { void downloadTreadlePickSheet(false, true); });
byId('download-delivery-package').addEventListener('click', () => { void downloadTreadlePickSheet(true, true); });
byId('verify-treadle-source-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void verifyTreadleSourceFile(file);
});
for (const id of ['treadle-limit', 'treadle-press-limit']) byId(id).addEventListener('change', () => {
  if (state.busy || state.pending) return;
  state.treadleReduction = null;
  render();
});
byId('reduction-allow-plain-weave').addEventListener('change', () => {
  if (state.busy || state.pending) return;
  if (state.reduction) state.reduction = {...state.reduction, floatResult: null, floatKey: null, display: 'base', rendered: null};
  render();
  say(byId('reduction-allow-plain-weave').checked
    ? '下一次按 F 重选允许纯平纹候选；少综分组与当前稿未改。'
    : '下一次按 F 重选将阻止非平纹稿压成纯平纹；其他花样仍需另行保护。');
});
byId('reduction-float-base').addEventListener('click', () => {
  if (state.busy || !state.reduction?.result) return;
  state.reduction.display = 'base'; state.reduction.rendered = null; render();
  say('已切回原综分组下最少改格方案；仍未替换当前稿。');
});
byId('reduction-shafts').addEventListener('change', () => {
  if (state.busy || state.pending) return;
  state.reduction = null; render(); say('少综目标已改变，原穿综与当前 WIF 未改。请重新比较。');
});
byId('reduction-pick').addEventListener('change', () => {
  if (state.busy || state.pending || !state.reduction) return;
  const view = state.reduction; const row = Number(byId('reduction-pick').value);
  if (!Number.isSafeInteger(row) || row < 0 || row >= state.model.rows) return;
  view.row = row; view.column = view.changedRows.find(entry => entry.row === row)?.first ?? 0;
  renderShaftReduction(); scheduleDraw();
});
byId('reduction-overview-changes').addEventListener('change', () => {
  if (state.busy || state.pending) return;
  scheduleDraw();
});
byId('reduction-protect-window').addEventListener('click', () => {
  const view = state.reduction;
  if (!view || state.busy || state.pending || state.preview || byId('reduction-preview').hidden) return;
  const frame = reductionWindow(view);
  state.row = view.row; state.column = view.column; state.detailSize = 16;
  state.detailWindow = {row: frame.firstRow, column: frame.firstColumn, rows: frame.rows, columns: frame.columns};
  state.regionSelection = {startRow: frame.firstRow, endRow: frame.firstRow + frame.rows - 1,
    startColumn: frame.firstColumn, endColumn: frame.firstColumn + frame.columns - 1};
  byId('region-start-row').value = frame.firstRow + 1; byId('region-end-row').value = frame.firstRow + frame.rows;
  byId('region-start-column').value = frame.firstColumn + 1; byId('region-end-column').value = frame.firstColumn + frame.columns;
  byId('detail-size').value = 16; state.face = false; state.traceTarget = null; state.selectedViolation = -1;
  if (state.motifs) state.motifs.stale = true;
  invalidateRaster(); render(); workspace.show('protect'); byId('region-start-row').focus();
  say('已把少综对照的原稿窗口送到保护步骤：' + regionLabel(state.regionSelection)
    + '。尚未添加保护，WIF 与少综候选都未改。可调整范围，再点击“保护这块组织”；确认后须重新计算少综方案。');
});
for (const id of ['reduction-before', 'reduction-after', 'reduction-overview-before', 'reduction-overview-after']) {
  byId(id).addEventListener('click', event => {
    const view = state.reduction; const overview = view?.overviewFrames?.[id]; const frame = overview ?? view?.frames?.[id];
    if (!frame || state.busy || state.pending || byId('reduction-preview').hidden) return;
    const bounds = byId(id).getBoundingClientRect();
    const column = Math.floor((event.clientX - bounds.left - (overview ? frame.left : 22)) / frame.scale);
    const row = Math.floor((event.clientY - bounds.top - (overview ? frame.top : 8)) / frame.scale);
    if (column < 0 || column >= (overview ? state.model.columns : frame.columns)
      || row < 0 || row >= (overview ? state.model.rows : frame.rows)) return;
    view.row = (overview ? 0 : frame.firstRow) + row; view.column = (overview ? 0 : frame.firstColumn) + column;
    renderShaftReduction(); scheduleDraw();
  });
  byId(id).addEventListener('keydown', event => {
    const view = state.reduction;
    if (!view || state.busy || state.pending || byId('reduction-preview').hidden || event.altKey || event.ctrlKey || event.metaKey
      || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); const amount = event.shiftKey ? 8 : 1;
    if (event.key === 'ArrowUp') view.row = Math.max(0, view.row - amount);
    if (event.key === 'ArrowDown') view.row = Math.min(state.model.rows - 1, view.row + amount);
    if (event.key === 'ArrowLeft') view.column = Math.max(0, view.column - amount);
    if (event.key === 'ArrowRight') view.column = Math.min(state.model.columns - 1, view.column + amount);
    renderShaftReduction(); scheduleDraw();
  });
}
byId('download-reduction').addEventListener('click', () => {
  const result = state.reduction?.display === 'float' ? state.reduction.floatResult : state.reduction?.result;
  if (state.busy || state.pending || result?.status !== 'optimal') return;
  download(result.source, 'text/plain;charset=utf-8', '-' + result.shaftCount + 'shafts-rethreaded.wif');
  say('已另存少综 WIF；当前工程与原穿综未改。新稿需要重新穿综和实际机台核对，不是原踏法替换件。');
});
byId('open-reduction').addEventListener('click', () => {
  const result = state.reduction?.display === 'float' ? state.reduction.floatResult : state.reduction?.result;
  if (state.busy || state.pending || result?.status !== 'optimal') return;
  const stem = state.name.replace(/[.](wif|json|zip)$/i, '');
  state.pending = {result, source: result.source, name: stem + '-' + result.shaftCount + 'shafts-rethreaded.wif',
    settings: {rethreaded: true, limit: state.limit, start: 0, end: result.rows - 1, maxChanges: 8,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions.map(region => ({...region}))}};
  renderReplacement(); controls(); byId('replace-cancel').focus();
  say('少综稿已验证，尚未替换。先保存当前工程或取消；明确确认后才以新穿综开始独立工程。');
});
byId('sequence-budget').addEventListener('input', () => {
  if (state.busy || state.pending || state.model?.mode !== 'liftplan') return;
  try { state.maxChangedCells = readSequenceBudget(); } catch {}
  markProjectEdited(); state.review = null; state.candidate = null; state.preview = false;
  state.traceTarget = null; invalidateRaster(); render();
  say(renderSequenceBudget() ? '整段提综的交点改动上限已更新；只在下一次整段求解使用，当前 WIF 未改。'
    : '改格上限尚未有效；不能整段求解或另存工程，当前 WIF 保持不变。');
});
byId('profile-max-changed-cells').addEventListener('input', () => {
  if (state.busy || state.pending || !state.model || state.model.mode === 'liftplan') return;
  const valid = renderProfileChangedCellBudget();
  state.candidate = null; state.preview = false; state.traceTarget = null;
  invalidateRaster(); render();
  say(valid ? '四类严格求解的净改格上限已更新；仅用于下一次四类求解，当前稿未改。'
    : '四类改格上限无效；修正或清空后再求解，当前稿未改。', !valid);
});
byId('profile-preserve-period').addEventListener('change', () => {
  if (state.busy || state.pending) return;
  state.candidate = null; state.preview = false; state.traceTarget = null; invalidateRaster(); render();
  say(byId('profile-preserve-period').checked
    ? '下一次四类修补将限于输入稿的精确梭序周期；候选仍须人工审阅。当前 WIF 未改。'
    : '下一次四类修补不再限制梭序周期；当前 WIF 未改。');
});
byId('period-nearest-download').addEventListener('click', () => { void downloadNearestPeriodDiagnostic(); });
byId('download-sequence-report').addEventListener('click', () => { void downloadSequenceReport(); });
byId('sequence-record-file').addEventListener('change', event => {
  const file = event.target.files?.[0];
  byId('sequence-record-status').textContent = file ? '已选 ' + file.name + '；即将在本机按当前 WIF 重放完整求解。' : '请选择完整求解记录 JSON。';
  if (file) void replaySequenceRecordFile(file);
});
byId('download-sequence-package').addEventListener('click', () => { void downloadSequenceHandoff(); });
byId('sequence-package-file').addEventListener('change', event => {
  const file = event.target.files?.[0];
  byId('sequence-record-status').textContent = file ? '已选 ' + file.name + '；即将在本机核清单并重放。' : '请选择序列交接 ZIP。';
  if (file) void receiveSequenceHandoffPackage(file);
});
byId('download-candidate-report').addEventListener('click', () => { void downloadCandidateReport(); });
byId('download-candidate-sheet').addEventListener('click', downloadCandidateSheet);
byId('download-candidate').addEventListener('click', downloadCandidate);
byId('download-candidate-package').addEventListener('click', () => { void downloadCandidatePackage(); });
byId('sequence-tradeoff-choice').addEventListener('input', () => {
  if (state.busy || state.pending || !sequenceTradeoff.evidence) return;
  const index = Number(byId('sequence-tradeoff-choice').value);
  if (!Number.isInteger(index) || index < 0 || index >= sequenceTradeoff.evidence.tradeoffs.length) return;
  sequenceTradeoff.index = index; renderSequenceTradeoff(); scheduleDraw();
});
for (const [id, direction] of [['sequence-tradeoff-previous', -1], ['sequence-tradeoff-next', 1]]) {
  byId(id).addEventListener('click', () => {
    if (state.busy || state.pending || !sequenceTradeoff.evidence) return;
    sequenceTradeoff.index = Math.max(0, Math.min(sequenceTradeoff.evidence.tradeoffs.length - 1, sequenceTradeoff.index + direction));
    renderSequenceTradeoff(); scheduleDraw();
  });
}
byId('sequence-tradeoff-use').addEventListener('click', () => {
  if (state.busy || state.pending || !sequenceTradeoff.evidence) return;
  state.maxChangedCells = sequenceTradeoff.evidence.tradeoffs[sequenceTradeoff.index].changedCells;
  byId('sequence-budget').value = state.maxChangedCells;
  markProjectEdited(); state.review = null; state.candidate = null; state.preview = false;
  state.traceTarget = null; invalidateRaster(); render(); workspace.show('repair', {focus: true});
  say('已填入 ' + state.maxChangedCells + ' 格上限，本次未采用候选已清除，当前 WIF 未改。点击整段求解重建此上限的候选后再预览。');
});
byId('find-motifs').addEventListener('click', () => { void findMotifs(); });
byId('motif-match-colors').addEventListener('change', () => {
  if (state.busy || state.pending || state.preview) return;
  if (state.motifs) state.motifs.stale = true;
  renderMotifMatches(); scheduleDraw();
  say('匹配方式已切换，请重新查找；既有保护和当前 WIF 保持不变，未确认勾选不沿用。');
});
byId('region-drag-toggle').addEventListener('click', () => setRegionDragMode(!state.regionDragMode));
for (const id of ['region-start-row', 'region-end-row', 'region-start-column', 'region-end-column']) {
  byId(id).addEventListener('input', () => {
    state.regionSelection = null;
    if (state.motifs) state.motifs.stale = true;
    controls(); scheduleDraw();
  });
}
for (const [id, delta] of [['motif-previous', -1], ['motif-next', 1]]) byId(id).addEventListener('click', () => {
  const preview = activeMotifs();
  if (!preview || state.busy || state.pending || state.preview) return;
  preview.page = Math.max(0, Math.min(Math.ceil(preview.matches.length / 24) - 1, preview.page + delta));
  renderMotifMatches();
});
byId('motif-select-page').addEventListener('click', () => {
  const preview = activeMotifs();
  if (!preview || state.busy || state.pending || state.preview) return;
  const keys = new Set(state.protectedRegions.map(regionKey));
  const indices = preview.matches.slice(preview.page * 24, preview.page * 24 + 24)
    .map((region, offset) => keys.has(regionKey(region)) ? null : preview.page * 24 + offset)
    .filter(index => index !== null && !preview.selected.has(index));
  if (indices.length + preview.selected.size > 64 - state.protectedRegions.length) {
    say('本页全部加入会超过 64 块；请逐块勾选。保护未改。', true); return;
  }
  for (const index of indices) preview.selected.add(index);
  renderMotifMatches(); scheduleDraw();
});
byId('motif-clear').addEventListener('click', () => {
  const preview = activeMotifs();
  if (!preview || state.busy || state.pending || state.preview) return;
  preview.selected.clear(); renderMotifMatches(); scheduleDraw();
});
byId('protect-motifs').addEventListener('click', () => {
  const preview = activeMotifs();
  if (!preview || !preview.selected.size || state.busy || state.pending || state.preview) return;
  try {
    const keys = new Set(state.protectedRegions.map(regionKey));
    const additions = [...preview.selected].sort((first, second) => first - second).map(index => preview.matches[index])
      .filter(region => !keys.has(regionKey(region)));
    const regions = validateProtectedRegions([...state.protectedRegions, ...additions], state.model.columns, state.model.rows);
    updateProtection(regions); preview.selected.clear(); renderMotifMatches(); scheduleDraw();
    say('已批量新增 ' + additions.length + ' 块硬保护；重叠交点只计一次。旧候选已清除，当前 WIF 未改。');
  } catch (error) { say(error.message + ' 保护与当前稿保持不变。', true); }
});
byId('search-target').addEventListener('click', searchTarget);
for (const [id, ending] of [['region-first', 'start'], ['region-last', 'end']]) byId(id).addEventListener('click', () => {
  if (!state.model || state.busy || state.pending || state.preview) return;
  state.regionSelection = null;
  byId('region-' + ending + '-row').value = state.row + 1;
  byId('region-' + ending + '-column').value = state.column + 1;
  if (state.motifs) state.motifs.stale = true;
  renderMotifMatches(); scheduleDraw();
  say('已将第 ' + (state.row + 1) + ' 梭、第 ' + (state.column + 1) + ' 根经线填为'
    + (ending === 'start' ? '起角' : '止角') + '；点击“保护这块组织”才生效。');
});
byId('region-window').addEventListener('click', () => {
  if (!state.model || state.busy || state.pending || state.preview) return;
  state.regionSelection = null;
  const frame = detailFrame();
  byId('region-start-row').value = frame.row + 1; byId('region-end-row').value = frame.row + frame.rows;
  byId('region-start-column').value = frame.column + 1; byId('region-end-column').value = frame.column + frame.columns;
  if (state.motifs) state.motifs.stale = true;
  renderMotifMatches(); scheduleDraw();
  say('已填入当前放大窗口；检查范围后点击“保护这块组织”才生效。');
});
byId('region-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!state.model || state.busy || state.pending || state.preview) return;
  try {
    const region = readRegionForm();
    if (state.protectedRegions.some(existing => Object.keys(region).every(key => region[key] === existing[key]))) {
      say('这块范围已经保护，没有重复添加。'); return;
    }
    updateProtection([...state.protectedRegions, region]);
    say('已保护' + regionLabel(region) + '；同梭区外仍可按原生动作修补。旧候选已清除，当前 WIF 未改。');
  } catch (error) { say(error.message + ' 保护与当前稿保持不变。', true); }
});
byId('pick-treadles').addEventListener('input', syncPickActionKeys);
byId('preview-pick').addEventListener('click', () => {
  const picks = readPickActionInput();
  if (!picks) { say('编号须用逗号分隔的正整数。', true); return; }
  const repeatRaw = byId('pick-repeat-period').value.trim();
  let repeatPeriod = null;
  if (repeatRaw) {
    if (!/^[0-9]+$/u.test(repeatRaw) || Number(repeatRaw) < 1 || !Number.isSafeInteger(Number(repeatRaw))) {
      say('重复周期须为正整数；留空才只改当前梭。', true); return;
    }
    repeatPeriod = Number(repeatRaw);
  }
  void repair({row: state.row, picks, ...(repeatPeriod === null ? {} : {repeatPeriod})});
});
byId('tieup-empty-treadle').addEventListener('change', renderTieupRepair);
byId('preview-tieup-edit').addEventListener('click', () => {
  const treadle = Number(byId('tieup-empty-treadle').value);
  const raw = byId('tieup-edit-shafts').value.trim();
  const tokens = raw ? raw.split(/[，,]/u).map(token => token.trim()) : [];
  if (!Number.isSafeInteger(treadle) || treadle < 1 || tokens.length === 0
    || tokens.some(token => !/^[0-9]+$/u.test(token))) {
    say('请选择一个空踏板，并明确填写至少一片综；编号须用逗号分隔。', true); return;
  }
  void repair({tieupEdit: {treadle, shafts: tokens.map(Number)}});
});
byId('lock-pick').addEventListener('click', () => {
  if (state.busy || !repairable()) return;
  if (state.lockedPicks.has(state.row)) state.lockedPicks.delete(state.row);
  else state.lockedPicks.add(state.row);
  markProjectEdited(); state.review = null; state.targetSearch = null;
  state.candidate = null; state.preview = false; invalidateRaster(); render();
  say('保护梭已更新；旧候选已清除，当前 WIF 未改。');
});
byId('accept-candidate').addEventListener('click', acceptCandidate);
byId('undo-adoption').addEventListener('click', undoAdoption);
byId('adopt-handoff').addEventListener('click', adoptHandoff);
byId('preview-handoff-picks').addEventListener('click', () => { void previewHandoffPicks(); });
byId('download-original').addEventListener('click', () => { if (state.original) download(state.original, 'text/plain;charset=utf-8', '-original.wif'); });
byId('download-current').addEventListener('click', () => { if (!state.busy && state.source) download(state.source, 'text/plain;charset=utf-8', '-current.wif'); });
byId('normalize-empty-actions').addEventListener('click', () => {
  if (!state.source || state.busy || state.pending) return;
  try {
    const normalized = normalizeExplicitEmptyActions(state.source);
    if (normalized === state.source) { say('当前稿没有显式空动作行；没有生成副本。'); return; }
    sourceSize(normalized);
    download(normalized, 'text/plain;charset=utf-8', '-zero-actions-compatible.wif');
    say('已另存完整零动作 WIF 副本。交点、动作含义、综数与梭数未变；这不会替你补完织稿。原稿、当前稿和工程未改；请在目标 CAD 回读核对。');
  } catch (error) { say('未能生成零动作副本：' + error.message + ' 当前稿未改变。', true); }
});
byId('download-action-normalization-report').addEventListener('click', () => { void downloadActionNormalizationReport(); });
byId('download-action-normalization-package').addEventListener('click', () => { void downloadActionNormalizationPackage(); });
for (const id of ['action-normalization-record-file', 'action-normalization-source-file', 'action-normalization-output-file']) {
  byId(id).addEventListener('change', () => {
    state.actionNormalizationVerification += 1;
    byId('action-normalization-verify-status').textContent = '';
    controls();
  });
}
byId('verify-action-normalization').addEventListener('click', () => { void verifyActionNormalizationFiles(); });
byId('action-normalization-package-file').addEventListener('change', () => {
  state.actionNormalizationVerification += 1;
  byId('action-normalization-verify-status').textContent = '';
  void verifyActionNormalizationPackageFile();
});
byId('download-liftplan').addEventListener('click', async () => {
  if (!state.source || state.busy || state.pending) return;
  const operation = begin('正在将已采用当前稿转换为单一提综表示；原稿与当前稿不变…');
  try {
    const {converted} = await request({type: 'liftplan-export', source: state.source}, operation);
    if (operation !== state.operation) return;
    sourceSize(converted?.source);
    download(converted.source, 'text/plain;charset=utf-8', '-liftplan.wif');
    say('已另存 ' + converted.rows + ' 梭提综 WIF；' + (converted.risingShed ? '升综动作表示升起' : '沉综动作表示沉下')
      + '，' + converted.emptyPicks + ' 梭为空动作。原稿、当前稿与未采用候选均未改变；请在目标软件核对。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
});
byId('download-adacad-project').addEventListener('click', async () => {
  if (!state.source || state.busy || state.pending) return;
  const operation = begin('正在生成单稿 AdaCAD 工程并重读核对；不改当前稿…');
  try {
    const includeDrawdown = byId('adacad-project-include-drawdown').checked;
    const {adacadProject} = await request({type: 'adacad-project-export', source: state.source, includeDrawdown}, operation);
    if (operation !== state.operation) return;
    download(adacadProject.source, 'application/json;charset=utf-8', '-adacad.ada');
    byId('adacad-project-status').textContent = '已生成 ' + adacadProject.columns + ' 经 × ' + adacadProject.rows
      + ' 梭 AdaCAD 工程 · ' + formatByteSize(adacadProject.byteLength) + ' · '
      + (includeDrawdown ? '完整 Loom + 兼容压缩交点图' : '只保存完整 Loom，未重复保存压缩交点图')
      + '；交点已由 Loom 重建并逐格验证。';
    say('已发起另存 AdaCAD 工程：' + adacadProject.columns + ' 经 × ' + adacadProject.rows + ' 梭，'
      + adacadProject.shafts + ' 综；'
      + (adacadProject.colorsPreserved ? '保留逐线 RGB 色序' : '原稿无可保留的色序，以结构黑白显示')
      + (includeDrawdown ? '；保留兼容性压缩交点副本' : '；只保存完整 Loom 以缩小文件')
      + '。仅含已采用的当前稿，原文件与工作台未改变。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
});
byId('append-adacad-project').addEventListener('click', () => { byId('adacad-destination-file').click(); });
byId('adacad-destination-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !state.source || state.busy || state.pending) return;
  const operation = begin('正在把已采用的当前稿加入本机 AdaCAD 工程副本…');
  try {
    if (file.size > ADACAD_RECOVERY_LIMITS.bytes) throw new RangeError('原 .ada 工程超过 32 MiB。');
    const baseSource = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    const includeDrawdown = byId('adacad-project-include-drawdown').checked;
    const {adacadProject} = await request({type: 'adacad-project-append', baseSource, source: state.source, includeDrawdown}, operation);
    if (operation !== state.operation) return;
    const stem = file.name.replace(/\.ada$/iu, '') || 'adacad';
    download(adacadProject.source, 'application/json;charset=utf-8', '', stem + '-with-floatkeeper.ada');
    say('已发起另存 AdaCAD 工程副本：保留原 ' + adacadProject.originalNodes + ' 个节点和 '
      + adacadProject.originalOperations + ' 项运算，新增独立节点「' + adacadProject.draftName
      + '」，' + formatByteSize(adacadProject.byteLength) + '，'
      + (includeDrawdown ? '含兼容性压缩交点副本' : '只存 Loom 不重复写交点图') + '。原工程与补纬当前稿未修改。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
});
byId('download-adacad-structure').addEventListener('click', async () => {
  if (!state.source || state.busy || state.pending) return;
  const operation = begin('正在另建 AdaCAD 组织交换副本并逐格核对；当前稿不变…');
  try {
    const {adacadStructure} = await request({type: 'adacad-structure-export', source: state.source}, operation);
    if (operation !== state.operation) return;
    sourceSize(adacadStructure?.source);
    download(adacadStructure.source, 'text/plain;charset=utf-8', '-adacad-structure.wif');
    const zero = adacadStructure.emptyPicks ? '，保留 ' + adacadStructure.emptyPicks + ' 条 TREADLING=0 零动作记录' : '';
    say('已另存 ' + adacadStructure.rows + ' 梭组织交换 WIF，逐格一致，含 ' + adacadStructure.treadles
      + ' 个交换踏板' + (adacadStructure.shedConverted ? '，由沉综转换为升综' : '') + zero
      + '。不含配色及原踏法；当前稿不变。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
});
for (const id of ['megado-filename', 'megado-capacity']) {
  byId(id).addEventListener('input', () => {
    megadoResult = null;
    megadoStock = null;
    byId('megado-results').hidden = true;
    byId('megado-download-wif').disabled = true;
    byId('megado-download-report').disabled = true;
  });
}
byId('megado-stock-positions').addEventListener('input', () => {
  megadoStock = null;
  byId('megado-stock-results').hidden = true;
});
byId('megado-check').addEventListener('click', runMegadoPreflight);
byId('megado-stock-build').addEventListener('click', buildMegadoStockList);
byId('megado-stock-compare').addEventListener('click', () => { compareMegadoStock(true); });
byId('megado-stock-print').addEventListener('click', () => { void downloadMegadoMaterials(false); });
byId('megado-download-package').addEventListener('click', () => { void downloadMegadoMaterials(true); });
byId('megado-stock-reserve').addEventListener('input', () => {
  megadoStock = null;
  byId('megado-stock-results').hidden = true;
  byId('megado-stock-build').disabled = !currentMegadoResult() || state.busy || Boolean(state.pending);
});
byId('megado-download-wif').addEventListener('click', () => {
  const result = currentMegadoResult();
  if (!result || result.status !== 'ready' || state.busy || state.pending) return;
  download(result.output.source, 'text/plain;charset=utf-8', '', result.filename);
  say('已另存 ' + result.filename + '；组织逐梭重解析通过，原稿与工程未改变。请按警告在 Megado 和织机上核对。');
});
byId('megado-download-report').addEventListener('click', async () => {
  const result = currentMegadoResult();
  if (!result || state.busy || state.pending) return;
  try {
    if (megadoStock && !compareMegadoStock(false)) {
      throw new Error('综丝清点输入已改变或未通过检查；请重新生成并核对清点表。');
    }
    const stockSnapshot = megadoStockSnapshot();
    const fingerprint = async source => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(source))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const report = {schema: 'everday-floatkeeper-megado-handoff', version: 1,
      generatedAt: new Date().toISOString(), target: {manufacturer: 'Louët', loom: 'Megado', interface: 'Dobby 2.0', shaftCapacity: result.shaftCapacity},
      source: {...result.original, sha256: await fingerprint(state.source)},
      requestedFilename: result.filename, status: result.status,
      output: result.output ? {filename: result.filename, format: 'WIF 1.1 / LIFTPLAN', columns: result.output.columns,
        rows: result.output.rows, shafts: result.output.shafts, risingShed: result.output.risingShed,
        emptyPicks: result.output.emptyPicks, sha256: await fingerprint(result.output.source)} : null,
      optionalData: result.inventory, blockers: result.blockers, warnings: result.warnings,
      heddleInventory: stockSnapshot ? JSON.parse(stockSnapshot) : null,
      limits: ['Hash values identify these byte strings but do not certify provenance or machine compatibility.',
        'Readings are WIF data only; verify format, shaft order, shed direction and actual hardware manually.']};
    if (currentMegadoResult() !== result || megadoStockSnapshot() !== stockSnapshot) {
      throw new Error('WIF、库存输入或映射声明已改变；清单未下载。');
    }
    download(JSON.stringify(report, null, 2) + '\n', 'application/json;charset=utf-8', '',
      result.filename.slice(0, -4) + '_handoff.json');
    say('已另存带 WIF SHA-256 对照的 Megado 交接清单 JSON；不含 WIF 文本、路径或用户身份。');
  } catch (error) { say('交接清单下载失败：' + error.message + ' 当前稿未改。', true); }
});
byId('review').addEventListener('click', reviewChanges);
function readSheetOrder() {
  const raw = byId('sheet-shaft-order').value.trim();
  if (!raw) return undefined;
  const tokens = raw.split(/[，,\s]+/u);
  const count = state.model?.shafts ?? 0;
  if (tokens.some(token => !/^[0-9]+$/u.test(token)) || tokens.length !== count) {
    throw new RangeError('须从织者侧到后梁依次填写全部 ' + count + ' 个 WIF 综号；不能缺号或重复。');
  }
  const order = tokens.map(Number);
  if (order.some(shaft => !Number.isSafeInteger(shaft) || shaft < 1 || shaft > count) || new Set(order).size !== count) {
    throw new RangeError('综号必须恰好是 1–' + count + ' 的完整置换；当前 WIF 与工程均未改变。');
  }
  return order;
}

function renderSheetOrder() {
  const readout = byId('sheet-order-readout');
  const idle = Boolean(state.model) && !state.busy && !state.pending;
  if (!state.model) {
    readout.textContent = '打开织稿后可声明机台综位；留空按 WIF 原编号导出。';
    byId('export-shaft-order-wif').disabled = true;
    readout.dataset.valid = 'true'; return;
  }
  try {
    const order = readSheetOrder();
    readout.dataset.valid = 'true';
    readout.textContent = order
      ? '已声明从织者侧到后梁的 ' + order.length + ' 个位置：'
        + order.map((shaft, index) => '位置 ' + (index + 1) + '＝WIF ' + shaft).join('；')
        + '。阅读单按此位置显示；另存 WIF 时同步重编号 THREADING/TIEUP/LIFTPLAN，使新 WIF 综 1 对应织者侧位置 1。只适用于目标 CAD 将综 1 解释为织者侧最近位置的配置。'
      : '未声明机台位置：导出仍使用 WIF 的 1–' + state.model.shafts + ' 原综号，不推断前后顺序。';
    byId('export-shaft-order-wif').disabled = !idle || !order;
  } catch (error) {
    byId('export-shaft-order-wif').disabled = true;
    readout.textContent = error.message; readout.dataset.valid = 'false';
  }
}

async function exportShaftOrderWif() {
  if (!state.source || state.busy || state.pending) return;
  let shaftOrder;
  try { shaftOrder = readSheetOrder(); }
  catch (error) { say(error.message + ' 当前稿未改变，未导出 WIF。', true); return; }
  if (!shaftOrder) { say('先声明从织者侧到后梁的完整 WIF 综位置换；未猜测 CAD 或机台顺序。', true); return; }
  const source = state.source;
  const operation = begin('正在按你声明的综位重编号副本；当前稿与工程不变…');
  try {
    const {shaftOrderExport: converted} = await request({type: 'shaft-order-export', source, shaftOrder}, operation);
    if (operation !== state.operation) return;
    if (!converted || state.source !== source || converted.shafts !== state.model.shafts
      || converted.rows !== state.model.rows || converted.columns !== state.model.columns
      || converted.risingShed !== state.model.risingShed
      || JSON.stringify(converted.sourceShaftOrder) !== JSON.stringify(shaftOrder)
      || JSON.stringify(converted.cells) !== JSON.stringify(state.model.cells)
      || JSON.stringify(converted.effectiveLiftplan) !== JSON.stringify(state.model.effectiveLiftplan.map(pick =>
        pick.map(shaft => shaftOrder.indexOf(shaft) + 1).sort((left, right) => left - right)))) {
      throw new Error('重编号 WIF 未通过本机逐格复核，未下载；当前稿未变。');
    }
    sourceSize(converted.source);
    download(converted.source, 'text/plain;charset=utf-8', '-loom-order.wif');
    say('已另存独立综位 WIF：新综号按已声明位置生成，完整穿综、踏序／提综和 ' + converted.cells.length
      + ' 个交点复核通过。当前稿、候选与工程未改；目标 CAD 顺序和实际综位仍须自行核对。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function exportShaftOrderTrials() {
  if (!state.source || state.busy || state.pending || state.model.shafts < 2) return;
  const source = state.source;
  const sourceModel = state.model;
  const operation = begin('正在重编号并复核近侧 1／远侧 1 两份假设；原稿不变…');
  try {
    const response = await request({type: 'shaft-order-trial-package', source}, operation);
    if (operation !== state.operation) return;
    if (!(response.shaftOrderTrialPackage instanceof Uint8Array) || !response.shaftOrderTrialPackage.length
      || state.source !== source || state.model !== sourceModel) {
      throw new Error('方向假设 ZIP 与当前来源 WIF 不一致，未下载。');
    }
    if (operation !== state.operation || state.source !== source) return;
    download(response.shaftOrderTrialPackage, 'application/zip', '-shaft-1-side-trials.zip');
    say('已打包综 1 近侧／远侧两份独立 WIF 假设及逐文件清单。两份输出与来源格网一致；方向仍须在目标 CAD／实体综位核对。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

byId('sheet-shaft-order').addEventListener('input', () => {
  megadoStock = null;
  byId('megado-stock-results').hidden = true;
  renderSheetOrder();
});
byId('export-shaft-order-wif').addEventListener('click', () => { void exportShaftOrderWif(); });
byId('export-shaft-order-trials').addEventListener('click', () => { void exportShaftOrderTrials(); });
byId('open-direct-tie-sample').addEventListener('click', () => { void openSample(); });
byId('weavepoint-mode').addEventListener('change', renderWeavePointMode);
byId('weavepoint-preservation').addEventListener('change', renderWeavePointMode);
for (const [id, reversed] of [['sheet-order-forward', false], ['sheet-order-reverse', true]]) {
  byId(id).addEventListener('click', () => {
    if (!state.model || state.busy || state.pending) return;
    const order = Array.from({length: state.model.shafts}, (_unused, index) => index + 1);
    byId('sheet-shaft-order').value = (reversed ? order.reverse() : order).join(', ');
    megadoStock = null; byId('megado-stock-results').hidden = true;
    renderSheetOrder();
  });
}
byId('sheet-order-clear').addEventListener('click', () => {
  if (state.busy || state.pending) return;
  byId('sheet-shaft-order').value = ''; megadoStock = null; byId('megado-stock-results').hidden = true; renderSheetOrder();
});
function validatePickSheet(sheet, shaftOrder) {
  if (typeof sheet?.html !== 'string' || sheet.columns !== state.model.columns || sheet.rows !== state.model.rows
    || sheet.shafts !== state.model.shafts || sheet.risingShed !== state.model.risingShed
    || !Array.isArray(sheet.picks) || sheet.picks.length !== state.model.rows) throw new Error('逐梭阅读数据不完整。');
  if (shaftOrder ? !Array.isArray(sheet.machineOrder) || sheet.machineOrder.length !== shaftOrder.length
    || sheet.machineOrder.some((shaft, index) => shaft !== shaftOrder[index]) : sheet.machineOrder !== null) {
    throw new Error('阅读综位声明与当前选择不一致。');
  }
}

async function stageThreadingDraft(previousWif, shaftOrder, draft, isCurrent) {
  if (state.source !== previousWif || state.busy || state.pending || !isCurrent()) {
    throw new Error('稿件或登记已变化，请重新核验。');
  }
  const {currentWif, progressText, column, changedPicks, progress} = draft;
  const operation = begin('正在重读单经修正稿，当前工程尚未替换…');
  try {
    const settings = {limit: state.limit, start: state.start, end: state.end, maxChanges: state.maxChanges,
      lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions.map(region => ({...region})), shaftOrder,
      threadingUndo: {previousSource: previousWif, prefixRows: progress.completedThrough},
      ...sequenceBudgetState(), ...sequenceDomainState(), threadingDraft: {column, changedPicks, progress},
      importedThreadingRepairPackage: {previousWif, currentWif, progressText}};
    const result = await loadSource(currentWif, settings, operation);
    if (operation !== state.operation || !isCurrent()) {
      if (operation === state.operation) say('已取消打开单经修正稿；当前工程与登记未改变。');
      return;
    }
    ensureProtected(result.model, '打开单经修正稿');
    const stem = state.name.replace(/[.](wif|json|zip)$/i, '');
    state.pending = {result, source: currentWif, name: stem + '-threading-revised.wif', settings};
    renderReplacement();
    byId('pick-reader').close();
    say('修正副本已就绪；请先选择是否保存旧工程，再打开独立修正工程。');
    byId('replace-cancel').focus();
  } catch (error) {
    if (operation !== state.operation) return;
    say('未打开修正副本；当前工程仍保留。', true);
    throw error;
  } finally { finish(operation); }
}

async function openPickReader() {
  if (!state.source || state.busy || state.pending) return;
  let shaftOrder;
  try { shaftOrder = readSheetOrder(); }
  catch (error) { say(error.message + ' 未进入逐梭阅读。', true); return; }
  const currentWif = state.source;
  const threadingPackage = state.threadingRepairPackage;
  const operation = begin('正在读取已采用当前稿的全部逐梭动作；不含预览候选…');
  try {
    const {sheet} = await request({type: 'pick-sheet', source: currentWif, limit: state.limit,
      ...(shaftOrder ? {shaftOrder} : {})}, operation);
    if (operation !== state.operation) return;
    validatePickSheet(sheet, shaftOrder);
    await pickReader.open(sheet, currentWif, () => operation === state.operation, {
      previousSource: state.previous,
      progressText: state.progressPackage?.progressText ?? null,
      threadingRepairPackage: threadingPackage?.currentWif === currentWif ? threadingPackage : null,
      onResolveThreadingPackage: () => {
        if (state.threadingRepairPackage === threadingPackage) state.threadingRepairPackage = null;
      },
      initialMode: state.progressPackage?.mode ?? 'shafts',
      onOpenThreadingDraft: (draft, isCurrent) => stageThreadingDraft(currentWif, shaftOrder, draft, isCurrent),
      onProtect: completedThrough => {
        if (state.source !== currentWif || state.busy || state.pending) throw new Error('工作台稿件已变化；请关闭阅读台并重新打开当前稿。');
        const lockedPicks = [...state.lockedPicks];
        for (let row = 0; row < completedThrough; row += 1) lockedPicks.push(row);
        state.lockedPicks = new Set(lockedPicks);
        state.candidate = null; state.preview = false; state.review = null; state.targetSearch = null;
        state.traceTarget = null; markProjectEdited();
        state.row = Math.min(completedThrough, state.model.rows - 1); state.axis = 'weft';
        invalidateRaster(); render(); workspace.show('repair', {focus: true});
        byId('pick-reader').close();
        say('已把第 1–' + completedThrough + ' 梭加入当前工程保护；尚未修改 WIF。继续改稿前先保存工程，保护记录不随 WIF 导出。');
      }
    });
    state.progressPackage = null;
    if (operation === state.operation) say('逐梭阅读只读已采用当前稿；梭位书签独立于修补工程。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

byId('open-pick-reader').addEventListener('click', () => { void openPickReader(); });

function renderThreadingImpact() {
  const model = state.model;
  if (threadingImpact.source !== state.source) {
    threadingImpact.source = state.source;
    threadingImpact.result = null;
    threadingImpact.sha256 = '';
    byId('threading-impact-status').textContent = '';
  }
  byId('threading-impact-column').max = model?.columns ?? 1;
  byId('threading-impact-result').hidden = !threadingImpact.result;
  if (!threadingImpact.result) return;
  const result = threadingImpact.result;
  byId('threading-impact-summary').textContent = '第 ' + result.column + ' 根经线：WIF 预期综片 ' + result.expectedShafts.join(' + ')
    + '；现场观测 ' + result.observedShafts.join(' + ') + '。当前逐梭动作不变时，' + result.changedPicks + ' / ' + result.totalPicks + ' 梭的该交点会改变。';
  const body = byId('threading-impact-rows');
  body.replaceChildren();
  const changed = result.rows.filter(row => row.changed);
  if (!changed.length) {
    const row = document.createElement('tr'); const cell = document.createElement('td');
    cell.colSpan = 4; cell.textContent = '没有梭会改变这根经线的二值交点。'; row.append(cell); body.append(row); return;
  }
  for (const item of changed) {
    const row = document.createElement('tr');
    for (const value of [item.pick, item.before, item.after, item.action.join(' + ') || '无']) {
      const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
    }
    body.append(row);
  }
}

async function previewThreadingImpact() {
  if (!state.model || state.busy || state.pending) return;
  const raw = byId('threading-impact-observed').value.trim();
  const tokens = raw ? raw.split(/[，,s]+/u) : [];
  const column = Number(byId('threading-impact-column').value) - 1;
  if (!Number.isSafeInteger(column) || column < 0 || column >= state.model.columns
    || !tokens.length || tokens.some(token => !/^[0-9]+$/u.test(token))) {
    byId('threading-impact-status').textContent = '请输入有效经线号，以及至少一片不重复的现场综片编号。';
    byId('threading-impact-status').dataset.tone = 'error'; return;
  }
  const source = state.source;
  try {
    const result = compareThreadingImpact({threading: state.model.threading, effectiveLiftplan: state.model.effectiveLiftplan,
      risingShed: state.model.risingShed, column, observedShafts: tokens.map(Number), shaftCount: state.model.shafts});
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(source));
    if (state.source !== source) return;
    threadingImpact.result = result;
    threadingImpact.sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    byId('threading-impact-status').textContent = '已完成只读比较；没有改写当前 WIF、工程或保护。';
    byId('threading-impact-status').dataset.tone = 'normal';
    render();
  } catch (error) {
    byId('threading-impact-status').textContent = error.message + ' 当前稿未改变。';
    byId('threading-impact-status').dataset.tone = 'error';
  }
}

byId('threading-impact-preview').addEventListener('click', () => { void previewThreadingImpact(); });
byId('threading-impact-download').addEventListener('click', () => {
  if (!state.model || !threadingImpact.result || !threadingImpact.sha256 || state.busy || state.pending) return;
  const html = createThreadingImpactHtml({sourceSha256: threadingImpact.sha256, columns: state.model.columns,
    rows: state.model.rows, result: threadingImpact.result});
  download(html, 'text/html;charset=utf-8', '-threading-impact.html');
  say('已另存单根经线影响核对卡；不含 WIF 文本或用户身份，也不表示现场已修好。');
});
for (const id of ['threading-impact-column', 'threading-impact-observed']) byId(id).addEventListener('input', () => {
  threadingImpact.result = null; threadingImpact.sha256 = ''; byId('threading-impact-status').textContent = ''; render();
});

function renderWarpWinding(idle) {
  const panel = byId('warp-winding');
  const width = byId('warp-winding-width');
  const order = byId('warp-winding-order');
  const length = byId('warp-winding-length');
  for (const control of [width, order, length]) control.disabled = !idle;
  if (!panel.open) return;
  const output = byId('warp-winding-preview');
  const status = byId('warp-winding-status');
  const button = byId('download-warp-winding');
  button.disabled = true;
  if (state.source !== warpWinding.source) {
    Object.assign(warpWinding, {source: state.source, planner: null, plan: null, options: null});
  }
  if (!state.source) {
    output.hidden = true;
    status.textContent = '请先打开完整 WIF。';
    return;
  }
  const options = [width.value, order.value, length.value, Boolean(length.validity?.badInput)].join('|');
  const meters = millimeters => (millimeters / 1000).toLocaleString('zh-CN', {maximumFractionDigits: 3}) + ' 米';
  const yarnText = (yarn, text) => {
    const item = document.createElement('li');
    if (yarn.rgb) {
      const chip = document.createElement('span');
      chip.className = 'warp-winding-chip';
      chip.setAttribute('aria-hidden', 'true');
      chip.style.backgroundColor = colorLiteral(yarn.rgb);
      item.append(chip);
    }
    const label = yarn.paletteIndex === null ? '色号未知' : '槽 ' + yarn.paletteIndex + ' · ' + colorLiteral(yarn.rgb);
    const line = document.createElement('span');
    line.textContent = label + ' · ' + text;
    item.append(line);
    return item;
  };
  if (options !== warpWinding.options) {
    Object.assign(warpWinding, {options, plan: null, index: 0, renderedIndex: -1});
    try {
      const rawLength = length.value.trim();
      if (length.validity?.badInput || (rawLength && !/^(?:\d{1,4}(?:\.\d{1,3})?|\.\d{1,3})$/u.test(rawLength))) {
        throw new RangeError('单根整经长度须在 0.001–1000 米内，最多三位小数。');
      }
      warpWinding.planner ??= createWarpWindingPlanner(state.source);
      const plan = warpWinding.planner({endsPerBout: Number(width.value), order: order.value,
        lengthPerEndMm: rawLength ? Math.round(Number(rawLength) * 1000) : null});
      warpWinding.plan = plan;
      status.textContent = plan.endCount + ' 根经线 · ' + plan.bouts.length + ' 束 · '
        + (plan.totalLengthMm === null ? '只计根数' : '合计 ' + meters(plan.totalLengthMm))
        + (plan.unknownEnds ? ' · ' + plan.unknownEnds + ' 根色号未知，开绕前请核对' : '');
      byId('warp-winding-yarns').replaceChildren(...plan.yarns.map(yarn => yarnText(yarn, yarn.ends + ' 根'
        + (yarn.lengthMm === null ? '' : ' / ' + meters(yarn.lengthMm)))));
    } catch (error) {
      status.textContent = error.message;
    }
  }
  const plan = warpWinding.plan;
  output.hidden = !plan;
  if (!plan) return;
  const {index} = warpWinding;
  const bout = plan.bouts[index];
  byId('warp-winding-prev').disabled = !idle || index === 0;
  byId('warp-winding-next').disabled = !idle || index === plan.bouts.length - 1;
  button.disabled = !idle;
  if (index === warpWinding.renderedIndex) return;
  warpWinding.renderedIndex = index;
  const range = ({firstEnd, lastEnd}) => firstEnd === lastEnd ? '经线 ' + firstEnd : '经线 ' + firstEnd + '→' + lastEnd;
  byId('warp-winding-position').textContent = '第 ' + bout.number + ' / ' + plan.bouts.length + ' 束 · ' + range(bout) + ' · ' + bout.ends + ' 根';
  byId('warp-winding-runs').replaceChildren(...bout.runs.map(run => yarnText(run, range(run) + ' · ' + run.ends + ' 根')));
}

const updateWarpWinding = () => renderWarpWinding(Boolean(state.source) && !state.busy && !state.pending);
byId('warp-winding').addEventListener('toggle', updateWarpWinding);
for (const id of ['warp-winding-width', 'warp-winding-order', 'warp-winding-length']) byId(id).addEventListener('input', updateWarpWinding);
for (const [id, delta] of [['warp-winding-prev', -1], ['warp-winding-next', 1]]) byId(id).addEventListener('click', () => {
  if (!warpWinding.plan || state.busy || state.pending) return;
  warpWinding.index = Math.min(warpWinding.plan.bouts.length - 1, Math.max(0, warpWinding.index + delta));
  updateWarpWinding();
});
byId('download-warp-winding').addEventListener('click', async () => {
  updateWarpWinding();
  if (!warpWinding.plan || state.source !== warpWinding.source || state.busy || state.pending) return;
  const source = state.source;
  const sourceName = state.name;
  const operation = state.operation;
  byId('download-warp-winding').disabled = true;
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(source)));
    if (source !== state.source || sourceName !== state.name || operation !== state.operation || state.busy || state.pending) return;
    const sourceWifSha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    download(createWarpWindingSheet(warpWinding.plan, {sourceName, sourceWifSha256}), 'text/html;charset=utf-8', '-warp-winding.html');
    say('已下载完整分束清单；未改变当前稿或工程。');
  } catch (error) { say(error.message, true); }
  finally { if (source === state.source && operation === state.operation) updateWarpWinding(); }
});

async function downloadPickSheet(packaged = false) {
  if (!state.source || state.busy || state.pending) return;
  let shaftOrder;
  try { shaftOrder = readSheetOrder(); }
  catch (error) { say(error.message + ' 阅读单未下载，当前稿保持不变。', true); return; }
  const currentWif = state.source;
  const floatLimit = state.limit;
  const operation = begin(packaged ? '正在把已采用当前 WIF 与同稿阅读单打包；不包含预览候选或工程…'
    : '正在将已采用当前稿的全部梭与穿综整理成阅读单；不使用预览候选…');
  try {
    const {sheet} = await request({type: 'pick-sheet', source: currentWif, limit: floatLimit,
      ...(shaftOrder ? {shaftOrder} : {})}, operation);
    if (operation !== state.operation) return;
    validatePickSheet(sheet, shaftOrder);
    if (packaged) {
      const archive = await createHandoffPackage({currentWif, sheetHtml: sheet.html,
        shaftOrder: shaftOrder ?? null, risingShed: sheet.risingShed, floatLimit});
      if (operation !== state.operation) return;
      download(archive, 'application/zip', '-handoff.zip');
    } else download(sheet.html, 'text/html;charset=utf-8', '-pick-sheet.html');
    say((packaged ? '已打包 current.wif、pick-sheet.html 与 SHA-256 校验清单；解压后使用。阅读单含 '
      : '已导出当前稿全部 ') + sheet.rows + ' 梭及 ' + sheet.columns + ' 根经线；原编号'
      + (sheet.risingShed ? '列出应抬起的综片' : '列出应沉下的综片')
      + (shaftOrder ? '，另按你声明的机台综位阅读，原 WIF 编号对照随单附上' : '')
      + '。不含未采用候选，不改变工程保存状态；请核对自己的综号方向后使用。'
      + (packaged ? ' WIF 保留源备注；分享前自行检查。ZIP 不含工程，校验码也不是织造或身份认证。' : ''));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function downloadFullProjectPackage() {
  if (!state.source || state.busy || state.pending) return;
  const revision = state.editRevision;
  const source = state.source;
  const operation = begin('正在打包完整工程、当前稿和逐梭阅读单；不上传文件…');
  try {
    const projectText = JSON.stringify(projectRecord(), null, 2) + '\n';
    const {sheet} = await request({type: 'pick-sheet', source, limit: state.limit}, operation);
    if (operation !== state.operation) return;
    validatePickSheet(sheet, null);
    const archive = await createFullProjectPackage({projectText, sheetHtml: sheet.html});
    if (operation !== state.operation) return;
    download(archive, 'application/zip', '-project-package.zip');
    state.pendingProjectExport = {revision, source, format: '完整工程 ZIP', continueWithReplacement: false};
    say('已发起完整工程 ZIP 下载；确认文件已落盘前，未保存标记和页面离开保护均保留。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
  byId('confirm-project-export').focus();
}
byId('download-project-package').addEventListener('click', () => { void downloadFullProjectPackage(); });
byId('download-pick-sheet').addEventListener('click', () => { void downloadPickSheet(); });
byId('download-handoff-package').addEventListener('click', () => { void downloadPickSheet(true); });
byId('tabby-build').addEventListener('click', () => { void buildTabbyPlan(); });
byId('tabby-download-wif').addEventListener('click', () => { void exportTabby(); });
byId('tabby-clear').addEventListener('click', () => { state.tabby = null; render(); say('已清除 tabby 扩展计划；当前 WIF 未改。'); });
byId('tabby-download-json').addEventListener('click', () => {
  const plan = tabbyPlanCurrent();
  if (plan && !state.busy && !state.pending) download(JSON.stringify(tabbyPlanRecord(plan), null, 2) + '\n', 'application/json;charset=utf-8', '-tabby-plan.json');
});
byId('tabby-download-html').addEventListener('click', () => {
  const plan = tabbyPlanCurrent();
  if (plan && !state.busy && !state.pending) download(tabbyHtml(plan), 'text/html;charset=utf-8', '-tabby-pick-sheet.html');
});
function invalidateTabbyPlan() {
  if (!state.tabby || state.busy || state.pending) return;
  state.tabby = null; render();
  say('tabby 参数已改变，旧扩展结果已清除；当前 WIF 未改，请重新生成。');
}
for (const id of ['tabby-every', 'tabby-placement', 'tabby-cadence', 'tabby-order', 'tabby-action-first', 'tabby-action-second']) {
  byId(id)?.addEventListener('input', invalidateTabbyPlan);
}
byId('tabby-cadence')?.addEventListener('change', invalidateTabbyPlan);
byId('tabby-placement')?.addEventListener('change', invalidateTabbyPlan);
byId('handoff-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void checkHandoff(file);
});
byId('handoff-use-profile').addEventListener('change', controls);
byId('handoff-edit-profile').addEventListener('click', () => {
  byId('float-profile-controls').open = true;
  byId('float-profile-summary').focus();
});
byId('handoff-rescan').addEventListener('click', () => { void rescanHandoffThresholds(); });
byId('handoff-merge-base-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void checkHandoffMergeBase(file);
});
byId('handoff-merge-inserted-pick').addEventListener('change', event => {
  if (!state.handoffMerge?.alignmentCandidates) return;
  state.handoffMerge.insertionSelection = event.target.value;
  byId('handoff-merge-align-confirm').disabled = state.busy || state.pending || !event.target.value;
});
byId('handoff-merge-align-confirm').addEventListener('click', () => { void confirmHandoffMergeAlignment(); });
byId('handoff-merge-mapping-confirm').addEventListener('click', () => { void confirmHandoffMergeTreadleMapping(); });
byId('handoff-merge-mapping-edit').addEventListener('click', () => {
  const merge = state.handoffMerge;
  if (!merge?.review?.explicitTreadleMap || !merge.treadleMappingChoices || state.busy || state.pending
    || state.handoff?.source !== state.source || merge.localSource !== state.source
    || merge.returnedSource !== state.handoff.returnedSource) return;
  state.handoffMerge = {...merge, review: null, preview: null, message: null, page: 0,
    returnedTreadleMap: undefined, returnedConflictRows: new Set(), returnedSections: new Set()};
  renderThreeWayHandoff(); controls();
  byId('handoff-merge-mapping-title').focus();
});

function validHandoffMergeReview(review, handoff) {
  return review && review.columns === handoff.review.before.columns && review.rows === handoff.review.before.rows
    && validReturnedTreadleMap(review.returnedTreadleMap, review.explicitTreadleMap === true)
    && review.counts && Array.isArray(review.entries) && Array.isArray(review.conflictRows)
    && Array.isArray(review.automaticallyImportedRows) && review.sourceSectionChanges
    && ['localOnly', 'returnedOnly', 'converged', 'divergent'].every(key => Array.isArray(review.sourceSectionChanges[key]));
}

async function checkHandoffMergeBase(file) {
  const handoff = state.handoff;
  if (!file || !handoff || state.busy || state.pending || handoff.source !== state.source) return;
  const localSource = handoff.source;
  const returnedSource = handoff.returnedSource;
  const operation = begin('正在用共同基线核对三份 WIF；当前稿与回导稿不变…');
  try {
    if (file.size > MAX_BYTES) throw new RangeError('共同基线 WIF 超过 8 MiB；未截断读取。');
    const baseSource = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    sourceSize(baseSource);
    const {handoffMergeReview: review} = await request({type: 'review-three-way-handoff', baseSource,
      localSource, returnedSource}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.source !== localSource
      || handoff.returnedSource !== returnedSource) return;
    if (review?.status === 'treadle-mapping-required') {
      const {treadleMappingChoices: choices, uniqueTreadleMap: unique} = review;
      const count = state.model.treadles;
      if (review.columns !== handoff.review.before.columns || review.rows !== handoff.review.before.rows
        || review.returnedRows !== handoff.review.after.rows || !Array.isArray(choices) || !Array.isArray(unique)
        || choices.length !== count || unique.length !== count || !choices.some(ids => ids?.length > 1)
        || [...choices].some((ids, index) => !Array.isArray(ids) || !ids.length
          || new Set(ids).size !== ids.length
          || [...ids].some(id => !Number.isSafeInteger(id) || id < 1 || id > count)
          || unique[index] !== (ids.length === 1 ? ids[0] : null))) throw new Error('踏板对号候选不完整。');
      state.handoffMerge = {baseSource, baseName: file.name, localSource, returnedSource,
        treadleMappingChoices: choices, treadleMappingSelection: [...unique]};
      renderThreeWayHandoff();
      say('重复系综不能确定踏板身份；请按你的修改记录确认对号。当前稿不变。');
      finish(operation);
      byId('handoff-merge-mapping-title').focus();
      return;
    }
    if (review?.status === 'alignment-required') {
      if (review.columns !== handoff.review.before.columns || review.rows !== handoff.review.before.rows
        || review.returnedRows !== handoff.review.after.rows || !Array.isArray(review.alignmentCandidates)
        || review.alignmentCandidates.length !== Math.max(review.returnedRows, review.rows)) throw new Error('梭序对齐候选不完整。');
      state.handoffMerge = {baseSource, baseName: file.name, localSource, returnedSource,
        alignmentCandidates: review.alignmentCandidates, alignmentKind: review.alignmentKind,
        reviewRows: review.rows, returnedRows: review.returnedRows,
        insertionSelection: '', returnedInsertionIndex: null, returnedDeletionIndex: null};
      render();
      say(review.alignmentKind === 'deletion'
        ? 'CAD 回导稿比共同基线少一梭；没有猜测删除位置。请按修改记录确认被删的原梭号。'
        : 'CAD 回导稿比共同基线多一梭；没有猜测插入位置。请按修改记录确认回导稿新增梭号。');
      finish(operation);
      render();
      return;
    }
    if (!validHandoffMergeReview(review, handoff)) throw new Error('三方分歧报告不完整。');
    state.handoffMerge = {baseSource, baseName: file.name, localSource, returnedSource, review,
      returnedInsertionIndex: null, returnedConflictRows: new Set(), returnedSections: new Set(), page: 0, preview: null, message: null};
    byId('handoff-merge-preview-status').textContent = '';
    render();
    say('共同基线已在本机核对；同一梭的分支分歧已单独标出，尚未合并或采用。');
  } catch (error) {
    if (operation === state.operation && state.handoff === handoff && state.source === localSource) {
      byId('handoff-merge-status').textContent = '未建立共同基线对照：' + error.message
        + ' 现有本机稿和 CAD 回导稿保持不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}

async function confirmHandoffMergeAlignment() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  const selected = byId('handoff-merge-inserted-pick').value;
  if (!handoff || !merge?.alignmentCandidates || !selected || !/^(?:0|[1-9]\d*)$/u.test(selected)
    || state.busy || state.pending || merge.localSource !== state.source || handoff.returnedSource !== merge.returnedSource) return;
  const selectedIndex = Number(selected);
  const deletion = merge.alignmentKind === 'deletion';
  const operation = begin(deletion ? '正在按你指定的被删基线梭映射重算三方对应…' : '正在按你指定的插入梭映射重算三方对应…');
  try {
    const {handoffMergeReview: review} = await request({type: 'review-three-way-handoff', baseSource: merge.baseSource,
      localSource: merge.localSource, returnedSource: merge.returnedSource,
      ...(deletion ? {returnedDeletionIndex: selectedIndex} : {returnedInsertionIndex: selectedIndex})}, operation);
    if (operation !== state.operation || state.handoffMerge !== merge || state.handoff !== handoff
      || state.source !== merge.localSource || handoff.returnedSource !== merge.returnedSource) return;
    if (!review || review.status === 'alignment-required'
      || (deletion ? review.returnedDeletedPick !== selectedIndex + 1 : review.returnedInsertedPick !== selectedIndex + 1)
      || !validReturnedTreadleMap(review.returnedTreadleMap)
      || !review.counts || !Array.isArray(review.entries) || !Array.isArray(review.conflictRows)) throw new Error('逐梭映射后的三方复核结果不完整。');
    state.handoffMerge = {...merge, review, returnedInsertionIndex: deletion ? null : selectedIndex,
      returnedDeletionIndex: deletion ? selectedIndex : null, alignmentCandidates: null,
      returnedConflictRows: new Set(), returnedSections: new Set(), page: 0, preview: null, message: null};
    render();
    say(deletion ? '已按你确认的基线第 ' + (selectedIndex + 1) + ' 梭建立删除映射；未改动本机稿，尚未生成或采用候选。'
      : '已按你确认的回导第 ' + (selectedIndex + 1) + ' 梭建立插入映射；未改动本机稿，尚未生成或采用候选。');
  } catch (error) {
    if (operation === state.operation && state.handoffMerge === merge) {
      byId('handoff-merge-status').textContent = '梭序映射复核失败：' + error.message + ' 当前稿不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}

async function confirmHandoffMergeTreadleMapping() {
  const handoff = state.handoff;
  const merge = pendingMergeTreadleMapping();
  if (!merge || state.busy || state.pending) return;
  const returnedTreadleMap = selectedMergeTreadleMap(merge);
  if (!returnedTreadleMap) return;
  const operation = begin('正在按你确认的踏板编号对应重算三方分歧；当前稿不变…');
  try {
    const {handoffMergeReview: review} = await request({type: 'review-three-way-handoff', baseSource: merge.baseSource,
      localSource: merge.localSource, returnedSource: merge.returnedSource, returnedTreadleMap}, operation);
    if (operation !== state.operation || state.handoff !== handoff || pendingMergeTreadleMapping() !== merge) return;
    if (!validHandoffMergeReview(review, handoff) || review.explicitTreadleMap !== true
      || JSON.stringify(review.returnedTreadleMap) !== JSON.stringify(returnedTreadleMap)) {
      throw new Error('逐踏板对号后的三方复核结果不完整或映射不一致。');
    }
    state.handoffMerge = {...merge, review, returnedTreadleMap, returnedConflictRows: new Set(),
      returnedSections: new Set(), page: 0, preview: null, message: null};
    renderThreeWayHandoff();
    say('已按你确认的踏板编号对应重新审阅；尚未生成或采用候选。');
  } catch (error) {
    if (operation === state.operation && pendingMergeTreadleMapping() === merge) {
      byId('handoff-merge-status').textContent = '踏板对号复核失败：' + error.message + ' 当前稿不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
  byId('handoff-merge-summary').focus();
}

function mergeRequest(merge) {
  return {type: 'merge-three-way-handoff', baseSource: merge.baseSource, localSource: merge.localSource,
    returnedSource: merge.returnedSource, returnedConflictRows: [...merge.returnedConflictRows].sort((left, right) => left - right),
    returnedSections: [...merge.returnedSections].sort(),
    lockedPicks: [...state.lockedPicks], protectedRegions: state.protectedRegions, limit: state.limit,
    returnedInsertionIndex: merge.returnedInsertionIndex ?? null,
    returnedDeletionIndex: merge.returnedDeletionIndex ?? null,
    ...(merge.returnedTreadleMap ? {returnedTreadleMap: merge.returnedTreadleMap} : {})};
}

async function previewThreeWayHandoff() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  if (!handoff || !merge?.review || state.busy || state.pending || handoff.source !== state.source
    || merge.localSource !== state.source || merge.returnedSource !== handoff.returnedSource) return;
  const operation = begin('正在按共同基线生成独立合并候选，并扫描本机、CAD 与合并后三份全稿…');
  try {
    const result = await request(mergeRequest(merge), operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge
      || state.source !== merge.localSource || handoff.returnedSource !== merge.returnedSource) return;
    const candidate = result?.handoffMerge;
    if (typeof candidate?.source !== 'string' || candidate.sameStructure !== true
      || !Array.isArray(candidate.selectedRows) || !Array.isArray(candidate.automaticallyImportedRows)
      || !Array.isArray(candidate.skippedLockedRows) || !Array.isArray(candidate.returnedConflictRows)
      || !Array.isArray(candidate.keptLocalConflictRows) || !Array.isArray(candidate.changedRows)
      || !result.handoffMergeMetrics || ['local', 'returned', 'merged'].some(key =>
        !Number.isSafeInteger(result.handoffMergeMetrics[key]?.violationCount)
          || !Number.isSafeInteger(result.handoffMergeMetrics[key]?.excessLengthSum))) {
      throw new Error('三方合并候选或全稿扫描结果不完整。');
    }
    if (JSON.stringify(candidate.returnedTreadleMap) !== JSON.stringify(merge.review.returnedTreadleMap)) {
      throw new Error('候选的 CAD 踏板编号映射与审阅不一致。');
    }
    sourceSize(candidate.source);
    merge.preview = {...candidate, metrics: result.handoffMergeMetrics,
      choices: [...mergeRequest(merge).returnedConflictRows],
      returnedSections: [...mergeRequest(merge).returnedSections],
      limit: state.limit, lockedPicks: [...state.lockedPicks].sort((left, right) => left - right),
      protectedRegions: state.protectedRegions.map(region => ({...region}))};
    merge.message = null;
    render();
    say('三方合并候选已完整重读并扫描三份全稿；本机稿和 CAD 回导稿均未改。');
  } catch (error) {
    if (state.handoffMerge === merge) {
      merge.preview = null;
      merge.message = '未能完成三方合并复核：' + error.message + ' 原稿、保护设置与 CAD 回导稿未改变。';
      renderThreeWayHandoff();
    }
    finish(operation, error); return;
  }
  finish(operation);
}

function requireCurrentExplicitTreadleMap(merge, map) {
  if (merge.returnedTreadleMap && JSON.stringify(map) !== JSON.stringify(merge.returnedTreadleMap)) {
    throw new Error('记录的 CAD 踏板对号与当前审阅不一致。');
  }
}

async function downloadThreeWayMergeRecord() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  const preview = merge?.preview;
  if (!handoff || !merge || !preview || state.busy || state.pending || handoff.source !== state.source
    || merge.localSource !== state.source || merge.returnedSource !== handoff.returnedSource) return;
  const operation = begin('正在生成三方合并审计记录；不导出 WIF 文本…');
  try {
    const response = await request({...mergeRequest(merge), type: 'create-three-way-handoff-record'}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge) return;
    if (!response?.record || response.record.format !== 'everone-floatkeeper-three-way-merge-record') {
      throw new Error('三方合并审计记录生成结果不完整。');
    }
    const record = response.record;
    requireCurrentExplicitTreadleMap(merge, record.returnedTreadleMap);
    download(JSON.stringify(record, null, 2) + String.fromCharCode(10),
      'application/json;charset=utf-8', '-three-way-merge.json');
    say('已下载三方合并记录 JSON；仅含文件指纹、逐梭分类、选择与浮长指标，未含 WIF 文本。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function downloadThreeWayMergePackage() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  const preview = merge?.preview;
  if (!handoff || !merge || !preview || state.busy || state.pending || handoff.source !== state.source
    || merge.localSource !== state.source || merge.returnedSource !== handoff.returnedSource) return;
  const operation = begin('正在绑定共同基线、双方分支、已复核合并稿与审计记录…');
  try {
    const result = await request({...mergeRequest(merge), type: 'create-three-way-handoff-record'}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge
      || state.source !== merge.localSource || handoff.returnedSource !== merge.returnedSource) return;
    if (!result?.record || result.record.format !== 'everone-floatkeeper-three-way-merge-record') {
      throw new Error('三方审计记录未能生成。');
    }
    requireCurrentExplicitTreadleMap(merge, result.record.returnedTreadleMap);
    const response = await request({type: 'create-three-way-handoff-package', baseSource: merge.baseSource,
      localSource: merge.localSource, returnedSource: merge.returnedSource,
      recordText: JSON.stringify(result.record, null, 2) + String.fromCharCode(10)}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge
      || state.source !== merge.localSource || handoff.returnedSource !== merge.returnedSource) return;
    if (!(response?.archive instanceof Uint8Array) || response.archive.length === 0) {
      throw new Error('三方交接包未能完整打包。');
    }
    download(response.archive, 'application/zip', '-three-way-merge.zip');
    say('已下载三方交接 ZIP：共同基线、双方分支、重放候选、SHA-256 清单与审计记录已绑定；未采用候选。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

async function receiveThreeWayMergePackage(file) {
  if (!file || !state.model || state.busy || state.pending) return;
  const currentSource = state.source;
  const operation = begin('正在本机核验三方交接 ZIP，并按当前保护条件生成未采用候选…');
  try {
    const bundle = await readThreeWayMergePackage(file);
    if (operation !== state.operation) return;
    if (bundle.localWif !== currentSource) {
      throw new Error('当前已采用 WIF 与交接包的本机分支字节不一致；请先载入完全相同的本机稿后再接收候选。');
    }
    const alignment = bundle.record.formatVersion >= 5 ? bundle.record.alignment : null;
    const structuralMerge = alignment ? {baseSource: bundle.baseWif, returnedSource: bundle.returnedWif,
      returnedConflictRows: bundle.record.selectedReturnedRows.map(row => row - 1),
      returnedSections: bundle.record.selectedReturnedSections ?? [], floatLimit: state.limit,
      returnedInsertedPick: alignment.kind === 'one-returned-insertion' ? alignment.returnedInsertedPick : null,
      returnedDeletedPick: alignment.kind === 'one-returned-deletion' ? alignment.baseDeletedPick : null,
      rows: alignment.returnedPicks} : null;
    const result = await request({type: 'inspect-received-three-way-candidate', source: currentSource,
      candidateSource: bundle.mergedWif, limit: state.limit, lockedPicks: [...state.lockedPicks],
      protectedRegions: state.protectedRegions, ...(structuralMerge ? {structuralMerge} : {})}, operation);
    if (operation !== state.operation) return;
    if (state.source !== currentSource || !result?.candidate?.source
      || result.candidate.source !== bundle.mergedWif) throw new Error('交接核验期间当前稿改变；未载入候选。');
    state.candidate = {...result.candidate, status: 'imported-review', mergeRecord: bundle.record,
      mergeBundleManifest: bundle.manifest};
    state.preview = true; state.traceTarget = null; state.selectedViolation = -1; invalidateRaster();
    render(); workspace.show('compare', {focus: true});
    say('三方交接 ZIP 已重验并载入候选：包内本机分支精确匹配；当前锁定梭和保护花块已再次检查。候选尚未采用。'
      + assessment(state.candidate.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}

byId('verify-handoff-merge-record-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void verifyThreeWayHandoffRecord(file);
});

async function verifyThreeWayHandoffRecord(file) {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  const preview = merge?.preview;
  if (!file || !handoff || !merge || !preview || state.busy || state.pending
    || handoff.source !== state.source || merge.localSource !== state.source
    || merge.returnedSource !== handoff.returnedSource) return;
  const operation = begin('正在用三份原始 WIF 重放合并记录；当前稿不变…');
  try {
    if (file.size > 1024 * 1024) throw new RangeError('三方合并记录 JSON 超过 1 MiB。');
    const recordText = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    const result = await request({type: 'verify-three-way-handoff-record', baseWif: merge.baseSource,
      localWif: merge.localSource, returnedWif: merge.returnedSource, recordText,
      ...(merge.returnedTreadleMap ? {returnedTreadleMap: merge.returnedTreadleMap} : {})}, operation);
    if (operation !== state.operation) return;
    if (state.handoff !== handoff || state.handoffMerge !== merge || state.source !== merge.localSource
      || result?.verified !== true) throw new Error('工作稿、共同基线或合并预览已改变；记录无法绑定当前分支。');
    requireCurrentExplicitTreadleMap(merge, result.record?.returnedTreadleMap);
    byId('handoff-merge-preview-status').textContent = '三方合并记录核验通过：四份文件指纹、梭级选择与全稿浮长均与本机重放一致；候选仍未采用。';
    say('三方合并记录与三份当前 WIF 的完整本机重放一致；没有采用或改写稿件。');
  } catch (error) {
    if (state.handoff === handoff && state.handoffMerge === merge) {
      byId('handoff-merge-preview-status').textContent = '三方合并记录核验未通过：' + error.message + ' 原稿和候选保持不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}

async function adoptThreeWayHandoff() {
  const handoff = state.handoff;
  const merge = state.handoffMerge;
  const preview = merge?.preview;
  if (!handoff || !merge || !preview || state.busy || state.pending || handoff.source !== state.source
    || merge.localSource !== state.source || merge.returnedSource !== handoff.returnedSource
    || preview.source === state.source) return;
  const choices = [...merge.returnedConflictRows].sort((left, right) => left - right);
  if (JSON.stringify(preview.choices) !== JSON.stringify(choices)) return;
  if (JSON.stringify(preview.returnedSections) !== JSON.stringify([...merge.returnedSections].sort())) return;
  const operation = begin('正在用共同基线和原始两份分支重算合并、逐梭与保护约束…');
  try {
    const result = await request(mergeRequest(merge), operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge
      || state.source !== merge.localSource || handoff.returnedSource !== merge.returnedSource) return;
    if (result?.handoffMerge?.source !== preview.source || result.handoffMerge.changedCells !== preview.changedCells
      || JSON.stringify(result.handoffMerge.selectedRows) !== JSON.stringify(preview.selectedRows)
      || JSON.stringify(result.handoffMerge.returnedTreadleMap) !== JSON.stringify(preview.returnedTreadleMap)) {
      throw new Error('三方合并复算与已展示候选不一致。');
    }
    const source = result.handoffMerge.source;
    const structuralPickChange = Number.isSafeInteger(result.handoffMerge.returnedInsertedPick)
      ? {kind: 'insertion', pick: result.handoffMerge.returnedInsertedPick - 1}
      : Number.isSafeInteger(result.handoffMerge.returnedDeletedPick)
        ? {kind: 'deletion', pick: result.handoffMerge.returnedDeletedPick - 1} : null;
    const structuralAdoption = Boolean(structuralPickChange);
    const structuralLocks = remapStructuralPicks([...state.lockedPicks], structuralPickChange);
    const structuralRegions = remapStructuralRegions(state.protectedRegions, structuralPickChange);
    const settings = {limit: state.limit, start: state.start, end: state.end, maxChanges: state.maxChanges,
      lockedPicks: structuralLocks, protectedRegions: structuralRegions,
      ...(structuralAdoption ? {} : {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))}),
      ...(structuralAdoption ? {originalSource: source, structuralPreviousSource: state.source}
        : {originalSource: state.original, previousSource: state.source}), ...sequenceBudgetState(), ...sequenceDomainState()};
    if (structuralAdoption) {
      settings.start = 0;
      settings.end = result.handoffMerge.rows - 1;
      settings.structuralPreviousPickChange = structuralPickChange;
    }
    const loaded = await loadSource(source, settings, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.handoffMerge !== merge
      || state.source !== merge.localSource) return;
    if (!structuralAdoption) ensureProtected(loaded.model, '三方回导合并');
    if (structuralAdoption && Number.isSafeInteger(settings.maxChangedCells)) {
      settings.maxChangedCells = Math.min(settings.maxChangedCells, loaded.model.cells.length);
    }
    const projectBudget = structuralAdoption && Number.isSafeInteger(settings.maxChangedCells)
      ? {maxChangedCells: settings.maxChangedCells} : sequenceBudgetState();
    createFullProject({source, originalSource: structuralAdoption ? source : state.original, limit: state.limit,
      startPick: structuralAdoption ? 0 : state.start,
      endPick: structuralAdoption ? result.handoffMerge.rows - 1 : state.end, maxChanges: state.maxChanges,
      lockedPicks: structuralLocks, protectedRegions: structuralRegions,
      ...(structuralAdoption ? {structuralPreviousSource: state.source, structuralPreviousPickChange: structuralPickChange}
        : {previousSource: state.source}),
      ...(!structuralAdoption && state.checkpoints.length
        ? {checkpoints: state.checkpoints.map(checkpoint => ({...checkpoint}))} : {}),
      ...projectBudget});
    const name = state.name;
    if (hasUnexportedWork()) {
      state.pending = {result: loaded, source, name, settings, handoffAdoption: true};
      renderReplacement();
      say('三方合并已重算并通过现有保护检查，但工程有未导出工作。请先保留当前、下载工程或明确放弃。');
      finish(operation); byId('replace-cancel').focus(); return;
    }
    const previous = state.source;
    commit(loaded, source, name, settings);
    state.previous = structuralAdoption ? '' : previous;
    markProjectEdited();
    state.review = null; state.handoff = null; state.handoffMerge = null;
    render(); workspace.show('deliver', {focus: true});
    say((structuralAdoption ? '已采用含梭序变更的三方合并稿；工程已切换到新梭序基准，结构变更前稿可撤销恢复。'
      : '已采用三方合并稿；本机单独修改、显式选择与安全汇合的梭均已完整重算，原本机稿可撤销恢复。')
      + assessment(state.analysis));
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}
byId('handoff-merge-preview').addEventListener('click', () => { void previewThreeWayHandoff(); });
byId('download-handoff-merge-record').addEventListener('click', () => { void downloadThreeWayMergeRecord(); });
byId('download-handoff-merge-package').addEventListener('click', () => { void downloadThreeWayMergePackage(); });
byId('open-handoff-merge-package-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void receiveThreeWayMergePackage(file);
});
byId('handoff-merge-adopt').addEventListener('click', () => { void adoptThreeWayHandoff(); });
byId('handoff-merge-previous').addEventListener('click', () => {
  const merge = state.handoffMerge;
  if (!merge || state.busy || state.pending || merge.page <= 0) return;
  merge.page -= 1; renderThreeWayHandoff(); controls();
});
byId('handoff-merge-next').addEventListener('click', () => {
  const merge = state.handoffMerge;
  if (!merge || state.busy || state.pending || (merge.page + 1) * handoffMergePageSize >= merge.review.entries.length) return;
  merge.page += 1; renderThreeWayHandoff(); controls();
});
byId('repair-handoff-palette-entries').addEventListener('click', () => { void repairHandoffPaletteEntries(); });
async function repairHandoffPaletteEntries() {
  const handoff = state.handoff;
  if (!handoff || state.busy || state.pending || handoff.source !== state.source
    || handoff.review.colorComparison.status !== 'incomplete'
    || handoff.review.paletteRepair?.status !== 'eligible') return;
  const source = handoff.source;
  const returnedSource = handoff.returnedSource;
  const operation = begin('正在尝试对回导 WIF 单独补齐调色板 Entries；两个输入稿不动…');
  try {
    const {paletteEntriesRepair: result} = await request({type: 'repair-handoff-palette-entries', returnedSource}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.source !== source
      || handoff.returnedSource !== returnedSource) return;
    if (!result || result.sameCore !== true || typeof result.source !== 'string'
      || result.restoredColors?.warp !== handoff.review.after.columns
      || result.restoredColors?.weft !== handoff.review.after.rows) {
      throw new Error('未通过完整重解析和全量逐线颜色核验。');
    }
    const verified = await request({type: 'handoff', source: handoff.source, returnedSource: result.source,
      limit: handoff.review.floatComparison.limit, floatProfile: handoff.review.profileComparison?.limits}, operation);
    if (operation !== state.operation || state.handoff !== handoff || state.source !== source
      || handoff.returnedSource !== returnedSource) return;
    if (verified.handoff?.sameDimensions !== handoff.review.sameDimensions
      || verified.handoff?.sameCrossings !== handoff.review.sameCrossings
      || verified.handoff?.changedCells !== handoff.review.changedCells
      || verified.handoff.colorComparison.status !== 'compared') {
      throw new Error('独立回导核对不一致；两个输入稿未变。');
    }
    handoff.review.paletteRepair = {status: 'ready', source: result.source, value: result.added.value,
      warp: result.restoredColors.warp, weft: result.restoredColors.weft};
    byId('handoff-palette-repair-status').textContent = '修补结果尚未另存；当前稿与原回导稿均未替换。';
    renderHandoffColors(handoff.review.colorComparison, handoff.review.paletteRepair);
    say('只生成已重解析且颜色完整的回导副本预览。当前稿与原回导稿都未替换。');
  } catch (error) {
    if (state.handoff === handoff && state.source === source) {
      byId('handoff-palette-repair-summary').textContent = '未安全生成副本：' + error.message;
      byId('handoff-palette-repair-status').textContent = '输入稿、当前工程和原成功核对均保持不变。';
    }
    finish(operation, error); return;
  }
  finish(operation);
}
byId('download-handoff-palette-entries').addEventListener('click', () => {
  const repair = state.handoff?.review?.paletteRepair;
  if (state.busy || state.pending || typeof repair?.source !== 'string' || state.handoff?.source !== state.source) return;
  download(repair.source, 'text/plain;charset=utf-8', '-palette-entries-repaired-return.wif');
  byId('handoff-palette-repair-status').textContent = '已下载独立副本；当前稿与所选原始回导稿均不变。可重新核对此副本。';
});
byId('fill-handoff-shaft-order').addEventListener('click', () => {
  const handoff = state.handoff;
  const order = uniqueHandoffShaftOrder(handoff);
  if (state.busy || state.pending || !order || handoff.source !== state.source) return;
  const input = byId('handoff-shaft-order');
  input.value = order.join(',');
  input.focus();
});
byId('normalize-handoff-shafts').addEventListener('click', () => { void normalizeHandoffShafts(); });
byId('download-normalized-handoff').addEventListener('click', () => {
  const handoff = state.handoff;
  if (!state.busy && !state.pending && handoff?.source === state.source && handoff.shaftOrder) {
    download(handoff.returnedSource, 'text/plain;charset=utf-8', '-normalized-return.wif');
  }
});
byId('handoff-more').addEventListener('click', () => {
  if (!state.handoff || state.busy || state.pending) return;
  state.handoff.visible += 25; renderHandoff();
});
byId('handoff-clear').addEventListener('click', () => {
  if (state.busy || state.pending) return;
  state.handoff = null; state.handoffMerge = null; renderHandoff(); controls();
  byId('handoff-shaft-order').value = '';
  byId('handoff-status').textContent = handoffPrompt;
  byId('handoff-record-status').textContent = ''; byId('handoff-record-status').dataset.tone = 'normal';
});
byId('handoff-color-filter').addEventListener('change', () => {
  if (!handoffColorView.comparison) return;
  handoffColorView.page = 0;
  renderHandoffColorPage();
});
for (const [direction, offset] of [['prev', -1], ['next', 1]]) {
  const button = byId('handoff-color-' + direction);
  button.addEventListener('click', () => {
    if (button.disabled || !handoffColorView.comparison) return;
    handoffColorView.page += offset;
    renderHandoffColorPage();
    if (button.disabled) byId('handoff-color-page').focus();
  });
}
byId('download-handoff').addEventListener('click', () => {
  if (!state.busy && !state.pending && state.handoff?.source === state.source) {
    download(state.handoff.review.html, 'text/html;charset=utf-8', '-handoff.html');
  }
});
async function downloadHandoffRecord() {
  if (state.busy || state.pending || !state.handoff || state.handoff.source !== state.source) return;
  const handoff = state.handoff; const source = handoff.source; const returned = handoff.returnedSource;
  try {
    const record = await createHandoffReviewRecord({currentWif: source, returnedWif: returned,
      floatLimit: handoff.review.floatComparison.limit,
      floatProfile: handoff.review.profileComparison?.limits,
      returnedShaftOrder: handoff.shaftOrder ?? handoff.mappedOrder ?? null});
    if (state.handoff !== handoff || state.source !== source) {
      say('回导核对已改变，未导出旧记录。', true); return;
    }
    download(JSON.stringify(record, null, 2) + '\n', 'application/json;charset=utf-8', '-handoff-review.json');
    say('已导出回导核对 JSON；不含 WIF 文本、路径、文件名或 HTML。'
      + (handoff.shaftOrder ? '复核时请使用归一副本 WIF，而不是原始回导 WIF。' : ''));
  } catch (error) { say('回导核对记录未导出：' + error.message, true); }
}
byId('download-handoff-record').addEventListener('click', () => { void downloadHandoffRecord(); });
async function downloadHandoffReviewPackage() {
  if (state.busy || state.pending || !state.handoff || state.handoff.source !== state.source) return;
  const handoff = state.handoff; const source = handoff.source; const returned = handoff.returnedSource;
  const operation = begin('正在生成包含两份 WIF、清单与复核 JSON 的交接包…');
  try {
    const record = await createHandoffReviewRecord({currentWif: source, returnedWif: returned,
      floatLimit: handoff.review.floatComparison.limit,
      floatProfile: handoff.review.profileComparison?.limits,
      returnedShaftOrder: handoff.shaftOrder ?? handoff.mappedOrder ?? null});
    const recordText = JSON.stringify(record, null, 2) + String.fromCharCode(10);
    const archive = await createHandoffReviewPackage({currentWif: source, returnedWif: returned,
      reviewHtml: handoff.review.html, recordText,
      returnedShaftOrder: handoff.shaftOrder ?? handoff.mappedOrder ?? null});
    if (operation !== state.operation || state.handoff !== handoff || state.source !== source) {
      say('回导核对已改变，未导出旧交接包。', true); return;
    }
    download(archive, 'application/zip', '-handoff-review.zip');
    say('已导出包含当前稿、回导稿、HTML 清单与 JSON 复核记录的交接包；未采用任何稿件。');
  } catch (error) { finish(operation, error); return; }
  finish(operation);
}
byId('download-handoff-review-package').addEventListener('click', () => { void downloadHandoffReviewPackage(); });
byId('verify-handoff-record-file').addEventListener('change', event => {
  const file = event.target.files?.[0]; event.target.value = ''; void verifyHandoffRecordFile(file);
});
async function verifyHandoffRecordFile(file) {
  const handoff = state.handoff;
  if (!file || !handoff || state.busy || state.pending || handoff.source !== state.source) return;
  const source = state.source; const returned = handoff.returnedSource;
  const operation = begin('正在用当前稿和已选回导稿重新计算核对 JSON；当前稿不变…');
  try {
    if (file.size > MAX_HANDOFF_REVIEW_RECORD_BYTES) throw new RangeError('回导核对 JSON 超过 1 MiB。');
    const recordText = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
    if (operation !== state.operation) return;
    const result = await request({type: 'verify-handoff-record', currentWif: source, returnedWif: returned,
      recordText}, operation);
    if (operation !== state.operation) return;
    if (state.handoff !== handoff || state.source !== source || result?.verified !== true) {
      throw new Error('稿件或成功回导结果已改变；核对记录无效。');
    }
    byId('handoff-record-status').textContent = '核对通过：两个 WIF 哈希、结构字段、坐标变化、八种有限方向假设与浮长摘要均按记录复算一致。'
      + (result.record?.scope?.floatProfile ? ' 四类阈值与首段坐标也通过核对。' : '');
    byId('handoff-record-status').dataset.tone = 'normal';
    say('回导 JSON 与当前稿、已选回导稿的完整本机复算一致；未采用或改动任何稿件。');
  } catch (error) {
    if (state.handoff === handoff && state.source === source) {
      byId('handoff-record-status').textContent = '核对未通过：' + error.message + ' 两份 WIF 和原核对结果保持不变。';
      byId('handoff-record-status').dataset.tone = 'error';
    }
    finish(operation, error); return;
  }
  finish(operation);
}
for (const [direction, offset] of [['previous', -1], ['next', 1]]) {
  const button = byId('candidate-changes-' + direction);
  button.addEventListener('click', () => {
    if (state.busy || state.pending || !changeNavigation.candidate) return;
    const page = changeNavigation.page + offset;
    if (page < 0 || page >= changeNavigation.pageCount) return;
    changeNavigation.page = page;
    byId('candidate-changes-lookup-status').textContent = '';
    renderCandidateChanges(changeNavigation.candidate);
    if (button.disabled) byId('candidate-changes-page-status').focus();
  });
}
byId('candidate-changes-locate').addEventListener('submit', event => {
  event.preventDefault();
  const candidate = changeNavigation.candidate;
  if (state.busy || state.pending || !candidate || changeNavigation.pageCount < 2) return;
  const pick = Number(byId('candidate-changes-pick').value);
  const status = byId('candidate-changes-lookup-status');
  if (!Number.isSafeInteger(pick) || pick < 1 || pick > candidate.model.rows) {
    status.textContent = '请输入 1–' + candidate.model.rows + ' 之间的整数梭号。';
    return;
  }
  const index = candidate.changes.findIndex(change => change.row === pick - 1);
  if (index < 0) {
    status.textContent = '第 ' + pick + ' 梭没有动作变更。';
    return;
  }
  status.textContent = '';
  changeNavigation.page = Math.floor(index / CANDIDATE_CHANGE_PAGE_SIZE);
  renderCandidateChanges(candidate, pick - 1);
});
for (const prefix of ['candidate', 'review']) {
  byId(prefix + '-float-filter').addEventListener('change', event => {
    if (state.busy || state.pending) return;
    const view = state.floatViews.get(prefix);
    if (!view) return;
    view.filter = event.target.value; view.visible = 25;
    renderFloatChanges(prefix, view.comparison);
  });
  byId(prefix + '-float-more').addEventListener('click', () => {
    if (state.busy || state.pending) return;
    const view = state.floatViews.get(prefix);
    if (!view) return;
    view.visible += 25; renderFloatChanges(prefix, view.comparison);
  });
}
byId('download-review').addEventListener('click', () => {
  if (!state.busy && !state.pending && state.review) download(state.review.html, 'text/html;charset=utf-8', '-changes.html');
});
async function downloadReviewRecord() {
  if (state.busy || state.pending || !state.review) return;
  const review = state.review; const original = state.original; const current = state.source;
  const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))),
    byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    const [originalSha256, currentSha256] = await Promise.all([digest(original), digest(current)]);
    if (state.review !== review || state.original !== original || state.source !== current) {
      say('修订记录对应的稿件已改变，未导出。', true); return;
    }
    const text = JSON.stringify(createRevisionRecord(review, {originalSha256, currentSha256}), null, 2) + '\n';
    download(text, 'application/json;charset=utf-8', '-changes.json');
    say('已下载结构化修订记录 JSON；它不含 WIF 文本，可与外部保存的两份 WIF 按 SHA-256 核对。');
  } catch (error) { say('修订记录未导出：' + error.message, true); }
}
byId('download-review-record').addEventListener('click', () => { void downloadReviewRecord(); });
byId('verify-review-record-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || state.busy || state.pending || !state.review) return;
  const review = state.review; const original = state.original; const current = state.source;
  const status = byId('revision-record-status');
  status.textContent = '正在本机重新计算 WIF 身份与完整累计记录…';
  status.dataset.tone = 'normal';
  try {
    if (file.size > MAX_REVISION_RECORD_BYTES) throw new RangeError('修订记录超过 1 MiB。');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > MAX_REVISION_RECORD_BYTES) throw new RangeError('修订记录超过 1 MiB。');
    const record = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    const [originalSha256, currentSha256] = await Promise.all([digest(original), digest(current)]);
    if (state.review !== review || state.original !== original || state.source !== current) {
      status.textContent = '核验期间稿件或报告已改变；没有给出通过结果。';
      status.dataset.tone = 'error';
      return;
    }
    const verified = verifyRevisionRecord(record, review, {originalSha256, currentSha256});
    status.textContent = '核验通过：' + verified.columns + ' 经 × ' + verified.picks + ' 梭 · '
      + verified.changedRows + ' 梭变化 · ' + verified.changedCells + ' 格。两份 WIF 的字节 SHA-256 与本机重算的修订记录完全一致；不代表文件来源或织机适用性。';
    status.dataset.tone = 'normal';
  } catch (error) {
    status.textContent = '核验未通过：' + error.message;
    status.dataset.tone = 'error';
  }
});
function downloadProject(continueWithReplacement = false) {
  if (!state.model || state.busy) return;
  try {
    const revision = state.editRevision;
    const source = state.source;
    const project = projectRecord();
    const text = JSON.stringify(project, null, 2) + String.fromCharCode(10);
    if (encoder.encode(text).byteLength > MAX_PROJECT_BYTES) throw new RangeError('工程 JSON 超过 32 MiB，请分开下载两份 WIF。');
    download(text, 'application/json;charset=utf-8', '-project.json');
    state.pendingProjectExport = {revision, source, format: '工程 JSON',
      continueWithReplacement: Boolean(continueWithReplacement && state.pending)};
    renderReplacement(); controls();
    say('已发起当前工程 JSON 下载；确认文件已落盘前，未保存标记和页面离开保护均保留。');
    byId('confirm-project-export').focus();
  } catch (error) { say(error.message, true); }
}
byId('download-project').addEventListener('click', () => downloadProject(false));
byId('replace-save').addEventListener('click', () => downloadProject(true));
byId('confirm-project-export').addEventListener('click', () => {
  const exported = state.pendingProjectExport;
  if (!exported || exported.source !== state.source || state.busy) {
    say('工程来源已变化；没有将下载标记为已保存。', true); return;
  }
  state.exportedRevision = Math.max(state.exportedRevision, exported.revision);
  state.pendingProjectExport = null;
  const continueWithReplacement = exported.continueWithReplacement && state.pending
    && state.editRevision === exported.revision;
  if (continueWithReplacement) { applyPendingSource(); return; }
  renderReplacement(); controls();
  say(state.editRevision === exported.revision
    ? '已确认该工程文件已在下载目录；当前版本可从此文件恢复。'
    : '已确认下载时的工程版本已落盘；下载之后的更改仍未保存。');
});
byId('dismiss-project-export').addEventListener('click', () => {
  if (!state.pendingProjectExport || state.busy) return;
  state.pendingProjectExport = null;
  renderReplacement(); controls();
  say('未确认工程文件落盘；当前未保存状态和页面离开保护均保留。');
});
byId('replace-cancel').addEventListener('click', () => {
  if (state.pendingProjectExport) state.pendingProjectExport.continueWithReplacement = false;
  state.pending = null; renderReplacement(); controls();
  say('已取消打开新文件；当前稿、原稿、保护梭和上次采用的撤销仍保留。');
});
byId('replace-confirm').addEventListener('click', () => {
  if (!state.pending || state.busy) return;
  applyPendingSource();
});
for (const [id, preview] of [['view-current', false], ['view-candidate', true]]) byId(id).addEventListener('click', () => { if (state.busy || (preview && !state.candidate?.model)) return; state.preview = preview; if (preview) setRegionDragMode(false, false); state.selectedViolation = -1; invalidateRaster(); render(); });
for (const [id, face] of [['face-front', false], ['face-back', true]]) byId(id).addEventListener('click', () => { state.face = face; invalidateRaster(); render(); });
for (const [id, axis] of [['axis-weft', 'weft'], ['axis-warp', 'warp']]) byId(id).addEventListener('click', () => { state.axis = axis; state.traceTarget = null; render(); });
byId('line-number').addEventListener('input', (event) => { if (state.axis === 'weft') state.row = Number(event.target.value) - 1; else state.column = Number(event.target.value) - 1; state.selectedViolation = -1; state.traceTarget = null; render(); });
byId('bad-line').addEventListener('change', (event) => { if (event.target.value === '') return; const line = Number(event.target.value); const analysis = currentView().analysis; const index = analysis.violations.findIndex((span) => span.axis === state.axis && span.line === line); if (index >= 0) jumpTo(analysis.violations[index], index); });
for (const [id, step] of [['previous-violation', -1], ['next-violation', 1]]) byId(id).addEventListener('click', () => {
  const spans = currentView().analysis?.violations; if (!spans?.length) return;
  const index = state.selectedViolation < 0 ? (step > 0 ? 0 : spans.length - 1) : (state.selectedViolation + step + spans.length) % spans.length;
  jumpTo(spans[index], index);
});
for (const id of ['float-limit', 'start-pick', 'end-pick', 'max-changes']) byId(id).addEventListener('input', () => {
  if (state.busy || !state.model) return;
  state.profile = null; state.limit = Number(byId('float-limit').value); state.start = Number(byId('start-pick').value) - 1; state.end = Number(byId('end-pick').value) - 1;
  if (state.start > state.end) { if (id === 'start-pick') state.end = state.start; else state.start = state.end; }
  state.maxChanges = Number(byId('max-changes').value); state.candidate = null; state.preview = false; state.review = null; state.targetSearch = null; state.traceTarget = null; invalidateRaster(); markProjectEdited(); render();
  say(state.analysis.limit !== state.limit ? '上限已更改；图上仍为上次 F=' + state.analysis.limit + ' 的诊断，请点击“分析全稿”更新。' : '修补范围或预算已更新，旧候选已清除。当前 WIF 未改。');
});
byId('canvas-scale').addEventListener('change', scheduleDraw);
byId('color-mode').addEventListener('change', () => { state.colorMode = byId('color-mode').value; invalidateRaster(); render(); });
byId('detail-size').addEventListener('change', () => { state.detailSize = Number(byId('detail-size').value); state.detailWindow = null; scheduleDraw(); });
byId('detail-overlays').addEventListener('change', () => { state.overlays = byId('detail-overlays').checked; invalidateRaster(); render(); });
byId('detail-center').addEventListener('click', () => { state.detailWindow = null; scheduleDraw(); });
byId('detail-locate').addEventListener('submit', event => {
  event.preventDefault();
  if (!state.model || state.busy || !event.currentTarget.reportValidity()) return;
  const row = Number(byId('detail-row').value) - 1; const column = Number(byId('detail-column').value) - 1;
  if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0 || row >= state.model.rows || column >= state.model.columns) return;
  state.row = row; state.column = column; state.detailWindow = null; state.selectedViolation = -1; state.traceTarget = null; render();
  byId('detail-current').focus();
});
for (const id of ['detail-current', 'detail-candidate']) byId(id).addEventListener('click', event => {
  if (state.regionDragMode) return;
  const fit = state.detailFits.get(id);
  if (!state.model || !fit || state.busy) return;
  const bounds = event.currentTarget.getBoundingClientRect();
  const horizontal = event.clientX - bounds.left - fit.left; const vertical = event.clientY - bounds.top - fit.top;
  if (horizontal < 0 || vertical < 0 || horizontal >= fit.width || vertical >= fit.height) return;
  state.row = fit.row + Math.floor(vertical / fit.scale); state.column = fit.column + Math.floor(horizontal / fit.scale);
  state.preview = id === 'detail-candidate'; state.selectedViolation = -1; state.traceTarget = null; render();
});
byId('full-grid').addEventListener('click', (event) => {
  if (state.regionDragMode) return;
  if (!state.model || !state.fit) return;
  const bounds = event.currentTarget.getBoundingClientRect(); const horizontal = event.clientX - bounds.left; const vertical = event.clientY - bounds.top;
  const {left, top, scale, width, height} = state.fit;
  if (horizontal < left || horizontal >= left + width || vertical < top || vertical >= top + height) return;
  state.column = Math.min(state.model.columns - 1, Math.floor((horizontal - left) / scale)); state.row = Math.min(state.model.rows - 1, Math.floor((vertical - top) / scale)); state.selectedViolation = -1; state.traceTarget = null; render();
});
for (const id of ['full-grid', 'detail-current', 'detail-candidate']) {
  byId(id).addEventListener('pointerdown', event => {
    if (!state.regionDragMode || !state.model || state.busy || state.pending || state.preview || event.button !== 0) return;
    const start = pointInCanvas(id, event);
    if (!start) return;
    event.preventDefault();
    const previousSelection = state.regionSelection;
    state.regionSelection = null;
    state.regionDrag = {canvas: id, pointerId: event.pointerId, start, current: start, previousSelection};
    event.currentTarget.setPointerCapture?.(event.pointerId);
    scheduleDraw();
  });
  byId(id).addEventListener('pointermove', event => {
    if (!state.regionDrag || state.regionDrag.canvas !== id || state.regionDrag.pointerId !== event.pointerId) return;
    const current = pointInCanvas(id, event, true);
    if (current) { state.regionDrag.current = current; scheduleDraw(); }
  });
  byId(id).addEventListener('pointerup', finishRegionDrag);
  byId(id).addEventListener('pointercancel', event => {
    if (!state.regionDrag || state.regionDrag.canvas !== id || state.regionDrag.pointerId !== event.pointerId) return;
    state.regionSelection = state.regionDrag.previousSelection;
    state.regionDrag = null; scheduleDraw(); say('拖框已取消；先前选区与保护保持不变。');
  });
}
byId('line-grid').addEventListener('click', (event) => {
  if (!state.model || !state.local) return;
  const bounds = event.currentTarget.getBoundingClientRect(); const offset = Math.floor((event.clientX - bounds.left - 6) / state.local.cellWidth);
  if (offset < 0 || offset >= state.local.count) return;
  if (state.axis === 'weft') state.column = state.local.start + offset; else state.row = state.local.start + offset;
  state.selectedViolation = -1; state.traceTarget = null; render();
});
for (const id of ['full-grid', 'line-grid', 'detail-current', 'detail-candidate']) byId(id).addEventListener('keydown', (event) => {
  if (!state.model || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const distance = event.shiftKey ? 8 : 1;
  if (id === 'line-grid') {
    const key = state.axis === 'weft' ? 'column' : 'row'; const length = state.axis === 'weft' ? state.model.columns : state.model.rows;
    state[key] = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : Math.max(0, Math.min(length - 1, state[key] + (['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1)));
  } else {
    if (event.key === 'ArrowLeft') state.column = Math.max(0, state.column - distance);
    if (event.key === 'ArrowRight') state.column = Math.min(state.model.columns - 1, state.column + distance);
    if (event.key === 'ArrowUp') state.row = Math.max(0, state.row - distance);
    if (event.key === 'ArrowDown') state.row = Math.min(state.model.rows - 1, state.row + distance);
    if (event.key === 'Home') state.column = 0;
    if (event.key === 'End') state.column = state.model.columns - 1;
  }
  state.selectedViolation = -1; state.traceTarget = null; render();
});
if (typeof ResizeObserver === 'function') { const observer = new ResizeObserver(scheduleDraw); for (const id of ['full-grid', 'line-grid', 'detail-current', 'detail-candidate']) observer.observe(byId(id)); }
window.addEventListener('resize', scheduleDraw);
document.addEventListener?.('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && recovery.enabled) {
    clearRecoveryTimer();
    void writeRecovery();
  }
});
window.addEventListener('beforeunload', event => { if (hasUnexportedWork()) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', () => { state.operation += 1; stopWorker(); if (drawFrame !== null) cancelAnimationFrame(drawFrame); });
render();
void readRecoverySlot();
if (window.location?.hash === '#sample-diamond') void openWeaveDraftSample({focusInspect: true});
function revealDirectColorPanel() {
  workspace.show('deliver', {focus: true});
  byId('colorway-panel').open = true;
  byId('colorway-manual-panel').open = true;
  byId('colorway-paint-axis').value = 'weft';
  byId('colorway-paint-start').value = '1';
  byId('colorway-paint-end').value = String(state.model.rows);
  controls();
}
function showDirectColorLink() {
  if (window.location?.hash !== '#manual-rgb') return;
  if (state.model) { revealDirectColorPanel(); return; }
  void openWeaveDraftSample({focusInspect: false}).then(() => {
    if (state.model) revealDirectColorPanel();
  });
}
window.addEventListener('hashchange', showDirectColorLink);
showDirectColorLink();
function showAdaCadRecoveryLink() {
  if (window.location?.hash === '#adacad-recovery') revealAdaCadRecovery();
}
window.addEventListener('hashchange', showAdaCadRecoveryLink);
showAdaCadRecoveryLink();
function showBitmapRoundtripLink() {
  if (window.location?.hash !== '#bitmap-roundtrip') return;
  byId('source-tools').open = true;
  byId('bitmap-roundtrip').scrollIntoView?.({block: 'center'});
}
window.addEventListener('hashchange', showBitmapRoundtripLink);
showBitmapRoundtripLink();
function showDirectTieOrderLink() {
  if (window.location?.hash === '#direct-tie-order') byId('direct-tie-order').open = true;
  renderDirectTieSampleEntry();
}
function renderDirectTieSampleEntry() {
  const show = window.location?.hash === '#direct-tie-order' && !state.model;
  byId('direct-tie-sample-note').hidden = !show;
  byId('open-direct-tie-sample-entry').hidden = !show;
}
window.addEventListener('hashchange', showDirectTieOrderLink);
showDirectTieOrderLink();
