import { modelUpDerivative } from './daylight-extrema.mjs';
import { sunPosition } from '../../public/engine/solar.mjs';

const radians = Math.PI / 180;
const gammaRate = 2 * Math.PI / (365 * 24);
const defaultToleranceSeconds = 0.0001;
const defaultMaxNodes = 100_000;
const derivativeRoundoffPad = 1e-14;
const curvatureRoundoffPad = 1e-13;
const method = 'Research only: adaptive F-prime isolation using a latitude-dependent global F-triple-prime coefficient envelope and local F-double-prime bounds; floating-point bounds are not interval-certified and do not prove completeness.';

function dayOfYear(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return monthLengths.slice(0, month - 1).reduce((sum, length) => sum + length, day);
}

function solarTerms(site, hour) {
  const gamma = 2 * Math.PI / 365 * (dayOfYear(site.date) - 1 + (hour - 12) / 24);
  const equationOfTime = 229.18 * (
    0.000075
    + 0.001868 * Math.cos(gamma)
    - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma)
    - 0.040849 * Math.sin(2 * gamma)
  );
  const equationDerivative = 229.18 * (
    -0.001868 * Math.sin(gamma)
    - 0.032077 * Math.cos(gamma)
    + 0.029230 * Math.sin(2 * gamma)
    - 0.081698 * Math.cos(2 * gamma)
  );
  const equationSecondDerivative = 229.18 * (
    -0.001868 * Math.cos(gamma)
    + 0.032077 * Math.sin(gamma)
    + 0.058460 * Math.cos(2 * gamma)
    + 0.163396 * Math.sin(2 * gamma)
  );
  const declination = (
    0.006918
    - 0.399912 * Math.cos(gamma)
    + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma)
    + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma)
    + 0.00148 * Math.sin(3 * gamma)
  );
  const declinationDerivative = (
    0.399912 * Math.sin(gamma)
    + 0.070257 * Math.cos(gamma)
    + 0.013516 * Math.sin(2 * gamma)
    + 0.001814 * Math.cos(2 * gamma)
    + 0.008091 * Math.sin(3 * gamma)
    + 0.004440 * Math.cos(3 * gamma)
  ) * gammaRate;
  const declinationSecondDerivative = (
    0.399912 * Math.cos(gamma)
    - 0.070257 * Math.sin(gamma)
    + 0.027032 * Math.cos(2 * gamma)
    - 0.003628 * Math.sin(2 * gamma)
    + 0.024273 * Math.cos(3 * gamma)
    - 0.013320 * Math.sin(3 * gamma)
  ) * gammaRate * gammaRate;
  const hourAngle = ((hour * 60 + equationOfTime + 4 * site.longitude - 60 * site.utcOffset) / 4 - 180) * radians;
  const hourAngleDerivative = Math.PI / 720 * (60 + equationDerivative * gammaRate);
  const hourAngleSecondDerivative = Math.PI / 720 * equationSecondDerivative * gammaRate * gammaRate;
  return {
    declination,
    declinationDerivative,
    declinationSecondDerivative,
    hourAngle,
    hourAngleDerivative,
    hourAngleSecondDerivative
  };
}

export function modelUpSecondDerivative(site, hour) {
  sunPosition(site, hour);
  const {
    declination,
    declinationDerivative,
    declinationSecondDerivative,
    hourAngle,
    hourAngleDerivative,
    hourAngleSecondDerivative
  } = solarTerms(site, hour);
  const latitude = site.latitude * radians;
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const sinDeclination = Math.sin(declination);
  const cosDeclination = Math.cos(declination);
  const sinHourAngle = Math.sin(hourAngle);
  const cosHourAngle = Math.cos(hourAngle);
  const projection = sinLatitude * cosDeclination - cosLatitude * sinDeclination * cosHourAngle;
  const projectionDerivative = -sinLatitude * sinDeclination * declinationDerivative
    - cosLatitude * cosDeclination * declinationDerivative * cosHourAngle
    + cosLatitude * sinDeclination * sinHourAngle * hourAngleDerivative;
  return declinationSecondDerivative * projection
    + declinationDerivative * projectionDerivative
    + cosLatitude * sinDeclination * declinationDerivative * sinHourAngle * hourAngleDerivative
    - cosLatitude * cosDeclination * cosHourAngle * hourAngleDerivative * hourAngleDerivative
    - cosLatitude * cosDeclination * sinHourAngle * hourAngleSecondDerivative;
}

