import {parseWholeWif, MAX_WIF_BYTES} from './whole-wif.mjs';
import {readHandoffBytes, readStoredEntries, zipStored} from './handoff-package.mjs';

export const BITMAP_IMPORT_LIMITS = Object.freeze({dimension: 1024, pixels: 1024 * 1024, wifBytes: MAX_WIF_BYTES});

export function parseBinaryDrawdownText(text, columns) {
  if (typeof text !== 'string' || !text.trim()) throw new TypeError('矩阵文本不能为空。');
  if (text.length > 4 * 1024 * 1024 || new TextEncoder().encode(text).byteLength > 4 * 1024 * 1024) {
    throw new RangeError('矩阵文本超过 4 MiB；没有读取。');
  }
  dimension(columns, '经线数');
  const lines = text.replace(/\r\n?/gu, '\n').split('\n').map(line => line.trim()).filter(Boolean);
  const parseLine = (line, index) => {
    if (!/^[01\s,;|]+$/u.test(line)) throw new TypeError('矩阵第 ' + (index + 1) + ' 行只接受 0、1 和空格、逗号、分号或竖线。');
    const values = /^[01]+$/u.test(line) ? [...line] : line.split(/[\s,;|]+/u).filter(Boolean);
    if (!values.length || values.some(value => value !== '0' && value !== '1')) {
      throw new TypeError('矩阵第 ' + (index + 1) + ' 行含无效交点。');
    }
    return values.map(Number);
  };
  const parsed = lines.map(parseLine);
  let rows;
  let cells;
  if (parsed.length === 1) {
    const values = parsed[0];
    if (values.length % columns !== 0) throw new RangeError('扁平矩阵长度必须能被经线数整除。');
    rows = values.length / columns;
    dimension(rows, '梭数');
    cells = values;
  } else {
    rows = parsed.length;
    dimension(rows, '梭数');
    if (parsed.some(values => values.length !== columns)) {
      throw new RangeError('逐行矩阵的每行必须恰有 ' + columns + ' 个交点。');
    }
    cells = parsed.flat();
  }
  if (rows * columns > BITMAP_IMPORT_LIMITS.pixels) throw new RangeError('矩阵超过 1,048,576 个交点。');
  return {columns, rows, cells: Uint8Array.from(cells)};
}

export const BINARY_DRAWDOWN_ORIENTATIONS = Object.freeze([
  'original', 'mirror-horizontal', 'mirror-vertical', 'rotate-180', 'transpose',
  'rotate-90-clockwise', 'rotate-90-counterclockwise', 'anti-transpose'
]);
export const BINARY_DRAWDOWN_RESAMPLING_METHODS = Object.freeze(['nearest', 'area-majority']);

export function transformBinaryDrawdown(input, orientation = 'original') {
  const drawdown = binaryDrawdown(input);
  if (!BINARY_DRAWDOWN_ORIENTATIONS.includes(orientation)) throw new RangeError('不支持的矩阵方向变换。');
  const swapsAxes = ['transpose', 'rotate-90-clockwise', 'rotate-90-counterclockwise', 'anti-transpose'].includes(orientation);
  const columns = swapsAxes ? drawdown.rows : drawdown.columns;
  const rows = swapsAxes ? drawdown.columns : drawdown.rows;
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      let sourceRow = row;
      let sourceColumn = column;
      if (orientation === 'mirror-horizontal') sourceColumn = drawdown.columns - 1 - column;
      if (orientation === 'mirror-vertical') sourceRow = drawdown.rows - 1 - row;
      if (orientation === 'rotate-180') {
        sourceRow = drawdown.rows - 1 - row;
        sourceColumn = drawdown.columns - 1 - column;
      }
      if (orientation === 'transpose') [sourceRow, sourceColumn] = [column, row];
      if (orientation === 'rotate-90-clockwise') [sourceRow, sourceColumn] = [drawdown.rows - 1 - column, row];
      if (orientation === 'rotate-90-counterclockwise') [sourceRow, sourceColumn] = [column, drawdown.columns - 1 - row];
      if (orientation === 'anti-transpose') {
        sourceRow = drawdown.rows - 1 - column;
        sourceColumn = drawdown.columns - 1 - row;
      }
      cells[row * columns + column] = drawdown.cells[sourceRow * drawdown.columns + sourceColumn];
    }
  }
  return {columns, rows, cells};
}

