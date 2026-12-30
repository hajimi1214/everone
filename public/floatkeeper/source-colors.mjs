import {parseWholeWif} from './whole-wif.mjs';

const colorSections = new Set(['CONTENTS', 'COLOR PALETTE', 'COLOR TABLE', 'WARP', 'WEFT', 'WARP COLORS', 'WEFT COLORS']);
const enabledValues = new Set(['true', 'yes', 'on', '1']);

function readSections(source) {
  const sections = new Map();
  let entries = null;
  for (const rawLine of source.split(/\r\n?|\n/u)) {
    const line = rawLine.split(';', 1)[0].trim();
    if (!line) continue;
    if (line.startsWith('[')) {
      const name = line.slice(1, -1).trim().toUpperCase();
      entries = colorSections.has(name) ? new Map() : null;
      if (entries !== null) sections.set(name, entries);
      continue;
    }
    if (entries === null) continue;
    const divider = line.indexOf('=');
    let key = line.slice(0, divider).trim().toUpperCase();
    if (/^\d+$/u.test(key)) key = String(Number(key));
    entries.set(key, line.slice(divider + 1).trim());
  }
  return sections;
}

function integers(text, maximumLength) {
  if (typeof text !== 'string') return null;
  const parts = text.split(',', maximumLength + 1).map(part => part.trim());
  if (parts.length > maximumLength || parts.some(part => !/^\d+$/u.test(part))) return null;
  const values = parts.map(Number);
  return values.every(Number.isSafeInteger) ? values : null;
}

function readPalette(section, warnings, diagnostics = {palette: null}) {
  const metadata = section('COLOR PALETTE');
  const table = section('COLOR TABLE');
  if (!metadata || !table) {
    diagnostics.palette = 'missing-palette';
    warnings.push('缺少已启用的 [COLOR PALETTE] 或 [COLOR TABLE]，无法读取原稿颜色。');
    return null;
  }
  if ((metadata.get('FORM') ?? 'RGB').toUpperCase() !== 'RGB') {
    diagnostics.palette = 'unsupported-form';
    warnings.push('[COLOR PALETTE].Form 不是 RGB，原稿颜色不予绘制。');
    return null;
  }
  const entryLimit = integers(metadata.get('ENTRIES'), 1)?.[0];
  if (!entryLimit) {
    diagnostics.palette = 'invalid-entries';
    warnings.push('[COLOR PALETTE].Entries 须为正安全整数；原稿颜色保留为空。');
    return null;
  }
  const range = integers(metadata.get('RANGE'), 2);
  if (!range || range.length !== 2 || range[0] >= range[1]) {
    diagnostics.palette = 'invalid-range';
    warnings.push('[COLOR PALETTE].Range 须明确给出递增的最小、最大整数；未猜测颜色范围。');
    return null;
  }
  const [minimum, maximum] = range;
  const palette = new Map();
  for (const [key, literal] of table) {
    const index = integers(key, 1)?.[0];
    if (index > entryLimit) {
      warnings.push('[COLOR TABLE] ' + key + ' 超出 [COLOR PALETTE].Entries，已忽略。');
      continue;
    }
    const channels = integers(literal, 3);
    if (!index || !channels || channels.length !== 3
      || channels.some(channel => channel < minimum || channel > maximum)) {
      warnings.push('[COLOR TABLE] ' + key + ' 的编号或 RGB 无效，对应颜色保留为空。');
      continue;
    }
    palette.set(index, channels.map(channel => Math.round((channel - minimum) / (maximum - minimum) * 255)));
  }
  return palette;
}

function resolvePaletteIndex(literal, label, palette, warnings, onUnknown = () => {}) {
  const values = integers(literal, 4);
  if (!values || ![1, 4].includes(values.length) || values[0] < 1) {
    onUnknown('invalid-assignment');
    warnings.push(label + ' 须为一个或四个整数，首项为正数调色板索引；对应颜色保留为空。');
    return null;
  }
  if (!palette.has(values[0])) {
    onUnknown('invalid-palette-reference');
    warnings.push(label + ' 引用的调色板颜色 ' + values[0] + ' 缺失或无效；未使用旧式 RGB 补色。');
    return null;
  }
  return values[0];
}

function readThreads(direction, count, section, palette, warnings, reasons) {
  const group = section(direction);
  let groupReason = 'unassigned';
  const groupColor = group?.has('COLOR')
    ? resolvePaletteIndex(group.get('COLOR'), '[' + direction + '].Color', palette, warnings,
      reason => { groupReason = reason; }) : null;
  const indices = Array(count).fill(groupColor);
  reasons?.fill(groupColor === null ? groupReason : null);
  const overrides = section(direction + ' COLORS');
  for (const [key, literal] of overrides ?? []) {
    const index = integers(key, 1)?.[0];
    if (!index || index > count) {
      warnings.push('[' + direction + ' COLORS] ' + key + ' 不在有效线程编号内，已忽略。');
      continue;
    }
    if (reasons) reasons[index - 1] = null;
    indices[index - 1] = resolvePaletteIndex(literal, '[' + direction + ' COLORS] ' + key, palette, warnings,
      reason => { if (reasons) reasons[index - 1] = reason; });
  }
  const missing = indices.filter(index => index === null).length;
  if (missing) warnings.push((direction === 'WARP' ? '经线' : '纬线') + '有 ' + missing + ' 根缺少有效原稿颜色，以 null 保留。');
  return indices;
}

function readWifPalette(source) {
  const sections = readSections(source);
  const contents = sections.get('CONTENTS');
  const section = name => enabledValues.has(contents.get(name)?.toLowerCase()) ? sections.get(name) : undefined;
  const warnings = [];
  const diagnostics = {palette: null};
  const palette = readPalette(section, warnings, diagnostics);
  return {section, warnings, palette, diagnostics};
}

export function readWifColors(source, {includeReasons = false} = {}) {
  const {columns, rows} = parseWholeWif(source);
  const {section, warnings, palette, diagnostics} = readWifPalette(source);
  const reasons = includeReasons ? {warp: Array(columns), weft: Array(rows)} : null;
  const colors = (direction, count, axis) => {
    if (palette === null) {
      reasons?.[axis].fill(diagnostics.palette);
      return Array(count).fill(null);
    }
    return readThreads(direction, count, section, palette, warnings, reasons?.[axis])
      .map(index => index === null ? null : [...palette.get(index)]);
  };
  const warp = colors('WARP', columns, 'warp');
  const weft = colors('WEFT', rows, 'weft');
  const available = warp.some(color => color !== null) || weft.some(color => color !== null);
  const complete = warp.every(color => color !== null) && weft.every(color => color !== null);
  return {available, complete, warp, weft, warnings, ...(reasons ? {reasons} : {})};
}

export function readWifWarpYarns(source) {
  const {columns} = parseWholeWif(source);
  const {section, warnings, palette} = readWifPalette(source);
  const indices = palette === null ? Array(columns).fill(null) : readThreads('WARP', columns, section, palette, warnings);
  return indices.map(paletteIndex => ({paletteIndex, rgb: paletteIndex === null ? null : [...palette.get(paletteIndex)]}));
}
