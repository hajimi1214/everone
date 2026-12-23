export const DAYS_PER_JULIAN_YEAR = 365.25;
export const ARCSECONDS_PER_RADIAN = 180 * 60 * 60 / Math.PI;

function validateGeometry({ inclinationDeg, radiusLy, distanceLy, segments }) {
  if (!Number.isFinite(inclinationDeg) || inclinationDeg < 0 || inclinationDeg > 90) {
    throw new RangeError('视线倾角必须在 0 到 90 度之间。');
  }
  if (!Number.isFinite(radiusLy) || radiusLy <= 0 || radiusLy > 5) {
    throw new RangeError('虚构尘环半径必须大于 0，且不超过 5 光年。');
  }
  if (!Number.isFinite(distanceLy) || distanceLy <= radiusLy || distanceLy > 1_000_000_000) {
    throw new RangeError('远方观察者距离必须大于尘环半径，且不超过十亿光年。');
  }
  if (!Number.isInteger(segments) || segments < 4 || segments > 512) {
    throw new RangeError('环段数必须在 4 到 512 之间。');
  }
}

export function echoPoint({ inclinationDeg, phaseRad, radiusLy = 0.5, distanceLy = 168_000 } = {}) {
  if (!Number.isFinite(inclinationDeg) || inclinationDeg < 0 || inclinationDeg > 90) {
    throw new RangeError('视线倾角必须在 0 到 90 度之间。');
  }
  if (!Number.isFinite(phaseRad) || !Number.isFinite(radiusLy) || radiusLy <= 0 || radiusLy > 5
    || !Number.isFinite(distanceLy) || distanceLy <= radiusLy || distanceLy > 1_000_000_000) {
    throw new RangeError('环上位置、半径与观察距离须为有效有限值。');
  }
  const inclinationRad = inclinationDeg * Math.PI / 180;
  const cosinePhase = Math.cos(phaseRad);
  const sinePhase = Math.sin(phaseRad);
  const sineInclination = Math.sin(inclinationRad);
  const cosineInclination = Math.cos(inclinationRad);
  const towardObserver = sineInclination * sinePhase;
  const alongLineOfSight = distanceLy - radiusLy * towardObserver;
  const transverseLy = Math.hypot(radiusLy * cosinePhase, radiusLy * sinePhase * cosineInclination);
  const pathLy = Math.hypot(alongLineOfSight, transverseLy);
  const oneMinusSineInclination = Math.cos(inclinationRad) ** 2 / (1 + sineInclination);
  const phaseOffset = Math.atan2(sinePhase, cosinePhase) - Math.PI / 2;
  const oneMinusSinePhase = 2 * Math.sin(phaseOffset / 2) ** 2;
  const relativePathLy = inclinationDeg === 90 && phaseOffset === 0 ? 0
    : radiusLy * (oneMinusSineInclination + sineInclination * oneMinusSinePhase)
      + transverseLy ** 2 / (pathLy + alongLineOfSight);
  return {
    phaseRad,
    xLy: radiusLy * cosinePhase,
    yLy: radiusLy * sinePhase,
    zLy: 0,
    projectedXLy: radiusLy * cosinePhase,
    projectedYLy: radiusLy * sinePhase * Math.cos(inclinationRad),
    xArcsec: radiusLy * cosinePhase / distanceLy * ARCSECONDS_PER_RADIAN,
    yArcsec: radiusLy * sinePhase * Math.cos(inclinationRad) / distanceLy * ARCSECONDS_PER_RADIAN,
    pathLy,
    arrivalDelayDays: relativePathLy * DAYS_PER_JULIAN_YEAR
  };
}

export function simulateRing({ inclinationDeg = 0, radiusLy = 0.5, distanceLy = 168_000, segments = 96 } = {}) {
  validateGeometry({ inclinationDeg, radiusLy, distanceLy, segments });
  const points = Array.from({ length: segments }, (_unused, index) => echoPoint({
    inclinationDeg, radiusLy, distanceLy, phaseRad: index * Math.PI * 2 / segments
  }));
  const arrivalDelays = points.map(point => point.arrivalDelayDays);
  const earliestDays = Math.min(...arrivalDelays);
  const latestDays = Math.max(...arrivalDelays);
  return { inclinationDeg, radiusLy, distanceLy, segments, daysPerYear: DAYS_PER_JULIAN_YEAR,
    points, arrival: { earliestDays, latestDays, spanDays: latestDays - earliestDays } };
}

export function arrivalWindow(point, observerElapsedDays, flashDurationDays = 1) {
  if (!point || !Number.isFinite(point.arrivalDelayDays)
    || !Number.isFinite(observerElapsedDays) || !Number.isFinite(flashDurationDays)
    || flashDurationDays < 0 || flashDurationDays > 30) {
    throw new RangeError('到达时刻与闪光宽度必须是有效有限天数。');
  }
  return observerElapsedDays >= point.arrivalDelayDays
    && observerElapsedDays < point.arrivalDelayDays + flashDurationDays;
}

export function apparentSpeedWitness({ inclinationDeg = 60, radiusLy = 0.5, distanceLy = 168_000,
  firstPhaseRad = Math.PI / 2, secondPhaseRad = Math.PI / 3 } = {}) {
  const first = echoPoint({ inclinationDeg, radiusLy, distanceLy, phaseRad: firstPhaseRad });
  const second = echoPoint({ inclinationDeg, radiusLy, distanceLy, phaseRad: secondPhaseRad });
  const arrivalDifferenceDays = Math.abs(first.arrivalDelayDays - second.arrivalDelayDays);
  const projectedDistanceLy = Math.hypot(first.projectedXLy - second.projectedXLy,
    first.projectedYLy - second.projectedYLy);
  const angularDistanceArcsec = projectedDistanceLy / distanceLy * ARCSECONDS_PER_RADIAN;
  return {
    first, second, arrivalDifferenceDays, projectedDistanceLy, angularDistanceArcsec,
    apparentSpeedC: arrivalDifferenceDays === 0 ? null
      : projectedDistanceLy / (arrivalDifferenceDays / DAYS_PER_JULIAN_YEAR)
  };
}
