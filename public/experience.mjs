import { summarizeDistribution } from './distribution.mjs';

const epsilon = 1e-9;
const dayStart = 6;
const dayEnd = 20;
const cameraStepMinutes = 30;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  return value;
}

function finite(value, label, minimum = -Infinity, maximum = Infinity) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be finite`);
  }
  if (value < minimum || value > maximum) throw new RangeError(`${label} is outside supported bounds`);
  return value;
}

function sceneZones(scene) {
  record(scene, 'scene');
  if (!Array.isArray(scene.zones)) throw new TypeError('scene.zones must be an array');
  finite(scene.site?.utcOffset, 'scene.site.utcOffset', -14, 14);

  const ids = new Set();
  for (const [index, zoneValue] of scene.zones.entries()) {
    const path = `scene.zones[${index}]`;
    const zone = record(zoneValue, path);
    if (typeof zone.id !== 'string' || zone.id.trim() === '') {
      throw new TypeError(`${path}.id must be a non-empty string`);
    }
    if (ids.has(zone.id)) throw new TypeError(`${path}.id duplicates ${zone.id}`);
    ids.add(zone.id);
    if (typeof zone.label !== 'string' || zone.label.trim() === '') {
      throw new TypeError(`${path}.label must be a non-empty string`);
    }
    finite(zone.people, `${path}.people`, 0);
    finite(zone.start, `${path}.start`, 0, 24);
    finite(zone.end, `${path}.end`, zone.start, 24);
    finite(zone.x, `${path}.x`);
    finite(zone.z, `${path}.z`);
    finite(zone.width, `${path}.width`, Number.MIN_VALUE);
    finite(zone.depth, `${path}.depth`, Number.MIN_VALUE);
  }
  return scene.zones;
}

function validateTimeline(scene, timeline) {
  record(timeline, 'timeline');
  if (timeline.start !== dayStart || timeline.end !== dayEnd) {
    throw new RangeError(`timeline must cover ${dayStart}:00–${dayEnd}:00`);
  }
  if (!Number.isInteger(timeline.stepMinutes) || timeline.stepMinutes < 1 || timeline.stepMinutes > 30) {
    throw new RangeError('timeline.stepMinutes must be an integer from 1 to 30');
  }
  if (!Array.isArray(timeline.slots)) throw new TypeError('timeline.slots must be an array');
  const stepHours = timeline.stepMinutes / 60;
  const expectedCount = Math.ceil(((dayEnd - dayStart) * 60) / timeline.stepMinutes - epsilon);
  if (timeline.slots.length !== expectedCount) {
    throw new RangeError(`timeline.slots must contain ${expectedCount} intervals`);
  }

  const intervals = Array.from(timeline.slots, (value, index) => {
    const path = `timeline.slots[${index}]`;
    const slot = record(value, path);
    const expectedStart = dayStart + index * stepHours;
    const expectedEnd = Math.min(dayEnd, expectedStart + stepHours);
    const start = finite(slot.start, `${path}.start`, dayStart, dayEnd);
    const end = finite(slot.end, `${path}.end`, dayStart, dayEnd);
    if (Math.abs(start - expectedStart) > epsilon || Math.abs(end - expectedEnd) > epsilon) {
      throw new RangeError(`${path} does not match the timeline interval dimensions`);
    }
    return { start, end };
  });

  if (!Array.isArray(timeline.zones) || timeline.zones.length !== scene.zones.length) {
    throw new RangeError('timeline.zones must cover every scene zone exactly once');
  }
  const sceneById = new Map(scene.zones.map((zone) => [zone.id, zone]));
  const timelineById = new Map();
  for (const [zoneIndex, value] of timeline.zones.entries()) {
    const path = `timeline.zones[${zoneIndex}]`;
    const zoneResult = record(value, path);
    if (typeof zoneResult.id !== 'string' || !sceneById.has(zoneResult.id)) {
      throw new TypeError(`${path}.id references an unknown scene zone`);
    }
    if (timelineById.has(zoneResult.id)) throw new TypeError(`${path}.id duplicates ${zoneResult.id}`);
    if (!Array.isArray(zoneResult.slots) || zoneResult.slots.length !== intervals.length) {
      throw new RangeError(`${path}.slots must match timeline.slots dimensions`);
    }
    const sourceZone = sceneById.get(zoneResult.id);
    for (const [slotIndex, slotValue] of zoneResult.slots.entries()) {
      const slotPath = `${path}.slots[${slotIndex}]`;
      const slot = record(slotValue, slotPath);
      if (typeof slot.occupied !== 'boolean' || typeof slot.daylight !== 'boolean') {
        throw new TypeError(`${slotPath}.occupied and daylight must be booleans`);
      }
      const interval = intervals[slotIndex];
      const overlapStart = Math.max(interval.start, sourceZone.start);
      const overlapEnd = Math.min(interval.end, sourceZone.end);
      const occupiedHours = Math.max(0, overlapEnd - overlapStart);
      const expectedOccupied = occupiedHours > 0;
      if (slot.occupied !== expectedOccupied) {
        throw new RangeError(`${slotPath}.occupied does not match scene zone ${sourceZone.id}`);
      }
      const scheduledHours = finite(slot.scheduledHours, `${slotPath}.scheduledHours`, 0);
      if (scheduledHours > occupiedHours + epsilon || scheduledHours > interval.end - interval.start + epsilon) {
        throw new RangeError(`${slotPath}.scheduledHours exceeds its occupied interval`);
      }
      if (slot.daylight !== (slot.occupied && scheduledHours > 0)) {
        throw new RangeError(`${slotPath}.daylight does not match scheduledHours`);
      }
      for (const field of ['baselinePersonHours', 'proposalPersonHours']) {
        finite(slot[field], `${slotPath}.${field}`, 0);
      }

      for (const field of ['baselineExposureHours', 'proposalExposureHours']) {
        if (!slot.occupied) {
          if (slot[field] !== null) throw new TypeError(`${slotPath}.${field} must be null when unoccupied`);
          continue;
        }
        finite(slot[field], `${slotPath}.${field}`, 0);
        if (slot[field] > scheduledHours) {
          throw new RangeError(`${slotPath}.${field} exceeds scheduledHours`);
        }
      }

      if (slot.daylight) {
        finite(slot.shadeFraction, `${slotPath}.shadeFraction`, 0, 1);
        const expectedShade = 1 - slot.proposalExposureHours / scheduledHours;
        if (Math.abs(slot.shadeFraction - expectedShade) > epsilon) {
          throw new RangeError(`${slotPath}.shadeFraction does not match proposalExposureHours`);
        }
      } else if (slot.shadeFraction !== null) {
        throw new TypeError(`${slotPath}.shadeFraction must be null without daylight`);
      }
    }
    timelineById.set(zoneResult.id, zoneResult);
  }

  return { intervals, timelineById };
}

function clockLabel(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function cameraIntervals(timeline, intervals) {
  if (cameraStepMinutes % timeline.stepMinutes !== 0) return null;
  const slotsPerMoment = cameraStepMinutes / timeline.stepMinutes;
  const result = [];
  for (let index = 0; index < intervals.length; index += slotsPerMoment) {
    const start = intervals[index].start;
    const end = intervals[index + slotsPerMoment - 1].end;
    result.push({
      start,
      end,
      midpoint: (start + end) / 2,
      slotIndexes: Array.from({ length: slotsPerMoment }, (_, offset) => index + offset)
    });
  }
  return result;
}

function momentFor(sourceZone, zoneTimeline, interval, timelineSlots) {
  let scheduledHours = 0;
  let baselineExposureHours = 0;
  let proposalExposureHours = 0;
  const daylightIntervals = [];
  for (const index of interval.slotIndexes) {
    const slot = zoneTimeline.slots[index];
    if (!slot.daylight) continue;
    scheduledHours += slot.scheduledHours;
    baselineExposureHours += slot.baselineExposureHours;
    proposalExposureHours += slot.proposalExposureHours;
    daylightIntervals.push({
      start: Math.max(timelineSlots[index].start, sourceZone.start),
      end: Math.min(timelineSlots[index].end, sourceZone.end)
    });
  }
  if (scheduledHours <= 0) return null;

  const occupiedStart = Math.max(interval.start, sourceZone.start);
  const occupiedEnd = Math.min(interval.end, sourceZone.end);
  let hour = (occupiedStart + occupiedEnd) / 2;
  if (!daylightIntervals.some((daylight) => hour >= daylight.start && hour < daylight.end)) {
    hour = (daylightIntervals[0].start + daylightIntervals[0].end) / 2;
  }
  const baselineShadeFraction = 1 - baselineExposureHours / scheduledHours;
  const proposalShadeFraction = 1 - proposalExposureHours / scheduledHours;
  return {
    status: 'ready',
    start: interval.start,
    end: interval.end,
    midpoint: interval.midpoint,
    startLabel: clockLabel(interval.start),
    endLabel: clockLabel(interval.end),
    midpointLabel: clockLabel(interval.midpoint),
    hour,
    hourLabel: clockLabel(hour),
    occupiedStart,
    occupiedEnd,
    scheduledHours,
    baselineShadeFraction,
    proposalShadeFraction,
    shadeFractionChange: proposalShadeFraction - baselineShadeFraction
  };
}

function selectCameraMoment(sourceZone, zoneTimeline, intervals, timelineSlots, role) {
  if (!intervals) return { status: 'no-camera', reason: 'timeline-does-not-align-to-half-hour' };
  const candidates = intervals
    .map((interval) => momentFor(sourceZone, zoneTimeline, interval, timelineSlots))
    .filter(Boolean);
  if (candidates.length === 0) return { status: 'no-camera', reason: 'no-daylight-half-hour' };

  const eligible = role === 'greatest-gain'
    ? candidates.filter((moment) => moment.shadeFractionChange > epsilon)
    : candidates;
  if (eligible.length === 0) return { status: 'no-camera', reason: 'no-positive-gain-half-hour' };

  const best = role === 'greatest-gain'
    ? Math.max(...eligible.map((moment) => moment.shadeFractionChange))
    : Math.min(...eligible.map((moment) => moment.proposalShadeFraction));
  return eligible.find((moment) => Math.abs((role === 'greatest-gain'
    ? moment.shadeFractionChange : moment.proposalShadeFraction) - best) <= epsilon);
}

/**
 * Derive two ephemeral, group-level insight cards from existing analysis data.
 *
 * The result has `stories.greatestGain` (all active groups tied for the largest
 * positive daily shade-fraction change) and `stories.leastProtected` (all active
 * groups tied for the smallest proposal shade fraction). Each story group includes
 * its daily `summarizeDistribution` metrics, label, and a `cameraMoment`. All ties
 * within 1e-9 are retained in scene order, including groups occupying both roles
 * (`sharedZoneIds`). Greatest-gain has no story without a positive gain above
 * that tolerance; its `candidateZoneIds` still record the tied daily maximum.
 * Least-protected retains fully shaded groups with `allFullyShaded: true`, so
 * the UI can avoid suggesting that they still have meaningful direct exposure.
 * Camera times are local civil hours and labels in the scene's fixed UTC offset;
 * the camera interval is always 30 minutes. A camera moment is
 * chosen from the greatest within-interval gain or the least-shaded interval,
 * with earliest time winning ties. `no-story` and `no-camera` results carry a
 * reason instead of inventing a representative group or time. Use camera `hour`
 * for rendering: it lies inside occupied, modeled-daylight time even when the
 * half-hour `midpoint` does not. Camera fractions average the occupied daylight
 * within the interval, rather than describing its instantaneous rendering.
 * Timeline steps dividing 30 are combined without resampling; other valid steps
 * return `no-camera`. Fractions describe zone averages only; the helper performs
 * no solar calculation or individual-level inference and never mutates inputs.
 *
 * Result: `{status, reason, activeZoneCount, utcOffset, sharedZoneIds, stories}`.
 * Stories are `{role, status, reason, groups, ...dailyExtremum}`. A story group
 * has `id`, `label`, `people`, `baselineShadeFraction`, `proposalShadeFraction`,
 * `shadeFractionChange`, `baselinePersonHours`, `proposalPersonHours`,
 * `remainingPersonHours`, `baselineExposureHours`, `proposalExposureHours`,
 * `scheduledHours`, and `cameraMoment`. A ready `cameraMoment` has
 * `{status, start, end, midpoint, hour, occupiedStart, occupiedEnd, startLabel,
 * endLabel, midpointLabel, hourLabel, scheduledHours, baselineShadeFraction,
 * proposalShadeFraction, shadeFractionChange}`; otherwise it has
 * `{status:'no-camera', reason}`. No-story reasons are `no-active-zones` and
 * `no-improvement`; no-camera reasons are `timeline-does-not-align-to-half-hour`,
 * `no-daylight-half-hour` and `no-positive-gain-half-hour`. Invalid identities,
 * dimensions or values throw TypeError/RangeError. Callers must supply matching
 * scene revisions and sampling: existing results carry no common revision token
 * or timeline cell size with which to prove their provenance.
 *
 * @param {object} scene Commonshade scene whose zone IDs and schedules match both results.
 * @param {object} comparison Existing `{ baseline, proposal }` aggregate comparison.
 * @param {object} timeline Existing `analyzeTimeline` result for the same scene.
 * @returns {object} Two story cards, tie IDs, active-zone count, and fixed UTC offset.
 */
export function deriveTwoShadeMoments(scene, comparison, timeline) {
  const zones = sceneZones(scene);
  const distribution = summarizeDistribution(scene, comparison);
  const { intervals, timelineById } = validateTimeline(scene, timeline);
  const halfHours = cameraIntervals(timeline, intervals);
  const distributionById = new Map(distribution.zones.map((zone) => [zone.id, zone]));
  const active = distribution.zones.filter((zone) => zone.active);
  const activeZoneCount = active.length;

  if (activeZoneCount === 0) {
    return {
      status: 'no-story',
      reason: 'no-active-zones',
      activeZoneCount,
      utcOffset: scene.site.utcOffset,
      sharedZoneIds: [],
      stories: {
        greatestGain: {
          role: 'greatest-gain', status: 'no-story', reason: 'no-active-zones',
          bestShadeFractionChange: null, candidateZoneIds: [], groups: []
        },
        leastProtected: {
          role: 'least-protected', status: 'no-story', reason: 'no-active-zones',
          proposalShadeFraction: null, allFullyShaded: null, groups: []
        }
      }
    };
  }

  const bestShadeFractionChange = Math.max(...active.map((zone) => zone.shadeFractionChange));
  const bestGainZones = active.filter((zone) => bestShadeFractionChange - zone.shadeFractionChange <= epsilon);
  const hasImprovement = bestShadeFractionChange > epsilon;
  const leastProtectedZones = distribution.leastProtectedIds.map((id) => distributionById.get(id));

  const makeStoryGroup = (zone, role) => {
    const source = zones.find((candidate) => candidate.id === zone.id);
    return {
      id: zone.id,
      label: source.label,
      people: zone.people,
      baselineShadeFraction: zone.baselineShadeFraction,
      proposalShadeFraction: zone.proposalShadeFraction,
      shadeFractionChange: zone.shadeFractionChange,
      baselinePersonHours: zone.baselinePersonHours,
      proposalPersonHours: zone.proposalPersonHours,
      remainingPersonHours: zone.remainingPersonHours,
      baselineExposureHours: zone.baselineExposureHours,
      proposalExposureHours: zone.proposalExposureHours,
      scheduledHours: zone.scheduledHours,
      cameraMoment: selectCameraMoment(source, timelineById.get(zone.id), halfHours, intervals, role)
    };
  };

  const gainCard = hasImprovement
    ? {
      role: 'greatest-gain', status: 'ready', reason: null,
      bestShadeFractionChange,
      candidateZoneIds: bestGainZones.map((zone) => zone.id),
      groups: bestGainZones.map((zone) => makeStoryGroup(zone, 'greatest-gain'))
    }
    : {
      role: 'greatest-gain', status: 'no-story', reason: 'no-improvement',
      bestShadeFractionChange,
      candidateZoneIds: bestGainZones.map((zone) => zone.id),
      groups: []
    };
  const leastCard = {
    role: 'least-protected', status: 'ready', reason: null,
    proposalShadeFraction: Math.min(...active.map((zone) => zone.proposalShadeFraction)),
    allFullyShaded: active.every((zone) => zone.proposalShadeFraction === 1),
    groups: leastProtectedZones.map((zone) => makeStoryGroup(zone, 'least-protected'))
  };
  const gainIds = new Set(gainCard.groups.map((zone) => zone.id));

  return {
    status: 'ready',
    reason: null,
    activeZoneCount,
    utcOffset: scene.site.utcOffset,
    sharedZoneIds: leastCard.groups.filter((zone) => gainIds.has(zone.id)).map((zone) => zone.id),
    stories: { greatestGain: gainCard, leastProtected: leastCard }
  };
}
