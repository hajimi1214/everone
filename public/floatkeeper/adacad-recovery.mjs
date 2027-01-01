import {createBitmapWif, transformBinaryDrawdown} from './bitmap-wif.mjs';
import {createBinaryBitmapPng} from './bitmap-png.mjs';
import {readHandoffBytes, readStoredEntries, zipStored} from './handoff-package.mjs';
import {addAdaCadSavedColors, readAdaCadSavedColors} from './adacad-saved-colors.mjs';
import {recoverAdaCadSavedLoom} from './adacad-saved-loom.mjs';

export const ADACAD_RECOVERY_LIMITS = Object.freeze({bytes: 32 * 1024 * 1024, dimension: 1024,
  cells: 1024 * 1024, savedDrafts: 4096});
export const ADACAD_SHARE_LIMITS = Object.freeze({metadataBytes: 64 * 1024,
  payloadBytes: ADACAD_RECOVERY_LIMITS.bytes + 1024 * 1024, requestTimeoutMs: 15_000});

const shareDatabase = 'https://adacad-beta-fa4dc-default-rtdb.firebaseio.com/';
const savedWifInputs = new WeakMap();
const savedWifPlans = new WeakMap();

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function supportedVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u.exec(version);
  return Boolean(match && Number(match[1]) >= 4 && Number(match[1]) <= 5);
}

function dimension(value, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > ADACAD_RECOVERY_LIMITS.dimension) {
    throw new RangeError(label + ' 必须是 1–1024 的整数。');
  }
  return value;
}

function knownBit(value) {
  return value === true || value === 1 ? 1 : value === false || value === 0 ? 0 : null;
}

function denseNumericValues(value, label) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.some(key => !/^(?:0|[1-9]\d*)$/u.test(key))) return null;
  if (keys.some((key, index) => key !== String(index))) {
    throw new RangeError(label + ' 的数字索引不连续；不会补猜缺失项。');
  }
  return keys.map(key => value[key]);
}

function gridRows(value, label) {
  const rows = denseNumericValues(value, label);
  if (!rows) return null;
  return rows.map((row, index) => denseNumericValues(row, label + ' 第 ' + (index + 1) + ' 行') ?? row);
}

function parseFlatCells(raw, columns, rows, label) {
  const count = columns * rows;
  const values = denseNumericValues(raw, label);
  if (!values || values.length !== count) throw new RangeError(label + ' 与稿件尺寸不一致。');
  const cells = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const bit = knownBit(values[index]);
    if (bit === null) throw new TypeError(label + ' 含空白或非二值交点；不会补猜。');
    cells[index] = bit;
  }
  return cells;
}

function parseSuperCompressed(raw, columns, rows, label) {
  const count = columns * rows;
  const values = denseNumericValues(raw, label);
  if (!values || values.length !== Math.ceil(count / 4)) {
    throw new RangeError(label + ' 的二位压缩长度与稿件尺寸不一致。');
  }
  const cells = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const byte = values[index >> 2];
    if (!Number.isSafeInteger(byte) || byte < 0 || byte > 255) {
      throw new TypeError(label + ' 含无效压缩字节。');
    }
    const shift = 6 - (index % 4) * 2;
    const state = byte >> shift & 3;
    if (state < 2) throw new TypeError(label + ' 含未设置交点；不会补猜。');
    cells[index] = state - 2;
  }
  for (let index = count; index < values.length * 4; index += 1) {
    const state = values[index >> 2] >> (6 - (index % 4) * 2) & 3;
    if (state !== 0) throw new TypeError(label + ' 含非零尺寸外填充位。');
  }
  return cells;
}

function parseCellObjects(raw, columns, rows, label) {
  const grid = gridRows(raw, label);
  if (!grid || grid.length !== rows || grid.some(row => !Array.isArray(row) || row.length !== columns)) {
    throw new RangeError(label + ' 必须是完整矩形稿格。');
  }
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cell = grid[row][column];
      let value;
      if (typeof cell === 'boolean') value = cell;
      else if (isRecord(cell) && cell.is_set === true && typeof cell.is_up === 'boolean') value = cell.is_up;
      else throw new TypeError(label + ' 含未设置或无法识别的交点；不会补猜。');
      cells[row * columns + column] = Number(value);
    }
  }
  return cells;
}

