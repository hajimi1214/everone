const epsilon = 1e-9;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  return value;
}

function idOf(value, label) {
  const id = value?.id;
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError(`${label}.id must be a non-empty string`);
  }
  return id;
}

function indexResults(result, label, sceneIds) {
  record(result, `comparison.${label}`);
  if (!Array.isArray(result.zones)) throw new TypeError(`comparison.${label}.zones must be an array`);
  const indexed = new Map();
  result.zones.forEach((value, index) => {
    const location = `comparison.${label}.zones[${index}]`;
    const zone = record(value, location);
    const id = idOf(zone, location);
    if (indexed.has(id)) throw new TypeError(`${location}.id duplicates ${id}`);
    if (!sceneIds.has(id)) throw new TypeError(`${location}.id references unknown zone ${id}`);
    for (const key of ['exposureHours', 'shadeFraction', 'personHours', 'scheduledHours']) {
      if (typeof zone[key] !== 'number' || !Number.isFinite(zone[key])) {
        throw new TypeError(`${location}.${key} must be finite`);
      }
    }
    if (zone.exposureHours < 0 || zone.personHours < 0 || zone.scheduledHours < 0
      || zone.shadeFraction < 0 || zone.shadeFraction > 1) {
      throw new RangeError(`${location} contains values outside supported bounds`);
    }
    indexed.set(id, zone);
  });
  return indexed;
}

export function summarizeDistribution(scene, comparison) {
  record(scene, 'scene');
  if (!Array.isArray(scene.zones)) throw new TypeError('scene.zones must be an array');
  record(comparison, 'comparison');
  const sceneIds = new Set();
  scene.zones.forEach((value, index) => {
    const zone = record(value, `scene.zones[${index}]`);
    const id = idOf(zone, `scene.zones[${index}]`);
    if (sceneIds.has(id)) throw new TypeError(`scene.zones[${index}].id duplicates ${id}`);
    if (typeof zone.people !== 'number' || !Number.isFinite(zone.people)) {
      throw new TypeError(`scene.zones[${index}].people must be finite`);
    }
    if (zone.people < 0) throw new RangeError(`scene.zones[${index}].people must be non-negative`);
    sceneIds.add(id);
  });

  const baseline = indexResults(comparison.baseline, 'baseline', sceneIds);
  const proposal = indexResults(comparison.proposal, 'proposal', sceneIds);
  const zones = scene.zones.map((zone) => {
    const id = zone.id;
    if (!baseline.has(id)) throw new TypeError(`comparison.baseline is missing zone ${id}`);
    if (!proposal.has(id)) throw new TypeError(`comparison.proposal is missing zone ${id}`);
    const before = baseline.get(id);
    const after = proposal.get(id);
    if (Math.abs(before.scheduledHours - after.scheduledHours) > epsilon) {
      throw new RangeError(`zone ${id} has inconsistent scheduledHours`);
    }
    const shadeFractionChange = after.shadeFraction - before.shadeFraction;
    const avoidedPersonHours = before.personHours - after.personHours;
    if (!Number.isFinite(shadeFractionChange) || !Number.isFinite(avoidedPersonHours)) {
      throw new RangeError(`zone ${id} distribution exceeds the finite numeric range`);
    }
    return {
      id,
      people: zone.people,
      baselineShadeFraction: before.shadeFraction,
      proposalShadeFraction: after.shadeFraction,
      shadeFractionChange,
      avoidedPersonHours,
      baselinePersonHours: before.personHours,
      proposalPersonHours: after.personHours,
      remainingPersonHours: after.personHours,
      baselineExposureHours: before.exposureHours,
      proposalExposureHours: after.exposureHours,
      scheduledHours: after.scheduledHours,
      active: zone.people > 0 && after.scheduledHours > 0
    };
  });

  let totalAvoidedPersonHours = 0;
  for (const zone of zones) {
    totalAvoidedPersonHours += zone.avoidedPersonHours;
    if (!Number.isFinite(totalAvoidedPersonHours)) {
      throw new RangeError('totalAvoidedPersonHours exceeds the finite numeric range');
    }
  }
  const active = zones.filter((zone) => zone.active);
  const leastShade = active.length
    ? Math.min(...active.map((zone) => zone.proposalShadeFraction))
    : null;
  return {
    zones,
    leastProtectedIds: leastShade === null ? []
      : active.filter((zone) => zone.proposalShadeFraction - leastShade <= epsilon).map((zone) => zone.id),
    noGainIds: active.filter((zone) => zone.shadeFractionChange <= epsilon).map((zone) => zone.id),
    totalAvoidedPersonHours
  };
}
