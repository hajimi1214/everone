import { sunPosition } from '../../public/engine/solar.mjs';
import { transmissionAt } from '../../public/engine/geometry.mjs';
import { validateProject } from '../../public/project.mjs';
import { daylightIntervals } from './daylight-intervals.mjs';

const epsilon = 1e-10;
const dayStart = 6;
const dayEnd = 20;

function spatialSamples(zone, cellSize) {
  const samples = [];
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const right = left + zone.width;
  const bottom = top + zone.depth;
  for (let z = top; z < bottom - epsilon;) {
    const nextZ = Math.min(bottom, z + cellSize);
    for (let x = left; x < right - epsilon;) {
      const nextX = Math.min(right, x + cellSize);
      samples.push({ x: (x + nextX) / 2, z: (z + nextZ) / 2, area: (nextX - x) * (nextZ - z) });
      x = nextX;
    }
    z = nextZ;
  }
  return samples;
}

function occupiedDaylightBins(zone, daylight, stepMinutes) {
  const intervals = [];
  const stepHours = stepMinutes / 60;
  const binCount = Math.ceil((dayEnd - dayStart) / stepHours);
  for (const part of daylight) {
    for (let index = 0; index < binCount; index += 1) {
      const from = Math.max(dayStart, zone.start, part.start, dayStart + index * stepHours);
      const to = Math.min(dayEnd, zone.end, part.end, dayStart + (index + 1) * stepHours);
      if (to - from > epsilon) intervals.push({ midpoint: (from + to) / 2, duration: to - from });
    }
  }
  return intervals;
}

export function compareHorizonClipped(scene, options = {}) {
  const issues = validateProject(scene);
  if (issues.length) throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some(key => !['stepMinutes', 'cellSize'].includes(key))) {
    throw new TypeError('options must contain only stepMinutes and cellSize.');
  }
  const { stepMinutes = 30, cellSize = 2 } = options;
  if (!Number.isFinite(stepMinutes) || stepMinutes < 0.25 || stepMinutes > 60
    || !Number.isFinite(cellSize) || cellSize < 0.5 || cellSize > 4) {
    throw new RangeError('Research sampling supports 0.25–60 minutes and 0.5–4 metres.');
  }
  const sampleCount = scene.zones.reduce((sum, zone) => sum
    + Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize), 0);
  const estimate = scene.zones.reduce((sum, zone) => sum
    + Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize)
      * (Math.ceil((dayEnd - dayStart) * 60 / stepMinutes) + 2), 0)
    * Math.max(1, scene.objects.length + scene.objects.filter(object => !object.added).length);
  if (!Number.isFinite(estimate) || estimate > 5_000_000 || sampleCount > 100_000) {
    throw new RangeError('Research prototype exceeds five million sample/object operations.');
  }

  const daylight = daylightIntervals(scene.site, { start: dayStart, end: dayEnd });
  const fixedObjects = scene.objects.filter(object => !object.added);
  const zones = scene.zones.map(zone => {
    const samples = spatialSamples(zone, cellSize);
    const area = samples.reduce((sum, sample) => sum + sample.area, 0);
    const intervals = occupiedDaylightBins(zone, daylight.intervals, stepMinutes);
    let scheduledDaylightHours = 0;
    let baselineExposureHours = 0;
    let proposalExposureHours = 0;
    for (const interval of intervals) {
      const sun = sunPosition(scene.site, interval.midpoint);
      if (sun.up <= 0) throw new Error('Horizon clipping emitted a non-daylight midpoint.');
      let baselineTransmissionArea = 0;
      let proposalTransmissionArea = 0;
      for (const sample of samples) {
        baselineTransmissionArea += transmissionAt(sample.x, sample.z, fixedObjects, sun) * sample.area;
        proposalTransmissionArea += transmissionAt(sample.x, sample.z, scene.objects, sun) * sample.area;
      }
      scheduledDaylightHours += interval.duration;
      baselineExposureHours += baselineTransmissionArea / area * interval.duration;
      proposalExposureHours += proposalTransmissionArea / area * interval.duration;
    }
    const baselinePersonHours = baselineExposureHours * zone.people;
    const proposalPersonHours = proposalExposureHours * zone.people;
    return {
      id: zone.id,
      scheduledDaylightHours,
      baselineExposureHours,
      proposalExposureHours,
      baselinePersonHours,
      proposalPersonHours,
      avoidedPersonHours: baselinePersonHours - proposalPersonHours
    };
  });
  const baselinePersonHours = zones.reduce((sum, zone) => sum + zone.baselinePersonHours, 0);
  const proposalPersonHours = zones.reduce((sum, zone) => sum + zone.proposalPersonHours, 0);
  return {
    baselinePersonHours,
    proposalPersonHours,
    avoidedPersonHours: baselinePersonHours - proposalPersonHours,
    zones,
    daylight,
    sampling: { stepMinutes, cellSize },
    limitation: 'Research-only interval clipping around sign-changing model-horizon events, not certified solar event detection or an exposure error bound. Spatial samples and remaining temporal midpoints are unchanged.'
  };
}