function recoverDrawdown(record, index, nodeId, draftId, name) {
  const label = '已保存节点 ' + (nodeId ?? draftId ?? index + 1);
  try {
    if (!isRecord(record)) throw new TypeError('不是完整织稿记录。');
    const rawGrid = gridRows(record.drawdown, label + ' drawdown');
    const hasCompression = Object.hasOwn(record, 'super_compressed_drawdown') || Object.hasOwn(record, 'compressed_drawdown');
    const canReadGridDimensions = rawGrid && !hasCompression;
    const columns = dimension(!Object.hasOwn(record, 'warps') && canReadGridDimensions ? rawGrid[0]?.length : record.warps,
      label + ' 经线数');
    const rows = dimension(!Object.hasOwn(record, 'wefts') && canReadGridDimensions ? rawGrid.length : record.wefts,
      label + ' 梭数');
    if (columns * rows > ADACAD_RECOVERY_LIMITS.cells) throw new RangeError(label + ' 超过百万交点恢复上限。');
    let cells;
    if (denseNumericValues(record.super_compressed_drawdown, label + ' super_compressed_drawdown')) {
      cells = parseSuperCompressed(record.super_compressed_drawdown, columns, rows, label);
    } else if (denseNumericValues(record.compressed_drawdown, label + ' compressed_drawdown')) {
      cells = parseFlatCells(record.compressed_drawdown, columns, rows, label);
    } else if (rawGrid) {
      cells = parseCellObjects(record.drawdown, columns, rows, label);
    } else if (gridRows(record.pattern, label + ' pattern')) {
      cells = parseCellObjects(record.pattern, columns, rows, label);
    } else throw new TypeError('没有受支持的完整已保存稿格。');
    return {index, nodeId: Number.isSafeInteger(nodeId) ? nodeId : null,
      draftId: Number.isSafeInteger(draftId) ? draftId : null,
      name: typeof name === 'string' && name.trim() ? name.slice(0, 160) : 'AdaCAD 已保存稿 ' + (nodeId ?? index + 1),
      columns, rows, cells, sourceEncoding: Array.isArray(record.super_compressed_drawdown) ? 'two-bit'
        : Array.isArray(record.compressed_drawdown) ? 'flat-three-state' : 'cell-grid'};
  } catch (error) {
    return {index, nodeId: Number.isSafeInteger(nodeId) ? nodeId : null,
      draftId: Number.isSafeInteger(draftId) ? draftId : null,
      name: typeof name === 'string' && name.trim() ? name.slice(0, 160) : 'AdaCAD 节点 ' + (index + 1),
      skippedReason: error.message};
  }
}

function recoverLegacyProject(project) {
  if (project.drafts.length > ADACAD_RECOVERY_LIMITS.savedDrafts) {
    throw new RangeError('旧式工程的 drafts 超过 4096 个；没有展开。');
  }
  const nodes = new Map();
  for (const node of project.nodes) {
    if (!isRecord(node) || node.type !== 'draft' || !Number.isSafeInteger(node.node_id)) continue;
    nodes.set(node.node_id, nodes.has(node.node_id) ? null : node);
  }
  const seen = new Set();
  const duplicates = new Set();
  for (const draft of project.drafts) {
    if (!isRecord(draft) || !Number.isSafeInteger(draft.id)) continue;
    if (seen.has(draft.id)) duplicates.add(draft.id);
    seen.add(draft.id);
  }
  const recoverable = [];
  const skipped = [];
  for (const [index, draft] of project.drafts.entries()) {
    const id = isRecord(draft) && Number.isSafeInteger(draft.id) ? draft.id : null;
    const node = nodes.get(id);
    if (!node || duplicates.has(id) || !Array.isArray(draft.pattern)) {
      skipped.push({index, nodeId: id, name: '旧式稿 ' + (index + 1),
        skippedReason: '没有唯一对应的织稿节点或明确保存的 pattern 网格。'});
      continue;
    }
    const result = recoverDrawdown({drawdown: draft.pattern,
      ...(Object.hasOwn(draft, 'warps') ? {warps: draft.warps} : {}),
      ...(Object.hasOwn(draft, 'wefts') ? {wefts: draft.wefts} : {})},
    index, id, id, node.draft_name || draft.ud_name || draft.gen_name);
    if (result.cells) rememberSavedWifInputs(result, draft, project.materials);
    (result.cells ? recoverable : skipped).push(result);
  }
  return {version: null, nodeCount: project.nodes.length, draftNodeCount: project.drafts.length, recoverable, skipped};
}

