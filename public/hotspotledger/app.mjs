import manifest from './data.json' with { type: 'json' };

const byId = id => document.getElementById(id);
const pageSize = 40;
let rows = null;
let result = null;
let worker = null;
let selected = null;
let pinnedRow = null;
let rowPage = 0;
let edgePage = 0;
let busy = true;
let dirtyRules = false;
let stability = null;
let membershipRegion = null;
let selectedRegionSlab = null;

function fmt(value, digits = 2) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function fmtTime(minutes) { return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0'); }
function timeSpan(group) { return group.startUtc && group.endUtc ? group.startUtc.replace('T', ' ').slice(0, 16) + ' — ' + group.endUtc.replace('T', ' ').slice(0, 16) : fmtTime(group.start) + '–' + fmtTime(group.end); }
async function sha256(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join(''); }
function setState(message, state = '') { byId('source-state').textContent = message; byId('source-state').dataset.state = state; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])); }
function setBusy(value) {
  busy = value;
  for (const id of ['time-window', 'radius', 'reanalyze', 'export', 'trace', 'stability', 'adopt-minimum', 'adopt-next', 'region', 'region-recompute']) byId(id).disabled = value;
  byId('export').disabled = value || dirtyRules;
  byId('stability').disabled = value || dirtyRules;
  byId('region').disabled = value || dirtyRules;
  byId('region-recompute').disabled = value || dirtyRules || !selectedRegionSlab;
  byId('reanalyze').textContent = value ? '正在重算…' : '按此规则重算';
}

function drawPlot() {
  const canvas = byId('plot');
  const context = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  context.fillStyle = '#f7f1e5'; context.fillRect(0, 0, width, height);
  context.strokeStyle = '#c8bdaa'; context.lineWidth = 1;
  for (let index = 1; index < 6; index += 1) {
    const horizontal = width * index / 6;
    const vertical = height * index / 6;
    context.beginPath(); context.moveTo(horizontal, 0); context.lineTo(horizontal, height);
    context.moveTo(0, vertical); context.lineTo(width, vertical); context.stroke();
  }
  context.fillStyle = '#716b61'; context.font = '15px sans-serif';
  context.fillText('180°W', 10, height - 12); context.fillText('180°E', width - 58, height - 12);
  context.fillText('90°N', 10, 20); context.fillText('90°S', 10, height - 30);
  if (!result) return;
  const maxRows = result.largestEvent.rows;
  for (const group of result.events) {
    const horizontal = (group.longitude + 180) / 360 * width;
    const vertical = (90 - group.latitude) / 180 * height;
    const radius = 0.8 + Math.min(5, Math.sqrt(group.rows / maxRows) * 7);
    context.fillStyle = group === selected ? '#d58b23' : group.rows === 1 ? 'rgba(163,68,50,.25)' : 'rgba(36,78,103,.5)';
    context.beginPath(); context.arc(horizontal, vertical, radius, 0, Math.PI * 2); context.fill();
  }
}

function drawGroup() {
  const canvas = byId('group-plot');
  const context = canvas.getContext('2d');
  const members = selected.sourceRows.map(id => rows[id]);
  const reference = members[0];
  const cosine = Math.cos(selected.latitude * Math.PI / 180);
  const points = new Map(members.map(row => {
    const longitudeOffset = ((row.longitude - reference.longitude + 540) % 360) - 180;
    return [row.id, { horizontal: longitudeOffset * cosine, vertical: row.latitude - reference.latitude }];
  }));
  const horizontalValues = [...points.values()].map(point => point.horizontal);
  const verticalValues = [...points.values()].map(point => point.vertical);
  const minHorizontal = Math.min(...horizontalValues);
  const maxHorizontal = Math.max(...horizontalValues);
  const minVertical = Math.min(...verticalValues);
  const maxVertical = Math.max(...verticalValues);
  const scale = Math.min((canvas.width - 90) / Math.max(maxHorizontal - minHorizontal, 0.001), (canvas.height - 90) / Math.max(maxVertical - minVertical, 0.001));
  for (const point of points.values()) {
    point.horizontal = canvas.width / 2 + (point.horizontal - (minHorizontal + maxHorizontal) / 2) * scale;
    point.vertical = canvas.height / 2 - (point.vertical - (minVertical + maxVertical) / 2) * scale;
  }
  context.fillStyle = '#faf6ec'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#b7afa0'; context.lineWidth = 1.4;
  const tree = stability?.status === 'ready' ? stability.cohesionEdges : selected.witnessEdges;
  const cutColors = ['#244e67', '#a34432', '#697542', '#86518a', '#65778e'];
  const componentByRow = new Map();
  stability?.lowerComponents?.forEach((component, index) => component.forEach(id => componentByRow.set(id, index)));
  for (const edge of tree) {
    const from = points.get(edge.from);
    const to = points.get(edge.to);
    context.beginPath(); context.moveTo(from.horizontal, from.vertical); context.lineTo(to.horizontal, to.vertical); context.stroke();
  }
  for (const [id, point] of points) {
    context.fillStyle = id === pinnedRow ? '#d58b23' : cutColors[(componentByRow.get(id) ?? 0) % cutColors.length];
    context.beginPath(); context.arc(point.horizontal, point.vertical, id === pinnedRow ? 8 : 4, 0, Math.PI * 2); context.fill();
  }
  context.fillStyle = '#726c60'; context.font = '17px sans-serif';
  context.fillText('N ↑ · ' + (stability?.status === 'ready' ? '内部最小生成树 · 下界前切分配色' : '局部经纬度展开') + ' · ' + members.length + ' 点 / ' + tree.length + ' 连接', 18, 26);
}

