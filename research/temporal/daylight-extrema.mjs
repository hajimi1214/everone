import { sunPosition } from '../../public/engine/solar.mjs';

const scanMinutes = 1;
const toleranceSeconds = 0.0001;
const grazingCandidateUpThreshold = 1e-12;
const grazingCandidateDerivativeThreshold = 1e-10;
const radians = Math.PI / 180;
const gammaRate = 2 * Math.PI / (365 * 24);
const method = 'Research only: 1-minute analytic-derivative stationary-point scan, bisection of detected extrema and sunPosition.up roots (root brackets <=0.0001 seconds); exact window-boundary crossings use the in-window side, near-zero extrema are unresolved grazing candidates; no guarantee of finding every extremum or event; not measured sunrise/sunset.';

function up(site, hour) {
  return sunPosition(site, hour).up;
}

function dayOfYear(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return monthLengths.slice(0, month - 1).reduce((sum, length) => sum + length, day);
}

export function modelUpDerivative(site, hour) {
  sunPosition(site, hour);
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
  const hourAngle = ((hour * 60 + equationOfTime + 4 * site.longitude - 60 * site.utcOffset) / 4 - 180) * radians;
  const hourAngleDerivative = Math.PI / 720 * (60 + equationDerivative * gammaRate);
  const latitude = site.latitude * radians;
  const upDerivative = declinationDerivative * (
    Math.sin(latitude) * Math.cos(declination)
    - Math.cos(latitude) * Math.sin(declination) * Math.cos(hourAngle)
  ) - Math.cos(latitude) * Math.cos(declination) * Math.sin(hourAngle) * hourAngleDerivative;
  return upDerivative;
}

function bisect(site, low, high, lowValue, valueAt) {
  const lowSign = Math.sign(lowValue);
  while ((high - low) * 3600 > toleranceSeconds) {
    const middle = (low + high) / 2;
    const middleValue = valueAt(site, middle);
    if (middleValue === 0) return { lower: middle, upper: middle, hour: middle };
    if (Math.sign(middleValue) === lowSign) {
      low = middle;
    } else high = middle;
  }
  return { lower: low, upper: high, hour: (low + high) / 2 };
}

function stationaryPoints(site, start, end) {
  if (start === end) return [];
  const scanHours = scanMinutes / 60;
  const count = Math.ceil((end - start) / scanHours);
  const samples = [];
  for (let index = 0; index <= count; index += 1) {
    const hour = Math.min(end, start + index * scanHours);
    samples.push({ hour, derivative: modelUpDerivative(site, hour) });
  }
  const points = [];
  for (let index = 1; index < samples.length - 1; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    const next = samples[index + 1];
    if (current.derivative === 0 && previous.derivative !== 0 && next.derivative !== 0
      && Math.sign(previous.derivative) !== Math.sign(next.derivative)) {
      points.push(current.hour);
    }
  }
  for (let index = 0; index < samples.length - 1; index += 1) {
    const previous = samples[index];
    const next = samples[index + 1];
    if (previous.derivative !== 0 && next.derivative !== 0
      && Math.sign(previous.derivative) !== Math.sign(next.derivative)) {
      points.push(bisect(site, previous.hour, next.hour, previous.derivative, modelUpDerivative).hour);
    }
  }
  points.sort((left, right) => left - right);
  const unique = points.filter((point, index) => index === 0
    || (point - points[index - 1]) * 3600 > toleranceSeconds);
  return unique;
}

function horizonEvents(site, start, end, stationary) {
  const turningPoints = [start, ...stationary, end];
  const events = [];
  if (start === end) return events;
  const endpointProbeHours = Math.min(0.25 / 3600, (end - start) / 2);
  const startUp = up(site, start);
  if (startUp === 0) {
    const insideUp = up(site, start + endpointProbeHours);
    const startSlope = modelUpDerivative(site, start);
    if (insideUp !== 0 && Math.abs(startSlope) > grazingCandidateDerivativeThreshold) {
      events.push({
        lower: start,
        upper: start,
        hour: start,
        direction: insideUp > 0 ? 'rise' : 'set'
      });
    }
  }
  for (let index = 0; index < turningPoints.length - 1; index += 1) {
    const lower = turningPoints[index];
    const upper = turningPoints[index + 1];
    const lowerUp = up(site, lower);
    const upperUp = up(site, upper);
    if (lowerUp === 0 || upperUp === 0 || Math.sign(lowerUp) === Math.sign(upperUp)) continue;
    const root = bisect(site, lower, upper, lowerUp, up);
    events.push({
      lower: root.lower,
      upper: root.upper,
      hour: root.hour,
      direction: lowerUp < upperUp ? 'rise' : 'set'
    });
  }
  const endUp = up(site, end);
  if (endUp === 0) {
    const insideUp = up(site, end - endpointProbeHours);
    const endSlope = modelUpDerivative(site, end);
    if (insideUp !== 0 && Math.abs(endSlope) > grazingCandidateDerivativeThreshold) {
      events.push({
        lower: end,
        upper: end,
        hour: end,
        direction: insideUp > 0 ? 'set' : 'rise'
      });
    }
  }
  events.sort((left, right) => left.hour - right.hour);
  return events;
}

export function daylightIntervalsByExtrema(site, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object with optional start and end hours');
  }
  for (const key of Object.keys(options)) {
    if (key !== 'start' && key !== 'end') throw new TypeError(`Unknown option: ${key}`);
  }
  const { start = 0, end = 24 } = options;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 24 || end < start) {
    throw new RangeError('start and end must be finite local civil hours with 0 <= start <= end <= 24');
  }
  up(site, start);
  const stationary = stationaryPoints(site, start, end);
  const grazingCandidates = stationary.flatMap(hour => {
    const value = up(site, hour);
    return Math.abs(value) <= grazingCandidateUpThreshold ? [{ hour, up: value }] : [];
  });
  if (start !== end) {
    for (const hour of [start, end]) {
      const value = up(site, hour);
      if (Math.abs(value) <= grazingCandidateUpThreshold) grazingCandidates.push({ hour, up: value });
    }
  }
  grazingCandidates.sort((left, right) => left.hour - right.hour);
  const uniqueGrazingCandidates = grazingCandidates.filter((candidate, index) => index === 0
    || (candidate.hour - grazingCandidates[index - 1].hour) * 3600 > toleranceSeconds);
  const events = horizonEvents(site, start, end, stationary);
  const boundaries = [start, ...events.map(event => event.hour), end];
  const intervals = [];
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const intervalStart = boundaries[index];
    const intervalEnd = boundaries[index + 1];
    if (intervalEnd <= intervalStart || up(site, (intervalStart + intervalEnd) / 2) <= 0) continue;
    const previous = intervals.at(-1);
    if (previous && previous.end === intervalStart) previous.end = intervalEnd;
    else intervals.push({ start: intervalStart, end: intervalEnd });
  }
  return {
    status: 'unverified-candidate-scan',
    assurance: 'floating-point-research-only',
    complete: false,
    intervals,
    events,
    stationaryPoints: stationary,
    grazingCandidates: uniqueGrazingCandidates,
    scanMinutes,
    toleranceSeconds,
    grazingCandidateUpThreshold,
    grazingCandidateDerivativeThreshold,
    method
  };
}