export function readAdaCadDraftRecovery(sourceText) {
  if (typeof sourceText !== 'string') throw new TypeError('请选择 UTF-8 AdaCAD .ada JSON 文件。');
  if (new TextEncoder().encode(sourceText).byteLength > ADACAD_RECOVERY_LIMITS.bytes) {
    throw new RangeError('AdaCAD .ada 文件超过 32 MiB；没有解析或截断。');
  }
  let project;
  try { project = JSON.parse(sourceText); }
  catch { throw new TypeError('文件不是完整有效的 AdaCAD JSON；不会尝试修补或局部猜测。'); }
  if (isRecord(project) && !Object.hasOwn(project, 'version') && !Object.hasOwn(project, 'draft_nodes')
    && project.type === 'mixer' && Array.isArray(project.drafts) && Array.isArray(project.nodes)) {
    return recoverLegacyProject(project);
  }
  if (!isRecord(project) || typeof project.version !== 'string' || !Array.isArray(project.draft_nodes)) {
    throw new TypeError('未找到 AdaCAD version 与 draft_nodes；不是受支持的完整工程结构。');
  }
  if (!supportedVersion(project.version)) {
    throw new RangeError('AdaCAD 版本须为已识别的 4.x 或 5.x；未知编码不会导出。');
  }
  if (project.draft_nodes.length > ADACAD_RECOVERY_LIMITS.savedDrafts) {
    throw new RangeError('工程的 draft_nodes 超过 4096 个；没有展开。');
  }
  const recoverable = [];
  const skipped = [];
  for (let index = 0; index < project.draft_nodes.length; index += 1) {
    const entry = project.draft_nodes[index];
    if (!isRecord(entry)) {
      skipped.push({index, name: '节点 ' + (index + 1), skippedReason: '节点记录不是对象。'});
      continue;
    }
    const record = isRecord(entry.compressed_draft) ? entry.compressed_draft : isRecord(entry.draft) ? entry.draft : null;
    const nodeId = entry.node_id;
    const draftId = entry.draft_id ?? record?.id;
    const name = entry.ud_name || entry.gen_name || record?.ud_name || record?.gen_name;
    let result = record ? recoverDrawdown(record, index, nodeId, draftId, name) : null;
    const hasDrawdownPayload = record
      && ['super_compressed_drawdown', 'compressed_drawdown', 'drawdown', 'pattern'].some(key => Object.hasOwn(record, key));
    if (!result?.cells && !hasDrawdownPayload) {
      const loom = entry.draft_editing_source === 'drawdown' ? {status: 'invalid',
        reason: '节点声明当前编辑源为 drawdown，但未保存交点图；不改用另一份 Loom。'}
        : recoverAdaCadSavedLoom(entry.loom, entry.loom_settings, {nodeId, draftId, index});
      const compatibleDimensions = !record
        || ((!Object.hasOwn(record, 'warps') || record.warps === loom.columns)
          && (!Object.hasOwn(record, 'wefts') || record.wefts === loom.rows));
      if (loom.status === 'available' && compatibleDimensions) {
        result = {index, nodeId, draftId, name: typeof name === 'string' && name.trim()
          ? name.slice(0, 160) : 'AdaCAD 已存综踏稿 ' + (nodeId ?? index + 1),
        columns: loom.columns, rows: loom.rows, cells: loom.cells, sourceEncoding: 'complete-loom'};
      } else if (loom.status === 'invalid' || (loom.status === 'available' && !compatibleDimensions)) {
        result = {index, nodeId: Number.isSafeInteger(nodeId) ? nodeId : null,
          draftId: Number.isSafeInteger(draftId) ? draftId : null,
          name: typeof name === 'string' && name.trim() ? name.slice(0, 160) : 'AdaCAD 节点 ' + (index + 1),
          skippedReason: compatibleDimensions ? loom.reason : '已声明经梭尺寸与完整穿综／逐梭长度不一致；不会猜补。'};
      }
    }
    result ??= {index, nodeId: Number.isSafeInteger(nodeId) ? nodeId : null,
      draftId: Number.isSafeInteger(draftId) ? draftId : null,
      name: typeof name === 'string' && name.trim() ? name.slice(0, 160) : 'AdaCAD 节点 ' + (index + 1),
      skippedReason: '只保存了运算图节点信息，没有完整交点或独立的完整综踏数据。此工具不重演 AdaCAD 运算图。'};
    if (result.cells) rememberSavedWifInputs(result, record ?? {}, project.materials, entry.loom, entry.loom_settings);
    (result.cells ? recoverable : skipped).push(result);
  }
  return {version: project.version, nodeCount: project.nodes?.length ?? null,
    draftNodeCount: project.draft_nodes.length, recoverable, skipped};
}