function coefficientEnvelope(latitude) {
  const declinationMagnitude = 0.006918 + 0.399912 + 0.070257 + 0.006758 + 0.000907 + 0.002697 + 0.00148;
  const declinationSineBound = Math.sin(declinationMagnitude);
  const declinationFirstBound = (0.399912 + 0.070257 + 0.013516 + 0.001814 + 0.008091 + 0.004440) * gammaRate;
  const declinationSecondBound = (0.399912 + 0.070257 + 0.027032 + 0.003628 + 0.024273 + 0.013320) * gammaRate * gammaRate;
  const declinationThirdBound = (0.399912 + 0.070257 + 0.054064 + 0.007256 + 0.072819 + 0.039960) * gammaRate ** 3;
  const equationFirstGammaBound = 229.18 * (0.001868 + 0.032077 + 0.029230 + 0.081698);
  const equationSecondGammaBound = 229.18 * (0.001868 + 0.032077 + 0.058460 + 0.163396);
  const equationThirdGammaBound = 229.18 * (0.001868 + 0.032077 + 0.116920 + 0.326792);
  const hourAngleFirstBound = Math.PI / 720 * (60 + equationFirstGammaBound * gammaRate);
  const hourAngleSecondBound = Math.PI / 720 * equationSecondGammaBound * gammaRate * gammaRate;
  const hourAngleThirdBound = Math.PI / 720 * equationThirdGammaBound * gammaRate ** 3;
  const cosLatitude = Math.abs(Math.cos(latitude * radians));
  const projectionDerivativeBound = declinationFirstBound + cosLatitude * declinationSineBound * hourAngleFirstBound;
  const projectionSecondDerivativeBound = declinationFirstBound ** 2 + declinationSecondBound
    + cosLatitude * (2 * declinationFirstBound * hourAngleFirstBound
      + declinationSineBound * (hourAngleFirstBound ** 2 + hourAngleSecondBound));
  const firstProductThirdBound = declinationFirstBound ** 2 * hourAngleFirstBound
    + declinationSineBound * declinationSecondBound * hourAngleFirstBound
    + declinationSineBound * declinationFirstBound * hourAngleFirstBound ** 2
    + declinationSineBound * declinationFirstBound * hourAngleSecondBound;
  const secondProductThirdBound = declinationSineBound * declinationFirstBound * hourAngleFirstBound ** 2
    + hourAngleFirstBound ** 3 + 2 * hourAngleFirstBound * hourAngleSecondBound;
  const thirdProductThirdBound = declinationSineBound * declinationFirstBound * hourAngleSecondBound
    + hourAngleFirstBound * hourAngleSecondBound + hourAngleThirdBound;
  const thirdDerivativeBound = declinationThirdBound
    + 2 * declinationSecondBound * projectionDerivativeBound
    + declinationFirstBound * projectionSecondDerivativeBound
    + cosLatitude * (firstProductThirdBound + secondProductThirdBound + thirdProductThirdBound);
  return { thirdDerivativeBound, cosLatitude };
}

export function modelUpThirdDerivativeBound(latitude) {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new RangeError('latitude must be finite and between -90 and 90 degrees');
  }
  return coefficientEnvelope(latitude).thirdDerivativeBound;
}

function bisectDerivative(site, lower, upper, lowerDerivative, toleranceSeconds) {
  if (lowerDerivative === 0) return { root: { lower, upper: lower, hour: lower }, evaluations: 0 };
  let low = lower;
  let high = upper;
  let lowValue = lowerDerivative;
  let evaluations = 0;
  while ((high - low) * 3600 > toleranceSeconds) {
    const middle = (low + high) / 2;
    const middleValue = modelUpDerivative(site, middle);
    evaluations += 1;
    if (middleValue === 0) return { root: { lower: middle, upper: middle, hour: middle }, evaluations };
    if (Math.sign(middleValue) === Math.sign(lowValue)) {
      low = middle;
      lowValue = middleValue;
    } else high = middle;
  }
  return { root: { lower: low, upper: high, hour: (low + high) / 2 }, evaluations };
}

function mergeWindows(windows, toleranceSeconds) {
  const merged = [];
  for (const window of windows.sort((left, right) => left.lower - right.lower)) {
    const previous = merged.at(-1);
    if (previous && (window.lower - previous.upper) * 3600 <= toleranceSeconds) {
      previous.upper = Math.max(previous.upper, window.upper);
      previous.lowerDerivative = previous.lowerDerivative ?? window.lowerDerivative;
      previous.upperDerivative = window.upperDerivative;
      previous.reason = previous.reason ?? window.reason;
    } else merged.push({ ...window });
  }
  return merged;
}

