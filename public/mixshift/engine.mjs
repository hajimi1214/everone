export const MAX_STRATA = 6;
export const MAX_TOTAL = 200;
export const MAX_FEASIBLE = 1000000;

function integer(value, name, minimum = 0, maximum = Infinity) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new TypeError(name + '必须是范围内的安全整数。');
  return value;
}

function gcd(first, second) {
  let left = first < 0n ? -first : first;
  let right = second < 0n ? -second : second;
  while (right) [left, right] = [right, left % right];
  return left || 1n;
}

function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new TypeError('分母不能为零。');
  if (denominator < 0n) [numerator, denominator] = [-numerator, -denominator];
  const divisor = gcd(numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function compare(first, second) { const difference = first.numerator * second.denominator - second.numerator * first.denominator; return difference < 0n ? -1 : difference > 0n ? 1 : 0; }
function asNumber(value) { return Number(value.numerator) / Number(value.denominator); }

function checkRate(rate, label) {
  if (rate === null || typeof rate !== 'object' || Array.isArray(rate)) throw new TypeError(label + '必须是成功数和总数。');
  const success = integer(rate.success, label + '成功数', 0);
  const total = integer(rate.total, label + '总数', 1);
  if (success > total) throw new RangeError(label + '成功数不能超过总数。');
  return { success, total };
}

function validateModel(source) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new TypeError('模型必须是对象。');
  const total = integer(source.total, '总人数', 1, MAX_TOTAL);
  if (!Array.isArray(source.strata) || source.strata.length < 2 || source.strata.length > MAX_STRATA) throw new RangeError('分层数量必须为 2–' + MAX_STRATA + '。');
  const ids = new Set();
  const strata = source.strata.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('第 ' + (index + 1) + ' 层必须是对象。');
    if (typeof entry.id !== 'string' || entry.id.length === 0 || entry.id.length > 100 || ids.has(entry.id)) throw new TypeError('分层 ID 必须非空、长度至多 100 且唯一。');
    ids.add(entry.id);
    if (typeof entry.label !== 'string' || entry.label.trim().length === 0 || entry.label.length > 80) throw new TypeError('分层名称须非空且至多 80 字符。');
    const a = checkRate(entry.a, 'A 在第 ' + (index + 1) + ' 层');
    const b = checkRate(entry.b, 'B 在第 ' + (index + 1) + ' 层');
    const min = integer(entry.min, '第 ' + (index + 1) + ' 层下限', 0, total);
    const max = integer(entry.max, '第 ' + (index + 1) + ' 层上限', min, total);
    const current = integer(entry.current, '第 ' + (index + 1) + ' 层当前权重', min, max);
    return { id: entry.id, label: entry.label, a, b, min, max, current };
  });
  if (strata.reduce((sum, entry) => sum + entry.current, 0) !== total) throw new RangeError('当前分层权重必须恰好合计总人数。');
  if (strata.reduce((sum, entry) => sum + entry.min, 0) > total || strata.reduce((sum, entry) => sum + entry.max, 0) < total) throw new RangeError('分层上下限无法组成总人数。');
  return { total, strata };
}

function countFeasible(model) {
  const { total, strata } = model;
  const memo = new Map();
  function count(index, remaining) {
    const key = index + ':' + remaining;
    if (memo.has(key)) return memo.get(key);
    if (index === strata.length - 1) {
      const result = remaining >= strata[index].min && remaining <= strata[index].max ? 1 : 0;
      memo.set(key, result); return result;
    }
    let result = 0;
    const restMin = strata.slice(index + 1).reduce((sum, entry) => sum + entry.min, 0);
    const restMax = strata.slice(index + 1).reduce((sum, entry) => sum + entry.max, 0);
    const low = Math.max(strata[index].min, remaining - restMax);
    const high = Math.min(strata[index].max, remaining - restMin);
    for (let value = low; value <= high; value += 1) {
      result += count(index + 1, remaining - value);
      if (result > MAX_FEASIBLE) { memo.set(key, MAX_FEASIBLE + 1); return MAX_FEASIBLE + 1; }
    }
    memo.set(key, result); return result;
  }
  return count(0, total);
}

function scoreFor(coefficients, denominator, weights) {
  return { numerator: coefficients.reduce((sum, coefficient, index) => sum + coefficient * BigInt(weights[index]), 0n), denominator };
}

function ratesFor(strata, weights) {
  let aNumerator = 0; let bNumerator = 0;
  strata.forEach((entry, index) => { aNumerator += weights[index] * entry.a.success / entry.a.total; bNumerator += weights[index] * entry.b.success / entry.b.total; });
  return { a: aNumerator / weights.reduce((sum, value) => sum + value, 0), b: bNumerator / weights.reduce((sum, value) => sum + value, 0) };
}

