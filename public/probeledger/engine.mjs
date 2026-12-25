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
    recordKeys(candidate, ['id', 'label', 'coefficients', 'error'], ['exactCoefficients', 'exactError'], '候选测量');
    const id = textInput(candidate.id, '候选 ID');
    if (ids.has(id)) throw new TypeError('候选 ID 不能重复。');
    ids.add(id);
    const label = textInput(candidate.label, '候选名称');
    recordKeys(candidate.coefficients, [], axes, '测量系数');
    const coefficients = Object.fromEntries(axes.filter(axis => Object.hasOwn(candidate.coefficients, axis)).map(axis => [axis, finiteInput(candidate.coefficients[axis], '测量系数')]));
    const error = finiteInput(candidate.error, '测量误差半宽');
    if (error < 0) throw new RangeError('测量误差半宽不能为负。');
    const normalized = { id, label, coefficients, error };
    if (Object.hasOwn(candidate, 'exactCoefficients')) {
      recordKeys(candidate.exactCoefficients, [], axes, '精确测量系数');
      normalized.exactCoefficients = Object.fromEntries(axes.filter(axis => Object.hasOwn(candidate.exactCoefficients, axis)).map(axis => {
        const exactValue = exactField(candidate.exactCoefficients[axis], '精确测量系数');
        if (asNumber(exactValue) !== (Object.hasOwn(coefficients, axis) ? coefficients[axis] : 0)) throw new RangeError('精确测量系数与 Number 系数不一致。');
        return [axis, exact(exactValue)];
      }));
    }
    if (Object.hasOwn(candidate, 'exactError')) {
      const exactValue = exactField(candidate.exactError, '精确测量误差');
      if (exactValue.n < 0n) throw new RangeError('精确测量误差不能为负。');
      if (asNumber(exactValue) !== error) throw new RangeError('精确测量误差与 Number 误差不一致。');
      normalized.exactError = exact(exactValue);
    }
    return normalized;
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

function exactField(source, label) {
  recordKeys(source, ['numerator', 'denominator'], [], label);
  if (typeof source.numerator !== 'string' || typeof source.denominator !== 'string' || source.numerator.length > 4096 || source.denominator.length > 4096
    || !/^-?(0|[1-9]\d*)$/.test(source.numerator) || !/^[1-9]\d*$/.test(source.denominator)) throw new TypeError(label + '必须使用整数字符串和正分母。');
  const value = fromExact(source);
  if (Math.abs(asNumber(value)) > MAX_ABSOLUTE_INPUT || !Number.isFinite(asNumber(value))) throw new RangeError(label + '超出有限输入范围。');
  return value;
}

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

function exactCoefficient(source, axis) {
  if (Object.hasOwn(source, 'exactCoefficients') && Object.hasOwn(source.exactCoefficients, axis)) return fromExact(source.exactCoefficients[axis]);
  return coefficient(source.coefficients, axis);
}

function exactError(source) {
  return Object.hasOwn(source, 'exactError') ? fromExact(source.exactError) : decimal(source.error);
}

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

function observationRegionExact(prepared, exactCoefficients, error) {
  const normal = prepared.axes.map(axis => Object.hasOwn(exactCoefficients, axis) ? exactCoefficients[axis] : fraction(0n));
  return convexHull(prepared.vertices.flatMap(factors => [negate(error), error].map(noise => ({
    reading: add(dot(normal, factors), noise), target: dot(prepared.objective, factors), factors, noise
  }))));
}

function observationRegion(prepared, candidate) {
  const exactCoefficients = Object.fromEntries(prepared.axes.map(axis => [axis, exactCoefficient(candidate, axis)]));
  return observationRegionExact(prepared, exactCoefficients, exactError(candidate));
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

function analyzeCandidate(prepared, candidate, baseWidth, region = observationRegion(prepared, candidate)) {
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
    widthReduction: worst && baseWidth ? scalar(subtract(baseWidth, fromExact(worst.width.exact))) : null,
    worstCaseReading: worst ? scalar(fromExact(worst.exactReading)) : null,
    worstCaseInterval: worst ? structuredClone(worst.interval) : null
  };
}

function coordinateCompare(first, second) { return compare(first[0], second[0]) || compare(first[1], second[1]); }
function coordinateCross(first, second, third) {
  return subtract(multiply(subtract(second[0], first[0]), subtract(third[1], first[1])), multiply(subtract(second[1], first[1]), subtract(third[0], first[0])));
}
function coordinateKey(point) { return point.map(value => exact(value).numerator + '/' + exact(value).denominator).join('|'); }