function drawRegion() {
  const canvas = byId('region-plot');
  canvas.width = Math.max(240, Math.round(canvas.clientWidth));
  canvas.height = canvas.width < 500 ? 300 : 380;
  const context = canvas.getContext('2d');
  const left = 58; const right = canvas.width - 24; const top = 28; const bottom = canvas.height - 45;
  const x = minute => left + (minute / 180) * (right - left);
  const y = radius => bottom - (Math.min(20, Math.max(0, radius)) / 20) * (bottom - top);
  context.fillStyle = '#faf6ec'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#c8bdaa'; context.lineWidth = 1;
  for (const minute of canvas.width < 500 ? [0, 60, 120, 180] : [0, 30, 60, 90, 120, 150, 180]) {
    context.beginPath(); context.moveTo(x(minute), top); context.lineTo(x(minute), bottom); context.stroke();
    context.fillStyle = '#726c60'; context.font = '14px sans-serif'; context.fillText(String(minute), x(minute) - 8, bottom + 23);
  }
  for (const radius of [0, 5, 10, 15, 20]) {
    context.beginPath(); context.moveTo(left, y(radius)); context.lineTo(right, y(radius)); context.stroke();
    context.fillText(String(radius), 20, y(radius) + 5);
  }
  context.fillStyle = '#726c60'; context.fillText('时间窗 / min', right - 85, canvas.height - 9);
  context.save(); context.translate(14, top + 72); context.rotate(-Math.PI / 2); context.fillText('半径 / km', 0, 0); context.restore();
  if (!membershipRegion) return;
  for (const slab of membershipRegion.slabs) {
    const x1 = x(slab.timeFromMinutes);
    const x2 = x(Math.min(180, slab.timeThroughMinutes + 1));
    const lower = Number.isFinite(slab.minimumRadiusKm) ? slab.minimumRadiusKm : 20;
    const upper = slab.nextMergeRadiusKm === null ? 20 : slab.nextMergeRadiusKm;
    context.fillStyle = slab.canPersist ? 'rgba(36, 112, 104, .48)' : 'rgba(163, 68, 50, .35)';
    context.fillRect(x1, slab.canPersist ? y(upper) : top, Math.max(1, x2 - x1), slab.canPersist ? Math.max(1, y(lower) - y(upper)) : bottom - top);
    context.strokeStyle = slab.canPersist ? '#247068' : '#a34432';
    context.beginPath();
    if (slab.canPersist) { context.moveTo(x1, y(lower)); context.lineTo(x2, y(lower)); context.moveTo(x1, y(upper)); context.lineTo(x2, y(upper)); }
    else { context.moveTo(x1, top); context.lineTo(x2, bottom); context.moveTo(x1, bottom); context.lineTo(x2, top); }
    context.stroke();
  }
  context.strokeStyle = '#25231e'; context.lineWidth = 1.5; context.strokeRect(left, top, right - left, bottom - top);
}

