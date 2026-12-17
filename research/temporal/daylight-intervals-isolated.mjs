import { sunPosition } from '../../public/engine/solar.mjs';
import { isolateUpStationaryPoints } from './daylight-isolation.mjs';

const grazingCandidateUpThreshold = 1e-12;
const grazingCandidateDerivativeThreshold = 1e-10;
const method = 'Research only: interval events derive from adaptive floating-point stationary-point isolation; no formal completeness guarantee, near-zero extrema remain grazing candidates, and events describe only sunPosition.up=0 rather than observed sunrise/sunset.';

function up(site, hour) {
  return sunPosition(site, hour).up;
}

function bisection(site, lower, upper, lowerUp, toleranceSeconds) {
  if (lowerUp === 0) return { lower, upper: lower, hour: lower };
  let low = lower;
  let high = upper;
  let lowValue = lowerUp;
  while ((high - low) * 3600 > toleranceSeconds) {
    const midpoint = (low + high) / 2;
    const midpointUp = up(site, midpoint);
    if (midpointUp === 0) return { lower: midpoint, upper: midpoint, hour: midpoint };
    if (Math.sign(midpointUp) === Math.sign(lowValue)) {
      low = midpoint;
      lowValue = midpointUp;
    } else high = midpoint;
  }
  return { lower: low, upper: high, hour: (low + high) / 2 };
}

function collectEvents(site, start, end, stationaryPoints, toleranceSeconds) {
  const boundaries = [
    { lower: start, upper: start, hour: start, kind: 'window' },
    ...stationaryPoints.map(root => ({ ...root, kind: 'stationary' })),
    { lower: end, upper: end, hour: end, kind: 'window' }
  ];
  const events = [];
  const grazingCandidates = [];
  for (const boundary of boundaries) {
    const value = up(site, boundary.hour);
    let boundarySlope = null;
    if (boundary.kind === 'window' && end > start) {
      const probeHours = Math.min(0.25 / 3600, (end - start) / 2);
      const insideHour = boundary.hour === start ? start + probeHours : end - probeHours;
      boundarySlope = Math.abs((up(site, insideHour) - value) / (insideHour - boundary.hour));
    }
    if (Math.abs(value) <= grazingCandidateUpThreshold
      && (boundary.kind === 'stationary'
        || (value !== 0 && boundary.kind === 'window')
        || (value === 0 && boundarySlope !== null && boundarySlope <= grazingCandidateDerivativeThreshold))) {
      grazingCandidates.push({ hour: boundary.hour, up: value });
    }
  }

  if (start < end) {
    const probeHours = Math.min(0.25 / 3600, (end - start) / 2);
    const startUp = up(site, start);
    if (startUp === 0) {
      const insideUp = up(site, start + probeHours);
      const slope = (insideUp - startUp) / probeHours;
      if (insideUp !== 0 && Math.abs(slope) > grazingCandidateDerivativeThreshold) {
        events.push({ lower: start, upper: start, hour: start,
          direction: insideUp > 0 ? 'rise' : 'set' });
      }
    }
    const endUp = up(site, end);
    if (endUp === 0) {
      const insideUp = up(site, end - probeHours);
      const slope = (endUp - insideUp) / probeHours;
      if (insideUp !== 0 && Math.abs(slope) > grazingCandidateDerivativeThreshold) {
        events.push({ lower: end, upper: end, hour: end,
          direction: insideUp > 0 ? 'set' : 'rise' });
      }
    }
  }

  const segments = [];
  let previous = start;
  for (const root of stationaryPoints) {
    if (root.lower > previous) segments.push([previous, root.lower]);
    if (root.upper > root.lower) segments.push([root.lower, root.upper]);
    previous = Math.max(previous, root.upper);
  }
  if (end > previous) segments.push([previous, end]);

  for (const [lower, upper] of segments) {
    if (upper <= lower) continue;
    const midpoint = (lower + upper) / 2;
    const low = up(site, lower);
    const middle = up(site, midpoint);
    const high = up(site, upper);
    const samples = [{ hour: lower, value: low }, { hour: midpoint, value: middle }, { hour: upper, value: high }];
    for (let index = 0; index < samples.length - 1; index += 1) {
      const first = samples[index];
      const second = samples[index + 1];
      if (first.value === 0 || second.value === 0 || Math.sign(first.value) === Math.sign(second.value)) continue;
      const root = bisection(site, first.hour, second.hour, first.value, toleranceSeconds);
      events.push({
        ...root,
        direction: first.value < second.value ? 'rise' : 'set'
      });
    }
  }
  events.sort((left, right) => left.hour - right.hour);
  grazingCandidates.sort((left, right) => left.hour - right.hour);
  const uniqueGrazingCandidates = grazingCandidates.filter((candidate, index) => index === 0
    || (candidate.hour - grazingCandidates[index - 1].hour) * 3600 > toleranceSeconds);
  return { events, grazingCandidates: uniqueGrazingCandidates };
}

