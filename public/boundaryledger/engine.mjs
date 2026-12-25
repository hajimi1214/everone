export const MAX_ROWS = 64;
export const MAX_ABSOLUTE_INPUT = 1e12;
export const NUMBER_SEMANTICS = '输入 number 按 String(number) 的有限十进制或指数形式解释；有理数计算与精确分数字段为准，Number 字段仅为近似。这不表示传感器真实值准确，也不赋予误差范围概率意义。';

function recordKeys(source, required, optional, label) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new TypeError(label + '必须是普通对象。');
  const prototype = Object.getPrototypeOf(source);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + '必须是普通对象。');
  const keys = Reflect.ownKeys(source);
  const allowed = [...required, ...optional];
  if (required.some(key => !Object.hasOwn(source, key)) || keys.some(key => !allowed.includes(key))) throw new TypeError(label + '字段不符合定义。');
  if (keys.some(key => {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    return !descriptor.enumerable || !Object.hasOwn(descriptor, 'value');
  })) throw new TypeError(label + '字段必须是可枚举的数据属性。');
}

function finiteInput(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(label + '必须是有限数字。');
  if (Math.abs(value) > MAX_ABSOLUTE_INPUT) throw new RangeError(label + '绝对值不能超过 ' + MAX_ABSOLUTE_INPUT + '。');
  return value === 0 ? 0 : value;
}

function rowId(value) {
  if (typeof value !== 'string' || !value.length || value.length > 100 || value.trim() !== value) throw new TypeError('观测 ID 必须非空、无首尾空白，且不超过 100 字符。');
  return value;
}

export function normalizeLedger(source) {
  recordKeys(source, ['schemaVersion', 'rows', 'sharedOffset', 'threshold'], [], '账本');
  if (source.schemaVersion !== 1) throw new TypeError('账本 schemaVersion 必须为 1。');
  if (!Array.isArray(source.rows) || source.rows.length < 2 || source.rows.length > MAX_ROWS) throw new RangeError('观测数量必须为 2–' + MAX_ROWS + '。');
  const rowKeys = Reflect.ownKeys(source.rows);
  if (rowKeys.length !== source.rows.length + 1 || rowKeys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= source.rows.length))) throw new TypeError('观测列表必须稠密，且不能有额外字段。');
  const ids = new Set();
  const rows = Array.from({ length: source.rows.length }, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(source.rows, String(index));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('观测列表不能有空槽或访问器。');
    const row = descriptor.value;
    recordKeys(row, ['id', 'group', 'value', 'uncertainty'], [], '观测');
    const id = rowId(row.id);
    if (ids.has(id)) throw new TypeError('观测 ID 不能重复。');
    ids.add(id);
    if (row.group !== 'A' && row.group !== 'B') throw new TypeError('观测组只能为 A 或 B。');
    const value = finiteInput(row.value, '观测值');
    const uncertainty = finiteInput(row.uncertainty, '独立误差半宽');
    if (uncertainty < 0) throw new RangeError('独立误差半宽不能为负。');
    return { id, group: row.group, value, uncertainty };
  });
  if (!rows.some(row => row.group === 'A') || !rows.some(row => row.group === 'B')) throw new RangeError('A、B 两组都必须至少有一条观测。');
  recordKeys(source.sharedOffset, ['min', 'max'], [], '共享偏移');
  const min = finiteInput(source.sharedOffset.min, '共享偏移下界');
  const max = finiteInput(source.sharedOffset.max, '共享偏移上界');
  if (min > max) throw new RangeError('共享偏移下界不能大于上界。');
  const threshold = finiteInput(source.threshold, '阈值');
  return { schemaVersion: 1, rows, sharedOffset: { min, max }, threshold };
}

export function defaultLedger() {
  return {
    schemaVersion: 1,
    rows: [
      { id: 'a-1', group: 'A', value: 10, uncertainty: 0.2 },
      { id: 'a-2', group: 'A', value: 10.4, uncertainty: 0.2 },
      { id: 'b-1', group: 'B', value: 9, uncertainty: 0.2 },
      { id: 'b-2', group: 'B', value: 9.4, uncertainty: 0.2 }
    ],
    sharedOffset: { min: -2, max: 2 },
    threshold: 9.5
  };
}

export function applyMeasurement(source, id, patch) {
  const model = normalizeLedger(source);
  rowId(id);
  const index = model.rows.findIndex(row => row.id === id);
  if (index < 0) throw new RangeError('找不到观测 ID。');
  recordKeys(patch, [], ['group', 'value', 'uncertainty'], '观测修改');
  model.rows[index] = { ...model.rows[index], ...patch };
  return normalizeLedger(model);
}

function gcd(first, second) {
  let left = first < 0n ? -first : first;
  let right = second < 0n ? -second : second;
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

function fraction(numerator, denominator = 1n) {
  if (numerator === 0n) return { numerator: 0n, denominator: 1n };
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).split('e');
  const point = coefficient.indexOf('.');
  const power = Number(exponent) - (point < 0 ? 0 : coefficient.length - point - 1);
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? fraction(numerator * 10n ** BigInt(power)) : fraction(numerator, 10n ** BigInt(-power));
}

