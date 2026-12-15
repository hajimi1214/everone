import { comparePlans } from './analysis.mjs';
import { validateProject } from '../project.mjs';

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

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateDates(dates) {
  const issues = [];
  if (!Array.isArray(dates)) {
    issues.push(issue('dates', '日期清单必须是数组。', dates));
    return issues;
  }

  if (dates.length < 1 || dates.length > 12) {
    issues.push(issue('dates', '日期数量必须是 1 到 12 个。', dates));
  }

  const seen = new Set();
  for (const [index, date] of dates.entries()) {
    if (!isCalendarDate(date)) {
      issues.push(issue(`dates[${index}]`, '日期必须是有效的 YYYY-MM-DD 日历日期。', date));
    }
    if (seen.has(date)) {
      issues.push(issue(`dates[${index}]`, '日期不能重复。', date));
    }
    seen.add(date);
  }

  return issues;
}

function mappingPath(parent, key) {
  return `${parent}[${visibleRaw(key)}]`;
}

function isTransmissionRecord(value) {
  return isRecord(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function validateTreeTransmissions(treeTransmissions, dates, scene) {
  const issues = [];
  if (!isTransmissionRecord(treeTransmissions)) {
    issues.push(issue('options.treeTransmissions', '树透光率清单必须是对象。', treeTransmissions));
    return issues;
  }

  const selectedDates = new Set(dates.filter(isCalendarDate));
  const treeIds = new Set(Array.isArray(scene?.objects)
    ? scene.objects
      .filter((object) => isRecord(object) && object.kind === 'tree' && typeof object.id === 'string')
      .map((object) => object.id)
    : []);

  for (const date of Object.keys(treeTransmissions)) {
    const datePath = mappingPath('options.treeTransmissions', date);
    if (!isCalendarDate(date) || !selectedDates.has(date)) {
      issues.push(issue(datePath, '日期必须是本次对照所选的有效日期。', date));
    }

    const dateOverrides = treeTransmissions[date];
    if (!isTransmissionRecord(dateOverrides)) {
      issues.push(issue(datePath, '该日期的树透光率清单必须是对象。', dateOverrides));
      continue;
    }

    for (const treeId of Object.keys(dateOverrides)) {
      const treePath = mappingPath(datePath, treeId);
      const transmission = dateOverrides[treeId];
      if (!treeIds.has(treeId)) {
        issues.push(issue(treePath, '设施 ID 必须对应场景中的树。', treeId));
      }
      if (typeof transmission !== 'number' || !Number.isFinite(transmission)
        || transmission < 0 || transmission > 1) {
        issues.push(issue(treePath, '树的直射透光率必须是 0 到 1 之间的有限数值。', transmission));
      }
    }
  }

  return issues;
}

function validateOptions(options, dates, scene) {
  const issues = [];
  if (!isRecord(options)) {
    issues.push(issue('options', '采样选项必须是对象。', options));
    return { issues, stepMinutes: 30, cellSize: 2, treeTransmissions: undefined };
  }

  for (const key of Object.keys(options)) {
    if (!['stepMinutes', 'cellSize', 'treeTransmissions'].includes(key)) {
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

  const treeTransmissions = options.treeTransmissions;
  if (treeTransmissions !== undefined) {
    issues.push(...validateTreeTransmissions(treeTransmissions, Array.isArray(dates) ? dates : [], scene));
  }

  return { issues, stepMinutes, cellSize, treeTransmissions };
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

export function compareDates(scene, dates, options = { stepMinutes: 30, cellSize: 2 }) {
  const dateIssues = validateDates(dates);
  const sceneIssues = validateProject(scene);
  const { issues: optionIssues, stepMinutes, cellSize, treeTransmissions } = validateOptions(options, dates, scene);
  const issues = [...dateIssues, ...sceneIssues, ...optionIssues];
  if (issues.length > 0) throwIssues(issues);

  const entries = dates.map((date) => {
    const dateOverrides = treeTransmissions && Object.hasOwn(treeTransmissions, date)
      ? treeTransmissions[date]
      : {};
    const effectiveTransmissions = Object.fromEntries(scene.objects
      .filter((object) => object.kind === 'tree')
      .map((tree) => [tree.id, Object.hasOwn(dateOverrides, tree.id)
        ? dateOverrides[tree.id]
        : tree.transmission]));
    const dateScene = {
      ...scene,
      site: { ...scene.site, date },
      objects: scene.objects.map((object) => object.kind === 'tree'
        && Object.hasOwn(dateOverrides, object.id)
        ? { ...object, transmission: dateOverrides[object.id] }
        : object)
    };

    return {
      date,
      comparison: comparePlans(dateScene, { stepMinutes, cellSize, grid: false }),
      treeTransmissions: effectiveTransmissions
    };
  });

  return { entries, stepMinutes, cellSize };
}
