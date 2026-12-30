import {parseWholeWif, WHOLE_WIF_LIMITS, MAX_WIF_BYTES, isPrivateWifSectionName} from './whole-wif.mjs';
import {convertToLiftplan} from './liftplan-export.mjs';
import {readWifColors} from './source-colors.mjs';

const MAX_BYTES = MAX_WIF_BYTES;
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const CRLF = CR + LF;

function layout(source) {
  const sections = new Map(); let current = null; const lines = [];
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    const line = {text: match[1], start: match.index, end: match.index + match[0].length, newline: match[2]};
    lines.push(line);
    const content = (lines.length === 1 ? line.text.replace(/^\uFEFF/u, '') : line.text).trim();
    if (!content || content.startsWith(';')) continue;
    const header = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(content);
    if (header) {
      if (current) current.end = line.start;
      current = {name: header[1].trim().toUpperCase(), header: line, entries: new Map(), end: source.length};
      sections.set(current.name, current);
      continue;
    }
    const divider = line.text.indexOf('=');
    if (current && divider > 0) {
      const key = line.text.slice(0, divider).trim().toUpperCase();
      current.entries.set(/^\d+$/u.test(key) ? String(Number(key)) : key, line);
    }
  }
  for (const section of sections.values()) section.raw = source.slice(section.header.start, section.end);
  sections.lines = lines;
  return sections;
}

function valueEdit(line, value) {
  const divider = line.text.indexOf('='); const comment = line.text.indexOf(';', divider + 1);
  const end = comment < 0 ? line.text.length : comment; const raw = line.text.slice(divider + 1, end);
  const start = line.start + divider + 1 + raw.length - raw.trimStart().length;
  return {start, end: start + raw.trim().length, replacement: value};
}

function replaceEntries(sections, name, entries, edits) {
  const section = sections.get(name); if (!section) throw new TypeError('少综 WIF 缺少 [' + name + ']。');
  for (const [key, value] of entries) {
    const line = section.entries.get(String(key).toUpperCase());
    if (!line) throw new TypeError('少综 WIF [' + name + '] 缺少 ' + key + '。');
    edits.push(valueEdit(line, value));
  }
}

function lineValue(line) {
  return line.text.slice(line.text.indexOf('=') + 1).split(';', 1)[0].trim();
}

function appendAt(source, sections, section, lines) {
  const position = section?.end ?? source.length;
  const newline = section?.header.newline || sections.lines.find(line => line.newline)?.newline || LF;
  const previous = position ? source[position - 1] : '';
  const prefix = previous && previous !== LF && previous !== CR ? newline : '';
  const suffix = position < source.length || source.endsWith(LF) || source.endsWith(CR) ? newline : '';
  return {start: position, end: position, replacement: prefix + lines.join(newline) + suffix};
}

function appendNote(source, sections, edits) {
  const contents = sections.get('CONTENTS');
  if (!contents) throw new TypeError('少综 WIF 缺少 [CONTENTS]。');
  const notesFlag = contents.entries.get('NOTES');
  if (notesFlag) edits.push(valueEdit(notesFlag, 'yes'));
  else edits.push(appendAt(source, sections, contents, ['NOTES=yes']));
  const note = 'EVERDAY Floatkeeper adaptation: rethreaded derivative, source same-shaft groups merged, liftplan is not original tie-up and is not loom instructions.';
  const notes = sections.get('NOTES');
  if (!notes) {
    edits.push(appendAt(source, sections, null, ['[NOTES]', '1=' + note]));
    return note;
  }
  const numeric = [...notes.entries.keys()].filter(key => /^\d+$/u.test(key)).map(Number);
  if (numeric.some(number => !Number.isSafeInteger(number))) throw new RangeError('[NOTES] 末尾编号不安全，不能可靠追加署名。');
  const next = numeric.length ? Math.max(...numeric) + 1 : 1;
  if (!Number.isSafeInteger(next)) throw new RangeError('[NOTES] 编号已到安全整数上限，不能可靠追加署名。');
  edits.push(appendAt(source, sections, notes, [next + '=' + note]));
  return note;
}

