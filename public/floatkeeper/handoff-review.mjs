import {readWifColors} from './source-colors.mjs';
import {repairMissingPaletteEntries} from './palette-entries-repair.mjs';
import {compareWifThreadSettings, WIF_THREAD_SETTINGS_EXAMPLE_LIMIT} from './wif-thread-settings.mjs';
import {compareWholeDraftProfile, scanWholeDraft, scanWholeDraftProfile, summarizeFloatProfile} from './whole-analysis.mjs';
import {parseWholeWif} from './whole-wif.mjs';

const reportRowLimit = 200;
const colorRowLimit = 64;
const colorReasonLabels = {
  'missing-palette': '调色板或颜色表未启用／缺失', 'unsupported-form': '非 RGB 调色板',
  'invalid-entries': '调色板 Entries 缺失或无效', 'invalid-range': '调色板 Range 缺失或无效',
  unassigned: '未分配颜色', 'invalid-assignment': '颜色赋值无效',
  'invalid-palette-reference': '引用颜色缺失或无效',
};
const modeLabels = {tieup: '踏法（TIEUP + TREADLING）', liftplan: '提综（LIFTPLAN）', both: '踏法与提综双表示'};
const orientationHypotheses = [
  {id: 'source-order', label: '原梭／原经顺序', transposed: false, reversePicks: false, reverseEnds: false},
  {id: 'reverse-picks', label: '回导梭序倒置', transposed: false, reversePicks: true, reverseEnds: false},
  {id: 'reverse-ends', label: '回导经序倒置', transposed: false, reversePicks: false, reverseEnds: true},
  {id: 'reverse-both', label: '回导梭序、经序均倒置', transposed: false, reversePicks: true, reverseEnds: true},
  {id: 'transpose', label: '经纬轴互换', transposed: true, reversePicks: false, reverseEnds: false},
  {id: 'transpose-reverse-picks', label: '原梭序倒置后轴互换', transposed: true, reversePicks: true, reverseEnds: false},
  {id: 'transpose-reverse-ends', label: '原经序倒置后轴互换', transposed: true, reversePicks: false, reverseEnds: true},
  {id: 'transpose-reverse-both', label: '原梭序、经序均倒置后轴互换', transposed: true, reversePicks: true, reverseEnds: true},
];

function summarizeDraft({columns, rows, shafts, treadles, risingShed, mode}) {
  return {columns, rows, shafts, treadles, risingShed, mode};
}

function sameNumberedSets(left, right) {
  if (left === null || right === null) return left === right;
  return left.length === right.length && left.every((ids, index) => {
    const other = right[index];
    if (!Array.isArray(ids) || !Array.isArray(other)) return ids === other;
    if (ids.length !== other.length) return false;
    if (ids.every((id, position) => id === other[position])) return true;
    const otherIds = new Set(other);
    return ids.every(id => otherIds.has(id));
  });
}

function sameThreadColors(left, right) {
  return left.length === right.length && left.every((rgb, index) => {
    const other = right[index];
    return rgb === null || other === null ? rgb === other : rgb.every((channel, item) => channel === other[item]);
  });
}

function compareStructure(before, after, beforeColors, afterColors) {
  const direction = risingShed => risingShed ? '升综' : '沉综';
  const structure = [
    {id: 'threading', label: '原编号穿综', same: sameNumberedSets(before.threading, after.threading)},
    {id: 'shafts', label: '声明综片数量', same: before.shafts === after.shafts, detail: before.shafts + ' → ' + after.shafts},
    {id: 'treadles', label: '声明踏板数量', same: before.treadles === after.treadles, detail: before.treadles + ' → ' + after.treadles},
    {id: 'tieup', label: '原编号系综', same: sameNumberedSets(before.tieup, after.tieup)},
    {id: 'mode', label: '动作表示', same: before.mode === after.mode, detail: modeLabels[before.mode] + ' → ' + modeLabels[after.mode]},
    {id: 'actions', label: '原编号逐梭动作', same: sameNumberedSets(before.treadling, after.treadling)
      && sameNumberedSets(before.liftplan, after.liftplan)},
    {id: 'effectiveLiftplan', label: '逐梭有效受动综片（原编号）',
      same: sameNumberedSets(before.effectiveLiftplan, after.effectiveLiftplan)},
    {id: 'risingShed', label: '升沉综方向', same: before.risingShed === after.risingShed,
      detail: direction(before.risingShed) + ' → ' + direction(after.risingShed)},
    {id: 'colors', label: '逐线已解析 RGB 与未知位置', same: sameThreadColors(beforeColors.warp, afterColors.warp)
      && sameThreadColors(beforeColors.weft, afterColors.weft),
      detail: '未知线程：' + unknownColors(beforeColors) + ' → ' + unknownColors(afterColors)},
  ];
  if (before.privateSections.length || after.privateSections.length) {
    const current = new Map(before.privateSections.map(section => [section.name, section.raw]));
    const returned = new Map(after.privateSections.map(section => [section.name, section.raw]));
    const same = current.size === returned.size
      && [...current].every(([name, raw]) => returned.get(name) === raw);
    structure.push({id: 'private-sections', label: '不透明 WIF 1.1 私有节字节', same,
      detail: current.size + ' 节 → ' + returned.size + ' 节；内容不解释'});
  }
  return structure;
}