function add(first, second) {
  return fraction(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator);
}

function negate(value) { return { numerator: -value.numerator, denominator: value.denominator }; }
function subtract(first, second) { return add(first, negate(second)); }
function divide(value, count) { return fraction(value.numerator, value.denominator * BigInt(count)); }
function sum(values) { return values.reduce(add, fraction(0n)); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }

function asNumber(value) {
  if (value.numerator === 0n) return 0;
  const negative = value.numerator < 0n;
  const numerator = negative ? -value.numerator : value.numerator;
  const denominator = value.denominator;
  let exponent = numerator.toString(2).length - denominator.toString(2).length;
  if (exponent >= 0 ? numerator < (denominator << BigInt(exponent)) : (numerator << BigInt(-exponent)) < denominator) exponent -= 1;
  const shift = Math.min(1074, 52 - exponent);
  const scaledNumerator = shift >= 0 ? numerator << BigInt(shift) : numerator;
  const scaledDenominator = shift >= 0 ? denominator : denominator << BigInt(-shift);
  let significand = scaledNumerator / scaledDenominator;
  const twiceRemainder = 2n * (scaledNumerator % scaledDenominator);
  if (twiceRemainder > scaledDenominator || (twiceRemainder === scaledDenominator && significand % 2n !== 0n)) significand += 1n;
  const result = (negative ? -1 : 1) * Number(significand) * 2 ** (-shift);
  return result === 0 ? 0 : result;
}

function interval(min, max) {
  return { min: asNumber(min), max: asNumber(max), exact: { min: exact(min), max: exact(max) } };
}

function witness(model, rows, kind, maximize) {
  const direction = maximize ? 1 : -1;
  const sharedOffset = kind === 'A_ABOVE_B' || !maximize ? model.sharedOffset.min : model.sharedOffset.max;
  const offset = decimal(sharedOffset);
  const assignments = rows.map(row => {
    const sign = row.group === 'A' ? direction : kind === 'A_ABOVE_B' ? -direction : 0;
    const error = sign === 0 ? fraction(0n) : sign < 0 ? negate(row.radius) : row.radius;
    return { row, error, actual: add(add(row.reported, error), offset) };
  });
  const groupMean = group => {
    const members = assignments.filter(entry => entry.row.group === group);
    return divide(sum(members.map(entry => entry.actual)), members.length);
  };
  const meanA = groupMean('A');
  const meanB = groupMean('B');
  const value = subtract(meanA, kind === 'A_ABOVE_B' ? meanB : decimal(model.threshold));
  return {
    score: value,
    assignment: {
      sharedOffset,
      rows: assignments.map(entry => ({ id: entry.row.id, group: entry.row.group, reported: entry.row.value, error: asNumber(entry.error), actual: asNumber(entry.actual) })),
      groupMeans: { A: asNumber(meanA), B: asNumber(meanB) },
      value: asNumber(value),
      exactValue: exact(value)
    }
  };
}

function claim(model, rows, kind) {
  const minimum = witness(model, rows, kind, false);
  const maximum = witness(model, rows, kind, true);
  const status = minimum.score.numerator > 0n ? 'robust' : maximum.score.numerator <= 0n ? 'contradicted' : 'ambiguous';
  return { kind, status, interval: interval(minimum.score, maximum.score), witnessMin: minimum.assignment, witnessMax: maximum.assignment };
}

export function compareLedger(source) {
  const model = normalizeLedger(source);
  const rows = model.rows.map(row => ({ ...row, reported: decimal(row.value), radius: decimal(row.uncertainty) }));
  const groupRange = group => {
    const members = rows.filter(row => row.group === group);
    const mean = divide(sum(members.map(row => row.reported)), members.length);
    const radius = divide(sum(members.map(row => row.radius)), members.length);
    return { min: add(subtract(mean, radius), decimal(model.sharedOffset.min)), max: add(add(mean, radius), decimal(model.sharedOffset.max)) };
  };
  const rangeA = groupRange('A');
  const rangeB = groupRange('B');
  const fixedOffset = model.sharedOffset.min === model.sharedOffset.max;
  return {
    model,
    claims: { difference: claim(model, rows, 'A_ABOVE_B'), threshold: claim(model, rows, 'A_ABOVE_THRESHOLD') },
    groupMeanRanges: { A: interval(rangeA.min, rangeA.max), B: interval(rangeB.min, rangeB.max) },
    naiveDifference: {
      ...interval(subtract(rangeA.min, rangeB.max), subtract(rangeA.max, rangeB.min)),
      attainable: fixedOffset,
      label: fixedOffset ? '仅作边际相减对照；共享偏移固定时，端点与联合可达差区间重合。' : '仅作边际相减对照；两个端点要求同一共享偏移同时取不同上下界，不是可达世界。'
    },
    numberSemantics: NUMBER_SEMANTICS
  };
}