function regionText(slab) {
  const prefix = '时间窗 ' + slab.timeFromMinutes + '–' + slab.timeThroughMinutes + ' 分钟：';
  if (slab.minimumRadiusKm === null) return prefix + '不存在能保持同一批成员的半径；即使在 20 km 上限，原成员仍无法内部连全。';
  if (slab.canPersist) return prefix + '保持同一批成员的半径为 ' + regionInterval(slab) + ' km。半径必须为正；内部下界包含，首次并组上界不包含，无外桥时只保证到 20 km（含）。';
  return prefix + '不存在能保持同一批成员的半径；内部需要 ≥ ' + fmt(slab.minimumRadiusKm, 8) + ' km，而外部在 ' + fmt(slab.nextMergeRadiusKm, 8) + ' km 处已并入，二者不能同时满足。';
}

function regionInterval(slab) {
  return (slab.minimumRadiusKm === 0 ? '(' : '[') + fmt(slab.minimumRadiusKm, 8) + ', ' + (slab.nextMergeRadiusKm === null ? '20]' : fmt(slab.nextMergeRadiusKm, 8) + ')');
}

function renderRegionSlab() {
  const slab = selectedRegionSlab;
  if (!slab) return;
  const bridge = slab.bridge ? 'CSV 第 ' + (slab.bridge.from + 2) + ' → 第 ' + (slab.bridge.to + 2) + ' 行，' + fmt(slab.bridge.distanceKm, 8) + ' km，时间差 ' + slab.bridge.minutesApart + ' 分钟。' : '20 km 搜索上限内没有符合时间窗的外部桥。';
  byId('region-detail').textContent = regionText(slab) + ' 只保留严格小于下界的内部边时，片区成员数为 ' + (slab.lowerComponents.length ? slab.lowerComponents.map(group => group.length).join(' / ') : '无需切分') + '；' + bridge + ' 这些是有限图证据，不是物理火区。';
  byId('region-recompute').disabled = busy || dirtyRules || !slab;
  byId('region-recompute-state').textContent = slab.canPersist ? '将采用该段起点和一个严格低于首次并组上界的完整数值半径；只有无外桥时可取 20 km 上限。' : '该段无可行半径；将采用起点时间与当前半径，观察成员变化，而不是伪造保持结果。';
}

function renderRegion() {
  byId('region-result').hidden = membershipRegion?.status !== 'ready';
  if (!membershipRegion || membershipRegion.status !== 'ready') {
    byId('region-state').textContent = '本组超过有限成对计算预算，未给出部分可行域。当前候选组与已有证据仍保留。';
    return;
  }
  const first = membershipRegion.slabs[0];
  selectedRegionSlab = first;
  byId('region-state').textContent = '已检查 0–180 分钟全部整数时间窗；共 ' + membershipRegion.slabs.length + ' 段，内部边 ' + membershipRegion.internalEdgeCount.toLocaleString('en-US') + ' 条，外部候选检查 ' + membershipRegion.externalChecks.toLocaleString('en-US') + ' 次。';
  const body = byId('region-table').querySelector('tbody');
  body.replaceChildren();
  membershipRegion.slabs.forEach((slab, index) => {
    const row = document.createElement('tr'); row.tabIndex = 0; row.dataset.regionIndex = index;
    row.innerHTML = '<td>' + slab.timeFromMinutes + '–' + slab.timeThroughMinutes + '</td><td>' + (slab.minimumRadiusKm === null ? '—' : fmt(slab.minimumRadiusKm, 8)) + '</td><td>' + (slab.nextMergeRadiusKm === null ? '> 20' : fmt(slab.nextMergeRadiusKm, 8)) + '</td><td>' + (slab.canPersist ? '有：' + regionInterval(slab) : '无') + '</td><td>' + (slab.bridge ? (slab.bridge.from + 2) + ' → ' + (slab.bridge.to + 2) : '—') + '</td>';
    row.addEventListener('click', () => { if (busy || dirtyRules) return; selectedRegionSlab = slab; document.querySelectorAll('#region-table tr[data-region-index]').forEach(item => item.classList.toggle('selected', item === row)); renderRegionSlab(); });
    row.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); row.click(); } });
    body.append(row);
  });
  body.querySelector('tr')?.classList.add('selected');
  drawRegion(); renderRegionSlab();
}