function compareCrossings(before, after) {
  const sameDimensions = before.columns === after.columns && before.rows === after.rows;
  const changedRows = [];
  if (!sameDimensions) return {sameDimensions, sameCrossings: null, changedCells: null, changedRows};
  let changedCells = 0;
  for (let row = 0; row < before.rows; row += 1) {
    const offset = row * before.columns;
    const ranges = [];
    let changedInRow = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[offset + column] === after.cells[offset + column]) continue;
      changedInRow += 1;
      const last = ranges[ranges.length - 1];
      if (last?.end === column - 1) last.end = column;
      else ranges.push({start: column, end: column});
    }
    if (!changedInRow) continue;
    changedRows.push({row, changedCells: changedInRow, ranges});
    changedCells += changedInRow;
  }
  return {sameDimensions, sameCrossings: changedCells === 0, changedCells, changedRows};
}

function shaftMembership(sets, shaftCount) {
  const memberships = Array.from({length: shaftCount}, () => []);
  for (const [index, value] of sets.entries()) {
    for (const shaft of Array.isArray(value) ? value : [value]) memberships[shaft - 1].push(index);
  }
  return memberships.map(indices => indices.join(','));
}

function matchShaftSignatures(current, returned) {
  function groupBySignature(signatures) {
    const groups = new Map();
    for (const [index, signature] of signatures.entries()) {
      if (!groups.has(signature)) groups.set(signature, []);
      groups.get(signature).push(index + 1);
    }
    return groups;
  }
  const currentGroups = groupBySignature(current);
  const returnedGroups = groupBySignature(returned);
  const order = new Array(current.length);
  const ambiguous = [];
  for (const [signature, currentIds] of currentGroups) {
    const returnedIds = returnedGroups.get(signature);
    if (currentIds.length !== returnedIds?.length) return null;
    if (currentIds.length === 1) order[currentIds[0] - 1] = returnedIds[0];
    else ambiguous.push({current: currentIds, returned: returnedIds});
  }
  return {order: Array.from(order, shaft => shaft ?? null), ambiguous};
}

function inferShaftCorrespondence(before, after) {
  const unavailable = {status: 'unavailable', basis: null, order: null, ambiguous: []};
  if (before.columns !== after.columns || before.rows !== after.rows || before.shafts !== after.shafts) return unavailable;
  const currentThreading = shaftMembership(before.threading, before.shafts);
  const returnedThreading = shaftMembership(after.threading, after.shafts);
  const threading = matchShaftSignatures(currentThreading, returnedThreading);
  if (!threading) return {...unavailable, status: 'no-match', basis: 'threading'};
  let matches = threading;
  let basis = 'threading';
  if (threading.ambiguous.length && before.risingShed === after.risingShed) {
    const addActions = (model, threadSignatures) => shaftMembership(model.effectiveLiftplan, model.shafts)
      .map((actions, index) => threadSignatures[index] + '|' + actions);
    const joint = matchShaftSignatures(addActions(before, currentThreading), addActions(after, returnedThreading));
    if (joint) {
      matches = joint;
      basis = 'threading-and-actions';
    }
  }
  return {status: matches.ambiguous.length ? 'ambiguous' : 'unique', basis, ...matches};
}

