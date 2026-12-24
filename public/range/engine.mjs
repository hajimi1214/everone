export const SUPPORTED_WIDTHS = [0.5, 1, 2, 5];
const MIN_AGE = 66;
const MAX_AGE = 84;

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) throw new TypeError(label + '字段不符合定义。');
}
function finite(value, label) { if (!Number.isFinite(value)) throw new TypeError(label + '必须是有限数字。'); return value; }
function positiveInteger(value, label) { if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(label + '必须是正整数。'); return value; }

export function validateSnapshot(source) {
  exactKeys(source, ['snapshotVersion', 'taxon', 'accessedAt', 'totalOccurrences', 'uniqueCollections', 'source', 'groups'], '快照');
  if (source.snapshotVersion !== 1 || typeof source.taxon !== 'string' || !source.taxon.trim() || typeof source.accessedAt !== 'string' || !Number.isFinite(Date.parse(source.accessedAt))) throw new TypeError('快照头部无效。');
  const totalOccurrences = positiveInteger(source.totalOccurrences, '记录总数');
  const uniqueCollections = positiveInteger(source.uniqueCollections, '集合总数');
  if (uniqueCollections > 1000) throw new RangeError('本地实验最多支持 1000 个集合。');
  exactKeys(source.source, ['url', 'responseSha256', 'responseBytesUtf8', 'dataLicense', 'licenseUrl', 'apiDocumentationUrl'], '来源');
  if (![source.source.url, source.source.licenseUrl, source.source.apiDocumentationUrl].every(value => typeof value === 'string' && value.startsWith('https://'))) throw new TypeError('来源网址无效。');
  if (!/^[a-f0-9]{64}$/.test(source.source.responseSha256) || !Number.isSafeInteger(source.source.responseBytesUtf8) || source.source.responseBytesUtf8 < 1 || typeof source.source.dataLicense !== 'string') throw new TypeError('来源校验信息无效。');
  if (!Array.isArray(source.groups) || source.groups.length < 1) throw new TypeError('至少需要一个年龄组。');
  const groups = source.groups.map((group, index) => {
    exactKeys(group, ['olderMa', 'youngerMa', 'occurrences', 'collections', 'referenceCount', 'contributors', 'intervalLabels'], '年龄组 ' + (index + 1));
    const olderMa = finite(group.olderMa, '老年龄'); const youngerMa = finite(group.youngerMa, '新年龄');
    if (olderMa <= youngerMa || youngerMa < MIN_AGE || olderMa > MAX_AGE) throw new RangeError('年龄区间必须从老到新，且完整落在 66–84 Ma 网格内。');
    const occurrences = positiveInteger(group.occurrences, '出现记录数'); const collections = positiveInteger(group.collections, '集合数');
    if (collections > occurrences || !Array.isArray(group.contributors) || group.contributors.some(value => typeof value !== 'string') || !Array.isArray(group.intervalLabels) || group.intervalLabels.some(value => typeof value !== 'string')) throw new TypeError('年龄组来源字段无效。');
    return { olderMa, youngerMa, occurrences, collections, referenceCount: positiveInteger(group.referenceCount, '参考文献数'), contributors: [...group.contributors], intervalLabels: [...group.intervalLabels] };
  });
  if (new Set(groups.map(group => group.olderMa + ':' + group.youngerMa)).size !== groups.length) throw new RangeError('相同年龄区间必须合并为一个组。');
  if (groups.reduce((sum, group) => sum + group.occurrences, 0) !== totalOccurrences || groups.reduce((sum, group) => sum + group.collections, 0) !== uniqueCollections) throw new RangeError('年龄组总数与快照总数不一致。');
  return { snapshotVersion: 1, taxon: source.taxon, accessedAt: source.accessedAt, totalOccurrences, uniqueCollections, source: { ...source.source }, groups };
}

