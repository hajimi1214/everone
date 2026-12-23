const DEGREES_TO_RADIANS = Math.PI / 180;
const MINIMUM_RESULTANT = 1e-12;

export function normalizeDegrees(degrees) {
  if (!Number.isFinite(degrees)) {
    throw new RangeError('角度必须是有限数字。');
  }
  const remainder = degrees % 360;
  const normalized = remainder < 0 ? remainder + 360 : remainder;
  return normalized === 0 || normalized === 360 ? 0 : normalized;
}

export function circularDifference(to, from) {
  const difference = normalizeDegrees(to) - normalizeDegrees(from);
  if (difference < -180) return difference + 360;
  if (difference >= 180) return difference - 360;
  return difference === 0 ? 0 : difference;
}

export function summarizeDirections(directions) {
  if (!Array.isArray(directions)) {
    throw new TypeError('方向必须是角度数组。');
  }
  if (directions.length === 0) {
    throw new RangeError('方向数组不能为空。');
  }
  let sineSum = 0;
  let cosineSum = 0;
  for (const degrees of directions) {
    const radians = normalizeDegrees(degrees) * DEGREES_TO_RADIANS;
    sineSum += Math.sin(radians);
    cosineSum += Math.cos(radians);
  }
  const count = directions.length;
  const resultantLength = Math.min(1, Math.hypot(sineSum / count, cosineSum / count));
  const meanDegrees = resultantLength < MINIMUM_RESULTANT ? null
    : normalizeDegrees(Math.atan2(sineSum, cosineSum) / DEGREES_TO_RADIANS);
  return { count, meanDegrees, resultantLength };
}

export function bearingPoint(degrees, radius = 1) {
  const radians = normalizeDegrees(degrees) * DEGREES_TO_RADIANS;
  if (!Number.isFinite(radius) || radius < 0) {
    throw new RangeError('半径必须是非负有限数字。');
  }
  if (radius === 0) return { x: 0, y: 0 };
  return { x: radius * Math.sin(radians), y: -radius * Math.cos(radians) };
}
