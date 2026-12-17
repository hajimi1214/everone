import { sunPosition } from '../../public/engine/solar.mjs';

const scanMinutes = 1;
const toleranceSeconds = 0.01;
const scanHours = scanMinutes / 60;
const method = 'Research only: sunPosition model horizon up=0, |latitude|<=60 degrees, fixed-offset local civil hours; 1-minute sign-change scan + bisection (bracket <=0.01 seconds); interval boundaries use bracket midpoints; not measured sunrise or certified, no general no-missed-root guarantee.';

function sampledZeroEvent(site, hour) {
  const before = hour === 0 ? 0 : sunPosition(site, Math.max(0, hour - scanHours)).up;
  const after = hour === 24 ? 0 : sunPosition(site, Math.min(24, hour + scanHours)).up;
  let direction;
  if (before <= 0 && after >= 0 && before < after) direction = 'rise';
  if (before >= 0 && after <= 0 && before > after) direction = 'set';
  return direction ? { lower: hour, upper: hour, hour, direction } : null;
}

function bisectEvent(site, lower, upper, lowerUp) {
  const direction = lowerUp < 0 ? 'rise' : 'set';
  while ((upper - lower) * 3600 > toleranceSeconds) {
    const hour = lower + (upper - lower) / 2;
    const up = sunPosition(site, hour).up;
    if (up === 0) return { lower: hour, upper: hour, hour, direction };
    if ((up > 0) === (lowerUp > 0)) {
      lower = hour;
      lowerUp = up;
    } else {
      upper = hour;
    }
  }
  return { lower, upper, hour: lower + (upper - lower) / 2, direction };
}

export function daylightIntervals(site, options = {}) {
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
  const firstUp = sunPosition(site, start).up;
  if (Math.abs(site.latitude) > 60) {
    throw new RangeError('Research domain requires |site.latitude| <= 60 degrees');
  }

  const intervals = [];
  const events = [];
  const result = { intervals, events, scanMinutes, toleranceSeconds, method };
  if (start === end) return result;

  if (firstUp === 0) {
    const event = sampledZeroEvent(site, start);
    if (event) events.push(event);
  }
  let previousHour = start;
  let previousUp = firstUp;
  for (let step = 1; previousHour < end; step += 1) {
    const hour = Math.min(end, start + step * scanHours);
    const up = sunPosition(site, hour).up;
    if (up === 0) {
      const event = sampledZeroEvent(site, hour);
      if (event) events.push(event);
    } else if (previousUp !== 0 && (previousUp > 0) !== (up > 0)) {
      events.push(bisectEvent(site, previousHour, hour, previousUp));
    }
    previousHour = hour;
    previousUp = up;
  }

  let daylightStart = firstUp > 0 ? start : null;
  for (const event of events) {
    if (event.direction === 'rise') {
      daylightStart = event.hour;
    } else {
      if (daylightStart !== null && event.hour > daylightStart) {
        intervals.push({ start: daylightStart, end: event.hour });
      }
      daylightStart = null;
    }
  }
  if (daylightStart !== null && end > daylightStart) intervals.push({ start: daylightStart, end });
  return result;
}