export function validateRecords(source, metadata) {
  const snapshot = validateSnapshot(metadata);
  exactKeys(source, ['responseSha256', 'responseBytesUtf8', 'dataLicense', 'accessTime', 'records'], '原始记录');
  if (source.responseSha256 !== snapshot.source.responseSha256 || source.responseBytesUtf8 !== snapshot.source.responseBytesUtf8 || source.dataLicense !== snapshot.source.dataLicense || Date.parse(source.accessTime) !== Date.parse(snapshot.accessedAt)) throw new TypeError('记录来源与快照不一致。');
  if (!Array.isArray(source.records) || source.records.length !== snapshot.totalOccurrences) throw new RangeError('原始记录总数不一致。');
  const occurrences = new Set();
  const collections = new Map();
  const aggregate = snapshot.groups.map(() => ({ occurrences: 0, collections: 0, references: new Set(), contributors: new Set(), labels: new Set() }));
  source.records.forEach(record => {
    exactKeys(record, ['occurrenceId', 'collectionId', 'taxon', 'identification', 'olderMa', 'youngerMa', 'intervalLabel', 'referenceId', 'enteredBy'], '出现记录');
    if (!/^occ:\d+$/.test(record.occurrenceId) || !/^col:\d+$/.test(record.collectionId) || !/^ref:\d+$/.test(record.referenceId) || occurrences.has(record.occurrenceId)) throw new TypeError('出现记录 ID 重复或来源 ID 无效。');
    if (![record.taxon, record.intervalLabel, record.enteredBy].every(value => typeof value === 'string' && value.trim()) || (record.identification !== null && typeof record.identification !== 'string')) throw new TypeError('记录名称或署名无效。');
    occurrences.add(record.occurrenceId);
    const groupIndex = snapshot.groups.findIndex(group => group.olderMa === record.olderMa && group.youngerMa === record.youngerMa);
    if (groupIndex < 0) throw new RangeError('记录年龄区间不在快照组内。');
    const existing = collections.get(record.collectionId);
    if (existing && existing.groupIndex !== groupIndex) throw new RangeError('同一 collection 的年龄区间冲突。');
    if (!existing) {
      collections.set(record.collectionId, { id: record.collectionId, groupIndex, olderMa: record.olderMa, youngerMa: record.youngerMa });
      aggregate[groupIndex].collections += 1;
    }
    aggregate[groupIndex].occurrences += 1;
    aggregate[groupIndex].references.add(record.referenceId);
    aggregate[groupIndex].contributors.add(record.enteredBy);
    aggregate[groupIndex].labels.add(record.intervalLabel);
  });
  const sameSet = (actual, expected) => actual.size === expected.length && expected.every(value => actual.has(value));
  aggregate.forEach((group, index) => {
    const expected = snapshot.groups[index];
    if (group.occurrences !== expected.occurrences || group.collections !== expected.collections || group.references.size !== expected.referenceCount || !sameSet(group.contributors, expected.contributors) || !sameSet(group.labels, expected.intervalLabels)) throw new RangeError('原始记录聚合与年龄组摘要不一致。');
  });
  if (collections.size !== snapshot.uniqueCollections) throw new RangeError('去重后的集合总数不一致。');
  return [...collections.values()];
}

function binsFor(width) {
  if (!SUPPORTED_WIDTHS.includes(width)) throw new RangeError('只支持 0.5、1、2、5 Ma 箱宽。');
  const bins = [];
  for (let start = MIN_AGE; start < MAX_AGE - 1e-9; start += width) bins.push({ start, end: Math.min(MAX_AGE, start + width) });
  return bins;
}
function allowedBins(group, bins) { return bins.flatMap((bin, index) => group.youngerMa < bin.end && group.olderMa > bin.start ? [index] : []); }
function midpointBin(group, bins) { const midpoint = (group.olderMa + group.youngerMa) / 2; return bins.findIndex((bin, index) => midpoint >= bin.start && (midpoint < bin.end || (index === bins.length - 1 && midpoint <= bin.end))) ; }
function makeUnits(snapshot) { return snapshot.groups.flatMap((group, groupIndex) => Array.from({ length: group.collections }, (_unused, collectionIndex) => ({ id: 'g' + groupIndex + '-c' + collectionIndex, groupIndex, olderMa: group.olderMa, youngerMa: group.youngerMa }))); }
function assignWithCapacity(units, allowed, binCount, capacity) {
  if (capacity === 0) return units.length ? null : [];
  const slotCount = binCount * capacity; const owner = Array(slotCount).fill(-1); const ordered = units.map((_unit, index) => index).sort((first, second) => allowed[first].length - allowed[second].length);
  function visit(unitIndex, seen) {
    for (const bin of allowed[unitIndex]) for (let slot = 0; slot < capacity; slot += 1) { const position = bin * capacity + slot; if (seen[position]) continue; seen[position] = true; if (owner[position] < 0 || visit(owner[position], seen)) { owner[position] = unitIndex; return true; } }
    return false;
  }
  for (const unitIndex of ordered) if (!visit(unitIndex, Array(slotCount).fill(false))) return null;
  const assignment = Array(units.length).fill(-1);
  owner.forEach((unitIndex, position) => { if (unitIndex >= 0) assignment[unitIndex] = Math.floor(position / capacity); });
  return assignment;
}
function minimumPeak(units, allowed, binCount) {
  let peak = 0;
  let tightest = null;
  for (let first = 0; first < binCount; first += 1) {
    for (let last = first; last < binCount; last += 1) {
      const requiredUnits = units.filter((_unit, index) => allowed[index][0] >= first && allowed[index].at(-1) <= last);
      const density = Math.ceil(requiredUnits.length / (last - first + 1));
      if (density > peak) {
        peak = density;
        tightest = { first, last, requiredUnits };
      }
    }
  }
  const assignment = assignWithCapacity(units, allowed, binCount, peak);
  if (!assignment || !tightest) throw new Error('未能构造最小峰值分配。');
  const binIndices = Array.from({ length: tightest.last - tightest.first + 1 }, (_unused, index) => tightest.first + index);
  const availableSlots = (peak - 1) * binIndices.length;
  return { peak, assignment, obstruction: { capacity: peak - 1, binIndices, groupIndices: [...new Set(tightest.requiredUnits.map(unit => unit.groupIndex))], requiredCollections: tightest.requiredUnits.length, availableSlots, excess: tightest.requiredUnits.length - availableSlots } };
}

