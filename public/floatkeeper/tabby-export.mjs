import {parseWholeWif, WHOLE_WIF_LIMITS} from './whole-wif.mjs';
import {createTabbyPlan} from './tabby-sequence.mjs';
import {readWifColors} from './source-colors.mjs';

const optionKeys = ['every', 'firstAction', 'secondAction', 'order', 'limit', 'tabbyColorA', 'tabbyColorB'];

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Object.getPrototypeOf(options) !== Object.prototype) {
    throw new TypeError('tabby WIF 导出选项必须是普通对象。');
  }
  const keys = Reflect.ownKeys(options);
  if (keys.length !== optionKeys.length || keys.some(key => !optionKeys.includes(key))) {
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

function replaceValue(source, entry, value) {
  const {line, divider} = entry;
  const afterDivider = line.text.slice(divider + 1);
  const comment = afterDivider.indexOf(';');
  const data = comment < 0 ? afterDivider : afterDivider.slice(0, comment);
  const leading = /^\s*/u.exec(data)[0];
  const trailing = /\s*$/u.exec(data)[0];
  const start = line.start + divider + 1;
  const end = start + data.length;
  return {start, end, replacement: leading + value + (trailing.length ? trailing : '')
    + (comment < 0 ? '' : afterDivider.slice(comment))};
}

function replaceNumberedLine(entry, key, value) {
  const {line, divider} = entry;
  const text = line.text;
  const left = text.slice(0, divider);
  const leading = /^\s*/u.exec(left)[0];
  const trailing = /\s*$/u.exec(left)[0];
  const keyStart = line.start + leading.length;
  const keyEnd = line.start + left.length - trailing.length;
  const after = text.slice(divider + 1);
  const comment = after.indexOf(';');
  const data = comment < 0 ? after : after.slice(0, comment);
  const valueLeading = /^\s*/u.exec(data)[0];
  const valueTrailing = /\s*$/u.exec(data)[0];
  const valueStart = line.start + divider + 1;
  return [
    {start: keyStart, end: keyEnd, replacement: String(key)},
    {start: valueStart, end: valueStart + data.length,
      replacement: valueLeading + value + (valueTrailing.length ? valueTrailing : '')
        + (comment < 0 ? '' : after.slice(comment))}
  ];
}

function removeLine(line) {
  return {start: line.start, end: line.end, replacement: ''};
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

function contentsValue(source, layout, key) {
  const line = layout.sections.get('CONTENTS')?.entries.get(key);
  if (!line) return null;
  const equals = line.line.text.indexOf('=');
  return line.line.text.slice(equals + 1).split(';', 1)[0].trim().toLowerCase();
}

function ensureContents(source, layout, entries, edits) {
  const section = layout.sections.get('CONTENTS');
  if (!section) throw new TypeError('WIF 缺少 [CONTENTS]，不能安全写入扩展稿。');
  const missing = [];
  for (const key of entries) {
    const current = section.entries.get(key);
    if (!current) missing.push(key + '=yes');
    else if (contentsValue(source, layout, key) !== 'yes') edits.push(replaceValue(source, current, 'yes'));
  }
  edits.push(...appendEntries(source, section, missing, layout));
}

function paletteEntries(source, layout) {
  const contents = layout.sections.get('CONTENTS');
  const enabled = name => contentsValue(source, layout, name) === 'yes';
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

function appendColorSection(source, layout, rows, edits) {
  if (!rows.length) return;
  const section = layout.sections.get('WEFT COLORS');
  if (section) {
    edits.push(...appendEntries(source, section, rows.map(row => row.index + '=' + row.color), layout));
    return;
  }
  const newline = layout.lines.find(line => line.newline)?.newline || '\n';
  const prefix = source.length && !/[\r\n]$/u.test(source) ? newline : '';
  edits.push({start: source.length, end: source.length, replacement: prefix + '[WEFT COLORS]' + newline
    + rows.map(row => row.index + '=' + row.color).join(newline) + newline});
}

function editActionSection(source, layout, name, planRows, sourceRows, edits) {
  const section = layout.sections.get(name);
  if (!section) throw new TypeError('原 WIF 缺少 [' + name + ']，不能构造扩展稿。');
  const missing = [];
  for (const [index, row] of planRows.entries()) {
    const value = name === 'LIFTPLAN' ? row.liftplan : row.action;
    const literal = value.length ? value.join(',') : '0';
    if (row.kind === 'pattern') {
      const entry = section.entries.get(String(row.sourceRow + 1));
      if (entry) edits.push(...replaceNumberedLine(entry, index + 1, literal));
      else missing.push((index + 1) + '=' + literal);
    } else missing.push((index + 1) + '=' + literal);
  }
  edits.push(...appendEntries(source, section, missing, layout));
}

export function exportTabbyWif(source, options) {
  validateOptions(options);
  const original = parseWholeWif(source);
  const planOptions = {every: options.every, firstAction: options.firstAction,
    secondAction: options.secondAction, order: options.order, limit: options.limit};
  const plan = createTabbyPlan(source, planOptions);
  if (plan.totalRows > WHOLE_WIF_LIMITS.dimension) {
    throw new RangeError('扩展后为 ' + plan.totalRows + ' 梭，超过 WIF 单轴 ' + WHOLE_WIF_LIMITS.dimension + ' 梭上限。');
  }
  const layout = scanLayout(source);
  const explicitColors = options.tabbyColorA !== null;
  const oldWeftColorsEnabled = contentsValue(source, layout, 'WEFT COLORS') === 'yes';
  const oldWeftColors = layout.sections.get('WEFT COLORS');
  if (explicitColors && !oldWeftColorsEnabled && [...(oldWeftColors?.entries.keys() ?? [])].some(key => /^\d+$/u.test(key))) {
    throw new TypeError('源 WIF 含未启用的 [WEFT COLORS] 记录；另存前须先明确处理这些隐藏的原稿颜色。');
  }
  const palette = explicitColors ? paletteEntries(source, layout) : null;
  if (explicitColors && [options.tabbyColorA, options.tabbyColorB].some(color => !palette.entries.has(color))) {
    throw new RangeError('Tabby 颜色 ID 必须存在于 WIF 已启用的 [COLOR TABLE]，且不超过 [COLOR PALETTE].Entries。');
  }
  const weave = layout.sections.get('WEAVING');
  if (!weave?.entries.has('TREADLES')) throw new TypeError('WIF 缺少 [WEAVING].Treadles。');
  const weft = layout.sections.get('WEFT');
  const threads = weft?.entries.get('THREADS');
  if (!threads) throw new TypeError('WIF 缺少 [WEFT].Threads。');
  const edits = [replaceValue(source, threads, String(plan.totalRows))];
  const actionContents = original.mode === 'liftplan' ? ['LIFTPLAN']
    : original.mode === 'tieup' ? ['TIEUP', 'TREADLING'] : ['TIEUP', 'TREADLING', 'LIFTPLAN'];
  ensureContents(source, layout, [...actionContents, ...(explicitColors ? ['WEFT COLORS'] : [])], edits);
  if (original.mode !== 'liftplan') editActionSection(source, layout, 'TREADLING', plan.rows, original.rows, edits);
  if (original.mode !== 'tieup') editActionSection(source, layout, 'LIFTPLAN', plan.rows, original.rows, edits);

  if (oldWeftColorsEnabled || explicitColors) {
    const colorSection = layout.sections.get('WEFT COLORS');
    const sourceColorEntries = new Map([...colorSection?.entries ?? []]
      .filter(([key]) => /^\d+$/u.test(key)).map(([key, entry]) => [key, entryValue(entry)]));
    for (const [key, entry] of colorSection?.entries ?? []) {
      if (/^\d+$/u.test(key)) edits.push(removeLine(entry.line));
    }
    const defaultColor = entryValue(layout.sections.get('WEFT')?.entries.get('COLOR'));
    const colorRows = [];
    for (const [index, row] of plan.rows.entries()) {
      if (row.kind === 'pattern') {
        const color = sourceColorEntries.get(String(row.sourceRow + 1)) ?? defaultColor;
        if (color) colorRows.push({index: index + 1, color});
      } else {
        const color = explicitColors ? (row.tabbyIndex === 0 ? options.tabbyColorA : options.tabbyColorB) : defaultColor;
        if (color) colorRows.push({index: index + 1, color});
      }
    }
    appendColorSection(source, layout, colorRows, edits);
  }

  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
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
    const beforeColors = readWifColors(source);
    const afterColors = readWifColors(output);
    for (const [index, row] of plan.rows.entries()) {
      if (row.kind === 'pattern') {
        const before = beforeColors.weft[row.sourceRow];
        const after = afterColors.weft[index];
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new TypeError('原稿第 ' + (row.sourceRow + 1)
          + ' 梭纬色在扩展稿中改变；没有导出。');
      }
    }
    if (explicitColors) {
      const [minimum, maximum] = (() => {
        const range = layout.sections.get('COLOR PALETTE').entries.get('RANGE').line.text
          .split('=', 2)[1].split(';', 1)[0].split(',').map(value => Number(value.trim()));
        return range;
      })();
      const expected = [options.tabbyColorA, options.tabbyColorB].map(color =>
        palette.entries.get(color).map(value => Math.round((value - minimum) / (maximum - minimum) * 255)));
      for (const [index, row] of plan.rows.entries()) {
        if (row.kind === 'tabby' && JSON.stringify(afterColors.weft[index])
          !== JSON.stringify(expected[row.tabbyIndex])) {
          throw new TypeError('新增 tabby 纬色未通过 WIF 调色板回读复核。');
        }
      }
    }
  }
  return {source: output, plan, insertedRows: plan.insertedRows, totalRows: plan.totalRows,
    columns: plan.columns, mode: plan.mode, sourceRows: plan.sourceRows};
}
