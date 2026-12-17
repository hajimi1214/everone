import { sunPosition } from '../../public/engine/solar.mjs';
import { validateProject } from '../../public/project.mjs';

const dayStart = 6;
const dayEnd = 20;
const limits = Object.freeze({
  objects: 24,
  zones: 32,
  treeSegments: 256,
  zoneIntervals: 2_048,
  cellsPerPass: 4_096,
  createdPieces: 200_000,
  vertexTests: 5_000_000,
  minimumDimensionMetres: 1e-6,
  maximumCoordinateMetres: 1e6,
  maximumProjectionMetres: 1e9
});

function visibleRaw(value) {
  let serialized;
  try {
    serialized = JSON.stringify(value, (_key, item) => (
      typeof item === 'number' && !Number.isFinite(item) ? String(item) : item
    ));
  } catch {
    serialized = '"<unserializable>"';
  }
  return (serialized ?? JSON.stringify(String(value))).replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu,
    (character) => character.split('').map((unit) => (
      `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`
    )).join('')
  );
}

function issue(path, message, value) {
  const raw = visibleRaw(value);
  return { path, message: `${message} 原值 ${raw}`, raw };
}

function fail(code, issues) {
  const error = new Error(issues.map(({ path, message }) => `${path}: ${message}`).join('\n'));
  error.code = code;
  error.issues = issues;
  throw error;
}

function validateInputs(scene, options) {
  const issues = validateProject(scene);
  const settings = options !== null && typeof options === 'object' && !Array.isArray(options)
    ? options : {};
  if (settings !== options) issues.push(issue('options', '参数必须是对象。', options));

  const treeSegments = settings.treeSegments === undefined ? 32 : settings.treeSegments;
  const stepMinutes = settings.stepMinutes === undefined ? 30 : settings.stepMinutes;
  if (!Number.isInteger(treeSegments) || treeSegments < 3 || treeSegments > limits.treeSegments) {
    issues.push(issue('options.treeSegments', `树冠边数必须是 3 到 ${limits.treeSegments} 的整数。`, treeSegments));
  }
  if (!Number.isFinite(stepMinutes) || stepMinutes < 1 || stepMinutes > 120) {
    issues.push(issue('options.stepMinutes', '时间步长必须是 1 到 120 之间的有限分钟数。', stepMinutes));
  }
  for (const key of Object.keys(settings)) {
    if (!['treeSegments', 'stepMinutes'].includes(key)) {
      issues.push(issue(`options.${key}`, '不支持此参数。', settings[key]));
    }
  }
  if (issues.length > 0) fail('INVALID_INPUT', issues);

  const sizeIssues = [];
  for (const field of ['width', 'depth']) {
    if (scene.bounds[field] < limits.minimumDimensionMetres
      || scene.bounds[field] > limits.maximumCoordinateMetres) {
      sizeIssues.push(issue(`scene.bounds.${field}`, '超出研究原型的几何数值范围。', scene.bounds[field]));
    }
  }
  for (const collection of ['objects', 'zones']) {
    if (scene[collection].length > limits[collection]) {
      sizeIssues.push(issue(`scene.${collection}.length`, `最多允许 ${limits[collection]} 项。`, scene[collection].length));
    }
    for (const [index, record] of scene[collection].entries()) {
      const dimensions = collection === 'objects' ? ['width', 'depth', 'height'] : ['width', 'depth'];
      for (const field of dimensions) {
        if (record[field] < limits.minimumDimensionMetres || record[field] > limits.maximumCoordinateMetres) {
          sizeIssues.push(issue(`scene.${collection}[${index}].${field}`, '超出研究原型的几何数值范围。', record[field]));
        }
      }
    }
  }
  if (sizeIssues.length > 0) fail('WORK_LIMIT', sizeIssues);
  return { treeSegments, stepMinutes };
}