export function resampleBinaryDrawdown(input, columns, rows, method = 'nearest') {
  const source = binaryDrawdown(input);
  dimension(columns, '目标经线数'); dimension(rows, '目标梭数');
  if (columns * rows > BITMAP_IMPORT_LIMITS.pixels) throw new RangeError('目标矩阵超过 1,048,576 个交点。');
  if (!BINARY_DRAWDOWN_RESAMPLING_METHODS.includes(method)) throw new RangeError('不支持的矩阵重采样方法。');
  const cells = new Uint8Array(columns * rows);
  if (method === 'nearest') {
    for (let row = 0; row < rows; row += 1) {
      const sourceRow = Math.floor(row * source.rows / rows);
      for (let column = 0; column < columns; column += 1) {
        const sourceColumn = Math.floor(column * source.columns / columns);
        cells[row * columns + column] = source.cells[sourceRow * source.columns + sourceColumn];
      }
    }
    return {columns, rows, cells};
  }
  for (let row = 0; row < rows; row += 1) {
    const yStart = row * source.rows;
    const yEnd = (row + 1) * source.rows;
    const firstSourceRow = Math.floor(yStart / rows);
    const lastSourceRow = Math.ceil(yEnd / rows) - 1;
    for (let column = 0; column < columns; column += 1) {
      const xStart = column * source.columns;
      const xEnd = (column + 1) * source.columns;
      const firstSourceColumn = Math.floor(xStart / columns);
      const lastSourceColumn = Math.ceil(xEnd / columns) - 1;
      let darkWeight = 0;
      for (let sourceRow = firstSourceRow; sourceRow <= lastSourceRow; sourceRow += 1) {
        const rowWeight = Math.max(0, Math.min(yEnd, (sourceRow + 1) * rows) - Math.max(yStart, sourceRow * rows));
        for (let sourceColumn = firstSourceColumn; sourceColumn <= lastSourceColumn; sourceColumn += 1) {
          const columnWeight = Math.max(0, Math.min(xEnd, (sourceColumn + 1) * columns)
            - Math.max(xStart, sourceColumn * columns));
          if (source.cells[sourceRow * source.columns + sourceColumn]) darkWeight += rowWeight * columnWeight;
        }
      }
      const totalWeight = source.columns * source.rows;
      if (darkWeight * 2 > totalWeight) cells[row * columns + column] = 1;
      else if (darkWeight * 2 === totalWeight) {
        const centerRow = Math.min(source.rows - 1, Math.floor((row + 0.5) * source.rows / rows));
        const centerColumn = Math.min(source.columns - 1, Math.floor((column + 0.5) * source.columns / columns));
        cells[row * columns + column] = source.cells[centerRow * source.columns + centerColumn];
      }
    }
  }
  return {columns, rows, cells};
}

function dimension(value, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > BITMAP_IMPORT_LIMITS.dimension) {
    throw new RangeError(label + ' 必须为 1–' + BITMAP_IMPORT_LIMITS.dimension + ' 的整数。');
  }
}

