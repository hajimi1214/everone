import { MAX_ABSOLUTE_INPUT, compareFactorLedger, defaultFactorLedger, normalizeFactorLedger } from '../factorledger/engine.mjs';

export const MAX_CANDIDATES = 8;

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

function denseCandidates(source) {
  if (!Array.isArray(source) || source.length < 1 || source.length > MAX_CANDIDATES) throw new RangeError('候选测量数量必须为 1–' + MAX_CANDIDATES + '。');
  if (Object.getPrototypeOf(source) !== Array.prototype) throw new TypeError('候选测量必须是普通数组。');
  const keys = Reflect.ownKeys(source);
  if (keys.length !== source.length + 1 || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= source.length))) throw new TypeError('候选测量必须稠密，且不能有额外字段。');
  return Array.from({ length: source.length }, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('候选测量不能有空槽或访问器。');
    return descriptor.value;
  });
}

function textInput(value, label) {
  if (typeof value !== 'string' || !value.length || value.length > 100 || value.trim() !== value) throw new TypeError(label + '必须非空、无首尾空白，且不超过 100 字符。');
  return value;
}

function finiteInput(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(label + '必须是有限数字。');
  if (Math.abs(value) > MAX_ABSOLUTE_INPUT) throw new RangeError(label + '绝对值不能超过 ' + MAX_ABSOLUTE_INPUT + '。');
  return value === 0 ? 0 : value;
}

export function normalizeProbeLedger(source) {
  recordKeys(source, ['schemaVersion', 'baseModel', 'target', 'candidates'], [], '测量设计');
  if (source.schemaVersion !== 1) throw new TypeError('测量设计 schemaVersion 必须为 1。');
  const baseModel = normalizeFactorLedger(source.baseModel);
  if (source.target !== 'difference' && source.target !== 'threshold') throw new TypeError('目标只能为 difference 或 threshold。');
  const axes = baseModel.factors.map(factor => factor.id);
  const ids = new Set();
  const candidates = denseCandidates(source.candidates).map(candidate => {
    recordKeys(candidate, ['id', 'label', 'coefficients', 'error'], [], '候选测量');
    const id = textInput(candidate.id, '候选 ID');
    if (ids.has(id)) throw new TypeError('候选 ID 不能重复。');
    ids.add(id);
    const label = textInput(candidate.label, '候选名称');
    recordKeys(candidate.coefficients, [], axes, '测量系数');
    const coefficients = Object.fromEntries(axes.filter(axis => Object.hasOwn(candidate.coefficients, axis)).map(axis => [axis, finiteInput(candidate.coefficients[axis], '测量系数')]));
    const error = finiteInput(candidate.error, '测量误差半宽');
    if (error < 0) throw new RangeError('测量误差半宽不能为负。');
    return { id, label, coefficients, error };
  });
  return { schemaVersion: 1, baseModel, target: source.target, candidates };
}

export function defaultProbeLedger() {
  return {
    schemaVersion: 1,
    baseModel: defaultFactorLedger(),
    target: 'difference',
    candidates: [
      { id: 'slope', label: '斜率测量', coefficients: { offset: 0, slope: 1 }, error: 0.1 },
      { id: 'offset', label: '偏移测量', coefficients: { offset: 1, slope: 0 }, error: 0.05 },
      { id: 'reference', label: '更精密的参考方向测量', coefficients: { offset: 1, slope: 0.5 }, error: 0.01 },
      { id: 'noisy-slope', label: '高噪声斜率测量', coefficients: { offset: 0, slope: 1 }, error: 2 }
    ]
  };
}

function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new RangeError('精确分数的分母不能为零。');
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
}

function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).split('e');
  const point = coefficient.indexOf('.');
  const power = Number(exponent) - (point < 0 ? 0 : coefficient.length - point - 1);
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? fraction(numerator * 10n ** BigInt(power)) : fraction(numerator, 10n ** BigInt(-power));
}