function intervals(start, end, stepMinutes) {
  const result = [];
  const stepHours = stepMinutes / 60;
  const count = Math.ceil((dayEnd - dayStart) / stepHours);
  for (let index = 0; index < count; index += 1) {
    const from = Math.max(start, dayStart + index * stepHours);
    const to = Math.min(end, dayEnd, dayStart + (index + 1) * stepHours);
    if (to > from) result.push({ midpoint: (from + to) / 2, duration: to - from });
  }
  return result;
}

function spend(work, field, amount) {
  work[field] += amount;
  if (work[field] > limits[field]) {
    fail('WORK_LIMIT', [issue(`work.${field}`, `超过计算预算 ${limits[field]}；未返回部分结果。`, work[field])]);
  }
}

function add(sum, value) {
  const corrected = value - sum.correction;
  const next = sum.value + corrected;
  sum.correction = (next - sum.value) - corrected;
  sum.value = next;
}

function accumulator() {
  return { value: 0, correction: 0 };
}

function cross(first, second, point) {
  return (second.x - first.x) * (point.z - first.z)
    - (second.z - first.z) * (point.x - first.x);
}

function rectangle(centerX, centerZ, width, depth) {
  return [
    { x: centerX - width / 2, z: centerZ - depth / 2 },
    { x: centerX + width / 2, z: centerZ - depth / 2 },
    { x: centerX + width / 2, z: centerZ + depth / 2 },
    { x: centerX - width / 2, z: centerZ + depth / 2 }
  ];
}

