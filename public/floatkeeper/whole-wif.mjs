export const WHOLE_WIF_LIMITS = Object.freeze({ dimension: 1024, bytes: 8388608, lines: 32768 });
export const MAX_WIF_BYTES = WHOLE_WIF_LIMITS.bytes;

const standardSections = new Set([
  'WIF', 'CONTENTS', 'WEAVING', 'WARP', 'WEFT', 'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN',
  'TEXT', 'NOTES', 'COLOR PALETTE', 'COLOR TABLE', 'WARP SYMBOL PALETTE', 'WEFT SYMBOL PALETTE',
  'WARP SYMBOL TABLE', 'WEFT SYMBOL TABLE',
  ...['WARP', 'WEFT'].flatMap(direction => ['COLORS', 'SYMBOLS', 'SPACING', 'SPACING ZOOM',
    'THICKNESS', 'THICKNESS ZOOM'].map(kind => direction + ' ' + kind))
]);
export const MAX_SHAFTS_AND_TREADLES = 512;

function invalid(message) {
  throw new TypeError(message);
}

export function isPrivateWifSectionName(name) {
  return typeof name === 'string' && /^PRIVATE\s+\S+\s+\S(?:.*\S)?$/iu.test(name.trim());
}

function readLines(text) {
  if (typeof text !== 'string') invalid('WIF 必须是文本。');
  if (text.length > WHOLE_WIF_LIMITS.bytes || new TextEncoder().encode(text).length > WHOLE_WIF_LIMITS.bytes) {
    throw new RangeError('完整 WIF 超过 8 MiB 上限。');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) invalid('WIF 含不支持的控制字符。');
  const lines = [];
  let start = 0;
  for (const match of text.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    lines.push({ text: match[1], newline: match[2], start, end: start + match[0].length });
    start += match[0].length;
    if (lines.length > WHOLE_WIF_LIMITS.lines) throw new RangeError('完整 WIF 行数超过 32768 行上限。');
  }
  return lines;
}

function scan(text) {
  const lines = readLines(text);
  const sections = new Map();
  let section = null;
  for (const [index, line] of lines.entries()) {
    const content = (index === 0 ? line.text.replace(/^\uFEFF/u, '') : line.text).trim();
    if (!content || content.startsWith(';')) continue;
    if (content.startsWith('[')) {
      const header = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(content);
      if (!header) invalid('WIF 节名称无效，行 ' + (index + 1) + '。');
      const name = header[1].trim().toUpperCase();
      if (sections.has(name)) invalid('WIF 重复节 [' + name + ']。');
      if (!standardSections.has(name) && !isPrivateWifSectionName(name)) {
        invalid('不支持自定义或未知 WIF 节 [' + name + ']；未猜测其编织语义。');
      }
      if (section !== null) section.end = line.start;
      section = { name, entries: new Map(), header: index, end: text.length };
      sections.set(name, section);
      continue;
    }
    if (section === null) invalid('WIF 数据不在任何节内，行 ' + (index + 1) + '。');
    const divider = content.indexOf('=');
    if (divider < 1) invalid('WIF 须为键值对，行 ' + (index + 1) + '。');
    let key = content.slice(0, divider).trim().toUpperCase();
    if (/^\d+$/u.test(key)) key = String(Number(key));
    if (!key || section.entries.has(key)) invalid('WIF [' + section.name + '] 空键或重复键 ' + key + '。');
    section.entries.set(key, { value: content.slice(divider + 1).split(';', 1)[0].trim(), line: index });
  }
  for (const item of sections.values()) item.raw = text.slice(lines[item.header].start, item.end);
  return { lines, sections };
}

function integer(text, minimum, maximum, label) {
  if (typeof text !== 'string' || !/^\d+$/u.test(text)) invalid(label + ' 必须为整数。');
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 必须在 ' + minimum + '–' + maximum + ' 以内。');
  }
  return value;
}

function boolean(text, label) {
  const value = text?.toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(value)) return true;
  if (['false', 'no', 'off', '0'].includes(value)) return false;
  invalid(label + ' 须明确为 true/false、yes/no、on/off 或 1/0。');
}

function value(section, key) {
  return section?.entries.get(key)?.value;
}

function requireSection(sections, name) {
  const section = sections.get(name);
  if (!section) invalid('WIF 缺少 [' + name + ']。');
  return section;
}

function formatActionIndices(indices) {
  const displayed = indices.slice(0, 12).join('、');
  const remainder = indices.length - Math.min(indices.length, 12);
  return '编号 ' + displayed + (remainder > 0 ? '，另有 ' + remainder + ' 项' : '');
}

function lists(section, count, maximum, warnings) {
  const result = Array.from({ length: count }, () => []);
  const emptyActionRows = [];
  for (const [key, entry] of section.entries) {
    const index = integer(key, 1, count, '[' + section.name + '] 序号');
    if (entry.value === '') {
      if (section.name === 'THREADING') invalid('[THREADING] ' + key + ' 未声明经线穿综；不猜测空穿。');
      emptyActionRows.push(index);
      result[index - 1] = [];
      continue;
    }
    const entries = entry.value.split(',').map(item => integer(item.trim(), 0, maximum, '[' + section.name + '] ' + key));
    if (new Set(entries).size !== entries.length) invalid('[' + section.name + '] ' + key + ' 含重复编号。');
    if (entries.includes(0) && entries.length !== 1) invalid('[' + section.name + '] 的 0 不能与其他编号并存。');
    result[index - 1] = entries[0] === 0 ? [] : entries;
  }
  if (section.entries.size < count && section.name !== 'THREADING') {
    const missingRows = Array.from({length: count}, (_unused, index) => String(index + 1))
      .filter(key => !section.entries.has(key));
    warnings.push('[' + section.name + '] 缺失项按 WIF 零默认值保留为空动作，不删除行（'
      + formatActionIndices(missingRows) + '）。');
  }
  if (emptyActionRows.length) warnings.push('[' + section.name + '] ' + emptyActionRows.length
    + ' 个显式空行（' + formatActionIndices(emptyActionRows) + '）按零动作读取；可能来自未完成的织稿。');
  return result;
}