function renderSourceRows() {
  const visible = selected.sourceRows.slice(rowPage * pageSize, (rowPage + 1) * pageSize);
  const body = byId('source-rows').querySelector('tbody');
  body.replaceChildren();
  for (const id of visible) {
    const source = rows[id];
    const row = document.createElement('tr');
    row.innerHTML = '<td>' + (id + 2) + '</td><td>' + escapeHtml(source.date) + ' ' + fmtTime(source.time) + '</td><td>' + fmt(source.latitude, 5) + ', ' + fmt(source.longitude, 5) + '</td><td>' + escapeHtml(source.satellite) + '</td><td>' + fmt(source.frp) + '</td><td>' + escapeHtml(source.confidence + ' / ' + source.daynight) + '</td>';
    row.classList.toggle('selected', id === pinnedRow);
    body.append(row);
  }
  byId('previous-rows').disabled = rowPage === 0;
  byId('next-rows').disabled = (rowPage + 1) * pageSize >= selected.rows;
  byId('rows-page').textContent = (rowPage * pageSize + 1) + '–' + (rowPage * pageSize + visible.length) + ' / ' + selected.rows + ' 行';
}

function renderWitnessEdges() {
  const edges = selected.witnessEdges.slice(edgePage * pageSize, (edgePage + 1) * pageSize);
  const body = byId('witness-edges').querySelector('tbody');
  body.replaceChildren();
  for (const edge of edges) {
    const row = document.createElement('tr');
    row.innerHTML = '<td>' + (edge.from + 2) + '</td><td>' + (edge.to + 2) + '</td><td>' + fmt(edge.distanceKm, 4) + '</td><td>' + edge.minutesApart + '</td>';
    body.append(row);
  }
  byId('previous-edges').disabled = edgePage === 0;
  byId('next-edges').disabled = (edgePage + 1) * pageSize >= selected.witnessEdges.length;
  byId('edges-page').textContent = selected.witnessEdges.length ? (edgePage * pageSize + 1) + '–' + (edgePage * pageSize + edges.length) + ' / ' + selected.witnessEdges.length + ' 条有效树边' : '单行组，无连接边';
}

function selectGroup(group, followRow = null) {
  selected = group;
  pinnedRow = followRow ?? group.sourceRows[0];
  rowPage = Math.floor(group.sourceRows.indexOf(pinnedRow) / pageSize);
  edgePage = 0;
  stability = null;
  membershipRegion = null; selectedRegionSlab = null;
  byId('region-result').hidden = true; byId('region-recompute').disabled = true;
  byId('region-state').textContent = '本组尚未计算时间—半径可行域；固定成员后，检查全部 181 个整数时间窗和连续正半径。';
  byId('stability-result').hidden = true;
  byId('stability-state').textContent = '本组尚未计算半径保持区间；计算只使用同一份已核验源文件。';
  byId('trace-line').value = pinnedRow + 2;
  byId('plot-detail').textContent = group.id + ' · ' + group.rows + ' 条检测 · 中心 ' + fmt(group.latitude, 3) + ', ' + fmt(group.longitude, 3) + ' · UTC ' + timeSpan(group);
  byId('selected-summary').textContent = group.id + '：' + group.rows + ' 行检测，以 ' + group.witnessEdges.length + ' 条连接证明全组连通。FRP 源字段之和 ' + fmt(group.sumFrp) + ' MW，不是火灾能量，也不保证不重复观测。';
  const duration = group.startUtc ? (Date.parse(group.endUtc) - Date.parse(group.startUtc)) / 60000 : group.end - group.start;
  byId('chain-summary').textContent = '全组时间跨度 ' + duration + ' 分钟。时间窗与半径只约束每一条连接，不限制整组跨度；A 接 B、B 接 C，并不要求 A 接 C。';
  byId('trace-state').textContent = '正在跟踪 CSV 第 ' + (pinnedRow + 2) + ' 行；改规则后会显示包含同一原行的新组。组编号只在本次分组内有效。';
  document.querySelectorAll('#events-table tr[data-group]').forEach(row => row.classList.toggle('selected', row.dataset.group === group.id));
  drawPlot(); drawGroup(); renderSourceRows(); renderWitnessEdges();
}

