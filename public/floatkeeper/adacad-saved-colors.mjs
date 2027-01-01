import {readWifColors} from './source-colors.mjs';
import {readWholeWifSections, WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const colorSections = ['COLOR PALETTE', 'COLOR TABLE', 'WARP COLORS', 'WEFT COLORS'];
const colorFlags = /^(?:COLOR PALETTE|COLOR TABLE|WARP COLORS|WEFT COLORS)\s*=/iu;

function ownValue(object, key) {
  const field = Object.getOwnPropertyDescriptor(object, key);
  if (!field) return undefined;
  if (!Object.hasOwn(field, 'value')) throw new TypeError('颜色数据字段 ' + key + ' 必须为明确保存的值。');
  return field.value;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isInteger(value, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function numberSequence(value, length, label, minimum, maximum) {
  if (!Array.isArray(value) || value.length !== length) {
    throw new TypeError(label + '必须完整保存 ' + length + ' 项。');
  }
  return Array.from({length}, (_unused, index) => {
    const number = ownValue(value, index);
    if (!isInteger(number, minimum, maximum)) throw new TypeError(label + '第 ' + (index + 1) + ' 项无效。');
    return number;
  });
}

function sameRgb(left, right) {
  return left !== null && right !== null && left.every((value, index) => value === right[index]);
}

function materialRgb(material, id) {
  const storedRgb = ownValue(material, 'rgb');
  const storedColor = ownValue(material, 'color');
  const label = '材料编号 ' + id;
  let channels = null;
  let hexChannels = null;
  if (storedRgb !== undefined) {
    if (isRecord(storedRgb)) channels = ['r', 'g', 'b'].map(key => ownValue(storedRgb, key));
    if (!channels || !channels.every(channel => isInteger(channel, 0, 255))) {
      throw new TypeError(label + '的 RGB 通道须为 0–255 的整数。');
    }
  }
  if (storedColor !== undefined) {
    const hex = typeof storedColor === 'string' && /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/iu.exec(storedColor.trim());
    if (!hex) throw new TypeError(label + '没有有效的六位十六进制颜色。');
    hexChannels = hex.slice(1).map(channel => Number.parseInt(channel, 16));
  }
  if (!channels && !hexChannels) throw new TypeError(label + '没有显式保存的 RGB 颜色。');
  if (channels && hexChannels && !sameRgb(channels, hexChannels)) {
    throw new TypeError(label + '的 RGB 与十六进制颜色不一致；未猜测取舍。');
  }
  return channels ?? hexChannels;
}

export function readAdaCadSavedColors(record, materials, columns, rows) {
  try {
    if (!isRecord(record) || !isInteger(columns, 1, WHOLE_WIF_LIMITS.dimension)
      || !isInteger(rows, 1, WHOLE_WIF_LIMITS.dimension)) throw new TypeError('已保存稿格或经纬尺寸无效。');
    const colMapping = ownValue(record, 'colShuttleMapping');
    const rowMapping = ownValue(record, 'rowShuttleMapping');
    const absent = value => value == null || (Array.isArray(value) && value.length === 0);
    if (absent(colMapping) && absent(rowMapping)) return {status: 'missing', reason: '未保存逐根经线与逐梭材料编号。'};
    const warpIds = numberSequence(colMapping, columns, '逐根经线材料编号', 0);
    const weftIds = numberSequence(rowMapping, rows, '逐梭材料编号', 0);
    if (absent(materials)) return {status: 'missing', reason: '未保存可解析上述材料编号的材料表。'};
    if (!Array.isArray(materials)) throw new TypeError('已保存的材料表必须是数组。');

    const ids = [...new Set([...warpIds, ...weftIds])].sort((left, right) => left - right);
    const used = new Set(ids);
    const byId = new Map();
    for (let index = 0; index < materials.length; index += 1) {
      const material = ownValue(materials, index);
      const id = isRecord(material) ? ownValue(material, 'id') : undefined;
      if (!used.has(id)) continue;
      if (byId.has(id)) throw new TypeError('材料编号 ' + id + ' 重复，无法确定逐线颜色。');
      byId.set(id, material);
    }
    const palette = ids.map(materialId => {
      const material = byId.get(materialId);
      if (!material) throw new TypeError('逐线颜色引用了未保存的材料编号 ' + materialId + '。');
      return {materialId, rgb: materialRgb(material, materialId)};
    });
    const slots = new Map(ids.map((id, index) => [id, index + 1]));
    return {status: 'available', palette, warp: warpIds.map(id => slots.get(id)), weft: weftIds.map(id => slots.get(id))};
  } catch (error) {
    return {status: 'invalid', reason: error.message};
  }
}

function indexedSection(name, values, newline) {
  return ['[' + name + ']', ...values.map((value, index) => (index + 1) + '=' + value), ''].join(newline);
}

export function addAdaCadSavedColors(source, colors) {
  if (!isRecord(colors) || ownValue(colors, 'status') !== 'available') {
    throw new TypeError('仅可写入已核对的完整 AdaCAD 逐线颜色。');
  }
  const {prefix, sections} = readWholeWifSections(source);
  const raw = new Map(sections.map(({name, raw}) => [name, raw]));
  const contents = raw.get('CONTENTS');
  if (colorSections.some(name => raw.has(name)) || contents.split(/\r\n|\r|\n/u).some(line => colorFlags.test(line.trim()))
    || ['WARP', 'WEFT'].some(name => raw.get(name).split(/\r\n|\r|\n/u).some(line => /^COLOR\s*=/iu.test(line.trim())))) {
    throw new TypeError('基础 WIF 已声明颜色，未覆盖原有颜色数据。');
  }
  const entries = ownValue(colors, 'palette');
  if (!Array.isArray(entries) || !isInteger(entries.length, 1, 2 * WHOLE_WIF_LIMITS.dimension)) {
    throw new TypeError('已核对的调色板大小无效。');
  }
  const ids = new Set();
  const palette = Array.from({length: entries.length}, (_unused, index) => {
    const entry = ownValue(entries, index);
    const id = isRecord(entry) ? ownValue(entry, 'materialId') : undefined;
    if (!isInteger(id, 0) || ids.has(id)) throw new TypeError('调色板材料编号无效或重复。');
    ids.add(id);
    return numberSequence(ownValue(entry, 'rgb'), 3, '调色板 RGB 通道', 0, 255);
  });
  const assignments = ['warp', 'weft'].map(axis => {
    const indices = ownValue(colors, axis);
    if (!Array.isArray(indices) || !isInteger(indices.length, 1, WHOLE_WIF_LIMITS.dimension)) {
      throw new TypeError('逐根经线与逐梭颜色须为完整的调色板编号序列。');
    }
    const checked = numberSequence(indices, indices.length, '逐线颜色编号', 1, palette.length);
    return axis === 'warp' ? checked.reverse() : checked;
  });
  if (new Set(assignments.flat()).size !== palette.length) throw new TypeError('调色板含未由经纬引用的材料编号。');

  const newlineMatch = /\r\n|\r|\n/u.exec(contents);
  const newline = newlineMatch[0];
  const headerEnd = newlineMatch.index + newline.length;
  const updatedContents = contents.slice(0, headerEnd)
    + colorSections.map(name => name + '=yes' + newline).join('') + contents.slice(headerEnd);
  const addedSections = [
    ['[COLOR PALETTE]', 'Entries=' + palette.length, 'Form=RGB', 'Range=0,255', ''].join(newline),
    indexedSection('COLOR TABLE', palette.map(rgb => rgb.join(',')), newline),
    ...assignments.map((indices, index) => indexedSection(colorSections[index + 2], indices, newline))
  ];
  const separator = /[\r\n]$/u.test(source) ? '' : newline;
  const output = prefix + sections.map(section => section.name === 'CONTENTS' ? updatedContents : section.raw).join('')
    + separator + addedSections.join('');
  const replay = readWifColors(output);
  const replaySections = readWholeWifSections(output);
  const rgbMatches = (actual, indices) => actual.length === indices.length
    && actual.every((rgb, index) => sameRgb(rgb, palette[indices[index] - 1]));
  const expectedSections = sections.map((section, index) => (section.name === 'CONTENTS' ? updatedContents : section.raw)
    + (index === sections.length - 1 ? separator : '')).concat(addedSections);
  if (!replay.complete || !rgbMatches(replay.warp, assignments[0]) || !rgbMatches(replay.weft, assignments[1])
    || replaySections.prefix !== prefix || replaySections.sections.length !== expectedSections.length
    || !replaySections.sections.every(({raw}, index) => raw === expectedSections[index])) {
    throw new Error('WIF 重读未能核对全部逐线颜色、调色板编号及原有组织节；未生成副本。');
  }
  return output;
}
