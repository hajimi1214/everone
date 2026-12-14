import { comparePlans } from './analysis.mjs';
import { sunPosition } from './solar.mjs';

const dayStart = 6;
const dayEnd = 20;

function clippedZones(zones, start, end) {
  return zones.map((zone) => {
    const validSchedule = Number.isFinite(zone?.start)
      && Number.isFinite(zone?.end)
      && zone.start >= 0
      && zone.end <= 24
      && zone.end >= zone.start;

    if (!validSchedule) return { ...zone };

    const clippedStart = Math.max(start, zone.start);
    const clippedEnd = Math.min(end, zone.end);
    if (clippedEnd <= clippedStart) {
      return { ...zone, start: start, end: start };
    }
    return { ...zone, start: clippedStart, end: clippedEnd };
  });
}

export function analyzeTimeline(scene, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }

  const { stepMinutes = 30, cellSize = 2 } = options;
  if (!Number.isInteger(stepMinutes) || stepMinutes < 1 || stepMinutes > 30) {
    throw new RangeError('stepMinutes must be an integer from 1 to 30');
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new RangeError('cellSize must be positive and finite');
  }
  const unsupportedOptions = Object.keys(options).filter((key) => !['stepMinutes', 'cellSize'].includes(key));
  if (unsupportedOptions.length > 0) {
    throw new TypeError(`unsupported option: ${unsupportedOptions[0]}`);
  }

  const slots = [];
  const zones = (scene?.zones ?? []).map((zone) => ({ id: zone?.id, slots: [] }));
  const stepHours = stepMinutes / 60;
  const slotCount = Math.ceil((dayEnd - dayStart) / stepHours);

  for (let index = 0; index < slotCount; index += 1) {
    const start = dayStart + index * stepHours;
    const end = Math.min(dayEnd, dayStart + (index + 1) * stepHours);
    const altitude = sunPosition(scene.site, (start + end) / 2).altitude;
    const comparison = comparePlans({
      ...scene,
      zones: clippedZones(scene.zones, start, end)
    }, { stepMinutes, cellSize, grid: false });

    slots.push({ start, end, altitude });
    for (let zoneIndex = 0; zoneIndex < scene.zones.length; zoneIndex += 1) {
      const sourceZone = scene.zones[zoneIndex];
      const baseline = comparison.baseline.zones[zoneIndex];
      const proposal = comparison.proposal.zones[zoneIndex];
      const occupied = Math.min(end, sourceZone.end) > Math.max(start, sourceZone.start);
      const daylight = occupied && proposal.scheduledHours > 0;

      zones[zoneIndex].slots.push({
        occupied,
        daylight,
        scheduledHours: proposal.scheduledHours,
        baselineExposureHours: occupied ? baseline.exposureHours : null,
        proposalExposureHours: occupied ? proposal.exposureHours : null,
        baselinePersonHours: baseline.personHours,
        proposalPersonHours: proposal.personHours,
        shadeFraction: daylight ? proposal.shadeFraction : null
      });
    }
  }

  return { start: dayStart, end: dayEnd, stepMinutes, slots, zones };
}