function renderTable() {
  const body = byId('events-table').querySelector('tbody');
  body.replaceChildren();
  result.events.slice(0, 100).forEach(group => {
    const row = document.createElement('tr');
    row.tabIndex = 0; row.dataset.group = group.id;
    row.innerHTML = '<td>' + escapeHtml(group.id) + '</td><td>' + group.rows + '</td><td>' + fmt(group.latitude, 3) + ', ' + fmt(group.longitude, 3) + '</td><td>' + timeSpan(group) + '</td><td>' + fmt(group.maxFrp) + '</td><td>' + escapeHtml(group.confidence.join('/')) + '</td>';
    row.addEventListener('click', () => { if (!busy) selectGroup(group); });
    row.addEventListener('keydown', event => { if (!busy && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectGroup(group); } });
    body.append(row);
  });
  const note = document.createElement('tr');
  note.innerHTML = '<td colspan="6">表格显示最大 ' + Math.min(100, result.events.length) + ' 组；全部组可按原行号定位，JSON 导出保留全部结果。</td>';
  body.append(note);
}

function compareLineage(previousEvents, currentEvents) {
  const previousByRow = new Map();
  previousEvents.forEach((group, index) => group.sourceRows.forEach(id => previousByRow.set(id, index)));
  const descendants = previousEvents.map(() => new Set());
  const ancestors = currentEvents.map(() => new Set());
  currentEvents.forEach((group, currentIndex) => {
    for (const id of group.sourceRows) {
      const previousIndex = previousByRow.get(id);
      if (previousIndex === undefined) continue;
      descendants[previousIndex].add(currentIndex);
      ancestors[currentIndex].add(previousIndex);
    }
  });
  const split = descendants.filter(indices => indices.size > 1).length;
  const merged = ancestors.filter(indices => indices.size > 1).length;
  const unchanged = previousEvents.filter((group, index) => {
    if (descendants[index].size !== 1) return false;
    const currentIndex = descendants[index].values().next().value;
    return ancestors[currentIndex].size === 1 && currentEvents[currentIndex].rows === group.rows;
  }).length;
  return { split, merged, unchanged };
}

function render(previous) {
  byId('raw-count').textContent = rows.length.toLocaleString('en-US');
  byId('slice-count').textContent = result.sliceCount.toLocaleString('en-US');
  byId('event-count').textContent = result.events.length.toLocaleString('en-US');
  byId('largest-count').textContent = result.largestEvent.rows.toLocaleString('en-US');
  byId('largest-detail').textContent = result.largestEvent.id + ' · ' + fmtTime(result.largestEvent.start) + '–' + fmtTime(result.largestEvent.end);
  byId('rule-state').textContent = '已计算：每条连接相差 ≤ ' + result.settings.timeWindowMinutes + ' 分钟 · 球面距离 ≤ ' + result.settings.radiusKm + ' km';
  byId('comparison').textContent = previous ? (() => { const lineage = compareLineage(previous.events, result.events); return '同一份 ' + rows.length.toLocaleString('en-US') + ' 行证据：组数 ' + previous.events.length.toLocaleString('en-US') + ' → ' + result.events.length.toLocaleString('en-US') + '；按行成员追踪，' + lineage.unchanged.toLocaleString('en-US') + ' 组成员不变，' + lineage.split.toLocaleString('en-US') + ' 个旧组分拆到多个新组，' + lineage.merged.toLocaleString('en-US') + ' 个新组由多个旧组合并。只是候选分组血缘，不是火灾数量或身份变化。'; })() : '改变的是“如何合组”，不是检测证据本身。';
  byId('export-state').textContent = '';
  renderTable();
  const followed = pinnedRow === null ? result.largestEvent : result.events.find(group => group.sourceRows.includes(pinnedRow));
  selectGroup(followed, pinnedRow);
}

function analyze() {
  if (busy || !rows) return;
  setBusy(true);
  worker.postMessage({ type: 'analyze', options: { timeWindowMinutes: Number(byId('time-window').value), radiusKm: Number(byId('radius').value) } });
}

function exportResult() {
  if (busy || byId('export').disabled || !result) return;
  const output = { format: 'everone-hotspot-ledger-v1', source: manifest, rule: { ...result.settings, distance: 'great-circle, spherical Earth radius 6371 km', linkage: 'connected components; pairwise limits do not bound group extent' }, sourceRowConvention: 'IDs are zero-based data records; CSV line number = ID + 2 including header.', rawDetectionRows: result.rowCount, satelliteTimeSlices: result.slices, candidateEvents: result.events, followedSourceRow: pinnedRow, boundary: 'Candidate connected components over source detection rows; not fire counts, fire perimeters, burned area, propagation, or safety information.' };
  if (stability?.status === 'ready') output.radiusStability = stability;
  if (membershipRegion?.status === 'ready') output.membershipRegion = membershipRegion;
  const blob = new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'hotspot-ledger-evidence.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  byId('export-state').textContent = '已导出全部组、原行 ID 与连通证据树；原始字段见同目录 data.csv。';
}