function compareOrientationHypotheses(before, after) {
  return orientationHypotheses.map(hypothesis => {
    const expectedRows = hypothesis.transposed ? before.columns : before.rows;
    const expectedColumns = hypothesis.transposed ? before.rows : before.columns;
    const sameDimensions = after.rows === expectedRows && after.columns === expectedColumns;
    if (!sameDimensions) return {...hypothesis, compatibleDimensions: false, changedCells: null};
    let changedCells = 0;
    for (let row = 0; row < after.rows; row += 1) {
      for (let column = 0; column < after.columns; column += 1) {
        const sourceRow = hypothesis.transposed
          ? (hypothesis.reversePicks ? before.rows - 1 - column : column)
          : (hypothesis.reversePicks ? before.rows - 1 - row : row);
        const sourceColumn = hypothesis.transposed
          ? (hypothesis.reverseEnds ? before.columns - 1 - row : row)
          : (hypothesis.reverseEnds ? before.columns - 1 - column : column);
        if (before.cells[sourceRow * before.columns + sourceColumn] !== after.cells[row * after.columns + column]) {
          changedCells += 1;
        }
      }
    }
    return {...hypothesis, compatibleDimensions: true, changedCells};
  });
}

function drawdown({columns, rows, cells}) {
  return {columns, rows, cells};
}

function summarizeFloats(model, limit) {
  const result = scanWholeDraft(drawdown(model), limit);
  const warp = result.violations.filter(span => span.axis === 'warp');
  const weft = result.violations.filter(span => span.axis === 'weft');
  const excessLengthSum = result.violations.reduce((sum, span) => sum + span.length - limit, 0);
  return {valid: result.valid, violationCount: result.violationCount,
    longestWarp: result.longestWarp, longestWeft: result.longestWeft, excessLengthSum,
    warpViolationCount: warp.length, weftViolationCount: weft.length};
}

function summarizeProfile(analysis) {
  const firstViolations = Object.fromEntries(Object.keys(analysis.limits).map(key => [key, null]));
  for (const {profileKey, line, start, length} of analysis.violations) {
    if (firstViolations[profileKey] === null) firstViolations[profileKey] = {line: line + 1, start: start + 1, length};
  }
  return {...summarizeFloatProfile(analysis), firstViolations};
}

function compareFloatProfile(before, after, sameDimensions, profile) {
  const options = {periodic: false};
  if (sameDimensions) {
    const result = compareWholeDraftProfile(drawdown(before), drawdown(after), profile, options);
    return {limits: result.limits, before: summarizeProfile(result.before), returned: summarizeProfile(result.after)};
  }
  const current = scanWholeDraftProfile(drawdown(before), profile, options);
  const returned = scanWholeDraftProfile(drawdown(after), current.limits, options);
  return {limits: current.limits, before: summarizeProfile(current), returned: summarizeProfile(returned)};
}

function formatRange({start, end}) {
  return start === end ? String(start + 1) : (start + 1) + '–' + (end + 1);
}

function renderChangedRows({sameDimensions, changedRows}) {
  if (!sameDimensions) return '<p>尺寸不同，未核对变化梭。</p>';
  if (!changedRows.length) return '<p>没有变化梭。</p>';
  const listed = changedRows.slice(0, reportRowLimit);
  const omitted = changedRows.slice(reportRowLimit);
  const omittedText = omitted.length
    ? '<p>仅列前 ' + listed.length + ' 梭，省略 ' + omitted.length + ' 梭（' +
      omitted.reduce((sum, row) => sum + row.ranges.length, 0) + ' 段经线范围）。</p>' : '';
  const rows = listed.map(({row, changedCells, ranges}) =>
    `<tr><th scope="row">${row + 1}</th><td>${changedCells}</td><td>${ranges.map(formatRange).join('、')}</td></tr>`);
  return '<p>梭号和经线编号均从 1 起，范围含两端。</p>' + omittedText +
    '<table><thead><tr><th scope="col">梭号</th><th scope="col">变化交点数</th><th scope="col">变化经线范围</th></tr></thead>' +
    '<tbody>' + rows.join('') + '</tbody></table>';
}

function unknownColors({warp, weft}) {
  return warp.filter(color => color === null).length + weft.filter(color => color === null).length;
}

