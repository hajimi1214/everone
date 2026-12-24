import snapshot from './data.json' with { type: 'json' };
import bundle from './records.json' with { type: 'json' };
import stratigraphy from './stratigraphy.json' with { type: 'json' };

const $ = id => document.getElementById(id);
const widthButtons = [...document.querySelectorAll('[data-width]')];
let selectedWidth = 1;
let selectedBin = null;
let analysis = null;
let worker = null;
let verified = false;

function fail(message) {
  verified = false;
  $('source-status').textContent = message;
  $('source-status').dataset.state = 'error';
  $('export-evidence').disabled = true;
  widthButtons.forEach(button => { button.disabled = true; });
  $('results').setAttribute('hidden', '');
}

function hexadecimal(bytes) { return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join(''); }

function mappedRecords(raw) {
  if (!Array.isArray(raw.records)) throw new TypeError('归档缺少出现记录列表。');
  return raw.records.map(({ oid, cid, tna, idn = null, eag, lag, oei, rid, ent }) => ({
    occurrenceId: oid, collectionId: cid, taxon: tna, identification: idn,
    olderMa: eag, youngerMa: lag, intervalLabel: oei, referenceId: rid, enteredBy: ent
  }));
}

function mappedFormations(raw) {
  const collections = new Map();
  for (const row of raw.records) {
    if (typeof row.oid !== 'string' || typeof row.cid !== 'string' || typeof row.sfm !== 'string' || !row.sfm.trim()) throw new TypeError('地层查询缺少 collection、occurrence 或 formation 标识。');
    const existing = collections.get(row.cid);
    if (existing) {
      if (existing.formationName !== row.sfm) throw new Error('同一 collection 的 formation 字段不一致。');
      existing.occurrenceIds.push(row.oid);
    } else collections.set(row.cid, { collectionId: row.cid, formationName: row.sfm, occurrenceIds: [row.oid] });
  }
  return [...collections.values()];
}

async function verifySource() {
  try {
    const response = await fetch(new URL('./pbdb-response.json', import.meta.url), { cache: 'no-store' });
    if (!response.ok) throw new Error('归档响应无法读取（HTTP ' + response.status + '）。');
    const bytes = await response.arrayBuffer();
    const digest = hexadecimal(await crypto.subtle.digest('SHA-256', bytes));
    const raw = JSON.parse(new TextDecoder().decode(bytes));
    if (digest !== snapshot.source.responseSha256 || bytes.byteLength !== snapshot.source.responseBytesUtf8) throw new Error('PBDB 原始响应的长度或 SHA-256 与快照不符；没有采用未核验数据。');
    if (digest !== bundle.responseSha256 || bytes.byteLength !== bundle.responseBytesUtf8) throw new Error('原始记录映射绑定了不同的响应。');
    if (raw.data_license !== bundle.dataLicense || Date.parse(raw.access_time) !== Date.parse(bundle.accessTime) || raw.parameters?.base_name !== snapshot.taxon || raw.parameters?.show !== 'entname,ident' || raw.parameters?.limit !== 'all') throw new Error('API 查询、许可或访问时间不能与本机映射对应。');
    const reconstructed = mappedRecords(raw);
    if (JSON.stringify(reconstructed) !== JSON.stringify(bundle.records) || raw.records_returned !== bundle.records.length) throw new Error('逐条原始记录映射不一致；没有采用未核验数据。');
    const stratResponse = await fetch(new URL('./pbdb-strat-response.json', import.meta.url), { cache: 'no-store' });
    if (!stratResponse.ok) throw new Error('地层上下文归档无法读取（HTTP ' + stratResponse.status + '）。');
    const stratBytes = await stratResponse.arrayBuffer();
    const stratHash = hexadecimal(await crypto.subtle.digest('SHA-256', stratBytes));
    const stratRaw = JSON.parse(new TextDecoder().decode(stratBytes));
    if (stratHash !== stratigraphy.source.responseSha256 || stratBytes.byteLength !== stratigraphy.source.responseBytesUtf8) throw new Error('地层上下文响应的长度或 SHA-256 与来源记录不符。');
    if (stratRaw.data_license !== bundle.dataLicense || Date.parse(stratRaw.access_time) !== Date.parse(stratigraphy.source.accessTime) || stratRaw.parameters?.base_name !== snapshot.taxon || stratRaw.parameters?.show !== 'entname,ident,strat' || stratRaw.parameters?.limit !== 'all' || stratRaw.records_returned !== raw.records_returned) throw new Error('第二份 API 查询、许可或访问时间不能与本机记录对应。');
    if (JSON.stringify(mappedRecords(stratRaw)) !== JSON.stringify(bundle.records) || JSON.stringify(mappedFormations(stratRaw)) !== JSON.stringify(stratigraphy.records)) throw new Error('逐 collection 年龄或 occurrence→formation 映射不一致。');
    verified = true;
    $('source-status').textContent = '两份原始响应哈希、UTF-8 长度、85 条 occurrence 映射和 82 条 collection→formation 映射均已核对';
    $('source-status').dataset.state = 'ok';
    $('source-hash').textContent = digest;
    $('source-time').textContent = raw.access_time;
    $('strat-source-hash').textContent = stratHash;
    $('strat-source-time').textContent = stratRaw.access_time;
    $('results').hidden = false;
    startAnalysis();
  } catch (error) { fail(error instanceof Error ? error.message : '来源校验失败。'); }
}