function colorsEqual(left, right) {
  return left.available === right.available && left.complete === right.complete
    && JSON.stringify(left.warp) === JSON.stringify(right.warp) && JSON.stringify(left.weft) === JSON.stringify(right.weft);
}

function rejectPhysicalMetadata(sections) {
  const ignored = new Set(['CONTENTS', 'TEXT', 'NOTES', 'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN']);
  for (const [name, section] of sections) {
    if (ignored.has(name)) continue;
    if (isPrivateWifSectionName(name)) {
      throw new TypeError('含未解释的 WIF 1.1 私有节 [' + name + ']；不能保证重新穿综或重编号后私有数据仍有效。');
    }
    for (const key of section.entries.keys()) {
      const compact = key.replace(/[\s_-]/gu, '');
      const refersToMapping = /SHAFT|THREADING|TREADLE|TIEUP/u.test(compact);
      const countField = (name === 'WEAVING' && ['SHAFTS', 'TREADLES'].includes(key))
        || (['WARP', 'WEFT'].includes(name) && key === 'THREADS');
      if (refersToMapping && !countField) {
        throw new TypeError('[' + name + '].' + key + ' 含无法随重新穿综可靠迁移的物理映射元数据。');
      }
    }
  }
}

function unchangedEntries(before, after, name, excluded = new Set()) {
  const left = before.get(name); const right = after.get(name);
  if (!left || !right) throw new TypeError('导出未保留 [' + name + ']。');
  const oldEntries = [...left.entries].filter(([key]) => !excluded.has(key)).map(([key, line]) => [key, line.text]);
  const newEntries = [...right.entries].filter(([key]) => !excluded.has(key)).map(([key, line]) => [key, line.text]);
  if (JSON.stringify(oldEntries) !== JSON.stringify(newEntries)) {
    throw new TypeError('[' + name + '] 中未授权的原始条目发生变化。');
  }
}

function validatePreservedBytes(before, after) {
  const mutable = new Set(['CONTENTS', 'WEAVING', 'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN', 'NOTES']);
  for (const [name, section] of before) {
    if (!mutable.has(name) && after.get(name)?.raw !== section.raw) {
      throw new TypeError('[' + name + '] 原始元数据字节未完整保留。');
    }
  }
  for (const name of after.keys()) {
    if (!mutable.has(name) && !before.has(name)) throw new TypeError('导出新增了未授权的 [' + name + ']。');
  }
  unchangedEntries(before, after, 'WIF');
  unchangedEntries(before, after, 'WARP');
  unchangedEntries(before, after, 'WEFT');
  unchangedEntries(before, after, 'WEAVING', new Set(['SHAFTS', 'TREADLES']));
  unchangedEntries(before, after, 'CONTENTS', new Set(['TIEUP', 'TREADLING', 'LIFTPLAN', 'NOTES']));
  const originalNotes = before.get('NOTES'); const exportedNotes = after.get('NOTES');
  if (originalNotes) {
    for (const [key, line] of originalNotes.entries) {
      if (exportedNotes?.entries.get(key)?.text !== line.text) throw new TypeError('[NOTES] 原署名或说明未完整保留。');
    }
  }
}

function objectFields(input, fields, label, exact = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new TypeError(label + ' 必须是普通对象。');
  }
  const keys = Reflect.ownKeys(input);
  if (keys.some(key => typeof key !== 'string') || fields.some(key => !keys.includes(key))
    || (exact && keys.length !== fields.length)) throw new TypeError(label + ' 字段不完整或含不支持字段。');
  const output = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '.' + key + ' 必须是自有数据字段。');
    }
    output[key] = descriptor.value;
  }
  return output;
}

function dense(input, length, label, read) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype || input.length !== length
    || Reflect.ownKeys(input).length !== length + 1) throw new TypeError(label + ' 必须是长度为 ' + length + ' 的稠密数组。');
  const values = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(label + ' 不能含空项或访问器。');
    values.push(read(descriptor.value, index));
  }
  return values;
}