function compareColors(before, after, currentColors, returnedColors) {
  if (before.columns !== after.columns || before.rows !== after.rows) {
    return {status: 'unavailable', counts: null, entries: [], omittedCount: 0};
  }
  const counts = {};
  const entries = [];
  let omittedCount = 0;
  for (const axis of ['warp', 'weft']) {
    const summary = {changed: 0, unknownCurrent: 0, unknownReturned: 0, known: 0};
    const exceptions = [];
    for (const [index, currentRgb] of currentColors[axis].entries()) {
      const returnedRgb = returnedColors[axis][index];
      let kind;
      if (currentRgb && returnedRgb) {
        summary.known += 1;
        if (currentRgb.every((channel, channelIndex) => channel === returnedRgb[channelIndex])) continue;
        kind = 'changed';
        summary.changed += 1;
      } else {
        if (!currentRgb) summary.unknownCurrent += 1;
        if (!returnedRgb) summary.unknownReturned += 1;
        kind = currentRgb ? 'unknown-returned' : returnedRgb ? 'unknown-current' : 'unknown-both';
      }
      const describe = (rgb, colors) => ({status: rgb ? 'known' : 'unknown', rgb, reason: colors.reasons[axis][index]});
      exceptions.push({axis, index, current: describe(currentRgb, currentColors), returned: describe(returnedRgb, returnedColors), kind});
    }
    counts[axis] = summary;
    entries.push(...exceptions);
    omittedCount += Math.max(0, exceptions.length - colorRowLimit);
  }
  const incomplete = Object.values(counts).some(axis => axis.unknownCurrent > 0 || axis.unknownReturned > 0);
  return {status: incomplete ? 'incomplete' : 'compared', counts, entries, omittedCount};
}

export function handoffColorSummary(comparison) {
  if (comparison.status === 'unavailable') return '稿件尺寸不同，不按编号截断核对颜色。';
  const {warp, weft} = comparison.counts;
  if (!comparison.entries.length) return '两稿逐线 RGB 均可解析，按原经号／梭号全部相同。';
  const axisText = (label, values) => label + '色差 ' + values.changed + '，未知（当前／回导）'
    + values.unknownCurrent + '／' + values.unknownReturned;
  return axisText('经线', warp) + '；' + axisText('纬梭', weft) + '。'
    + (comparison.status === 'incomplete' ? '未知位置不可判为相同或色差。' : '其余位置的显示 RGB 相同。');
}

export function formatHandoffColor(color) {
  return color.rgb ? 'RGB ' + color.rgb.join(', ') : '未知：' + colorReasonLabels[color.reason];
}

function inspectPaletteEntriesRepair(currentWif, returnedWif, currentColors, returnedColors, comparison) {
  const allReturnsMissingEntries = returnedColors.reasons.warp.every(reason => reason === 'invalid-entries')
    && returnedColors.reasons.weft.every(reason => reason === 'invalid-entries');
  if (!currentColors.complete || returnedColors.complete || !allReturnsMissingEntries
    || comparison.counts.warp.changed || comparison.counts.weft.changed) return null;
  try {
    const repaired = repairMissingPaletteEntries(returnedWif);
    return {status: 'eligible', value: repaired.added.value,
      restoredColors: repaired.restoredColors, sameCore: repaired.sameCore};
  } catch (error) {
    return {status: 'unavailable', reason: error.message};
  }
}

function renderColorComparison(comparison) {
  const listed = ['warp', 'weft'].flatMap(axis => {
    const entries = comparison.entries.filter(entry => entry.axis === axis);
    return [...entries.filter(entry => entry.kind === 'changed'), ...entries.filter(entry => entry.kind !== 'changed')]
      .slice(0, colorRowLimit);
  });
  const rows = listed.map(entry => '<tr><th scope="row">第 ' + (entry.index + 1)
    + (entry.axis === 'warp' ? ' 根经线' : ' 梭') + '</th><td>' + formatHandoffColor(entry.current)
    + '</td><td>' + formatHandoffColor(entry.returned) + '</td></tr>').join('');
  return '<section><h2>逐线颜色核对</h2><p>' + handoffColorSummary(comparison) + '</p>'
    + '<p>仅比较 WIF 解析后的显示 RGB，不比较原色号、纱线材质或实物配色。</p>'
    + (comparison.omittedCount ? '<p>打印清单每轴最多列 ' + colorRowLimit + ' 项，优先列已确认色差；另有 '
      + comparison.omittedCount + ' 项请在工作台查看。</p>' : '')
    + (listed.length ? '<table><thead><tr><th scope="col">原编号</th><th scope="col">当前稿</th><th scope="col">回导稿</th></tr></thead><tbody>'
      + rows + '</tbody></table>' : '') + '</section>';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
}