export function parseAdaCadShareUrl(value) {
  if (typeof value !== 'string') throw new TypeError('请粘贴 AdaCAD 分享链接。');
  let url;
  try { url = new URL(value); }
  catch { throw new TypeError('AdaCAD 分享链接不是有效的网址。'); }
  const shareValues = url.searchParams.getAll('share');
  if (url.protocol !== 'https:' || url.origin !== 'https://adacad.org' || url.pathname !== '/'
    || url.hash || shareValues.length !== 1 || url.searchParams.size !== 1
    || !/^[1-9]\d{0,15}$/u.test(shareValues[0]) || !Number.isSafeInteger(Number(shareValues[0]))) {
    throw new TypeError('只接受 https://adacad.org/?share=数字 格式的公开分享链接。');
  }
  return Number(shareValues[0]);
}

async function readBoundedJson(response, maximumBytes, label) {
  if (!response.ok) throw new Error(label + '读取失败（HTTP ' + response.status + '）。');
  const declaredLength = Number(response.headers?.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new RangeError(label + '超过读取上限；没有解析或截断。');
  }
  let bytes;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maximumBytes) {
          await reader.cancel();
          throw new RangeError(label + '超过读取上限；没有解析或截断。');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  } else {
    bytes = new TextEncoder().encode(await response.text());
    if (bytes.byteLength > maximumBytes) throw new RangeError(label + '超过读取上限；没有解析或截断。');
  }
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { throw new TypeError(label + '不是有效的 UTF-8 JSON。'); }
  try { return JSON.parse(text); }
  catch { throw new TypeError(label + '不是完整有效的 JSON。'); }
}

async function fetchShareJson(fetchImpl, path, maximumBytes, label) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ADACAD_SHARE_LIMITS.requestTimeoutMs);
  try {
    let response;
    try {
      response = await fetchImpl(new URL(path + '.json', shareDatabase), {method: 'GET', mode: 'cors',
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal});
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error(label + '读取超时；本机稿件未更改。');
      throw new Error(label + '网络或跨域请求失败；本机稿件与上一份有效救援清单未改变。');
    }
    return await readBoundedJson(response, maximumBytes, label);
  } finally { clearTimeout(timeout); }
}

export async function readAdaCadShare(value, {fetchImpl = globalThis.fetch} = {}) {
  const shareId = parseAdaCadShareUrl(value);
  if (typeof fetchImpl !== 'function') throw new Error('当前浏览器不支持分享读取。');
  const share = await fetchShareJson(fetchImpl, 'shared/' + shareId, ADACAD_SHARE_LIMITS.metadataBytes, '分享索引');
  if (!isRecord(share)) throw new TypeError('分享链接不存在或无权读取；没有读取稿件数据。');
  const record = await fetchShareJson(fetchImpl, 'filedata/' + shareId, ADACAD_SHARE_LIMITS.payloadBytes, '分享稿件');
  if (!isRecord(record) || !Object.hasOwn(record, 'ada')) throw new TypeError('分享中没有完整 AdaCAD 稿件对象。');
  let project = record.ada;
  let sourceText;
  if (typeof project === 'string') {
    sourceText = project;
    try { project = JSON.parse(sourceText); }
    catch { throw new TypeError('分享中的 AdaCAD 稿件不是完整 JSON。'); }
  } else {
    if (!isRecord(project)) throw new TypeError('分享中的 AdaCAD 稿件对象无效。');
    sourceText = JSON.stringify(project);
  }
  if (!isRecord(project) || typeof project.version !== 'string' || !supportedVersion(project.version)) {
    throw new RangeError('分享使用的 AdaCAD 版本或数据结构不受支持。');
  }
  if (new TextEncoder().encode(sourceText).byteLength > ADACAD_RECOVERY_LIMITS.bytes) {
    throw new RangeError('分享中的 AdaCAD 项目超过 32 MiB 恢复上限；没有解析或截断。');
  }
  if (!Object.hasOwn(project, 'draft_nodes')) {
    return {version: project.version, nodeCount: Array.isArray(project.nodes) ? project.nodes.length : null,
      draftNodeCount: 0, recoverable: [], skipped: [], missingSavedDrafts: true, shareId,
      missingSavedFields: ['nodes', 'draft_nodes', 'ops'].filter(field => !Object.hasOwn(project, field))};
  }
  return {...readAdaCadDraftRecovery(sourceText), shareId};
}

