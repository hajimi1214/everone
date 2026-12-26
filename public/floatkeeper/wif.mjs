import { validateDraft, validateThreading } from './engine.mjs';

const knownSections = new Set(['WIF', 'CONTENTS', 'WEAVING', 'WARP', 'WEFT',
  'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN']);

function readSections(text) {
  if (typeof text !== 'string' || text.length > 262144) {
    throw new TypeError('WIF 必须是至多 256 KiB 的文本。');
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
    throw new TypeError('WIF 含有不支持的控制字符。');
  }
  const sections = new Map();
  let name = null;
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  if (lines.length > 12000) throw new RangeError('WIF 行数超过本页上限。');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      const header = line.match(/^\[([^\[\]]+)\]\s*(?:;.*)?$/);
      if (!header) throw new TypeError(`WIF 第 ${index + 1} 行的节名称不完整。`);
      name = header[1].trim().toUpperCase();
      if (sections.has(name)) throw new TypeError(`WIF 重复节 [${name}]。`);
      sections.set(name, new Map());
      continue;
    }
    if (name === null) throw new TypeError(`WIF 第 ${index + 1} 行不在任何节中。`);
    if (!knownSections.has(name)) continue;
    const divider = line.indexOf('=');
    if (divider < 1) throw new TypeError(`WIF 第 ${index + 1} 行不是键值对。`);
    const key = line.slice(0, divider).trim().toUpperCase();
    const value = line.slice(divider + 1).trim();
    const section = sections.get(name);
    if (section.has(key)) throw new TypeError(`WIF [${name}] 重复键 ${key}。`);
    section.set(key, value);
  }
  return sections;
}