function safeInteger(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(label + ' 必须是 ' + minimum + ' 至 ' + maximum + ' 的整数。');
  }
  return value;
}

function validate(source, input) {
  const original = parseWholeWif(source);
  if (original.threading.some(shaft => !Number.isSafeInteger(shaft))) {
    throw new TypeError('重新穿综只支持源 WIF 每根经线恰穿一片综。');
  }
  const result = objectFields(input, ['columns', 'rows', 'cells', 'threading', 'liftplan', 'shaftCount',
    'sourceShafts', 'shaftGroups', 'changedCells', 'changedPicks', 'minimumChangedCells', 'status', 'scope'], 'result');
  if (result.status !== 'optimal' || !['merge-source-shafts-no-splitting', 'fixed-rethreaded-threading-all-picks'].includes(result.scope)) {
    throw new TypeError('只接受已完成的精确源综合并结果。');
  }
  if (result.columns !== original.columns || result.rows !== original.rows) throw new RangeError('少综结果尺寸与完整 WIF 不一致。');
  const sourceShafts = [...new Set(original.threading)].sort((left, right) => left - right);
  const declaredSources = dense(result.sourceShafts, sourceShafts.length, 'sourceShafts', shaft =>
    safeInteger(shaft, 1, original.shafts, '源综编号'));
  if (new Set(declaredSources).size !== declaredSources.length
    || sourceShafts.some(shaft => !declaredSources.includes(shaft))) throw new TypeError('sourceShafts 未完整列出源稿实际使用的综片。');
  const shaftCount = safeInteger(result.shaftCount, 1, Math.min(sourceShafts.length, 8), '新综数');
  const groups = dense(result.shaftGroups, shaftCount, 'shaftGroups', (value, index) => {
    const group = objectFields(value, ['shaft', 'sourceShafts', 'warpEnds'], 'shaftGroups[' + index + ']', true);
    if (group.shaft !== index + 1) throw new TypeError('新综编号必须连续且每片综只能有一个分组。');
    const members = dense(group.sourceShafts, group.sourceShafts?.length, 'shaftGroups.sourceShafts', shaft =>
      safeInteger(shaft, 1, original.shafts, '源综编号'));
    if (!members.length || new Set(members).size !== members.length) throw new TypeError('新综分组必须包含互异的源综。');
    const warpEnds = dense(group.warpEnds, group.warpEnds?.length, 'shaftGroups.warpEnds', end =>
      safeInteger(end, 0, original.columns - 1, '0-based 经线编号'));
    if (!warpEnds.length || new Set(warpEnds).size !== warpEnds.length) throw new TypeError('新综分组必须包含互异的经线。');
    return {shaft: group.shaft, sourceShafts: members, warpEnds};
  });
  const targetBySource = new Map();
  for (const group of groups) {
    for (const sourceShaft of group.sourceShafts) {
      if (!sourceShafts.includes(sourceShaft) || targetBySource.has(sourceShaft)) {
        throw new TypeError('shaftGroups 不能拆分或重复分配源综。');
      }
      targetBySource.set(sourceShaft, group.shaft);
    }
  }
  if (targetBySource.size !== sourceShafts.length || sourceShafts.some(shaft => !targetBySource.has(shaft))) {
    throw new TypeError('shaftGroups 未完整覆盖源稿所有实际使用的综片。');
  }
  const threading = dense(result.threading, original.columns, 'threading', shaft =>
    safeInteger(shaft, 1, shaftCount, '新 THREADING 综号'));
  const expectedThreading = original.threading.map(shaft => targetBySource.get(shaft));
  if (threading.some((shaft, column) => shaft !== expectedThreading[column])) {
    throw new TypeError('新 THREADING 与源穿综、综片合并分组不一致。');
  }
  for (const group of groups) {
    const expectedEnds = expectedThreading.flatMap((shaft, column) => shaft === group.shaft ? [column] : []);
    const actualEnds = [...group.warpEnds].sort((left, right) => left - right);
    if (actualEnds.length !== expectedEnds.length || actualEnds.some((end, index) => end !== expectedEnds[index])) {
      throw new TypeError('shaftGroups.warpEnds 与源穿综映射不一致。');
    }
  }
  const liftplan = dense(result.liftplan, original.rows, 'liftplan', (pick, row) => {
    if (!Array.isArray(pick) || !Number.isSafeInteger(pick.length)) throw new TypeError('第 ' + (row + 1) + ' 梭 liftplan 无效。');
    const shafts = dense(pick, pick.length, 'liftplan[' + row + ']', shaft => safeInteger(shaft, 1, shaftCount, '新综编号'));
    if (new Set(shafts).size !== shafts.length) throw new TypeError('同一梭不能重复选择新综。');
    return shafts.sort((left, right) => left - right);
  });
  const cells = dense(result.cells, original.cells.length, 'cells', value => {
    if (value !== 0 && value !== 1) throw new TypeError('result.cells 只能含 0 和 1。');
    return value;
  });
  const rebuilt = liftplan.flatMap(pick => {
    const lifted = new Set(pick);
    return threading.map(shaft => Number(lifted.has(shaft) === original.risingShed));
  });
  if (rebuilt.some((value, index) => value !== cells[index])) throw new TypeError('逐格重建与 result.cells 或原升沉方向矛盾。');
  let changedCells = 0; let changedPicks = 0;
  for (let row = 0; row < original.rows; row += 1) {
    let rowChanged = false;
    for (let column = 0; column < original.columns; column += 1) {
      const index = row * original.columns + column;
      if (cells[index] !== original.cells[index]) { changedCells += 1; rowChanged = true; }
    }
    if (rowChanged) changedPicks += 1;
  }
  if (safeInteger(result.changedCells, 0, cells.length, 'changedCells') !== changedCells
    || safeInteger(result.changedPicks, 0, original.rows, 'changedPicks') !== changedPicks
    || safeInteger(result.minimumChangedCells, 0, cells.length, 'minimumChangedCells') !== changedCells) {
    throw new TypeError('改格数、改梭数或最少改格数与独立逐格复算不一致。');
  }
  return {original, shaftCount, threading, liftplan, cells, changedCells, changedPicks};
}