function rememberSavedWifInputs(candidate, record, materials, loom, settings) {
  savedWifInputs.set(candidate, {record: {colShuttleMapping: record.colShuttleMapping,
    rowShuttleMapping: record.rowShuttleMapping}, materials, loom, settings});
}

const missingLoom = Object.freeze({status: 'missing', reason: '没有已保存的综踏动作。'});
const missingColors = Object.freeze({status: 'missing', reason: '没有已保存的逐线色序。'});

export function inspectAdaCadRestoration(candidate) {
  const cached = savedWifPlans.get(candidate);
  if (cached) return cached;
  const inputs = savedWifInputs.get(candidate);
  const plan = inputs ? {
    loom: recoverAdaCadSavedLoom(inputs.loom, inputs.settings, candidate),
    colors: readAdaCadSavedColors(inputs.record, inputs.materials, candidate.columns, candidate.rows)
  } : {loom: missingLoom, colors: missingColors};
  savedWifPlans.set(candidate, plan);
  return plan;
}

export function createAdaCadRecoveredWif(candidate) {
  if (!candidate || !(candidate.cells instanceof Uint8Array)
    || !Number.isSafeInteger(candidate.nodeId ?? candidate.draftId ?? candidate.index)
    || candidate.cells.length !== candidate.columns * candidate.rows) {
    throw new TypeError('请选择一份通过完整二值核验的已保存 AdaCAD 稿。');
  }
  const identity = candidate.nodeId ?? candidate.draftId ?? candidate.index + 1;
  const {loom, colors} = inspectAdaCadRestoration(candidate);
  const {columns, rows, cells} = candidate;
  const drawdown = {columns, rows, cells};
  const base = loom.status === 'available' ? {source: loom.source, columns, rows, shafts: loom.shafts,
    blackPixels: cells.reduce((sum, bit) => sum + bit, 0)} : createBitmapWif({
    ...(savedWifInputs.has(candidate) ? transformBinaryDrawdown(drawdown, 'mirror-horizontal') : drawdown),
    sourceName: 'adacad-saved-node-' + identity});
  return {...base, source: colors.status === 'available' ? addAdaCadSavedColors(base.source, colors) : base.source};
}

const recoveryBundleEncoder = new TextEncoder();
const RECOVERY_BUNDLE_MAX_BYTES = 32 * 1024 * 1024;
const RECOVERY_BUNDLE_MANIFEST_RESERVE = 1_600;
const RECOVERY_BUNDLE_README = recoveryBundleEncoder.encode('EVERDAY Lab · 补纬 · AdaCAD 已保存稿格\n\n'
  + 'drawdowns/ 中每个 PNG 对应一份明确保存的二值稿格。宽＝经线数，高＝纬梭数；像素按源文件行列顺序，一交点一像素。'
  + '黑色表示经线在上，白色表示纬线在上。不会缩放、重采样、应用 AdaCAD 视图原点或重放运算图。\n\n'
  + 'manifest.json 列出稿格尺寸、节点编号、原名称、文件字节数及 SHA-256。包不含 .ada、WIF、材料、备注、织机配置或未保存的运算结果；'
  + '它是数字二值图样交接，不是来源签名、织机兼容或实织证明。\n');
const RECOVERY_BUNDLE_FORMAT = 'everday-adacad-saved-drawdowns';
const RECOVERY_BUNDLE_SEMANTICS = 'One binary pixel per saved crossing, row-major in stored draft order; black means warp over. No graph replay, resampling or machine setup.';
const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function recoveryPngBytes(columns, rows) {
  const scanlineBytes = rows * (columns + 1);
  return 63 + scanlineBytes + Math.ceil(scanlineBytes / 65535) * 5;
}

