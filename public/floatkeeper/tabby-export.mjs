import {parseWholeWif} from './whole-wif.mjs';
import {createTabbyPlan} from './tabby-sequence.mjs';

const optionKeys = ['every', 'firstAction', 'secondAction', 'order', 'limit', 'tabbyColorA', 'tabbyColorB'];
const optionalKeys = ['cadence', 'placement'];
const pickIndexedSections = new Set(['WEFT COLORS', 'WEFT SYMBOLS', 'WEFT SPACING',
  'WEFT SPACING ZOOM', 'WEFT THICKNESS', 'WEFT THICKNESS ZOOM']);

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Object.getPrototypeOf(options) !== Object.prototype) {
    throw new TypeError('tabby WIF 导出选项必须是普通对象。');
  }
  const keys = Reflect.ownKeys(options);
  if (optionKeys.some(key => !Object.hasOwn(options, key))
    || keys.some(key => !optionKeys.includes(key) && !optionalKeys.includes(key))) {
    throw new TypeError('tabby WIF 导出选项字段不完整或包含额外字段。');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('tabby WIF 导出选项不能包含访问器或不可枚举字段。');
    }
  }
  const firstColor = options.tabbyColorA;
  const secondColor = options.tabbyColorB;
  if ((firstColor === null) !== (secondColor === null)) {
    throw new TypeError('Tabby A 与 B 纬纱颜色必须同时选择或同时留空。');
  }
  for (const [label, color] of [['Tabby A', firstColor], ['Tabby B', secondColor]]) {
    if (color !== null && (!Number.isSafeInteger(color) || color < 1 || color > 512)) {
      throw new RangeError(label + ' 颜色须为 1–512 的正整数 WIF 调色板 ID。');
    }
  }
}

function scanLayout(source) {
  const lines = [];
  const sections = new Map();
  let section = null;
  let offset = 0;
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    const line = {text: match[1], newline: match[2], start: offset, end: offset + match[0].length};
    lines.push(line);
    offset = line.end;
    const value = (lines.length === 1 ? line.text.replace(/^\uFEFF/u, '') : line.text).trim();
    if (!value || value.startsWith(';')) continue;
    const header = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(value);
    if (header) {
      if (section) section.end = line.start;
      section = {name: header[1].trim().toUpperCase(), header: line, entries: new Map(), end: source.length};
      sections.set(section.name, section);
      continue;
    }
    if (!section) throw new TypeError('WIF 数据不在任何节内。');
    const divider = line.text.indexOf('=');
    if (divider < 1) continue;
    let key = line.text.slice(0, divider).trim().toUpperCase();
    if (/^\d+$/u.test(key)) key = String(Number(key));
    if (key) section.entries.set(key, {line, divider});
  }
  return {lines, sections};
}

function replaceValue(entry, value) {
  const {line, divider} = entry;
  const afterDivider = line.text.slice(divider + 1);
  const comment = afterDivider.indexOf(';');
  const data = comment < 0 ? afterDivider : afterDivider.slice(0, comment);
  const leading = /^\s*/u.exec(data)[0];
  const trailing = /\s*$/u.exec(data.slice(leading.length))[0];
  const start = line.start + divider + 1;
  const end = start + data.length;
  return {start, end, replacement: leading + value + trailing};
}

function replaceNumberedKey(entry, key) {
  const {line, divider} = entry;
  const text = line.text;
  const left = text.slice(0, divider);
  const leading = /^\s*/u.exec(left)[0];
  const trailing = /\s*$/u.exec(left)[0];
  const keyStart = line.start + leading.length;
  const keyEnd = line.start + left.length - trailing.length;
  return {start: keyStart, end: keyEnd, replacement: String(key)};
}

function entryValue(entry) {
  if (!entry) return null;
  return entry.line.text.slice(entry.line.text.indexOf('=') + 1).split(';', 1)[0].trim();
}

function appendEntries(source, section, entries, layout) {
  if (!entries.length) return [];
  const position = section?.end ?? source.length;
  const newline = section?.header.newline || layout.lines.find(line => line.newline)?.newline || '\n';
  const prefix = position > 0 && !/[\r\n]/u.test(source[position - 1]) ? newline : '';
  return [{start: position, end: position, replacement: prefix + entries.join(newline) + newline}];
}

function contentsValue(layout, key) {
  return entryValue(layout.sections.get('CONTENTS')?.entries.get(key));
}