export function exportReducedShaftWif(source, result) {
  const verified = validate(source, result); const {original} = verified;
  const originalSections = layout(source); rejectPhysicalMetadata(originalSections);
  const originalColors = readWifColors(source);
  const converted = convertToLiftplan(source).source; const sections = layout(converted); const edits = [];
  replaceEntries(sections, 'WEAVING', [['SHAFTS', String(verified.shaftCount)], ['TREADLES', '0']], edits);
  replaceEntries(sections, 'THREADING', verified.threading.map((shaft, index) => [index + 1, String(shaft)]), edits);
  replaceEntries(sections, 'LIFTPLAN', verified.liftplan.map((pick, index) => [index + 1, pick.length ? pick.join(',') : '0']), edits);
  const note = appendNote(converted, sections, edits);
  let output = converted;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  if (new TextEncoder().encode(output).byteLength > MAX_BYTES) throw new RangeError('少综 WIF 超过 8 MiB。');
  const checked = parseWholeWif(output); const checkedColors = readWifColors(output); const finalSections = layout(output);
  const notesFlag = finalSections.get('CONTENTS')?.entries.get('NOTES');
  const failures = [];
  if (checked.mode !== 'liftplan' || checked.treadles !== 0 || checked.treadling !== null || checked.tieup !== null
    || finalSections.has('TIEUP') || finalSections.has('TREADLING')) failures.push('actions');
  if (checked.shafts !== verified.shaftCount || checked.columns !== original.columns || checked.rows !== original.rows
    || checked.risingShed !== original.risingShed) failures.push('dimensions or shed');
  if (JSON.stringify(checked.threading) !== JSON.stringify(verified.threading)
    || JSON.stringify(checked.effectiveLiftplan) !== JSON.stringify(verified.liftplan)
    || JSON.stringify(checked.cells) !== JSON.stringify(verified.cells)) failures.push('drawdown');
  const noteValues = [...finalSections.get('NOTES').entries.values()].map(lineValue);
  if (!notesFlag || !['TRUE', 'YES', 'ON', '1'].includes(lineValue(notesFlag).toUpperCase())
    || !noteValues.includes(note)) failures.push('NOTES ' + JSON.stringify({flag: notesFlag?.text, noteValues, expected: note}));
  if (!colorsEqual(originalColors, checkedColors)) failures.push('RGB');
  if (failures.length) throw new Error('少综 WIF 重解析未通过：' + failures.join(', ') + '。');
  validatePreservedBytes(originalSections, finalSections);
  return {source: output, columns: checked.columns, rows: checked.rows, shafts: checked.shafts,
    risingShed: checked.risingShed, changedCells: verified.changedCells, changedPicks: verified.changedPicks};
}