function recoveryBundleFilename(draft, index) {
  const identity = Number.isSafeInteger(draft.nodeId) ? draft.nodeId : Number.isSafeInteger(draft.draftId)
    ? draft.draftId : index + 1;
  return 'drawdowns/' + String(index + 1).padStart(4, '0') + '-node-' + identity + '.png';
}

export function estimateAdaCadRecoveryPackageBytes(drafts) {
  if (!Array.isArray(drafts) || drafts.length < 1 || drafts.length > ADACAD_RECOVERY_LIMITS.savedDrafts) {
    throw new RangeError('PNG 交接包须含 1–4096 份完整已保存稿格。');
  }
  let estimate = 22 + 76 + 'README.txt'.length + RECOVERY_BUNDLE_README.byteLength + 2_048;
  for (const [index, draft] of drafts.entries()) {
    if (!draft || !Number.isSafeInteger(draft.columns) || !Number.isSafeInteger(draft.rows)
      || draft.columns < 1 || draft.columns > ADACAD_RECOVERY_LIMITS.dimension
      || draft.rows < 1 || draft.rows > ADACAD_RECOVERY_LIMITS.dimension
      || draft.columns * draft.rows > ADACAD_RECOVERY_LIMITS.cells
      || !(draft.cells instanceof Uint8Array) || draft.cells.length !== draft.columns * draft.rows
      || typeof draft.name !== 'string') {
      throw new TypeError('PNG 交接包含尺寸或二值稿格不完整的项目。');
    }
    const filenameBytes = recoveryBundleEncoder.encode(recoveryBundleFilename(draft, index)).byteLength;
    estimate += recoveryPngBytes(draft.columns, draft.rows) + 76 + filenameBytes
      + RECOVERY_BUNDLE_MANIFEST_RESERVE + draft.name.length * 6;
  }
  if (!Number.isSafeInteger(estimate) || estimate > RECOVERY_BUNDLE_MAX_BYTES) {
    throw new RangeError('当前筛选范围的 PNG 交接 ZIP 预计超过 32 MiB；缩小筛选范围后再打包，未生成或下载部分结果。');
  }
  return estimate;
}

export async function createAdaCadRecoveryPackage(drafts) {
  const estimatedBytes = estimateAdaCadRecoveryPackageBytes(drafts);
  const payloads = [['README.txt', RECOVERY_BUNDLE_README]];
  const items = [];
  for (const [index, draft] of drafts.entries()) {
    const file = recoveryBundleFilename(draft, index);
    const bytes = createBinaryBitmapPng(draft);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    items.push({file, nodeId: Number.isSafeInteger(draft.nodeId) ? draft.nodeId : null,
      draftId: Number.isSafeInteger(draft.draftId) ? draft.draftId : null,
      name: draft.name, columns: draft.columns, rows: draft.rows, bytes: bytes.byteLength, sha256});
    payloads.push([file, bytes]);
  }
  const manifest = {format: RECOVERY_BUNDLE_FORMAT, version: 1,
    semantics: RECOVERY_BUNDLE_SEMANTICS,
    count: items.length, totalCrossings: items.reduce((sum, item) => sum + item.columns * item.rows, 0), items};
  payloads.push(['manifest.json', recoveryBundleEncoder.encode(JSON.stringify(manifest, null, 2) + '\n')]);
  const bytes = zipStored(payloads);
  if (bytes.byteLength > RECOVERY_BUNDLE_MAX_BYTES || bytes.byteLength > estimatedBytes) {
    throw new RangeError('PNG 交接 ZIP 的实测字节数超过预检上限；没有启动下载。');
  }
  return {bytes, count: items.length, totalCrossings: manifest.totalCrossings};
}

