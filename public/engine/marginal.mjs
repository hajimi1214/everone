import { analyzePlan, comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

const resultNote = '每个反事实都固定其余当前干预；设施条件贡献受重叠与交互影响，通常不可相加。';
const maxWorkUnits = 5_000_000;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function visibleRaw(value) {
  let serialized;

  try {
    serialized = JSON.stringify(value, (_key, item) => {
      if (typeof item === 'number' && !Number.isFinite(item)) return String(item);
      return item;
    });
  } catch {
    serialized = JSON.stringify('<unserializable>');
  }

  if (serialized === undefined) serialized = JSON.stringify(String(value));

  return serialized.replace(/[\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, (character) => {
    if (character === ' ') return character;
    return character.split('').map((codeUnit) => `\\u${codeUnit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
  });
}

function issue(path, message, value) {
  const raw = visibleRaw(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function validateOptions(options) {
  const issues = [];
  if (!isRecord(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) {
    issues.push(issue('options', '采样选项必须是普通对象。', options));
    return { issues, stepMinutes: 30, cellSize: 2 };
  }

  for (const key of Object.keys(options)) {
    if (!['stepMinutes', 'cellSize'].includes(key)) {
      issues.push(issue(`options.${key}`, '不支持此采样选项。', options[key]));
    }
  }

  const stepMinutes = options.stepMinutes === undefined ? 30 : options.stepMinutes;
  const cellSize = options.cellSize === undefined ? 2 : options.cellSize;
  if (typeof stepMinutes !== 'number' || !Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    issues.push(issue('options.stepMinutes', '时间步长必须是有限正数。', stepMinutes));
  }
  if (typeof cellSize !== 'number' || !Number.isFinite(cellSize) || cellSize <= 0) {
    issues.push(issue('options.cellSize', '空间采样尺寸必须是有限正数。', cellSize));
  }

  return { issues, stepMinutes, cellSize };
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

function estimateWorkUnits(scene, { stepMinutes, cellSize }, addedCount) {
  const analysisCount = addedCount + 2;
  const objectCount = scene.objects.length + 1;
  let zoneWork = 0;

  for (const zone of scene.zones) {
    const samples = Math.ceil(zone.width / cellSize) * Math.ceil(zone.depth / cellSize);
    const occupiedHours = Math.max(0, Math.min(20, zone.end) - Math.max(6, zone.start));
    const intervals = occupiedHours > 0 ? Math.ceil(occupiedHours * 60 / stepMinutes) + 1 : 0;
    zoneWork += samples * (intervals + 1);
    if (!Number.isFinite(zoneWork)) return Infinity;
  }

  return zoneWork * objectCount * analysisCount;
}

export function compareFacilityRemovalEffects(scene, options = {}) {
  const sceneIssues = validateProject(scene);
  const { issues: optionIssues, stepMinutes, cellSize } = validateOptions(options);
  const issues = [...sceneIssues, ...optionIssues];
  if (issues.length > 0) throwIssues(issues);

  const addedFacilities = scene.objects.filter((object) => object.added);
  const sampling = { stepMinutes, cellSize };
  if (addedFacilities.length === 0) {
    return { status: 'no-added-facilities', sampling, facilities: [], note: resultNote };
  }

  const workUnits = estimateWorkUnits(scene, sampling, addedFacilities.length);
  if (!Number.isFinite(workUnits) || workUnits > maxWorkUnits) {
    throwIssues([issue('options', `估算逐设施计算量超过 ${maxWorkUnits.toLocaleString('en-US')} 个采样-物件步骤，请使用更粗的采样或简化场景。`, {
      stepMinutes,
      cellSize,
      estimatedWorkUnits: Number.isFinite(workUnits) ? workUnits : 'Infinity',
      maximum: maxWorkUnits
    })]);
  }

  const comparisonOptions = { ...sampling, grid: false };
  const comparison = {
    baseline: analyzePlan(scene, { ...comparisonOptions, includeAdded: false }),
    proposal: analyzePlan(scene, comparisonOptions)
  };
  comparison.avoidedPersonHours = Math.max(0,
    comparison.baseline.totalPersonHours - comparison.proposal.totalPersonHours);

  const proposalZones = new Map(comparison.proposal.zones.map((zone) => [zone.id, zone]));
  const facilities = addedFacilities.map((facility) => {
    const withoutScene = {
      ...scene,
      objects: scene.objects.filter((object) => object !== facility)
    };
    const withoutProposal = analyzePlan(withoutScene, comparisonOptions);
    const withoutZones = new Map(withoutProposal.zones.map((zone) => [zone.id, zone]));

    return {
      objectId: facility.id,
      kind: facility.kind,
      x: facility.x,
      z: facility.z,
      width: facility.width,
      depth: facility.depth,
      height: facility.height,
      transmission: facility.transmission,
      withoutFacilityProposalPersonHours: withoutProposal.totalPersonHours,
      conditionalAvoidedPersonHours: withoutProposal.totalPersonHours
        - comparison.proposal.totalPersonHours,
      zones: scene.zones.map((zone) => {
        const proposal = proposalZones.get(zone.id);
        const withoutFacility = withoutZones.get(zone.id);
        const shadeFractionsApplicable = proposal.scheduledHours > 0 && withoutFacility.scheduledHours > 0;
        const proposalShadeFraction = shadeFractionsApplicable ? proposal.shadeFraction : null;
        const withoutFacilityShadeFraction = shadeFractionsApplicable ? withoutFacility.shadeFraction : null;

        return {
          zoneId: zone.id,
          active: zone.people > 0 && shadeFractionsApplicable,
          proposalPersonHours: proposal.personHours,
          withoutFacilityPersonHours: withoutFacility.personHours,
          conditionalAvoidedPersonHours: withoutFacility.personHours - proposal.personHours,
          proposalShadeFraction,
          withoutFacilityShadeFraction,
          conditionalShadePoints: shadeFractionsApplicable
            ? (proposalShadeFraction - withoutFacilityShadeFraction) * 100
            : null
        };
      })
    };
  });

  return {
    status: 'ready',
    sampling,
    baselineTotalPersonHours: comparison.baseline.totalPersonHours,
    proposalTotalPersonHours: comparison.proposal.totalPersonHours,
    totalAvoidedPersonHours: comparison.avoidedPersonHours,
    facilities,
    note: resultNote
  };
}