function rewriteNumberedSection(source, sections, name, values, edits, appendedSections, format) {
  const section = sections.get(name);
  if (!section) {
    appendedSections.push('[' + name + ']', ...values.map((value, index) => (index + 1) + '=' + format(value)));
    return;
  }
  const present = new Set();
  for (const [key, line] of section.entries) {
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index < 1) throw new TypeError('[' + name + '] 含非正整数编号。');
    if (index <= values.length) {
      present.add(index);
      edits.push(valueEdit(line, format(values[index - 1])));
    } else {
      edits.push({start: line.start, end: line.end, replacement: ''});
    }
  }
  const missing = values.flatMap((value, index) => present.has(index + 1) ? [] : [(index + 1) + '=' + format(value)]);
  if (missing.length) edits.push(appendAt(source, sections, section, missing));
}

function enableContentsSection(source, sections, name, edits) {
  const contents = sections.get('CONTENTS');
  const flag = contents?.entries.get(name);
  if (flag) edits.push(valueEdit(flag, 'yes'));
  else if (contents) edits.push(appendAt(source, sections, contents, [name + '=yes']));
  else throw new TypeError('WIF 缺少 [CONTENTS]。');
}

function appendTreadleNote(source, sections, maxTreadles, maxPressed, edits, appendedSections, appendedNotes) {
  const contents = sections.get('CONTENTS');
  const flag = contents?.entries.get('NOTES');
  if (flag) edits.push(valueEdit(flag, 'yes'));
  else if (contents) edits.push(appendAt(source, sections, contents, ['NOTES=yes']));
  const note = 'EVERDAY Floatkeeper compiled this tie-up for up to ' + maxTreadles
    + ' treadles and ' + maxPressed + ' simultaneously pressed treadles. Threading and drawdown are unchanged.';
  const notes = sections.get('NOTES');
  if (!notes) {
    appendedSections.push('[NOTES]', '1=' + note);
    return note;
  }
  const numeric = [...notes.entries.keys()].filter(key => /^\d+$/u.test(key)).map(Number);
  if (numeric.some(number => !Number.isSafeInteger(number))) throw new RangeError('[NOTES] 编号不安全，不能追加来源说明。');
  const next = numeric.length ? Math.max(...numeric) + 1 : 1;
  if (!Number.isSafeInteger(next)) throw new RangeError('[NOTES] 编号已到安全整数上限，不能追加来源说明。');
  const entry = next + '=' + note;
  if (notes.end === source.length) appendedNotes.push(entry);
  else edits.push(appendAt(source, sections, notes, [entry]));
  return note;
}

function samePicks(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((pick, index) => pick.length === right[index].length
      && pick.every(value => right[index].includes(value)));
}

