import { compareOccupancyRanges } from './engine/sensitivity.mjs';
import { summarizeDistribution } from './distribution.mjs';
import { checkLayoutCompatibility, compareLayouts } from './layouts.mjs';

const facilityNames = new Map([
  ['tree', '树冠'], ['sail', '遮阳帆'], ['building', '建筑']
]);
const objectiveNames = new Map([
  ['total', '减少总暴露：优先减少全体占用者的直射日照人时'],
  ['fair', '照顾最晒的人：优先提升有日间占用群体中最低的遮阴比例'],
  ['floor', '先设遮蔽下限：满足用户指定的有效活动组最低遮蔽比例后，再减少总直射日照人时'],
  ['manual', '手动方案：按当前布局评估，未指定自动优化目标']
]);
const svgTags = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'linearGradient',
  'radialGradient', 'stop', 'clipPath', 'filter', 'feGaussianBlur', 'feDropShadow'
]);
const svgNumericAttributes = new Set([
  'viewBox', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'dx', 'dy', 'opacity', 'fill-opacity', 'stroke-opacity',
  'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'font-size',
  'letter-spacing', 'word-spacing', 'offset', 'stop-opacity', 'stdDeviation', 'flood-opacity'
]);
const svgWordAttributes = new Set([
  'preserveAspectRatio', 'fill-rule', 'clip-rule', 'stroke-linejoin',
  'stroke-linecap', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'font-weight', 'font-style', 'font-variant-numeric', 'gradientUnits',
  'spreadMethod', 'clipPathUnits', 'filterUnits', 'primitiveUnits', 'color-interpolation-filters'
]);
const svgIdentifier = /^[A-Za-z_][\w.-]*$/;
const htmlEntities = new Map([
  ['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'], ['"', '&quot;'], ["'", '&#39;']
]);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => htmlEntities.get(character));
}

function number(value, digits = 2) {
  return escapeHtml(value.toFixed(digits));
}

function timeLabel(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function offsetLabel(offset) {
  const absolute = Math.abs(offset);
  const label = Number.isInteger(absolute * 60) ? timeLabel(absolute) : `${absolute} 小时`;
  return `UTC${offset < 0 ? '−' : '+'}${label}`;
}

function requireNumber(value, path, minimum = 0, maximum = Infinity) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new TypeError(`报告数据不完整：${path} 必须是范围内的有限数值。`);
  }
}

function requireText(value, path) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`报告数据不完整：${path} 必须是非空文本。`);
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validateReport(scene, comparison, hour) {
  if (!scene?.site || !scene.bounds || !Array.isArray(scene.zones) || !Array.isArray(scene.objects)) {
    throw new TypeError('报告需要完整的 scene.site、scene.bounds、scene.zones 和 scene.objects。');
  }
  requireText(scene.id, 'scene.id');
  requireText(scene.title, 'scene.title');
  requireText(scene.site.date, 'scene.site.date');
  requireNumber(scene.site.latitude, 'scene.site.latitude', -90, 90);
  requireNumber(scene.site.longitude, 'scene.site.longitude', -180, 180);
  requireNumber(scene.site.utcOffset, 'scene.site.utcOffset', -14, 14);
  requireNumber(hour, 'hour', 0, 24);
  for (const field of ['width', 'depth']) {
    requireNumber(scene.bounds[field], `scene.bounds.${field}`, Number.MIN_VALUE);
  }

  const ids = new Set();
  for (const [collection, records] of [['objects', scene.objects], ['zones', scene.zones]]) {
    for (const [index, record] of records.entries()) {
      const path = `scene.${collection}[${index}]`;
      requireText(record?.id, `${path}.id`);
      if (ids.has(record.id)) throw new TypeError(`报告数据不完整：${path}.id 重复。`);
      ids.add(record.id);
      for (const field of ['x', 'z', 'width', 'depth']) {
        requireNumber(record[field], `${path}.${field}`, field === 'x' || field === 'z' ? 0 : Number.MIN_VALUE);
      }
      if (collection === 'objects') {
        if (!facilityNames.has(record.kind) || typeof record.added !== 'boolean') {
          throw new TypeError(`报告数据不完整：${path}.kind 或 ${path}.added 无效。`);
        }
        requireNumber(record.height, `${path}.height`, Number.MIN_VALUE);
        requireNumber(record.transmission, `${path}.transmission`, 0, 1);
      } else {
        requireText(record.label, `${path}.label`);
        requireNumber(record.people, `${path}.people`);
        requireNumber(record.start, `${path}.start`, 0, 24);
        requireNumber(record.end, `${path}.end`, record.start, 24);
      }
    }
  }

  const zoneIds = new Set(scene.zones.map(zone => zone.id));
  const results = {};
  for (const name of ['baseline', 'proposal']) {
    const result = comparison?.[name];
    if (!result || !Array.isArray(result.zones) || result.zones.length !== zoneIds.size) {
      throw new TypeError(`报告数据不完整：comparison.${name}.zones 必须覆盖全部区域。`);
    }
    for (const field of ['totalPersonHours', 'totalOccupiedPersonHours', 'daylightHours']) {
      requireNumber(result[field], `comparison.${name}.${field}`);
    }
    requireNumber(result.protection, `comparison.${name}.protection`, 0, 1);
    for (const field of ['stepMinutes', 'cellSize']) {
      requireNumber(result[field], `comparison.${name}.${field}`, Number.MIN_VALUE);
    }
    const byId = new Map();
    for (const [index, zone] of result.zones.entries()) {
      const path = `comparison.${name}.zones[${index}]`;
      if (!zoneIds.has(zone?.id) || byId.has(zone.id)) {
        throw new TypeError(`报告数据不完整：${path}.id 必须与场景区域一一对应。`);
      }
      for (const field of ['exposureHours', 'shadeHours', 'personHours', 'scheduledHours']) {
        requireNumber(zone[field], `${path}.${field}`);
      }
      requireNumber(zone.shadeFraction, `${path}.shadeFraction`, 0, 1);
      byId.set(zone.id, zone);
    }
    results[name] = byId;
  }
  requireNumber(comparison.avoidedPersonHours, 'comparison.avoidedPersonHours');
  requireNumber(comparison.improvementPercent, 'comparison.improvementPercent', 0, 100);
  return results;
}

