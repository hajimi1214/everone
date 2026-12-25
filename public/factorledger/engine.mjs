export const MAX_ROWS = 32;
export const FACTOR_COUNT = 2;
export const MAX_CONSTRAINTS = 8;
export const MAX_ABSOLUTE_INPUT = 1e12;
export const NUMBER_SEMANTICS = '输入 number 按 String(number) 的有限十进制或指数形式解释；计算、可行域裁剪和严格正值判定使用精确有理数，无浮点容差。Number 输出仅为近似，以 exact 分数和顶点 exactValues 为准；见证的共享因子取自同一个可行顶点。这些范围没有概率或真实校准精度含义。';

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

function denseArray(source, minimum, maximum, label) {
  if (!Array.isArray(source) || source.length < minimum || source.length > maximum) throw new RangeError(label + '数量必须为 ' + minimum + '–' + maximum + '。');
  if (Object.getPrototypeOf(source) !== Array.prototype) throw new TypeError(label + '必须是普通数组。');
  const keys = Reflect.ownKeys(source);
  if (keys.length !== source.length + 1 || keys.some(key => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= source.length))) throw new TypeError(label + '必须稠密，且不能有额外字段。');
  return Array.from({ length: source.length }, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(label + '不能有空槽或访问器。');
    return descriptor.value;
  });
}

function finiteInput(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(label + '必须是有限数字。');
  if (Math.abs(value) > MAX_ABSOLUTE_INPUT) throw new RangeError(label + '绝对值不能超过 ' + MAX_ABSOLUTE_INPUT + '。');
  return value === 0 ? 0 : value;
}

function uniqueId(value, ids, label) {
  if (typeof value !== 'string' || !value.length || value.length > 100 || value.trim() !== value) throw new TypeError(label + ' ID 必须非空、无首尾空白，且不超过 100 字符。');
  if (ids.has(value)) throw new TypeError(label + ' ID 不能重复。');
  ids.add(value);
  return value;
}

function bounds(source, label) {
  const min = finiteInput(source.min, label + '下界');
  const max = finiteInput(source.max, label + '上界');
  if (min > max) throw new RangeError(label + '下界不能大于上界。');
  return { min, max };
}

function coefficients(source, axes, label) {
  recordKeys(source, [], axes, label);
  return Object.fromEntries(axes.filter(id => Object.hasOwn(source, id)).map(id => [id, finiteInput(source[id], label)]));
}

function coefficientValue(source, id) { return Object.hasOwn(source, id) ? source[id] : 0; }

export function normalizeFactorLedger(source) {
  recordKeys(source, ['schemaVersion', 'rows', 'factors', 'constraints', 'threshold'], [], '账本');
  if (source.schemaVersion !== 1) throw new TypeError('账本 schemaVersion 必须为 1。');
  const factorIds = new Set();
  const factors = denseArray(source.factors, FACTOR_COUNT, FACTOR_COUNT, '共享因子').map(factor => {
    recordKeys(factor, ['id', 'min', 'max'], [], '共享因子');
    return { id: uniqueId(factor.id, factorIds, '共享因子'), ...bounds(factor, '共享因子') };
  });
  const axes = factors.map(factor => factor.id);
  const rowIds = new Set();
  const rows = denseArray(source.rows, 2, MAX_ROWS, '观测').map(row => {
    recordKeys(row, ['id', 'group', 'value', 'uncertainty', 'loadings'], [], '观测');
    const id = uniqueId(row.id, rowIds, '观测');
    if (row.group !== 'A' && row.group !== 'B') throw new TypeError('观测组只能为 A 或 B。');
    const value = finiteInput(row.value, '观测值');
    const uncertainty = finiteInput(row.uncertainty, '独立误差半宽');
    if (uncertainty < 0) throw new RangeError('独立误差半宽不能为负。');
    return { id, group: row.group, value, uncertainty, loadings: coefficients(row.loadings, axes, '因子载荷') };
  });
  if (!rows.some(row => row.group === 'A') || !rows.some(row => row.group === 'B')) throw new RangeError('A、B 两组都必须至少有一条观测。');
  const constraintIds = new Set();
  const constraints = denseArray(source.constraints, 0, MAX_CONSTRAINTS, '联合约束').map(constraint => {
    recordKeys(constraint, ['id', 'coefficients', 'min', 'max'], [], '联合约束');
    return { id: uniqueId(constraint.id, constraintIds, '联合约束'), coefficients: coefficients(constraint.coefficients, axes, '约束系数'), ...bounds(constraint, '联合约束') };
  });
  return { schemaVersion: 1, rows, factors, constraints, threshold: finiteInput(source.threshold, '阈值') };
}

