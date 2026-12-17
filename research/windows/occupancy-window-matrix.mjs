import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { analyzePlan, optimizePlan } from '../../public/engine/analysis.mjs';
import { compareOccupancyWindows } from '../../public/engine/windows.mjs';
import { cloneScene } from '../../public/presets.mjs';
import { validateProject } from '../../public/project.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const directory = dirname(scriptPath);
const root = resolve(directory, '../..');
const scenePath = resolve(root, 'public/presets.mjs');
const epsilon = 1e-9;
const outputPaths = {
  json: resolve(directory, 'occupancy-window-matrix-v1.json'),
  markdown: resolve(directory, 'occupancy-window-matrix-v1.md')
};
const sourcePaths = [
  'public/presets.mjs',
  'public/project.mjs',
  'public/engine/analysis.mjs',
  'public/engine/windows.mjs',
  'public/engine/geometry.mjs',
  'public/engine/solar.mjs',
  'research/windows/occupancy-window-matrix.mjs'
];
const expectedZones = [
  { id: 'older-rest', label: '老人休憩', people: 9, start: 11, end: 15 },
  { id: 'child-play', label: '儿童游戏', people: 18, start: 12, end: 16 },
  { id: 'bus-queue', label: '公交候车', people: 6, start: 11, end: 17 }
];
const parameters = {
  design: '受先前结果启发的固定确认矩阵；不是盲测、独立前瞻研究或真实用户验证。',
  sourceScene: 'cloneScene() 默认小院',
  optimizationDate: '2026-06-21',
  optimization: { count: 2, kind: 'sail', objective: 'fair' },
  optimizationCallsPerStudy: 1,
  dates: ['2026-03-21', '2026-06-21', '2026-09-21', '2026-12-21'],
  zoneIds: expectedZones.map(zone => zone.id),
  utcOffset: 8,
  maxShiftHours: 1.5,
  candidateShiftHours: [-1.5, -1, -0.5, 0, 0.5, 1, 1.5],
  coarse: { grid: false, stepMinutes: 30, cellSize: 2 },
  fine: { grid: false, stepMinutes: 15, cellSize: 1 },
  eligibilityToleranceHours: epsilon,
  directionTolerancePersonHours: epsilon,
  bestSelection: '在引擎返回的全部候选（含零平移）中取粗采样方案日照人时最低者；1e-9 人时内并列时依次取平移绝对值最小、开始最早者。记录全部并列候选，不在细采样重新选择。',
  gate: '存在至少两个群体，在共同的至少两个日期（至少一个非六月）上，粗采样最佳候选在粗、细各自相对当前时段均等日间占用且严格减少方案直射日照人时。',
  limitations: [
    '同一虚构小院与一套六月优化后冻结的设施；仅改日期和单个活动时段，不改人数、原始时段定义、固定 UTC+8、几何或任何透射率。',
    '每种采样只与其自身当前时段比较；细采样不等日间占用时保留原始复算值、将时段变化量与方向标为不适用，不从分母删除。',
    '15 分钟 / 1 米同时改变时间与空间采样，只是固定方案的数值方向检查，不能分离两种误差，也不是真值或误差界。',
    '各单元的时段替代是分别计算的条件方案；不推断活动可移动、全年表现、个体轨迹、温度、UV、健康安全或工程适用性。'
  ]
};

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function visibleRaw(value) {
  const serialized = JSON.stringify(value === undefined ? '<undefined>' : value, (_key, item) => (
    typeof item === 'number' && !Number.isFinite(item) ? `<${item}>` : item
  ));
  return serialized.replace(/[\p{White_Space}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, character => (
    character.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')
  ));
}

function fail(file, record, field, raw, message) {
  throw new Error(`${resolve(file)} record=${visibleRaw(record)} field=${visibleRaw(field)} raw=${visibleRaw(raw)}: ${message}`);
}

function requireValue(condition, record, field, raw, message, file = scriptPath) {
  if (!condition) fail(file, record, field, raw, message);
}

function readBytes(file, record = 'source') {
  try {
    return readFileSync(file);
  } catch (error) {
    fail(file, record, 'read', { code: error.code, message: error.message }, '无法只读读取输入文件');
  }
}

function readSources() {
  return sourcePaths.map(relativePath => {
    const path = resolve(root, relativePath);
    const bytes = readBytes(path);
    return { path, relativePath, bytes: bytes.length, sha256: sha256(bytes), utf8: bytes.toString('utf8') };
  });
}

function assertSameSources(sources) {
  for (const source of sources) {
    const actual = sha256(readBytes(source.path));
    requireValue(actual === source.sha256, source.relativePath, 'sha256', {
      expected: source.sha256, actual
    }, '计算期间输入源码发生变化，请先确认源码版本', source.path);
  }
}

function freeze(value) {
  for (const item of Object.values(value)) {
    if (item && typeof item === 'object') freeze(item);
  }
  return Object.freeze(value);
}

function checkScene(scene, record) {
  for (const issue of validateProject(scene)) {
    fail(scenePath, record, issue.path, issue.raw, issue.message);
  }
}

function assertEqual(actual, expected, file, record, field) {
  if (typeof expected === 'number') {
    requireValue(typeof actual === 'number' && Number.isFinite(actual)
      && Math.abs(actual - expected) <= epsilon, record, field,
    { expected, actual }, '数值与复算值不符', file);
  } else if (expected && typeof expected === 'object') {
    requireValue(actual && typeof actual === 'object' && Array.isArray(actual) === Array.isArray(expected),
      record, field, actual, '对象或数组类型不符', file);
    assertEqual(Object.keys(actual).sort().join('\n'), Object.keys(expected).sort().join('\n'), file, record, `${field}.keys`);
    for (const key of Object.keys(expected)) assertEqual(actual[key], expected[key], file, record, `${field}.${key}`);
  } else {
    requireValue(actual === expected, record, field, { expected, actual }, '字段与预期不符', file);
  }
}

function measure(scene, zone, sampling) {
  const baseline = analyzePlan({
    ...scene, objects: scene.objects.filter(object => !object.added), zones: [zone]
  }, sampling).zones[0];
  const proposal = analyzePlan({ ...scene, zones: [zone] }, sampling).zones[0];
  for (const [kind, result] of Object.entries({ baseline, proposal })) {
    requireValue(result.id === zone.id && Object.values(result).every(value => (
      typeof value !== 'number' || Number.isFinite(value)
    )), `${scene.site.date}/${zone.id}`, `${kind}.result`, result, '单组分析结果 ID 或数值无效');
    requireValue(result.personHours >= -epsilon && result.exposureHours <= result.scheduledHours + epsilon
      && Math.abs(result.personHours - result.exposureHours * zone.people) <= epsilon,
    `${scene.site.date}/${zone.id}`, `${kind}.personHours`, result, '日照人时与占用时长的物理关系无效');
  }
  return { baseline, proposal };
}

function direction(value) {
  return value < -epsilon ? 'improved' : value > epsilon ? 'worse' : 'unchanged';
}

export function qualifySampling(measurement, current, people) {
  const equalDaylightOccupancy = Math.abs(measurement.baseline.scheduledHours - current.baseline.scheduledHours) <= epsilon
    && Math.abs(measurement.proposal.scheduledHours - current.proposal.scheduledHours) <= epsilon
    && Math.abs(current.baseline.scheduledHours - current.proposal.scheduledHours) <= epsilon;
  const status = people <= 0 ? 'not-applicable-inactive-zone'
    : current.baseline.scheduledHours <= 0 || current.proposal.scheduledHours <= 0 ? 'not-applicable-no-daylight'
      : !equalDaylightOccupancy ? 'not-applicable-unequal-daylight' : 'eligible';
  const applicable = status === 'eligible';
  const proposalChangePersonHours = applicable ? measurement.proposal.personHours - current.proposal.personHours : null;
  return {
    ...measurement,
    currentScheduledHours: {
      baseline: current.baseline.scheduledHours, proposal: current.proposal.scheduledHours
    },
    equalDaylightOccupancy,
    eligibility: status,
    baselineChangePersonHours: applicable ? measurement.baseline.personHours - current.baseline.personHours : null,
    proposalChangePersonHours,
    proposalDirection: applicable ? direction(proposalChangePersonHours) : 'not-applicable',
    facilityAvoidedPersonHours: measurement.baseline.personHours - measurement.proposal.personHours
  };
}

function checkCoarseChoice(choice, measurement, current, record) {
  const expected = {
    scheduledHours: measurement.proposal.scheduledHours,
    baselinePersonHours: measurement.baseline.personHours,
    proposalPersonHours: measurement.proposal.personHours,
    baselineShadeFraction: measurement.baseline.shadeFraction,
    proposalShadeFraction: measurement.proposal.shadeFraction
  };
  if (Object.hasOwn(choice, 'shiftHours')) {
    expected.proposalChangePersonHours = Number((measurement.proposal.personHours - current.proposal.personHours).toPrecision(12));
    expected.avoidedPersonHours = Number((measurement.baseline.personHours - measurement.proposal.personHours).toPrecision(12));
  }
  for (const [field, value] of Object.entries(expected)) {
    assertEqual(choice[field], value, resolve(root, 'public/engine/windows.mjs'), record, field);
  }
}

function selectBest(windows, status) {
  const candidates = windows.filter(window => window.role === 'candidate' && window.coarse.eligibility === 'eligible');
  if (status !== 'ready' || candidates.length === 0) {
    return { windowId: null, tiedWindowIds: [], coarseDirection: 'not-applicable', fineDirection: 'not-applicable',
      directionStable: null, stableImprovement: false, classification: status };
  }
  const minimum = Math.min(...candidates.map(window => window.coarse.proposal.personHours));
  const tied = candidates.filter(window => Math.abs(window.coarse.proposal.personHours - minimum) <= epsilon);
  tied.sort((left, right) => Math.abs(left.shiftHours) - Math.abs(right.shiftHours) || left.start - right.start);
  const best = tied[0];
  const coarseDirection = best.coarse.proposalDirection;
  const fineDirection = best.fine.proposalDirection;
  const directionStable = fineDirection === 'not-applicable' ? null : coarseDirection === fineDirection;
  const stableImprovement = coarseDirection === 'improved' && fineDirection === 'improved';
  return {
    windowId: best.id,
    tiedWindowIds: tied.map(window => window.id),
    coarseDirection,
    fineDirection,
    directionStable,
    stableImprovement,
    classification: fineDirection === 'not-applicable' ? 'fine-ineligible'
      : stableImprovement ? 'stable-improvement' : directionStable ? `stable-${coarseDirection}` : 'direction-changed'
  };
}

export function summarizeCells(cells) {
  const tally = values => Object.fromEntries([...new Set(values)].sort().map(value => (
    [value, values.filter(item => item === value).length]
  )));
  const stable = cells.filter(cell => cell.best.stableImprovement);
  const stableZoneIds = [...new Set(stable.map(cell => cell.zoneId))].sort();
  const stableDates = [...new Set(stable.map(cell => cell.date))].sort();
  const gateWitnesses = [];
  for (let first = 0; first < stableZoneIds.length; first += 1) {
    for (let second = first + 1; second < stableZoneIds.length; second += 1) {
      const zoneIds = [stableZoneIds[first], stableZoneIds[second]];
      const dates = stableDates.filter(date => zoneIds.every(zoneId => (
        stable.some(cell => cell.date === date && cell.zoneId === zoneId)
      )));
      if (dates.length >= 2 && dates.some(date => date.slice(5, 7) !== '06')) {
        gateWitnesses.push({ zoneIds, dates });
      }
    }
  }
  const windows = cells.flatMap(cell => cell.windows);
  return {
    cellCount: cells.length,
    statusCounts: tally(cells.map(cell => cell.status)),
    currentWindowCount: windows.filter(window => window.role === 'current').length,
    candidateWindowCount: windows.filter(window => window.role === 'candidate').length,
    shiftedCandidateWindowCount: windows.filter(window => window.role === 'candidate' && window.shiftHours !== 0).length,
    analyzedWindowRecordCount: windows.length,
    analyzedBaselineProposalPairs: windows.length * 2,
    eligibilityCounts: {
      coarse: tally(windows.map(window => window.coarse.eligibility)),
      fine: tally(windows.map(window => window.fine.eligibility))
    },
    bestClassificationCounts: tally(cells.map(cell => cell.best.classification)),
    bestDirectionStableCount: cells.filter(cell => cell.best.directionStable === true).length,
    coarseImprovingBestCount: cells.filter(cell => cell.best.coarseDirection === 'improved').length,
    stableImprovementCellCount: stable.length,
    stableZoneIds,
    stableDates,
    stableCells: stable.map(cell => cell.id),
    gate: { passed: gateWitnesses.length > 0, criterion: parameters.gate, witnesses: gateWitnesses }
  };
}

function computeStudy() {
  const sourceScene = cloneScene();
  checkScene(sourceScene, 'cloneScene()');
  assertEqual(sourceScene.site.date, parameters.optimizationDate, scenePath, sourceScene.id, 'site.date');
  assertEqual(sourceScene.site.utcOffset, parameters.utcOffset, scenePath, sourceScene.id, 'site.utcOffset');
  assertEqual(sourceScene.zones.map(zone => Object.fromEntries(Object.keys(expectedZones[0]).map(key => [key, zone[key]]))),
    expectedZones, scenePath, sourceScene.id, 'zones.canonicalMapping');
  requireValue(sourceScene.objects.length === 4 && sourceScene.objects.every(object => !object.added), sourceScene.id,
    'objects', sourceScene.objects, '默认小院必须含四项固定设施且无新增设施', scenePath);
  const originalHash = sha256(JSON.stringify(sourceScene));
  freeze(sourceScene);
  const optimization = optimizePlan(sourceScene, parameters.optimization);
  const frozenScene = freeze({ ...sourceScene, objects: optimization.objects });
  checkScene(frozenScene, 'frozen-layout');
  assertEqual(frozenScene.objects.filter(object => !object.added), sourceScene.objects,
    scenePath, 'frozen-layout', 'fixedObjects');
  const added = frozenScene.objects.filter(object => object.added);
  requireValue(added.length === 2 && added.every(object => object.kind === 'sail'), 'frozen-layout', 'addedObjects',
    added, '固定确认矩阵要求默认优化产生两片遮阳帆');
  const cells = [];
  let validatedSceneCount = 2;
  for (const date of parameters.dates) {
    const scene = freeze({ ...frozenScene, site: { ...frozenScene.site, date } });
    checkScene(scene, date);
    validatedSceneCount += 1;
    for (const zone of scene.zones) {
      const id = `${date}/${zone.id}`;
      const comparison = compareOccupancyWindows(scene, { zoneId: zone.id, maxShiftHours: parameters.maxShiftHours });
      requireValue(['ready', 'inactive-zone', 'no-daylight', 'no-equivalent-window'].includes(comparison.status),
        id, 'status', comparison.status, '未知时段比较状态');
      requireValue(comparison.zoneId === zone.id && comparison.maxShiftHours === parameters.maxShiftHours,
        id, 'comparison', comparison, '比较结果引用的群体或平移范围不符');
      requireValue(new Set(comparison.choices.map(choice => choice.start)).size === comparison.choices.length,
        id, 'choices.start', comparison.choices.map(choice => choice.start), '候选时段重复');
      const current = { coarse: measure(scene, zone, parameters.coarse), fine: measure(scene, zone, parameters.fine) };
      checkCoarseChoice(comparison.current, current.coarse, current.coarse, `${id}/current`);
      const definitions = [
        { role: 'current', start: zone.start, end: zone.end, shiftHours: 0 },
        ...comparison.choices.map(choice => ({ role: 'candidate', ...choice }))
      ];
      const windows = definitions.map(definition => {
        const windowId = `${id}/${definition.role}/${definition.start}-${definition.end}`;
        const selectedZone = { ...zone, start: definition.start, end: definition.end };
        requireValue(Math.abs(selectedZone.end - selectedZone.start - (zone.end - zone.start)) <= epsilon,
          windowId, 'duration', selectedZone, '候选改变了原始活动持续时间');
        if (definition.role === 'candidate') {
          requireValue(parameters.candidateShiftHours.includes(definition.shiftHours)
            && Math.abs(selectedZone.start - zone.start - definition.shiftHours) <= epsilon
            && selectedZone.start >= 6 && selectedZone.end <= 20,
          windowId, 'shiftHours', definition, '候选平移或分析区间无效');
        }
        checkScene({ ...scene, zones: scene.zones.map(item => item.id === zone.id ? selectedZone : item) }, windowId);
        validatedSceneCount += 1;
        const measured = definition.role === 'current' ? current : {
          coarse: measure(scene, selectedZone, parameters.coarse), fine: measure(scene, selectedZone, parameters.fine)
        };
        if (definition.role === 'candidate') checkCoarseChoice(definition, measured.coarse, current.coarse, windowId);
        const coarse = qualifySampling(measured.coarse, current.coarse, zone.people);
        const fine = qualifySampling(measured.fine, current.fine, zone.people);
        if (definition.role === 'candidate') {
          requireValue(coarse.eligibility === 'eligible', windowId, 'coarse.eligibility', coarse, '引擎返回了粗采样不等日间占用候选');
        }
        return { id: windowId, role: definition.role, start: selectedZone.start, end: selectedZone.end,
          shiftHours: definition.shiftHours, coarse, fine };
      });
      cells.push({ id, date, zoneId: zone.id, label: zone.label, people: zone.people,
        originalWindow: { start: zone.start, end: zone.end, durationHours: zone.end - zone.start },
        status: comparison.status, coarseComparison: comparison, windows, best: selectBest(windows, comparison.status) });
    }
  }
  requireValue(cells.length === 12 && new Set(cells.map(cell => cell.id)).size === 12,
    'matrix', 'cells', cells.map(cell => cell.id), '确认矩阵必须包含十二个唯一单元');
  assertEqual(sha256(JSON.stringify(sourceScene)), originalHash, scenePath, sourceScene.id, 'unchangedSceneHash');
  const summary = summarizeCells(cells);
  return {
    sourceScene,
    sourceSceneSha256: originalHash,
    frozenScene,
    frozenObjectsSha256: sha256(JSON.stringify(frozenScene.objects)),
    optimization: { date: sourceScene.site.date, options: parameters.optimization, calls: 1,
      evaluated: optimization.evaluated, objective: optimization.objective, explanation: optimization.explanation },
    preflight: {
      inputSourceCount: sourcePaths.length,
      validatedSceneCount,
      expectedCellCount: 12,
      actualCellCount: cells.length,
      potentialCandidateCount: 84,
      returnedCandidateCount: summary.candidateWindowCount,
      coarseExcludedCandidateCount: 84 - summary.candidateWindowCount,
      analyzedWindowRecordCount: summary.analyzedWindowRecordCount,
      aliases: {},
      canonicalZoneMapping: expectedZones,
      objectIds: frozenScene.objects.map(object => object.id),
      uniqueGlobalIdCount: new Set([...frozenScene.objects, ...frozenScene.zones].map(item => item.id)).size,
      duplicateCellIds: [],
      duplicateCandidateStarts: [],
      unresolvedReferences: []
    },
    cells,
    summary
  };
}

function number(value, digits = 4) {
  return value === null ? '不适用' : value.toFixed(digits);
}

function hour(value) {
  return `${Math.floor(value).toString().padStart(2, '0')}:${Math.round(value % 1 * 60).toString().padStart(2, '0')}`;
}

function interval(window) {
  return `${hour(window.start)}–${hour(window.end)}`;
}

function renderMarkdown(artifact) {
  const { study, timing, sources } = artifact;
  const summary = study.summary;
  const lines = [
    '# 固定活动时段确认矩阵', '',
    parameters.design, '',
    `生成：${artifact.createdAt}；Node ${artifact.runtime.node}；计算耗时 ${number(timing.computationMilliseconds / 1000, 3)} 秒。`, '',
    `原始日期 ${parameters.optimizationDate} 仅运行一次 \`optimizePlan(scene,{count:2,kind:'sail',objective:'fair'})\`（评估 ${study.optimization.evaluated} 次候选），随后冻结全部设施。`,
    '固定 UTC+8。四日期 × 三个默认群体，共 12 单元。人数、原始活动时段、几何和透射率沿用默认小院；平移上限 ±1.5 小时，每 0.5 小时一个候选。', '',
    '## 结果', '',
    `状态：${JSON.stringify(summary.statusCounts)}。当前窗口 ${summary.currentWindowCount} 条；引擎返回候选 ${summary.candidateWindowCount} 条（含零平移，实际平移 ${summary.shiftedCandidateWindowCount} 条）；共保留 ${summary.analyzedWindowRecordCount} 条窗口记录。`,
    `所有记录分别进行粗、细 baseline/proposal 分析，共 ${summary.analyzedBaselineProposalPairs} 对。粗采样 30 分钟 / 2 米；细采样 15 分钟 / 1 米。`,
    `粗最佳候选改善 ${summary.coarseImprovingBestCount}/12 单元；粗细方向稳定 ${summary.bestDirectionStableCount}/12；稳定改善 ${summary.stableImprovementCellCount}/12。最佳候选分类：${JSON.stringify(summary.bestClassificationCounts)}。`,
    `等日间占用资格（包含当前与全部候选，分母不删除不适用记录）：粗 ${JSON.stringify(summary.eligibilityCounts.coarse)}；细 ${JSON.stringify(summary.eligibilityCounts.fine)}。`, '',
    '粗采样最佳候选选择规则：' + parameters.bestSelection,
    '表中变化量均为该采样的候选方案日照人时减去其自身当前方案日照人时，负值表示改善；不跨粗细采样比较绝对值。', '',
    '| 日期 | 群体（人数） | 状态 / 候选数 | 当前 | 粗最佳候选 | 粗 Δ 人时 | 细 Δ 人时 | 细等日间占用 | 方向分类 |',
    '| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |'
  ];
  for (const cell of study.cells) {
    const best = cell.windows.find(window => window.id === cell.best.windowId);
    lines.push(`| ${cell.date} | ${cell.label}（${cell.people}） | ${cell.status} / ${cell.coarseComparison.choices.length} | ${interval(cell.originalWindow)} | ${best ? interval(best) : '不适用'} | ${number(best?.coarse.proposalChangePersonHours ?? null)} | ${number(best?.fine.proposalChangePersonHours ?? null)} | ${best?.fine.eligibility ?? '不适用'} | ${cell.best.classification} |`);
  }
  lines.push('', `探索门槛：${summary.gate.passed ? '达到' : '未达到'}。${parameters.gate}`,
    `稳定改善涉及群体：${summary.stableZoneIds.join('、') || '无'}；日期：${summary.stableDates.join('、') || '无'}。`,
    `完整交叉见证：\`${JSON.stringify(summary.gate.witnesses)}\`。`, '', '## 冻结设施', '',
    '| ID | 类型 | x（东） | z（南） | 宽 × 深（米） | 高（米） | 透射率 | 新增 |',
    '| --- | --- | ---: | ---: | --- | ---: | ---: | --- |');
  for (const object of study.frozenScene.objects) {
    lines.push(`| ${object.id} | ${object.kind} | ${object.x} | ${object.z} | ${object.width} × ${object.depth} | ${object.height} | ${object.transmission} | ${object.added} |`);
  }
  lines.push('', '## 全部窗口与等日间占用资格', '',
    '每单元保留当前窗口以及 API 返回的每个候选（包括与当前相同的零平移）。日间时长列依次为 baseline/proposal；与同一采样当前时长不等时，变化量置为不适用，绝对复算值仍完整保留。baseline 是移除新增设施后的场景，proposal 是冻结设施方案。');
  for (const cell of study.cells) {
    lines.push('', `### ${cell.id} · ${cell.label}`, '',
      `状态 \`${cell.status}\`；原始 ${interval(cell.originalWindow)}；${cell.people} 人；粗最佳并列窗口 ID：\`${JSON.stringify(cell.best.tiedWindowIds)}\`。`, '',
      '| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |',
      '| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |');
    for (const window of cell.windows) {
      for (const name of ['coarse', 'fine']) {
        const sample = window[name];
        lines.push(`| ${window.role} | ${interval(window)} | ${name} | ${number(sample.baseline.scheduledHours, 2)}/${number(sample.proposal.scheduledHours, 2)} | ${number(sample.baseline.personHours)} | ${number(sample.proposal.personHours)} | ${number(sample.proposalChangePersonHours)} | ${sample.equalDaylightOccupancy} | ${sample.eligibility} |`);
      }
    }
  }
  lines.push('', '## 复现与文件', '',
    '首次生成前执行只读 preflight；该模式也会完整计算与验证所有待输出记录，但不写文件。默认模式在同样的完整 preflight 之后以 `wx` 写入 JSON 与 Markdown，已有任一输出即拒绝覆盖。', '',
    '```powershell',
    'node research/windows/occupancy-window-matrix.mjs --preflight',
    'node research/windows/occupancy-window-matrix.mjs',
    'node research/windows/occupancy-window-matrix.mjs --verify research/windows/occupancy-window-matrix-v1.json',
    'node --test research/windows/occupancy-window-matrix.test.mjs',
    '```', '',
    '`--verify` 只读校验输入与脚本的 SHA-256、内嵌源码、JSON 内容完整性、配套 Markdown 与所有汇总，并重新优化一次后完整重建十二单元的粗细分析；重算不会修改保存的方案或结果。', '',
    `JSON：\`${artifact.outputPaths.json}\``, '',
    `Markdown：\`${artifact.outputPaths.markdown}\``, '',
    `原始场景 SHA-256：\`${study.sourceSceneSha256}\``, '',
    `冻结设施 SHA-256：\`${study.frozenObjectsSha256}\``, '',
    '| 输入绝对路径 | 字节 | SHA-256 |', '| --- | ---: | --- |');
  for (const source of sources) lines.push(`| ${source.path} | ${source.bytes} | ${source.sha256} |`);
  lines.push('', '## 解释边界', '', ...parameters.limitations.map(limit => `- ${limit}`), '');
  return lines.join('\n');
}

function preflightReport(sources, study, computationMilliseconds, mode) {
  return {
    mode,
    readOnly: mode !== 'generate',
    inputPaths: sources.map(({ path, relativePath, bytes, sha256: hash }) => ({ path, relativePath, bytes, sha256: hash })),
    outputPaths,
    outputMode: 'wx; refuse either existing output before any write',
    sourceSceneSha256: study.sourceSceneSha256,
    frozenObjectsSha256: study.frozenObjectsSha256,
    preflight: study.preflight,
    summary: study.summary,
    computationMilliseconds
  };
}

function checkOutputAvailability() {
  for (const [field, path] of Object.entries(outputPaths)) {
    requireValue(!existsSync(path), 'outputs', field, path, '输出已存在；以 wx 拒绝覆盖，请保留原结果', path);
  }
}

export function verifyArtifact(artifact, path, sources, recomputed) {
  requireValue(artifact && typeof artifact === 'object' && !Array.isArray(artifact),
    'artifact', 'document', artifact, '结果必须为 JSON 对象', path);
  assertEqual(artifact.format, 'commonshade-occupancy-window-matrix', path, 'artifact', 'format');
  assertEqual(artifact.schemaVersion, 1, path, 'artifact', 'schemaVersion');
  assertEqual(artifact.outputPaths, outputPaths, path, 'artifact', 'outputPaths');
  assertEqual(resolve(path), artifact.outputPaths.json, path, 'artifact', 'verificationPath');
  assertEqual(artifact.parameters, parameters, path, 'artifact', 'parameters');
  assertEqual(artifact.sources, sources, path, 'artifact', 'sources');
  assertEqual(Object.keys(artifact).sort(), [
    'format', 'schemaVersion', 'createdAt', 'runtime', 'timing', 'outputPaths', 'parameters', 'sources', 'study', 'integrity'
  ].sort(), path, 'artifact', 'keys');
  requireValue(typeof artifact.createdAt === 'string' && Number.isFinite(Date.parse(artifact.createdAt)),
    'artifact', 'createdAt', artifact.createdAt, '生成时间无效', path);
  requireValue(Number.isFinite(artifact.timing?.computationMilliseconds) && artifact.timing.computationMilliseconds >= 0,
    'artifact', 'timing', artifact.timing, '计算耗时无效', path);
  requireValue(typeof artifact.runtime?.node === 'string' && typeof artifact.runtime?.platform === 'string'
    && typeof artifact.runtime?.arch === 'string', 'artifact', 'runtime', artifact.runtime, '运行时记录不完整', path);
  const { integrity, ...payload } = artifact;
  assertEqual(integrity?.algorithm, 'sha256', path, 'artifact', 'integrity.algorithm');
  assertEqual(integrity?.payloadSha256, sha256(JSON.stringify(payload)), path, 'artifact', 'integrity.payloadSha256');
  const markdown = renderMarkdown(artifact);
  assertEqual(integrity?.markdownSha256, sha256(markdown), path, 'artifact', 'integrity.markdownSha256');
  assertEqual(artifact.study, recomputed, path, 'matrix', 'study');
  const markdownBytes = readBytes(outputPaths.markdown, 'markdown');
  assertEqual(sha256(markdownBytes), integrity.markdownSha256, outputPaths.markdown, 'markdown', 'sha256');
  assertEqual(markdownBytes.toString('utf8'), markdown, outputPaths.markdown, 'markdown', 'content');
}

function main() {
  const args = process.argv.slice(2);
  const mode = args.length === 0 ? 'generate' : args.length === 1 && args[0] === '--preflight' ? 'preflight'
    : args.length === 2 && args[0] === '--verify' ? 'verify' : null;
  requireValue(mode !== null, 'CLI', 'argv', args, '用法：node occupancy-window-matrix.mjs [--preflight | --verify path]');
  const sources = readSources();
  if (mode !== 'verify') checkOutputAvailability();
  const verificationPath = mode === 'verify' ? resolve(args[1]) : null;
  let stored;
  if (mode === 'verify') {
    const bytes = readBytes(verificationPath, 'artifact');
    try {
      stored = JSON.parse(bytes.toString('utf8'));
    } catch (error) {
      fail(verificationPath, 'artifact', 'JSON', { text: bytes.toString('utf8'), message: error.message }, 'JSON 输入无效');
    }
  }
  const started = performance.now();
  const study = computeStudy();
  const computationMilliseconds = performance.now() - started;
  assertSameSources(sources);
  if (mode === 'verify') {
    verifyArtifact(stored, verificationPath, sources, study);
    process.stdout.write(JSON.stringify({ verified: true, readOnly: true, path: verificationPath,
      sourceFilesVerified: sources.length, fullyRecomputed: true,
      recomputedWindowRecords: study.summary.analyzedWindowRecordCount,
      elapsedMilliseconds: performance.now() - started, summary: study.summary }, null, 2) + '\n');
    return;
  }
  process.stdout.write(JSON.stringify(preflightReport(sources, study, computationMilliseconds, mode), null, 2) + '\n');
  if (mode === 'preflight') return;
  const payload = {
    format: 'commonshade-occupancy-window-matrix',
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    timing: { computationMilliseconds },
    outputPaths,
    parameters,
    sources,
    study
  };
  const markdown = renderMarkdown(payload);
  const artifact = { ...payload, integrity: {
    algorithm: 'sha256', payloadSha256: sha256(JSON.stringify(payload)), markdownSha256: sha256(markdown)
  } };
  const json = JSON.stringify(artifact, null, 2) + '\n';
  assertEqual(JSON.parse(json).study, study, outputPaths.json, 'pre-write', 'roundTripStudy');
  assertSameSources(sources);
  checkOutputAvailability();
  for (const [path, text] of [[outputPaths.json, json], [outputPaths.markdown, markdown]]) {
    try {
      writeFileSync(path, text, { flag: 'wx' });
    } catch (error) {
      fail(path, 'outputs', 'write.wx', { code: error.code, message: error.message }, '写入失败；不会覆盖已有文件');
    }
  }
  process.stdout.write(JSON.stringify({ written: outputPaths, bytes: {
    json: Buffer.byteLength(json), markdown: Buffer.byteLength(markdown)
  }, computationMilliseconds, integrity: artifact.integrity }, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.message.includes(' record=') ? error.message
      : `${scriptPath} record="runtime" field="exception" raw=${visibleRaw({ name: error.name, message: error.message })}`}\n`);
    process.exitCode = 1;
  }
}