export function isolateUpStationaryPoints(site, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  for (const key of Object.keys(options)) {
    if (!['start', 'end', 'toleranceSeconds', 'maxNodes'].includes(key)) {
      throw new TypeError(`Unsupported option: ${key}`);
    }
  }
  const { start = 0, end = 24, toleranceSeconds = defaultToleranceSeconds, maxNodes = defaultMaxNodes } = options;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 24 || end < start) {
    throw new RangeError('start and end must be finite local civil hours with 0 <= start <= end <= 24');
  }
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 1e-6 || toleranceSeconds > 60) {
    throw new RangeError('toleranceSeconds must be finite and between 0.000001 and 60');
  }
  if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 1_000_000) {
    throw new RangeError('maxNodes must be an integer between 1 and 1000000');
  }
  const startDerivative = modelUpDerivative(site, start);
  if (start === end) {
    return {
      status: 'no-interval',
      assurance: 'floating-point-coefficient-envelope',
      complete: false,
      stationaryPoints: [],
      unresolvedWindows: [],
      diagnostics: {
        intervalNodesVisited: 0,
        maxNodes,
        toleranceSeconds,
        bisectionEvaluations: 0,
        budgetScope: 'maxNodes limits adaptive interval visits; root-bisection evaluations are counted separately.',
        thirdDerivativeBound: coefficientEnvelope(site.latitude).thirdDerivativeBound
      },
      method
    };
  }
  const envelope = coefficientEnvelope(site.latitude);
  const pending = [{ lower: start, upper: end, lowerDerivative: startDerivative, upperDerivative: modelUpDerivative(site, end) }];
  const roots = [];
  const unresolved = [];
  let nodesVisited = 0;
  let bisectionEvaluations = 0;
  while (pending.length > 0 && nodesVisited < maxNodes) {
    const interval = pending.pop();
    nodesVisited += 1;
    const midpoint = (interval.lower + interval.upper) / 2;
    const radius = (interval.upper - interval.lower) / 2;
    const midpointDerivative = modelUpDerivative(site, midpoint);
    const midpointSecondDerivative = modelUpSecondDerivative(site, midpoint);
    const secondDerivativeBound = Math.abs(midpointSecondDerivative)
      + envelope.thirdDerivativeBound * radius + curvatureRoundoffPad;
    if (Math.abs(midpointDerivative) > secondDerivativeBound * radius + derivativeRoundoffPad) continue;

    const curvatureFloor = Math.abs(midpointSecondDerivative)
      - envelope.thirdDerivativeBound * radius - curvatureRoundoffPad;
    if (curvatureFloor > 0) {
      if (interval.lowerDerivative === 0 || interval.upperDerivative === 0
        || Math.sign(interval.lowerDerivative) !== Math.sign(interval.upperDerivative)) {
        const refined = bisectDerivative(site, interval.lower, interval.upper, interval.lowerDerivative, toleranceSeconds);
        roots.push(refined.root);
        bisectionEvaluations += refined.evaluations;
      }
      continue;
    }

    if ((interval.upper - interval.lower) * 3600 <= toleranceSeconds) {
      unresolved.push({ ...interval, midpointDerivative, midpointSecondDerivative, secondDerivativeBound });
      continue;
    }
    pending.push(
      { lower: midpoint, upper: interval.upper, lowerDerivative: midpointDerivative, upperDerivative: interval.upperDerivative },
      { lower: interval.lower, upper: midpoint, lowerDerivative: interval.lowerDerivative, upperDerivative: midpointDerivative }
    );
  }
  if (pending.length > 0) unresolved.push(...pending);

  roots.sort((left, right) => left.hour - right.hour);
  const stationaryPoints = [];
  for (const root of roots) {
    const previous = stationaryPoints.at(-1);
    if (!previous) {
      stationaryPoints.push(root);
      continue;
    }
    const separationSeconds = (root.hour - previous.hour) * 3600;
    if (separationSeconds > toleranceSeconds) {
      stationaryPoints.push(root);
    } else if (root.hour === previous.hour) {
      previous.lower = Math.min(previous.lower, root.lower);
      previous.upper = Math.max(previous.upper, root.upper);
    } else {
      unresolved.push({
        lower: Math.min(previous.lower, root.lower),
        upper: Math.max(previous.upper, root.upper),
        lowerDerivative: null,
        upperDerivative: null,
        reason: 'Distinct stationary candidates are closer than the requested time tolerance.'
      });
    }
  }
  const unresolvedWindows = mergeWindows(unresolved.map(interval => ({
    lower: interval.lower,
    upper: interval.upper,
    lowerDerivative: interval.lowerDerivative,
    upperDerivative: interval.upperDerivative
  })), toleranceSeconds);
  return {
    status: pending.length > 0 ? 'node-limit' : unresolvedWindows.length > 0 ? 'unresolved' : 'no-unresolved-windows-floating-point',
    assurance: 'floating-point-coefficient-envelope',
    complete: false,
    stationaryPoints,
    unresolvedWindows,
    diagnostics: {
      intervalNodesVisited: nodesVisited,
      maxNodes,
      bisectionEvaluations,
      budgetScope: 'maxNodes limits adaptive interval visits; root-bisection evaluations are counted separately.',
      toleranceSeconds,
      thirdDerivativeBound: envelope.thirdDerivativeBound,
      perLatitudeCosineFactor: envelope.cosLatitude
    },
    method
  };
}
