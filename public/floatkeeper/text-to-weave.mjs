const fontFamilies = new Set(['sans-serif', 'serif', 'monospace']);
const maximumCells = 1024 * 1024;

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + '须为 ' + minimum + '–' + maximum + ' 的整数。');
  }
  return value;
}

export function parseTextWeaveStructure(text, label = '组织矩阵') {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > 32768) {
    throw new RangeError(label + '须为不超过 32 KiB 的二值文本。');
  }
  const rows = text.replace(/\r\n?/gu, '\n').split('\n').map(row => row.replace(/[\s,;|]+/gu, '')).filter(Boolean);
  if (!rows.length || rows.some(row => !/^[01]+$/u.test(row))) throw new TypeError(label + '只接受按行排列的 0/1。');
  const columns = rows[0].length;
  integer(columns, 1, 64, label + '宽度');
  integer(rows.length, 1, 64, label + '高度');
  if (rows.some(row => row.length !== columns)) throw new RangeError(label + '每行必须具有相同宽度。');
  return {columns, rows: rows.length, cells: Uint8Array.from(rows.join(''), value => Number(value))};
}

function normalizeStructure(source, label) {
  if (typeof source === 'string') return parseTextWeaveStructure(source, label);
  if (!source || Object.getPrototypeOf(source) !== Object.prototype
    || Reflect.ownKeys(source).some(key => !['columns', 'rows', 'cells'].includes(key))) {
    throw new TypeError(label + '须为二值周期矩阵或完整 WIF 组织稿。');
  }
  const columns = integer(source.columns, 1, 1024, label + '经线数');
  const rows = integer(source.rows, 1, 1024, label + '梭数');
  if (columns * rows > maximumCells || !(source.cells instanceof Uint8Array)
    || source.cells.length !== columns * rows || source.cells.some(value => value !== 0 && value !== 1)) {
    throw new RangeError(label + '必须含完整、有效、最多 1024×1024 的二值组织。');
  }
  return {columns, rows, cells: Uint8Array.from(source.cells)};
}

function graphemes(text) {
  if (typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)].map(item => item.segment);
  }
  return Array.from(text);
}

function wrapParagraph(paragraph, measure, maximumWidth) {
  if (!paragraph) return [''];
  const tokens = paragraph.match(/\s+|\S+/gu) ?? [];
  const lines = [];
  let line = '';
  function pushLine() {
    lines.push(line.trimEnd());
    line = '';
  }
  function appendWord(word) {
    if (measure(word) <= maximumWidth) {
      line = word;
      return;
    }
    for (const grapheme of graphemes(word)) {
      if (measure(grapheme) > maximumWidth) throw new RangeError('字号下单个字符仍宽于最大经线数。');
      if (measure(line + grapheme) <= maximumWidth) line += grapheme;
      else { if (line) pushLine(); line = grapheme; }
    }
  }
  for (const token of tokens) {
    if (/^\s+$/u.test(token)) {
      if (!line) continue;
      if (measure(line + token) <= maximumWidth) line += token;
      else pushLine();
      continue;
    }
    if (line && measure(line + token) <= maximumWidth) line += token;
    else {
      if (line) pushLine();
      appendWord(token);
    }
  }
  if (line) pushLine();
  return lines.length ? lines : [''];
}

function wrappedLines(text, measure, maximumWidth) {
  return text.replace(/\r\n?/gu, '\n').split('\n').flatMap(paragraph => wrapParagraph(paragraph, measure, maximumWidth));
}

function textBounds(context, text) {
  const metrics = context.measureText(text);
  const left = Math.ceil(Math.max(0, metrics.actualBoundingBoxLeft ?? 0));
  return {left, width: left + Math.max(metrics.width, metrics.actualBoundingBoxRight ?? 0),
    height: 2 * Math.max(0, metrics.actualBoundingBoxAscent ?? 0, metrics.actualBoundingBoxDescent ?? 0)};
}