function binaryDrawdown(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length < 3 || Reflect.ownKeys(input).length > 5) {
    throw new TypeError('二值画稿字段不完整或含未支持字段。');
  }
  if (Reflect.ownKeys(input).some(key => !['columns', 'rows', 'cells', 'sourceName', 'conversion'].includes(key))) {
    throw new TypeError('二值画稿字段不完整或含未支持字段。');
  }
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('二值画稿不能含访问器或不可枚举字段。');
    }
  }
  const {columns, rows, cells} = input;
  dimension(columns, '经线数'); dimension(rows, '梭数');
  const cellCount = columns * rows;
  let values;
  if (cells instanceof Uint8Array) values = cells;
  else if (Array.isArray(cells) && Object.getPrototypeOf(cells) === Array.prototype
    && cells.length === cellCount && Reflect.ownKeys(cells).length === cellCount + 1) {
    values = Uint8Array.from({length: cellCount}, (_unused, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(cells, String(index));
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw new TypeError('交点不能含空格或访问器。');
      }
      if (descriptor.value !== 0 && descriptor.value !== 1) throw new RangeError('交点必须逐格为 0 或 1。');
      return descriptor.value;
    });
  } else throw new TypeError('交点必须为完整的行优先二值矩阵。');
  if (values.length !== cellCount || values.some(value => value !== 0 && value !== 1)) {
    throw new RangeError('交点必须逐格为 0 或 1，且尺寸与矩阵一致。');
  }
  const sourceName = input.sourceName === undefined ? 'bitmap' : input.sourceName;
  if (typeof sourceName !== 'string') throw new TypeError('来源名称必须为文本。');
  const safeSourceName = [...sourceName]
    .filter(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
      && character.charCodeAt(0) !== 92 && !['=', '[', ']', '/'].includes(character)).join('').trim().slice(0, 80) || 'bitmap';
  const conversionInput = input.conversion;
  let conversion = null;
  if (conversionInput !== undefined) {
    const keys = conversionInput && typeof conversionInput === 'object' && !Array.isArray(conversionInput)
      ? Reflect.ownKeys(conversionInput) : [];
    if (Object.getPrototypeOf(conversionInput) !== Object.prototype || keys.length < 4 || keys.length > 6
      || keys.some(key => !['threshold', 'invert', 'mirrorHorizontal', 'flipVertical', 'orientation', 'resampling'].includes(key))) {
      throw new TypeError('位图转换说明字段不完整或含未支持字段。');
    }
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(conversionInput, key);
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw new TypeError('位图转换说明不能含访问器或不可枚举字段。');
      }
    }
    const {threshold, invert, mirrorHorizontal, flipVertical, orientation = 'original', resampling = null} = conversionInput;
    if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 255
      || typeof invert !== 'boolean' || typeof mirrorHorizontal !== 'boolean' || typeof flipVertical !== 'boolean'
      || !BINARY_DRAWDOWN_ORIENTATIONS.includes(orientation)) {
      throw new RangeError('位图阈值及方向说明无效。');
    }
    let resamplingRecord = null;
    if (resampling !== null) {
      if (!resampling || typeof resampling !== 'object' || Array.isArray(resampling)
        || Object.getPrototypeOf(resampling) !== Object.prototype) throw new TypeError('重采样说明必须是普通对象。');
      const resamplingKeys = Reflect.ownKeys(resampling);
      if (resamplingKeys.length !== 5
        || resamplingKeys.some(key => !['sourceColumns', 'sourceRows', 'outputColumns', 'outputRows', 'method'].includes(key))) {
        throw new TypeError('重采样说明字段不完整或含未支持字段。');
      }
      for (const key of resamplingKeys) {
        const descriptor = Object.getOwnPropertyDescriptor(resampling, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('重采样说明不能含访问器。');
      }
      const {sourceColumns, sourceRows, outputColumns, outputRows, method} = resampling;
      dimension(sourceColumns, '重采样来源经线数'); dimension(sourceRows, '重采样来源梭数');
      dimension(outputColumns, '重采样目标经线数'); dimension(outputRows, '重采样目标梭数');
      if (outputColumns !== columns || outputRows !== rows
        || !['none', ...BINARY_DRAWDOWN_RESAMPLING_METHODS].includes(method)
        || (method === 'none' && (sourceColumns !== outputColumns || sourceRows !== outputRows))) {
        throw new RangeError('重采样说明与输出矩阵不一致。');
      }
      resamplingRecord = {sourceColumns, sourceRows, outputColumns, outputRows, method};
    }
    conversion = {threshold, invert, mirrorHorizontal, flipVertical, orientation, resampling: resamplingRecord};
  }
  return {columns, rows, cells: Uint8Array.from(values), sourceName: safeSourceName, conversion};
}