function weaveCells(threading, affectedShafts, risingShed) {
  const cells = [];
  for (const shafts of affectedShafts) {
    const affected = new Set(shafts);
    for (const entry of threading) {
      const raised = Array.isArray(entry) ? entry.some(shaft => affected.has(shaft)) : affected.has(entry);
      cells.push(Number(risingShed ? raised : !raised));
    }
  }
  return cells;
}

function readWhole(text) {
  const document = scan(text);
  const { sections } = document;
  const wif = requireSection(sections, 'WIF');
  if (value(wif, 'VERSION') !== '1.1') invalid('完整 WIF 仅支持 [WIF] Version=1.1。');
  const contents = requireSection(sections, 'CONTENTS');
  const enabled = new Set();
  const warnings = [];
  for (const [name, entry] of contents.entries) {
    if (!standardSections.has(name) && !isPrivateWifSectionName(name)) {
      invalid('[CONTENTS] 含未知节 ' + name + '；不支持自定义编织结构。');
    }
    if (boolean(entry.value, '[CONTENTS].' + name)) {
      requireSection(sections, name);
      enabled.add(name);
    }
  }
  for (const name of ['WEAVING', 'WARP', 'WEFT', 'THREADING']) {
    if (!enabled.has(name)) invalid('[CONTENTS] 未启用 [' + name + ']。');
  }
  const actionSections = ['TIEUP', 'TREADLING', 'LIFTPLAN'];
  if (!actionSections.some(name => contents.entries.has(name))) {
    const inferred = actionSections.filter(name => sections.has(name));
    if (inferred.length) {
      inferred.forEach(name => enabled.add(name));
      warnings.push('[CONTENTS] 未声明动作节；按实际存在的 [' + inferred.join(']、[')
        + '] 兼容读取。来源程序可能省略了可选目录标记，导出前请在目标 CAD 复核。');
    }
  }
  const weaving = sections.get('WEAVING');
  for (const [key, entry] of weaving.entries) {
    if (key === 'PROFILE' && !boolean(entry.value, '[WEAVING].Profile')) continue;
    if (!['SHAFTS', 'TREADLES', 'RISING SHED'].includes(key)) invalid('不支持 [WEAVING].' + key + ' 自定义或 Profile 编织结构。');
  }
  const maximum = WHOLE_WIF_LIMITS.dimension;
  const shafts = integer(value(weaving, 'SHAFTS'), 1, MAX_SHAFTS_AND_TREADLES, '[WEAVING].Shafts');
  const treadles = integer(value(weaving, 'TREADLES'), 0, MAX_SHAFTS_AND_TREADLES, '[WEAVING].Treadles');
  const risingShed = boolean(value(weaving, 'RISING SHED'), '[WEAVING].Rising Shed');
  const columns = integer(value(sections.get('WARP'), 'THREADS'), 1, maximum, '[WARP].Threads');
  const rows = integer(value(sections.get('WEFT'), 'THREADS'), 1, maximum, '[WEFT].Threads');
  const privateSections = [...sections.values()].filter(section => isPrivateWifSectionName(section.name));
  if (privateSections.length) {
    warnings.push('检测到 WIF 1.1 私有节：' + privateSections.map(section => '[' + section.name + ']').join('、')
      + '。内容不解释；组织动作修订会原样保留这些字节，但来源程序可能依赖或缓存其语义，须在目标 CAD 复核。');
  }
  const threading = lists(sections.get('THREADING'), columns, shafts, warnings).map((entry, index) => {
    if (!entry.length) invalid('经线 ' + (index + 1) + ' 必须明确穿入至少一片综；不猜测空穿。');
    return entry.length === 1 ? entry[0] : entry;
  });
  const hasTreadling = enabled.has('TREADLING');
  const hasTieup = enabled.has('TIEUP');
  const hasLiftplan = enabled.has('LIFTPLAN');
  if (hasTreadling && (!hasTieup || treadles === 0)) invalid('[TREADLING] 需要启用的 [TIEUP] 和正数 Treadles。');
  if (!hasTreadling && !hasLiftplan) invalid('WIF 须启用 [LIFTPLAN] 或 [TIEUP]+[TREADLING]。');
  const tieupSection = hasTieup ? sections.get('TIEUP') : null;
  const tieup = hasTieup ? lists(tieupSection, treadles, shafts, warnings) : null;
  const treadling = hasTreadling ? lists(sections.get('TREADLING'), rows, treadles, warnings) : null;
  const liftplan = hasLiftplan ? lists(sections.get('LIFTPLAN'), rows, shafts, warnings) : null;
  if (tieupSection && treadling) {
    for (const [key, entry] of tieupSection.entries) {
      if (entry.value !== '') continue;
      const treadle = Number(key);
      const dependentPicks = treadling.flatMap((pick, index) => pick.includes(treadle) ? [index + 1] : []);
      if (dependentPicks.length) {
        const displayedPicks = dependentPicks.slice(0, 12).map(pickNumber => '第 ' + pickNumber + ' 梭').join('、');
        const remainingPicks = dependentPicks.length - Math.min(dependentPicks.length, 12);
        warnings.push('空系综踏板 ' + treadle + ' 被' + displayedPicks
        + (remainingPicks ? '等另外 ' + remainingPicks + ' 梭' : '') + '引用；这些梭的受动综片为空。'
        + '可能来自未完成的织稿，也可能是有意空梭，请人工判断。');
      }
    }
  }
  const treadledShafts = treadling?.map(pick => [...new Set(pick.flatMap(treadle => tieup[treadle - 1]))].sort((left, right) => left - right)) ?? null;
  if (liftplan !== null && treadledShafts !== null && liftplan.some((pick, index) => {
    const ordered = [...pick].sort((left, right) => left - right);
    return ordered.length !== treadledShafts[index].length || ordered.some((shaft, item) => shaft !== treadledShafts[index][item]);
  })) invalid('[LIFTPLAN] 与 [TIEUP]+[TREADLING] 的逐梭受动综片不一致。');
  const effectiveLiftplan = liftplan ?? treadledShafts;
  const cells = weaveCells(threading, effectiveLiftplan, risingShed);
  const mode = hasTreadling && hasLiftplan ? 'both' : hasLiftplan ? 'liftplan' : 'tieup';
  const actionRowDiagnostics = {};
  for (const [name, actions, count] of [['TIEUP', tieup, treadles], ['TREADLING', treadling, rows], ['LIFTPLAN', liftplan, rows]]) {
    if (actions === null) continue;
    const section = sections.get(name);
    actionRowDiagnostics[name] = {
      explicitEmptyRows: [...section.entries].filter(([_key, entry]) => entry.value === '').map(([key]) => Number(key)),
      missingRows: Array.from({length: count}, (_unused, index) => index + 1).filter(index => !section.entries.has(String(index)))
    };
  }
  const parsed = { columns, rows, shafts, treadles, risingShed, threading, cells, liftplan, tieup, treadling,
    effectiveLiftplan: effectiveLiftplan.map(pick => [...pick]), actionRowDiagnostics, mode, warnings,
    privateSections: privateSections.map(section => ({name: section.name, raw: section.raw})),
    source: { version: '1.1', program: value(wif, 'SOURCE PROGRAM') ?? null, programVersion: value(wif, 'SOURCE VERSION') ?? null } };
  return { ...document, parsed };
}