function enabledValue(value) {
  return ['true', 'yes', 'on', '1'].includes(value?.toLowerCase());
}

function ensureContents(source, layout, entries, edits) {
  const section = layout.sections.get('CONTENTS');
  if (!section) throw new TypeError('WIF 缺少 [CONTENTS]，不能安全写入扩展稿。');
  const missing = [];
  for (const key of entries) {
    const current = section.entries.get(key);
    if (!current) missing.push(key + '=yes');
    else if (!enabledValue(entryValue(current))) edits.push(replaceValue(current, 'yes'));
  }
  edits.push(...appendEntries(source, section, missing, layout));
}

function paletteEntries(layout) {
  const enabled = name => enabledValue(contentsValue(layout, name));
  if (!enabled('COLOR PALETTE') || !enabled('COLOR TABLE')) {
    throw new TypeError('指定 Tabby 颜色需要已启用的 [COLOR PALETTE] 与 [COLOR TABLE]。');
  }
  const palette = layout.sections.get('COLOR PALETTE');
  const table = layout.sections.get('COLOR TABLE');
  const declared = Number(palette?.entries.get('ENTRIES')?.line.text.split('=', 2)[1]?.split(';', 1)[0].trim());
  if (!Number.isSafeInteger(declared) || declared < 1 || declared > 512) {
    throw new TypeError('[COLOR PALETTE].Entries 须为 1–512 的整数。');
  }
  const range = palette.entries.get('RANGE')?.line.text.split('=', 2)[1]?.split(';', 1)[0].split(',').map(value => Number(value.trim()));
  if (!range || range.length !== 2 || range.some(value => !Number.isSafeInteger(value)) || range[0] >= range[1]) {
    throw new TypeError('[COLOR PALETTE].Range 不可用于安全验证颜色 ID。');
  }
  const entries = new Map();
  for (const [key, entry] of table.entries) {
    if (!/^\d+$/u.test(key)) continue;
    const literal = entry.line.text.slice(entry.line.text.indexOf('=') + 1).split(';', 1)[0];
    const rgb = literal.trim().split(',').map(value => Number(value.trim()));
    const id = Number(key);
    if (Number.isSafeInteger(id) && id >= 1 && id <= declared && rgb.length === 3
      && rgb.every(value => Number.isSafeInteger(value) && value >= range[0] && value <= range[1])) entries.set(id, rgb);
  }
  return {declared, entries};
}

function effectiveWeftColors(layout, rows) {
  const overrides = enabledValue(contentsValue(layout, 'WEFT COLORS')) ? layout.sections.get('WEFT COLORS') : null;
  const base = entryValue(layout.sections.get('WEFT')?.entries.get('COLOR'));
  return Array.from({length: rows}, (_unused, row) => {
    const override = entryValue(overrides?.entries.get(String(row + 1)));
    return override ?? base;
  });
}

function appendSection(source, layout, name, entries, edits, newSections) {
  if (!entries.length) return;
  const section = layout.sections.get(name);
  if (section) {
    edits.push(...appendEntries(source, section, entries, layout));
    return;
  }
  newSections.push('[' + name + ']', ...entries);
}

function editActionSection(source, layout, name, planRows, edits) {
  const section = layout.sections.get(name);
  if (!section) throw new TypeError('原 WIF 缺少 [' + name + ']，不能构造扩展稿。');
  const missing = [];
  for (const [index, row] of planRows.entries()) {
    const value = name === 'LIFTPLAN' ? row.liftplan : row.action;
    const literal = value.length ? value.join(',') : '0';
    if (row.kind === 'pattern') {
      const entry = section.entries.get(String(row.sourceRow + 1));
      if (entry) {
        if (index !== row.sourceRow) edits.push(replaceNumberedKey(entry, index + 1));
      }
      else missing.push((index + 1) + '=' + literal);
    } else missing.push((index + 1) + '=' + literal);
  }
  edits.push(...appendEntries(source, section, missing, layout));
}