function startAnalysis() {
  worker?.terminate();
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  const timeout = setTimeout(() => { worker?.terminate(); worker = null; fail('计算没有在 5 秒内返回；没有生成或开放导出。'); }, 5000);
  worker.onmessage = ({ data }) => {
    clearTimeout(timeout);
    if (data.error || !data.result) { fail(data.error || '计算未返回证词。'); return; }
    analysis = data.result;
    selectedBin = analysis.results.find(result => result.widthMa === selectedWidth)?.bins.findIndex(bin => bin.midpointCount === analysis.results.find(item => item.widthMa === selectedWidth).midpointPeak) ?? 0;
    render();
  };
  worker.onerror = event => { clearTimeout(timeout); fail('本地计算模块无法运行：' + event.message); };
  worker.postMessage({ id: 1, snapshot, records: bundle });
}

function display(value) { return Number.isInteger(value) ? String(value) : value.toFixed(1); }
function addText(parent, tag, className, value) { const node = document.createElement(tag); if (className) node.className = className; node.textContent = value; parent.append(node); return node; }
function current() { return analysis.results.find(result => result.widthMa === selectedWidth); }

function renderMetrics(result) {
  $('midpoint-peak').textContent = result.midpointPeak;
  $('possible-peak').textContent = result.possiblePeak;
  $('minimum-peak').textContent = result.minimumPeak;
  $('lead').textContent = selectedWidth + ' Ma 箱宽：同一批 82 个集合以中点落箱时峰值是 ' + result.midpointPeak + '；任选一个箱，其可行上界可达 ' + result.possiblePeak + '；若每个集合必须各落一个允许箱，全体同时分配的最小峰值是 ' + result.minimumPeak + '。三者不是同一条曲线的“误差范围”。';
}

function renderChart(result) {
  const host = $('chart');
  host.replaceChildren();
  const scale = Math.max(result.possiblePeak, 1);
  result.bins.forEach((bin, index) => {
    const row = document.createElement('div');
    row.className = 'bin-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bin-select';
    button.setAttribute('aria-pressed', String(index === selectedBin));
    button.setAttribute('aria-label', display(bin.start) + ' to ' + display(bin.end) + ' Ma: midpoint ' + bin.midpointCount + ', sole-box ' + bin.soleBinCount + ', possible ' + bin.possibleMaximum + ', chosen assignment ' + bin.minimumPeakAssignment + '. Show collection witness.');
    addText(button, 'span', 'bin-label', display(bin.start) + '–' + display(bin.end) + ' Ma');
    const stack = document.createElement('span'); stack.className = 'bar-stack';
    [['possible-bar', bin.possibleMaximum], ['midpoint-bar', bin.midpointCount], ['minimum-bar', bin.minimumPeakAssignment]].forEach(([className, value]) => {
      const bar = document.createElement('i');
      bar.className = className;
      bar.style.width = value ? Math.max(1, value / scale * 100) + '%' : '0';
      stack.append(bar);
    });
    button.append(stack);
    addText(button, 'span', 'bin-values', '中点 ' + bin.midpointCount + ' · 唯一允许 ' + bin.soleBinCount + ' · 上界 ' + bin.possibleMaximum + ' · 本份分配 ' + bin.minimumPeakAssignment);
    button.addEventListener('click', () => { selectedBin = index; render(); });
    row.append(button); host.append(row);
  });
}

