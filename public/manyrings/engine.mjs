const maximumContributors = 1_000;
const maximumSources = 64;
const archiveUnitMm = 0.01;
const stopCode = 999;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function requireNonemptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${label}必须是非空文本。`);
  }
}

function requireYear(value, label) {
  if (!Number.isSafeInteger(value)) throw new TypeError(`${label}必须是安全整数年份。`);
}

function validateDatasetDetails(dataset) {
  requireRecord(dataset, '数据集');
  if (dataset.format !== 'everone-manyrings' || dataset.version !== 1) {
    throw new TypeError('数据集格式或版本不受支持。');
  }
  requireRecord(dataset.site, '站点');
  const { site } = dataset;
  for (const field of ['name', 'locality', 'code', 'species']) requireNonemptyString(site[field], `站点 ${field}`);
  if (!Number.isFinite(site.latitude) || site.latitude < -90 || site.latitude > 90
    || !Number.isFinite(site.longitude) || site.longitude < -180 || site.longitude > 180
    || !Number.isFinite(site.elevationMetres)) {
    throw new RangeError('站点坐标或海拔无效。');
  }
  requireYear(site.previousYear, '前一年');
  requireYear(site.comparisonYear, '对照年份');
  if (site.comparisonYear - site.previousYear !== 1) {
    throw new RangeError('对照年份必须紧接前一年。');
  }
  if (typeof dataset.note !== 'string' || dataset.note.trim().length === 0) {
    throw new TypeError('数据说明不能为空。');
  }
  if (!Array.isArray(dataset.sources) || dataset.sources.length < 1 || dataset.sources.length > maximumSources) {
    throw new RangeError(`来源数量必须介于 1 和 ${maximumSources} 之间。`);
  }
  for (const source of dataset.sources) {
    requireRecord(source, '来源');
    requireNonemptyString(source.label, '来源标签');
    requireNonemptyString(source.href, '来源链接');
  }
  if (!Array.isArray(site.contributors) || site.contributors.length < 1
    || site.contributors.length > maximumContributors) {
    throw new RangeError(`样本序列数量必须介于 1 和 ${maximumContributors} 之间。`);
  }
  const ids = new Set();
  for (const contributor of site.contributors) {
    requireRecord(contributor, '样本序列');
    requireNonemptyString(contributor.id, '样本编号');
    if (ids.has(contributor.id)) throw new TypeError(`样本编号 ${contributor.id} 重复。`);
    ids.add(contributor.id);
    for (const field of ['before', 'after']) {
      const value = contributor[field];
      if (!Number.isSafeInteger(value) || value < 0 || value === stopCode) {
        throw new RangeError(`样本 ${contributor.id} 的 ${field} 测量值无效。`);
      }
    }
  }
  if (!Array.isArray(site.chronology) || site.chronology.length !== 2) {
    throw new RangeError('必须提供前后两年的年表条目。');
  }
  const chronologyByYear = new Map();
  for (const entry of site.chronology) {
    requireRecord(entry, '年表条目');
    requireYear(entry.year, '年表年份');
    if (chronologyByYear.has(entry.year)) throw new TypeError(`年表年份 ${entry.year} 重复。`);
    if (!Number.isFinite(entry.index) || entry.index < 0
      || !Number.isSafeInteger(entry.sampleCount) || entry.sampleCount < 0) {
      throw new RangeError(`年表年份 ${entry.year} 的指数或样本数无效。`);
    }
    chronologyByYear.set(entry.year, entry);
  }
  if (!chronologyByYear.has(site.previousYear) || !chronologyByYear.has(site.comparisonYear)) {
    throw new RangeError('年表年份必须与站点对照年份一致。');
  }
  return chronologyByYear;
}

function mean(values) {
  if (values.length === 0) return null;
  let scale = 0;
  for (const value of values) scale = Math.max(scale, Math.abs(value));
  if (scale === 0) return 0;
  let total = 0;
  let correction = 0;
  for (const value of values) {
    const scaled = value / scale;
    const next = total + scaled;
    correction += Math.abs(total) >= Math.abs(scaled)
      ? (total - next) + scaled
      : (scaled - next) + total;
    total = next;
  }
  return ((total + correction) / values.length) * scale;
}

function median(values) {
  if (values.length === 0) return null;
  const ordered = values.toSorted((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 0
    ? (ordered[middle - 1] + ordered[middle]) / 2
    : ordered[middle];
}

function relativeChangePercent(before, after) {
  if (!(before > 0)) return null;
  const percent = ((after - before) / before) * 100;
  return Number.isFinite(percent) ? percent : null;
}

export function validateDataset(dataset) {
  validateDatasetDetails(dataset);
  return true;
}

export function inspectYear(dataset) {
  const chronologyByYear = validateDatasetDetails(dataset);
  const { previousYear, comparisonYear } = dataset.site;
  const rows = [];
  const beforeWidths = [];
  const afterWidths = [];
  const percentChanges = [];
  let increasedCount = 0;
  let decreasedCount = 0;
  let unchangedCount = 0;
  for (const contributor of dataset.site.contributors) {
    const beforeUnits = contributor.before;
    const afterUnits = contributor.after;
    const deltaUnits = afterUnits - beforeUnits;
    const percentChange = relativeChangePercent(beforeUnits, afterUnits);
    beforeWidths.push(beforeUnits * archiveUnitMm);
    afterWidths.push(afterUnits * archiveUnitMm);
    if (percentChange !== null) percentChanges.push(percentChange);
    if (deltaUnits > 0) increasedCount += 1;
    else if (deltaUnits < 0) decreasedCount += 1;
    else unchangedCount += 1;
    rows.push({ id: contributor.id, beforeUnits, afterUnits, deltaUnits, percentChange });
  }
  const beforeMeanMm = mean(beforeWidths);
  const afterMeanMm = mean(afterWidths);
  const before = chronologyByYear.get(previousYear);
  const after = chronologyByYear.get(comparisonYear);
  return {
    year: comparisonYear,
    previousYear,
    pairCount: rows.length,
    increasedCount,
    decreasedCount,
    unchangedCount,
    unpairedCount: 0,
    rows,
    raw: {
      beforeMeanMm,
      afterMeanMm,
      meanDeltaMm: afterMeanMm - beforeMeanMm,
      meanRelativeChangePercent: relativeChangePercent(beforeMeanMm, afterMeanMm),
      meanPercentChange: mean(percentChanges),
      medianPercentChange: median(percentChanges)
    },
    chronology: {
      before: { ...before },
      after: { ...after },
      relativeChangePercent: relativeChangePercent(before.index, after.index)
    }
  };
}
