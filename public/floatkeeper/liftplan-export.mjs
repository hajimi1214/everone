import {parseWholeWif, MAX_WIF_BYTES} from './whole-wif.mjs';

const actionSections = new Set(['TIEUP', 'TREADLING', 'LIFTPLAN']);
const maximumOutputBytes = MAX_WIF_BYTES;

function readLayout(source) {
  const sections = new Map();
  const lines = [];
  let section = null;
  for (const match of source.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/gu)) {
    if (!match[0]) continue;
    const line = {text: match[1], newline: match[2], start: match.index, end: match.index + match[0].length};
    lines.push(line);
    const content = line.text.trim();
    if (!content || content.startsWith(';')) continue;
    const header = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(content);
    if (header) {
      if (section) section.end = line.start;
      section = {name: header[1].trim().toUpperCase(), header: line, entries: new Map(), end: source.length};
      sections.set(section.name, section);
    } else {
      const divider = content.indexOf('=');
      const key = content.slice(0, divider).trim().toUpperCase();
      section.entries.set(/^\d+$/u.test(key) ? String(Number(key)) : key, line);
    }
  }
  return {sections, lines};
}

function rejectTreadleMetadata(sections) {
  for (const [name, section] of sections) {
    if (actionSections.has(name) || name === 'CONTENTS' || name === 'NOTES') continue;
    for (const key of section.entries.keys()) {
      if (name === 'WEAVING' && key === 'TREADLES') continue;
      if (/TREADLE|TREADLING|TIEUP/u.test(key.replace(/[\s_-]/gu, ''))) {
        throw new TypeError('[' + name + '].' + key + ' 是非标准踏板元数据；无法无损转换为纯 LIFTPLAN。');
      }
    }
  }
}

function replaceValue(line, replacement) {
  const divider = line.text.indexOf('=');
  const comment = line.text.indexOf(';', divider + 1);
  const value = line.text.slice(divider + 1, comment === -1 ? line.text.length : comment);
  const start = line.start + divider + 1 + value.length - value.trimStart().length;
  return {start, end: start + value.trim().length, replacement};
}

function removeLine(line) {
  return {start: line.start, end: line.end,
    replacement: line.start === 0 && line.text.startsWith('\uFEFF') ? '\uFEFF' : ''};
}

function appendLines(source, layout, section, entries, edits) {
  if (!entries.length) return;
  const position = section?.end ?? source.length;
  const newline = section?.header.newline || layout.lines.find(line => line.newline)?.newline || '\n';
  const prefix = position > 0 && !/[\r\n]/u.test(source[position - 1]) ? newline : '';
  const suffix = position < source.length || /[\r\n]$/u.test(source) ? newline : '';
  const replacement = prefix + entries.join(newline) + suffix;
  const existing = edits.find(edit => edit.start === position && edit.end === position);
  if (existing) existing.replacement += replacement;
  else edits.push({start: position, end: position, replacement});
}

function metadata(sections) {
  return JSON.stringify([...sections].filter(([name]) => !actionSections.has(name)).map(([name, section]) =>
    [name, [...section.entries].filter(([key]) => !(name === 'WEAVING' && key === 'TREADLES')
      && !(name === 'CONTENTS' && actionSections.has(key))).map(([key, line]) => [key, line.text])]));
}

function sameArray(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameShaftSets(left, right) {
  return left.length === right.length && left.every((pick, row) => {
    const selected = new Set(right[row]);
    return pick.length === selected.size && pick.every(shaft => selected.has(shaft));
  });
}

export function convertToLiftplan(source) {
  const original = parseWholeWif(source);
  const layout = readLayout(source);
  rejectTreadleMetadata(layout.sections);
  const picks = original.treadling === null ? original.liftplan.map(pick => [...pick])
    : original.treadling.map(pick => [...new Set(pick.flatMap(treadle => original.tieup[treadle - 1]))]
      .sort((left, right) => left - right));
  const edits = [];
  for (const name of ['TIEUP', 'TREADLING']) {
    const section = layout.sections.get(name);
    if (section) {
      edits.push(removeLine(section.header));
      for (const line of section.entries.values()) edits.push(removeLine(line));
    }
  }
  const contents = layout.sections.get('CONTENTS');
  for (const name of ['TIEUP', 'TREADLING']) {
    const line = contents.entries.get(name);
    if (line) edits.push(removeLine(line));
  }
  const enabled = contents.entries.get('LIFTPLAN');
  if (!enabled) appendLines(source, layout, contents, ['LIFTPLAN=yes'], edits);
  else if (original.liftplan === null) edits.push(replaceValue(enabled, 'yes'));
  if (original.treadles !== 0) {
    edits.push(replaceValue(layout.sections.get('WEAVING').entries.get('TREADLES'), '0'));
  }
  const liftplan = layout.sections.get('LIFTPLAN');
  if (liftplan) {
    for (const key of liftplan.entries.keys()) {
      if (!/^\d+$/u.test(key) || Number(key) < 1 || Number(key) > original.rows) {
        throw new TypeError('[LIFTPLAN] 含越界行或非标准字段 ' + key + '；拒绝丢弃未识别的数据。');
      }
    }
    const missing = [];
    for (const [row, pick] of picks.entries()) {
      const literal = pick.length ? pick.join(',') : '0';
      const line = liftplan.entries.get(String(row + 1));
      if (!line) missing.push((row + 1) + '=' + literal);
      else if (original.liftplan === null) edits.push(replaceValue(line, literal));
    }
    appendLines(source, layout, liftplan, missing, edits);
  } else {
    appendLines(source, layout, null, ['[LIFTPLAN]', ...picks.map((pick, row) =>
      (row + 1) + '=' + (pick.length ? pick.join(',') : '0'))], edits);
  }
  let output = source;
  for (const edit of edits.sort((left, right) => right.start - left.start || right.end - left.end)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  if (new TextEncoder().encode(output).byteLength > maximumOutputBytes) {
    throw new RangeError('纯 LIFTPLAN WIF 导出超过 8 MiB 界面上限。');
  }
  const confirmed = parseWholeWif(output);
  const confirmedLayout = readLayout(output);
  const expectedCells = picks.flatMap(pick => {
    const selected = new Set(pick);
    return original.threading.map(entry => Number((Array.isArray(entry) ? entry : [entry])
      .some(shaft => selected.has(shaft)) === original.risingShed));
  });
  if (confirmed.mode !== 'liftplan' || confirmed.treadles !== 0
    || confirmedLayout.sections.has('TIEUP') || confirmedLayout.sections.has('TREADLING')
    || !sameArray([confirmed.columns, confirmed.rows, confirmed.shafts, confirmed.risingShed],
      [original.columns, original.rows, original.shafts, original.risingShed])
    || JSON.stringify(confirmed.threading) !== JSON.stringify(original.threading)
    || !sameShaftSets(confirmed.effectiveLiftplan, picks)
    || !sameArray(confirmed.cells, expectedCells) || !sameArray(original.cells, expectedCells)
    || metadata(layout.sections) !== metadata(confirmedLayout.sections)) {
    throw new TypeError('纯 LIFTPLAN 导出未通过逐梭综片集合、交织矩阵与元数据重解析校验。');
  }
  return {source: output, columns: confirmed.columns, rows: confirmed.rows, shafts: confirmed.shafts,
    risingShed: confirmed.risingShed, emptyPicks: picks.filter(pick => pick.length === 0).length};
}