export function parseWholeWif(text) {
  return readWhole(text).parsed;
}

export function readWholeWifSections(text) {
  const document = readWhole(text);
  const firstSection = document.sections.values().next().value;
  return {prefix: firstSection ? text.slice(0, document.lines[firstSection.header].start) : text,
    sections: [...document.sections.values()].map(section => ({name: section.name, raw: section.raw}))};
}

export function readRawWifSections(text) {
  const document = scan(text);
  return new Map([...document.sections].map(([name, section]) => [name, section.raw]));
}

export function readRawWifSection(text, name) {
  if (typeof name !== 'string' || !name.trim()) throw new TypeError('WIF 节名称不能为空。');
  return readRawWifSections(text).get(name.trim().toUpperCase()) ?? null;
}

const colorAxes = [['warp', 'WARP', 'columns', '经线'], ['weft', 'WEFT', 'rows', '纬梭']];

function activeColorSection(document, name) {
  const declaration = value(document.sections.get('CONTENTS'), name);
  const section = document.sections.get(name);
  if (declaration !== undefined && boolean(declaration, '[CONTENTS].' + name)) return section;
  if (section) invalid('[' + name + '] 存在但未启用；配色时不重新解释停用数据。');
  return null;
}

function exactColorway(document, axes) {
  const palette = activeColorSection(document, 'COLOR PALETTE');
  const table = activeColorSection(document, 'COLOR TABLE');
  if (Boolean(palette) !== Boolean(table)) invalid('COLOR PALETTE 与 COLOR TABLE 必须同时启用。');
  const channels = [];
  const limits = [0, 255];
  if (palette) {
    if ((value(palette, 'FORM') ?? 'RGB').toUpperCase() !== 'RGB') invalid('只支持 RGB 调色板。');
    const range = value(palette, 'RANGE')?.split(',').map(part => part.trim());
    if (range?.length !== 2) invalid('调色板必须明确声明两项 RGB Range。');
    range.forEach((part, index) => { limits[index] = integer(part, 0, Number.MAX_SAFE_INTEGER, 'RGB Range'); });
    const entries = integer(value(palette, 'ENTRIES'), 1, WHOLE_WIF_LIMITS.lines, '调色板 Entries');
    if (limits[0] >= limits[1] || table.entries.size !== entries) invalid('RGB Range 或调色板 Entries 与色表不符。');
    for (let slot = 1; slot <= entries; slot += 1) {
      const parts = value(table, String(slot))?.split(',').map(part => part.trim());
      if (parts?.length !== 3) invalid('色表必须从 1 连续编号，且每项包含三个 RGB 通道。');
      channels.push(parts.map(part => integer(part, ...limits, 'RGB 通道')));
    }
  }
  const slots = {};
  for (const [axis, name, dimension] of axes) {
    const count = document.parsed[dimension];
    const overrides = activeColorSection(document, name + ' COLORS');
    const slot = literal => {
      const parts = literal.split(',').map(part => part.trim());
      if (!palette || ![1, 4].includes(parts.length) || parts.some(part => !/^\d+$/u.test(part)
        || !Number.isSafeInteger(Number(part)))) invalid('[' + name + '] 含无法核对的颜色引用。');
      return integer(parts[0], 1, channels.length, '[' + name + '] 调色板编号');
    };
    const fallback = value(document.sections.get(name), 'COLOR');
    slots[axis] = Array(count).fill(fallback === undefined ? null : slot(fallback));
    for (const [key, entry] of overrides?.entries ?? []) {
      slots[axis][integer(key, 1, count, '[' + name + ' COLORS] 线程编号') - 1] = slot(entry.value);
    }
  }
  return {palette, table, channels, limits, slots};
}