export function defaultFactorLedger() {
  return {
    schemaVersion: 1,
    rows: [
      { id: 'a-1', group: 'A', value: 10, uncertainty: 0.2, loadings: { offset: 1, slope: 0 } },
      { id: 'a-2', group: 'A', value: 10.4, uncertainty: 0.2, loadings: { offset: 1, slope: 1 } },
      { id: 'b-1', group: 'B', value: 9, uncertainty: 0.2, loadings: { offset: 1, slope: 0 } },
      { id: 'b-2', group: 'B', value: 9.4, uncertainty: 0.2, loadings: { offset: 1, slope: -1 } }
    ],
    factors: [{ id: 'offset', min: -2, max: 2 }, { id: 'slope', min: -1, max: 1 }],
    constraints: [{ id: 'reference', coefficients: { offset: 1, slope: 0.5 }, min: 0.8, max: 1.2 }],
    threshold: 9.5
  };
}

function gcd(first, second) {
  let left = first < 0n ? -first : first;
  let right = second < 0n ? -second : second;
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new RangeError('精确分数的分母不能为零。');
  if (numerator === 0n) return { numerator: 0n, denominator: 1n };
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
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

function interval(min, max) { return { min: asNumber(min), max: asNumber(max), exact: { min: exact(min), max: exact(max) } }; }
function comparePoints(first, second) { return compare(first[0], second[0]) || compare(first[1], second[1]); }
function cross(first, second, third) { return subtract(multiply(subtract(second[0], first[0]), subtract(third[1], first[1])), multiply(subtract(second[1], first[1]), subtract(third[0], first[0]))); }

function cleanPolygon(points) {
  const unique = points.filter((point, index) => !points.slice(0, index).some(previous => comparePoints(previous, point) === 0));
  if (unique.length < 2) return unique;
  if (unique.every(point => cross(unique[0], unique[1], point).numerator === 0n)) {
    unique.sort(comparePoints);
    return [unique[0], unique[unique.length - 1]];
  }
  const corners = unique.filter((point, index) => cross(unique[(index + unique.length - 1) % unique.length], point, unique[(index + 1) % unique.length]).numerator !== 0n);
  const first = corners.reduce((best, point, index) => comparePoints(point, corners[best]) < 0 ? index : best, 0);
  return [...corners.slice(first), ...corners.slice(0, first)];
}

function clipPolygon(vertices, normal, limit) {
  const clipped = [];
  vertices.forEach((current, index) => {
    const previous = vertices[(index + vertices.length - 1) % vertices.length];
    const currentDistance = subtract(dot(normal, current), limit);
    const previousDistance = subtract(dot(normal, previous), limit);
    const currentInside = currentDistance.numerator <= 0n;
    const previousInside = previousDistance.numerator <= 0n;
    if (currentInside !== previousInside) {
      const ratio = divide(previousDistance, subtract(previousDistance, currentDistance));
      clipped.push(previous.map((value, axis) => add(value, multiply(ratio, subtract(current[axis], value)))));
    }
    if (currentInside) clipped.push(current);
  });
  return cleanPolygon(clipped);
}

function factorPolygon(model, axes) {
  const [first, second] = model.factors.map(factor => ({ min: decimal(factor.min), max: decimal(factor.max) }));
  let vertices = cleanPolygon([[first.min, second.min], [first.max, second.min], [first.max, second.max], [first.min, second.max]]);
  for (const constraint of model.constraints) {
    const normal = axes.map(id => decimal(coefficientValue(constraint.coefficients, id)));
    vertices = clipPolygon(vertices, normal, decimal(constraint.max));
    vertices = clipPolygon(vertices, normal.map(negate), negate(decimal(constraint.min)));
  }
  return vertices;
}

function extrema(vertices, objective) {
  const values = vertices.map(vertex => ({ vertex, score: dot(objective, vertex) }));
  return {
    min: values.reduce((best, value) => compare(value.score, best.score) < 0 ? value : best),
    max: values.reduce((best, value) => compare(value.score, best.score) > 0 ? value : best)
  };
}

function witness(model, rows, axes, vertex, kind, maximize) {
  const assignments = rows.map(row => {
    const sign = row.group === 'A' ? 1 : kind === 'A_ABOVE_B' ? -1 : 0;
    const error = sign === 0 ? fraction(0n) : (sign > 0) === maximize ? row.radius : negate(row.radius);
    return { row, error, actual: add(add(row.reported, error), dot(row.loadingValues, vertex)) };
  });
  const mean = group => average(assignments.filter(entry => entry.row.group === group).map(entry => entry.actual));
  const meanA = mean('A');
  const meanB = mean('B');
  const score = subtract(meanA, kind === 'A_ABOVE_B' ? meanB : decimal(model.threshold));
  return {
    score,
    assignment: {
      factorValues: Object.fromEntries(axes.map((id, index) => [id, asNumber(vertex[index])])),
      exactFactorValues: Object.fromEntries(axes.map((id, index) => [id, exact(vertex[index])])),
      rows: assignments.map(({ row, error, actual }) => ({ id: row.id, group: row.group, value: row.value, error: asNumber(error), actual: asNumber(actual) })),
      groupMeans: { A: asNumber(meanA), B: asNumber(meanB) },
      value: asNumber(score),
      exactValue: exact(score)
    }
  };
}

function claim(model, rows, axes, vertices, kind, objective) {
  const range = extrema(vertices, objective);
  const minimum = witness(model, rows, axes, range.min.vertex, kind, false);
  const maximum = witness(model, rows, axes, range.max.vertex, kind, true);
  const status = minimum.score.numerator > 0n ? 'robust' : maximum.score.numerator <= 0n ? 'contradicted' : 'ambiguous';
  return { kind, status, interval: interval(minimum.score, maximum.score), witnessMin: minimum.assignment, witnessMax: maximum.assignment, factorCoefficients: Object.fromEntries(axes.map((id, index) => [id, asNumber(objective[index])])) };
}

export function compareFactorLedger(source) {
  const model = normalizeFactorLedger(source);
  const axes = model.factors.map(factor => factor.id);
  const vertices = factorPolygon(model, axes);
  const factorRegion = { axes, vertices: vertices.map(vertex => ({ values: Object.fromEntries(axes.map((id, index) => [id, asNumber(vertex[index])])), exactValues: Object.fromEntries(axes.map((id, index) => [id, exact(vertex[index])])) })) };
  if (!vertices.length) return { status: 'infeasible', model, factorRegion, claims: null, groupMeanRanges: null, numberSemantics: NUMBER_SEMANTICS };
  const rows = model.rows.map(row => ({ ...row, reported: decimal(row.value), radius: decimal(row.uncertainty), loadingValues: axes.map(id => decimal(coefficientValue(row.loadings, id))) }));
  const groups = Object.fromEntries(['A', 'B'].map(group => {
    const members = rows.filter(row => row.group === group);
    return [group, { mean: average(members.map(row => row.reported)), radius: average(members.map(row => row.radius)), loadings: axes.map((_id, index) => average(members.map(row => row.loadingValues[index]))) }];
  }));
  const groupMeanRanges = Object.fromEntries(['A', 'B'].map(group => {
    const entry = groups[group];
    const range = extrema(vertices, entry.loadings);
    return [group, interval(add(subtract(entry.mean, entry.radius), range.min.score), add(add(entry.mean, entry.radius), range.max.score))];
  }));
  return {
    status: 'ready',
    model,
    factorRegion,
    claims: {
      difference: claim(model, rows, axes, vertices, 'A_ABOVE_B', groups.A.loadings.map((value, index) => subtract(value, groups.B.loadings[index]))),
      threshold: claim(model, rows, axes, vertices, 'A_ABOVE_THRESHOLD', groups.A.loadings)
    },
    groupMeanRanges,
    numberSemantics: NUMBER_SEMANTICS
  };
}
