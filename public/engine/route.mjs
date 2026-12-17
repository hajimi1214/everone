import { transmissionAt } from './geometry.mjs';
import { sunPosition } from './solar.mjs';
import { validateProject } from '../project.mjs';

const minimumLengthMetres = 1e-6;
const maxStepMetres = 0.5;
const maximumSamples = 2_048;
const maximumObjectChecks = 250_000;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function visibleRaw(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value, (_key, item) => (
      typeof item === 'number' && !Number.isFinite(item) ? String(item) : item
    ));
  } catch {
    serialized = JSON.stringify('<unserializable>');
  }
  if (serialized === undefined) serialized = JSON.stringify(String(value));

  return serialized.replace(/[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (character) => {
    if (character === ' ') return character;
    return character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  });
}

function issue(path, message, value) {
  const raw = visibleRaw(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function throwIssues(code, issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.code = code;
  error.issues = issues;
  throw error;
}

function validateRoute(route, bounds) {
  const issues = [];
  if (!isRecord(route)) return [issue('route', '地面线段必须包含起点和终点。', route)];

  for (const endpoint of ['start', 'end']) {
    const point = route[endpoint];
    const path = `route.${endpoint}`;
    if (!isRecord(point)) {
      issues.push(issue(path, '端点必须是包含 x、z 米坐标的对象。', point));
      continue;
    }

    for (const [axis, dimension] of [['x', 'width'], ['z', 'depth']]) {
      const value = point[axis];
      const maximum = bounds?.[dimension];
      if (!Number.isFinite(value)) {
        issues.push(issue(`${path}.${axis}`, '端点坐标必须是有限米数。', value));
      } else if (Number.isFinite(maximum) && maximum > 0 && (value < 0 || value > maximum)) {
        issues.push(issue(`${path}.${axis}`, `端点坐标必须在场地边界 0 到 ${maximum} 米之间。`, value));
      }
    }
  }
  return issues;
}

function segmentTouchesBuilding(start, end, building) {
  let entry = 0;
  let exit = 1;

  // Clip the whole closed segment: midpoint tests miss tangencies and narrow footprints.
  for (const [axis, dimension] of [['x', 'width'], ['z', 'depth']]) {
    const minimum = building[axis] - building[dimension] / 2;
    const maximum = building[axis] + building[dimension] / 2;
    const direction = end[axis] - start[axis];
    if (direction === 0) {
      if (start[axis] < minimum || start[axis] > maximum) return false;
      continue;
    }

    const first = (minimum - start[axis]) / direction;
    const second = (maximum - start[axis]) / direction;
    entry = Math.max(entry, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
    if (entry > exit) return false;
  }
  return true;
}

function sunlitSegments(samples, transmissionKey) {
  const segments = [];
  for (const sample of samples) {
    if (sample[transmissionKey] <= 0) continue;
    const previous = segments.at(-1);
    if (previous && previous.toMetres === sample.fromMetres) previous.toMetres = sample.toMetres;
    else segments.push({ fromMetres: sample.fromMetres, toMetres: sample.toMetres });
  }
  return segments.map((segment) => ({ ...segment, lengthMetres: segment.toMetres - segment.fromMetres }));
}

export function compareRouteAtTime(scene, route, hour) {
  const issues = [
    ...validateProject(scene),
    ...validateRoute(route, scene?.bounds)
  ];
  if (!Number.isFinite(hour) || hour < 0 || hour > 24) {
    issues.push(issue('hour', '当地民用时刻必须是 0 到 24 小时之间的有限数值。', hour));
  }
  if (issues.length > 0) throwIssues('INVALID_INPUT', issues);

  const start = { x: route.start.x, z: route.start.z };
  const end = { x: route.end.x, z: route.end.z };
  const deltaX = end.x - start.x;
  const deltaZ = end.z - start.z;
  const lengthMetres = Math.hypot(deltaX, deltaZ);
  if (lengthMetres <= minimumLengthMetres) {
    throwIssues('ROUTE_TOO_SHORT', [issue('route', '线段长度必须大于 0.000001 米。', route)]);
  }

  const buildingIssues = [];
  for (const [index, object] of scene.objects.entries()) {
    if (object.kind === 'building' && segmentTouchesBuilding(start, end, object)) {
      buildingIssues.push(issue(`scene.objects[${index}]`, '线段不能接触或穿过此建筑的闭合占地。', object));
    }
  }
  if (buildingIssues.length > 0) {
    throwIssues('ROUTE_INTERSECTS_BUILDING', [
      issue('route', '线段与建筑占地相交或相切。', route),
      ...buildingIssues
    ]);
  }

  const sampleCount = Math.ceil(lengthMetres / maxStepMetres);
  if (sampleCount > maximumSamples) {
    throwIssues('ROUTE_BUDGET_EXCEEDED', [issue('route',
      `线段需要 ${sampleCount} 段采样，超过 ${maximumSamples} 段预算；不会自动降低分辨率。`, route)]);
  }
  const baselineObjects = scene.objects.filter((object) => !object.added);
  const objectChecks = sampleCount * (baselineObjects.length + scene.objects.length);
  if (objectChecks > maximumObjectChecks) {
    throwIssues('ROUTE_BUDGET_EXCEEDED', [
      issue('route', `线段需要 ${sampleCount} 段采样。`, route),
      issue('scene.objects.length',
        `基线与方案合计需要 ${sampleCount} × (${baselineObjects.length} + ${scene.objects.length}) = ${objectChecks} 次线段/设施检查，超过 ${maximumObjectChecks} 次预算。`,
        scene.objects.length)
    ]);
  }

  const sun = sunPosition(scene.site, hour);
  const result = {
    status: sun.up > 0 && sun.altitude > 0 ? 'ready' : 'no-sun',
    route: { start, end },
    context: {
      site: {
        latitude: scene.site.latitude,
        longitude: scene.site.longitude,
        utcOffset: scene.site.utcOffset,
        date: scene.site.date
      },
      hour
    },
    lengthMetres,
    sampling: { method: 'midpoint', maxStepMetres, stepMetres: null, sampleCount: 0 },
    baseline: { equivalentSunlitMetres: 0, meanTransmission: null, sunlitSegments: null, longestSunlitSegmentMetres: null },
    proposal: { equivalentSunlitMetres: 0, meanTransmission: null, sunlitSegments: null, longestSunlitSegmentMetres: null },
    avoidedEquivalentSunlitMetres: 0,
    samples: []
  };
  if (result.status === 'no-sun') return result;

  const stepMetres = lengthMetres / sampleCount;
  result.sampling.stepMetres = stepMetres;
  result.sampling.sampleCount = sampleCount;
  let baselineSum = 0;
  let proposalSum = 0;
  for (let index = 0; index < sampleCount; index += 1) {
    const fraction = (index + 0.5) / sampleCount;
    const x = start.x + deltaX * fraction;
    const z = start.z + deltaZ * fraction;
    const baselineTransmission = transmissionAt(x, z, baselineObjects, sun);
    const proposalTransmission = transmissionAt(x, z, scene.objects, sun);
    baselineSum += baselineTransmission;
    proposalSum += proposalTransmission;
    result.samples.push({
      fromMetres: index * stepMetres,
      toMetres: index === sampleCount - 1 ? lengthMetres : (index + 1) * stepMetres,
      baselineTransmission,
      proposalTransmission
    });
  }

  const baselineMean = baselineSum / sampleCount;
  const proposalMean = proposalSum / sampleCount;
  const baselineSegments = sunlitSegments(result.samples, 'baselineTransmission');
  const proposalSegments = sunlitSegments(result.samples, 'proposalTransmission');
  result.baseline = {
    equivalentSunlitMetres: lengthMetres * baselineMean,
    meanTransmission: baselineMean,
    sunlitSegments: baselineSegments,
    longestSunlitSegmentMetres: Math.max(0, ...baselineSegments.map((segment) => segment.lengthMetres))
  };
  result.proposal = {
    equivalentSunlitMetres: lengthMetres * proposalMean,
    meanTransmission: proposalMean,
    sunlitSegments: proposalSegments,
    longestSunlitSegmentMetres: Math.max(0, ...proposalSegments.map((segment) => segment.lengthMetres))
  };
  result.avoidedEquivalentSunlitMetres = result.baseline.equivalentSunlitMetres - result.proposal.equivalentSunlitMetres;
  return result;
}
