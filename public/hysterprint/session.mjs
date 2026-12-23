import { moveDrive, replayImprint } from './engine.mjs';

export const MAX_STROKES = 1024;
export const PALETTES = Object.freeze({
  carbon: Object.freeze(['#343532', '#666355', '#969080']),
  indigo: Object.freeze(['#233f57', '#416783', '#78909b']),
  copper: Object.freeze(['#426a61', '#8e533a', '#b08c59'])
});

function appearance(palette, layout) {
  if (!Object.hasOwn(PALETTES, palette) || !['scatter', 'threshold'].includes(layout)) {
    throw new RangeError('不支持的墨色或印面编排。');
  }
}

export function replayDrives(drives, resolution = 32) {
  if (!Array.isArray(drives) || drives.length > MAX_STROKES
    || drives.some(drive => !Number.isFinite(drive) || drive < -1 || drive > 1)) {
    throw new RangeError('路径最多 1024 笔，每笔须为 −1 到 +1 的有限输入。');
  }
  return replayImprint(drives, { resolution });
}

export function encodeSession({ imprint, palette = 'carbon', layout = 'scatter' }) {
  appearance(palette, layout);
  if (!Array.isArray(imprint?.history) || imprint.history.length > MAX_STROKES) throw new RangeError('路径长度无效，未生成保存文件。');
  moveDrive(imprint, imprint.drive);
  const drives = imprint.history.map(event => event.to);
  return JSON.stringify({ kind: 'everone-hysterprint', version: 1, resolution: imprint.resolution, drives, palette, layout }, null, 2);
}

export function decodeSession(source) {
  if (typeof source !== 'string' || source.length > 100000) throw new RangeError('续作文件上限为 100,000 字符。');
  const record = JSON.parse(source);
  if (!record || record.kind !== 'everone-hysterprint' || record.version !== 1) {
    throw new RangeError('这不是回痕的第一版续作文件。');
  }
  if (!Number.isInteger(record.resolution)) throw new RangeError('续作文件缺少整数分辨率。');
  appearance(record.palette, record.layout);
  const imprint = replayDrives(record.drives, record.resolution);
  return { imprint, palette: record.palette, layout: record.layout };
}

export function capturePrint(source) {
  return decodeSession(encodeSession(source));
}

function xml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function printMarkup(imprint, { palette = 'carbon', layout = 'scatter', metadata = false, interactive = false, differences = [], draft = false } = {}) {
  appearance(palette, layout);
  const count = imprint.cells.filter(cell => cell !== null).length;
  const scatterSide = Math.ceil(Math.sqrt(count));
  const side = layout === 'scatter' ? scatterSide : imprint.resolution;
  const pitch = 552 / side;
  let ordinal = 0;
  const changed = new Set(differences);
  const marks = [];
  for (const [index, cell] of imprint.cells.entries()) {
    if (cell === null) continue;
    const position = (ordinal * (side * 2 + 1)) % (side * side);
    const column = layout === 'scatter' ? position % side : index % imprint.resolution;
    const row = layout === 'scatter' ? Math.floor(position / side) : Math.floor(index / imprint.resolution);
    const inkIndex = Math.min(2, Math.floor((cell.alpha + cell.beta + 2) * 0.75));
    marks.push('<rect x="' + (44 + column * pitch + 1.5).toFixed(3) + '" y="' + (38 + row * pitch + 1.5).toFixed(3)
      + '" width="' + (pitch - 3).toFixed(3) + '" height="' + (pitch - 3).toFixed(3)
      + '" rx="0.7" fill="' + (cell.state ? PALETTES[palette][inkIndex] : '#e8dfcf') + '"'
      + (interactive ? ' data-cell-index="' + index + '" data-target-difference="' + changed.has(index) + '"' : '') + '/>');
    ordinal += 1;
  }
  const meta = metadata ? '<metadata>' + xml(encodeSession({ imprint, palette, layout })) + '</metadata>' : '';
  return '<title>回痕 / Hysterprint</title><desc>经典离散 Preisach 型记忆模型生成的数字版画；不是实物材料或访客记录。</desc>' + meta
    + '<rect width="640" height="640" fill="#f7f2e7"/>' + marks.join('')
    + '<path d="M44 610H596" stroke="#cfc6b5" stroke-width="0.7"/>'
    + '<text x="44" y="627" font-size="8" font-family="monospace" fill="#777164">'
    + (draft ? 'TARGET / NOT YET A COMMITTED PRINT' : 'HYSTERPRINT / u ' + imprint.drive.toFixed(2) + ' / ' + imprint.history.length + ' strokes')
    + '</text><text x="596" y="627" text-anchor="end" font-size="8" font-family="monospace" fill="#777164">'
    + imprint.onCount + ' / ' + count + '</text>';
}

export function encodePrint(imprint, options = {}) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 640 640">'
    + printMarkup(imprint, { ...options, metadata: true }) + '</svg>';
}
