import { comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const stepMinutes = 30;
const cellSize = 2;
const maximumCells = 4_096;
const maximumWork = 5_000_000;

function visibleRaw(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value, (_key, item) => (
      typeof item === 'bigint' || (typeof item === 'number' && !Number.isFinite(item)) ? String(item) : item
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

function validateBudget(scene, zone, zoneIndex) {
  const cells = Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize);
  const path = `scene.zones[${zoneIndex}]`;
  if (!Number.isFinite(cells) || cells > maximumCells) {
    throwIssues('WORK_BUDGET_EXCEEDED', [issue(path,
      `区域需要 ${cells} 个单元，超过 ${maximumCells} 个预算；不会自动降低分辨率。`, zone)]);
  }

  const occupiedHours = Math.max(0, Math.min(20, zone.end) - Math.max(6, zone.start));
  const timeSamples = occupiedHours > 0 ? Math.ceil(occupiedHours * 60 / stepMinutes) + 1 : 0;
  const fixedCount = scene.objects.filter((object) => !object.added).length;
  const work = cells * (timeSamples + 1) * (fixedCount + scene.objects.length + 2);
  if (!Number.isFinite(work) || work > maximumWork) {
    throwIssues('WORK_BUDGET_EXCEEDED', [issue(path,
      `区域估算需要 ${work} 次采样-物件步骤，超过 ${maximumWork} 次预算；不会自动降低分辨率。`, zone)]);
  }
}

export function compareZonePattern(scene, zoneId) {
  const issues = validateProject(scene);
  if (issues.length > 0) throwIssues('INVALID_SCENE', issues);

  if (typeof zoneId !== 'string'
    || zoneId.replace(/[\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '').length === 0) {
    throwIssues('INVALID_ARGUMENT', [issue('zoneId', '区域 ID 必须是非空字符串。', zoneId)]);
  }
  const zoneIndex = scene.zones.findIndex((zone) => zone.id === zoneId);
  if (zoneIndex === -1) {
    throwIssues('ZONE_NOT_FOUND', [issue('zoneId', '场景中找不到此使用区域。', zoneId)]);
  }
  const selected = scene.zones[zoneIndex];
  validateBudget(scene, selected, zoneIndex);

  const comparison = comparePlans({ ...scene, zones: [selected] }, {
    stepMinutes,
    cellSize,
    grid: false,
    zoneDetailId: zoneId
  });
  const baseline = comparison.baseline.zones[0];
  const proposal = comparison.proposal.zones[0];
  const result = {
    status: proposal.scheduledHours > 0 ? 'ready' : 'no-daylight',
    zoneId,
    sampling: { stepMinutes, cellSize },
    scheduledHours: proposal.scheduledHours,
    cells: [],
    baseline: null,
    proposal: null
  };
  if (result.status === 'no-daylight') return result;

  result.baseline = { exposureHours: baseline.exposureHours };
  result.proposal = { exposureHours: proposal.exposureHours };
  result.cells = comparison.baseline.zoneSpatial.cells.map((cell, index) => ({
    x: cell.x,
    z: cell.z,
    width: cell.width,
    depth: cell.depth,
    area: cell.area,
    baselineExposureHours: cell.exposureHours,
    proposalExposureHours: comparison.proposal.zoneSpatial.cells[index].exposureHours
  }));
  return result;
}