function renderSelectedBin(result) {
  const bin = result.bins[selectedBin];
  const selected = result.assignment.collections.filter(collection => collection.binIndex === selectedBin);
  const section = $('assignment-detail');
  section.replaceChildren();
  addText(section, 'h3', '', display(bin.start) + '–' + display(bin.end) + ' Ma：这份最低峰证词');
  addText(section, 'p', 'hint', '可行上界 ' + bin.possibleMaximum + ' 不同于这份完整分配实际放进本箱的 ' + selected.length + ' 个。选一个年龄区间后，逐个列出真实 PBDB collection；一个集合在证词里恰好出现一次。');
  const formationCounts = new Map();
  selected.forEach(item => { const label = stratigraphy.records.find(record => record.collectionId === item.collectionId).formationName; formationCounts.set(label, (formationCounts.get(label) ?? 0) + 1); });
  const formationSummary = [...formationCounts.entries()].sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0])).map(([label, count]) => label + ' × ' + count).join('；') || '此箱没有集合。';
  addText(section, 'p', 'strata-summary', '此份分配在本箱对应的 formation 名称（按 collection 计数）：' + formationSummary + '。名称是地层归属字段，不表示这些集合发生在同一个一 Ma 年代点。');
  const list = document.createElement('ul'); list.className = 'collection-list';
  selected.slice(0, 24).forEach(item => {
    const occurrences = bundle.records.filter(record => record.collectionId === item.collectionId).map(record => record.occurrenceId).join(' / ');
    const group = snapshot.groups[item.groupIndex];
    const formation = stratigraphy.records.find(record => record.collectionId === item.collectionId).formationName;
    addText(list, 'li', '', item.collectionId + ' · G' + (item.groupIndex + 1) + ' · ' + display(group.olderMa) + '–' + display(group.youngerMa) + ' Ma · ' + formation + ' · occurrence ' + occurrences);
  });
  if (selected.length > 24) addText(list, 'li', '', '另有 ' + (selected.length - 24) + ' 个；完整 ID 见导出的 JSON。');
  section.append(list);
}

function renderObstruction(result) {
  const obstruction = result.minimumPeakObstruction;
  const first = result.bins[obstruction.binIndices[0]];
  const last = result.bins[obstruction.binIndices.at(-1)];
  const groups = obstruction.groupIndices.map(index => 'G' + (index + 1)).join('、');
  $('obstruction').textContent = '为什么不能再压低一格：' + groups + ' 的 ' + obstruction.requiredCollections + ' 个集合的所有允许箱都被 ' + display(first.start) + '–' + display(last.end) + ' Ma 这 ' + obstruction.binIndices.length + ' 个箱完全包住。容量 ' + obstruction.capacity + ' 时这段只有 ' + obstruction.availableSlots + ' 个位置，少 ' + obstruction.excess + ' 个。';
}

function render() {
  if (!verified || !analysis) return;
  $('export-evidence').disabled = false;
  const result = current();
  widthButtons.forEach(button => { button.disabled = false; button.setAttribute('aria-pressed', String(Number(button.dataset.width) === selectedWidth)); });
  $('chart-width').textContent = selectedWidth + ' Ma · ' + result.bins.length + ' 箱';
  $('bin-note').textContent = selectedWidth === 5 ? '网格固定在 66–84 Ma；末箱 81–84 Ma 实际只有 3 Ma。只计集合，不除以箱长。' : '固定网格 66–84 Ma；只计与箱有正长度交集的集合，不除以箱长。';
  renderMetrics(result); renderChart(result); renderSelectedBin(result); renderObstruction(result);
}

function exportEvidence() {
  if (!verified || !analysis) return;
  const result = current();
  const payload = { format: 'everone-range-evidence', schemaVersion: 3, sourceVerification: { verified: true, method: 'Two Web Crypto SHA-256 checks + exact UTF-8 byte lengths + exact occurrence/collection field crosswalks', sources: [{ sha256: snapshot.source.responseSha256, bytesUtf8: snapshot.source.responseBytesUtf8 }, { sha256: stratigraphy.source.responseSha256, bytesUtf8: stratigraphy.source.responseBytesUtf8 }] }, snapshot, records: bundle, stratigraphy, widthMa: selectedWidth, result, scope: 'Age-interval assignment witnesses for collection-deduplicated PBDB records, accompanied by raw recorded formation labels. Formation labels do not supply within-formation sample ages; independent collection assignments do not estimate real abundance, diversity, age probability, or geological measurement error.' };
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  link.href = url; link.download = 'everone-range-evidence.json'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

widthButtons.forEach(button => button.addEventListener('click', () => { selectedWidth = Number(button.dataset.width); const result = current(); selectedBin = result.bins.findIndex(bin => bin.midpointCount === result.midpointPeak); render(); }));
$('export-evidence').addEventListener('click', exportEvidence);
$('export-evidence').disabled = true;
widthButtons.forEach(button => { button.disabled = true; });
verifySource();