function appendTabbyNotes(source, layout, plan, options, explicitColors, edits, newSections) {
  const notes = layout.sections.get('NOTES');
  const existing = [...(notes?.entries.keys() ?? [])].filter(key => /^\d+$/u.test(key)).map(Number);
  const maximum = existing.length ? Math.max(...existing) : 0;
  const actionLabel = plan.actionKind === 'shafts' ? 'shaft' : 'treadle';
  const generated = [
    'Generated by EVERDAY Lab Floatkeeper as a separate tabby-expanded WIF derived from the source WIF opened in the local session.',
    'Original pattern picks retain their relative order. ' + (plan.cadence === 'alternating'
      ? 'One alternating A/B tabby pick is inserted' : 'One pair of tabby picks is inserted')
      + (plan.placement === 'before' ? ' before each group of ' + plan.every
        + ' original pattern picks, including the first and any final partial group.'
        : ' every ' + plan.every + ' original pattern picks, except after the final pattern pick.'),
    'User-declared tabby order: ' + (plan.order === 'first-second' ? 'A then B.' : 'B then A.'),
    'User-declared source ' + actionLabel + ' IDs: A=' + options.firstAction.join(',') + ' and B=' + options.secondAction.join(',') + '.',
    explicitColors ? 'User-declared tabby weft COLOR TABLE IDs: A=' + options.tabbyColorA + ' and B=' + options.tabbyColorB + '.'
      : 'No tabby color override was selected. Source per-pick weft colors follow their original picks and inserted picks inherit WEFT.Color when available.',
    'Floatkeeper used F=' + plan.limit + ' for its binary-grid diagnostic. Verify action and color mappings in the target CAD. This file is not a loom instruction or a weaving claim.'
  ];
  if (!Number.isSafeInteger(maximum) || maximum + generated.length > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('现有 [NOTES] 编号无法安全追加扩展来源记录。');
  }
  const entries = generated.map((note, index) => (maximum + index + 1) + '=' + note);
  appendSection(source, layout, 'NOTES', entries, edits, newSections);
}

function reindexPickSections(layout, planRows, originalRows, edits) {
  const sourceToOutput = [];
  for (const [index, row] of planRows.entries()) {
    if (row.kind === 'pattern') sourceToOutput[row.sourceRow] = index;
  }
  for (const [name, section] of layout.sections) {
    if (!pickIndexedSections.has(name)) continue;
    for (const [key, entry] of section.entries) {
      if (!/^\d+$/u.test(key)) continue;
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index < 1 || index > originalRows) {
        throw new RangeError('[' + name + '] 行 ' + key + ' 不在源稿梭序内；未猜测或丢弃逐梭属性。');
      }
      const target = sourceToOutput[index - 1];
      if (target === undefined) throw new Error('无法为 [' + name + '] 行 ' + key + ' 找到扩展梭位置。');
      if (target !== index - 1) edits.push(replaceNumberedKey(entry, target + 1));
    }
  }
}

function applyEdits(source, edits) {
  const output = [];
  let cursor = 0;
  for (const edit of edits.sort((left, right) => left.start - right.start || left.end - right.end)) {
    if (edit.start < cursor) throw new Error('扩展 WIF 的写入位置意外重叠。');
    output.push(source.slice(cursor, edit.start), edit.replacement);
    cursor = edit.end;
  }
  output.push(source.slice(cursor));
  return output.join('');
}

