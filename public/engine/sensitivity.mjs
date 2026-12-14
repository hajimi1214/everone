function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readId(record, location) {
  if (typeof record?.id !== 'string' || record.id.trim() === '') {
    throw new TypeError(`${location}.id must be a non-empty string`);
  }
  return record.id;
}

function validateAlternativeZones(alternative, label, sceneIds) {
  if (!isRecord(alternative) || !isRecord(alternative.comparison)
    || !isRecord(alternative.comparison.proposal)
    || !Array.isArray(alternative.comparison.proposal.zones)) {
    throw new TypeError(`${label}.comparison.proposal.zones must be an array`);
  }

  const zonesById = new Map();
  alternative.comparison.proposal.zones.forEach((zone, index) => {
    const location = `${label}.comparison.proposal.zones[${index}]`;
    if (!isRecord(zone)) throw new TypeError(`${location} must be an object`);
    const id = readId(zone, location);
    if (zonesById.has(id)) throw new TypeError(`${location}.id duplicates ${id}`);
    if (!sceneIds.has(id)) throw new TypeError(`${location}.id references unknown zone ${id}`);
    if (typeof zone.exposureHours !== 'number' || !Number.isFinite(zone.exposureHours)) {
      throw new TypeError(`${location}.exposureHours must be finite`);
    }
    if (zone.exposureHours < 0) throw new RangeError(`${location}.exposureHours must be non-negative`);
    zonesById.set(id, zone.exposureHours);
  });

  for (const id of sceneIds) {
    if (!zonesById.has(id)) throw new TypeError(`${label} is missing zone ${id}`);
  }
  return zonesById;
}

function finiteSum(values, label) {
  let sum = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) throw new RangeError(`${label} exceeds the finite numeric range`);
    sum += value;
    if (!Number.isFinite(sum)) throw new RangeError(`${label} exceeds the finite numeric range`);
  }
  return sum;
}

export function compareOccupancyRanges(scene, alternatives, percentage = 25) {
  if (!isRecord(scene) || !Array.isArray(scene.zones)) {
    throw new TypeError('scene.zones must be an array');
  }
  if (typeof percentage !== 'number' || !Number.isFinite(percentage)) {
    throw new TypeError('percentage must be finite');
  }
  if (percentage < 0 || percentage > 100) throw new RangeError('percentage must be from 0 to 100');
  if (!isRecord(alternatives)) throw new TypeError('alternatives must contain fair and total results');

  const sceneZones = [];
  const sceneIds = new Set();
  scene.zones.forEach((zone, index) => {
    const location = `scene.zones[${index}]`;
    if (!isRecord(zone)) throw new TypeError(`${location} must be an object`);
    const id = readId(zone, location);
    if (sceneIds.has(id)) throw new TypeError(`${location}.id duplicates ${id}`);
    if (typeof zone.people !== 'number' || !Number.isFinite(zone.people)) {
      throw new TypeError(`${location}.people must be finite`);
    }
    if (zone.people < 0) throw new RangeError(`${location}.people must be non-negative`);
    sceneIds.add(id);
    sceneZones.push(zone);
  });

  const fairExposureById = validateAlternativeZones(alternatives.fair, 'alternatives.fair', sceneIds);
  const totalExposureById = validateAlternativeZones(alternatives.total, 'alternatives.total', sceneIds);
  const scale = percentage / 100;
  const ranges = sceneZones.map((zone, index) => {
    const nominal = zone.people;
    const minimum = percentage === 0 ? nominal : Math.max(0, Math.floor(nominal * (1 - scale)));
    const maximum = percentage === 0 ? nominal : Math.ceil(nominal * (1 + scale));
    if (percentage > 0 && (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum))) {
      throw new RangeError(`scene.zones[${index}] occupancy range exceeds the safe integer range`);
    }
    const coefficient = fairExposureById.get(zone.id) - totalExposureById.get(zone.id);
    if (!Number.isFinite(coefficient)) {
      throw new RangeError(`scene.zones[${index}] exposure difference exceeds the finite numeric range`);
    }
    return { id: zone.id, nominal, minimum, maximum, coefficient, criticalCount: null };
  });

  const nominalContributions = ranges.map(({ coefficient, nominal }) => coefficient * nominal);
  const minimumCountEntries = ranges.map(({ id, nominal, minimum, maximum, coefficient }) => [
    id,
    coefficient > 0 ? minimum : coefficient < 0 ? maximum : nominal
  ]);
  const maximumCountEntries = ranges.map(({ id, nominal, minimum, maximum, coefficient }) => [
    id,
    coefficient > 0 ? maximum : coefficient < 0 ? minimum : nominal
  ]);
  const minimumCounts = Object.fromEntries(minimumCountEntries);
  const maximumCounts = Object.fromEntries(maximumCountEntries);
  const minimumContributions = ranges.map(({ id, coefficient }) => coefficient * minimumCounts[id]);
  const maximumContributions = ranges.map(({ id, coefficient }) => coefficient * maximumCounts[id]);
  const nominalDifference = finiteSum(nominalContributions, 'nominalDifference');
  const minimumDifference = finiteSum(minimumContributions, 'minimumDifference');
  const maximumDifference = finiteSum(maximumContributions, 'maximumDifference');

  ranges.forEach((range, index) => {
    if (range.coefficient === 0) return;
    const otherDifference = finiteSum(
      nominalContributions.filter((_, contributionIndex) => contributionIndex !== index),
      `criticalCount for ${range.id}`
    );
    const root = -otherDifference / range.coefficient;
    if (Number.isFinite(root) && root >= 0) range.criticalCount = root === 0 ? 0 : root;
  });

  const stability = minimumDifference > 0
    ? 'total'
    : maximumDifference < 0
      ? 'fair'
      : minimumDifference === 0 && maximumDifference === 0
        ? 'tie'
        : 'sensitive';

  return {
    percentage,
    nominalDifference,
    minimumDifference,
    maximumDifference,
    stability,
    ranges,
    minimumCounts,
    maximumCounts
  };
}