function convexHull(points) {
  const sorted = [...points].sort((first, second) => first.x - second.x || first.z - second.z);
  function chain(sequence) {
    const result = [];
    for (const point of sequence) {
      while (result.length >= 2 && cross(result.at(-2), result.at(-1), point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  }
  return [...chain(sorted), ...chain([...sorted].reverse())];
}

function area(polygon) {
  const sum = accumulator();
  for (let index = 1; index + 1 < polygon.length; index += 1) {
    add(sum, cross(polygon[0], polygon[index], polygon[index + 1]) / 2);
  }
  return Math.max(0, sum.value);
}

function boundingBox(polygon) {
  return {
    left: Math.min(...polygon.map((point) => point.x)),
    right: Math.max(...polygon.map((point) => point.x)),
    top: Math.min(...polygon.map((point) => point.z)),
    bottom: Math.max(...polygon.map((point) => point.z))
  };
}

function boxesOverlap(first, second) {
  return first.left < second.right && first.right > second.left
    && first.top < second.bottom && first.bottom > second.top;
}

function splitHalfPlane(polygon, first, second, work) {
  spend(work, 'vertexTests', polygon.length);
  const inside = [];
  const outside = [];
  let previous = polygon.at(-1);
  let previousDistance = cross(first, second, previous);
  for (const current of polygon) {
    const currentDistance = cross(first, second, current);
    if ((previousDistance < 0 && currentDistance > 0)
      || (previousDistance > 0 && currentDistance < 0)) {
      const fraction = previousDistance / (previousDistance - currentDistance);
      const intersection = {
        x: previous.x + fraction * (current.x - previous.x),
        z: previous.z + fraction * (current.z - previous.z)
      };
      inside.push(intersection);
      outside.push(intersection);
    }
    if (currentDistance >= 0) inside.push(current);
    if (currentDistance <= 0) outside.push(current);
    previous = current;
    previousDistance = currentDistance;
  }
  return { inside, outside };
}

function clipConvex(polygon, clip, work) {
  let remaining = polygon;
  for (let index = 0; index < clip.length && remaining.length >= 3; index += 1) {
    remaining = splitHalfPlane(remaining, clip[index], clip[(index + 1) % clip.length], work).inside;
  }
  return area(remaining) > 0 ? remaining : [];
}

function projectObject(object, zone, sun, treeSegments, enclosing) {
  const shiftX = -object.height * sun.east / sun.up;
  const shiftZ = object.height * sun.north / sun.up;
  if (![shiftX, shiftZ].every((value) => Number.isFinite(value)
    && Math.abs(value) <= limits.maximumProjectionMetres)) {
    fail('NUMERICAL_LIMIT', [issue(`projection[${JSON.stringify(object.id)}]`, '投影超出浮点几何研究范围。', { shiftX, shiftZ })]);
  }
  const centerX = object.x - zone.x;
  const centerZ = object.z - zone.z;
  const roof = rectangle(centerX + shiftX, centerZ + shiftZ, object.width, object.depth);
  if (object.kind === 'sail') return roof;
  if (object.kind === 'building') {
    return convexHull([...rectangle(centerX, centerZ, object.width, object.depth), ...roof]);
  }

  const scale = enclosing ? 1 / Math.cos(Math.PI / treeSegments) : 1;
  const phase = enclosing ? Math.PI / treeSegments : 0;
  return Array.from({ length: treeSegments }, (_unused, index) => {
    const angle = phase + 2 * Math.PI * index / treeSegments;
    return {
      x: centerX + shiftX + object.width / 2 * scale * Math.cos(angle),
      z: centerZ + shiftZ + object.depth / 2 * scale * Math.sin(angle)
    };
  });
}

function partitionCell(cell, shadow, transmission, work) {
  let remaining = cell.polygon;
  const outsidePieces = [];
  for (let index = 0; index < shadow.length; index += 1) {
    const split = splitHalfPlane(remaining, shadow[index], shadow[(index + 1) % shadow.length], work);
    if (area(split.outside) > 0) outsidePieces.push(split.outside);
    remaining = split.inside;
    if (area(remaining) === 0) return { cells: [cell], loss: 0 };
  }

  const cells = outsidePieces.map((polygon) => ({
    polygon, bounds: boundingBox(polygon), transmission: cell.transmission
  }));
  cells.push({
    polygon: remaining,
    bounds: boundingBox(remaining),
    transmission: cell.transmission * transmission
  });
  spend(work, 'createdPieces', cells.length);
  return { cells, loss: area(remaining) * cell.transmission * (1 - transmission) };
}

function directArea(scene, zone, sun, treeSegments, enclosing, work) {
  const zonePolygon = rectangle(0, 0, zone.width, zone.depth);
  const zoneBounds = boundingBox(zonePolygon);
  const zoneArea = zone.width * zone.depth;
  const loss = accumulator();
  let cells = [{ polygon: zonePolygon, bounds: zoneBounds, transmission: 1 }];
  for (const object of scene.objects) {
    if (object.transmission === 1) continue;
    const projected = projectObject(object, zone, sun, treeSegments, enclosing);
    if (!boxesOverlap(boundingBox(projected), zoneBounds)) continue;
    const shadow = clipConvex(projected, zonePolygon, work);
    if (shadow.length === 0) continue;
    const shadowBounds = boundingBox(shadow);
    const nextCells = [];
    for (const cell of cells) {
      if (cell.transmission === 0 || !boxesOverlap(cell.bounds, shadowBounds)) nextCells.push(cell);
      else {
        const partition = partitionCell(cell, shadow, object.transmission, work);
        nextCells.push(...partition.cells);
        add(loss, partition.loss);
      }
      if (nextCells.length > limits.cellsPerPass) {
        fail('WORK_LIMIT', [issue('work.cellsPerPass', '多边形分片超出预算；未返回部分结果。', nextCells.length)]);
      }
    }
    cells = nextCells;
    work.peakCells = Math.max(work.peakCells, cells.length);
  }
  return Math.max(0, Math.min(zoneArea, zoneArea - loss.value));
}

export function analyzeSpatialBrackets(scene, options = {}) {
  const { treeSegments, stepMinutes } = validateInputs(scene, options);
  const zoneWork = scene.zones.map((zone) => ({
    zone,
    intervals: intervals(Math.max(dayStart, zone.start), Math.min(dayEnd, zone.end), stepMinutes)
  }));
  const zoneIntervals = zoneWork.reduce((sum, entry) => sum + entry.intervals.length, 0);
  if (zoneIntervals > limits.zoneIntervals) {
    fail('WORK_LIMIT', [issue('work.zoneIntervals', '区域时间片数量超出计算预算。', zoneIntervals)]);
  }
  const work = { vertexTests: 0, createdPieces: 0, peakCells: 1, zoneIntervals, daylightZoneIntervals: 0 };
  const sunCache = new Map();
  function sunAt(hour) {
    if (!sunCache.has(hour)) sunCache.set(hour, sunPosition(scene.site, hour));
    return sunCache.get(hour);
  }
  const hasTrees = scene.objects.some((object) => object.kind === 'tree' && object.transmission < 1);
  const lowerTotal = accumulator();
  const upperTotal = accumulator();
  const occupiedTotal = accumulator();
  const zones = zoneWork.map(({ zone, intervals: occupiedIntervals }) => {
    const lower = accumulator();
    const upper = accumulator();
    const scheduled = accumulator();
    const zoneArea = zone.width * zone.depth;
    for (const interval of occupiedIntervals) {
      const sun = sunAt(interval.midpoint);
      if (sun.up <= 0 || sun.altitude <= 0) continue;
      work.daylightZoneIntervals += 1;
      add(scheduled, interval.duration);
      const lowerArea = directArea(scene, zone, sun, treeSegments, true, work);
      const upperArea = hasTrees ? directArea(scene, zone, sun, treeSegments, false, work) : lowerArea;
      add(lower, lowerArea / zoneArea * interval.duration);
      add(upper, upperArea / zoneArea * interval.duration);
    }
    const lowerPersonHours = lower.value * zone.people;
    const upperPersonHours = upper.value * zone.people;
    add(lowerTotal, lowerPersonHours);
    add(upperTotal, upperPersonHours);
    add(occupiedTotal, scheduled.value * zone.people);
    return {
      id: zone.id,
      areaSquareMetres: zoneArea,
      scheduledHours: scheduled.value,
      lower: { exposureHours: lower.value, personHours: lowerPersonHours },
      upper: { exposureHours: upper.value, personHours: upperPersonHours }
    };
  });
  const daylight = accumulator();
  for (const interval of intervals(dayStart, dayEnd, stepMinutes)) {
    const sun = sunAt(interval.midpoint);
    if (sun.up > 0 && sun.altitude > 0) add(daylight, interval.duration);
  }
  return {
    zones,
    lower: { totalPersonHours: lowerTotal.value },
    upper: { totalPersonHours: upperTotal.value },
    totalOccupiedPersonHours: occupiedTotal.value,
    daylightHours: daylight.value,
    sampling: {
      stepMinutes,
      treeSegments,
      dayStart,
      dayEnd,
      temporalMethod: 'midpoint-of-occupied-bin-intersection',
      spatialMethod: 'nonoverlapping-convex-polygon-partition',
      spatialPointSamples: 0,
      allObjectsIncluded: true,
      work,
      limits: { ...limits }
    },
    method: {
      name: 'floating-point-geometric-bracket',
      lower: 'circumscribed-tree-polygons-more-obstruction',
      upper: 'inscribed-tree-polygons-less-obstruction',
      transmission: 'multiplicative-[0,1]',
      certified: false,
      limitations: [
        '浮点多边形几何对照，未经区间运算认证；舍入和退化几何可能影响极窄间隙。',
        '仅包夹同一离散时间序列的空间模型；不约束时间积分误差、物理误差或实地真值。',
        '规则多边形在圆上构造后缩放为椭圆；边数加倍时理论上嵌套，任意递增边数不保证逐次收紧。',
        '逐边切分仅产生支撑直线排列中的凸片；设置物件、区域、时间片、分片和顶点计算硬预算，超限抛错。',
        '人数均匀分布于各活动区；区域分别积分，重叠区域不合并，不推断个体轨迹、温度、紫外线或安全性。'
      ]
    }
  };
}