export function exportTabbyWif(source, options) {
  validateOptions(options);
  const original = parseWholeWif(source);
  const planOptions = {every: options.every, firstAction: options.firstAction,
    secondAction: options.secondAction, order: options.order, limit: options.limit};
  for (const key of optionalKeys) if (Object.hasOwn(options, key)) planOptions[key] = options[key];
  const plan = createTabbyPlan(source, planOptions);
  const layout = scanLayout(source);
  const explicitColors = options.tabbyColorA !== null;
  const notesDeclaration = contentsValue(layout, 'NOTES');
  const mayAppendNotes = notesDeclaration === null || enabledValue(notesDeclaration);
  const oldWeftColorsEnabled = enabledValue(contentsValue(layout, 'WEFT COLORS'));
  const oldWeftColors = layout.sections.get('WEFT COLORS');
  if (explicitColors && !oldWeftColorsEnabled && [...(oldWeftColors?.entries.keys() ?? [])].some(key => /^\d+$/u.test(key))) {
    throw new TypeError('源 WIF 含未启用的 [WEFT COLORS] 记录；另存前须先明确处理这些隐藏的原稿颜色。');
  }
  const palette = explicitColors ? paletteEntries(layout) : null;
  if (explicitColors && [options.tabbyColorA, options.tabbyColorB].some(color => !palette.entries.has(color))) {
    throw new RangeError('Tabby 颜色 ID 必须存在于 WIF 已启用的 [COLOR TABLE]，且不超过 [COLOR PALETTE].Entries。');
  }
  const weave = layout.sections.get('WEAVING');
  if (!weave?.entries.has('TREADLES')) throw new TypeError('WIF 缺少 [WEAVING].Treadles。');
  const weft = layout.sections.get('WEFT');
  const threads = weft?.entries.get('THREADS');
  if (!threads) throw new TypeError('WIF 缺少 [WEFT].Threads。');
  const edits = [replaceValue(threads, String(plan.totalRows))];
  const newSections = [];
  const actionContents = original.mode === 'liftplan' ? ['LIFTPLAN']
    : original.mode === 'tieup' ? ['TIEUP', 'TREADLING'] : ['TIEUP', 'TREADLING', 'LIFTPLAN'];
  ensureContents(source, layout, [...actionContents, ...(mayAppendNotes ? ['NOTES'] : []),
    ...(explicitColors && plan.insertedRows > 0 ? ['WEFT COLORS'] : [])], edits);
  if (original.mode !== 'liftplan') editActionSection(source, layout, 'TREADLING', plan.rows, edits);
  if (original.mode !== 'tieup') editActionSection(source, layout, 'LIFTPLAN', plan.rows, edits);
  reindexPickSections(layout, plan.rows, original.rows, edits);
  if (mayAppendNotes) appendTabbyNotes(source, layout, plan, options, explicitColors, edits, newSections);

  if (explicitColors) {
    const colorEntries = [];
    for (const [index, row] of plan.rows.entries()) {
      if (row.kind === 'tabby') colorEntries.push((index + 1) + '='
        + (row.tabbyIndex === 0 ? options.tabbyColorA : options.tabbyColorB));
    }
    appendSection(source, layout, 'WEFT COLORS', colorEntries, edits, newSections);
  }
  edits.push(...appendEntries(source, null, newSections, layout));

  const output = applyEdits(source, edits);
  const checked = parseWholeWif(output);
  if (checked.mode !== original.mode || checked.columns !== original.columns || checked.rows !== plan.totalRows
    || checked.shafts !== original.shafts || checked.treadles !== original.treadles
    || checked.risingShed !== original.risingShed
    || JSON.stringify(checked.threading) !== JSON.stringify(original.threading)
    || checked.cells.length !== plan.cells.length || checked.cells.some((cell, index) => cell !== plan.cells[index])) {
    throw new TypeError('扩展 WIF 未通过尺寸、穿综、表示模式或全梭交点复核；原稿保持不变。');
  }
  for (const [index, row] of plan.rows.entries()) {
    if (row.kind === 'pattern') {
      const oldLift = original.effectiveLiftplan[row.sourceRow];
      if (oldLift.length !== row.liftplan.length || oldLift.some((shaft, item) => shaft !== row.liftplan[item])) {
        throw new Error('内部 tabby 计划改变了原梭受动综片。');
      }
    }
    const actual = checked.effectiveLiftplan[index];
    if (actual.length !== row.liftplan.length || actual.some((shaft, item) => shaft !== row.liftplan[item])) {
      throw new TypeError('扩展 WIF 第 ' + (index + 1) + ' 梭未能重建指定综片。');
    }
    if (checked.treadling && (checked.treadling[index].length !== row.action.length
      || checked.treadling[index].some((treadle, item) => treadle !== row.action[item]))) {
      throw new TypeError('扩展 WIF 第 ' + (index + 1) + ' 梭未能保留指定踏板。');
    }
  }
  if (oldWeftColorsEnabled || explicitColors) {
    const originalColorIds = effectiveWeftColors(layout, original.rows);
    const outputColorIds = effectiveWeftColors(scanLayout(output), plan.totalRows);
    const expected = plan.rows.map(row => row.kind === 'pattern' ? originalColorIds[row.sourceRow]
      : explicitColors ? String(row.tabbyIndex === 0 ? options.tabbyColorA : options.tabbyColorB)
        : entryValue(layout.sections.get('WEFT')?.entries.get('COLOR')));
    if (JSON.stringify(outputColorIds) !== JSON.stringify(expected)) {
      throw new TypeError('扩展 WIF 的纬纱 palette ID、逐梭覆盖或默认继承未通过精确回读；没有导出。');
    }
  }
  return {source: output, plan, insertedRows: plan.insertedRows, totalRows: plan.totalRows,
    columns: plan.columns, mode: plan.mode, sourceRows: plan.sourceRows};
}