function groupWarpHistories(drawdown) {
  const shaftForHistory = new Map();
  const threading = new Array(drawdown.columns);
  for (let column = 0; column < drawdown.columns; column += 1) {
    let history = '';
    for (let row = 0; row < drawdown.rows; row += 1) {
      history += drawdown.cells[row * drawdown.columns + column];
    }
    if (!shaftForHistory.has(history)) shaftForHistory.set(history, shaftForHistory.size + 1);
    threading[column] = shaftForHistory.get(history);
  }
  return {threading, shaftCount: shaftForHistory.size};
}

export function minimumShaftsForBinaryDrawdown(input) {
  return groupWarpHistories(binaryDrawdown(input)).shaftCount;
}

export function createTc2BitmapTiff(input) {
  const normalizedInput = input.conversion === null ? {...input, conversion: undefined} : input;
  const {columns, rows, cells} = binaryDrawdown(normalizedInput);
  const bytesPerRow = Math.ceil(columns / 8);
  const imageBytes = bytesPerRow * rows;
  const entryCount = 10;
  const pixelOffset = 8 + 2 + entryCount * 12 + 4;
  const bytes = new Uint8Array(pixelOffset + imageBytes);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49], 0);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, entryCount, true);
  const tags = [
    [256, 4, 1, columns], [257, 4, 1, rows], [258, 3, 1, 1], [259, 3, 1, 1],
    [262, 3, 1, 0], [273, 4, 1, pixelOffset], [274, 3, 1, 1], [277, 3, 1, 1],
    [278, 4, 1, rows], [279, 4, 1, imageBytes]
  ];
  for (const [index, [tag, type, count, value]] of tags.entries()) {
    const offset = 10 + index * 12;
    view.setUint16(offset, tag, true);
    view.setUint16(offset + 2, type, true);
    view.setUint32(offset + 4, count, true);
    if (type === 3) view.setUint16(offset + 8, value, true);
    else view.setUint32(offset + 8, value, true);
  }
  view.setUint32(10 + entryCount * 12, 0, true);
  for (let imageRow = 0; imageRow < rows; imageRow += 1) {
    const sourceRow = rows - 1 - imageRow;
    for (let column = 0; column < columns; column += 1) {
      if (cells[sourceRow * columns + column]) {
        bytes[pixelOffset + imageRow * bytesPerRow + Math.floor(column / 8)] |= 0x80 >> (column % 8);
      }
    }
  }
  return {bytes, columns, rows, bitDepth: 1};
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function createTc2ReviewHtml(drawing) {
  const width = String(drawing.rows).length;
  const rows = drawing.cells.map((row, index) => '<div class="row"><span>'
    + String(index + 1).padStart(width, '0') + '</span><code>' + escapeHtml(row) + '</code></div>').join('');
  const conversion = drawing.conversion === null ? '未声明像素转换参数。'
    : escapeHtml(JSON.stringify(drawing.conversion, null, 2));
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>TC2 格网复核 · ' + escapeHtml(drawing.sourceName) + '</title><style>'
    + 'body{margin:2rem;max-width:70rem;font:16px/1.5 system-ui,sans-serif;color:#172019;background:#f5f7f1}'
    + 'main{background:#fff;padding:1.5rem;border:1px solid #cbd5c4;border-radius:8px}'
    + 'h1{margin-top:0;font-size:1.4rem}.meta{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}'
    + 'dt{font-weight:700}.grid{margin-top:1.5rem;overflow:auto;background:#172019;color:#f4f7ef;padding:1rem;border-radius:6px}'
    + '.row{white-space:pre}.row span{display:inline-block;width:4ch;color:#a7b5a2;margin-right:1rem;text-align:right}.row code{letter-spacing:.08em}'
    + 'pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#edf1e9;padding:.75rem;border-radius:4px}'
    + '</style></head><body><main><h1>TC2 格网复核</h1><dl class="meta">'
    + '<dt>来源标签</dt><dd>' + escapeHtml(drawing.sourceName) + '</dd>'
    + '<dt>尺寸</dt><dd>' + drawing.columns + ' 经 × ' + drawing.rows + ' 梭</dd>'
    + '<dt>行序</dt><dd>下面第 1 行是预览第 1 梭；TIFF 图像底行对应它</dd>'
    + '<dt>黑格</dt><dd>经线上提</dd><dt>白格</dt><dd>经线下沉</dd></dl>'
    + '<p>这是与 ZIP 内 TIFF 绑定的逐梭二值格网，不是原图、WIF、织物比例或机台兼容证明。</p>'
    + '<h2>转换说明</h2><pre>' + conversion + '</pre><h2>逐梭格网</h2><div class="grid">'
    + rows + '</div></main></body></html>\n';
}

