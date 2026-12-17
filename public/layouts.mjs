import { comparePlans } from './engine/analysis.mjs';
import { validateProject } from './project.mjs';

const stepMinutes = 30;
const cellSize = 2;

function validateScenes(entries) {
  const issues = entries.flatMap(([label, scene]) => validateProject(scene).map((issue) => ({
    ...issue,
    path: issue.path.replace(/^scene/, label)
  })));
  if (issues.length > 0) {
    const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
    error.issues = issues;
    throw error;
  }
}

function compareIds(first, second) {
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

function commonSignature(scene) {
  return JSON.stringify({
    schemaVersion: scene.schemaVersion,
    id: scene.id,
    title: scene.title,
    site: {
      latitude: scene.site.latitude,
      longitude: scene.site.longitude,
      utcOffset: scene.site.utcOffset,
      date: scene.site.date
    },
    bounds: { width: scene.bounds.width, depth: scene.bounds.depth },
    zones: scene.zones.map((zone) => ({
      id: zone.id,
      label: zone.label,
      color: zone.color,
      x: zone.x,
      z: zone.z,
      width: zone.width,
      depth: zone.depth,
      people: zone.people,
      start: zone.start,
      end: zone.end
    })).sort(compareIds),
    objects: scene.objects.filter((object) => !object.added).map((object) => ({
      id: object.id,
      kind: object.kind,
      x: object.x,
      z: object.z,
      width: object.width,
      depth: object.depth,
      height: object.height,
      transmission: object.transmission,
      added: object.added
    })).sort(compareIds)
  });
}

function addedSignature(scene) {
  return JSON.stringify(scene.objects.filter((object) => object.added).map((object) => JSON.stringify({
    kind: object.kind,
    width: object.width,
    depth: object.depth,
    height: object.height,
    transmission: object.transmission
  })).sort());
}

export function checkLayoutCompatibility(first, second) {
  validateScenes([['first', first], ['second', second]]);
  if (commonSignature(first) !== commonSignature(second)) {
    return {
      compatible: false,
      reason: '项目、场地、日期、活动区域或固定设施的共同假设不同，请恢复共同假设或重置布局对照。'
    };
  }
  if (addedSignature(first) !== addedSignature(second)) {
    return {
      compatible: false,
      reason: '新增设施的种类、数量、尺寸、高度或透光率不同，请使用相同设施配置进行布局对照。'
    };
  }
  return { compatible: true, reason: '共同假设与新增设施配置一致，可以比较布局。' };
}

export function captureLayout(scene) {
  validateScenes([['scene', scene]]);
  return structuredClone(scene);
}

export function compareLayouts(first, second) {
  const compatibility = checkLayoutCompatibility(first, second);
  if (!compatibility.compatible) throw new Error(compatibility.reason);

  const sceneA = structuredClone(first);
  const sceneB = structuredClone(second);
  const options = { stepMinutes, cellSize, grid: false };
  const a = { scene: sceneA, comparison: comparePlans(sceneA, options) };
  const b = { scene: sceneB, comparison: comparePlans(sceneB, options) };
  const baselineById = new Map(a.comparison.baseline.zones.map((zone) => [zone.id, zone]));
  const aById = new Map(a.comparison.proposal.zones.map((zone) => [zone.id, zone]));
  const bById = new Map(b.comparison.proposal.zones.map((zone) => [zone.id, zone]));
  const zones = sceneA.zones.map((zone) => {
    const baseline = baselineById.get(zone.id);
    const proposalA = aById.get(zone.id);
    const proposalB = bById.get(zone.id);
    return {
      id: zone.id,
      active: zone.people > 0 && baseline.scheduledHours > 0,
      baselineShadeFraction: baseline.shadeFraction,
      baselinePersonHours: baseline.personHours,
      aShadeFraction: proposalA.shadeFraction,
      bShadeFraction: proposalB.shadeFraction,
      aPersonHours: proposalA.personHours,
      bPersonHours: proposalB.personHours,
      shadeFractionChange: proposalB.shadeFraction - proposalA.shadeFraction,
      personHoursChange: proposalB.personHours - proposalA.personHours
    };
  });
  return {
    a,
    b,
    totalPersonHoursChange: b.comparison.proposal.totalPersonHours - a.comparison.proposal.totalPersonHours,
    zones,
    stepMinutes,
    cellSize
  };
}