function pngChecksum(type, data) {
  let checksum = 0xffffffff;
  for (const source of [type, data]) {
    for (const byte of source) {
      checksum ^= byte;
      for (let bit = 0; bit < 8; bit += 1) checksum = checksum >>> 1 ^ (checksum & 1 ? 0xedb88320 : 0);
    }
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

function parseRecoveryPng(bytes, columns, rows) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scanlineBytes = rows * (columns + 1);
  const blocks = Math.ceil(scanlineBytes / 65535);
  const expectedImageDataBytes = 6 + scanlineBytes + blocks * 5;
  if (bytes.length !== recoveryPngBytes(columns, rows)
    || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)
    || view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR'
    || view.getUint32(16) !== columns || view.getUint32(20) !== rows
    || bytes[24] !== 8 || bytes[25] !== 0 || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0
    || pngChecksum(bytes.subarray(12, 16), bytes.subarray(16, 29)) !== view.getUint32(29)
    || view.getUint32(33) !== expectedImageDataBytes || String.fromCharCode(...bytes.subarray(37, 41)) !== 'IDAT') {
    throw new TypeError('恢复包 PNG 头、色阶、尺寸或未压缩像素数据不符合支持格式。');
  }
  const dataStart = 41;
  const dataEnd = dataStart + expectedImageDataBytes;
  if (pngChecksum(bytes.subarray(37, 41), bytes.subarray(dataStart, dataEnd)) !== view.getUint32(dataEnd)
    || view.getUint32(dataEnd + 4) !== 0
    || String.fromCharCode(...bytes.subarray(dataEnd + 8, dataEnd + 12)) !== 'IEND'
    || dataEnd + 16 !== bytes.length
    || pngChecksum(bytes.subarray(dataEnd + 8, dataEnd + 12), new Uint8Array(0)) !== view.getUint32(dataEnd + 12)) {
    throw new TypeError('恢复包 PNG 结尾或 IDAT 校验不符。');
  }
  const imageData = bytes.subarray(dataStart, dataEnd);
  if (imageData[0] !== 0x78 || imageData[1] !== 0x01) throw new TypeError('恢复包 PNG 使用了未支持的压缩表示。');
  const scanlines = new Uint8Array(scanlineBytes);
  let imageOffset = 2;
  let scanlineOffset = 0;
  let finalBlock = false;
  while (!finalBlock) {
    if (imageOffset + 5 > imageData.length - 4) throw new RangeError('恢复包 PNG 像素流被截断。');
    const header = imageData[imageOffset++];
    if (header !== 0 && header !== 1) throw new TypeError('恢复包 PNG 含未支持的 DEFLATE 块。');
    finalBlock = header === 1;
    const length = imageData[imageOffset] | imageData[imageOffset + 1] << 8;
    const invertedLength = imageData[imageOffset + 2] | imageData[imageOffset + 3] << 8;
    imageOffset += 4;
    if ((length ^ invertedLength) !== 0xffff || imageOffset + length > imageData.length - 4
      || scanlineOffset + length > scanlines.length) throw new RangeError('恢复包 PNG DEFLATE 块长度无效。');
    scanlines.set(imageData.subarray(imageOffset, imageOffset + length), scanlineOffset);
    scanlineOffset += length;
    imageOffset += length;
  }
  if (scanlineOffset !== scanlineBytes || imageOffset !== imageData.length - 4) {
    throw new RangeError('恢复包 PNG 像素长度不等于声明尺寸。');
  }
  let adlerA = 1;
  let adlerB = 0;
  for (const byte of scanlines) {
    adlerA = (adlerA + byte) % 65521;
    adlerB = (adlerB + adlerA) % 65521;
  }
  if (view.getUint32(dataEnd - 4) !== (adlerB << 16 | adlerA) >>> 0) {
    throw new TypeError('恢复包 PNG Adler-32 校验失败。');
  }
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    const offset = row * (columns + 1);
    if (scanlines[offset] !== 0) throw new TypeError('恢复包 PNG 含未支持的扫描线滤镜。');
    for (let column = 0; column < columns; column += 1) {
      const pixel = scanlines[offset + column + 1];
      if (pixel !== 0 && pixel !== 255) throw new TypeError('恢复包 PNG 含非黑白像素；不会猜补。');
      cells[row * columns + column] = pixel === 0 ? 1 : 0;
    }
  }
  return cells;
}

function sameKeys(value, expected) {
  return isRecord(value) && Object.keys(value).length === expected.length
    && expected.every(key => Object.hasOwn(value, key));
}

