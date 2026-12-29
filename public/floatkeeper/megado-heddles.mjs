import {parseWholeWif} from './whole-wif.mjs';

function denseArray(input, length, label) {
  if (!Array.isArray(input) || input.length !== length || Reflect.ownKeys(input).length !== length + 1) {
    throw new TypeError(label + ' 须为长度 ' + length + ' 的稠密数组，不含额外字段。');
  }
  return Array.from({length}, (_unused, index) => {
    const entry = Object.getOwnPropertyDescriptor(input, String(index));
    if (!entry || !Object.hasOwn(entry, 'value')) throw new TypeError(label + ' 不能含空项或访问器。');
    return entry.value;
  });
}

function stockRecord(position, sourceShaft, required, installed, reservePerShaft) {
  const reserve = required > 0 ? reservePerShaft : 0;
  const minimum = required + reserve;
  const shortfall = position === null ? null : minimum === 0 ? 0
    : installed === null ? null : Math.max(0, minimum - installed);
  return {position, sourceShaft, required, installed, reserve, minimum, shortfall};
}

export function analyzeMegadoHeddleStock(source, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('综丝库存检查须提供选项对象。');
  }
  const {capacity, shaftPositions = null, installedCounts, reservePerShaft = 0} = options;
  if (capacity !== 16 && capacity !== 32) throw new RangeError('capacity 必须为 16 或 32。');
  if (!Number.isSafeInteger(reservePerShaft) || reservePerShaft < 0 || reservePerShaft > 1000) {
    throw new RangeError('reservePerShaft 必须为 0–1000 的整数。');
  }
  const counts = denseArray(installedCounts, capacity, 'installedCounts');
  if (counts.some(count => count !== null && (!Number.isSafeInteger(count) || count < 0))) {
    throw new TypeError('installedCounts 的每项须为 null 或非负安全整数。');
  }

  const {columns, rows, mode: sourceMode, shafts: sourceShafts, threading} = parseWholeWif(source);
  const requiredByShaft = Array(sourceShafts).fill(0);
  for (const entry of threading) {
    if (Array.isArray(entry)) for (const shaft of entry) requiredByShaft[shaft - 1] += 1;
    else requiredByShaft[entry - 1] += 1;
  }
  const requiredTotal = requiredByShaft.reduce((total, count) => total + count, 0);
  const summary = {columns, rows, sourceMode, sourceShafts, capacity, requiredTotal,
    installedTotal: null, totalShortfall: null};
  if (sourceShafts > capacity) return {...summary, status: 'over-capacity', records: []};

  const mappedPositions = shaftPositions === null ? null : denseArray(shaftPositions, sourceShafts, 'shaftPositions');
  if (mappedPositions !== null) {
    const usedPositions = mappedPositions.filter(position => position !== null);
    if (usedPositions.some(position => !Number.isSafeInteger(position) || position < 1 || position > capacity)
      || new Set(usedPositions).size !== usedPositions.length) {
      throw new TypeError('shaftPositions 须按 WIF 综号顺序映射至不重复的实体位置 1–capacity。未用源综可设为 null。');
    }
  }
  const unmappedRequired = mappedPositions === null ? requiredByShaft.map((required, index) => required > 0 ? index : -1)
    .filter(index => index >= 0)
    : requiredByShaft.map((required, index) => required > 0 && mappedPositions[index] === null ? index : -1)
      .filter(index => index >= 0);
  if (unmappedRequired.length) {
    const records = unmappedRequired.map(index => stockRecord(mappedPositions?.[index] ?? null,
      index + 1, requiredByShaft[index], null, reservePerShaft));
    return {...summary, status: 'needs-physical-order', records};
  }

  const shaftByPosition = Array(capacity).fill(null);
  for (let index = 0; index < mappedPositions.length; index += 1) {
    if (mappedPositions[index] !== null) shaftByPosition[mappedPositions[index] - 1] = index + 1;
  }
  const records = counts.map((installed, index) => {
    const sourceShaft = shaftByPosition[index];
    return stockRecord(index + 1, sourceShaft,
      sourceShaft === null ? 0 : requiredByShaft[sourceShaft - 1], installed, reservePerShaft);
  });
  const used = records.filter(record => record.required > 0);
  if (used.some(record => record.installed === null)) {
    return {...summary, totalShortfall: records.reduce((total, record) =>
      total + (record.shortfall ?? 0), 0), status: 'needs-inventory', records};
  }

  const installedSum = used.reduce((total, record) => total + BigInt(record.installed), 0n);
  const installedTotal = installedSum <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(installedSum) : String(installedSum);
  const totalShortfall = used.reduce((total, record) => total + record.shortfall, 0);
  return {...summary, installedTotal, totalShortfall, status: totalShortfall > 0 ? 'shortage' : 'sufficient', records};
}