function renderStability() {
  byId('stability-result').hidden = stability.status !== 'ready';
  if (stability.status !== 'ready') {
    byId('stability-state').textContent = '本组超过内部成对计算上限，未给出半径区间。当前分组、原行与连接证据仍保留。';
    return;
  }
  const lower = stability.minimumRadiusKm;
  const upper = stability.nextMergeRadiusKm;
  byId('adopt-minimum').disabled = lower === 0;
  byId('adopt-next').disabled = upper === null;
  byId('stability-minimum').textContent = '≈ ' + fmt(lower, 6) + ' km';
  byId('stability-next').textContent = upper === null ? '> ' + stability.searchCapKm + ' km' : '≈ ' + fmt(upper, 6) + ' km';
  byId('stability-state').textContent = upper === null
    ? '固定 ' + result.settings.timeWindowMinutes + ' 分钟窗：在本数值规则内，半径从 ' + lower + ' km 到 ' + stability.searchCapKm + ' km（含两端），本组恰好保持相同 ' + selected.rows + ' 行成员。只检查到搜索上限，不能外推更远。'
    : '固定 ' + result.settings.timeWindowMinutes + ' 分钟窗：在本数值规则内，恰好保留相同 ' + selected.rows + ' 行成员的半径区间为 [' + lower + ', ' + upper + ') km。包含连通下界；到达右端首次并入外部检测。';
  byId('stability-cut').textContent = lower === 0
    ? '连通下界为 0 km；单行或零距离成员无需正半径才能彼此连通。'
    : '只保留距离严格小于连通下界的合格边时，现有成员分为 ' + stability.lowerComponents.length + ' 个片区（成员数：' + stability.lowerComponents.map(component => component.length).join(' / ') + '）。图中改画内部最小生成树，并按这些片区配色；颜色可能复用。它们是数值连通证据，不是物理火区。';
  const body = byId('stability-bridge').querySelector('tbody');
  body.replaceChildren();
  const row = document.createElement('tr');
  if (stability.bridge) {
    const bridge = stability.bridge;
    row.innerHTML = '<td>' + (bridge.from + 2) + '</td><td>' + (bridge.to + 2) + '</td><td>' + fmt(bridge.distanceKm, 8) + '</td><td>' + bridge.minutesApart + '</td>';
  } else row.innerHTML = '<td colspan="4">20 km 搜索上限以内，没有符合时间窗的组内—组外连接。</td>';
  body.append(row);
  drawGroup();
}

function adoptRadius(value) {
  if (busy || dirtyRules || !stability || stability.status !== 'ready' || !Number.isFinite(value) || value <= 0) return;
  const radius = byId('radius');
  let choice = [...radius.options].find(option => option.value === String(value));
  if (!choice) {
    radius.querySelector('option[data-critical]')?.remove();
    choice = document.createElement('option');
    choice.dataset.critical = 'true';
    choice.value = String(value);
    choice.textContent = '临界 ' + fmt(value, 6) + ' km';
    radius.append(choice);
  }
  radius.value = choice.value;
  analyze();
}

function main() {
  worker = new Worker('./worker.mjs?v=6f18998', { type: 'module' });
  worker.onerror = () => { setState('计算线程不可用；未显示新的分析。', 'error'); setBusy(true); };
  worker.onmessage = event => {
    if (event.data.type === 'loaded') { rows = event.data.rows; byId('trace-line').max = rows.length + 1; setBusy(false); analyze(); return; }
    if (event.data.type === 'result') { const previous = result; result = event.data.result; dirtyRules = false; byId('workspace').hidden = false; setBusy(false); render(previous); return; }
    if (event.data.type === 'stability-result') { stability = event.data.result; setBusy(false); renderStability(); return; }
    if (event.data.type === 'region-result') { membershipRegion = event.data.result; setBusy(false); renderRegion(); return; }
    if (event.data.type === 'error') { setState('计算失败：' + event.data.message, 'error'); setBusy(false); byId('export').disabled = true; }
  };
  fetch('./data.csv', { cache: 'no-store' }).then(async response => {
    if (!response.ok) throw new Error('CSV HTTP ' + response.status);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== manifest.bytes || await sha256(bytes) !== manifest.sha256) throw new Error('官方 CSV 长度或 SHA-256 不匹配。');
    setState(manifest.rowCount.toLocaleString('en-US') + ' 行 · SHA-256 已核验 · NASA FIRMS VIIRS S-NPP', 'ok');
    worker.postMessage({ type: 'load', text: new TextDecoder().decode(bytes), manifest });
  }).catch(error => setState('源文件未通过校验，未显示未核验数据：' + error.message, 'error'));
}