export async function readAdaCadRecoveryPackage(input) {
  const bytes = await readHandoffBytes(input);
  if (bytes.length < 22) throw new TypeError('PNG 交接 ZIP 不完整。');
  const eocdOffset = bytes.length - 22;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(eocdOffset, true) !== 0x06054b50 || view.getUint16(eocdOffset + 8, true) < 3
    || view.getUint16(eocdOffset + 8, true) > ADACAD_RECOVERY_LIMITS.savedDrafts + 2) {
    throw new TypeError('文件不是受支持的 AdaCAD PNG 交接 ZIP。');
  }
  const entryCount = view.getUint16(eocdOffset + 8, true);
  const entries = readStoredEntries(bytes, ['README.txt', 'manifest.json'],
    name => /^drawdowns\/\d{4}-node-\d+\.png$/u.test(name), entryCount);
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  const sourceManifest = entries.get('manifest.json');
  let manifest;
  try { manifest = JSON.parse(decoder.decode(sourceManifest)); }
  catch { throw new TypeError('PNG 交接 manifest 不是有效 UTF-8 JSON。'); }
  if (!sameKeys(manifest, ['format', 'version', 'semantics', 'count', 'totalCrossings', 'items'])
    || manifest.format !== RECOVERY_BUNDLE_FORMAT || manifest.version !== 1
    || manifest.semantics !== RECOVERY_BUNDLE_SEMANTICS || !Array.isArray(manifest.items)
    || manifest.count !== manifest.items.length || manifest.count !== entryCount - 2
    || manifest.count < 1 || manifest.count > ADACAD_RECOVERY_LIMITS.savedDrafts
    || !Number.isSafeInteger(manifest.totalCrossings) || manifest.totalCrossings < manifest.count) {
    throw new TypeError('PNG 交接 manifest 格式、条目数或稿格计数不符。');
  }
  if (entries.get('README.txt').length !== RECOVERY_BUNDLE_README.length
    || RECOVERY_BUNDLE_README.some((byte, index) => entries.get('README.txt')[index] !== byte)) {
    throw new TypeError('PNG 交接 README 与此包版本不符。');
  }
  const recovered = [];
  let totalCrossings = 0;
  for (const [index, item] of manifest.items.entries()) {
    if (!sameKeys(item, ['file', 'nodeId', 'draftId', 'name', 'columns', 'rows', 'bytes', 'sha256'])
      || typeof item.name !== 'string' || item.name.length > 160
      || item.nodeId !== null && (!Number.isSafeInteger(item.nodeId) || item.nodeId < 0)
      || item.draftId !== null && (!Number.isSafeInteger(item.draftId) || item.draftId < 0)
      || !Number.isSafeInteger(item.columns) || item.columns < 1 || item.columns > ADACAD_RECOVERY_LIMITS.dimension
      || !Number.isSafeInteger(item.rows) || item.rows < 1 || item.rows > ADACAD_RECOVERY_LIMITS.dimension
      || item.columns * item.rows > ADACAD_RECOVERY_LIMITS.cells
      || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(item.sha256)) {
      throw new TypeError('PNG 交接稿格条目含无效字段或尺寸。');
    }
    const filename = recoveryBundleFilename({nodeId: item.nodeId, draftId: item.draftId}, index);
    if (item.file !== filename) throw new TypeError('PNG 交接文件路径、编号与清单顺序不符。');
    const png = entries.get(filename);
    if (!(png instanceof Uint8Array) || png.byteLength !== item.bytes
      || png.byteLength !== recoveryPngBytes(item.columns, item.rows)) {
      throw new RangeError('恢复 PNG 字节数与清单尺寸不符。');
    }
    const digest = await globalThis.crypto.subtle.digest('SHA-256', png);
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (sha256 !== item.sha256) throw new TypeError('恢复 PNG SHA-256 与 manifest 不符。');
    const cells = parseRecoveryPng(png, item.columns, item.rows);
    recovered.push({index, nodeId: item.nodeId, draftId: item.draftId, name: item.name,
      columns: item.columns, rows: item.rows, cells, sourceEncoding: 'verified-binary-png'});
    totalCrossings += item.columns * item.rows;
  }
  if (totalCrossings !== manifest.totalCrossings) throw new RangeError('PNG 交接总交点数与清单不符。');
  return {version: 'PNG ZIP v1', sourceFormat: 'recovery-png-zip', nodeCount: null,
    draftNodeCount: recovered.length, recoverable: recovered, skipped: []};
}