function settingDefault(field, side) {
  const value = field.default[side];
  if (value.state === 'missing') return '未指定';
  if (value.state === 'invalid') return '无法判读：' + escapeHtml(value.raw);
  const units = field[side].unit?.raw;
  return escapeHtml(value.raw) + (units ? ' ' + escapeHtml(units) : '');
}

function renderWifThreadSettings(settings) {
  if (settings.status === 'unavailable') return '<section><h2>逐线间距、厚度与缩放</h2><p>'
    + escapeHtml(settings.detail) + ' 不代表任何推测值相同。</p></section>';
  const rows = settings.fields.map(field => {
    const differences = field.examples.map(entry => '<li>' + (entry.index === -1 ? '默认值' : '第 ' + (entry.index + 1)
      + (field.label.startsWith('经') ? ' 根经线' : ' 梭')) + '：' + escapeHtml(entry.current.raw ?? '未指定')
      + ' → ' + escapeHtml(entry.returned.raw ?? '未指定') + '</li>').join('');
    const summary = field.counts.changed + ' 条有效线程值改变；' + field.counts.unresolved
      + ' 条无法确认；默认值 ' + field.default.comparison.status + (field.omittedCount ? '；另省略 ' + field.omittedCount + ' 条差异' : '');
    return '<tr><th scope="row">' + escapeHtml(field.label) + '</th><td>' + settingDefault(field, 'current')
      + '</td><td>' + settingDefault(field, 'returned') + '</td><td>' + escapeHtml(summary)
      + (field.detail === '有效值、单位和声明均相同' ? '' : '<ul>' + differences + '</ul><p>' + escapeHtml(field.detail) + '</p>')
      + '</td></tr>';
  }).join('');
  return '<section><h2>逐线间距、厚度与缩放</h2><p>只读比较 WIF 声明的默认值、稀疏经线／梭覆盖、单位与节标志；'
    + '数值单位按 WIF 明列的 Decipoints、Inches、Centimeters 精确对照。未写的值仍是未指定，不推断实际织物尺寸、纱线直径或 CAD／织机表现。'
    + (settings.omittedCount ? ' 每项最多列 ' + WIF_THREAD_SETTINGS_EXAMPLE_LIMIT + ' 个位置，另省略 ' + settings.omittedCount + ' 项。' : '')
    + '</p><table><thead><tr><th scope="col">设置</th><th scope="col">当前稿默认</th><th scope="col">回导稿默认</th><th scope="col">逐线对照</th></tr></thead><tbody>'
    + rows + '</tbody></table></section>';
}