function coordinateHull(points) {
  const sorted = [...new Map(points.map(point => [coordinateKey(point), point])).values()].sort(coordinateCompare);
  if (sorted.length <= 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const point of entries) {
      while (result.length >= 2 && coordinateCross(result[result.length - 2], result[result.length - 1], point).numerator <= 0n) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function coordinateClip(polygon, normal, limit) {
  if (!polygon.length) return [];
  const clipped = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const previous = polygon[(index + polygon.length - 1) % polygon.length];
    const current = polygon[index];
    const previousDistance = subtract(dot(normal, previous), limit);
    const currentDistance = subtract(dot(normal, current), limit);
    const previousInside = previousDistance.numerator <= 0n;
    const currentInside = currentDistance.numerator <= 0n;
    if (previousInside !== currentInside) {
      const ratio = divide(previousDistance, subtract(previousDistance, currentDistance));
      clipped.push(previous.map((coordinate, axis) => add(coordinate, multiply(ratio, subtract(current[axis], coordinate)))));
    }
    if (currentInside) clipped.push(current);
  }
  return coordinateHull(clipped);
}

function coordinateSupport(polygon, direction) {
  if (!polygon.length) return null;
  return polygon.map(vertex => dot(direction, vertex)).reduce((best, value) => compare(value, best) > 0 ? value : best);
}

function differencePolygon(vertices) {
  return coordinateHull(vertices.flatMap(left => vertices.map(right => left.map((coordinate, axis) => subtract(coordinate, right[axis])))));
}

function lineIntersection(first, second) {
  const determinant = subtract(multiply(first.normal[0], second.normal[1]), multiply(first.normal[1], second.normal[0]));
  if (determinant.numerator === 0n) return null;
  return [
    divide(subtract(multiply(first.limit, second.normal[1]), multiply(first.normal[1], second.limit)), determinant),
    divide(subtract(multiply(first.normal[0], second.limit), multiply(first.limit, second.normal[0])), determinant)
  ];
}

function l1Norm(point) { return add(absFraction(point[0]), absFraction(point[1])); }
function absFraction(value) { return value.numerator < 0n ? negate(value) : value; }

function dualProbeObjective(vertices, target, boxHalfWidth, dualPoint) {
  return add(coordinateSupport(vertices, target.map((coordinate, axis) => subtract(coordinate, dualPoint[axis]))), multiply(boxHalfWidth, l1Norm(dualPoint)));
}

function exactDesignedDirection(vertices, target, boxHalfWidth, coefficientBudget) {
  if (boxHalfWidth.numerator === 0n) {
    const targetNorm = l1Norm(target);
    const coefficients = targetNorm.numerator === 0n
      ? [fraction(0n), fraction(0n)]
      : target.map(coordinate => multiply(fraction(coefficientBudget.numerator, coefficientBudget.denominator), divide(coordinate, targetNorm)));
    return { dualPoint: target, coefficients, method: 'h-zero-target-aligned' };
  }
  const arrangement = [
    { normal: [fraction(1n), fraction(0n)], limit: fraction(0n) },
    { normal: [fraction(0n), fraction(1n)], limit: fraction(0n) }
  ];
  for (let first = 0; first < vertices.length; first += 1) {
    for (let second = first + 1; second < vertices.length; second += 1) {
      const normal = vertices[first].map((coordinate, axis) => subtract(coordinate, vertices[second][axis]));
      if (!normal.every(coordinate => coordinate.numerator === 0n)) arrangement.push({ normal, limit: dot(target, normal) });
    }
  }
  const candidates = [[fraction(0n), fraction(0n)], target];
  for (let first = 0; first < arrangement.length; first += 1) {
    for (let second = first + 1; second < arrangement.length; second += 1) {
      const intersection = lineIntersection(arrangement[first], arrangement[second]);
      if (intersection) candidates.push(intersection);
    }
  }
  const best = [...new Map(candidates.map(candidate => [coordinateKey(candidate), candidate])).values()]
    .map(dualPoint => ({ dualPoint, value: dualProbeObjective(vertices, target, boxHalfWidth, dualPoint) }))
    .reduce((bestValue, candidate) => !bestValue || compare(candidate.value, bestValue.value) < 0 ? candidate : bestValue, null);
  const norm = l1Norm(best.dualPoint);
  const coefficients = norm.numerator === 0n
    ? [fraction(0n), fraction(0n)]
    : best.dualPoint.map(coordinate => multiply(fraction(coefficientBudget.numerator, coefficientBudget.denominator), divide(coordinate, norm)));
  return { dualPoint: best.dualPoint, coefficients, method: 'dual-arrangement' };
}

export function designProbeDirection(source, error, coefficientBudget = 1) {
  const normalizedError = finiteInput(error, '连续方向测量误差半宽');
  if (normalizedError < 0) throw new RangeError('连续方向测量误差半宽不能为负。');
  const normalizedBudget = finiteInput(coefficientBudget, '系数预算');
  if (normalizedBudget <= 0) throw new RangeError('系数预算必须为正。');
  const prepared = prepare(source);
  if (prepared.axes.length !== 2) throw new RangeError('连续方向设计只支持二维因子。');
  const { model, base } = prepared;
  const baseWidth = base.status === 'ready' ? intervalWidth(base.claims[model.target].interval) : null;
  if (base.status !== 'ready' || !prepared.vertices.length) {
    const emptyCandidate = {
      id: 'designed-direction', label: '连续 minimax 方向', coefficients: Object.fromEntries(prepared.axes.map(axis => [axis, 0])), error: normalizedError,
      exactCoefficients: Object.fromEntries(prepared.axes.map(axis => [axis, exact(fraction(0n))])), exactError: exact(decimal(normalizedError))
    };
    return {
      status: 'infeasible', model, base, target: model.target, candidate: emptyCandidate, ...analyzeCandidate(prepared, emptyCandidate, baseWidth),
      exactCoefficients: emptyCandidate.exactCoefficients, exactError: emptyCandidate.exactError, coefficientBudget: scalar(decimal(normalizedBudget)),
      boxHalfWidth: null, boxInactive: false, method: 'infeasible-base'
    };
  }
  const difference = differencePolygon(prepared.vertices);
  const target = prepared.objective;
  const budgetExact = decimal(normalizedBudget);
  const errorExact = decimal(normalizedError);
  const boxHalfWidth = divide(multiply(fraction(2n), errorExact), budgetExact);
  const design = exactDesignedDirection(difference, target, boxHalfWidth, budgetExact);
  const box = coordinateClip(coordinateClip(coordinateClip(coordinateClip(difference, [fraction(1n), fraction(0n)], boxHalfWidth), [fraction(-1n), fraction(0n)], boxHalfWidth), [fraction(0n), fraction(1n)], boxHalfWidth), [fraction(0n), fraction(-1n)], boxHalfWidth);
  const boxSupport = coordinateSupport(box, target);
  const unconstrainedSupport = coordinateSupport(difference, target);
  const exactCoefficients = Object.fromEntries(prepared.axes.map((axis, index) => [axis, exact(design.coefficients[index])]));
  const numericCoefficients = Object.fromEntries(prepared.axes.map((axis, index) => [axis, asNumber(design.coefficients[index])]));
  const candidate = {
    id: 'designed-direction', label: '连续 minimax 方向', coefficients: numericCoefficients, error: normalizedError,
    exactCoefficients, exactError: exact(errorExact)
  };
  const region = observationRegionExact(prepared, design.coefficients.reduce((result, value, index) => ({ ...result, [prepared.axes[index]]: value }), {}), errorExact);
  const analysis = analyzeCandidate(prepared, candidate, baseWidth, region);
  const worstSlice = sliceRegion(region, fromExact(analysis.worstCaseReading.exact));
  const worstCaseWitnessMin = witness(prepared, worstSlice.min, false);
  const worstCaseWitnessMax = witness(prepared, worstSlice.max, true);
  return {
    status: 'ready', model, base, target: model.target, candidate: structuredClone(candidate), ...analysis,
    exactCoefficients, exactError: exact(errorExact), coefficientBudget: scalar(budgetExact),
    boxHalfWidth: scalar(boxHalfWidth), boxInactive: compare(boxSupport, unconstrainedSupport) === 0,
    method: design.method, dualPoint: Object.fromEntries(prepared.axes.map((axis, index) => [axis, exact(design.dualPoint[index])])),
    boxSupport: scalar(boxSupport), dualObjective: scalar(dualProbeObjective(difference, target, boxHalfWidth, design.dualPoint)),
    worstCaseWitnessMin, worstCaseWitnessMax
  };
}

export function evaluateProbe(source) {
  const prepared = prepare(source);
  const { model, base } = prepared;
  const baseWidth = base.status === 'ready' ? intervalWidth(base.claims[model.target].interval) : null;
  const candidates = model.candidates.map(candidate => analyzeCandidate(prepared, candidate, baseWidth));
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

function pairHull(points) {
  const sorted = [...new Map(points.map(point => [coordinateKey(point.coordinates), point])).values()]
    .sort((first, second) => coordinateCompare(first.coordinates, second.coordinates));
  if (sorted.length <= 2) return sorted;
  const chain = entries => {
    const result = [];
    for (const point of entries) {
      while (result.length >= 2 && coordinateCross(result[result.length - 2].coordinates, result[result.length - 1].coordinates, point.coordinates).numerator <= 0n) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function pairInterpolate(first, second, ratio) {
  const interpolate = (left, right) => add(left, multiply(ratio, subtract(right, left)));
  return {
    coordinates: first.coordinates.map((value, axis) => interpolate(value, second.coordinates[axis])),
    firstFactors: first.firstFactors.map((value, axis) => interpolate(value, second.firstFactors[axis])),
    secondFactors: first.secondFactors.map((value, axis) => interpolate(value, second.secondFactors[axis]))
  };
}

function pairClip(polygon, normal, limit) {
  if (!polygon.length) return [];
  const clipped = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const previous = polygon[(index + polygon.length - 1) % polygon.length];
    const current = polygon[index];
    const previousDistance = subtract(dot(normal, previous.coordinates), limit);
    const currentDistance = subtract(dot(normal, current.coordinates), limit);
    const previousInside = previousDistance.numerator <= 0n;
    const currentInside = currentDistance.numerator <= 0n;
    if (previousInside !== currentInside) {
      const ratio = divide(previousDistance, subtract(previousDistance, currentDistance));
      clipped.push(pairInterpolate(previous, current, ratio));
    }
    if (currentInside) clipped.push(current);
  }
  return pairHull(clipped);
}

function pairDifferencePolygon(vertices) {
  return pairHull(vertices.flatMap(firstFactors => vertices.map(secondFactors => ({
    coordinates: firstFactors.map((coordinate, axis) => subtract(coordinate, secondFactors[axis])),
    firstFactors, secondFactors
  }))));
}

function pairCandidateNormal(prepared, candidate) {
  return prepared.axes.map(axis => exactCoefficient(candidate, axis));
}

function pairStrip(polygon, candidate, normal) {
  const halfWidth = exactError(candidate);
  const limit = multiply(fraction(2n), halfWidth);
  return pairClip(pairClip(polygon, normal, limit), normal.map(negate), limit);
}

function pairSharedSupport(polygon, objective) {
  if (!polygon.length) return null;
  return polygon.map(point => dot(objective, point.coordinates)).reduce((best, value) => compare(value, best) > 0 ? value : best);
}

function couplingNoiseRegion(firstWidth, secondWidth, noiseCoupling, sharedFraction) {
  const alpha = noiseCoupling === 'independent' ? fraction(0n) : sharedFraction;
  const sign = noiseCoupling === 'negative' ? fraction(-1n) : fraction(1n);
  const residual = subtract(fraction(1n), alpha);
  const generators = [
    [multiply(alpha, firstWidth), multiply(sign, multiply(alpha, secondWidth))],
    [multiply(residual, firstWidth), fraction(0n)],
    [fraction(0n), multiply(residual, secondWidth)]
  ];
  return coordinateHull(Array.from({ length: 8 }, (_unused, mask) => generators.reduce((point, generator, index) => {
    const signed = mask & (1 << index) ? generator : generator.map(negate);
    return point.map((coordinate, axis) => add(coordinate, signed[axis]));
  }, [fraction(0n), fraction(0n)])));
}

function pairedReadingRegion(prepared, firstCandidate, secondCandidate, noiseVertices) {
  if (prepared.base.status !== 'ready' || !prepared.vertices.length) return [];
  const firstNormal = pairCandidateNormal(prepared, firstCandidate);
  const secondNormal = pairCandidateNormal(prepared, secondCandidate);
  const projected = coordinateHull(prepared.vertices.map(vertex => [dot(firstNormal, vertex), dot(secondNormal, vertex)]));
  return coordinateHull(projected.flatMap(readings => noiseVertices.map(noise => [
    add(readings[0], noise[0]), add(readings[1], noise[1])
  ]))).map(point => ({ first: scalar(point[0]), second: scalar(point[1]) }));
}

function readingRegionViolations(readingRegion, readings) {
  if (!readingRegion.length) return [];
  const vertices = readingRegion.map(point => [fromExact(point.first.exact), fromExact(point.second.exact)]);
  return noiseRegionHalfPlanes(vertices).flatMap(({ normal, limit }) => {
    const readingProjection = dot(normal, readings);
    const excess = subtract(readingProjection, limit);
    return excess.numerator > 0n ? [{
      firstCoefficient: scalar(normal[0]), secondCoefficient: scalar(normal[1]),
      limit: scalar(limit), readingProjection: scalar(readingProjection), excess: scalar(excess)
    }] : [];
  });
}

function couplingReadoutFactorRegion(prepared, firstCandidate, secondCandidate, readings) {
  const firstNormal = pairCandidateNormal(prepared, firstCandidate);
  const secondNormal = pairCandidateNormal(prepared, secondCandidate);
  const firstWidth = exactError(firstCandidate);
  const secondWidth = exactError(secondCandidate);
  let vertices = prepared.vertices;
  for (const [normal, reading, halfWidth] of [[firstNormal, readings[0], firstWidth], [secondNormal, readings[1], secondWidth]]) {
    const lower = subtract(reading, halfWidth);
    const upper = add(reading, halfWidth);
    vertices = coordinateClip(coordinateClip(vertices, normal, upper), normal.map(negate), negate(lower));
    if (!vertices.length) return [];
  }
  return vertices;
}

function sharedFractionMismatch(prepared, firstCandidate, secondCandidate, readings, noiseCoupling, factors) {
  const sign = fraction(noiseCoupling === 'positive' ? 1n : -1n);
  const firstNoise = subtract(readings[0], dot(pairCandidateNormal(prepared, firstCandidate), factors));
  const secondNoise = subtract(readings[1], dot(pairCandidateNormal(prepared, secondCandidate), factors));
  return subtract(multiply(exactError(secondCandidate), firstNoise), multiply(multiply(sign, exactError(firstCandidate)), secondNoise));
}

function summarizeCouplingFractionRange(prepared, firstCandidate, secondCandidate, readings, noiseCoupling, factors) {
  if (!factors.length) return { status: 'infeasible', noiseCoupling, sharedFractionRange: null, witnesses: null, reason: 'no-compatible-fraction' };
  const mismatches = factors.map(point => ({ point, value: sharedFractionMismatch(prepared, firstCandidate, secondCandidate, readings, noiseCoupling, point) }));
  const minimum = mismatches.reduce((best, candidate) => compare(candidate.value, best.value) < 0 ? candidate : best);
  const maximum = mismatches.reduce((best, candidate) => compare(candidate.value, best.value) > 0 ? candidate : best);
  const containsZero = minimum.value.numerator <= 0n && maximum.value.numerator >= 0n;
  let endpoint = minimum.value.numerator > 0n ? minimum : maximum;
  let minimumAbsoluteMismatch = absFraction(endpoint.value);
  if (containsZero) {
    minimumAbsoluteMismatch = fraction(0n);
    if (minimum.value.numerator === 0n) endpoint = minimum;
    else if (maximum.value.numerator === 0n) endpoint = maximum;
    else {
      const firstNormal = pairCandidateNormal(prepared, firstCandidate);
      const secondNormal = pairCandidateNormal(prepared, secondCandidate);
      const sign = fraction(noiseCoupling === 'positive' ? 1n : -1n);
      const normal = firstNormal.map((value, axis) => subtract(multiply(multiply(sign, exactError(firstCandidate)), secondNormal[axis]), multiply(exactError(secondCandidate), value)));
      const readingOffset = subtract(multiply(exactError(secondCandidate), readings[0]), multiply(multiply(sign, exactError(firstCandidate)), readings[1]));
      const line = coordinateClip(coordinateClip(factors, normal, negate(readingOffset)), normal.map(negate), readingOffset);
      if (!line.length) throw new Error('共享比例零残差线未与声称可行的因子域相交。');
      endpoint = { point: line[0], value: fraction(0n) };
    }
  }
  const firstWidth = exactError(firstCandidate);
  const secondWidth = exactError(secondCandidate);
  let maximumFraction = fraction(1n);
  if (firstWidth.numerator !== 0n && secondWidth.numerator !== 0n) {
    const maximumMismatch = multiply(fraction(2n), multiply(firstWidth, secondWidth));
    maximumFraction = subtract(fraction(1n), divide(minimumAbsoluteMismatch, maximumMismatch));
  }
  if (compare(maximumFraction, fraction(0n)) < 0 || compare(maximumFraction, fraction(1n)) > 0) throw new Error('相容比例端点超出 [0,1]。');
  const witness = (factors, sharedFraction, maximize) => ({
    sharedFraction: scalar(sharedFraction),
    world: pairWorld(prepared, firstCandidate, secondCandidate, factors, maximize, readings.map(scalar), noiseCoupling, sharedFraction)
  });
  return {
    status: 'ready', noiseCoupling,
    sharedFractionRange: interval(fraction(0n), maximumFraction),
    witnesses: {
      minimum: witness(factors[0], fraction(0n), false),
      maximum: witness(endpoint.point, maximumFraction, true)
    }
  };
}

function pairWorld(prepared, firstCandidate, secondCandidate, factors, maximize, commonReadings, noiseCoupling, sharedFraction) {
  const assignments = prepared.rows.map(row => {
    const sign = row.group === 'A' ? 1 : prepared.model.target === 'difference' ? -1 : 0;
    const error = multiply(row.radius, fraction(BigInt(sign * (maximize ? 1 : -1))));
    return { row, error, actual: add(add(row.reported, error), dot(row.loadingValues, factors)) };
  });
  const mean = group => average(assignments.filter(entry => entry.row.group === group).map(entry => entry.actual));
  const meanA = mean('A');
  const meanB = mean('B');
  const targetValue = subtract(meanA, prepared.model.target === 'difference' ? meanB : decimal(prepared.model.baseModel.threshold));
  const readings = commonReadings.map(reading => structuredClone(reading));
  const readingNoises = [firstCandidate, secondCandidate].map((candidate, index) => {
    const projection = dot(pairCandidateNormal(prepared, candidate), factors);
    const noise = subtract(fromExact(commonReadings[index].exact), projection);
    if (compare(noise, negate(exactError(candidate))) < 0 || compare(noise, exactError(candidate)) > 0) throw new Error('构造的成对测量见证超出误差界。');
    return scalar(noise);
  });
  const firstHalfWidth = exactError(firstCandidate);
  const secondHalfWidth = exactError(secondCandidate);
  const firstNoise = fromExact(readingNoises[0].exact);
  const secondNoise = fromExact(readingNoises[1].exact);
  if (noiseCoupling === 'independent') {
    if (compare(firstNoise, negate(firstHalfWidth)) < 0 || compare(firstNoise, firstHalfWidth) > 0
      || compare(secondNoise, negate(secondHalfWidth)) < 0 || compare(secondNoise, secondHalfWidth) > 0) throw new Error('独立成对测量见证超出边际误差界。');
  } else if (!noiseInCouplingSet(firstNoise, secondNoise, firstHalfWidth, secondHalfWidth, noiseCoupling, sharedFraction)) {
    throw new Error('成对见证不满足联合噪声耦合。');
  }
  const result = {
    factorValues: Object.fromEntries(prepared.axes.map((axis, index) => [axis, asNumber(factors[index])])),
    exactFactorValues: Object.fromEntries(prepared.axes.map((axis, index) => [axis, exact(factors[index])])),
    rows: assignments.map(({ row, error, actual }) => ({ id: row.id, group: row.group, value: row.value, error: asNumber(error), exactError: exact(error), actual: asNumber(actual), exactActual: exact(actual) })),
    groupMeans: { A: asNumber(meanA), B: asNumber(meanB) },
    exactGroupMeans: { A: exact(meanA), B: exact(meanB) },
    targetValue: asNumber(targetValue),
    exactTargetValue: exact(targetValue),
    readings,
    readingNoises
  };
  result.noiseVector = structuredClone(readingNoises);
  return result;
}

function pairCoupling(polygon, firstCandidate, secondCandidate, firstNormal, secondNormal, noiseCoupling, sharedFraction) {
  if (noiseCoupling === 'independent') {
    return pairStrip(pairStrip(polygon, firstCandidate, firstNormal), secondCandidate, secondNormal);
  }
  const firstWidth = exactError(firstCandidate);
  const secondWidth = exactError(secondCandidate);
  if (firstWidth.numerator === 0n && secondWidth.numerator === 0n) {
    const firstEquality = pairClip(pairClip(polygon, firstNormal, fraction(0n)), firstNormal.map(negate), fraction(0n));
    return pairClip(pairClip(firstEquality, secondNormal, fraction(0n)), secondNormal.map(negate), fraction(0n));
  }
  if (firstWidth.numerator === 0n) {
    const firstEquality = pairClip(pairClip(polygon, firstNormal, fraction(0n)), firstNormal.map(negate), fraction(0n));
    const secondLimit = multiply(fraction(2n), secondWidth);
    return pairClip(pairClip(firstEquality, secondNormal, secondLimit), secondNormal.map(negate), secondLimit);
  }
  if (secondWidth.numerator === 0n) {
    const secondEquality = pairClip(pairClip(polygon, secondNormal, fraction(0n)), secondNormal.map(negate), fraction(0n));
    const firstLimit = multiply(fraction(2n), firstWidth);
    return pairClip(pairClip(secondEquality, firstNormal, firstLimit), firstNormal.map(negate), firstLimit);
  }
  if (sharedFraction.numerator === sharedFraction.denominator) {
    const sign = noiseCoupling === 'positive' ? fraction(1n) : fraction(-1n);
    const equalityNormal = firstNormal.map((coefficient, axis) => subtract(multiply(secondWidth, coefficient), multiply(multiply(sign, firstWidth), secondNormal[axis])));
    const equality = pairClip(pairClip(polygon, equalityNormal, fraction(0n)), equalityNormal.map(negate), fraction(0n));
    const firstStrip = pairClip(pairClip(equality, firstNormal, multiply(fraction(2n), firstWidth)), firstNormal.map(negate), multiply(fraction(2n), firstWidth));
    if (secondWidth.numerator === 0n) return pairClip(pairClip(firstStrip, secondNormal, fraction(0n)), secondNormal.map(negate), fraction(0n));
    return firstStrip;
  }
  const differenceNoise = couplingNoiseRegion(firstWidth, secondWidth, noiseCoupling, sharedFraction)
    .map(point => point.map(coordinate => multiply(fraction(2n), coordinate)));
  let result = polygon;
  for (let index = 0; index < differenceNoise.length; index += 1) {
    const start = differenceNoise[index];
    const end = differenceNoise[(index + 1) % differenceNoise.length];
    const edge = end.map((coordinate, axis) => subtract(coordinate, start[axis]));
    const normal = [edge[1], negate(edge[0])];
    const pulledNormal = firstNormal.map((coefficient, axis) => add(multiply(normal[0], coefficient), multiply(normal[1], secondNormal[axis])));
    result = pairClip(result, pulledNormal, dot(normal, start));
  }
  return result;
}

function noiseInCouplingSet(firstNoise, secondNoise, firstWidth, secondWidth, noiseCoupling, sharedFraction) {
  if (compare(firstNoise, negate(firstWidth)) < 0 || compare(firstNoise, firstWidth) > 0
    || compare(secondNoise, negate(secondWidth)) < 0 || compare(secondNoise, secondWidth) > 0) return false;
  if (firstWidth.numerator === 0n) return firstNoise.numerator === 0n;
  if (secondWidth.numerator === 0n) return secondNoise.numerator === 0n;
  const sign = noiseCoupling === 'positive' ? fraction(1n) : fraction(-1n);
  if (sharedFraction.numerator === sharedFraction.denominator) {
    return compare(multiply(firstNoise, secondWidth), multiply(sign, multiply(secondNoise, firstWidth))) === 0;
  }
  const vertices = couplingNoiseRegion(firstWidth, secondWidth, noiseCoupling, sharedFraction);
  return vertices.every((start, index) => {
    const end = vertices[(index + 1) % vertices.length];
    const edge = end.map((coordinate, axis) => subtract(coordinate, start[axis]));
    const normal = [edge[1], negate(edge[0])];
    return compare(dot(normal, [firstNoise, secondNoise]), dot(normal, start)) <= 0;
  });
}

function prepareProbePair(source, firstCandidateId, secondCandidateId, options) {
  const prepared = prepare(source);
  const normalizedOptions = options === undefined ? {} : options;
  recordKeys(normalizedOptions, [], ['noiseCoupling', 'sharedFraction'], '成对测量选项');
  const noiseCoupling = Object.hasOwn(normalizedOptions, 'noiseCoupling') ? normalizedOptions.noiseCoupling : 'independent';
  if (!['independent', 'positive', 'negative'].includes(noiseCoupling)) throw new TypeError('noiseCoupling 只能为 independent、positive 或 negative。');
  const sharedFractionNumber = Object.hasOwn(normalizedOptions, 'sharedFraction') ? finiteInput(normalizedOptions.sharedFraction, 'sharedFraction') : noiseCoupling === 'independent' ? 0 : 1;
  if (sharedFractionNumber < 0 || sharedFractionNumber > 1) throw new RangeError('sharedFraction 必须在 [0,1] 内。');
  if (noiseCoupling === 'independent' && sharedFractionNumber !== 0) throw new RangeError('independent 模式的 sharedFraction 只能为 0。');
  const sharedFraction = decimal(sharedFractionNumber);
  const firstId = textInput(firstCandidateId, '第一次候选 ID');
  const secondId = textInput(secondCandidateId, '第二次候选 ID');
  const firstCandidate = prepared.model.candidates.find(candidate => candidate.id === firstId);
  const secondCandidate = prepared.model.candidates.find(candidate => candidate.id === secondId);
  if (!firstCandidate) throw new TypeError('找不到第一次候选测量 ID。');
  if (!secondCandidate) throw new TypeError('找不到第二次候选测量 ID。');
  if (prepared.axes.length !== 2) throw new RangeError('成对测量只支持二维因子。');
  const candidates = [firstCandidate, secondCandidate].map(candidate => ({ ...structuredClone(candidate), exactError: exact(exactError(candidate)) }));
  const noiseVertices = couplingNoiseRegion(exactError(firstCandidate), exactError(secondCandidate), noiseCoupling, sharedFraction);
  const noiseRegion = noiseVertices.map(point => ({ first: scalar(point[0]), second: scalar(point[1]) }));
  const readingRegion = pairedReadingRegion(prepared, firstCandidate, secondCandidate, noiseVertices);
  return { prepared, firstCandidate, secondCandidate, noiseCoupling, sharedFraction, candidates, noiseVertices, noiseRegion, readingRegion };
}

export function evaluateProbePair(source, firstCandidateId, secondCandidateId, options = undefined) {
  const { prepared, firstCandidate, secondCandidate, noiseCoupling, sharedFraction, candidates, noiseRegion, readingRegion } = prepareProbePair(source, firstCandidateId, secondCandidateId, options);
  const includeCoupling = options !== undefined;
  if (prepared.base.status !== 'ready' || !prepared.vertices.length) {
    const result = {
      status: 'infeasible', model: prepared.model, target: prepared.model.target, firstCandidate: candidates[0], secondCandidate: candidates[1],
      baseWidth: null, firstOnlyWidth: null, secondOnlyWidth: null, pairWidth: null, firstReduction: null, secondReduction: null, baselineReduction: null,
      commonReadings: [], worldMin: null, worldMax: null
    };
    result.noiseRegion = noiseRegion;
    result.readingRegion = readingRegion;
    if (includeCoupling) { result.noiseCoupling = noiseCoupling; result.sharedFraction = scalar(sharedFraction); }
    return result;
  }
  const difference = pairDifferencePolygon(prepared.vertices);
  const firstNormal = pairCandidateNormal(prepared, firstCandidate);
  const secondNormal = pairCandidateNormal(prepared, secondCandidate);
  const firstOnly = pairStrip(difference, firstCandidate, firstNormal);
  const secondOnly = pairStrip(difference, secondCandidate, secondNormal);
  const pair = pairCoupling(difference, firstCandidate, secondCandidate, firstNormal, secondNormal, noiseCoupling, sharedFraction);
  const baseShared = pairSharedSupport(difference, prepared.objective);
  const firstShared = pairSharedSupport(firstOnly, prepared.objective);
  const secondShared = pairSharedSupport(secondOnly, prepared.objective);
  const pairShared = pairSharedSupport(pair, prepared.objective);
  const totalWidth = shared => scalar(add(multiply(fraction(2n), prepared.radius), shared));
  const baseWidth = totalWidth(baseShared);
  const firstOnlyWidth = totalWidth(firstShared);
  const secondOnlyWidth = totalWidth(secondShared);
  const pairWidth = totalWidth(pairShared);
  const maximum = pair.reduce((best, point) => compare(dot(prepared.objective, point.coordinates), dot(prepared.objective, best.coordinates)) > 0 ? point : best);
  const commonReadings = [firstCandidate, secondCandidate].map((candidate, index) => {
    const normal = index === 0 ? firstNormal : secondNormal;
    const firstProjection = dot(normal, maximum.firstFactors);
    const secondProjection = dot(normal, maximum.secondFactors);
    return scalar(divide(add(firstProjection, secondProjection), fraction(2n)));
  });
  const worldMin = pairWorld(prepared, firstCandidate, secondCandidate, maximum.secondFactors, false, commonReadings, noiseCoupling, sharedFraction);
  const worldMax = pairWorld(prepared, firstCandidate, secondCandidate, maximum.firstFactors, true, commonReadings, noiseCoupling, sharedFraction);
  const expectedMin = subtract(add(prepared.constant, dot(prepared.objective, maximum.secondFactors)), prepared.radius);
  const expectedMax = add(add(prepared.constant, dot(prepared.objective, maximum.firstFactors)), prepared.radius);
  if (compare(fromExact(worldMin.exactTargetValue), expectedMin) !== 0 || compare(fromExact(worldMax.exactTargetValue), expectedMax) !== 0) throw new Error('成对见证未达到精确目标区间端点：' + JSON.stringify({ actualMin: worldMin.exactTargetValue, expectedMin: exact(expectedMin), actualMax: worldMax.exactTargetValue, expectedMax: exact(expectedMax), worldMinFactors: worldMin.exactFactorValues, worldMaxFactors: worldMax.exactFactorValues, objective: prepared.objective.map(exact), shared: exact(pairShared), constant: exact(prepared.constant), radius: exact(prepared.radius) }));
  const result = {
    status: 'ready', model: prepared.model, target: prepared.model.target, firstCandidate: candidates[0], secondCandidate: candidates[1],
    baseWidth, firstOnlyWidth, secondOnlyWidth, pairWidth,
    firstReduction: scalar(subtract(fromExact(firstOnlyWidth.exact), fromExact(pairWidth.exact))),
    secondReduction: scalar(subtract(fromExact(secondOnlyWidth.exact), fromExact(pairWidth.exact))),
    baselineReduction: scalar(subtract(fromExact(baseWidth.exact), fromExact(pairWidth.exact))),
    commonReadings, worldMin, worldMax
  };
  result.noiseRegion = noiseRegion;
  result.readingRegion = readingRegion;
  if (includeCoupling) { result.noiseCoupling = noiseCoupling; result.sharedFraction = scalar(sharedFraction); }
  return result;
}

function noiseRegionHalfPlanes(vertices) {
  if (vertices.length === 1) {
    return [
      { normal: [fraction(1n), fraction(0n)], limit: vertices[0][0] },
      { normal: [fraction(-1n), fraction(0n)], limit: negate(vertices[0][0]) },
      { normal: [fraction(0n), fraction(1n)], limit: vertices[0][1] },
      { normal: [fraction(0n), fraction(-1n)], limit: negate(vertices[0][1]) }
    ];
  }
  if (vertices.length === 2) {
    const [start, end] = vertices;
    const edge = end.map((coordinate, axis) => subtract(coordinate, start[axis]));
    const normal = [edge[1], negate(edge[0])];
    const lineLimit = dot(normal, start);
    return [
      { normal, limit: lineLimit },
      { normal: normal.map(negate), limit: negate(lineLimit) },
      { normal: edge, limit: dot(edge, end) },
      { normal: edge.map(negate), limit: negate(dot(edge, start)) }
    ];
  }
  return vertices.map((start, index) => {
    const end = vertices[(index + 1) % vertices.length];
    const edge = end.map((coordinate, axis) => subtract(coordinate, start[axis]));
    const normal = [edge[1], negate(edge[0])];
    return { normal, limit: dot(normal, start) };
  });
}

export function conditionProbePair(source, firstCandidateId, secondCandidateId, firstReading, secondReading, options = undefined) {
  const { prepared, firstCandidate, secondCandidate, noiseCoupling, sharedFraction, candidates, noiseVertices, noiseRegion, readingRegion } = prepareProbePair(source, firstCandidateId, secondCandidateId, options);
  const readings = [readReading(firstReading), readReading(secondReading)];
  const commonReadings = readings.map(scalar);
  const result = {
    status: 'infeasible', model: prepared.model, target: prepared.model.target,
    firstCandidate: candidates[0], secondCandidate: candidates[1], noiseCoupling, sharedFraction: scalar(sharedFraction),
    noiseRegion, readingRegion, commonReadings, factorRegion: [], interval: null, width: null, worldMin: null, worldMax: null,
    infeasibilityCause: 'base-model-infeasible', readingViolations: []
  };
  if (prepared.base.status !== 'ready' || !prepared.vertices.length) return result;
  const firstNormal = pairCandidateNormal(prepared, firstCandidate);
  const secondNormal = pairCandidateNormal(prepared, secondCandidate);
  let vertices = prepared.vertices;
  for (const { normal, limit } of noiseRegionHalfPlanes(noiseVertices)) {
    const pulledNormal = firstNormal.map((coefficient, axis) => negate(add(multiply(normal[0], coefficient), multiply(normal[1], secondNormal[axis]))));
    vertices = coordinateClip(vertices, pulledNormal, subtract(limit, dot(normal, readings)));
    if (!vertices.length) {
      result.infeasibilityCause = 'readings-outside-joint-domain';
      result.readingViolations = readingRegionViolations(readingRegion, readings);
      return result;
    }
  }
  const minimum = vertices.reduce((best, vertex) => compare(dot(prepared.objective, vertex), dot(prepared.objective, best)) < 0 ? vertex : best);
  const maximum = vertices.reduce((best, vertex) => compare(dot(prepared.objective, vertex), dot(prepared.objective, best)) > 0 ? vertex : best);
  const range = sliceInterval(prepared, { min: { target: dot(prepared.objective, minimum) }, max: { target: dot(prepared.objective, maximum) } });
  result.status = 'ready';
  result.factorRegion = vertices.map(vertex => ({
    values: Object.fromEntries(prepared.axes.map((axis, index) => [axis, asNumber(vertex[index])])),
    exactValues: Object.fromEntries(prepared.axes.map((axis, index) => [axis, exact(vertex[index])]))
  }));
  result.interval = range;
  result.width = scalar(intervalWidth(range));
  result.infeasibilityCause = null;
  result.readingViolations = [];
  result.worldMin = pairWorld(prepared, firstCandidate, secondCandidate, minimum, false, commonReadings, noiseCoupling, sharedFraction);
  result.worldMax = pairWorld(prepared, firstCandidate, secondCandidate, maximum, true, commonReadings, noiseCoupling, sharedFraction);
  return result;
}

export function analyzePairCouplingCompatibility(source, firstCandidateId, secondCandidateId, firstReading, secondReading) {
  const { prepared, firstCandidate, secondCandidate, candidates } = prepareProbePair(source, firstCandidateId, secondCandidateId, undefined);
  const readings = [readReading(firstReading), readReading(secondReading)];
  const commonReadings = readings.map(scalar);
  if (prepared.base.status !== 'ready' || !prepared.vertices.length) {
    const impossible = noiseCoupling => ({ status: 'infeasible', noiseCoupling, sharedFractionRange: null, witnesses: null, reason: 'base-model-infeasible' });
    return {
      status: 'infeasible', model: prepared.model, target: prepared.model.target,
      firstCandidate: candidates[0], secondCandidate: candidates[1], commonReadings,
      positive: impossible('positive'), negative: impossible('negative')
    };
  }
  const branch = noiseCoupling => summarizeCouplingFractionRange(
    prepared, firstCandidate, secondCandidate, readings, noiseCoupling,
    couplingReadoutFactorRegion(prepared, firstCandidate, secondCandidate, readings)
  );
  return {
    status: 'ready', model: prepared.model, target: prepared.model.target,
    firstCandidate: candidates[0], secondCandidate: candidates[1], commonReadings,
    positive: branch('positive'), negative: branch('negative')
  };
}