function integer(text, label, minimum, maximum) {
  const literal = typeof text === 'string' ? text.split(';', 1)[0].trim() : null;
  if (literal === null || !/^\d+$/.test(literal)) {
    throw new TypeError(`${label} 必须为整数。`);
  }
  const value = Number(literal);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} 必须在 ${minimum} 至 ${maximum} 之间。`);
  }
  return value;
}

function bool(text, label) {
  if (typeof text !== 'string') throw new TypeError(`${label} 缺失，不能推测织物面的方向。`);
  const normalized = text.split(';', 1)[0].trim().toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(normalized)) return true;
  if (['false', 'no', 'off', '0'].includes(normalized)) return false;
  throw new TypeError(`${label} 必须为 true/false、yes/no、on/off 或 1/0。`);
}

function entries(section, count, maximum, label, allowZero) {
  const result = new Map();
  for (const [key, text] of section) {
    const item = integer(key, `${label} 序号`, 1, count);
    if (result.has(item)) throw new TypeError(`${label} 重复序号 ${item}。`);
    const values = text.split(';', 1)[0].split(',').map(value => integer(value.trim(), `${label} 第 ${item} 项`, 0, maximum));
    if (new Set(values).size !== values.length) throw new TypeError(`${label} 第 ${item} 项包含重复编号。`);
    if (values.includes(0)) {
      if (!allowZero || values.length !== 1) {
        throw new TypeError(`${label} 第 ${item} 项的 0 不能与有效编号并存，也不能作为未穿综的经线。`);
      }
      result.set(item, []);
    } else {
      result.set(item, values);
    }
  }
  return result;
}

function reconstruct(threading, liftplan, columns, rows, risingShed) {
  const cells = [];
  for (let row = 1; row <= rows; row += 1) {
    const lifted = new Set(liftplan.get(row) ?? []);
    for (let column = 1; column <= columns; column += 1) {
      const affected = lifted.has(threading.get(column)[0]);
      cells.push(Number(risingShed ? affected : !affected));
    }
  }
  return cells;
}

export function parseWeavingWif(text, { maxFloat = 2 } = {}) {
  if (!Number.isSafeInteger(maxFloat) || maxFloat < 1 || maxFloat > 15) {
    throw new RangeError('导入浮长目标必须是 1 至 15 的整数。');
  }
  const sections = readSections(text);
  if (sections.get('WIF')?.get('VERSION')?.split(';', 1)[0].trim() !== '1.1') {
    throw new TypeError('本页只导入声明 Version=1.1 的 WIF。');
  }
  const contents = sections.get('CONTENTS');
  if (!contents) throw new TypeError('WIF 缺少 [CONTENTS] 节。');
  const enabled = new Set();
  for (const [name, value] of contents) {
    if (!knownSections.has(name)) continue;
    if (bool(value, `[CONTENTS].${name}`)) {
      if (!sections.has(name)) throw new TypeError(`WIF 声明了 [${name}]，但实际缺失。`);
      enabled.add(name);
    }
  }
  const required = name => {
    if (!enabled.has(name)) throw new TypeError(`WIF 缺少 [${name}] 或未在 [CONTENTS] 中启用它。`);
    return sections.get(name);
  };
  const weaving = required('WEAVING');
  const shafts = integer(weaving.get('SHAFTS'), '[WEAVING].Shafts', 1, 256);
  const treadles = integer(weaving.get('TREADLES') ?? '0', '[WEAVING].Treadles', 0, 256);
  const risingShed = bool(weaving.get('RISING SHED'), '[WEAVING].Rising Shed');
  const columns = integer(required('WARP').get('THREADS'), '[WARP].Threads', 4, 16);
  const rows = integer(required('WEFT').get('THREADS'), '[WEFT].Threads', 4, 16);
  const threading = entries(required('THREADING'), columns, shafts, '[THREADING]', false);
  for (let column = 1; column <= columns; column += 1) {
    if (threading.get(column)?.length !== 1) {
      throw new TypeError(`经线 ${column} 必须明确穿过且只穿过一片综；本页不猜测空穿或多重穿综。`);
    }
  }
  const warnings = ['导入交织关系及可用的原穿综／系综；原文件的颜色、尺寸与其他机器元数据不会保留。'];
  let direct = null;
  let viaTieup = null;
  let sourceTies = null;
  if (enabled.has('LIFTPLAN')) {
    const liftplan = entries(required('LIFTPLAN'), rows, shafts, '[LIFTPLAN]', true);
    if (liftplan.size < rows) warnings.push('缺失的 LIFTPLAN 梭号按 WIF 的零默认值保留为空提升梭，不删除行。');
    direct = reconstruct(threading, liftplan, columns, rows, risingShed);
    if (treadles === 0) warnings.push('接受了 liftplan 文件的 Treadles=0 习惯写法；重新导出会使用正数直接系综表示。');
  }
  if (enabled.has('TREADLING')) {
    if (treadles === 0) throw new RangeError('含 TREADLING 的 WIF 必须声明正数 Treadles。');
    const tieup = entries(required('TIEUP'), treadles, shafts, '[TIEUP]', true);
    const treadling = entries(required('TREADLING'), rows, treadles, '[TREADLING]', true);
    const liftplan = new Map();
    for (let row = 1; row <= rows; row += 1) {
      const raised = new Set();
      for (const treadle of treadling.get(row) ?? []) {
        for (const shaft of tieup.get(treadle) ?? []) raised.add(shaft);
      }
      liftplan.set(row, [...raised]);
    }
    if (treadling.size < rows) warnings.push('缺失的 TREADLING 梭号按 WIF 的零默认值保留为空提升梭，不删除行。');
    viaTieup = reconstruct(threading, liftplan, columns, rows, risingShed);
    sourceTies = Array.from({ length: treadles }, (_, index) => [...(tieup.get(index + 1) ?? [])]);
  }
  if (direct === null && viaTieup === null) {
    throw new TypeError('WIF 需要 LIFTPLAN，或同时启用 TIEUP 与 TREADLING。');
  }
  if (direct !== null && viaTieup !== null && direct.some((value, index) => value !== viaTieup[index])) {
    throw new TypeError('WIF 的 LIFTPLAN 与 TIEUP/TREADLING 重建交点不一致；未擅自选择任何一种。');
  }
  const sourceThreading = Array.from({ length: columns }, (_, column) => threading.get(column + 1)[0]);
  const compactThreading = validateThreading(sourceThreading, columns);
  if (sourceThreading.some((shaft, index) => shaft !== compactThreading[index])) {
    warnings.push('编辑穿综编号已按经线列首次出现顺序压紧重编号；共综关系不变，可用的原系综另存原始编号。');
  }
  const effectiveFloat = Math.min(maxFloat, columns - 1, rows - 1);
  if (effectiveFloat !== maxFloat) warnings.push(`新尺寸的浮长目标已明确调至 ${effectiveFloat} 格。`);
  const draft = validateDraft({ schemaVersion: 1, columns, rows, maxFloat: effectiveFloat,
    cells: direct ?? viaTieup, locked: Array(columns * rows).fill(false) });
  const fixedTieup = sourceTies === null ? null
    : { shafts, risingShed, threading: [...sourceThreading], ties: sourceTies };
  return { draft, threading: compactThreading, fixedTieup,
    source: { format: 'WIF 1.1', shafts, treadles, risingShed,
    representation: direct !== null && viaTieup !== null ? 'both' : direct !== null ? 'liftplan' : 'tieup' }, warnings };
}