export async function createTc2HandoffPackage(input) {
  const drawdown = binaryDrawdown(input);
  const tiff = createTc2BitmapTiff(drawdown).bytes;
  const cells = [];
  for (let row = 0; row < drawdown.rows; row += 1) {
    cells.push(Array.from(drawdown.cells.slice(row * drawdown.columns, (row + 1) * drawdown.columns)).join(''));
  }
  const drawing = {format: 'everday-floatkeeper-tc2-drawdown', version: 1,
    sourceName: drawdown.sourceName, columns: drawdown.columns, rows: drawdown.rows,
    rowOrder: 'cells rows are preview picks 1..N; tc2-pattern.tif stores preview pick 1 at the image bottom',
    black: 'warp raised', white: 'warp lowered', conversion: drawdown.conversion ?? null, cells};
  const drawingBytes = new TextEncoder().encode(JSON.stringify(drawing, null, 2) + '\n');
  const reviewBytes = new TextEncoder().encode(createTc2ReviewHtml(drawing));
  const readme = 'EVERDAY Lab / Floatkeeper / TC2 bitmap handoff\n\n'
    + 'Use tc2-pattern.tif as the image file. It is an uncompressed baseline TIFF with 1-bit WhiteIsZero pixels.\n'
    + 'Image width is warp ends and image height is picks. The image bottom row is preview pick 1.\n'
    + 'Black pixels mean warp raised; white pixels mean warp lowered under the stated TC2 workflow.\n\n'
    + 'drawdown.json records the final binary grid, source label and explicit conversion assumptions.\n'
    + 'tc2-review.html is a script-free human-readable row-by-row review of that same grid.\n'
    + 'manifest.json binds every package file with byte count and SHA-256.\n\n'
    + 'This package does not certify a physical TC2, driver, sett, shrinkage, cloth result or loom compatibility.\n';
  const readmeBytes = new TextEncoder().encode(readme);
  const payloads = [['tc2-pattern.tif', tiff], ['drawdown.json', drawingBytes], ['README.txt', readmeBytes], ['tc2-review.html', reviewBytes]];
  const files = {};
  await Promise.all(payloads.map(async ([name, bytes]) => { files[name] = {bytes: bytes.length, sha256: await sha256(bytes)}; }));
  const manifest = {format: 'everday-floatkeeper-tc2-handoff', version: 1, files,
    claims: ['The TIFF and binary drawdown are the same final preview under the recorded row order.',
      'Hashes detect package byte disagreement but do not authenticate authorship or prove loom compatibility.']};
  const archive = zipStored([...payloads, ['manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2) + '\n')]]);
  if (archive.length > 32 * 1024 * 1024) throw new RangeError('TC2 交接包超过 32 MiB。');
  return archive;
}

export async function readTc2HandoffPackage(input) {
  const archive = await readHandoffBytes(input);
  const entryCount = new DataView(archive.buffer, archive.byteOffset, archive.byteLength).getUint16(archive.byteLength - 12, true);
  const entries = readStoredEntries(archive, ['tc2-pattern.tif', 'drawdown.json', 'README.txt', 'manifest.json'],
    name => name === 'tc2-review.html', entryCount);
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  let drawing; let manifest;
  try {
    drawing = JSON.parse(decoder.decode(entries.get('drawdown.json')));
    manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  } catch { throw new TypeError('TC2 交接包的格网 JSON 或 manifest 不是有效 UTF-8 JSON。'); }
  const drawingKeys = ['format', 'version', 'sourceName', 'columns', 'rows', 'rowOrder', 'black', 'white', 'conversion', 'cells'];
  if (!drawing || typeof drawing !== 'object' || Array.isArray(drawing)
    || Reflect.ownKeys(drawing).length !== drawingKeys.length || drawingKeys.some(key => !Object.hasOwn(drawing, key))
    || drawing.format !== 'everday-floatkeeper-tc2-drawdown' || drawing.version !== 1
    || drawing.rowOrder !== 'cells rows are preview picks 1..N; tc2-pattern.tif stores preview pick 1 at the image bottom'
    || drawing.black !== 'warp raised' || drawing.white !== 'warp lowered') {
    throw new TypeError('TC2 格网 JSON 格式、版本或行序说明无效。');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || Reflect.ownKeys(manifest).length !== 4 || manifest.format !== 'everday-floatkeeper-tc2-handoff'
    || manifest.version !== 1 || !Array.isArray(manifest.claims) || manifest.claims.length !== 2
    || manifest.claims.some(claim => typeof claim !== 'string')) {
    throw new TypeError('TC2 交接 manifest 格式或版本无效。');
  }
  const payloadNames = ['tc2-pattern.tif', 'drawdown.json', 'README.txt',
    ...(entries.has('tc2-review.html') ? ['tc2-review.html'] : [])];
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)
    || Reflect.ownKeys(manifest.files).length !== payloadNames.length
    || payloadNames.some(name => !Object.hasOwn(manifest.files, name))) {
    throw new TypeError('TC2 交接 manifest.files 项目不符。');
  }
  await Promise.all(payloadNames.map(async name => {
    const metadata = manifest.files[name]; const bytes = entries.get(name);
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
      || Reflect.ownKeys(metadata).length !== 2 || !Number.isSafeInteger(metadata.bytes) || metadata.bytes !== bytes.length
      || typeof metadata.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || metadata.sha256 !== await sha256(bytes)) {
      throw new TypeError('TC2 交接 ZIP 文件长度或 SHA-256 不符：' + name);
    }
  }));
  if (!Array.isArray(drawing.cells) || drawing.cells.length !== drawing.rows
    || drawing.cells.some(row => typeof row !== 'string' || row.length !== drawing.columns || !/^[01]+$/u.test(row))) {
    throw new TypeError('TC2 JSON 格网必须逐梭包含完整 0/1 行。');
  }
  const normalized = binaryDrawdown({columns: drawing.columns, rows: drawing.rows,
    sourceName: drawing.sourceName, cells: Uint8Array.from(drawing.cells.join('').split('').map(Number)),
    ...(drawing.conversion === null ? {} : {conversion: drawing.conversion})});
  if (normalized.sourceName !== drawing.sourceName) throw new TypeError('TC2 来源标签未按安全文本规则规范化。');
  const expectedTiff = createTc2BitmapTiff(normalized).bytes;
  const actualTiff = entries.get('tc2-pattern.tif');
  if (actualTiff.length !== expectedTiff.length || actualTiff.some((byte, index) => byte !== expectedTiff[index])) {
    throw new TypeError('TC2 TIFF 不是包内格网按声明行序生成的逐字节 TIFF。');
  }
  if (entries.has('tc2-review.html')) {
    const expectedReview = new TextEncoder().encode(createTc2ReviewHtml(drawing));
    const actualReview = entries.get('tc2-review.html');
    if (actualReview.length !== expectedReview.length || actualReview.some((byte, index) => byte !== expectedReview[index])) {
      throw new TypeError('TC2 人工复核 HTML 不是包内格网按声明生成的逐字节文件。');
    }
  }
  return {name: drawing.sourceName, drawdown: normalized, tiff: actualTiff, manifest, reviewAvailable: entries.has('tc2-review.html')};
}