function validateCalendarComparison(scene, comparison, path, stepMinutes, cellSize) {
  if (!isRecord(comparison)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
  const sceneZoneIds = new Set(scene.zones.map(zone => zone.id));
  const layouts = {};

  for (const layout of ['baseline', 'proposal']) {
    const result = comparison[layout];
    const resultPath = `${path}.${layout}`;
    if (!isRecord(result) || !Array.isArray(result.zones) || result.zones.length !== sceneZoneIds.size) {
      throw new TypeError(`报告数据不完整：${resultPath}.zones 必须完整覆盖全部区域。`);
    }
    for (const field of ['totalPersonHours', 'totalOccupiedPersonHours', 'daylightHours']) {
      requireNumber(result[field], `${resultPath}.${field}`);
    }
    requireNumber(result.protection, `${resultPath}.protection`, 0, 1);
    requireNumber(result.stepMinutes, `${resultPath}.stepMinutes`, Number.MIN_VALUE);
    requireNumber(result.cellSize, `${resultPath}.cellSize`, Number.MIN_VALUE);
    if (result.stepMinutes !== stepMinutes || result.cellSize !== cellSize) {
      throw new TypeError(`报告数据不完整：${resultPath} 的采样设置必须与 calendar 一致。`);
    }

    const zonesById = new Map();
    for (const [index, zone] of result.zones.entries()) {
      const zonePath = `${resultPath}.zones[${index}]`;
      if (!isRecord(zone) || !sceneZoneIds.has(zone.id) || zonesById.has(zone.id)) {
        throw new TypeError(`报告数据不完整：${zonePath}.id 必须与场景区域一一对应且唯一。`);
      }
      for (const field of ['exposureHours', 'shadeHours', 'personHours', 'scheduledHours']) {
        requireNumber(zone[field], `${zonePath}.${field}`);
      }
      requireNumber(zone.shadeFraction, `${zonePath}.shadeFraction`, 0, 1);
      zonesById.set(zone.id, zone);
    }
    layouts[layout] = zonesById;
  }

  requireNumber(comparison.avoidedPersonHours, `${path}.avoidedPersonHours`);
  requireNumber(comparison.improvementPercent, `${path}.improvementPercent`, 0, 100);
  return layouts;
}

function validateLayoutStudy(scene, layoutStudy) {
  if (!isRecord(layoutStudy)) throw new TypeError('报告数据不完整：layoutStudy 必须是对象。');
  const compatibility = checkLayoutCompatibility(scene, layoutStudy.a);
  if (!compatibility.compatible) {
    throw new TypeError(`报告布局对照不可用：layoutStudy.a 与主场景不兼容。${compatibility.reason}`);
  }
  return {
    ...compareLayouts(layoutStudy.a, layoutStudy.b),
    svgA: sanitizeSvg(layoutStudy.svgA, 'report-layout-a'),
    svgB: sanitizeSvg(layoutStudy.svgB, 'report-layout-b')
  };
}

function validateResolution(scene, resolution) {
  if (!isRecord(resolution)) throw new TypeError('报告数据不完整：resolution 必须是对象。');
  if (!Array.isArray(resolution.entries)) {
    throw new TypeError('报告数据不完整：resolution.entries 必须是数组。');
  }
  if (resolution.entries.length !== 3) {
    throw new TypeError('报告数据不完整：resolution.entries 数量必须恰为 3 个。');
  }
  requireNumber(resolution.stepMinutes, 'resolution.stepMinutes', Number.MIN_VALUE);
  if (resolution.stepMinutes !== 30) {
    throw new TypeError('报告数据不完整：resolution.stepMinutes 必须为 30 分钟。');
  }

  const expectedCellSizes = [2, 1, 0.5];
  return resolution.entries.map((entry, index) => {
    const path = `resolution.entries[${index}]`;
    if (!isRecord(entry)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
    requireNumber(entry.cellSize, `${path}.cellSize`, Number.MIN_VALUE);
    if (entry.cellSize !== expectedCellSizes[index]) {
      throw new TypeError(`报告数据不完整：${path}.cellSize 必须依序为 2、1、0.5 米。`);
    }
    const layouts = validateCalendarComparison(
      scene, entry.comparison, `${path}.comparison`, resolution.stepMinutes, entry.cellSize
    );
    return { cellSize: entry.cellSize, comparison: entry.comparison, ...layouts };
  });
}

function validateTemporalSensitivity(scene, temporalSensitivity) {
  if (!isRecord(temporalSensitivity)) {
    throw new TypeError('报告数据不完整：temporalSensitivity 必须是对象。');
  }
  requireNumber(temporalSensitivity.cellSize, 'temporalSensitivity.cellSize', Number.MIN_VALUE);
  if (temporalSensitivity.cellSize !== 2) {
    throw new TypeError('报告数据不完整：temporalSensitivity.cellSize 必须为 2 米。');
  }
  const expectedSteps = [30, 15, 10, 5, 1];
  if (!Array.isArray(temporalSensitivity.entries) || temporalSensitivity.entries.length !== expectedSteps.length) {
    throw new TypeError(`报告数据不完整：temporalSensitivity.entries 数量必须恰为 ${expectedSteps.length} 个。`);
  }
  return temporalSensitivity.entries.map((entry, index) => {
    const path = `temporalSensitivity.entries[${index}]`;
    if (!isRecord(entry)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
    requireNumber(entry.stepMinutes, `${path}.stepMinutes`, Number.MIN_VALUE);
    if (entry.stepMinutes !== expectedSteps[index]) {
      throw new TypeError(`报告数据不完整：${path}.stepMinutes 必须依序为 30、15、10、5、1 分钟。`);
    }
    const layouts = validateCalendarComparison(
      scene, entry.comparison, `${path}.comparison`, entry.stepMinutes, temporalSensitivity.cellSize
    );
    return { stepMinutes: entry.stepMinutes, comparison: entry.comparison, ...layouts };
  });
}

function requireExactKeys(value, expectedKeys, path) {
  const actualKeys = Object.keys(value);
  if (actualKeys.length !== expectedKeys.length
    || expectedKeys.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`报告数据不完整：${path} 必须恰含 ${expectedKeys.join('、')}。`);
  }
}

function validateOptimizerComparison(scene, comparison, path, stepMinutes, expectGrid) {
  if (!isRecord(comparison)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
  for (const layout of ['baseline', 'proposal']) {
    const result = comparison[layout];
    const resultPath = `${path}.${layout}`;
    if (!isRecord(result)) throw new TypeError(`报告数据不完整：${resultPath} 必须是对象。`);
    requireNumber(result.stepMinutes, `${resultPath}.stepMinutes`, Number.MIN_VALUE);
    requireNumber(result.cellSize, `${resultPath}.cellSize`, Number.MIN_VALUE);
    if (result.stepMinutes !== stepMinutes || result.cellSize !== 2) {
      throw new TypeError(`报告数据不完整：${resultPath} 必须使用 ${stepMinutes} 分钟和 2 米采样。`);
    }
    if (!expectGrid && result.grid !== null) {
      throw new TypeError(`报告数据不完整：${resultPath}.grid 必须为 null。`);
    }
    if (expectGrid) {
      const gridPath = `${resultPath}.grid`;
      const expectedCols = Math.ceil(scene.bounds.width / 2);
      const expectedRows = Math.ceil(scene.bounds.depth / 2);
      if (!isRecord(result.grid) || result.grid.cellSize !== 2
        || result.grid.cols !== expectedCols || result.grid.rows !== expectedRows
        || !Array.isArray(result.grid.values)
        || result.grid.values.length !== expectedCols * expectedRows) {
        throw new TypeError(`报告数据不完整：${gridPath} 必须包含符合场景的 2 米格网数据。`);
      }
      for (const [index, value] of result.grid.values.entries()) {
        requireNumber(value, `${gridPath}.values[${index}]`);
      }
    }
  }
  return validateCalendarComparison(scene, comparison, path, stepMinutes, 2);
}

function validateOptimizerPlacements(scene, optimizerSensitivity, objects, path) {
  if (!Array.isArray(objects) || objects.length > optimizerSensitivity.count) {
    throw new TypeError(`报告数据不完整：${path} 必须是数量不超过 count 的摆位数组。`);
  }
  const ids = new Set(scene.objects.map(object => object.id));
  for (const zone of scene.zones) ids.add(zone.id);
  for (const [index, object] of objects.entries()) {
    const objectPath = `${path}[${index}]`;
    if (!isRecord(object)) throw new TypeError(`报告数据不完整：${objectPath} 必须是对象。`);
    requireText(object.id, `${objectPath}.id`);
    if (ids.has(object.id)) throw new TypeError(`报告数据不完整：${objectPath}.id 重复。`);
    ids.add(object.id);
    if (object.kind !== optimizerSensitivity.kind) {
      throw new TypeError(`报告数据不完整：${objectPath}.kind 必须与 optimizerSensitivity.kind 一致。`);
    }
    for (const field of ['x', 'z', 'width', 'depth', 'height']) {
      requireNumber(object[field], `${objectPath}.${field}`, field === 'x' || field === 'z' ? 0 : Number.MIN_VALUE);
    }
    requireNumber(object.transmission, `${objectPath}.transmission`, 0, 1);
    if (object.x - object.width / 2 < 0 || object.x + object.width / 2 > scene.bounds.width
      || object.z - object.depth / 2 < 0 || object.z + object.depth / 2 > scene.bounds.depth) {
      throw new TypeError(`报告数据不完整：${objectPath} 必须位于场景边界内。`);
    }
  }
}

function optimizerPlacementsMatch(left, right) {
  return left.length === right.length && left.every((object, index) => {
    const other = right[index];
    return other && ['id', 'kind', 'x', 'z', 'width', 'depth', 'height', 'transmission']
      .every(field => object[field] === other[field]);
  });
}

function optimizerPlacementsChanged(left, right) {
  return left.length !== right.length || left.some((object, index) => {
    const other = right[index];
    return !other || ['kind', 'x', 'z', 'width', 'depth', 'height', 'transmission']
      .some(field => object[field] !== other[field]);
  });
}

function optimizerFairMetrics(result, scene) {
  const zones = result instanceof Map ? [...result.values()] : result.zones;
  return zones.filter(metric => metric.scheduledHours > 0
    && scene.zones.some(zone => zone.id === metric.id && zone.people > 0))
    .map(metric => ({ id: metric.id, fraction: metric.shadeFraction }))
    .sort((left, right) => left.fraction - right.fraction || left.id.localeCompare(right.id));
}

function compareOptimizerFairMetrics(left, right) {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const difference = left[index].fraction - right[index].fraction;
    if (Math.abs(difference) > 1e-10) {
      return {
        relation: difference > 0 ? 'better' : 'worse',
        firstDifferentRank: index + 1,
        shadeDifferencePercentagePoints: difference * 100,
        selectedZoneId: left[index].id,
        referenceZoneId: right[index].id,
        lengthMismatch: false,
        noActiveZones: false
      };
    }
  }
  if (left.length !== right.length) {
    return {
      relation: left.length > right.length ? 'better' : 'worse',
      firstDifferentRank: Math.min(left.length, right.length) + 1,
      shadeDifferencePercentagePoints: null,
      lengthMismatch: true,
      noActiveZones: false
    };
  }
  return {
    relation: 'tie',
    firstDifferentRank: null,
    shadeDifferencePercentagePoints: null,
    lengthMismatch: false,
    noActiveZones: left.length === 0
  };
}

function optimizerComparisonsMatch(left, leftLayouts, right, rightLayouts) {
  if (['avoidedPersonHours', 'improvementPercent']
    .some(field => left[field] !== right[field])) return false;
  for (const layout of ['baseline', 'proposal']) {
    const leftResult = left[layout];
    const rightResult = right[layout];
    if (['totalPersonHours', 'totalOccupiedPersonHours', 'protection', 'daylightHours', 'stepMinutes', 'cellSize']
      .some(field => leftResult[field] !== rightResult[field])) return false;
    const leftGrid = leftResult.grid;
    const rightGrid = rightResult.grid;
    if (leftGrid === null || rightGrid === null) {
      if (leftGrid !== rightGrid) return false;
    } else if (leftGrid.cols !== rightGrid.cols || leftGrid.rows !== rightGrid.rows
      || leftGrid.cellSize !== rightGrid.cellSize || leftGrid.values.some((value, index) => value !== rightGrid.values[index])) {
      return false;
    }
    const leftZones = leftLayouts[layout];
    const rightZones = rightLayouts[layout];
    if (leftZones.size !== rightZones.size) return false;
    for (const [id, leftMetric] of leftZones) {
      const rightMetric = rightZones.get(id);
      if (!rightMetric || ['exposureHours', 'shadeHours', 'shadeFraction', 'personHours', 'scheduledHours']
        .some(field => leftMetric[field] !== rightMetric[field])) return false;
    }
  }
  return true;
}

function validateOptimizerSensitivity(scene, optimizerSensitivity) {
  const path = 'optimizerSensitivity';
  if (!isRecord(optimizerSensitivity)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
  if (optimizerSensitivity.status !== 'ready') {
    throw new TypeError(`报告数据不完整：${path}.status 必须为 ready。`);
  }
  if (!Array.isArray(optimizerSensitivity.stepMinutes)
    || optimizerSensitivity.stepMinutes.length !== 2
    || optimizerSensitivity.stepMinutes.some((step, index) => step !== [30, 5][index])) {
    throw new TypeError(`报告数据不完整：${path}.stepMinutes 必须依序为 30、5 分钟。`);
  }
  requireNumber(optimizerSensitivity.cellSize, `${path}.cellSize`, Number.MIN_VALUE);
  if (optimizerSensitivity.cellSize !== 2) {
    throw new TypeError(`报告数据不完整：${path}.cellSize 必须为 2 米。`);
  }
  if (!Number.isInteger(optimizerSensitivity.count) || optimizerSensitivity.count < 1
    || optimizerSensitivity.count > 4) {
    throw new TypeError(`报告数据不完整：${path}.count 必须为 1–4 的整数。`);
  }
  if (!['tree', 'sail'].includes(optimizerSensitivity.kind)) {
    throw new TypeError(`报告数据不完整：${path}.kind 无效。`);
  }
  requireNumber(optimizerSensitivity.estimatedWork, `${path}.estimatedWork`, Number.MIN_VALUE, 12_500_000);
  if (!Number.isInteger(optimizerSensitivity.candidateCount)
    || optimizerSensitivity.candidateCount < 1 || optimizerSensitivity.candidateCount > 200) {
    throw new TypeError(`报告数据不完整：${path}.candidateCount 必须为 1–200 的整数。`);
  }
  requireText(optimizerSensitivity.note, `${path}.note`);

  const objectives = ['fair', 'total'];
  if (!Array.isArray(optimizerSensitivity.entries) || optimizerSensitivity.entries.length !== 2) {
    throw new TypeError(`报告数据不完整：${path}.entries 必须恰有 2 个设计步长。`);
  }
  const entriesByStep = new Map();
  const resultsByStep = new Map();
  optimizerSensitivity.entries.forEach((entry, index) => {
    const entryPath = `${path}.entries[${index}]`;
    if (!isRecord(entry)) throw new TypeError(`报告数据不完整：${entryPath} 必须是对象。`);
    const expectedStep = [30, 5][index];
    if (entry.stepMinutes !== expectedStep || entriesByStep.has(entry.stepMinutes)) {
      throw new TypeError(`报告数据不完整：${entryPath}.stepMinutes 必须依序唯一地为 30、5 分钟。`);
    }
    if (!isRecord(entry.objectives)) {
      throw new TypeError(`报告数据不完整：${entryPath}.objectives 必须是对象。`);
    }
    requireExactKeys(entry.objectives, objectives, `${entryPath}.objectives`);
    const objectiveResults = new Map();
    for (const objective of objectives) {
      const resultPath = `${entryPath}.objectives.${objective}`;
      const result = entry.objectives[objective];
      if (!isRecord(result)) throw new TypeError(`报告数据不完整：${resultPath} 必须是对象。`);
      validateOptimizerPlacements(scene, optimizerSensitivity, result.objects, `${resultPath}.objects`);
      if (!Number.isInteger(result.evaluated) || result.evaluated < 1
        || result.evaluated > optimizerSensitivity.count * optimizerSensitivity.candidateCount) {
        throw new TypeError(`报告数据不完整：${resultPath}.evaluated 超出候选评估范围。`);
      }
      requireText(result.explanation, `${resultPath}.explanation`);
      const layouts = validateOptimizerComparison(
        scene, result.comparison, `${resultPath}.comparison`, expectedStep, true
      );
      objectiveResults.set(objective, { ...result, layouts });
    }
    entriesByStep.set(entry.stepMinutes, entry);
    resultsByStep.set(entry.stepMinutes, objectiveResults);
  });

  if (!isRecord(optimizerSensitivity.placementsChanged)) {
    throw new TypeError(`报告数据不完整：${path}.placementsChanged 必须是对象。`);
  }
  requireExactKeys(optimizerSensitivity.placementsChanged, objectives, `${path}.placementsChanged`);
  for (const objective of objectives) {
    const changed = optimizerSensitivity.placementsChanged[objective];
    if (typeof changed !== 'boolean') {
      throw new TypeError(`报告数据不完整：${path}.placementsChanged.${objective} 必须是布尔值。`);
    }
    const thirtyMinute = resultsByStep.get(30).get(objective).objects;
    const fiveMinute = resultsByStep.get(5).get(objective).objects;
    if (changed !== optimizerPlacementsChanged(thirtyMinute, fiveMinute)) {
      throw new TypeError(`报告数据不完整：${path}.placementsChanged.${objective} 与两种设计步长的摆位不一致。`);
    }
  }

  if (!Array.isArray(optimizerSensitivity.crossEvaluations)
    || optimizerSensitivity.crossEvaluations.length !== 8) {
    throw new TypeError(`报告数据不完整：${path}.crossEvaluations 必须完整覆盖 8 种目标与步长组合。`);
  }
  const crossEvaluationsByKey = new Map();
  for (const [index, evaluation] of optimizerSensitivity.crossEvaluations.entries()) {
    const evaluationPath = `${path}.crossEvaluations[${index}]`;
    if (!isRecord(evaluation) || !objectives.includes(evaluation.objective)
      || ![30, 5].includes(evaluation.designStepMinutes)
      || ![30, 5].includes(evaluation.evaluationStepMinutes)) {
      throw new TypeError(`报告数据不完整：${evaluationPath} 的目标或设计/评估步长无效。`);
    }
    const key = `${evaluation.objective}:${evaluation.designStepMinutes}:${evaluation.evaluationStepMinutes}`;
    if (crossEvaluationsByKey.has(key)) {
      throw new TypeError(`报告数据不完整：${evaluationPath} 重复覆盖交叉评估组合 ${key}。`);
    }
    const designResult = resultsByStep.get(evaluation.designStepMinutes).get(evaluation.objective);
    const referenceResult = resultsByStep.get(evaluation.evaluationStepMinutes).get(evaluation.objective);
    validateOptimizerPlacements(scene, optimizerSensitivity, evaluation.objects, `${evaluationPath}.objects`);
    if (!optimizerPlacementsMatch(evaluation.objects, designResult.objects)) {
      throw new TypeError(`报告数据不完整：${evaluationPath}.objects 必须对应指定设计步长的摆位。`);
    }
    const layouts = validateOptimizerComparison(
      scene, evaluation.comparison, `${evaluationPath}.comparison`, evaluation.evaluationStepMinutes,
      evaluation.designStepMinutes === evaluation.evaluationStepMinutes
    );
    if (evaluation.designStepMinutes === evaluation.evaluationStepMinutes
      && !optimizerComparisonsMatch(evaluation.comparison, layouts,
        designResult.comparison, designResult.layouts)) {
      throw new TypeError(`报告数据不完整：${evaluationPath}.comparison 必须与相同步长设计结果一致。`);
    }
    const comparisonMetrics = layouts.proposal;
    const referenceMetrics = referenceResult.layouts.proposal;
    const fairnessComparison = compareOptimizerFairMetrics(
      optimizerFairMetrics(comparisonMetrics, scene),
      optimizerFairMetrics(referenceMetrics, scene)
    );
    const expectedRelation = fairnessComparison.relation;
    if (evaluation.leximinRelationToEvaluationStepChoice !== expectedRelation) {
      throw new TypeError(`报告数据不完整：${evaluationPath}.leximinRelationToEvaluationStepChoice 与逐组遮蔽结果不一致。`);
    }
    if (evaluation.objective === 'total') {
      requireNumber(evaluation.totalRegretPersonHours, `${evaluationPath}.totalRegretPersonHours`);
      if (evaluation.weakestShadeShortfallPercentagePoints !== null) {
        throw new TypeError(`报告数据不完整：${evaluationPath}.weakestShadeShortfallPercentagePoints 应为 null。`);
      }
      const expectedRegret = Math.max(0, evaluation.comparison.proposal.totalPersonHours
        - referenceResult.comparison.proposal.totalPersonHours);
      if (Math.abs(evaluation.totalRegretPersonHours - expectedRegret) > 1e-9) {
        throw new TypeError(`报告数据不完整：${evaluationPath}.totalRegretPersonHours 与交叉评估结果不一致。`);
      }
    } else {
      if (evaluation.totalRegretPersonHours !== null) {
        throw new TypeError(`报告数据不完整：${evaluationPath}.totalRegretPersonHours 应为 null。`);
      }
      const selectedFair = optimizerFairMetrics(comparisonMetrics, scene);
      const referenceFair = optimizerFairMetrics(referenceMetrics, scene);
      const expectedShortfall = selectedFair.length
        ? Math.max(0, ((referenceFair[0]?.fraction ?? 0) - selectedFair[0].fraction) * 100)
        : null;
      if (expectedShortfall === null) {
        if (evaluation.weakestShadeShortfallPercentagePoints !== null) {
          throw new TypeError(`报告数据不完整：${evaluationPath}.weakestShadeShortfallPercentagePoints 应为 null。`);
        }
      } else {
        requireNumber(evaluation.weakestShadeShortfallPercentagePoints,
          `${evaluationPath}.weakestShadeShortfallPercentagePoints`);
        if (Math.abs(evaluation.weakestShadeShortfallPercentagePoints - expectedShortfall) > 1e-9) {
          throw new TypeError(`报告数据不完整：${evaluationPath}.weakestShadeShortfallPercentagePoints 与交叉评估结果不一致。`);
        }
      }
    }
    crossEvaluationsByKey.set(key, { ...evaluation, layouts, fairnessComparison });
  }

  for (const objective of objectives) {
    for (const designStepMinutes of [30, 5]) {
      for (const evaluationStepMinutes of [30, 5]) {
        const key = `${objective}:${designStepMinutes}:${evaluationStepMinutes}`;
        if (!crossEvaluationsByKey.has(key)) {
          throw new TypeError(`报告数据不完整：${path}.crossEvaluations 缺少组合 ${key}。`);
        }
      }
    }
  }
  return { entriesByStep, resultsByStep, crossEvaluationsByKey };
}

function validatePhaseCheck(scene, phaseCheck) {
  if (!isRecord(phaseCheck)) throw new TypeError('报告数据不完整：resolution.phaseCheck 必须是对象。');
  requireNumber(phaseCheck.cellSize, 'resolution.phaseCheck.cellSize', Number.MIN_VALUE);
  requireNumber(phaseCheck.stepMinutes, 'resolution.phaseCheck.stepMinutes', Number.MIN_VALUE);
  if (phaseCheck.cellSize !== 1 || phaseCheck.stepMinutes !== 30) {
    throw new TypeError('报告数据不完整：相位核对必须使用 1 米空间采样和 30 分钟时间步长。');
  }
  if (!Array.isArray(phaseCheck.phaseValues)
    || phaseCheck.phaseValues.length !== 4
    || phaseCheck.phaseValues.some((value, index) => value !== [0, 0.25, 0.5, 0.75][index])) {
    throw new TypeError('报告数据不完整：phaseValues 必须依序为 0、0.25、0.5、0.75。');
  }
  if (!Array.isArray(phaseCheck.phases) || phaseCheck.phases.length !== 16
    || phaseCheck.phaseCount !== 16) {
    throw new TypeError('报告数据不完整：相位核对必须恰有 16 组结果。');
  }
  if (phaseCheck.minimumShadeFraction !== null) {
    requireNumber(phaseCheck.minimumShadeFraction, 'resolution.phaseCheck.minimumShadeFraction', 0, 1);
  }

  const zoneIds = new Set(scene.zones.map(zone => zone.id));
  const summaries = new Map(scene.zones.map(zone => [zone.id, {
    fractions: [],
    evaluatedPhaseCount: 0,
    phasesMeetingFloor: phaseCheck.minimumShadeFraction === null ? null : 0,
    scheduledHours: null
  }]));
  let expectedPhaseIndex = 0;
  for (const phaseXFraction of phaseCheck.phaseValues) {
    for (const phaseZFraction of phaseCheck.phaseValues) {
      const phase = phaseCheck.phases[expectedPhaseIndex];
      const path = `resolution.phaseCheck.phases[${expectedPhaseIndex}]`;
      if (!isRecord(phase)
        || phase.phaseXFraction !== phaseXFraction
        || phase.phaseZFraction !== phaseZFraction) {
        throw new TypeError(`报告数据不完整：${path} 的相位顺序无效。`);
      }
      if (!isRecord(phase.proposal) || !Array.isArray(phase.proposal.zones)
        || phase.proposal.zones.length !== zoneIds.size) {
        throw new TypeError(`报告数据不完整：${path}.proposal.zones 必须覆盖全部区域。`);
      }
      requireNumber(phase.proposal.totalPersonHours, `${path}.proposal.totalPersonHours`);
      const zoneResults = new Map();
      for (const [zoneIndex, metric] of phase.proposal.zones.entries()) {
        const metricPath = `${path}.proposal.zones[${zoneIndex}]`;
        if (!isRecord(metric) || !zoneIds.has(metric.id) || zoneResults.has(metric.id)) {
          throw new TypeError(`报告数据不完整：${metricPath}.id 必须与场景区域一一对应且唯一。`);
        }
        for (const field of ['exposureHours', 'shadeHours', 'personHours', 'scheduledHours']) {
          requireNumber(metric[field], `${metricPath}.${field}`);
        }
        requireNumber(metric.shadeFraction, `${metricPath}.shadeFraction`, 0, 1);
        zoneResults.set(metric.id, metric);
        const summary = summaries.get(metric.id);
        if (summary.scheduledHours === null) summary.scheduledHours = metric.scheduledHours;
        else if (Math.abs(summary.scheduledHours - metric.scheduledHours) > 1e-9) {
          throw new TypeError(`报告数据不完整：${metricPath}.scheduledHours 必须在所有相位中保持一致。`);
        }
        if (metric.scheduledHours > 0) {
          summary.fractions.push(metric.shadeFraction);
          summary.evaluatedPhaseCount += 1;
          const source = scene.zones.find(zone => zone.id === metric.id);
          if (phaseCheck.minimumShadeFraction !== null && source.people > 0
            && metric.shadeFraction >= phaseCheck.minimumShadeFraction) {
            summary.phasesMeetingFloor += 1;
          }
        }
      }

      const active = scene.zones.filter(zone => zone.people > 0
        && zoneResults.get(zone.id).scheduledHours > 0);
      const minimum = active.length
        ? Math.min(...active.map(zone => zoneResults.get(zone.id).shadeFraction))
        : null;
      const expectedMeetsFloor = phaseCheck.minimumShadeFraction === null || active.length === 0
        ? null
        : active.every(zone => zoneResults.get(zone.id).shadeFraction >= phaseCheck.minimumShadeFraction);
      const expectedFailures = phaseCheck.minimumShadeFraction === null
        ? []
        : active.filter(zone => zoneResults.get(zone.id).shadeFraction < phaseCheck.minimumShadeFraction)
          .map(zone => zone.id);
      if (phase.minimumShadeFraction !== minimum
        || phase.meetsFloor !== expectedMeetsFloor
        || !Array.isArray(phase.failedZoneIds)
        || phase.failedZoneIds.length !== expectedFailures.length
        || phase.failedZoneIds.some((id, index) => id !== expectedFailures[index])) {
        throw new TypeError(`报告数据不完整：${path} 的底线汇总与逐组结果不一致。`);
      }
      expectedPhaseIndex += 1;
    }
  }

  if (!Array.isArray(phaseCheck.zoneRanges) || phaseCheck.zoneRanges.length !== zoneIds.size) {
    throw new TypeError('报告数据不完整：resolution.phaseCheck.zoneRanges 必须完整覆盖全部区域。');
  }
  const rangesById = new Map();
  for (const [index, range] of phaseCheck.zoneRanges.entries()) {
    const path = `resolution.phaseCheck.zoneRanges[${index}]`;
    if (!isRecord(range) || !zoneIds.has(range.id) || rangesById.has(range.id)) {
      throw new TypeError(`报告数据不完整：${path}.id 必须与场景区域一一对应且唯一。`);
    }
    const summary = summaries.get(range.id);
    const expectedMinimum = summary.fractions.length ? Math.min(...summary.fractions) : null;
    const expectedMaximum = summary.fractions.length ? Math.max(...summary.fractions) : null;
    const expectedMean = summary.fractions.length
      ? summary.fractions.reduce((total, value) => total + value, 0) / summary.fractions.length
      : null;
    for (const [field, expected] of [
      ['minShadeFraction', expectedMinimum],
      ['maxShadeFraction', expectedMaximum],
      ['meanShadeFraction', expectedMean]
    ]) {
      if (expected === null) {
        if (range[field] !== null) throw new TypeError(`报告数据不完整：${path}.${field} 应为 null。`);
      } else {
        requireNumber(range[field], `${path}.${field}`, 0, 1);
        if (Math.abs(range[field] - expected) > 1e-9) {
          throw new TypeError(`报告数据不完整：${path}.${field} 与 16 组相位结果不一致。`);
        }
      }
    }
    if (range.phaseCount !== 16 || range.evaluatedPhaseCount !== summary.evaluatedPhaseCount
      || range.phasesMeetingFloor !== summary.phasesMeetingFloor) {
      throw new TypeError(`报告数据不完整：${path} 的相位计数与逐组结果不一致。`);
    }
    rangesById.set(range.id, range);
  }

  return phaseCheck;
}

function validateFloorCheck(scene, floorCheck) {
  if (!isRecord(floorCheck)) throw new TypeError('报告数据不完整：floorCheck 必须是对象。');
  if (!['feasible', 'infeasible', 'no-active-zones', 'candidate-limit'].includes(floorCheck.status)) {
    throw new TypeError('报告数据不完整：floorCheck.status 无效。');
  }
  requireNumber(floorCheck.minimumShadeFraction, 'floorCheck.minimumShadeFraction', 0, 1);
  requireText(floorCheck.message, 'floorCheck.message');
  requireText(floorCheck.explanation, 'floorCheck.explanation');
  if (floorCheck.maximumAttainableShadeFraction !== null) {
    requireNumber(floorCheck.maximumAttainableShadeFraction, 'floorCheck.maximumAttainableShadeFraction', 0, 1);
  }
  if (floorCheck.status === 'feasible' || floorCheck.status === 'infeasible') {
    const comparison = validateCalendarComparison(scene, floorCheck.comparison,
      'floorCheck.comparison', 30, 2);
    return { ...floorCheck, layouts: comparison };
  }
  if (floorCheck.comparison !== null) {
    throw new TypeError(`报告数据不完整：floorCheck.${floorCheck.status} 不应附带方案比较。`);
  }
  return { ...floorCheck, layouts: null };
}

function validateTreeTransmissions(scene, entry, path) {
  const trees = scene.objects.filter(object => object.kind === 'tree');
  const transmissions = new Map(trees.map(tree => [tree.id, tree.transmission]));
  if (!Object.hasOwn(entry, 'treeTransmissions')) return transmissions;

  const values = entry.treeTransmissions;
  const treeIds = new Set(trees.map(tree => tree.id));
  if (!isRecord(values)) {
    throw new TypeError(`报告数据不完整：${path}.treeTransmissions 必须是对象。`);
  }
  const keys = Reflect.ownKeys(values);
  if (keys.length !== trees.length || keys.some(id => typeof id !== 'string' || !treeIds.has(id))) {
    throw new TypeError(`报告数据不完整：${path}.treeTransmissions 必须且只能包含场景中的树木 ID。`);
  }
  for (const tree of trees) {
    requireNumber(values[tree.id], `${path}.treeTransmissions.${tree.id}`, 0, 1);
    transmissions.set(tree.id, values[tree.id]);
  }
  return transmissions;
}

function validateCalendar(scene, calendar) {
  if (!isRecord(calendar)) throw new TypeError('报告数据不完整：calendar 必须是对象。');
  if (!Array.isArray(calendar.entries)) {
    throw new TypeError('报告数据不完整：calendar.entries 必须是数组。');
  }
  if (calendar.entries.length < 1 || calendar.entries.length > 12) {
    throw new TypeError('报告数据不完整：calendar.entries 数量必须是 1 到 12 个。');
  }
  requireNumber(calendar.stepMinutes, 'calendar.stepMinutes', Number.MIN_VALUE);
  requireNumber(calendar.cellSize, 'calendar.cellSize', Number.MIN_VALUE);

  const seenDates = new Set();
  return calendar.entries.map((entry, index) => {
    const path = `calendar.entries[${index}]`;
    if (!isRecord(entry)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
    if (!isCalendarDate(entry.date)) {
      throw new TypeError(`报告数据不完整：${path}.date 必须是有效的 YYYY-MM-DD 日历日期。`);
    }
    if (seenDates.has(entry.date)) throw new TypeError(`报告数据不完整：${path}.date 不能重复。`);
    seenDates.add(entry.date);
    const layouts = validateCalendarComparison(scene, entry.comparison, `${path}.comparison`, calendar.stepMinutes, calendar.cellSize);
    const treeTransmissions = validateTreeTransmissions(scene, entry, path);
    return { date: entry.date, comparison: entry.comparison, treeTransmissions, ...layouts };
  });
}

function validateOccupancyWindow(scene, result, previewOnly) {
  if (!isRecord(result)) throw new TypeError('报告数据不完整：occupancyWindow 必须是对象。');
  const allowedStatuses = new Set(['ready', 'inactive-zone', 'no-daylight', 'no-equivalent-window']);
  if (!allowedStatuses.has(result.status)) throw new TypeError('报告数据不完整：occupancyWindow.status 无效。');
  requireText(result.zoneId, 'occupancyWindow.zoneId');
  const zone = scene.zones.find(item => item.id === result.zoneId);
  if (!zone) throw new TypeError('报告数据不完整：occupancyWindow.zoneId 必须引用场景中的活动区。');
  requireNumber(result.maxShiftHours, 'occupancyWindow.maxShiftHours', 0.5, 3);
  if (Math.abs(result.maxShiftHours * 2 - Math.round(result.maxShiftHours * 2)) > 1e-9) {
    throw new TypeError('报告数据不完整：occupancyWindow.maxShiftHours 必须按半小时递增。');
  }
  if (result.slotMinutes !== 30) throw new TypeError('报告数据不完整：occupancyWindow.slotMinutes 必须为 30。');
  if (result.cellSize !== undefined && result.cellSize !== 2) {
    throw new TypeError('报告数据不完整：occupancyWindow.cellSize 必须为 2 米。');
  }
  const availabilityStart = result.availabilityStart ?? 6;
  const availabilityEnd = result.availabilityEnd ?? 20;
  requireNumber(availabilityStart, 'occupancyWindow.availabilityStart', 6, 20);
  requireNumber(availabilityEnd, 'occupancyWindow.availabilityEnd', 6, 20);
  if (availabilityStart >= availabilityEnd
    || Math.abs(availabilityStart * 2 - Math.round(availabilityStart * 2)) > 1e-9
    || Math.abs(availabilityEnd * 2 - Math.round(availabilityEnd * 2)) > 1e-9) {
    throw new TypeError('报告数据不完整：occupancyWindow 可安排时段必须是有效的半小时边界。');
  }
  let allowedStarts = result.allowedStarts ?? null;
  if (allowedStarts !== null) {
    if (!Array.isArray(allowedStarts) || allowedStarts.length === 0 || allowedStarts.length > 28
      || [...allowedStarts].some(start => typeof start !== 'number' || !Number.isFinite(start)
        || start < availabilityStart || start >= availabilityEnd
        || Math.abs(start * 2 - Math.round(start * 2)) > 1e-9)
      || new Set(allowedStarts).size !== allowedStarts.length) {
      throw new TypeError('报告数据不完整：occupancyWindow.allowedStarts 必须是可安排区间内唯一的半小时开始时刻。');
    }
    allowedStarts = [...allowedStarts].sort((left, right) => left - right);
  }
  if (!isRecord(result.current)) throw new TypeError('报告数据不完整：occupancyWindow.current 必须是对象。');
  const duration = zone.end - zone.start;
  const validateMetrics = (metrics, path) => {
    if (!isRecord(metrics)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
    requireNumber(metrics.scheduledHours, `${path}.scheduledHours`);
    requireNumber(metrics.baselinePersonHours, `${path}.baselinePersonHours`);
    requireNumber(metrics.proposalPersonHours, `${path}.proposalPersonHours`);
    requireNumber(metrics.baselineShadeFraction, `${path}.baselineShadeFraction`, 0, 1);
    requireNumber(metrics.proposalShadeFraction, `${path}.proposalShadeFraction`, 0, 1);
    for (const [layout, hours, fraction] of [
      ['baseline', metrics.baselinePersonHours, metrics.baselineShadeFraction],
      ['proposal', metrics.proposalPersonHours, metrics.proposalShadeFraction]
    ]) {
      const expected = metrics.scheduledHours * (1 - fraction) * zone.people;
      if (Math.abs(hours - expected) > 1e-7) {
        throw new TypeError(`报告数据不完整：${path}.${layout}PersonHours 与人数、日间时长和遮蔽比例不一致。`);
      }
    }
  };
  const validateWindow = (window, path, daylightOnly = false) => {
    if (!isRecord(window)) throw new TypeError(`报告数据不完整：${path} 必须是对象。`);
    requireNumber(window.start, `${path}.start`, 0, 24);
    requireNumber(window.end, `${path}.end`, window.start, 24);
    if (window.end - window.start < 1e-9 || (daylightOnly && (window.start < 6 || window.end > 20))
      || Math.abs(window.end - window.start - duration) > 1e-9) {
      throw new TypeError(`报告数据不完整：${path} 必须保持原时长${daylightOnly ? '并位于 06:00–20:00' : ''}。`);
    }
  };
  validateWindow(result.current, 'occupancyWindow.current');
  if (Math.abs(result.current.start - zone.start) > 1e-9 || Math.abs(result.current.end - zone.end) > 1e-9) {
    throw new TypeError('报告数据不完整：occupancyWindow.current 必须匹配场景中的当前时段。');
  }
  validateMetrics(result.current, 'occupancyWindow.current');
  if (!Array.isArray(result.choices)) throw new TypeError('报告数据不完整：occupancyWindow.choices 必须是数组。');
  if ((result.status === 'ready' && result.choices.length === 0)
    || (result.status !== 'ready' && result.choices.some(choice => Math.abs(choice.shiftHours) > 1e-9))) {
    throw new TypeError('报告数据不完整：occupancyWindow.status 与候选数量不一致。');
  }
  const starts = new Set();
  const choices = result.choices.map((choice, index) => {
    const path = `occupancyWindow.choices[${index}]`;
    validateWindow(choice, path, true);
    if (starts.has(choice.start)) throw new TypeError(`报告数据不完整：${path}.start 重复。`);
    starts.add(choice.start);
    requireNumber(choice.shiftHours, `${path}.shiftHours`, -result.maxShiftHours, result.maxShiftHours);
    const isCurrent = Math.abs(choice.shiftHours) <= 1e-9;
    if (Math.abs(choice.shiftHours * 2 - Math.round(choice.shiftHours * 2)) > 1e-9
      || (!isCurrent && (choice.start < availabilityStart - 1e-9 || choice.end > availabilityEnd + 1e-9))
      || (!isCurrent && allowedStarts && !allowedStarts.some(start => Math.abs(start - choice.start) <= 1e-9))
      || Math.abs(choice.start - zone.start - choice.shiftHours) > 1e-9) {
      throw new TypeError(`报告数据不完整：${path}.shiftHours 与时段不一致。`);
    }
    requireNumber(choice.scheduledHours, `${path}.scheduledHours`);
    requireNumber(choice.baselinePersonHours, `${path}.baselinePersonHours`);
    requireNumber(choice.proposalPersonHours, `${path}.proposalPersonHours`);
    requireNumber(choice.baselineShadeFraction, `${path}.baselineShadeFraction`, 0, 1);
    requireNumber(choice.proposalShadeFraction, `${path}.proposalShadeFraction`, 0, 1);
    requireNumber(choice.proposalChangePersonHours, `${path}.proposalChangePersonHours`, -Infinity);
    requireNumber(choice.avoidedPersonHours, `${path}.avoidedPersonHours`);
    validateMetrics({ ...choice, scheduledHours: choice.scheduledHours }, path);
    if (Math.abs(choice.scheduledHours - result.current.scheduledHours) > 1e-9
      || Math.abs(choice.proposalChangePersonHours - (choice.proposalPersonHours - result.current.proposalPersonHours)) > 1e-7
      || Math.abs(choice.avoidedPersonHours - (choice.baselinePersonHours - choice.proposalPersonHours)) > 1e-7) {
      throw new TypeError(`报告数据不完整：${path} 与当前日间时长或变化量不一致。`);
    }
    return choice;
  }).sort((left, right) => left.start - right.start);
  return { zone, result: { ...result, availabilityStart, availabilityEnd, allowedStarts }, choices, previewOnly };
}

function decodeSvgEntities(value) {
  const named = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);
  return value.replace(/&(?:#(x[\da-f]+|\d+)|(amp|lt|gt|quot|apos));/gi, (_entity, numeric, name) => {
    if (!numeric) return named.get(name.toLowerCase());
    const code = /^x/i.test(numeric) ? parseInt(numeric.slice(1), 16) : Number(numeric);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : '\ufffd';
  });
}

function svgAttribute(name, rawValue, idPrefix) {
  const value = decodeSvgEntities(rawValue).trim();
  if (name === 'id') return svgIdentifier.test(value) ? `${idPrefix}-${value}` : null;
  if (['fill', 'stroke', 'filter', 'clip-path'].includes(name)) {
    const local = /^url\(\s*(['"]?)#([A-Za-z_][\w.-]*)\1\s*\)$/i.exec(value);
    if (local) return `url(#${idPrefix}-${local[2]})`;
    if (name === 'filter' || name === 'clip-path') return value === 'none' ? value : null;
  }
  if (['fill', 'stroke', 'stop-color', 'flood-color'].includes(name)) {
    return /^(?:[a-z]+|#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([\d.,%+\s-]+\))$/i.test(value) ? value : null;
  }
  if (svgNumericAttributes.has(name)) return /^[-+.\deE%,\s]+$/.test(value) ? value : null;
  if (svgWordAttributes.has(name)) return /^[\w\s-]+$/.test(value) ? value : null;
  if (name === 'font-family') return /^[\p{L}\p{N}\s"',.-]+$/u.test(value) ? value : null;
  if (name === 'd') return /^[MmZzLlHhVvCcSsQqTtAa\d\s.,+eE-]*$/.test(value) ? value : null;
  if (name === 'points') return /^[-+.\deE,\s]+$/.test(value) ? value : null;
  if (name === 'transform' || name === 'gradientTransform') {
    return /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([-+.\deE,\s]+\)\s*)+$/.test(value) ? value : null;
  }
  return null;
}

// Rebuild only static renderer primitives; malformed XML fails closed in both Node and browsers.
function sanitizeSvg(markup, idPrefix = 'report-diagram') {
  if (typeof markup !== 'string' || !markup.trim()) return '';
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(?:"[^"]*"|'[^']*'|[^'">])*?>|[^<]+/g;
  const attributes = /\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  const stack = [];
  const output = [];
  let position = 0;
  let rootSeen = false;
  for (const tokenMatch of markup.matchAll(tokens)) {
    if (tokenMatch.index !== position) return '';
    const token = tokenMatch[0];
    position += token.length;
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('<![CDATA[')) {
      if (stack.at(-1)?.emit) output.push(escapeHtml(token.slice(9, -3)));
      else if (!stack.length) return '';
      continue;
    }
    if (!token.startsWith('<')) {
      if (stack.at(-1)?.emit) output.push(escapeHtml(decodeSvgEntities(token)));
      else if (!stack.length && token.trim()) return '';
      continue;
    }
    const tag = /^<(\/?)([A-Za-z][\w:-]*)([\s\S]*?)>$/.exec(token);
    if (!tag) return '';
    const [, closing, name, body] = tag;
    if (closing) {
      const opened = stack.pop();
      if (body.trim() || opened?.name !== name) return '';
      if (opened.emit) output.push(`</${name}>`);
      continue;
    }
    if (!stack.length && (rootSeen || name !== 'svg')) return '';
    const emit = (!rootSeen || stack.at(-1)?.emit) && svgTags.has(name) && (name !== 'svg' || !rootSeen);
    rootSeen = true;
    const selfClosing = /\/$/.test(body);
    const source = selfClosing ? body.slice(0, -1) : body;
    const safeAttributes = [];
    const seen = new Set();
    let attributePosition = 0;
    while (source.slice(attributePosition).trim()) {
      attributes.lastIndex = attributePosition;
      const attribute = attributes.exec(source);
      if (!attribute || seen.has(attribute[1].toLowerCase())) return '';
      seen.add(attribute[1].toLowerCase());
      attributePosition = attributes.lastIndex;
      if (emit) {
        const value = svgAttribute(attribute[1], attribute[2] ?? attribute[3], idPrefix);
        if (value !== null) safeAttributes.push(` ${attribute[1]}="${escapeHtml(value)}"`);
      }
    }
    if (emit) {
      const rootAttributes = name === 'svg' ? ' xmlns="http://www.w3.org/2000/svg" role="img" aria-label="场地静态图，详细指标见报告表格"' : '';
      output.push(`<${name}${rootAttributes}${safeAttributes.join('')}>`);
      if (selfClosing) output.push(`</${name}>`);
    }
    if (!selfClosing) stack.push({ name, emit });
  }
  return rootSeen && position === markup.length && !stack.length ? output.join('') : '';
}

function shadeCell(result, shadeChange = null) {
  const fraction = result.scheduledHours > 0 ? `${number(result.shadeFraction * 100)}%` : '—';
  const change = shadeChange === null || result.scheduledHours <= 0 ? ''
    : `<small>${Math.abs(shadeChange) < .005 ? '显示精度内无变化' : `较现状 ${signedNumber(shadeChange, 2)} 个百分点`}</small>`;
  return `<td class="numeric">${fraction}<small>${number(result.shadeHours)} h 等效遮阴 / 人</small>${change}</td>`;
}

function groupRows(scene, results, distributionById) {
  return scene.zones.map(zone => {
    const baseline = results.baseline.get(zone.id);
    const proposal = results.proposal.get(zone.id);
    const distribution = distributionById.get(zone.id);
    const shadeChange = distribution.shadeFractionChange * 100;
    const peopleHourChange = distribution.avoidedPersonHours;
    const peopleHourLabel = Math.abs(peopleHourChange) < .005 ? '组内人时不变'
      : peopleHourChange > 0 ? `较现状少 ${number(peopleHourChange)} 人时`
        : `较现状多 ${number(Math.abs(peopleHourChange))} 人时`;
    return `<tr>
      <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>
      <td class="numeric">${number(zone.people, 0)}</td>
      <td>${escapeHtml(timeLabel(zone.start))}–${escapeHtml(timeLabel(zone.end))}<small>日间占用：<br>前 ${number(baseline.scheduledHours)} h / 后 ${number(proposal.scheduledHours)} h</small></td>
      ${shadeCell(baseline)}<td class="numeric">${number(baseline.exposureHours)}</td><td class="numeric">${number(baseline.personHours)}</td>
      ${shadeCell(proposal, shadeChange)}<td class="numeric">${number(proposal.exposureHours)}</td><td class="numeric">${number(proposal.personHours)}<small>${peopleHourLabel}</small></td>
    </tr>`;
  }).join('') || '<tr><td colspan="9" class="empty">未设置使用区域；没有可分配到群体的日照指标。</td></tr>';
}

function facilityRows(objects) {
  return objects.map(object => `<tr>
    <th scope="row">${escapeHtml(facilityNames.get(object.kind))}<small>${escapeHtml(object.id)}</small></th>
    <td class="numeric">x ${number(object.x)} / z ${number(object.z)}</td>
    <td class="numeric">${number(object.width)} × ${number(object.depth)}</td>
    <td class="numeric">${number(object.height)}</td>
    <td class="numeric">${number(object.transmission * 100)}%</td>
  </tr>`).join('') || '<tr><td colspan="5" class="empty">没有新增设施；当前方案与基准使用相同的设施。</td></tr>';
}

function methodRow(label, result) {
  const protection = result.totalOccupiedPersonHours > 0 ? `${number(result.protection * 100)}%` : '—';
  return `<tr><th scope="row">${escapeHtml(label)}</th><td class="numeric">${number(result.stepMinutes)}</td><td class="numeric">${number(result.cellSize)}</td><td class="numeric">${number(result.daylightHours)}</td><td class="numeric">${number(result.totalOccupiedPersonHours)}</td><td class="numeric">${protection}</td></tr>`;
}

function countLabel(value) {
  return Number.isInteger(value) ? number(value, 0) : escapeHtml(value);
}

function signedNumber(value, digits = 2) {
  const rounded = Number(value.toFixed(digits));
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
  return `${sign}${number(Math.abs(rounded), digits)}`;
}

function layoutStudySection(study, hour, offset) {
  const zonesById = new Map(study.a.scene.zones.map(zone => [zone.id, zone]));
  const rows = study.zones.map(result => {
    const zone = zonesById.get(result.id);
    const status = result.active ? '' : `<small>非活动组：${zone.people > 0 ? '无模型日间占用' : '假设人数为 0'}</small>`;
    const shade = fraction => result.active ? `${number(fraction * 100)}%` : '—';
    return `<tr>
      <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small>${status}</th>
      <td class="numeric">${shade(result.baselineShadeFraction)}</td>
      <td class="numeric">${number(result.baselinePersonHours)}</td>
      <td class="numeric">${shade(result.aShadeFraction)}</td>
      <td class="numeric">${number(result.aPersonHours)}</td>
      <td class="numeric">${shade(result.bShadeFraction)}</td>
      <td class="numeric">${number(result.bPersonHours)}</td>
      <td class="numeric">${result.active ? `${signedNumber(result.shadeFractionChange * 100)} 个百分点` : '—'}</td>
      <td class="numeric">${result.active ? `${signedNumber(result.personHoursChange)} 人时` : '—<small>不计为收益</small>'}</td>
    </tr>`;
  }).join('');
  const layouts = [['A', study.a, study.svgA], ['B', study.b, study.svgB]].map(([label, layout, svg]) => `<h3>布局 ${label} · 场地图与新增设施</h3>
    <figure>
      ${svg || '<p class="empty">未附场地图，或图形未通过静态 SVG 检查。数值和完整场景输入仍保留。</p>'}
      <figcaption>布局 ${label} · 本页会话快照，读图时刻 ${escapeHtml(timeLabel(hour))}（${escapeHtml(offset)}）；图层由调用方快照决定，全天统计独立重算。</figcaption>
    </figure>
    <div class="table-wrap"><table>
      <caption>布局 ${label} 新增设施坐标；位置为中心，单位为米；x 向东，z 向南，高度向上。完整输入保留下方原始精度。</caption>
      <thead><tr><th scope="col">设施 / 标识</th><th scope="col">中心 x / z（m）</th><th scope="col">宽 × 深（m）</th><th scope="col">高度（m）</th><th scope="col">透射率</th></tr></thead>
      <tbody>${facilityRows(layout.scene.objects.filter(object => object.added))}</tbody>
    </table></div>`).join('\n');

  return `<section aria-labelledby="layout-study-heading">
    <h2 id="layout-study-heading">A/B 手工布局对照 <small>Manual layout comparison</small></h2>
    <p>相同设施配置：A/B 新增设施的类型、数量、尺寸、高度和透射率一致，位置及新增设施 ID 可不同。这不是同等价格比较，也未计算造价。</p>
    <p>两份布局来自本页会话快照，页面重载不会保留快照；本导出文件保留本次输入。场地、日期、固定 UTC 偏移、活动区域与既有设施均为共同输入，沿用主报告的假设。下方完整场景输入保留复算所需的全部坐标与原始精度。</p>
    <p>基准移除全部新增设施。两份快照均按 ${number(study.stepMinutes, 0)} 分钟（30 min）时间步长与 ${number(study.cellSize, 0)} 米（2 m）空间采样重新计算，分析窗口为本地民用时间 06:00–20:00；沿用既有直射日照模型，不重新优化。</p>
    <dl class="metrics">
      <div class="metric"><dt>共同基准 · 直射日照人时</dt><dd>${number(study.a.comparison.baseline.totalPersonHours)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>布局 A · 直射日照人时</dt><dd>${number(study.a.comparison.proposal.totalPersonHours)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>布局 B · 直射日照人时</dt><dd>${number(study.b.comparison.proposal.totalPersonHours)}</dd><small>人·小时 / 分析日</small></div>
    </dl>
    <p>总直射日照人时变化（B − A）：${signedNumber(study.totalPersonHoursChange)} 人时。遮蔽百分点差为正表示 B 遮蔽更多，人时差为负表示 B 直射暴露更少；差值不构成布局推荐。</p>
    <div class="table-wrap"><table class="groups">
      <caption>按区域 ID 对齐；各组遮蔽比例为活动区面积加权平均，人时另按假设人数加权。全部变化均为 B − A。</caption>
      <thead>
        <tr><th scope="col" rowspan="2">使用群体 / ID</th><th scope="colgroup" colspan="2">共同基准</th><th scope="colgroup" colspan="2">布局 A</th><th scope="colgroup" colspan="2">布局 B</th><th scope="colgroup" colspan="2">变化 B − A</th></tr>
        <tr><th scope="col">遮蔽比例</th><th scope="col">直射人时</th><th scope="col">遮蔽比例</th><th scope="col">直射人时</th><th scope="col">遮蔽比例</th><th scope="col">直射人时</th><th scope="col">遮蔽百分点</th><th scope="col">直射人时</th></tr>
      </thead>
      <tbody>${rows || '<tr><td colspan="9" class="empty">未设置使用区域；没有可分配到群体的日照指标。</td></tr>'}</tbody>
    </table></div>
    <p class="note">仅人数大于零且有模型日间占用的组属于活动组。非活动组的遮蔽比例和变化以“—”标注，人时仍据实列出，不计为收益。等效直射人时不是温度、紫外线剂量或健康安全结论。</p>
    ${layouts}
    <details>
      <summary>用于复算的完整 A/B 场景输入（含共同输入、既有设施和活动区坐标）</summary>
      <pre class="explanation">${escapeHtml(JSON.stringify({ a: study.a.scene, b: study.b.scene }, null, 2))}</pre>
    </details>
  </section>`;
}

function sensitivityInterpretation(sensitivity) {
  const { minimumDifference, maximumDifference } = sensitivity;
  if (minimumDifference < 0 && maximumDifference > 0) {
    return { label: '可能反转', detail: '精确人数范围严格跨越 0，公平布局（fair）与总量布局（total）的累计暴露排序可能反转。' };
  }
  if (minimumDifference === 0 && maximumDifference === 0) {
    return { label: '可持平', detail: '整个范围内两布局的累计暴露差为 0。' };
  }
  if (minimumDifference === 0 || maximumDifference === 0) {
    const direction = maximumDifference > 0 ? '公平布局累计直射人时较多' : '公平布局累计直射人时较少';
    return { label: '可持平', detail: `范围触及 0；在其余范围内，${direction}。` };
  }
  return minimumDifference > 0
    ? { label: '公平布局较多', detail: '整个范围内公平布局（fair）的累计直射人时均较多。' }
    : { label: '公平布局较少', detail: '整个范围内公平布局（fair）的累计直射人时均较少。' };
}

function sensitivitySection(scene, alternatives, sensitivity) {
  const zonesById = new Map(scene.zones.map(zone => [zone.id, zone]));
  const fairById = new Map(alternatives.fair.comparison.proposal.zones.map(zone => [zone.id, zone.exposureHours]));
  const totalById = new Map(alternatives.total.comparison.proposal.zones.map(zone => [zone.id, zone.exposureHours]));
  const rows = sensitivity.ranges.map(({ id, nominal, minimum, maximum, coefficient }) => {
    const zone = zonesById.get(id);
    return `<tr>
      <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(id)}</small></th>
      <td class="numeric">${countLabel(nominal)}</td>
      <td class="numeric">${countLabel(minimum)}</td>
      <td class="numeric">${countLabel(maximum)}</td>
      <td class="numeric">${number(fairById.get(id), 3)} h</td>
      <td class="numeric">${number(totalById.get(id), 3)} h</td>
      <td class="numeric">${signedNumber(coefficient, 3)} h</td>
    </tr>`;
  }).join('');
  const percentage = `${number(sensitivity.percentage, Number.isInteger(sensitivity.percentage) ? 0 : 3)}%`;
  const interpretation = sensitivityInterpretation(sensitivity);

  return `<section aria-labelledby="sensitivity-heading">
    <div class="section-number">03 / 人数敏感性</div>
    <h2 id="sensitivity-heading">人数变化下两个固定布局的暴露差</h2>
    <p>这里只比较公平布局（fair）与总量布局（total）优化结果给出的两个固定布局；人数变化时不重新运行优化。各区域人数分别、独立地在下表范围内变化。fair − total 的正差表示公平布局累计直射暴露较总量布局更多；本范围是规划假设，不是统计置信区间。</p>
    <dl class="metrics">
      <div class="metric"><dt>公平 − 总量（fair − total）· 当前人数名义差</dt><dd>${signedNumber(sensitivity.nominalDifference, 3)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>独立人数范围内的精确差值极差</dt><dd>${signedNumber(sensitivity.minimumDifference, 3)} 至 ${signedNumber(sensitivity.maximumDifference, 3)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>区间解读</dt><dd>${escapeHtml(interpretation.label)}</dd><small>${escapeHtml(interpretation.detail)}</small></div>
    </dl>
    <p class="note">人数按当前值上下浮动 ${percentage}；上下界由敏感性计算给出。极差根据独立人数边界精确求得；每人暴露为优化器结果中的区域平均等效直射日照小时，结果显示到小数点后三位。</p>
    <div class="table-wrap">
      <table>
        <caption>区域按 ID 对齐；人数范围中的各组变化彼此独立。每人暴露单位为等效直射小时 / 人。</caption>
        <thead><tr><th scope="col">使用群体 / ID</th><th scope="col">当前人数</th><th scope="col">人数下界</th><th scope="col">人数上界</th><th scope="col">公平布局 fair / 人</th><th scope="col">总量布局 total / 人</th><th scope="col">公平 − 总量 / 人</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="empty">未设置使用区域。</td></tr>'}</tbody>
      </table>
    </div>
  </section>`;
}

function calendarShadeCell(result) {
  return result.scheduledHours > 0
    ? `<td class="numeric">${number(result.shadeFraction * 100)}%</td>`
    : '<td class="numeric">—<small>无日间占用</small></td>';
}

function calendarTreeTransmissionTable(scene, entries) {
  const trees = scene.objects.filter(object => object.kind === 'tree');
  if (!trees.length) return '<p class="note">场景没有树木，因此没有逐树透射率需要对照。</p>';

  const headers = trees.map(tree => `<th scope="col">${escapeHtml(tree.id)}</th>`).join('');
  const rows = entries.map(entry => `<tr>
    <th scope="row">${escapeHtml(entry.date)}</th>
    ${trees.map(tree => `<td class="numeric">${number(entry.treeTransmissions.get(tree.id) * 100)}%</td>`).join('')}
  </tr>`).join('');
  return `<div class="table-wrap">
    <table class="compact-table">
      <caption>逐日、逐树的有效直射透射率；未提供日历覆盖时沿用场景原值。</caption>
      <thead><tr><th scope="col">日期</th>${headers}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function hasTreeTransmissionOverrides(scene, entries) {
  const trees = scene.objects.filter(object => object.kind === 'tree');
  return entries.some(entry => trees.some(tree => entry.treeTransmissions.get(tree.id) !== tree.transmission));
}

function calendarSection(scene, calendar, entries, offset, sectionNumber) {
  const hasTransmissionOverrides = hasTreeTransmissionOverrides(scene, entries);
  const dateBasis = hasTransmissionOverrides
    ? '各日除替换分析日期外，还采用表中逐树有效直射透射率假设；'
    : '各日仅替换分析日期；';
  const dailyRows = entries.map(({ date, comparison }) => `<tr>
    <th scope="row">${escapeHtml(date)}</th>
    <td class="numeric">${number(comparison.baseline.totalPersonHours)}</td>
    <td class="numeric">${number(comparison.proposal.totalPersonHours)}</td>
    <td class="numeric">${number(comparison.avoidedPersonHours)}</td>
  </tr>`).join('');
  const zoneRows = entries.flatMap(entry => scene.zones.map(zone => {
    const baseline = entry.baseline.get(zone.id);
    const proposal = entry.proposal.get(zone.id);
    return `<tr class="calendar-zone">
      <th scope="row">${escapeHtml(entry.date)}<small>${escapeHtml(zone.label)} · ${escapeHtml(zone.id)}</small></th>
      <td class="numeric">${number(baseline.scheduledHours)} h</td>
      ${calendarShadeCell(baseline)}
      <td class="numeric">${number(baseline.exposureHours)} h</td>
      <td class="numeric">${number(proposal.scheduledHours)} h</td>
      ${calendarShadeCell(proposal)}
      <td class="numeric">${number(proposal.exposureHours)} h</td>
    </tr>`;
  })).join('');

  return `<section aria-labelledby="calendar-heading">
    <div class="section-number">${sectionNumber} / 跨日期对照</div>
    <h2 id="calendar-heading">${hasTransmissionOverrides ? '同一场地与布局在所选日期的日照差异（逐树有效直射透射率假设）' : '同一场地与布局在所选日期的日照差异'}</h2>
    <p>${dateBasis}场地几何、既有与新增设施布局、区域位置与人数及时段均固定，使用同一固定民用时间偏移（${escapeHtml(offset)}），不自动切换夏令时。时间步长 ${number(calendar.stepMinutes)} 分钟，空间采样 ${number(calendar.cellSize)} 米。</p>
    <p class="note">现状基准仍移除全部新增设施；对于保留的同一棵树，现状基准与当前布局使用同日相同的有效直射透射率输入。表中透射率是用户规划假设，不是树种、月份或日期的预测，也不是实测；模型不预测叶片季节变化或叶量。对照不改变当前场景的日期设置、固定 UTC 偏移或夏令时规则；天气不在模型中。</p>
    ${calendarTreeTransmissionTable(scene, entries)}
    <div class="table-wrap">
      <table>
        <caption>逐日直射日照人时；减少量为现状基准减去当前布局，单位为人·小时 / 日。</caption>
        <thead><tr><th scope="col">日期</th><th scope="col">现状 / 基准</th><th scope="col">当前布局</th><th scope="col">减少量</th></tr></thead>
        <tbody>${dailyRows}</tbody>
      </table>
    </div>
    <h3>逐日、逐组的面积加权结果</h3>
    <div class="table-wrap">
      <table>
        <caption>日间占用小时为有效采样时长；遮蔽率及直射小时为区域面积加权平均。— 表示无日间占用，遮蔽率不适用。</caption>
        <thead><tr><th scope="col">日期 / 使用群体</th><th scope="col">现状日间占用</th><th scope="col">现状面积加权遮蔽率</th><th scope="col">现状直射小时 / 人</th><th scope="col">当前日间占用</th><th scope="col">当前面积加权遮蔽率</th><th scope="col">当前直射小时 / 人</th></tr></thead>
        <tbody>${zoneRows || '<tr><td colspan="7" class="empty">未设置使用区域。</td></tr>'}</tbody>
      </table>
    </div>
    <p class="note">这些数值仅对应所列日期，不外推全年或季节变化，也不据此推断舒适性。</p>
  </section>`;
}

function occupancyWindowSection(scene, occupancyWindow, sectionNumber) {
  const { zone, result, choices, previewOnly } = occupancyWindow;
  const difference = value => {
    if (Math.abs(value) < 1e-9) return '与当前相同';
    const magnitude = Math.abs(value) < 0.01 ? '<0.01' : number(Math.abs(value));
    return `${value < 0 ? '少' : '多'} ${magnitude} 人时`;
  };
  const currentRow = `<tr>
    <th scope="row">当前 ${escapeHtml(timeLabel(result.current.start))}–${escapeHtml(timeLabel(result.current.end))}</th>
    <td class="numeric">${number(result.current.baselinePersonHours)}</td>
    <td class="numeric">${number(result.current.proposalPersonHours)}</td>
    <td class="numeric">与当前相同</td>
    <td class="numeric">${number(result.current.scheduledHours)} h</td>
  </tr>`;
  const choiceRows = choices.filter(choice => Math.abs(choice.shiftHours) > 1e-9).map(choice => `<tr>
    <th scope="row">${escapeHtml(timeLabel(choice.start))}–${escapeHtml(timeLabel(choice.end))}<small>平移 ${choice.shiftHours > 0 ? '+' : ''}${number(choice.shiftHours, 1)} h</small></th>
    <td class="numeric">${number(choice.baselinePersonHours)}</td>
    <td class="numeric">${number(choice.proposalPersonHours)}</td>
    <td class="numeric">${escapeHtml(difference(choice.proposalChangePersonHours))}</td>
    <td class="numeric">${number(choice.scheduledHours)} h</td>
  </tr>`).join('');
  const emptyStatus = result.status === 'inactive-zone' ? '该活动组的人数假设为零，没有可比较的人时。'
    : result.status === 'no-daylight' ? '当前活动窗口没有模型中的日间占用。'
      : '可安排时段和移动范围内没有保持相同日间占用时长的候选窗口。';
  return `<section aria-labelledby="occupancy-window-heading">
    <div class="section-number">${sectionNumber} / 活动时段比较</div>
    <h2 id="occupancy-window-heading">${escapeHtml(zone.label)} · 等时窗口的直射人时</h2>
    <p>${escapeHtml(scene.site.date)} · ${number(zone.people, Number.isInteger(zone.people) ? 0 : 1)} 人 · 当前 ${escapeHtml(timeLabel(result.current.start))}–${escapeHtml(timeLabel(result.current.end))} · 可安排 ${escapeHtml(timeLabel(result.availabilityStart))}–${escapeHtml(timeLabel(result.availabilityEnd))}${result.allowedStarts ? ` · 指定开始 ${escapeHtml(result.allowedStarts.map(timeLabel).join('、'))}` : ''} · 允许平移范围 ±${number(result.maxShiftHours, 1)} 小时。</p>
    ${previewOnly ? '<p class="note">只读日期预览：此表是该日期与当前树冠假设下的条件比较，不会应用候选日程。</p>' : ''}
    ${result.choices.length > 0 ? `<div class="table-wrap">
      <table class="compact-table">
        <caption>只分析此活动区；固定设施。每个候选只与同一采样下的当前窗口比较，不代表现实日程可调整。</caption>
        <thead><tr><th scope="col">活动窗口</th><th scope="col">没有新增设施 / 人时</th><th scope="col">当前设施方案 / 人时</th><th scope="col">相对当前时段</th><th scope="col">日间占用</th></tr></thead>
        <tbody>${currentRow}${choiceRows}</tbody>
      </table>
    </div>` : `<p class="note">${escapeHtml(emptyStatus)}</p>`}
    ${result.status === 'no-equivalent-window' && result.choices.length > 0
      ? `<p class="note">${result.allowedStarts ? '指定开始时刻内没有等日间占用候选' : '可安排时段内没有等日间占用候选'}；表中只保留当前时段作参考。</p>` : ''}
    <p class="note">结果是按人数、场地、设施和活动持续时间固定的直接日照情景比较；不预测温度、舒适度或健康风险，也不会自动选择时段。</p>
  </section>`;
}

function phaseCheckSection(scene, phaseCheck) {
  if (!phaseCheck) return '';
  const rangesById = new Map(phaseCheck.zoneRanges.map(range => [range.id, range]));
  const firstPhaseById = new Map(phaseCheck.phases[0].proposal.zones.map(metric => [metric.id, metric]));
  const activeZones = scene.zones.filter(zone => zone.people > 0
    && firstPhaseById.get(zone.id).scheduledHours > 0);
  const passingPhases = phaseCheck.minimumShadeFraction === null
    ? null
    : phaseCheck.phases.filter(phase => phase.meetsFloor === true).length;
  const groupRows = scene.zones.map(zone => {
    const range = rangesById.get(zone.id);
    const active = zone.people > 0 && firstPhaseById.get(zone.id).scheduledHours > 0;
    const rangeText = range.minShadeFraction === null
      ? '—'
      : `${number(range.minShadeFraction * 100)}%–${number(range.maxShadeFraction * 100)}%`;
    const phaseText = phaseCheck.minimumShadeFraction === null
      ? '未设底线'
      : active ? `${number(range.phasesMeetingFloor, 0)} / ${number(phaseCheck.phaseCount, 0)}` : '—';
    return `<tr>
      <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>
      <td class="numeric">${rangeText}</td>
      <td class="numeric">${phaseText}</td>
    </tr>`;
  }).join('');
  const targetText = phaseCheck.minimumShadeFraction === null
    ? '未提供遮蔽底线，因此只报告各组遮蔽比例范围。'
    : `底线为 ${(phaseCheck.minimumShadeFraction * 100).toFixed(2)}%；所有有效组同时达到底线的相位为 ${activeZones.length ? `${passingPhases} / ${number(phaseCheck.phaseCount, 0)}` : '不适用'}。`;

  return `<h3>格网起算相位敏感性</h3>
    <p>固定 1 米空间采样和 ${number(phaseCheck.stepMinutes)} 分钟时间步长，设施位置保持不变；每个活动区域分别以其西、北边界起算 0、0.25、0.5、0.75 米偏移，组合为 ${number(phaseCheck.phaseCount, 0)} 组预设相位。${targetText}</p>
    <div class="table-wrap">
      <table>
        <caption>各组范围为这组预设相位中的模型估计；相位达标数按有效组遮蔽比例计算。</caption>
        <thead><tr><th scope="col">使用群体 / ID</th><th scope="col" class="numeric">遮蔽比例范围</th><th scope="col" class="numeric">达到底线的相位</th></tr></thead>
        <tbody>${groupRows || '<tr><td colspan="3" class="empty">未设置使用区域。</td></tr>'}</tbody>
      </table>
    </div>
    <p class="note">这些区域相对相位是预先选定的敏感性检查点，不是概率样本、置信区间、误差界或实测真值；不同区域的格网分别从各自边界起算。</p>`;
}

function resolutionSection(scene, resolution, entries, floorTarget = null, phaseCheck = null) {
  const summaryRows = entries.map(entry => {
    const active = scene.zones.filter(zone => zone.people > 0 && entry.proposal.get(zone.id).scheduledHours > 0);
    const leastShade = active.length
      ? Math.min(...active.map(zone => entry.proposal.get(zone.id).shadeFraction))
      : null;
    const leastProtected = leastShade === null ? '—' : active
      .filter(zone => Math.abs(entry.proposal.get(zone.id).shadeFraction - leastShade) <= 1e-9)
      .map(zone => `${escapeHtml(zone.label)}（${escapeHtml(zone.id)}）`)
      .join('、');
    return `<tr>
      <th scope="row">${number(entry.cellSize)} m</th>
      <td class="numeric">${number(entry.comparison.proposal.totalPersonHours)} 人·小时</td>
      <td>${leastProtected}</td>
    </tr>`;
  }).join('');
  const groupRows = scene.zones.map(zone => {
    const shadeCells = entries.map(entry => {
      const proposal = entry.proposal.get(zone.id);
      return `<td class="numeric">${proposal.scheduledHours > 0 ? `${number(proposal.shadeFraction * 100)}%` : '—'}</td>`;
    }).join('');
    const marginRow = floorTarget === null ? '' : `<tr class="resolution-floor-margin">
      <th scope="row">${escapeHtml(zone.label)} · 距底线</th>
      ${entries.map(entry => {
        const proposal = entry.proposal.get(zone.id);
        if (zone.people <= 0 || proposal.scheduledHours <= 0) return '<td class="numeric">—</td>';
        const margin = (proposal.shadeFraction - floorTarget) * 100;
        return `<td class="numeric">${margin < 0 ? '−' : '+'}${number(Math.abs(margin))} 个百分点</td>`;
      }).join('')}
    </tr>`;
    return `<tr class="resolution-group">
      <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>
      ${shadeCells}
    </tr>${marginRow}`;
  }).join('');
  const floorStatus = floorTarget === null ? '' : (() => {
    const failures = entries.slice(1).flatMap(entry => scene.zones.flatMap(zone => {
      const proposal = entry.proposal.get(zone.id);
      return zone.people > 0 && proposal.scheduledHours > 0 && proposal.shadeFraction < floorTarget
        ? [`${escapeHtml(zone.label)}（${number(entry.cellSize)} m：−${number((floorTarget - proposal.shadeFraction) * 100)} 个百分点）`]
        : [];
    }));
    return failures.length
      ? `<p>细采样下未全部达到 ${(floorTarget * 100).toFixed(2)}% 底线：${failures.join('、')}。此布局已固定；这些复算是模型估算，不是现场保证。</p>`
      : `<p>此固定布局在 2、1、0.5 米采样下均达到 ${(floorTarget * 100).toFixed(2)}% 底线；这些复算仍是模型估算，不是现场保证。</p>`;
  })();

  return `<section aria-labelledby="resolution-heading">
    <h2 id="resolution-heading">空间采样敏感性核对</h2>
    <p>保持当前场景、设施布局和优化结果固定，以 ${number(resolution.stepMinutes)} 分钟时间步长分别按 2、1、0.5 米空间采样重新计算；不重新优化。</p>
    <div class="table-wrap">
      <table>
        <caption>各采样尺寸下的方案直射日照人时与最低有效遮蔽群；仅把人数大于零且有日间占用的区域纳入最低组判定。</caption>
        <thead><tr><th scope="col">空间采样</th><th scope="col">方案直射日照人时</th><th scope="col">最低有效遮蔽群</th></tr></thead>
        <tbody>${summaryRows}</tbody>
      </table>
    </div>
    <div class="table-wrap">
      <table>
        <caption>各群体方案遮蔽比例${floorTarget === null ? '' : '及相对用户底线的有符号差值'}；“—”表示无日间占用，比例不适用。</caption>
        <thead><tr><th scope="col">使用群体 / ID</th>${entries.map(entry => `<th scope="col" class="numeric">${number(entry.cellSize)} m</th>`).join('')}</tr></thead>
        <tbody>${groupRows || '<tr><td colspan="4" class="empty">未设置使用区域。</td></tr>'}</tbody>
      </table>
    </div>
    ${floorStatus}
    ${phaseCheckSection(scene, phaseCheck)}
    <p class="note">这是固定布局的空间采样敏感性核对，不是真值、误差界或置信区间；更细的采样结果不保证更接近真实场地。当前结果只反映本报告中的场景输入；既有默认案例来自虚构小院，不据此外推实地表现。</p>
  </section>`;
}

function temporalSensitivitySection(scene, temporalSensitivity, entries) {
  const stepValues = entries.map(entry => number(entry.comparison.proposal.totalPersonHours));
  const shortDaylightWarnings = scene.zones.flatMap(zone => {
    if (zone.people <= 0) return [];
    const coarse = entries[0].proposal.get(zone.id);
    const finer = entries.slice(1).map(entry => entry.proposal.get(zone.id)?.scheduledHours ?? 0);
    const maximumFinerHours = Math.max(0, ...finer);
    return coarse?.scheduledHours <= 0 && maximumFinerHours > 0
      ? [`${escapeHtml(zone.label)}（30 分钟为 0 小时，较细步长最多显示 ${number(maximumFinerHours)} 小时）`]
      : [];
  });
  const shortDaylightNote = shortDaylightWarnings.length
    ? `<p class="warning">注意：${shortDaylightWarnings.join('；')}。30 分钟中点采样可能漏掉短时日照；这只是敏感性提示，不会替换主分析。</p>`
    : '';
  const personHourRows = scene.zones.map(zone => `<tr>
    <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>
    ${entries.map(entry => {
      const metric = entry.proposal.get(zone.id);
      return metric.scheduledHours > 0 && zone.people > 0
        ? `<td class="numeric">${number(metric.scheduledHours)} h / ${number(metric.personHours)} 人·小时 / ${number(metric.shadeFraction * 100)}%</td>`
        : '<td class="numeric">—</td>';
    }).join('')}
  </tr>`).join('');

  return `<section aria-labelledby="temporal-sensitivity-heading">
    <h2 id="temporal-sensitivity-heading">时间步长敏感性核对</h2>
    <p>固定当前场景与设施布局，以 ${number(temporalSensitivity.cellSize)} 米空间格网和中点时间采样分别重算；不重新优化。方案直射人时在这五个选定步长下为 ${number(Math.min(...stepValues))}–${number(Math.max(...stepValues))} 人·小时。</p>
    ${shortDaylightNote}
    <div class="table-wrap">
      <table>
        <caption>各行是一个选定步长下的模型结果；组别单元格依次为日间占用 / 直射人时 / 活动区平均遮蔽比例。“—”表示无人或没有日间占用。</caption>
        <thead><tr><th scope="col">使用群体 / ID</th>${entries.map(entry => `<th scope="col" class="numeric">${number(entry.stepMinutes)} 分钟</th>`).join('')}</tr></thead>
        <tbody>
          <tr><th scope="row">全体方案直射人时</th>${stepValues.map(value => `<td class="numeric">${value} 人·小时</td>`).join('')}</tr>
          <tr><th scope="row">相对现状减少人时</th>${entries.map(entry => `<td class="numeric">${number(entry.comparison.avoidedPersonHours)} 人·小时</td>`).join('')}</tr>
          ${personHourRows || '<tr><td colspan="6" class="empty">未设置使用区域。</td></tr>'}
        </tbody>
      </table>
    </div>
    <p class="note">各步长差异是选定中点采样下的敏感性比较，不是误差界、置信区间或实测真值；较细步长不保证单调收敛或更接近现场。30 分钟仍是主分析默认值。本节固定当前布局，不重新选址，因此不能证明优化器在其他步长下会选择同一位置。</p>
  </section>`;
}

function optimizerSensitivitySection(scene, optimizerSensitivity, validated) {
  const objectives = ['fair', 'total'];
  const objectiveLabels = {
    fair: '公平目标（fair）',
    total: '总量目标（total）'
  };
  const relationLabels = { better: '更高', worse: '更低', tie: '相同' };
  const designRows = objectives.flatMap(objective => [30, 5].map(stepMinutes => {
    const result = validated.resultsByStep.get(stepMinutes).get(objective);
    const placements = result.objects.length
      ? result.objects.map(object => `${escapeHtml(object.id)}（${number(object.x)}，${number(object.z)}）`).join('；')
      : '未新增设施';
    return `<tr>
      <th scope="row">${objectiveLabels[objective]}</th>
      <td class="numeric">${number(stepMinutes, 0)} 分钟</td>
      <td class="numeric">${result.objects.length} / ${optimizerSensitivity.count}</td>
      <td class="numeric">${number(result.comparison.proposal.totalPersonHours)} 人·小时</td>
      <td>${placements}</td>
    </tr>`;
  })).join('');
  const placementSummary = objectives.map(objective => `<li>${objectiveLabels[objective]}：${
    optimizerSensitivity.placementsChanged[objective] ? '30 与 5 分钟设计得到不同摆位' : '30 与 5 分钟设计得到相同摆位'
  }。</li>`).join('');
  const crossRows = [...validated.crossEvaluationsByKey.values()].map(evaluation => {
    const objective = evaluation.objective;
    const designStep = number(evaluation.designStepMinutes, 0);
    const evaluationStep = number(evaluation.evaluationStepMinutes, 0);
    const selectedPersonHours = evaluation.comparison.proposal.totalPersonHours;
    const referencePersonHours = validated.resultsByStep.get(evaluation.evaluationStepMinutes)
      .get(objective).comparison.proposal.totalPersonHours;
    const fairness = evaluation.fairnessComparison;
    const selectedZone = fairness.selectedZoneId
      ? scene.zones.find(zone => zone.id === fairness.selectedZoneId) : null;
    const referenceZone = fairness.referenceZoneId
      ? scene.zones.find(zone => zone.id === fairness.referenceZoneId) : null;
    const rankGroups = selectedZone && referenceZone
      ? `（${escapeHtml(selectedZone.label)} ↔ 同位 ${escapeHtml(referenceZone.label)}）` : '';
    const fairnessRelation = fairness.noActiveZones ? '无有效活动组（不适用）'
      : fairness.lengthMismatch
        ? `有效组数量不同（向量长度关系：${relationLabels[fairness.relation]}）`
        : fairness.firstDifferentRank === null ? '完整比例向量相同'
          : `第 ${fairness.firstDifferentRank} 位${relationLabels[fairness.relation]}${rankGroups}`;
    const targetDifference = objective === 'total'
      ? `${number(evaluation.totalRegretPersonHours)} 人·小时总量遗憾`
      : fairness.noActiveZones ? '无有效活动组（不适用）'
        : fairness.lengthMismatch ? `第 ${fairness.firstDifferentRank} 位无对应遮蔽比例`
          : fairness.firstDifferentRank === null ? '无不同位次'
            : `${fairness.firstDifferentRank} 位 ${signedNumber(fairness.shadeDifferencePercentagePoints,
              Math.abs(fairness.shadeDifferencePercentagePoints) < 0.005 ? 8 : 2)} 个百分点`;
    return `<tr class="optimizer-cross-evaluation">
      <th scope="row">${objectiveLabels[objective]}</th>
      <td class="numeric">${designStep} 分钟</td>
      <td class="numeric">${evaluationStep} 分钟</td>
      <td class="numeric">${number(selectedPersonHours)} 人·小时</td>
      <td class="numeric">${number(referencePersonHours)} 人·小时</td>
      <td>${fairnessRelation}</td>
      <td>${targetDifference}</td>
    </tr>`;
  }).join('');
  const zoneTables = objectives.map(objective => {
    const zoneRows = scene.zones.map(zone => {
      const values = [30, 5].flatMap(designStep => [30, 5].map(evaluationStep => {
        const comparison = validated.crossEvaluationsByKey.get(`${objective}:${designStep}:${evaluationStep}`).comparison;
        const metric = comparison.proposal.zones.find(item => item.id === zone.id);
        return metric.scheduledHours > 0 && zone.people > 0
          ? `<td class="numeric">${number(metric.personHours)} 人时 / ${number(metric.shadeFraction * 100)}%</td>`
          : '<td class="numeric">—</td>';
      })).join('');
      return `<tr><th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>${values}</tr>`;
    }).join('');
    return `<div class="table-wrap">
      <table>
        <caption>${objectiveLabels[objective]}下各区域的交叉回评：方案直射人时 / 活动区平均遮蔽比例；“—”表示无人或无日间占用。</caption>
        <thead><tr><th scope="col">使用群体 / ID</th>${[30, 5].flatMap(designStep => [30, 5].map(evaluationStep =>
          `<th scope="col" class="numeric">${number(designStep, 0)} → ${number(evaluationStep, 0)} 分钟</th>`
        )).join('')}</tr></thead>
        <tbody>${zoneRows || '<tr><td colspan="5" class="empty">未设置使用区域。</td></tr>'}</tbody>
      </table>
    </div>`;
  }).join('');

  return `<section aria-labelledby="optimizer-sensitivity-heading">
    <h2 id="optimizer-sensitivity-heading">摆位敏感性核对</h2>
    <p>分别以 30 分钟和 5 分钟时间采样运行 ${escapeHtml(facilityNames.get(optimizerSensitivity.kind))} 的公平与总量优化；每次最多布置 ${number(optimizerSensitivity.count, 0)} 个设施，候选中心数为 ${number(optimizerSensitivity.candidateCount, 0)}。下表再把两种设计步长得到的摆位，分别按 30 分钟和 5 分钟采样交叉回评。</p>
    <ul>${placementSummary}</ul>
    <div class="table-wrap">
      <table>
        <caption>两种设计步长下有限候选启发式的摆位及其本步长方案直射人时。</caption>
        <thead><tr><th scope="col">优化目标</th><th scope="col">设计采样</th><th scope="col">新增设施 / 上限</th><th scope="col">方案直射人时</th><th scope="col">新增设施 ID 与中心坐标（米）</th></tr></thead>
        <tbody>${designRows}</tbody>
      </table>
    </div>
    <div class="table-wrap">
      <table>
        <caption>交叉回评与同目标、同评估步长重新选出的启发式摆位比较。公平排序按有效区域的遮蔽比例从低到高逐位比较，差值以所示位次的“当前摆位 − 同步长参考摆位”计算。</caption>
        <thead><tr><th scope="col">优化目标</th><th scope="col">摆位设计采样</th><th scope="col">回评采样</th><th scope="col">该摆位直射人时</th><th scope="col">同采样重选摆位直射人时</th><th scope="col">完整公平比例向量关系（低→高）</th><th scope="col">首异位次差 / 总量遗憾</th></tr></thead>
        <tbody>${crossRows}</tbody>
      </table>
    </div>
    ${zoneTables}
    <p class="note">这只核对有限候选贪心启发式在两种选定采样步长下的摆位敏感性。公平向量差为正表示首个不同位次遮蔽比例更高，负表示更低；无有效活动组时标记不适用。生产 fair 优化器在完整遮蔽比例向量相同时，再以遮荫人时打破并列。本节 5 分钟采样不是真值，也不是更准确的依据；这些结果不给出误差界或置信区间，也不证明候选空间或连续空间中的全局最优。它们是模型比较，不是现场测量。</p>
  </section>`;
}

function floorCheckSection(scene, floorCheck) {
  const labels = {
    feasible: '找到达标布局',
    infeasible: '当前候选集没有达标布局',
    'no-active-zones': '没有可设定下限的有效活动组',
    'candidate-limit': '候选中心超过搜索上限'
  };
  const rows = floorCheck.layouts
    ? scene.zones.map(zone => {
      const proposal = floorCheck.layouts.proposal.get(zone.id);
      const active = zone.people > 0 && proposal.scheduledHours > 0;
      return `<tr>
        <th scope="row">${escapeHtml(zone.label)}<small>${escapeHtml(zone.id)}</small></th>
        <td class="numeric">${zone.people > 0 ? number(zone.people, 0) : '0'}</td>
        <td class="numeric">${active ? `${number(proposal.shadeFraction * 100)}%` : '—'}</td>
        <td>${active ? `${number(proposal.exposureHours)} h / 人` : '—'}</td>
      </tr>`;
    }).join('') : '';
  const total = floorCheck.layouts
    ? `<p>${floorCheck.status === 'feasible' ? '找到的达标候选布局' : '仅供诊断、未应用的最高可达布局'}减少 ${number(floorCheck.comparison.avoidedPersonHours)} 人时。</p>`
    : '';
  const maximum = floorCheck.maximumAttainableShadeFraction === null ? ''
    : `<p>当前离散候选搜索中的最高可达最低组遮蔽比例：${number(floorCheck.maximumAttainableShadeFraction * 100)}%。</p>`;
  return `<section aria-labelledby="floor-check-heading">
    <h2 id="floor-check-heading">每组遮蔽底线检查</h2>
    <p>用户设定的有效活动组遮蔽下限为 ${number(floorCheck.minimumShadeFraction * 100)}%。${escapeHtml(floorCheck.message)}</p>
    ${total}${maximum}
    ${rows ? `<div class="table-wrap"><table>
      <caption>检查布局中各组的活动区平均遮蔽率。只将人数和模型日间占用均为正的组纳入底线条件。</caption>
      <thead><tr><th scope="col">使用群体 / ID</th><th scope="col">人数</th><th scope="col">活动区平均遮蔽</th><th scope="col">直射小时 / 人</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : ''}
    <p class="note">此检查遍历最多两座设施的有限候选布局，采用 30 分钟与 2 米采样；只在所有有效组达标时提供可应用方案。未达标时的最高可达布局只供诊断，不会作为已达标方案应用。该下限是规划偏好，不是健康、舒适或安全标准，也不证明连续空间全局最优。</p>
    <p class="explanation">${escapeHtml(floorCheck.explanation)}</p>
  </section>`;
}

export function createReportHtml({ scene, comparison, hour = 12, objective = '', explanation = '', svgMarkup = '', alternatives, sensitivityPercentage = 25, calendar, occupancyWindow, occupancyWindowPreviewOnly = false, resolution, temporalSensitivity, optimizerSensitivity, floorCheck, layoutStudy, routeStudyExcluded = false }) {
  const results = validateReport(scene, comparison, hour);
  const distribution = summarizeDistribution(scene, comparison);
  const distributionById = new Map(distribution.zones.map((zone) => [zone.id, zone]));
  const sensitivity = alternatives === undefined
    ? null
    : compareOccupancyRanges(scene, alternatives, sensitivityPercentage);
  const hasSensitivity = sensitivity !== null;
  const hasCalendar = calendar !== undefined && calendar !== null;
  const calendarEntries = hasCalendar ? validateCalendar(scene, calendar) : null;
  const hasOccupancyWindow = occupancyWindow !== undefined && occupancyWindow !== null;
  const validatedOccupancyWindow = hasOccupancyWindow
    ? validateOccupancyWindow(scene, occupancyWindow, occupancyWindowPreviewOnly) : null;
  const hasResolution = resolution !== undefined && resolution !== null;
  const resolutionEntries = hasResolution ? validateResolution(scene, resolution) : null;
  const phaseCheck = hasResolution && resolution.phaseCheck !== undefined
    ? validatePhaseCheck(scene, resolution.phaseCheck) : null;
  const hasTemporalSensitivity = temporalSensitivity !== undefined && temporalSensitivity !== null;
  const temporalSensitivityEntries = hasTemporalSensitivity
    ? validateTemporalSensitivity(scene, temporalSensitivity) : null;
  const hasOptimizerSensitivity = optimizerSensitivity !== undefined && optimizerSensitivity !== null;
  const validatedOptimizerSensitivity = hasOptimizerSensitivity
    ? validateOptimizerSensitivity(scene, optimizerSensitivity) : null;
  const hasFloorCheck = floorCheck !== undefined && floorCheck !== null;
  const validatedFloorCheck = hasFloorCheck ? validateFloorCheck(scene, floorCheck) : null;
  const hasLayoutStudy = layoutStudy !== undefined && layoutStudy !== null;
  const validatedLayoutStudy = hasLayoutStudy ? validateLayoutStudy(scene, layoutStudy) : null;
  const appliedFloorTarget = objective === 'floor' && validatedFloorCheck?.status === 'feasible'
    ? validatedFloorCheck.minimumShadeFraction : null;
  if (phaseCheck && appliedFloorTarget !== null
    && phaseCheck.minimumShadeFraction !== appliedFloorTarget) {
    throw new TypeError('报告数据不完整：相位核对遮蔽底线必须与已应用方案一致。');
  }
  const added = scene.objects.filter(object => object.added);
  const svg = sanitizeSvg(svgMarkup);
  const offset = offsetLabel(scene.site.utcOffset);
  const objectiveText = objectiveNames.get(objective) ?? (objective ? `其他目标：${String(objective)}` : '手动方案 / 未指定优化目标');
  const explanationText = String(explanation ?? '').trim() || '本报告记录当前方案；未提供自动布置说明，不能据此推断方案经过优化。';
  const improvement = comparison.baseline.totalPersonHours > 0
    ? `相对基准减少 ${number(comparison.improvementPercent)}%`
    : '基准直射人时为 0；相对减少比例不适用。';
  const facilitySectionNumber = String(3 + Number(hasSensitivity) + Number(hasCalendar) + Number(hasOccupancyWindow)).padStart(2, '0');
  const methodSectionNumber = String(Number(facilitySectionNumber) + 1).padStart(2, '0');
  const sourcesSectionNumber = String(Number(methodSectionNumber) + 1).padStart(2, '0');
  const calendarSectionNumber = String(3 + Number(hasSensitivity)).padStart(2, '0');
  const optionalSections = [
    hasSensitivity ? sensitivitySection(scene, alternatives, sensitivity) : '',
    hasCalendar ? calendarSection(scene, calendar, calendarEntries, offset, calendarSectionNumber) : '',
    hasOccupancyWindow ? occupancyWindowSection(scene, validatedOccupancyWindow,
      String(3 + Number(hasSensitivity) + Number(hasCalendar)).padStart(2, '0')) : '',
    hasResolution ? resolutionSection(scene, resolution, resolutionEntries, appliedFloorTarget, phaseCheck) : '',
    hasTemporalSensitivity ? temporalSensitivitySection(scene, temporalSensitivity, temporalSensitivityEntries) : '',
    hasOptimizerSensitivity ? optimizerSensitivitySection(scene, optimizerSensitivity, validatedOptimizerSensitivity) : '',
    hasFloorCheck ? floorCheckSection(scene, validatedFloorCheck) : '',
    hasLayoutStudy ? layoutStudySection(validatedLayoutStudy, hour, offset) : ''
  ].filter(Boolean).join('\n\n  ');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>${escapeHtml(scene.title)} · 共荫场景报告</title>
  <style>
    :root { color-scheme: light; font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; color: #263e35; background: #e9eee8; }
    * { box-sizing: border-box; }
    body { margin: 0; font-size: 14px; line-height: 1.75; }
    main { max-width: 1100px; margin: 36px auto; padding: 48px 52px; background: #fffef9; border-top: 5px solid #39705b; box-shadow: 0 10px 44px #263e3512; }
    header { border-bottom: 1px solid #cbd5ca; padding-bottom: 24px; }
    .eyebrow, .section-number { color: #52725f; font-size: 11px; letter-spacing: .13em; }
    h1 { margin: 12px 0 6px; font-family: "Songti SC", SimSun, serif; font-size: 36px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .subtitle { margin: 0; color: #586a5d; }
    .metadata { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; margin: 22px 0 0; }
    .metadata div { min-width: 0; }
    dt { font-size: 11px; color: #647568; }
    dd { margin: 0; overflow-wrap: anywhere; }
    section { margin-top: 30px; }
    h2 { font-size: 19px; font-weight: 600; margin: 2px 0 12px; }
    p { margin: 8px 0; }
    .metrics { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #cbd5ca; margin-top: 18px; }
    .metric { padding: 18px; min-width: 0; }
    .metric + .metric { border-left: 1px solid #cbd5ca; }
    .metric dt { font-size: 12px; }
    .metric dd { font-size: 32px; line-height: 1.5; font-variant-numeric: tabular-nums; }
    .metric small { font-size: 11px; color: #586a5d; }
    .metric:last-child { background: #edf3e9; }
    .note { color: #586a5d; font-size: 12px; }
    .warning { padding: 10px 12px; border-left: 3px solid #b86e4f; color: #8f5946; background: #fff4ec; font-size: 12px; }
    figure { margin: 24px 0 0; padding: 16px; border: 1px solid #d9dfd3; break-inside: avoid; }
    figure svg { display: block; width: 100%; height: auto; max-height: 420px; }
    figcaption { margin-top: 12px; color: #586a5d; font-size: 11px; }
    .empty { padding: 24px 12px; text-align: center; color: #647568; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12px; line-height: 1.55; }
    table.compact-table { width: auto; max-width: 100%; table-layout: auto; font-size: 11px; }
    .compact-table th, .compact-table td { padding: 5px 8px; }
    caption { text-align: left; color: #586a5d; font-size: 11px; padding: 0 0 10px; }
    th, td { padding: 10px 7px; text-align: left; border-bottom: 1px solid #dce2d8; vertical-align: top; overflow-wrap: anywhere; }
    thead th { color: #405e4c; background: #eef2e9; font-weight: 600; }
    thead tr:first-child th { border-top: 1px solid #cbd5ca; }
    tbody th { font-weight: 500; }
    tbody tr:nth-child(even) { background: #f8f9f3; }
    small { display: block; color: #647568; font-size: 10px; font-weight: 400; }
    .numeric { text-align: right; font-variant-numeric: tabular-nums; }
    .group-name { width: 17%; }
    .group-people { width: 6%; }
    .group-window { width: 19%; }
    .explanation { padding: 14px 18px; border-left: 3px solid #97ad91; background: #f4f6ee; white-space: pre-wrap; overflow-wrap: anywhere; }
    .limits { padding-left: 20px; }
    .limits li { margin: 7px 0; }
    a { color: #285d49; text-underline-offset: 3px; overflow-wrap: anywhere; }
    .source-url { display: block; color: #586a5d; font-size: 10px; }
    footer { border-top: 1px solid #cbd5ca; margin-top: 30px; padding-top: 12px; font-size: 11px; color: #647568; }
    @media (max-width: 700px) {
      main { margin: 0; padding: 24px 18px; }
      h1 { font-size: 28px; }
      .metadata { grid-template-columns: 1fr; }
      .metric { padding: 12px 8px; }
      .metric dd { font-size: 23px; }
      .groups { min-width: 700px; }
    }
    @page { size: A4; margin: 16mm 13mm; }
    @media print {
      :root, body { background: white; color: #20382d; font-size: 10pt; }
      main { width: auto; max-width: none; margin: 0; padding: 0; border-top-width: 2pt; box-shadow: none; }
      header { padding-top: 5mm; padding-bottom: 4mm; }
      h1 { font-size: 25pt; }
      h2 { font-size: 14pt; break-after: avoid; }
      .metadata { grid-template-columns: 1fr 1fr; gap: 2mm 6mm; margin-top: 4mm; }
      section { margin-top: 6mm; }
      .metrics, tr, .explanation { break-inside: avoid; }
      .metric { padding: 3mm; }
      .metric dd { font-size: 23pt; }
      figure { padding: 3mm; margin-top: 5mm; }
      figure svg { max-height: 90mm; }
      .table-wrap { overflow: visible; }
      table, .groups { min-width: 0; font-size: 8pt; }
      th, td { padding: 2mm 1.2mm; }
      thead { display: table-header-group; }
      caption { break-after: avoid; }
      small, .source-url { font-size: 7pt; }
      footer { margin-top: 6mm; }
      a { color: inherit; }
    }
  </style>
</head>
<body>
<main>
  <header>
    <div class="eyebrow">共荫 / COMMONSHADE · 场景报告</div>
    <h1>${escapeHtml(scene.title)}</h1>
    <p class="subtitle">让遮阴落在人们停留的地方 · 直射日照分配记录</p>
    <dl class="metadata">
      <div><dt>分析日期</dt><dd>${escapeHtml(scene.site.date)}</dd></div>
      <div><dt>场地位置</dt><dd>纬度 ${number(scene.site.latitude, 5)}° / 经度 ${number(scene.site.longitude, 5)}°</dd></div>
      <div><dt>本地民用时间</dt><dd>${escapeHtml(offset)}，固定偏移；不自动切换夏令时</dd></div>
      <div><dt>场地尺寸与标识</dt><dd>${number(scene.bounds.width)} × ${number(scene.bounds.depth)} m · ${escapeHtml(scene.id)}</dd></div>
    </dl>
  </header>

  <section aria-labelledby="summary-heading">
    <div class="section-number">01 / 对比结果</div>
    <h2 id="summary-heading">同一日、同一群体，实施前与实施后</h2>
    <p>基准保留既有设施、移除全部新增设施；当前方案包含 ${number(added.length, 0)} 项新增设施与 ${number(scene.objects.length - added.length, 0)} 项既有设施。两者使用相同的场地、日期与占用假设。</p>
    <dl class="metrics">
      <div class="metric"><dt>实施前 · 直射日照人时</dt><dd>${number(comparison.baseline.totalPersonHours)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>实施后 · 直射日照人时</dt><dd>${number(comparison.proposal.totalPersonHours)}</dd><small>人·小时 / 分析日</small></div>
      <div class="metric"><dt>减少的直射日照人时</dt><dd>${number(comparison.avoidedPersonHours)}</dd><small>${improvement}</small></div>
    </dl>
    <p class="note">1 人时 = 1 人在区域平均条件下累计 1 小时等效直射日照。数值按两位小数显示，舍入不代表模型精度。</p>
    ${routeStudyExcluded ? '<p class="note">本报告未包含页面中的临时路线诊断。</p>' : ''}
    <figure>
      ${svg || '<p class="empty">未附场地图，或图形未通过静态 SVG 检查。数值记录见下列表格。</p>'}
      <figcaption>图 1 · 当前视图快照，${escapeHtml(timeLabel(hour))}（${escapeHtml(offset)}）。图层及基准 / 方案状态由调用方快照决定；读图时刻不改变 06:00–20:00 的全天统计。</figcaption>
    </figure>
  </section>

  <section aria-labelledby="groups-heading">
    <div class="section-number">02 / 谁获得了遮阴</div>
    <h2 id="groups-heading">每个使用群体都保留在账上</h2>
    <div class="table-wrap">
      <table class="groups">
        <caption>群体与占用时段；遮阴比例及等效直射时长为区域面积加权平均，直射人时另按人数加权。</caption>
        <colgroup><col class="group-name"><col class="group-people"><col class="group-window"></colgroup><colgroup span="3"></colgroup><colgroup span="3"></colgroup>
        <thead>
          <tr><th scope="col" rowspan="2">使用群体 / 区域</th><th scope="col" rowspan="2">人数</th><th scope="col" rowspan="2">占用时段</th><th scope="colgroup" colspan="3">实施前 · 基准</th><th scope="colgroup" colspan="3">实施后 · 当前方案</th></tr>
          <tr><th scope="col">遮阴比例</th><th scope="col">直射小时 / 人</th><th scope="col">直射人时</th><th scope="col">遮阴比例</th><th scope="col">直射小时 / 人</th><th scope="col">直射人时</th></tr>
        </thead>
        <tbody>${groupRows(scene, results, distributionById)}</tbody>
      </table>
    </div>
    <p class="note">日间占用是占用时段与分析窗口、日照条件相交后的采样时长。“—”表示无日间占用，比例不适用（引擎约定为 0）；人数为 0 的区域仍展示几何结果，但不贡献人时。分组人数不去重。</p>
  </section>

  ${optionalSections}

  <section aria-labelledby="facilities-heading">
    <div class="section-number">${facilitySectionNumber} / 当前干预</div>
    <h2 id="facilities-heading">新增设施清单</h2>
    <table>
      <caption>全部位置为中心坐标，单位为米；x 向东，z 向南，高度向上。透射率 0% 表示不透光，100% 表示完全透过。</caption>
      <thead><tr><th scope="col">设施 / 标识</th><th scope="col">中心 x / z（m）</th><th scope="col">宽 × 深（m）</th><th scope="col">高度（m）</th><th scope="col">透射率</th></tr></thead>
      <tbody>${facilityRows(added)}</tbody>
    </table>
    <p><strong>方案目标：</strong>${escapeHtml(objectiveText)}</p>
    <p class="explanation">${escapeHtml(explanationText)}</p>
  </section>

  <section aria-labelledby="method-heading">
    <div class="section-number">${methodSectionNumber} / 计算依据</div>
    <h2 id="method-heading">把采样设置和假设一起带走</h2>
    <table>
      <caption>前后分析设置分别记录；日照时长仅指 06:00–20:00 分析窗口内的采样日照时长。</caption>
      <thead><tr><th scope="col">分析</th><th scope="col">时间步长（分钟）</th><th scope="col">空间采样（m）</th><th scope="col">窗口内日照（h）</th><th scope="col">日间占用人时</th><th scope="col">总遮阴比例</th></tr></thead>
      <tbody>${methodRow('实施前 · 基准', comparison.baseline)}${methodRow('实施后 · 当前方案', comparison.proposal)}</tbody>
    </table>
    <p>分析窗口固定为本地民用时间 06:00–20:00；仅在太阳位于地平线以上、且区域被占用时累计暴露。时间积分采用区间中点采样；空间采样方格裁切至区域边缘，按实际面积加权。每个群体的等效直射小时乘以人数，再求和得到总直射日照人时。</p>
    <p>区域遮阴比例 = 1 − 等效直射小时 / 日间占用小时；总遮阴比例 = 1 − 总直射人时 / 日间占用人时。重叠树冠与遮阳帆的透射率相乘；半透覆盖形成的是<strong>等效时长</strong>，不等于二元阴影时长或太阳能量。</p>
    <ul class="limits">
      <li>人数与时段是可编辑的规划假设；人数在时段内保持不变，人在区域内视为均匀分布。没有模拟个人移动轨迹，分组之间也未去重。</li>
      <li>地面视为平坦；建筑为不透光长方体，树冠为给定高度的水平椭圆冠面，遮阳帆为水平矩形。树冠宽深为两个直径，冠面高度不代表幼树生长预测；新增树冠按已具备的成熟冠幅建模。</li>
      <li>未纳入天气、云层、散射与反射辐射、地形起伏、叶片季节变化及真实光谱透射。采样、太阳位置近似及近地平线条件会带来误差。</li>
      <li>若使用自动布置，确定性贪心启发式受候选位置、固定设施尺寸与粗采样限制，不保证全局最优。具体搜索设置以方案说明为准，设施数量不是货币预算。</li>
      <li>本报告仅描述模型中的直射日照暴露，不推断温度、紫外线（UV）剂量或健康安全，也不评估成本、结构稳定、施工许可或工程适用性。演示场地为虚构；实际场地需另行测量与专业核验。</li>
    </ul>
  </section>

  <section aria-labelledby="sources-heading">
    <div class="section-number">${sourcesSectionNumber} / 可核查来源</div>
    <h2 id="sources-heading">参考资料</h2>
    <p><a href="https://gml.noaa.gov/grad/solcalc/calcdetails.html" rel="noreferrer">NOAA · 太阳位置计算方法与精度说明</a><span class="source-url">https://gml.noaa.gov/grad/solcalc/calcdetails.html</span></p>
    <p><a href="https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands" rel="noreferrer">EPA · 树木与植被的遮阴背景资料</a><span class="source-url">https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands</span></p>
    <p class="note">NOAA 提供太阳计算参考；EPA 提供一般背景，不能据此把本模型结果换算为温度、紫外线剂量或健康收益。这些来源不表示机构为本方案背书。</p>
  </section>
  <footer>共荫 / Commonshade · 本地优先的参与式遮阴设计原型 · 静态报告，可离线阅读或使用浏览器打印 / 另存为 PDF。</footer>
</main>
</body>
</html>`;
}