function distance(first, second) { return first.reduce((sum, value, index) => sum + Math.abs(value - second[index]), 0) / 2; }
function lexicalBefore(first, second) {
  if (second === null) return true;
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return first[index] < second[index];
  }
  return false;
}

function witness(strata, total, weights, score) {
  const rates = ratesFor(strata, weights);
  const exact = fraction(score.numerator, score.denominator * BigInt(total));
  return { weights: [...weights], aRate: rates.a, bRate: rates.b, difference: asNumber(exact), exactDifference: { numerator: String(exact.numerator), denominator: String(exact.denominator) } };
}

export function validateMix(source) {
  const model = validateModel(source);
  if (countFeasible(model) > MAX_FEASIBLE) throw new RangeError('可行权重组合超过 ' + MAX_FEASIBLE + ' 个，请收紧分层上下限。');
  return model;
}

export function analyzeMix(source) {
  const model = validateModel(source);
  const feasibleCount = countFeasible(model);
  if (feasibleCount > MAX_FEASIBLE) throw new RangeError('可行权重组合超过 ' + MAX_FEASIBLE + ' 个，请收紧分层上下限。');
  const delta = model.strata.map(entry => fraction(BigInt(entry.a.success) * BigInt(entry.b.total) - BigInt(entry.b.success) * BigInt(entry.a.total), BigInt(entry.a.total) * BigInt(entry.b.total)));
  const denominator = delta.reduce((common, value) => common / gcd(common, value.denominator) * value.denominator, 1n);
  const coefficients = delta.map(value => value.numerator * (denominator / value.denominator));
  const baselineScore = scoreFor(coefficients, denominator, model.strata.map(entry => entry.current));
  let minimum = null; let maximum = null; let opposite = null; let tie = null;
  function consider(weights) {
    const score = scoreFor(coefficients, denominator, weights);
    const candidate = { weights, score };
    if (!minimum || compare(score, minimum.score) < 0 || (compare(score, minimum.score) === 0 && lexicalBefore(weights, minimum.weights))) minimum = candidate;
    if (!maximum || compare(score, maximum.score) > 0 || (compare(score, maximum.score) === 0 && lexicalBefore(weights, maximum.weights))) maximum = candidate;
    const direction = compare(baselineScore, fraction(0n));
    const moved = distance(model.strata.map(entry => entry.current), weights);
    if (score.numerator === 0n && (!tie || moved < tie.moved || (moved === tie.moved && lexicalBefore(weights, tie.weights)))) tie = { ...candidate, moved };
    const reverses = direction > 0 ? compare(score, fraction(0n)) < 0 : direction < 0 ? compare(score, fraction(0n)) > 0 : false;
    if (reverses) {
      if (!opposite || moved < opposite.moved || (moved === opposite.moved
        && (compare(score, opposite.score) < 0 || (compare(score, opposite.score) === 0 && lexicalBefore(weights, opposite.weights))))) opposite = { ...candidate, moved };
    }
  }
  const weights = Array(model.strata.length).fill(0);
  function enumerate(index, remaining) {
    if (index === model.strata.length - 1) { if (remaining >= model.strata[index].min && remaining <= model.strata[index].max) { weights[index] = remaining; consider([...weights]); } return; }
    const restMin = model.strata.slice(index + 1).reduce((sum, entry) => sum + entry.min, 0);
    const restMax = model.strata.slice(index + 1).reduce((sum, entry) => sum + entry.max, 0);
    const low = Math.max(model.strata[index].min, remaining - restMax);
    const high = Math.min(model.strata[index].max, remaining - restMin);
    for (let value = low; value <= high; value += 1) { weights[index] = value; enumerate(index + 1, remaining - value); }
  }
  enumerate(0, model.total);
  const baseline = witness(model.strata, model.total, model.strata.map(entry => entry.current), baselineScore);
  const zero = compare(baselineScore, fraction(0n)) === 0;
  return {
    model,
    strata: model.strata.map((entry, index) => ({ id: entry.id, label: entry.label, a: entry.a, b: entry.b, rateDifference: asNumber(delta[index]), exactRateDifference: { numerator: String(delta[index].numerator), denominator: String(delta[index].denominator) } })),
    feasibleCount,
    baseline,
    minimum: witness(model.strata, model.total, minimum.weights, minimum.score),
    maximum: witness(model.strata, model.total, maximum.weights, maximum.score),
    opposite: opposite ? { found: true, ...witness(model.strata, model.total, opposite.weights, opposite.score), moved: opposite.moved } : { found: false, moved: null },
    tie: tie ? { found: true, ...witness(model.strata, model.total, tie.weights, tie.score), moved: tie.moved } : { found: false, moved: null },
    baselineDirection: zero ? 'equal' : compare(baselineScore, fraction(0n)) > 0 ? 'a' : 'b'
  };
}
