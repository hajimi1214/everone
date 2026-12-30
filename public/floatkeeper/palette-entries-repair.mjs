import { parseWholeWif } from './whole-wif.mjs';
import {readWifColors} from './source-colors.mjs';

const enabledValues = new Set(['true', 'yes', 'on', '1']);

function colorSections(source) {
  const sections = new Map();
  const lines = [...source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)]
    .filter(match => match[0].length)
    .map(match => ({text: match[1], newline: match[2], start: match.index}));
  let section = null;
  for (const [index, row] of lines.entries()) {
    const line = (index === 0 ? row.text.replace(/^\uFEFF/u, '') : row.text).split(';', 1)[0].trim();
    const header = /^\[([^\[\]]+)\]\s*$/u.exec(line);
    if (header) {
      section = header[1].trim().toUpperCase();
      if (['CONTENTS', 'COLOR PALETTE', 'COLOR TABLE', 'WARP', 'WEFT', 'WARP COLORS', 'WEFT COLORS'].includes(section)) {
        sections.set(section, {index, rows: new Map()});
      }
      continue;
    }
    const target = sections.get(section);
    const equals = line.indexOf('=');
    if (!target || equals < 1) continue;
    let key = line.slice(0, equals).trim().toUpperCase();
    if (/^\d+$/u.test(key)) key = String(Number(key));
    target.rows.set(key, line.slice(equals + 1).trim());
  }
  return {sections, lines};
}

function sameCore(before, after) {
  return before.columns === after.columns && before.rows === after.rows && before.mode === after.mode
    && before.risingShed === after.risingShed && before.shafts === after.shafts && before.treadles === after.treadles
    && JSON.stringify(before.threading) === JSON.stringify(after.threading)
    && JSON.stringify(before.tieup) === JSON.stringify(after.tieup)
    && JSON.stringify(before.treadling) === JSON.stringify(after.treadling)
    && JSON.stringify(before.liftplan) === JSON.stringify(after.liftplan)
    && JSON.stringify(before.cells) === JSON.stringify(after.cells);
}

function colorCounts(colors) {
  return {warp: colors.warp.filter(Boolean).length, weft: colors.weft.filter(Boolean).length};
}

export function repairMissingPaletteEntries(source) {
  const before = parseWholeWif(source);
  const {sections, lines} = colorSections(source);
  const contents = sections.get('CONTENTS')?.rows;
  const palette = sections.get('COLOR PALETTE');
  const table = sections.get('COLOR TABLE')?.rows;
  if (!enabledValues.has(contents?.get('COLOR PALETTE')?.toLowerCase())
    || !enabledValues.has(contents?.get('COLOR TABLE')?.toLowerCase()) || !palette || !table) {
    throw new TypeError('只修补已启用的 COLOR PALETTE／COLOR TABLE；缺少调色板或表不能猜颜色。');
  }
  if (palette.rows.has('ENTRIES')) {
    throw new TypeError('回导稿已有 Entries 声明；不改写或推断现有调色板。');
  }
  if (!palette.rows.has('RANGE') || (palette.rows.get('FORM') ?? 'RGB').toUpperCase() !== 'RGB') {
    throw new TypeError('调色板缺少明确 RGB Range 或使用非 RGB Form；没有安全修补。');
  }
  const colorCount = table.size;
  if (!colorCount || !Number.isSafeInteger(colorCount)) {
    throw new TypeError('COLOR TABLE 没有可声明的颜色条目。');
  }
  const tableKeys = [...table.keys()];
  if (tableKeys.some((key, index) => !/^\d+$/u.test(key) || key !== String(index + 1))) {
    throw new TypeError('COLOR TABLE 不是从 1 连续编号；不推断 Entries。');
  }
  const paletteLine = lines[palette.index];
  const headerEnd = paletteLine.start + paletteLine.text.length;
  const newline = paletteLine.newline;
  if (!newline) throw new TypeError('COLOR PALETTE 节头没有换行；不重写输入文本。');
  const insertion = 'Entries=' + colorCount;
  const repairedSource = source.slice(0, headerEnd) + newline + insertion + newline
    + source.slice(headerEnd + newline.length);
  const after = parseWholeWif(repairedSource);
  const repairedColors = readWifColors(repairedSource);
  if (!sameCore(before, after) || !repairedColors.complete) {
    throw new Error('补齐 Entries 后未通过完整重解析与逐线颜色核验；没有输出修补稿。');
  }
  const sectionDetails = colorSections(repairedSource).sections;
  const declared = enabledValues.has(sectionDetails.get('CONTENTS')?.rows.get('COLOR TABLE')?.toLowerCase())
    ? sectionDetails.get('COLOR TABLE')?.rows : null;
  const referenced = new Set();
  for (const direction of ['WARP', 'WEFT']) {
    const group = sectionDetails.get(direction)?.rows.get('COLOR');
    if (group) referenced.add(Number(group.split(',', 1)[0].trim()));
    const overrides = sectionDetails.get(direction + ' COLORS')?.rows;
    for (const entry of overrides?.values() ?? []) referenced.add(Number(entry.split(',', 1)[0].trim()));
  }
  if (!declared || declared.size !== referenced.size || [...declared.keys()].some(key => !referenced.has(Number(key)))
    || [...referenced].some(index => !Number.isSafeInteger(index) || index < 1 || !declared.has(String(index)))) {
    throw new TypeError('COLOR TABLE 存在未被逐线颜色赋值实际引用的条目，无法推断 Entries（表 '
      + [...(declared?.keys() ?? [])].join(',') + '；逐线引用 ' + [...referenced].join(',') + '）。');
  }
  return {source: repairedSource, added: {section: 'COLOR PALETTE', key: 'Entries', value: colorCount},
    sameCore: true, beforeColors: readWifColors(source, {includeReasons: true}), afterColors: repairedColors,
    restoredColors: colorCounts(repairedColors), originalSource: source, originalModel: before, repairedModel: after,
    colorRows: colorCount};
}
