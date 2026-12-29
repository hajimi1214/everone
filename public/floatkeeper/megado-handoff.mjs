import {convertToLiftplan} from './liftplan-export.mjs';
import {isPrivateWifSectionName, parseWholeWif} from './whole-wif.mjs';

export const MEGADO_WIF_HELP = 'https://louet.zendesk.com/hc/en-us/articles/360059549013';

const maximumOutputBytes = 512 * 1024;
const filenamePattern = /^[A-Za-z0-9]{1,25}\.wif$/u;
const optionalSections = new Map([
  ['COLOR PALETTE', 'WIF 标准颜色调色板；仅记录节存在，不读取颜色值。'],
  ['COLOR TABLE', 'WIF 标准颜色表；仅记录节存在，不读取颜色值。'],
  ['WARP COLORS', '经线颜色数据；仅记录节存在，不读取颜色值。'],
  ['WEFT COLORS', '纬线颜色数据；仅记录节存在，不读取颜色值。'],
  ['WARP SPACING', '经线间距数据；仅记录节存在，不读取数值。'],
  ['WARP SPACING ZOOM', '经线间距缩放数据；仅记录节存在，不读取数值。'],
  ['WEFT SPACING', '纬线间距数据；仅记录节存在，不读取数值。'],
  ['WEFT SPACING ZOOM', '纬线间距缩放数据；仅记录节存在，不读取数值。'],
  ['WARP THICKNESS', '经线厚度数据；仅记录节存在，不读取数值。'],
  ['WARP THICKNESS ZOOM', '经线厚度缩放数据；仅记录节存在，不读取数值。'],
  ['WEFT THICKNESS', '纬线厚度数据；仅记录节存在，不读取数值。'],
  ['WEFT THICKNESS ZOOM', '纬线厚度缩放数据；仅记录节存在，不读取数值。'],
  ['WARP SYMBOLS', '经线符号数据；仅记录节存在，不读取符号值。'],
  ['WEFT SYMBOLS', '纬线符号数据；仅记录节存在，不读取符号值。'],
  ['WARP SYMBOL PALETTE', '经线符号调色板；仅记录节存在，不读取符号值。'],
  ['WEFT SYMBOL PALETTE', '纬线符号调色板；仅记录节存在，不读取符号值。'],
  ['WARP SYMBOL TABLE', '经线符号表；仅记录节存在，不读取符号值。'],
  ['WEFT SYMBOL TABLE', '纬线符号表；仅记录节存在，不读取符号值。']
]);

function sectionNames(source) {
  const names = [];
  for (const line of source.split(/\r\n|\r|\n/u)) {
    const content = line.trim();
    const match = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(content);
    if (match) names.push(match[1].trim().toUpperCase());
  }
  return names;
}

function makeInventory(names, hasPrivateSections) {
  const inventory = [];
  for (const section of names) {
    const description = optionalSections.get(section);
    if (description) inventory.push({section, description});
  }
  if (hasPrivateSections) {
    inventory.push({section: 'PRIVATE', description: '存在不透明私有节；节名与内容均未披露。'});
  }
  return inventory;
}

export function suggestMegadoFilename(name) {
  const input = typeof name === 'string' ? name : '';
  const stem = input.replace(/\.wif$/iu, '').replace(/[^A-Za-z0-9]/gu, '').slice(0, 25) || 'megado';
  return stem + '.wif';
}

export function isMegadoFilename(name) {
  return typeof name === 'string' && filenamePattern.test(name);
}

export function createMegadoHandoff(source, options = {}) {
  const parsed = parseWholeWif(source);
  const {filename: requestedFilename, shafts: requestedCapacity} = options ?? {};
  const filename = typeof requestedFilename === 'string' ? requestedFilename : '';
  const shaftCapacity = requestedCapacity === 16 || requestedCapacity === 32 ? requestedCapacity : null;
  const names = sectionNames(source);
  const hasPrivateSections = names.some(isPrivateWifSectionName);
  const original = {mode: parsed.mode, rows: parsed.rows, columns: parsed.columns,
    shafts: parsed.shafts, risingShed: parsed.risingShed};
  const blockers = [];
  const warnings = parsed.warnings.filter(warning => !warning.startsWith('检测到 WIF 1.1 私有节：'));

  if (!isMegadoFilename(filename)) {
    blockers.push('文件名必须为 1–25 位 ASCII 字母或数字加小写 .wif 扩展名（完整文件名不超过 29 位）。');
  }
  if (shaftCapacity === null) blockers.push('必须明确选择 16 或 32 片综的容量。');
  else if (parsed.shafts > shaftCapacity) {
    blockers.push('源稿声明的综片数超过所选容量；不会截断或重排综片。');
  }

  const privateBlocksConversion = hasPrivateSections && parsed.mode !== 'liftplan';
  if (privateBlocksConversion) {
    blockers.push('源稿含不透明私有节，不能安全转换为纯 LIFTPLAN。');
  }
  if (hasPrivateSections) {
    warnings.push('源稿含不透明私有节；报告不披露其节名或内容，送机前请在目标软件核对。');
  }
  if (!parsed.risingShed) {
    warnings.push('源稿使用沉综方向；已保留且未自动翻转，请在机台上核对方向。');
  }
  const emptyPicks = parsed.effectiveLiftplan.filter(pick => pick.length === 0).length;
  if (emptyPicks > 0) warnings.push('源稿含空提综梭；输出会保留为空动作，请确认目标设备接受。');
  warnings.push('此记录不代表 Megado 兼容性或机台验证。');

  const inventory = makeInventory(names, hasPrivateSections);
  if (inventory.length > Number(hasPrivateSections)) {
    warnings.push('本机保留输出中的可选颜色、间距、厚度或符号数据节；目标软件是否读取并回导保留，未在此处验证。');
  }
  if (new TextEncoder().encode(source).byteLength > maximumOutputBytes) {
    blockers.push('WIF 超过 512 KiB 输出上限。');
  }

  let output = null;
  if (blockers.length === 0) {
    try {
      const converted = parsed.mode === 'liftplan'
        ? {source, rows: parsed.rows, shafts: parsed.shafts, columns: parsed.columns,
          emptyPicks, risingShed: parsed.risingShed}
        : convertToLiftplan(source);
      if (new TextEncoder().encode(converted.source).byteLength > maximumOutputBytes) {
        throw new RangeError('WIF 超过 512 KiB 输出上限。');
      }
      output = {source: converted.source, rows: converted.rows, shafts: converted.shafts,
        columns: converted.columns, emptyPicks: converted.emptyPicks, risingShed: converted.risingShed};
    } catch (error) {
      const detail = hasPrivateSections ? '私有节内容不披露。'
        : error instanceof Error ? error.message : '未知转换错误。';
      blockers.push('无法生成并校验纯 LIFTPLAN WIF：' + detail);
    }
  }

  return {filename, original, shaftCapacity, inventory, status: blockers.length ? 'blocked' : 'ready',
    blockers, warnings, output: blockers.length ? null : output};
}
