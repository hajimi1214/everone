import { analyzePlan } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const dayStart = 6;
const dayEnd = 20;
const slotMinutes = 30;
const slotHours = slotMinutes / 60;
const epsilon = 1e-9;

export function compareOccupancyWindows(scene, options = {}) {
  const issues = validateProject(scene);
  if (issues.length) {
    const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
    error.issues = issues;
    throw error;
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const allowedOptions = new Set(['zoneId', 'maxShiftHours']);
  for (const key of Object.keys(options)) {
    if (!allowedOptions.has(key)) throw new TypeError(`Unsupported option: ${key}`);
  }
  const { zoneId, maxShiftHours = 1.5 } = options;
  if (typeof zoneId !== 'string' || !scene.zones.some(zone => zone.id === zoneId)) {
    throw new RangeError('zoneId must identify a zone in the scene');
  }
  if (typeof maxShiftHours !== 'number' || !Number.isFinite(maxShiftHours)
    || maxShiftHours < slotHours || maxShiftHours > 3
    || Math.abs(maxShiftHours / slotHours - Math.round(maxShiftHours / slotHours)) > epsilon) {
    throw new RangeError('maxShiftHours must be a half-hour increment from 0.5 to 3');
  }

  const zone = scene.zones.find(item => item.id === zoneId);
  const analysisOptions = { stepMinutes: slotMinutes, cellSize: 2, grid: false };
  const baselineObjects = scene.objects.filter(object => !object.added);
  const analyzeZone = (targetZone, objects) => analyzePlan({
    ...scene,
    objects,
    zones: [targetZone]
  }, analysisOptions).zones[0];
  const currentBaseline = analyzeZone(zone, baselineObjects);
  const currentProposal = analyzeZone(zone, scene.objects);
  const current = {
    start: zone.start,
    end: zone.end,
    scheduledHours: currentBaseline.scheduledHours,
    baselinePersonHours: currentBaseline.personHours,
    proposalPersonHours: currentProposal.personHours,
    baselineShadeFraction: currentBaseline.shadeFraction,
    proposalShadeFraction: currentProposal.shadeFraction
  };

  if (zone.people <= 0) {
    return { status: 'inactive-zone', zoneId, maxShiftHours, slotMinutes, current, choices: [] };
  }
  if (current.scheduledHours <= 0) {
    return { status: 'no-daylight', zoneId, maxShiftHours, slotMinutes, current, choices: [] };
  }

  const shiftCount = Math.round(maxShiftHours / slotHours);
  const choices = [];
  const seenStarts = new Set();
  for (let shift = -shiftCount; shift <= shiftCount; shift += 1) {
    const shiftHours = shift * slotHours;
    const start = zone.start + shiftHours;
    const end = zone.end + shiftHours;
    if (start < dayStart || end > dayEnd || seenStarts.has(start)) continue;
    seenStarts.add(start);

    const candidateZone = { ...zone, start, end };
    const baseline = analyzeZone(candidateZone, baselineObjects);
    const proposal = analyzeZone(candidateZone, scene.objects);
    if (Math.abs(baseline.scheduledHours - current.scheduledHours) > epsilon
      || Math.abs(proposal.scheduledHours - current.scheduledHours) > epsilon) continue;

    choices.push({
      start,
      end,
      shiftHours,
      scheduledHours: proposal.scheduledHours,
      baselinePersonHours: baseline.personHours,
      proposalPersonHours: proposal.personHours,
      baselineShadeFraction: baseline.shadeFraction,
      proposalShadeFraction: proposal.shadeFraction,
      proposalChangePersonHours: Number((proposal.personHours - current.proposalPersonHours).toPrecision(12)),
      avoidedPersonHours: Number((baseline.personHours - proposal.personHours).toPrecision(12))
    });
  }

  return {
    status: choices.length ? 'ready' : 'no-equivalent-window',
    zoneId,
    maxShiftHours,
    slotMinutes,
    cellSize: analysisOptions.cellSize,
    current,
    choices: choices.sort((left, right) => left.start - right.start)
  };
}