function encodeExactRgb(rgb, [fromMin, fromMax], [toMin, toMax]) {
  const denominator = BigInt(fromMax - fromMin);
  return rgb.map(channel => {
    const numerator = BigInt(channel - fromMin) * BigInt(toMax - toMin);
    if (numerator % denominator) invalid('配色稿的 RGB 不能在当前稿的色值范围内无损表示；未生成副本。');
    return Number(BigInt(toMin) + numerator / denominator);
  });
}

function displayColorway({channels, limits: [minimum, maximum], slots}) {
  return Object.fromEntries(Object.entries(slots).map(([axis, sequence]) => [axis, sequence.map(slot => slot === null
    ? null : channels[slot - 1].map(channel => Math.round((channel - minimum) / (maximum - minimum) * 255)))]));
}

export function paintWifColorRange(source, {axis, start, end, rgb}) {
  if (!['warp', 'weft'].includes(axis)) invalid('配色范围只能沿经线或纬梭。');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end) {
    invalid('配色范围须为递增的 1 起始整数。');
  }
  if (!Array.isArray(rgb) || rgb.length !== 3
    || rgb.some(channel => !Number.isSafeInteger(channel) || channel < 0 || channel > 255)) {
    invalid('直接指定的 RGB 须包含三个 0–255 整数。');
  }
  const base = readWhole(source);
  if (base.parsed.privateSections.length) invalid('底稿含不透明私有 WIF 节；无法核对配色语义，不生成副本。');
  const input = exactColorway(base, colorAxes);
  const name = axis === 'warp' ? 'WARP' : 'WEFT';
  const count = axis === 'warp' ? base.parsed.columns : base.parsed.rows;
  if (end > count) throw new RangeError((axis === 'warp' ? '经线' : '纬梭') + '范围超出当前稿的 ' + count + ' 项。');
  const limits = input.palette ? input.limits : [0, 255];
  const exact = encodeExactRgb(rgb, [0, 255], limits);
  let slot = input.channels.findIndex(color => color.every((channel, index) => channel === exact[index])) + 1;
  const addPaletteEntry = slot === 0;
  if (addPaletteEntry) slot = input.channels.length + 1;
  const expected = {...input.slots, [axis]: [...input.slots[axis]]};
  for (let index = start - 1; index < end; index += 1) expected[axis][index] = slot;
  const {lines, sections} = base;
  const newline = lines.find(line => line.newline)?.newline ?? '\n';
  const edits = [];
  const insertions = new Map();
  const append = (at, entries) => {
    if (!insertions.has(at)) insertions.set(at, []);
    insertions.get(at).push(...entries);
  };
  const set = (section, key, nextValue) => {
    const entry = section.entries.get(key.toUpperCase());
    if (!entry) { append(section.end, [key + '=' + nextValue]); return; }
    const line = lines[entry.line];
    const startOffset = line.text.indexOf('=') + 1;
    const comment = line.text.indexOf(';', startOffset);
    const literal = line.text.slice(startOffset, comment < 0 ? line.text.length : comment);
    edits.push({start: line.start + startOffset + literal.length - literal.trimStart().length,
      end: line.start + startOffset + literal.trimEnd().length, text: String(nextValue)});
  };
  const contents = sections.get('CONTENTS');
  const palette = sections.get('COLOR PALETTE');
  const table = sections.get('COLOR TABLE');
  if (input.palette) {
    if (addPaletteEntry) {
      set(palette, 'Entries', slot);
      append(table.end, [slot + '=' + exact.join(',')]);
    }
  } else {
    set(contents, 'COLOR PALETTE', 'true');
    set(contents, 'COLOR TABLE', 'true');
    append(source.length, ['', '[COLOR PALETTE]', 'Entries=1', 'Range=0,255', '', '[COLOR TABLE]', '1=' + exact.join(',')]);
  }
  let overrideSection = sections.get(name + ' COLORS');
  if (!overrideSection) {
    set(contents, name + ' COLORS', 'true');
    append(source.length, ['', '[' + name + ' COLORS]']);
    const rows = expected[axis].map((value, index) => value === input.slots[axis][index]
      ? null : (index + 1) + '=' + value).filter(Boolean);
    append(source.length, rows);
  } else {
    for (let index = start; index <= end; index += 1) set(overrideSection, String(index), slot);
  }
  for (const [at, entries] of insertions) {
    const prefix = at > 0 && !/[\r\n]/u.test(source[at - 1]) ? newline : '';
    edits.push({start: at, end: at, text: prefix + entries.join(newline) + newline});
  }
  const pieces = [];
  let cursor = 0;
  for (const edit of edits.sort((left, right) => left.start - right.start)) {
    pieces.push(source.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  const output = pieces.join('') + source.slice(cursor);
  const checked = readWhole(output);
  const result = exactColorway(checked, colorAxes);
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const weaveKeys = ['rows', 'columns', 'shafts', 'treadles', 'mode', 'risingShed', 'threading', 'tieup',
    'treadling', 'liftplan', 'cells'];
  if (weaveKeys.some(key => !equal(base.parsed[key], checked.parsed[key])) || !equal(result.slots, expected)
    || !equal(result.limits, limits) || !equal(result.channels, input.channels.concat(addPaletteEntry ? [exact] : []))) {
    invalid('直接配色未通过完整组织、动作与逐线色序重解析；没有输出副本。');
  }
  const previous = displayColorway(input);
  const next = displayColorway(result);
  const changed = Object.fromEntries(colorAxes.map(([key]) => [key, next[key].filter((color, index) =>
    !equal(color, previous[key][index])).length]));
  return {source: output, before: previous, after: next, axis, start, end, rgb: [...rgb], changed,
    crossings: base.parsed.cells.length};
}

export function applyWifColorway(source, donor, {axis = 'both', alignment = 'exact'} = {}) {
  if (!['both', 'warp', 'weft'].includes(axis) || !['exact', 'repeat'].includes(alignment)) invalid('未知的配色方向或对齐方式。');
  const base = readWhole(source);
  if (base.parsed.privateSections.length) invalid('当前稿含私有 WIF 节；不能核对其中的配色语义，不生成副本。');
  const input = exactColorway(base, colorAxes);
  const selected = colorAxes.filter(([key]) => axis === 'both' || key === axis);
  const reference = exactColorway(readWhole(donor), selected);
  const limits = input.palette ? input.limits : reference.limits;
  const expected = {...input.slots};
  const newSlots = new Map();
  const newColors = [];
  const repeats = {};
  for (const [key, , , label] of selected) {
    const sequence = reference.slots[key];
    const count = input.slots[key].length;
    if (count % sequence.length !== 0 || alignment === 'exact' && count !== sequence.length) {
      invalid(label + '数量不匹配：当前 ' + count + '，配色稿 ' + sequence.length + '；不裁切或补尾。');
    }
    if (sequence.includes(null)) invalid('配色稿的' + label + '色序不完整。');
    repeats[key] = count / sequence.length;
    expected[key] = Array.from({length: count}, (_unused, index) => {
      const referenceSlot = sequence[index % sequence.length];
      if (!newSlots.has(referenceSlot)) {
        newColors.push(encodeExactRgb(reference.channels[referenceSlot - 1], reference.limits, limits));
        newSlots.set(referenceSlot, input.channels.length + newColors.length);
      }
      return newSlots.get(referenceSlot);
    });
  }

  const {lines, sections} = base;
  const newline = lines.find(line => line.newline)?.newline ?? '\n';
  const edits = [];
  const insertions = new Map();
  const append = (at, entries) => {
    if (!insertions.has(at)) insertions.set(at, []);
    insertions.get(at).push(...entries);
  };
  const set = (section, key, nextValue) => {
    const entry = section.entries.get(key.toUpperCase());
    if (!entry) { append(section.end, [key + '=' + nextValue]); return; }
    const line = lines[entry.line];
    const start = line.text.indexOf('=') + 1;
    const comment = line.text.indexOf(';', start);
    const literal = line.text.slice(start, comment < 0 ? line.text.length : comment);
    edits.push({start: line.start + start + literal.length - literal.trimStart().length,
      end: line.start + start + literal.trimEnd().length, text: String(nextValue)});
  };
  const contents = sections.get('CONTENTS');
  const colorRows = newColors.map((rgb, index) => (input.channels.length + index + 1) + '=' + rgb.join(','));
  if (input.palette) {
    set(input.palette, 'Entries', input.channels.length + newColors.length);
    append(input.table.end, colorRows);
  } else {
    set(contents, 'COLOR PALETTE', 'true');
    set(contents, 'COLOR TABLE', 'true');
    append(source.length, ['', '[COLOR PALETTE]', 'Entries=' + newColors.length, 'Range=' + limits.join(','),
      '', '[COLOR TABLE]', ...colorRows]);
  }
  for (const [key, name] of selected) {
    const sequence = expected[key];
    set(sections.get(name), 'Color', sequence[0]);
    const section = sections.get(name + ' COLORS');
    if (section) sequence.forEach((slot, index) => { set(section, String(index + 1), slot); });
    else {
      set(contents, name + ' COLORS', 'true');
      append(source.length, ['', '[' + name + ' COLORS]', ...sequence.map((slot, index) => (index + 1) + '=' + slot)]);
    }
  }
  for (const [at, entries] of insertions) {
    const prefix = at > 0 && !/[\r\n]/u.test(source[at - 1]) ? newline : '';
    edits.push({start: at, end: at, text: prefix + entries.join(newline) + newline});
  }
  const pieces = [];
  let cursor = 0;
  for (const edit of edits.sort((left, right) => left.start - right.start)) {
    pieces.push(source.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  const output = pieces.join('') + source.slice(cursor);
  const checked = readWhole(output);
  const result = exactColorway(checked, colorAxes);
  const equal = (before, after) => JSON.stringify(before) === JSON.stringify(after);
  if (!['rows', 'columns', 'shafts', 'treadles', 'mode', 'risingShed', 'threading', 'tieup', 'treadling', 'liftplan', 'cells']
    .every(key => equal(base.parsed[key], checked.parsed[key])) || !equal(result.slots, expected)
    || !equal(result.limits, limits) || !equal(result.channels, input.channels.concat(newColors))) {
    invalid('未通过完整交点、织机动作与色序重解析；没有输出配色副本。');
  }
  const changed = Object.fromEntries(colorAxes.map(([key]) => [key, result.slots[key].filter((slot, index) =>
    !equal(result.channels[slot - 1], input.channels[input.slots[key][index] - 1])).length]));
  return {source: output, before: displayColorway(input), after: displayColorway(result), repeats, changed,
    crossings: base.parsed.cells.length};
}

export function replaceThreading(text, oneBasedColumn, shafts) {
  const {parsed, lines, sections} = readWhole(text);
  if (!Number.isSafeInteger(oneBasedColumn) || oneBasedColumn < 1 || oneBasedColumn > parsed.columns) {
    throw new RangeError('经线编号须为 1–' + parsed.columns + '。');
  }
  if (!Array.isArray(shafts) || shafts.length < 1 || shafts.length > parsed.shafts) {
    throw new RangeError('穿综须选至少一片原编号综片，最多 ' + parsed.shafts + ' 片。');
  }
  const normalized = denseArray(shafts, shafts.length, 'shafts');
  if (normalized.some(number => !Number.isSafeInteger(number) || number < 1 || number > parsed.shafts)) {
    throw new RangeError('综片编号须为 1–' + parsed.shafts + '；不得填 0。');
  }
  if (new Set(normalized).size !== normalized.length) invalid('同一根经线不能重复选择同一综片。');
  const column = oneBasedColumn - 1;
  if (matchingAction(normalized, [].concat(parsed.threading[column]))) return text;

  const entry = sections.get('THREADING').entries.get(String(oneBasedColumn));
  const line = lines[entry.line];
  const afterDivider = line.text.indexOf('=') + 1;
  const comment = line.text.indexOf(';', afterDivider);
  const raw = line.text.slice(afterDivider, comment === -1 ? line.text.length : comment);
  const offset = line.start + afterDivider;
  const output = text.slice(0, offset + raw.length - raw.trimStart().length)
    + normalized.join(',') + text.slice(offset + raw.trimEnd().length);
  const confirmed = parseWholeWif(output);
  if (!matchingAction(normalized, [].concat(confirmed.threading[column]))) {
    invalid('单根经线穿综替换未通过完整 WIF 重解析确认。');
  }
  return output;
}

export function replaceTieupAction(text, treadle, shafts) {
  const {parsed, lines, sections} = readWhole(text);
  if (parsed.tieup === null || parsed.treadling === null) invalid('系综编辑需要原生 [TIEUP]+[TREADLING] 表示。');
  if (!Number.isSafeInteger(treadle) || treadle < 1 || treadle > parsed.treadles) {
    throw new RangeError('踏板编号须为 1–' + parsed.treadles + '。');
  }
  if (!Array.isArray(shafts) || shafts.length < 1 || shafts.length > parsed.shafts) {
    throw new RangeError('至少选择一片原编号综片，最多 ' + parsed.shafts + ' 片。');
  }
  const normalized = denseArray(shafts, shafts.length, 'shafts');
  if (normalized.some(number => !Number.isSafeInteger(number) || number < 1 || number > parsed.shafts)) {
    throw new RangeError('综片编号须为 1–' + parsed.shafts + '；不得填 0。');
  }
  if (new Set(normalized).size !== normalized.length) invalid('同一踏板不能重复绑定同一综片。');
  const nextTieup = parsed.tieup.map((pick, index) => index === treadle - 1 ? [...normalized] : [...pick]);
  const nextLiftplan = parsed.treadling.map(pick => [...new Set(pick.flatMap(number => nextTieup[number - 1]))]
    .sort((left, right) => left - right));
  if (matchingPicks(nextTieup, parsed.tieup)
    && (parsed.liftplan === null || matchingPicks(nextLiftplan, parsed.liftplan))) return text;
  const edits = collectActionEdits(text, lines, sections.get('TIEUP'), parsed.tieup, nextTieup);
  if (parsed.liftplan !== null) edits.push(...collectActionEdits(text, lines,
    sections.get('LIFTPLAN'), parsed.liftplan, nextLiftplan));
  let output = text;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  const confirmed = parseWholeWif(output);
  const expectedCells = weaveCells(parsed.threading, nextLiftplan, parsed.risingShed);
  if (confirmed.mode !== parsed.mode || !matchingPicks(confirmed.tieup, nextTieup)
    || !matchingPicks(confirmed.treadling, parsed.treadling)
    || !matchingPicks(confirmed.effectiveLiftplan, nextLiftplan)
    || parsed.liftplan !== null && !matchingPicks(confirmed.liftplan, nextLiftplan)
    || JSON.stringify(confirmed.cells) !== JSON.stringify(expectedCells)) {
    invalid('系综与逐梭受动综片未通过完整 WIF 重解析；原稿未改。');
  }
  return output;
}

export function normalizeExplicitEmptyActions(text) {
  const {lines, sections, parsed} = readWhole(text);
  const actionSections = [
    ['TIEUP', parsed.tieup],
    ['TREADLING', parsed.treadling],
    ['LIFTPLAN', parsed.liftplan]
  ];
  const edits = [];
  const newline = lines.find(line => line.newline)?.newline ?? '\n';
  for (const [name, actions] of actionSections) {
    if (actions === null) continue;
    const section = sections.get(name);
    for (const entry of section.entries.values()) {
      if (entry.value !== '') continue;
      const line = lines[entry.line];
      const divider = line.text.indexOf('=');
      const comment = line.text.indexOf(';', divider + 1);
      const dataEnd = comment === -1 ? line.text.length : comment;
      edits.push({start: line.start + divider + 1, end: line.start + dataEnd, replacement: line.text.slice(divider + 1, dataEnd) + '0'});
    }
    const missingRows = parsed.actionRowDiagnostics[name]?.missingRows ?? [];
    if (missingRows.length) {
      const entryPositions = [...section.entries].map(([key, entry]) => ({row: Number(key), at: lines[entry.line].start}));
      const insertionGroups = new Map();
      for (const row of missingRows) {
        const next = entryPositions.filter(entry => entry.row > row).sort((left, right) => left.row - right.row)[0];
        const at = next?.at ?? section.end;
        const group = insertionGroups.get(at) ?? [];
        group.push(row);
        insertionGroups.set(at, group);
      }
      for (const [at, rows] of insertionGroups) {
        const insertion = rows.sort((left, right) => left - right).map(row => String(row) + '=0' + newline).join('');
        const prefix = /[\r\n]$/u.test(text.slice(0, at)) ? '' : newline;
        edits.push({start: at, end: at, replacement: prefix + insertion});
      }
    }
  }
  if (!edits.length) return text;
  let output = text;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  const confirmed = parseWholeWif(output);
  if (confirmed.mode !== parsed.mode || confirmed.columns !== parsed.columns || confirmed.rows !== parsed.rows
    || confirmed.shafts !== parsed.shafts || confirmed.treadles !== parsed.treadles
    || JSON.stringify(confirmed.threading) !== JSON.stringify(parsed.threading)
    || JSON.stringify(confirmed.tieup) !== JSON.stringify(parsed.tieup)
    || JSON.stringify(confirmed.treadling) !== JSON.stringify(parsed.treadling)
    || JSON.stringify(confirmed.liftplan) !== JSON.stringify(parsed.liftplan)
    || JSON.stringify(confirmed.cells) !== JSON.stringify(parsed.cells)) {
    invalid('空动作副本重解析后改变了织稿语义；未生成副本。');
  }
  return output;
}

function denseArray(input, count, label) {
  if (!Array.isArray(input) || input.length !== count || Reflect.ownKeys(input).length !== count + 1) {
    invalid(label + ' 须为长度 ' + count + ' 的稠密数组，不含额外字段。');
  }
  return Array.from({ length: count }, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) invalid(label + ' 不能含空项或访问器。');
    return descriptor.value;
  });
}

function matchingAction(left, right) {
  if (left.length !== right.length) return false;
  const selection = new Set(right);
  return left.every(number => selection.has(number));
}

function matchingPicks(left, right) {
  return left.length === right.length && left.every((pick, row) => matchingAction(pick, right[row]));
}

export function planManualPickEdit(model, request) {
  const {row: sourcePick, repeatPeriod} = request;
  if (!Number.isSafeInteger(sourcePick) || sourcePick < 0 || sourcePick >= model.rows) {
    throw new RangeError('手工梭号超出织稿。');
  }
  if (!Object.hasOwn(request, 'repeatPeriod')) return {rows: [sourcePick]};
  if (!Number.isSafeInteger(repeatPeriod) || repeatPeriod < 1) throw new RangeError('重复周期须为正安全整数。');
  const {startPick = 0, endPick = model.rows - 1} = request;
  if (!Number.isSafeInteger(startPick) || !Number.isSafeInteger(endPick)
    || startPick < 0 || endPick >= model.rows || startPick > endPick) {
    throw new RangeError('重复编辑需要有效的可改梭范围。');
  }
  const copyCount = Math.floor((endPick - startPick + 1) / repeatPeriod);
  if (copyCount < 2) throw new RangeError('可改梭范围须容纳至少两个完整重复副本。');
  const endOfCopies = startPick + copyCount * repeatPeriod;
  if (sourcePick < startPick || sourcePick >= endOfCopies) throw new RangeError('所选梭不在可改范围的完整重复副本内。');

  const actions = model.mode === 'liftplan' ? model.liftplan : model.treadling;
  for (let row = startPick + repeatPeriod; row < endOfCopies; row += 1) {
    const previous = row - repeatPeriod;
    if (!matchingAction(actions[previous], actions[row])) {
      throw new RangeError('第 ' + (previous + 1) + ' 梭与第 ' + (row + 1) + ' 梭的原生动作不一致，不能按该周期联动。');
    }
  }
  const phase = (sourcePick - startPick) % repeatPeriod;
  const rows = Array.from({length: copyCount}, (_unused, copy) => startPick + phase + copy * repeatPeriod);
  return {rows, repeat: {period: repeatPeriod, copyCount, sourcePick}};
}

function collectActionEdits(text, lines, section, original, picks) {
  const edits = [];
  const missing = [];
  const newline = lines[section.header].newline || lines.find(line => line.newline)?.newline || '\n';
  for (const [row, pick] of picks.entries()) {
    if (matchingAction(pick, original[row])) continue;
    const entry = section.entries.get(String(row + 1));
    const literal = pick.length ? pick.join(',') : '0';
    if (!entry) {
      missing.push(String(row + 1) + '=' + literal);
      continue;
    }
    const line = lines[entry.line];
    const divider = line.text.indexOf('=');
    const comment = line.text.indexOf(';', divider + 1);
    const dataEnd = comment === -1 ? line.text.length : comment;
    const raw = line.text.slice(divider + 1, dataEnd);
    const leading = /^[ \t]*/u.exec(raw)[0].length;
    const trailing = /[ \t]*$/u.exec(raw)[0].length;
    edits.push({ start: line.start + divider + 1 + leading, end: line.start + dataEnd - trailing, replacement: literal });
  }
  if (missing.length) {
    const atEnd = section.end === text.length;
    const terminated = text.endsWith('\n') || text.endsWith('\r');
    const preceding = section.end > 0 && !['\n', '\r'].includes(text[section.end - 1]) ? newline : '';
    edits.push({ start: section.end, end: section.end,
      replacement: preceding + missing.join(newline) + (!atEnd || terminated ? newline : '') });
  }
  return edits;
}

function replaceActions(text, picks, kind) {
  const { parsed, lines, sections } = readWhole(text);
  const lifting = kind === 'LIFTPLAN';
  if (lifting && parsed.mode !== 'liftplan') invalid('仅支持单一 [LIFTPLAN] 的提综替换，不改写双表示。');
  if (!lifting && (parsed.treadling === null || parsed.tieup === null)) invalid('仅支持原文件已启用 [TIEUP]+[TREADLING] 的替换。');
  const original = lifting ? parsed.liftplan : parsed.treadling;
  const maximum = lifting ? parsed.shafts : parsed.treadles;
  const label = lifting ? '综片' : '踏板';
  const normalized = denseArray(picks, parsed.rows, 'picks').map((pick, row) => {
    if (!Array.isArray(pick) || pick.length > maximum) invalid('第 ' + (row + 1) + ' 梭须为有限' + label + '数组。');
    const entries = denseArray(pick, pick.length, '第 ' + (row + 1) + ' 梭');
    if (entries.some(number => !Number.isSafeInteger(number) || number < 1 || number > maximum)) {
      throw new RangeError(label + '编号须为 1–' + maximum + '；空动作请使用 []。');
    }
    if (new Set(entries).size !== entries.length) invalid('同一梭不能重复选择同一' + label + '。');
    return entries;
  });
  if (matchingPicks(normalized, original)) return text;
  const affectedShafts = lifting ? normalized : normalized.map(pick =>
    [...new Set(pick.flatMap(treadle => parsed.tieup[treadle - 1]))].sort((left, right) => left - right));
  const edits = collectActionEdits(text, lines, sections.get(kind), original, normalized);
  if (!lifting && parsed.liftplan !== null) {
    edits.push(...collectActionEdits(text, lines, sections.get('LIFTPLAN'), parsed.liftplan, affectedShafts));
  }
  let output = text;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  const confirmed = parseWholeWif(output);
  const expectedCells = weaveCells(parsed.threading, affectedShafts, parsed.risingShed);
  const actions = lifting ? confirmed.liftplan : confirmed.treadling;
  if (confirmed.mode !== parsed.mode || actions === null || !matchingPicks(actions, normalized)
    || !matchingPicks(confirmed.effectiveLiftplan, affectedShafts) || confirmed.cells.length !== expectedCells.length
    || confirmed.cells.some((cell, index) => cell !== expectedCells[index])) invalid('逐梭替换未通过完整重解析确认。');
  return output;
}

export function replaceTreadling(text, picks) { return replaceActions(text, picks, 'TREADLING'); }
export function replaceLiftplan(text, picks) { return replaceActions(text, picks, 'LIFTPLAN'); }

export function replacePickSequence(text, picks) {
  const original = readWhole(text).parsed;
  const actions = denseArray(picks, picks.length, 'picks').map((pick, row) => {
    if (!Array.isArray(pick)) invalid('第 ' + (row + 1) + ' 梭须为动作编号数组。');
    const entries = denseArray(pick, pick.length, '第 ' + (row + 1) + ' 梭');
    const maximum = original.mode === 'liftplan' ? original.shafts : original.treadles;
    if (entries.length > maximum || entries.some(number => !Number.isSafeInteger(number) || number < 1 || number > maximum)
      || new Set(entries).size !== entries.length) invalid('梭动作编号超出原稿结构或重复。');
    return [...entries].sort((left, right) => left - right);
  });
  if (!actions.length || actions.length > WHOLE_WIF_LIMITS.dimension) throw new RangeError('新梭序须为 1–1024 梭。');
  if (original.privateSections.length) throw new TypeError('插入／删减梭会改变行序；存在不透明私有 WIF 节，拒绝猜测其逐梭语义。');
  const document = readWholeWifSections(text);
  const sequence = original.mode === 'liftplan' ? actions
    : actions.map(action => [...new Set(action.flatMap(treadle => original.tieup[treadle - 1]))].sort((left, right) => left - right));
  const replacements = new Map();
  for (const sectionName of ['TREADLING', 'LIFTPLAN']) {
    const rows = sectionName === 'TREADLING'
      ? (original.mode === 'liftplan' ? null : actions)
      : (original.liftplan === null ? null : sequence);
    if (rows === null) continue;
    const section = document.sections.find(entry => entry.name === sectionName);
    if (!section) throw new TypeError('WIF 缺少启用的 [' + sectionName + '] 节。');
    const header = /^([^\r\n]*)(\r\n|\r|\n|$)/u.exec(section.raw);
    const headerName = header && /^\[\s*([^\]]+?)\s*\]/u.exec(header[1])?.[1]?.trim().toUpperCase();
    if (!header || headerName !== sectionName) throw new TypeError('WIF [' + sectionName + '] 节标题无效。');
    const newline = header[2] || '\n';
    const body = section.raw.slice(header[0].length);
    const bodyLines = body.split(/\r\n|\r|\n/u).filter(line => line.trim());
    if (bodyLines.some(line => !/^\s*\d+\s*=\s*[^;\r\n]*\s*$/u.test(line))) {
      throw new TypeError('[' + sectionName + '] 含行内注释或非标准行文本；为保留逐梭注释，不重写动作节。');
    }
    const terminated = /(?:\r\n|\r|\n)$/u.test(section.raw);
    replacements.set(sectionName, header[1] + newline + rows.map((pick, index) => (index + 1) + '=' + pick.join(',')).join(newline)
      + (terminated ? newline : ''));
  }
  const weft = document.sections.find(section => section.name === 'WEFT');
  if (!weft) throw new TypeError('WIF 缺少 [WEFT] 节。');
  const chunks = weft.raw.split(/(\r\n|\r|\n)/u);
  let threadCountLines = 0;
  for (let index = 0; index < chunks.length; index += 2) {
    if (!/^\s*Threads\s*=/iu.test(chunks[index])) continue;
    const match = /^(\s*Threads\s*=\s*)\d+(\s*(?:;.*)?)$/iu.exec(chunks[index]);
    if (!match) throw new TypeError('[WEFT].Threads 含不支持的行文本；没有修改梭序。');
    chunks[index] = match[1] + actions.length + match[2];
    threadCountLines += 1;
  }
  if (threadCountLines !== 1) throw new TypeError('[WEFT].Threads 必须恰有一条声明。');
  replacements.set('WEFT', chunks.join(''));
  const output = document.prefix + document.sections.map(section => replacements.get(section.name) ?? section.raw).join('');
  const verified = readWhole(output).parsed;
  const verifiedActions = verified.mode === 'liftplan' ? verified.liftplan : verified.treadling;
  if (verified.rows !== actions.length || verified.mode !== original.mode || !matchingPicks(verifiedActions, actions)
    || !matchingPicks(verified.effectiveLiftplan, sequence)) invalid('梭序输出未通过完整 WIF 重解析确认。');
  return output;
}

export function parseWholeWifForSequenceRecord(text) {
  return readWhole(text).parsed;
}