function intervalsFromEvents(site, start, end, events) {
  const eventBoundaries = [start, ...events.map(event => event.hour), end];
  const intervals = [];
  for (let index = 0; index < eventBoundaries.length - 1; index += 1) {
    const intervalStart = eventBoundaries[index];
    const intervalEnd = eventBoundaries[index + 1];
    if (intervalEnd <= intervalStart || up(site, (intervalStart + intervalEnd) / 2) <= 0) continue;
    const previous = intervals.at(-1);
    if (previous && previous.end === intervalStart) previous.end = intervalEnd;
    else intervals.push({ start: intervalStart, end: intervalEnd });
  }
  return intervals;
}

export function daylightIntervalsByIsolation(site, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  for (const key of Object.keys(options)) {
    if (!['start', 'end', 'toleranceSeconds', 'maxNodes'].includes(key)) {
      throw new TypeError(`Unsupported option: ${key}`);
    }
  }
  const start = options.start ?? 0;
  const end = options.end ?? 24;
  const toleranceSeconds = options.toleranceSeconds ?? 0.0001;
  const maxNodes = options.maxNodes ?? 100_000;
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 1e-6 || toleranceSeconds > 0.01) {
    throw new RangeError('Interval event tolerance must be between 0.000001 and 0.01 seconds.');
  }
  const isolated = isolateUpStationaryPoints(site, { start, end, toleranceSeconds, maxNodes });
  if (isolated.status !== 'no-unresolved-windows-floating-point') {
    return {
      status: isolated.status === 'no-interval' ? 'no-interval' : 'unresolved-stationary-isolation',
      assurance: isolated.assurance,
      complete: false,
      intervals: [],
      events: [],
      stationaryPoints: isolated.stationaryPoints,
      unresolvedWindows: isolated.unresolvedWindows,
      grazingCandidates: [],
      diagnostics: isolated.diagnostics,
      method
    };
  }

  const { events, grazingCandidates } = collectEvents(site, start, end, isolated.stationaryPoints, toleranceSeconds);
  const unresolvedEventPairs = [];
  for (let index = 1; index < events.length; index += 1) {
    const first = events[index - 1];
    const second = events[index];
    const spacingSeconds = (second.hour - first.hour) * 3600;
    const bracketsOverlap = first.upper >= second.lower;
    if (first.direction !== second.direction
      && (spacingSeconds <= 2 * toleranceSeconds || bracketsOverlap)) {
      unresolvedEventPairs.push({ first, second, spacingSeconds });
    }
  }
  const candidateIntervals = intervalsFromEvents(site, start, end, events);
  const uncertain = grazingCandidates.length > 0 || unresolvedEventPairs.length > 0;
  return {
    status: unresolvedEventPairs.length > 0 ? 'unresolved-event-spacing'
      : grazingCandidates.length > 0 ? 'grazing-uncertain' : 'candidate-intervals',
    assurance: isolated.assurance,
    complete: false,
    intervals: uncertain ? [] : candidateIntervals,
    candidateIntervals,
    events,
    stationaryPoints: isolated.stationaryPoints,
    unresolvedWindows: [],
    unresolvedEventPairs,
    grazingCandidates,
    diagnostics: isolated.diagnostics,
    method
  };
}