byId('reanalyze').addEventListener('click', analyze);
byId('export').addEventListener('click', exportResult);
for (const id of ['time-window', 'radius']) byId(id).addEventListener('change', () => { dirtyRules = true; stability = null; membershipRegion = null; selectedRegionSlab = null; byId('region-result').hidden = true; byId('region').disabled = true; byId('region-recompute').disabled = true; byId('region-state').textContent = '规则草稿已改，请先重算当前候选组。'; byId('stability-result').hidden = true; byId('stability').disabled = true; byId('export').disabled = true; byId('rule-state').textContent = '规则草稿已改；下方仍是上次结果，请重算后再导出。'; byId('stability-state').textContent = '规则草稿已改，请先重算当前候选组。'; drawGroup(); });
byId('trace').addEventListener('click', () => {
  const line = Number(byId('trace-line').value);
  if (!Number.isInteger(line) || line < 2 || line > rows.length + 1) { byId('trace-state').textContent = '请输入 2–' + (rows.length + 1) + ' 之间的整数 CSV 行号。'; return; }
  selectGroup(result.events.find(group => group.sourceRows.includes(line - 2)), line - 2);
});
byId('previous-rows').addEventListener('click', () => { if (rowPage > 0) { rowPage -= 1; renderSourceRows(); } });
byId('next-rows').addEventListener('click', () => { if ((rowPage + 1) * pageSize < selected.rows) { rowPage += 1; renderSourceRows(); } });
byId('previous-edges').addEventListener('click', () => { if (edgePage > 0) { edgePage -= 1; renderWitnessEdges(); } });
byId('next-edges').addEventListener('click', () => { if ((edgePage + 1) * pageSize < selected.witnessEdges.length) { edgePage += 1; renderWitnessEdges(); } });
byId('stability').addEventListener('click', () => {
  if (busy || dirtyRules || !selected) return;
  setBusy(true);
  byId('stability-state').textContent = '正在计算内部连通下界与首次外部连接；没有改动原始数据或当前分组。';
  worker.postMessage({ type: 'stability', sourceRowId: pinnedRow, options: { ...result.settings, searchCapKm: 20 } });
});
byId('adopt-minimum').addEventListener('click', () => adoptRadius(stability?.minimumRadiusKm));
byId('adopt-next').addEventListener('click', () => adoptRadius(stability?.nextMergeRadiusKm));
byId('region').addEventListener('click', () => {
  if (busy || dirtyRules || !selected) return;
  membershipRegion = null; selectedRegionSlab = null; byId('region-result').hidden = true;
  setBusy(true); byId('region-state').textContent = '正在检查全部时间临界点与内外边界；原检测与当前成员不变。';
  worker.postMessage({ type: 'region', sourceRowId: pinnedRow, options: { ...result.settings } });
});
byId('region-recompute').addEventListener('click', () => {
  if (busy || dirtyRules || !selectedRegionSlab || membershipRegion?.status !== 'ready') return;
  const slab = selectedRegionSlab;
  const upper = slab.nextMergeRadiusKm ?? 20;
  let radius = result.settings.radiusKm;
  if (slab.canPersist && (radius < slab.minimumRadiusKm || (slab.nextMergeRadiusKm !== null && radius >= upper))) radius = slab.minimumRadiusKm > 0 ? slab.minimumRadiusKm : upper / 2;
  for (const [id, value, label] of [['time-window', slab.timeFromMinutes, slab.timeFromMinutes + ' 分钟（区间起点）'], ['radius', radius, fmt(radius, 6) + ' km（完整数值）']]) {
    const control = byId(id);
    let choice = [...control.options].find(option => option.value === String(value));
    if (!choice) { control.querySelector('option[data-region]')?.remove(); choice = document.createElement('option'); choice.dataset.region = 'true'; choice.value = String(value); choice.textContent = label; control.append(choice); }
    control.value = choice.value;
  }
  analyze();
});
window.addEventListener('resize', () => { if (membershipRegion?.status === 'ready') drawRegion(); });
main();