function add(first, second) { return fraction(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function negate(value) { return { numerator: -value.numerator, denominator: value.denominator }; }
function subtract(first, second) { return add(first, negate(second)); }
function multiply(first, second) { return fraction(first.numerator * second.numerator, first.denominator * second.denominator); }
function divide(first, second) { return fraction(first.numerator * second.denominator, first.denominator * second.numerator); }
function compare(first, second) { const delta = first.numerator * second.denominator - second.numerator * first.denominator; return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
function sum(values) { return values.reduce(add, fraction(0n)); }
function average(values) { return divide(sum(values), fraction(BigInt(values.length))); }
function dot(first, second) { return sum(first.map((value, index) => multiply(value, second[index]))); }
function exact(value) { return { numerator: String(value.numerator), denominator: String(value.denominator) }; }
function fromExact(value) { return fraction(BigInt(value.numerator), BigInt(value.denominator)); }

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

function scalar(value) { return { value: asNumber(value), exact: exact(value) }; }
function interval(min, max) { return { min: asNumber(min), max: asNumber(max), exact: { min: exact(min), max: exact(max) } }; }
function coefficient(source, axis) { return decimal(Object.hasOwn(source, axis) ? source[axis] : 0); }

function readReading(source) {
  if (typeof source === 'number') {
    if (!Number.isFinite(source)) throw new TypeError('读数必须是有限数字或精确分数。');
    return decimal(source);
  }
  recordKeys(source, ['numerator', 'denominator'], [], '精确读数');
  if (typeof source.numerator !== 'string' || typeof source.denominator !== 'string' || source.numerator.length > 4096 || source.denominator.length > 4096
    || !/^-?(0|[1-9]\d*)$/.test(source.numerator) || !/^[1-9]\d*$/.test(source.denominator)) throw new TypeError('精确读数必须使用整数字符串和正分母。');
  const reading = fromExact(source);
  if (!Number.isFinite(asNumber(reading))) throw new RangeError('读数的 Number 近似必须有限。');
  return reading;
}

function prepare(source) {
  const model = normalizeProbeLedger(source);
  const base = compareFactorLedger(model.baseModel);
  const axes = model.baseModel.factors.map(factor => factor.id);
  const rows = model.baseModel.rows.map(row => ({ ...row, reported: decimal(row.value), radius: decimal(row.uncertainty), loadingValues: axes.map(axis => coefficient(row.loadings, axis)) }));
  const groups = Object.fromEntries(['A', 'B'].map(group => {
    const members = rows.filter(row => row.group === group);
    return [group, { mean: average(members.map(row => row.reported)), radius: average(members.map(row => row.radius)), loadings: axes.map((_axis, index) => average(members.map(row => row.loadingValues[index]))) }];
  }));
  const difference = model.target === 'difference';
  const constant = subtract(groups.A.mean, difference ? groups.B.mean : decimal(model.baseModel.threshold));
  const radius = difference ? add(groups.A.radius, groups.B.radius) : groups.A.radius;
  const objective = difference ? groups.A.loadings.map((value, index) => subtract(value, groups.B.loadings[index])) : groups.A.loadings;
  const vertices = base.factorRegion.vertices.map(vertex => axes.map(axis => fromExact(vertex.exactValues[axis])));
  return { model, base, axes, rows, constant, radius, objective, vertices };
}

function comparePoints(first, second) { return compare(first.reading, second.reading) || compare(first.target, second.target); }
function cross(first, second, third) { return subtract(multiply(subtract(second.reading, first.reading), subtract(third.target, first.target)), multiply(subtract(second.target, first.target), subtract(third.reading, first.reading))); }

function convexHull(points) {
  const sorted = [...points].sort(comparePoints).filter((point, index, entries) => index === 0 || comparePoints(point, entries[index - 1]) !== 0);
  if (sorted.length < 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const point of entries) {
      while (result.length >= 2 && cross(result[result.length - 2], result[result.length - 1], point).numerator <= 0n) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function observationRegion(prepared, candidate) {
  const normal = prepared.axes.map(axis => coefficient(candidate.coefficients, axis));
  const error = decimal(candidate.error);
  return convexHull(prepared.vertices.flatMap(factors => [negate(error), error].map(noise => ({
    reading: add(dot(normal, factors), noise), target: dot(prepared.objective, factors), factors, noise
  }))));
}

function sliceRegion(region, reading) {
  const points = [];
  for (const [index, current] of region.entries()) {
    const next = region[(index + 1) % region.length];
    if (compare(reading, current.reading) === 0) points.push(current);
    if (compare(reading, current.reading) * compare(reading, next.reading) < 0) {
      const ratio = divide(subtract(reading, current.reading), subtract(next.reading, current.reading));
      const interpolate = (first, second) => add(first, multiply(ratio, subtract(second, first)));
      points.push({ reading, target: interpolate(current.target, next.target), factors: current.factors.map((value, axis) => interpolate(value, next.factors[axis])), noise: interpolate(current.noise, next.noise) });
    }
  }
  if (!points.length) return null;
  return {
    min: points.reduce((best, point) => compare(point.target, best.target) < 0 ? point : best),
    max: points.reduce((best, point) => compare(point.target, best.target) > 0 ? point : best)
  };
}

function sliceInterval(prepared, slice) {
  return interval(subtract(add(prepared.constant, slice.min.target), prepared.radius), add(add(prepared.constant, slice.max.target), prepared.radius));
}

function intervalWidth(range) { return subtract(fromExact(range.exact.max), fromExact(range.exact.min)); }

export function evaluateProbe(source) {
  const prepared = prepare(source);
  const { model, base } = prepared;
  const baseWidth = base.status === 'ready' ? intervalWidth(base.claims[model.target].interval) : null;
  const candidates = model.candidates.map(candidate => {
    const region = observationRegion(prepared, candidate);
    const readings = region.map(point => point.reading).sort(compare).filter((value, index, entries) => index === 0 || compare(value, entries[index - 1]) !== 0);
    const criticalReadings = readings.map(reading => {
      const range = sliceInterval(prepared, sliceRegion(region, reading));
      return { reading: asNumber(reading), exactReading: exact(reading), interval: range, width: scalar(intervalWidth(range)) };
    });
    const worst = criticalReadings.reduce((best, entry) => !best || compare(fromExact(entry.width.exact), fromExact(best.width.exact)) > 0 ? entry : best, null);
    return {
      ...structuredClone(candidate),
      readingRange: readings.length ? interval(readings[0], readings[readings.length - 1]) : null,
      criticalReadings,
      worstCaseWidth: worst ? structuredClone(worst.width) : null,
      widthReduction: worst ? scalar(subtract(baseWidth, fromExact(worst.width.exact))) : null,
      worstCaseReading: worst ? scalar(fromExact(worst.exactReading)) : null,
      worstCaseInterval: worst ? structuredClone(worst.interval) : null
    };
  });
  const ranking = base.status === 'ready' ? [...candidates].sort((first, second) => compare(fromExact(first.worstCaseWidth.exact), fromExact(second.worstCaseWidth.exact)) || (first.id < second.id ? -1 : first.id > second.id ? 1 : 0)).map(candidate => candidate.id) : [];
  return { status: base.status, model, base, target: model.target, candidates, ranking, irreducibleWidth: scalar(multiply(fraction(2n), prepared.radius)) };
}

function witness(prepared, point, maximize) {
  const assignments = prepared.rows.map(row => {
    const sign = row.group === 'A' ? 1 : prepared.model.target === 'difference' ? -1 : 0;
    const error = multiply(row.radius, fraction(BigInt(sign * (maximize ? 1 : -1))));
    return { row, error, actual: add(add(row.reported, error), dot(row.loadingValues, point.factors)) };
  });
  const mean = group => average(assignments.filter(entry => entry.row.group === group).map(entry => entry.actual));
  const meanA = mean('A');
  const meanB = mean('B');
  const value = subtract(meanA, prepared.model.target === 'difference' ? meanB : decimal(prepared.model.baseModel.threshold));
  return {
    factorValues: Object.fromEntries(prepared.axes.map((axis, index) => [axis, asNumber(point.factors[index])])),
    exactFactorValues: Object.fromEntries(prepared.axes.map((axis, index) => [axis, exact(point.factors[index])])),
    reading: scalar(point.reading),
    readingNoise: scalar(point.noise),
    rows: assignments.map(({ row, error, actual }) => ({ id: row.id, group: row.group, value: row.value, error: asNumber(error), exactError: exact(error), actual: asNumber(actual), exactActual: exact(actual) })),
    groupMeans: { A: asNumber(meanA), B: asNumber(meanB) },
    exactGroupMeans: { A: exact(meanA), B: exact(meanB) },
    value: asNumber(value),
    exactValue: exact(value)
  };
}

export function conditionProbe(source, candidateId, sourceReading) {
  const prepared = prepare(source);
  const candidate = prepared.model.candidates.find(entry => entry.id === candidateId);
  if (!candidate) throw new TypeError('找不到候选测量 ID。');
  const reading = readReading(sourceReading);
  const slice = sliceRegion(observationRegion(prepared, candidate), reading);
  if (!slice) return { status: 'infeasible', reading: scalar(reading), interval: null, width: null };
  const range = sliceInterval(prepared, slice);
  return { status: 'ready', reading: scalar(reading), interval: range, width: scalar(intervalWidth(range)), witnessMin: witness(prepared, slice.min, false), witnessMax: witness(prepared, slice.max, true) };
}