export function analyzeRange(source, width = 1, records = null) {
  const snapshot = validateSnapshot(source); const bins = binsFor(width); const units = records ? validateRecords(records, snapshot) : makeUnits(snapshot); const allowed = units.map(unit => allowedBins(unit, bins));
  if (allowed.some(value => !value.length)) throw new RangeError('存在集合年龄区间无法落入当前箱网格。');
  const midpointCount = bins.map((_bin, index) => snapshot.groups.reduce((sum, group) => sum + (midpointBin(group, bins) === index ? group.collections : 0), 0));
  const possibleMaximum = bins.map((_bin, index) => allowed.reduce((sum, values) => sum + (values.includes(index) ? 1 : 0), 0));
  const soleBinCount = bins.map((_bin, index) => allowed.reduce((sum, values) => sum + (values.length === 1 && values[0] === index ? 1 : 0), 0));
  const minimum = minimumPeak(units, allowed, bins.length);
  const byGroup = snapshot.groups.map((group, groupIndex) => ({ groupIndex, allowedBins: allowedBins(group, bins), counts: Array(bins.length).fill(0) }));
  const collections = units.map((unit, index) => { const binIndex = minimum.assignment[index]; byGroup[unit.groupIndex].counts[binIndex] += 1; return { collectionId: unit.id, groupIndex: unit.groupIndex, binIndex }; });
  const minimumCounts = bins.map((_bin, index) => minimum.assignment.filter(binIndex => binIndex === index).length);
  return { widthMa: width, bins: bins.map((bin, index) => ({ ...bin, midpointCount: midpointCount[index], soleBinCount: soleBinCount[index], possibleMaximum: possibleMaximum[index], minimumPeakAssignment: minimumCounts[index] })), totalCollections: units.length, midpointPeak: Math.max(...midpointCount), possiblePeak: Math.max(...possibleMaximum), minimumPeak: minimum.peak, assignment: { byGroup, collections }, minimumPeakObstruction: minimum.obstruction, methodology: { grid: '66–84 Ma 固定网格，从年轻到年老；除末箱外左闭右开。只将正长度重叠视为允许箱，端点相接不算。', midpoint: '每个集合用年龄区间中点落入一个箱', possibleMaximum: '每个集合独立地落在该箱的最大可行计数；不同箱的上界不能同时实现', soleBinCount: '只有当集合唯一允许该箱时才强制计数', minimumPeak: '每个集合独立地恰落一个允许箱；枚举连续箱段的容量下界，以二分图增广匹配构造达到下界的分配。见证不是重建年龄，不约束共同地层年代。' } };
}
export function compareRanges(source, records = null) { const snapshot = validateSnapshot(source); return { snapshot, results: SUPPORTED_WIDTHS.map(width => analyzeRange(snapshot, width, records)) }; }
