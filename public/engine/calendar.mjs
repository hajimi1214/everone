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

function validateOptions(options) {
  const issues = [];
  if (!isRecord(options)) {
    issues.push(issue('options', '采样选项必须是对象。', options));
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

export function compareDates(scene, dates, options = { stepMinutes: 30, cellSize: 2 }) {
  const dateIssues = validateDates(dates);
  const sceneIssues = validateProject(scene);
  const { issues: optionIssues, stepMinutes, cellSize } = validateOptions(options);
  const issues = [...dateIssues, ...sceneIssues, ...optionIssues];
  if (issues.length > 0) throwIssues(issues);

  const entries = dates.map((date) => ({
    date,
    comparison: comparePlans({
      ...scene,
      site: { ...scene.site, date }
    }, { stepMinutes, cellSize, grid: false })
  }));

  return { entries, stepMinutes, cellSize };
}