function readSettings(input) {
  const keys = ['text', 'columns', 'fontFamily', 'fontSize', 'threshold', 'fillStructure', 'backgroundStructure'];
  if (!input || Object.getPrototypeOf(input) !== Object.prototype || Reflect.ownKeys(input).length !== keys.length
    || keys.some(key => !Object.hasOwn(input, key))) throw new TypeError('文字织稿设置字段不完整或含未支持字段。');
  if (typeof input.text !== 'string' || input.text.length > 4096
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input.text) || !input.text.trim()) {
    throw new RangeError('文字须为 1–4096 个字符，且不能只含空白或控制符。');
  }
  const columns = integer(input.columns, 4, 1024, '最大经线数');
  const fontSize = integer(input.fontSize, 8, 96, '字号上限');
  const threshold = integer(input.threshold, 0, 255, '文字抗锯齿阈值');
  if (!fontFamilies.has(input.fontFamily)) throw new RangeError('请选择本机 serif、sans-serif 或 monospace 字体族。');
  return {...input, columns, fontSize, threshold,
    fill: normalizeStructure(input.fillStructure, '文字区组织'),
    background: normalizeStructure(input.backgroundStructure, '背景组织')};
}

export function createTextWeaveDraft(input, {canvasFactory = () => document.createElement('canvas')} = {}) {
  const settings = readSettings(input);
  const canvas = canvasFactory();
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('当前环境没有可用的本机 2D 文字画布。');
  const context = canvas.getContext('2d', {willReadFrequently: true});
  if (!context || typeof context.measureText !== 'function' || typeof context.fillText !== 'function'
    || typeof context.getImageData !== 'function') throw new TypeError('当前环境不支持所需的本机文字画布。');
  let fontSize = settings.fontSize;
  let lines = null;
  let lineHeight = 0;
  for (; fontSize >= 8; fontSize -= 1) {
    context.font = fontSize + 'px ' + settings.fontFamily;
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    const measure = text => textBounds(context, text).width;
    try { lines = wrappedLines(settings.text, measure, settings.columns); }
    catch (error) { if (error instanceof RangeError) { lines = null; continue; } throw error; }
    lineHeight = Math.ceil(Math.max(fontSize * 1.25, ...lines.map(line => textBounds(context, line).height)));
    if (lines.length * lineHeight <= 1024) break;
    lines = null;
  }
  if (!lines) throw new RangeError('文字在 1024 梭上限内需要低于 8 px 字号；请缩短文字或增加最大经线数。');
  const rows = lines.length * lineHeight;
  if (settings.columns * rows > maximumCells) throw new RangeError('文字组织超过 1024×1024 个交点。');
  canvas.width = settings.columns;
  canvas.height = rows;
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, settings.columns, rows);
  context.font = fontSize + 'px ' + settings.fontFamily;
  context.textBaseline = 'middle';
  context.textAlign = 'left';
  context.fillStyle = '#000000';
  for (let line = 0; line < lines.length; line += 1) {
    context.fillText(lines[line], textBounds(context, lines[line]).left, line * lineHeight + lineHeight / 2);
  }
  const rgba = context.getImageData(0, 0, settings.columns, rows).data;
  const textMask = new Uint8Array(settings.columns * rows);
  const cells = new Uint8Array(settings.columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < settings.columns; column += 1) {
      const index = row * settings.columns + column;
      const offset = index * 4;
      const alpha = rgba[offset + 3] / 255;
      const luminance = (rgba[offset] * 0.2126 + rgba[offset + 1] * 0.7152 + rgba[offset + 2] * 0.0722) * alpha
        + 255 * (1 - alpha);
      const isLetter = luminance < settings.threshold;
      textMask[index] = Number(isLetter);
      const structure = isLetter ? settings.fill : settings.background;
      cells[index] = structure.cells[(row % structure.rows) * structure.columns + column % structure.columns];
    }
  }
  return {columns: settings.columns, rows, cells, textMask, lines, fontFamily: settings.fontFamily,
    requestedFontSize: settings.fontSize, renderedFontSize: fontSize, lineHeight, threshold: settings.threshold,
    fillStructure: {columns: settings.fill.columns, rows: settings.fill.rows},
    backgroundStructure: {columns: settings.background.columns, rows: settings.background.rows}};
}
