const PROJECT_FORMAT = 'commonshade';
const PROJECT_FORMAT_VERSION = 1;
const STORAGE_KEY = 'commonshade.project';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasText(value) {
  return typeof value === 'string'
    && value.replace(/[\p{White_Space}\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '').length > 0;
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

function makeIssue(path, message, value) {
  const raw = visibleRaw(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function throwIssues(issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.issues = issues;
  throw error;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateDimension(value) {
  return isFiniteNumber(value) && value > 0;
}

function validateRectangle(rectangle, path, bounds, issues) {
  const fields = ['x', 'z', 'width', 'depth'];
  const valid = {};

  for (const field of fields) {
    const value = rectangle[field];
    const fieldPath = `${path}.${field}`;
    const isValid = field === 'width' || field === 'depth'
      ? validateDimension(value)
      : isFiniteNumber(value);

    if (!isValid) {
      issues.push(makeIssue(fieldPath, field === 'width' || field === 'depth'
        ? '尺寸必须是大于零的有限米数。'
        : '位置必须是有限米数。', value));
    } else {
      valid[field] = value;
    }
  }

  const fits = bounds
    && fields.every((field) => Object.hasOwn(valid, field))
    && valid.x - valid.width / 2 >= 0
    && valid.z - valid.depth / 2 >= 0
    && valid.x + valid.width / 2 <= bounds.width
    && valid.z + valid.depth / 2 <= bounds.depth;

  if (bounds && fields.every((field) => Object.hasOwn(valid, field)) && !fits) {
    issues.push(makeIssue(path, '矩形轮廓必须完整落在场地边界内。', rectangle));
  }

  return fits ? valid : null;
}

function rectanglesOverlap(first, second) {
  return Math.abs(first.x - second.x) * 2 < first.width + second.width
    && Math.abs(first.z - second.z) * 2 < first.depth + second.depth;
}

export function validateProject(scene) {
  const issues = [];

  if (!isRecord(scene)) {
    return [makeIssue('scene', '项目必须是一个场景对象。', scene)];
  }

  if (scene.schemaVersion !== 1) {
    issues.push(makeIssue('scene.schemaVersion', '只支持场景版本 1。', scene.schemaVersion));
  }

  for (const field of ['id', 'title']) {
    const value = scene[field];
    if (!hasText(value)) {
      issues.push(makeIssue(`scene.${field}`, '请填写非空文本。', value));
    }
  }

  const site = scene.site;
  if (!isRecord(site)) {
    issues.push(makeIssue('scene.site', '场地位置与日期必须完整填写。', site));
  } else {
    const coordinates = [
      ['latitude', -90, 90, '纬度必须在 -90 到 90 度之间。'],
      ['longitude', -180, 180, '经度必须在 -180 到 180 度之间。'],
      ['utcOffset', -12, 14, '固定时区偏移必须在 UTC−12 到 UTC+14 小时之间。'],
    ];

    for (const [field, minimum, maximum, message] of coordinates) {
      const value = site[field];
      if (!isFiniteNumber(value) || value < minimum || value > maximum) {
        issues.push(makeIssue(`scene.site.${field}`, message, value));
      }
    }

    if (!validateDate(site.date)) {
      issues.push(makeIssue('scene.site.date', '日期必须是有效的 YYYY-MM-DD 日历日期。', site.date));
    }
  }

  const boundsValue = scene.bounds;
  let bounds = null;
  if (!isRecord(boundsValue)) {
    issues.push(makeIssue('scene.bounds', '请填写场地宽度与深度。', boundsValue));
  } else {
    const widthValid = validateDimension(boundsValue.width);
    const depthValid = validateDimension(boundsValue.depth);

    if (!widthValid) {
      issues.push(makeIssue('scene.bounds.width', '场地宽度必须是大于零的有限米数。', boundsValue.width));
    }
    if (!depthValid) {
      issues.push(makeIssue('scene.bounds.depth', '场地深度必须是大于零的有限米数。', boundsValue.depth));
    }
    if (widthValid && depthValid) bounds = { width: boundsValue.width, depth: boundsValue.depth };
  }

  if (!Array.isArray(scene.objects)) {
    issues.push(makeIssue('scene.objects', '设施清单必须是数组。', scene.objects));
  }
  if (!Array.isArray(scene.zones)) {
    issues.push(makeIssue('scene.zones', '使用区域清单必须是数组。', scene.zones));
  }

  const seenIds = new Set();
  const buildings = [];
  const zones = [];

  if (Array.isArray(scene.objects)) {
    for (const [index, object] of scene.objects.entries()) {
      const path = `scene.objects[${index}]`;
      if (!isRecord(object)) {
        issues.push(makeIssue(path, '设施必须是对象。', object));
        continue;
      }

      if (!hasText(object.id)) {
        issues.push(makeIssue(`${path}.id`, '请填写非空设施 ID。', object.id));
      } else if (seenIds.has(object.id)) {
        issues.push(makeIssue(`${path}.id`, '设施与使用区域的 ID 必须全局唯一。', object.id));
      } else {
        seenIds.add(object.id);
      }

      if (!['building', 'tree', 'sail'].includes(object.kind)) {
        issues.push(makeIssue(`${path}.kind`, '设施类型必须是 building、tree 或 sail。', object.kind));
      }

      const rectangle = validateRectangle(object, path, bounds, issues);
      if (rectangle && object.kind === 'building') buildings.push({ ...rectangle, path });

      if (!validateDimension(object.height)) {
        issues.push(makeIssue(`${path}.height`, '高度必须是大于零的有限米数。', object.height));
      }

      if (!isFiniteNumber(object.transmission) || object.transmission < 0 || object.transmission > 1) {
        issues.push(makeIssue(`${path}.transmission`, '透光率必须是 0 到 1 之间的数值。', object.transmission));
      } else if (object.kind === 'building' && object.transmission !== 0) {
        issues.push(makeIssue(`${path}.transmission`, '建筑物必须不透光，透光率为 0。', object.transmission));
      }

      if (typeof object.added !== 'boolean') {
        issues.push(makeIssue(`${path}.added`, '请标明设施是否为新增方案。', object.added));
      }
    }
  }

  if (Array.isArray(scene.zones)) {
    for (const [index, zone] of scene.zones.entries()) {
      const path = `scene.zones[${index}]`;
      if (!isRecord(zone)) {
        issues.push(makeIssue(path, '使用区域必须是对象。', zone));
        continue;
      }

      if (!hasText(zone.id)) {
        issues.push(makeIssue(`${path}.id`, '请填写非空区域 ID。', zone.id));
      } else if (seenIds.has(zone.id)) {
        issues.push(makeIssue(`${path}.id`, '设施与使用区域的 ID 必须全局唯一。', zone.id));
      } else {
        seenIds.add(zone.id);
      }

      if (!hasText(zone.label)) {
        issues.push(makeIssue(`${path}.label`, '请填写区域名称。', zone.label));
      }
      if (typeof zone.color !== 'string' || zone.color.length !== 7 || !/^#[\da-f]{6}$/i.test(zone.color)) {
        issues.push(makeIssue(`${path}.color`, '区域颜色请使用 #RRGGBB 格式。', zone.color));
      }

      const rectangle = validateRectangle(zone, path, bounds, issues);
      if (rectangle) zones.push({ ...rectangle, path, value: zone });

      if (!Number.isSafeInteger(zone.people) || zone.people < 0) {
        issues.push(makeIssue(`${path}.people`, '人数必须是 0 或更大的整数。', zone.people));
      }

      for (const field of ['start', 'end']) {
        const value = zone[field];
        if (!isFiniteNumber(value) || value < 0 || value > 24) {
          issues.push(makeIssue(`${path}.${field}`, '时刻必须在 0 到 24 小时之间。', value));
        }
      }
      if (isFiniteNumber(zone.start) && isFiniteNumber(zone.end)
        && zone.start >= 0 && zone.start <= 24 && zone.end >= 0 && zone.end <= 24
        && zone.start >= zone.end) {
        issues.push(makeIssue(`${path}.end`, '结束时刻必须晚于开始时刻。', zone.end));
      }
    }
  }

  for (const zone of zones) {
    for (const building of buildings) {
      if (rectanglesOverlap(zone, building)) {
        issues.push(makeIssue(zone.path, `使用区域不能与建筑物占地重叠（建筑 ${building.path}）。`, zone.value));
      }
    }
  }

  return issues;
}

export function parseProject(text) {
  if (typeof text !== 'string') {
    throwIssues([makeIssue('project', '项目文件内容必须是文本。', text)]);
  }

  let document;
  try {
    document = JSON.parse(text);
  } catch {
    throwIssues([makeIssue('project', '无法读取项目 JSON，请检查文件内容。', text)]);
  }

  if (!isRecord(document)) {
    throwIssues([makeIssue('project', '项目文件必须是 JSON 对象。', document)]);
  }

  const formatIssues = [];
  if (document.format !== PROJECT_FORMAT) {
    formatIssues.push(makeIssue('format', '文件格式不属于共荫项目。', document.format));
  }
  if (document.formatVersion !== PROJECT_FORMAT_VERSION) {
    formatIssues.push(makeIssue('formatVersion', `只支持导入格式版本 ${PROJECT_FORMAT_VERSION}。`, document.formatVersion));
  }
  if (formatIssues.length > 0) throwIssues(formatIssues);

  const issues = validateProject(document.scene);
  if (issues.length > 0) throwIssues(issues);
  return document.scene;
}

export function exportProject(scene) {
  const issues = validateProject(scene);
  if (issues.length > 0) throwIssues(issues);

  let text;
  try {
    text = JSON.stringify({
      format: PROJECT_FORMAT,
      formatVersion: PROJECT_FORMAT_VERSION,
      scene,
    }, null, 2);
  } catch {
    throwIssues([makeIssue('scene', '项目包含无法导出的数据。', '<unserializable>')]);
  }

  parseProject(text);
  return text;
}

export function saveProject(scene) {
  const text = exportProject(scene);

  try {
    globalThis.localStorage.setItem(STORAGE_KEY, text);
  } catch {
    throwIssues([makeIssue('storage', '无法保存到此浏览器的本地存储。', '<unavailable>')]);
  }
}

export function loadSavedProject() {
  let text;
  try {
    text = globalThis.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }

  if (text === null || text === undefined) return null;

  try {
    return parseProject(text);
  } catch {
    return null;
  }
}