export function thresholdBitmapPixels({pixels, columns, rows, threshold, invert = false,
  mirrorHorizontal = false, flipVertical = false}) {
  dimension(columns, '位图宽度'); dimension(rows, '位图高度');
  if (!(pixels instanceof Uint8ClampedArray || pixels instanceof Uint8Array) || pixels.length !== columns * rows * 4) {
    throw new TypeError('位图像素必须为与宽高一致的 RGBA 字节。');
  }
  if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 255) {
    throw new RangeError('灰度阈值必须为 0–255 的整数。');
  }
  if (typeof invert !== 'boolean' || typeof mirrorHorizontal !== 'boolean' || typeof flipVertical !== 'boolean') {
    throw new TypeError('反色及镜像选项必须明确为 true 或 false。');
  }
  const cells = new Uint8Array(columns * rows);
  let blackPixels = 0;
  for (let row = 0; row < rows; row += 1) {
    const sourceRow = flipVertical ? rows - 1 - row : row;
    for (let column = 0; column < columns; column += 1) {
      const sourceColumn = mirrorHorizontal ? columns - 1 - column : column;
      const source = (sourceRow * columns + sourceColumn) * 4;
      const alpha = pixels[source + 3] / 255;
      const red = pixels[source] * alpha + 255 * (1 - alpha);
      const green = pixels[source + 1] * alpha + 255 * (1 - alpha);
      const blue = pixels[source + 2] * alpha + 255 * (1 - alpha);
      const dark = Number(0.2126 * red + 0.7152 * green + 0.0722 * blue < threshold);
      const bit = invert ? 1 - dark : dark;
      cells[row * columns + column] = bit;
      blackPixels += bit;
    }
  }
  return {cells, blackPixels, whitePixels: cells.length - blackPixels};
}