function sameValues(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

function validateTreadlePlan(source, input) {
  const original = parseWholeWif(source);
  const result = objectFields(input, ['tieup', 'treadling', 'maxTreadles', 'maxPressed'], '踏板压缩方案');
  const maxTreadles = safeInteger(result.maxTreadles, 1, 64, '可用踏板上限');
  const maxPressed = safeInteger(result.maxPressed, 1, 2, '每梭同时踩踏上限');
  const tieup = dense(result.tieup, result.tieup?.length, 'tieup', (pick, index) => {
    if (!Array.isArray(pick) || !pick.length && result.tieup.length > 1) throw new TypeError('踏板系综必须为综片编号数组。');
    const values = dense(pick, pick.length, 'tieup[' + index + ']', shaft => safeInteger(shaft, 1, original.shafts, '综片编号'));
    if (new Set(values).size !== values.length) throw new TypeError('一个踏板系综不能重复包含同一综片。');
    return values.sort((left, right) => left - right);
  });
  if (tieup.length < 1 || tieup.length > maxTreadles) throw new RangeError('生成踏板数不在用户声明的可用范围内。');
  const treadling = dense(result.treadling, original.rows, 'treadling', (pick, row) => {
    if (!Array.isArray(pick)) throw new TypeError('第 ' + (row + 1) + ' 梭踏序无效。');
    const values = dense(pick, pick.length, 'treadling[' + row + ']', treadle => safeInteger(treadle, 1, tieup.length, '踏板编号'));
    if (values.length > maxPressed || new Set(values).size !== values.length) throw new RangeError('第 ' + (row + 1) + ' 梭超过同时踩踏上限或含重复踏板。');
    return values.sort((left, right) => left - right);
  });
  const effective = treadling.map(pick => [...new Set(pick.flatMap(treadle => tieup[treadle - 1]))].sort((left, right) => left - right));
  if (!samePicks(effective, original.effectiveLiftplan)) throw new TypeError('新系综和踏序不能逐梭重建原受动综片集合。');
  return {original, tieup, treadling, maxTreadles, maxPressed};
}

function rejectTreadleActionComments(source, sections) {
  for (const name of ['TIEUP', 'TREADLING']) {
    const section = sections.get(name);
    if (!section) continue;
    const lines = source.slice(section.header.start, section.end).split(/\r\n|\r|\n/u).slice(1);
    if (lines.some(line => line.trimStart().startsWith(';') || line.includes(';'))) {
      throw new TypeError('[' + name + '] 含踏板编号旁注释；重排后可能指向不同动作，已拒绝导出。');
    }
  }
}

export function exportTreadleReductionWif(source, input) {
  const verified = validateTreadlePlan(source, input);
  const originalSections = layout(source);
  rejectPhysicalMetadata(originalSections);
  rejectTreadleActionComments(source, originalSections);
  const originalColors = readWifColors(source);
  const sections = layout(source);
  const edits = [];
  const appendedSections = [];
  const appendedNotes = [];
  replaceEntries(sections, 'WEAVING', [['TREADLES', String(verified.tieup.length)]], edits);
  enableContentsSection(source, sections, 'TIEUP', edits);
  enableContentsSection(source, sections, 'TREADLING', edits);
  rewriteNumberedSection(source, sections, 'TIEUP', verified.tieup, edits, appendedSections,
    pick => pick.length ? pick.join(',') : '0');
  rewriteNumberedSection(source, sections, 'TREADLING', verified.treadling, edits, appendedSections,
    pick => pick.length ? pick.join(',') : '0');
  const note = appendTreadleNote(source, sections, verified.maxTreadles, verified.maxPressed,
    edits, appendedSections, appendedNotes);
  if (appendedNotes.length || appendedSections.length) {
    edits.push(appendAt(source, sections, null, [...appendedNotes, ...appendedSections]));
  }
  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  if (new TextEncoder().encode(output).byteLength > WHOLE_WIF_LIMITS.bytes) throw new RangeError('踏板压缩 WIF 超过 8 MiB。');
  const checked = parseWholeWif(output);
  const checkedColors = readWifColors(output);
  const finalSections = layout(output);
  const notesFlag = finalSections.get('CONTENTS')?.entries.get('NOTES');
  const noteValues = [...(finalSections.get('NOTES')?.entries.values() ?? [])].map(lineValue);
  const failures = [];
  if (checked.columns !== verified.original.columns || checked.rows !== verified.original.rows
    || checked.shafts !== verified.original.shafts || checked.risingShed !== verified.original.risingShed
    || checked.treadles !== verified.tieup.length) failures.push('dimensions');
  if (!sameValues(checked.threading, verified.original.threading)) failures.push('threading');
  if (!samePicks(checked.effectiveLiftplan, verified.original.effectiveLiftplan)) failures.push('effective treadle lifts');
  if (checked.cells.length !== verified.original.cells.length
    || checked.cells.some((value, index) => value !== verified.original.cells[index])) failures.push('drawdown');
  if (!samePicks(checked.tieup, verified.tieup)) failures.push('tie-up');
  if (!samePicks(checked.treadling, verified.treadling)) failures.push('treadling');
  if (!notesFlag || !['TRUE', 'YES', 'ON', '1'].includes(lineValue(notesFlag).toUpperCase()) || !noteValues.includes(note)) {
    failures.push('provenance ' + JSON.stringify({flag: notesFlag ? lineValue(notesFlag) : null, notes: noteValues, note}));
  }
  if (!colorsEqual(originalColors, checkedColors)) failures.push('colors');
  if (failures.length) throw new Error('踏板压缩 WIF 复算未通过：' + failures.join(', ') + '。');
  validatePreservedBytes(originalSections, finalSections);
  return {source: output, columns: checked.columns, rows: checked.rows, shafts: checked.shafts,
    treadles: checked.treadles, maxTreadles: verified.maxTreadles, maxPressed: verified.maxPressed,
    risingShed: checked.risingShed, mode: checked.mode};
}

function appendShaftOrderNote(source, sections, note, edits, appendedSections, appendedNotes) {
  const contents = sections.get('CONTENTS');
  const notesFlag = contents?.entries.get('NOTES');
  if (notesFlag) edits.push(valueEdit(notesFlag, 'yes'));
  else if (contents) edits.push(appendAt(source, sections, contents, ['NOTES=yes']));
  else throw new TypeError('WIF 缺少 [CONTENTS]。');
  const notes = sections.get('NOTES');
  if (!notes) {
    appendedSections.push('[NOTES]', '1=' + note);
    return note;
  }
  const numeric = [...notes.entries.keys()].filter(key => /^\d+$/u.test(key)).map(Number);
  if (numeric.some(number => !Number.isSafeInteger(number))) throw new RangeError('[NOTES] 编号不安全，不能追加综位映射来源。');
  const next = numeric.length ? Math.max(...numeric) + 1 : 1;
  if (!Number.isSafeInteger(next)) throw new RangeError('[NOTES] 编号已到安全整数上限，不能追加综位映射来源。');
  const entry = next + '=' + note;
  if (notes.end === source.length) appendedNotes.push(entry);
  else edits.push(appendAt(source, sections, notes, [entry]));
  return note;
}

function remapShaftPicks(picks, sourceToTarget) {
  return picks.map(pick => pick.map(shaft => sourceToTarget.get(shaft)));
}

export function exportOrderedShaftWif(source, sourceOrder, {forHandoff = false} = {}) {
  const original = parseWholeWif(source);
  const order = dense(sourceOrder, original.shafts, '综位顺序', shaft => safeInteger(shaft, 1, original.shafts, '源 WIF 综号'));
  if (new Set(order).size !== original.shafts) throw new TypeError('综位顺序必须恰好是 1–' + original.shafts + ' 的完整置换。');
  const sections = layout(source);
  rejectPhysicalMetadata(sections);
  for (const name of ['THREADING', 'TIEUP', 'LIFTPLAN']) {
    const section = sections.get(name);
    if (!section) continue;
    const lines = source.slice(section.header.start, section.end).split(/\r\n|\r|\n/u).slice(1);
    if (section.header.text.includes(';') || lines.some(line => line.trimStart().startsWith(';') || line.includes(';'))) {
      throw new TypeError('[' + name + '] 含可能引用旧综号的注释；为避免留下错误映射，已拒绝导出。');
    }
  }
  const sourceToTarget = new Map(order.map((shaft, position) => [shaft, position + 1]));
  const threading = original.threading.map(shaft => Array.isArray(shaft)
    ? shaft.map(value => sourceToTarget.get(value)) : sourceToTarget.get(shaft));
  const tieup = original.tieup ? remapShaftPicks(original.tieup, sourceToTarget) : null;
  const liftplan = original.liftplan ? remapShaftPicks(original.liftplan, sourceToTarget) : null;
  const expectedLiftplan = remapShaftPicks(original.effectiveLiftplan, sourceToTarget);
  const edits = [];
  const appendedSections = [];
  const appendedNotes = [];
  rewriteNumberedSection(source, sections, 'THREADING', threading, edits, appendedSections,
    picks => Array.isArray(picks) ? picks.join(',') : String(picks));
  if (tieup) rewriteNumberedSection(source, sections, 'TIEUP', tieup, edits, appendedSections,
    pick => pick.length ? pick.join(',') : '0');
  if (liftplan) rewriteNumberedSection(source, sections, 'LIFTPLAN', liftplan, edits, appendedSections,
    pick => pick.length ? pick.join(',') : '0');
  const note = appendShaftOrderNote(source, sections, (forHandoff
    ? 'EVERDAY Lab handoff normalization: user-declared returned WIF shaft numbers in current-draft shaft-number order: '
    : 'EVERDAY Lab shaft-order adapter: output WIF shaft numbers follow user-declared position order from the weaver side to the back beam. Source WIF shaft order: ')
    + order.join(',') + '. Drawdown and shed direction are preserved. Physical loom and CAD interpretation are not certified.',
    edits, appendedSections, appendedNotes);
  if (appendedNotes.length || appendedSections.length) {
    edits.push(appendAt(source, sections, null, [...appendedNotes, ...appendedSections]));
  }
  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  if (new TextEncoder().encode(output).byteLength > MAX_BYTES) throw new RangeError('综位重排 WIF 超过 8 MiB。');
  const checked = parseWholeWif(output);
  const expectedThreading = threading.map(shaft => Array.isArray(shaft) ? shaft : [shaft]);
  const checkedThreading = checked.threading.map(shaft => Array.isArray(shaft) ? shaft : [shaft]);
  if (checked.columns !== original.columns || checked.rows !== original.rows || checked.shafts !== original.shafts
    || checked.risingShed !== original.risingShed || !samePicks(checkedThreading, expectedThreading)
    || !samePicks(checked.effectiveLiftplan, expectedLiftplan)
    || (original.treadling && !samePicks(checked.treadling, original.treadling))
    || checked.cells.length !== original.cells.length
    || checked.cells.some((value, index) => value !== original.cells[index])
    || (tieup && !samePicks(checked.tieup, tieup))
    || (liftplan && !samePicks(checked.liftplan, liftplan))) {
    throw new Error('综位重排 WIF 未通过完整穿综、系综、提综、升沉方向与交点复核。');
  }
  const finalSections = layout(output);
  if (sections.get('TREADLING')?.raw !== finalSections.get('TREADLING')?.raw) {
    throw new Error('综位重排意外改变了踏序编号；拒绝导出。');
  }
  const notesFlag = finalSections.get('CONTENTS')?.entries.get('NOTES');
  const noteValues = [...(finalSections.get('NOTES')?.entries.values() ?? [])].map(lineValue);
  if (!notesFlag || !['TRUE', 'YES', 'ON', '1'].includes(lineValue(notesFlag).toUpperCase()) || !noteValues.includes(note)) {
    throw new Error('综位重排 WIF 未保留映射来源说明：' + JSON.stringify({flag: notesFlag ? lineValue(notesFlag) : null, note, noteValues}));
  }
  validatePreservedBytes(sections, finalSections);
  return {source: output, columns: checked.columns, rows: checked.rows, shafts: checked.shafts,
    treadles: checked.treadles, risingShed: checked.risingShed, sourceShaftOrder: order,
    threading: checked.threading, tieup: checked.tieup, treadling: checked.treadling, liftplan: checked.liftplan,
    effectiveLiftplan: checked.effectiveLiftplan, cells: checked.cells};
}