function renderBaseReport(review, returnedShaftOrder) {
  const {before, after, sameText, sameCrossings, changedCells, changedRows, structure} = review;
  const conclusion = sameCrossings === null ? '尺寸不同，未逐格比较。' : sameCrossings
    ? '同尺寸，逐格组织相同（0 个交点变化）。'
    : '同尺寸，逐格组织不同：' + changedRows.length + ' 梭、' + changedCells + ' 个交点变化。';
  const structureRows = structure.map(({label, same, detail}) => '<tr><th scope="row">' + label + '</th><td>'
    + (same ? '相同' : '不同') + '</td><td>' + (detail ?? '—') + '</td></tr>').join('');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>补纬 · WIF 回导核对</title><style>
body{font:1rem/1.6 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#242821}
table{width:100%;border-collapse:collapse;margin:1rem 0}th,td{text-align:left;vertical-align:top;padding:.4rem;border-bottom:1px solid #ccc}
td{overflow-wrap:anywhere}tr{break-inside:avoid}
</style></head><body><main>
<h1>补纬 · WIF 回导核对</h1>
${returnedShaftOrder ? '<p>此清单比较回导归一副本（不是原始回导文件）。按当前稿综号 1 起排列，对应的回导综号为：'
    + returnedShaftOrder.join(', ') + '。只重排综号；回导交点不变，不声明机台综位。</p>' : ''}
<p>当前已采用稿：${before.columns} 根经线 × ${before.rows} 梭；回导稿：${after.columns} 根经线 × ${after.rows} 梭。</p>
<p>${sameText ? 'WIF 文本完全相同。' : 'WIF 文本不同。'} ${conclusion}</p>
<p>组织相同不等于文件相同、穿综相同或物理织造兼容。只按两份文件顺序核对，不自动校准、翻转、转置或平移。</p>
<section><h2>结构摘要</h2>
<table><thead><tr><th scope="col">项目</th><th scope="col">核对</th><th scope="col">当前稿 → 回导稿</th></tr></thead><tbody>${structureRows}</tbody></table>
<p>RGB 只核对逐线解析得到的显示值与未知位置；不能据此认定全文件色彩无损。</p></section>
<section><h2>变化梭</h2>${renderChangedRows(review)}</section>
</main></body></html>`;
}

function renderFloatComparison({limit, before, returned}) {
  const rows = [
    ['超长浮线段', before.violationCount, returned.violationCount],
    ['超限段总超出交点数', before.excessLengthSum, returned.excessLengthSum],
    ['最长经向连续段', before.longestWarp, returned.longestWarp],
    ['最长纬向连续段', before.longestWeft, returned.longestWeft],
    ['超长经段 / 纬段', before.warpViolationCount + ' / ' + before.weftViolationCount,
      returned.warpViolationCount + ' / ' + returned.weftViolationCount],
    ['达到本次 F 上限', before.valid ? '是' : '否', returned.valid ? '是' : '否'],
  ].map(([label, first, second]) => '<tr><th scope="row">' + label + '</th><td>' + first + '</td><td>' + second + '</td></tr>').join('');
  return '<section><h2>同一浮长上限下的全稿对照（F = ' + limit + '）</h2>' +
    '<table><thead><tr><th scope="col">指标</th><th scope="col">当前稿</th><th scope="col">回导稿</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table>' +
    '<p>按同一上限分别扫描两个完整组织；连续段不跨文件首尾。超限段总超出交点数为每条超长段的（长度 − F）之和，经纬向可能重复计入同一交点，不是独立改格数。扫描不是材料或织机验证。</p></section>';
}

function renderOrientationHypotheses(review) {
  const compatible = review.orientationHypotheses.filter(hypothesis => hypothesis.compatibleDimensions);
  if (!compatible.length) return '<section><h2>方向诊断</h2><p>返回尺寸与原尺寸及其轴互换形式均不吻合；未比较方向假设。</p></section>';
  const bestChangedCells = Math.min(...compatible.map(hypothesis => hypothesis.changedCells));
  const best = compatible.filter(hypothesis => hypothesis.changedCells === bestChangedCells);
  const rows = compatible.map(hypothesis => '<tr><th scope="row">' + hypothesis.label + '</th><td>'
    + hypothesis.changedCells + '</td></tr>').join('');
  return '<section><h2>有限方向假设 · 只读</h2><p>八种原序／倒序／轴互换网格排列中，最低为 '
    + bestChangedCells + ' 个交点不一致（共 ' + (review.before.rows * review.before.columns) + ' 个）。'
    + '最低假设 ' + (best.length > 1 ? '并列：' : '：') + best.map(hypothesis => hypothesis.label).join('、') + '。</p>'
    + '<p>这是二值网格的坐标映射计数，不改变结构比较、当前稿、保护区或回导采用条件；'
    + '映射后为零也不证明 WIF、踏板、穿综方向或实际织机物理等价。'
    + '不检验平移、周期移位、正反面取补或综号重排；不映射颜色，也不转换穿综。</p>'
    + '<table><thead><tr><th scope="col">回导坐标假设</th><th scope="col">不同交点</th></tr></thead><tbody>'
    + rows + '</tbody></table></section>';
}

function renderFloatProfileComparison({limits, before, returned}) {
  const sides = {warpFace: '经线正面', warpBack: '经线反面', weftFace: '纬线正面', weftBack: '纬线反面'};
  function describe(summary, key) {
    const witness = summary.firstViolations[key];
    const where = witness === null ? '无超限' : (key.startsWith('warp')
      ? '经线 ' + witness.line + '，起于第 ' + witness.start + ' 梭'
      : '第 ' + witness.line + ' 梭，起于经线 ' + witness.start) + '，长 ' + witness.length + ' 格';
    return '最长 ' + summary.longest[key] + ' 格；超限 ' + summary.counts[key] + ' 段；首段：' + where;
  }
  const rows = Object.entries(sides).map(([key, label]) => '<tr><th scope="row">' + label + '</th><td>'
    + limits[key] + ' 格</td><td>' + describe(before, key) + '</td><td>' + describe(returned, key) + '</td></tr>').join('');
  return '<section><h2>四类独立浮长限值 · 全稿核对</h2>'
    + '<p>按四类独立限值分别扫描两份完整组织，连续段不跨文件首尾；线号和起点均用各自的原 WIF 编号（从 1 起）。</p>'
    + '<table><thead><tr><th scope="col">类别</th><th scope="col">限值</th><th scope="col">当前稿</th><th scope="col">回导稿</th></tr></thead>'
    + '<tbody>' + rows + '</tbody></table><p>超限段总数：' + before.violationCount + ' → ' + returned.violationCount
    + '；逐段超出各自限值的格数之和：' + before.penalty + ' → ' + returned.penalty + '。</p></section>';
}

export function renderLegacyHandoffHtml(review, returnedShaftOrder) {
  return renderBaseReport(review, returnedShaftOrder).replace('<section><h2>变化梭</h2>',
    renderFloatComparison(review.floatComparison) + renderOrientationHypotheses(review) + '<section><h2>变化梭</h2>');
}

/** Review two complete WIF texts in source order; unlike zero-based changed ranges, profile witnesses use WIF's one-based numbering. */
export function createWifHandoffReview(source, returnedSource, limit = 3, {returnedShaftOrder = null, floatProfile} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 64) throw new RangeError('浮长上限须为 1–64 格。');
  const before = parseWholeWif(source);
  const after = parseWholeWif(returnedSource);
  if (returnedShaftOrder !== null && (!Array.isArray(returnedShaftOrder) || returnedShaftOrder.length !== after.shafts
    || Array.from(returnedShaftOrder).some(shaft => !Number.isSafeInteger(shaft) || shaft < 1 || shaft > after.shafts)
    || new Set(returnedShaftOrder).size !== after.shafts)) throw new RangeError('报告须使用有效的回导综号置换。');
  const beforeColors = readWifColors(source, {includeReasons: true});
  const afterColors = readWifColors(returnedSource, {includeReasons: true});
  const review = {
    before: summarizeDraft(before), after: summarizeDraft(after), sameText: source === returnedSource,
    afterCells: after.cells.slice(),
    ...compareCrossings(before, after), structure: compareStructure(before, after, beforeColors, afterColors),
    colorComparison: compareColors(before, after, beforeColors, afterColors),
    shaftCorrespondence: inferShaftCorrespondence(before, after),
    orientationHypotheses: compareOrientationHypotheses(before, after),
    floatComparison: {limit, before: summarizeFloats(before, limit), returned: summarizeFloats(after, limit)},
  };
  if (floatProfile !== undefined) review.profileComparison = compareFloatProfile(before, after, review.sameDimensions, floatProfile);
  review.physicalSettings = compareWifThreadSettings(source, returnedSource, before, after);
  if (review.physicalSettings.status !== 'unavailable') {
    review.structure.push({id: 'thread-settings', label: '逐线间距、厚度与缩放声明',
      same: review.physicalSettings.status === 'same', detail: review.physicalSettings.detail});
  }
  const html = renderLegacyHandoffHtml(review, returnedShaftOrder).replace('<section><h2>变化梭</h2>',
    renderWifThreadSettings(review.physicalSettings) + renderColorComparison(review.colorComparison)
    + (review.profileComparison ? renderFloatProfileComparison(review.profileComparison) : '') + '<section><h2>变化梭</h2>');
  review.paletteRepair = inspectPaletteEntriesRepair(source, returnedSource, beforeColors, afterColors,
    review.colorComparison);
  return {...review, html};
}