export function createBitmapWif(input) {
  const drawdown = binaryDrawdown(input);
  const {columns, rows, cells, sourceName, conversion} = drawdown;
  const {threading, shaftCount} = groupWarpHistories(drawdown);
  const lifts = Array.from({length: rows}, (_unused, row) => {
    const selected = new Set();
    for (let column = 0; column < columns; column += 1) {
      if (cells[row * columns + column]) selected.add(threading[column]);
    }
    return [...selected];
  });
  const source = [
    '[WIF]', 'Version=1.1', 'Source Program=EVERDAY Lab binary drawdown ' + sourceName,
    '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes', 'NOTES=yes',
    '[WEAVING]', 'Shafts=' + shaftCount, 'Treadles=0', 'Rising Shed=yes',
    '[WARP]', 'Threads=' + columns,
    '[WEFT]', 'Threads=' + rows,
    '[THREADING]', ...threading.map((shaft, column) => (column + 1) + '=' + shaft),
    '[LIFTPLAN]', ...lifts.map((shafts, row) => (row + 1) + '=' + (shafts.length ? shafts.join(',') : '0')),
    '[NOTES]', '1=One source bit per crossing; bit 1 means warp over under this rising-shed model.',
    '2=Identical warp-end histories share the minimum shaft groups for this drawdown.',
    '3=Derived binary WIF; no yarn, loom, or physical setup is specified.',
    ...(conversion ? ['4=Grayscale threshold=' + conversion.threshold + '; black means luminance below threshold.',
      '5=Invert=' + conversion.invert + '; mirror horizontal=' + conversion.mirrorHorizontal
        + '; flip vertical=' + conversion.flipVertical + '.',
      '6=Binary-grid orientation=' + conversion.orientation + '.',
      '7=Resampling=' + (conversion.resampling?.method ?? 'none') + '; oriented input='
        + (conversion.resampling?.sourceColumns ?? columns) + 'x' + (conversion.resampling?.sourceRows ?? rows)
        + '; output=' + columns + 'x' + rows + '.'] : [])
  ].join('\n') + '\n';
  if (new TextEncoder().encode(source).byteLength > BITMAP_IMPORT_LIMITS.wifBytes) {
    throw new RangeError('生成的完整 WIF 超过 8 MiB；降低源图尺寸后重试。');
  }
  const parsed = parseWholeWif(source);
  if (parsed.columns !== columns || parsed.rows !== rows || parsed.shafts !== shaftCount
    || parsed.mode !== 'liftplan' || parsed.treadles !== 0
    || parsed.threading.some((shaft, column) => shaft !== threading[column])
    || parsed.cells.length !== cells.length || parsed.cells.some((bit, index) => bit !== cells[index])) {
    throw new TypeError('生成的 WIF 未能与源二值交点逐格复核。');
  }
  return {source, columns, rows, shafts: shaftCount, blackPixels: cells.reduce((sum, bit) => sum + bit, 0)};
}
