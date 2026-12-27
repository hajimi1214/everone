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

function fmt(value, digits = 2) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function fmtTime(minutes) { return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0'); }
function timeSpan(group) { return group.startUtc && group.endUtc ? group.startUtc.replace('T', ' ').slice(0, 16) + ' — ' + group.endUtc.replace('T', ' ').slice(0, 16) : fmtTime(group.start) + '–' + fmtTime(group.end); }
async function sha256(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join(''); }
function setState(message, state = '') { byId('source-state').textContent = message; byId('source-state').dataset.state = state; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])); }
function setBusy(value) {
  busy = value;
  for (const id of ['time-window', 'radius', 'reanalyze', 'export', 'trace', 'stability', 'adopt-minimum', 'adopt-next']) byId(id).disabled = value;
  byId('export').disabled = value || dirtyRules;
  byId('stability').disabled = value || dirtyRules;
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
  worker = new Worker('./worker.mjs', { type: 'module' });
  worker.onerror = () => { setState('计算线程不可用；未显示新的分析。', 'error'); setBusy(true); };
  worker.onmessage = event => {
    if (event.data.type === 'loaded') { rows = event.data.rows; byId('trace-line').max = rows.length + 1; setBusy(false); analyze(); return; }
    if (event.data.type === 'result') { const previous = result; result = event.data.result; dirtyRules = false; byId('workspace').hidden = false; setBusy(false); render(previous); return; }
    if (event.data.type === 'stability-result') { stability = event.data.result; setBusy(false); renderStability(); return; }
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
for (const id of ['time-window', 'radius']) byId(id).addEventListener('change', () => { dirtyRules = true; stability = null; byId('stability-result').hidden = true; byId('stability').disabled = true; byId('export').disabled = true; byId('rule-state').textContent = '规则草稿已改；下方仍是上次结果，请重算后再导出。'; byId('stability-state').textContent = '规则草稿已改，请先重算当前候选组。'; drawGroup(); });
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
main();
