const svgNamespace = 'http://www.w3.org/2000/svg';
const element = id => document.getElementById(id);
let witness = null;
let sourceCheck = null;
let visibleCount = 3;
let playback = null;

function svgNode(name, attributes = {}, text = '') {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.textContent = text;
  return node;
}

function projection(points) {
  const reference = points[0];
  const cosine = Math.cos(reference.lat * Math.PI / 180);
  const local = point => ({ x: (point.lon - reference.lon) * cosine, y: reference.lat - point.lat });
  const positions = points.map(local);
  const minX = Math.min(...positions.map(point => point.x));
  const maxX = Math.max(...positions.map(point => point.x));
  const minY = Math.min(...positions.map(point => point.y));
  const maxY = Math.max(...positions.map(point => point.y));
  const scale = Math.min(400 / Math.max(maxX - minX, 1e-9), 185 / Math.max(maxY - minY, 1e-9));
  return point => {
    const position = local(point);
    return { x: 300 + (position.x - (minX + maxX) / 2) * scale, y: 140 + (position.y - (minY + maxY) / 2) * scale };
  };
}

function drawMap(svg, records, project, incorrect) {
  svg.replaceChildren();
  svg.removeAttribute('aria-labelledby');
  svg.setAttribute('aria-label', incorrect ? '错误绝对引用，缺失节点不连线' : '正确累计引用的节点折线');
  const shown = records.slice(0, visibleCount);
  let previous = null;
  shown.forEach((record, index) => {
    if (!record) { previous = null; return; }
    const point = project(record);
    const color = incorrect ? '#a95437' : '#276c69';
    if (previous) svg.append(svgNode('line', { x1: previous.x, y1: previous.y, x2: point.x, y2: point.y, stroke: color, 'stroke-width': 5 }));
    svg.append(svgNode('circle', { cx: point.x, cy: point.y, r: 8, fill: color }));
    svg.append(svgNode('text', { x: point.x, y: point.y - 18, 'text-anchor': 'middle', 'font-size': 16, fill: 'currentColor' }, String(index + 1)));
    previous = point;
  });
  const found = shown.filter(Boolean).length;
  svg.append(svgNode('text', { x: 18, y: 280, 'font-size': 13, fill: 'currentColor' }, incorrect ? found + ' / ' + visibleCount + ' 个引用命中 · 缺失节点不作连线' : '局部经纬度等比例示意 · 不是导航地图'));
}

function appendRow(body, values, current = false) {
  const row = document.createElement('tr');
  if (current) row.dataset.active = 'true';
  for (const value of values) {
    const cell = document.createElement('td');
    cell.textContent = String(value);
    row.append(cell);
  }
  body.append(row);
}

function coordinates(point) { return point ? point.lat.toFixed(7) + ' / ' + point.lon.toFixed(7) : '未命中'; }

function renderWitness() {
  const { way, denseExample, counts } = witness;
  const project = projection(way.points);
  drawMap(element('correct-svg'), way.points, project, false);
  drawMap(element('wrong-svg'), way.absolutePoints, project, true);
  element('way-summary').textContent = 'way ' + way.id + ' · ' + (way.tags.name ?? '未命名') + ' · ' + way.refs.length + ' 个节点';
  document.querySelector('[data-field="way-tag"]').textContent = 'highway · ' + (way.tags.highway ?? '无此标签');
  element('way-id').textContent = way.id;
  element('decoded-count').textContent = counts.blobs + ' blobs · ' + counts.ways.toLocaleString() + ' ways · ' + counts.nodes.toLocaleString() + ' 条节点记录';
  element('witness-state').textContent = visibleCount + ' / ' + way.refs.length + ' 个引用已回放';
  const shownWrongHits = way.absolutePoints.slice(0, visibleCount).filter(Boolean).length;
  element('wrong-summary').textContent = '当前 ' + shownWrongHits + ' / ' + visibleCount + ' 命中；完整链：正确 ' + counts.correctHits + ' / ' + way.refs.length + '，错误 ' + counts.absoluteHits + ' / ' + way.refs.length + '。';
  element('correct-empty').hidden = true;
  element('wrong-empty').hidden = true;
  const index = visibleCount - 1;
  element('current-previous-ref').textContent = index ? way.refs[index - 1] : '0';
  element('current-delta').textContent = way.refDeltas[index];
  element('current-ref').textContent = way.refs[index];
  element('current-coordinate').textContent = coordinates(way.points[index]);
  const body = element('evidence-body');
  body.replaceChildren();
  way.refs.forEach((ref, rowIndex) => appendRow(body, [rowIndex + 1, way.refVarints[rowIndex].hex, rowIndex ? way.refs[rowIndex - 1] : '0', way.refDeltas[rowIndex], ref, coordinates(way.points[rowIndex]), way.absolutePoints[rowIndex] ? '命中' : '未命中'], rowIndex === index));
  element('blob-evidence').textContent = '源文件 Blob 帧偏移 ' + way.source.blobOffset + ' bytes；下表 hex 来自解压后 PrimitiveBlock，三个 varint 起点：' + way.refVarints.map(record => record.primitiveBlockOffset).join(' / ') + '。不是压缩文件中的直接 hex 位置。';
  const denseBody = element('dense-evidence-body');
  denseBody.replaceChildren();
  denseExample.rows.forEach((row, rowIndex) => appendRow(denseBody, [rowIndex + 1, row.idDelta, row.id, row.latDelta, row.latValue, row.lonDelta, row.lonValue, coordinates(row)]));
  const second = denseExample.rows[1];
  const wrongLat = Number(BigInt(denseExample.latOffset) + BigInt(denseExample.granularity) * BigInt(second.latDelta)) / 1e9;
  const wrongLon = Number(BigInt(denseExample.lonOffset) + BigInt(denseExample.granularity) * BigInt(second.lonDelta)) / 1e9;
  element('dense-note').textContent = '第二行累计后是 ' + coordinates(second) + '；把 delta 当绝对坐标则是 ' + wrongLat.toFixed(7) + ' / ' + wrongLon.toFixed(7) + '。三条增量流均在各自消息内从零开始。';
  element('step-range').value = String(visibleCount);
  element('step-range').max = String(way.refs.length);
  element('step-value').textContent = visibleCount + ' / ' + way.refs.length;
  element('replay-status').textContent = '第 ' + visibleCount + ' 步：' + (index ? way.refs[index - 1] : '0') + ' + (' + way.refDeltas[index] + ') = ' + way.refs[index];
  element('step-prev').disabled = visibleCount === 1;
  element('step-next').disabled = visibleCount === way.refs.length;
}

function stopPlayback() {
  clearInterval(playback);
  playback = null;
  element('play-toggle').textContent = '播放';
  element('play-toggle').setAttribute('aria-pressed', 'false');
}

function showStep(count) {
  if (!witness) return;
  visibleCount = Math.max(1, Math.min(count, witness.way.refs.length));
  renderWitness();
}

function downloadWitness() {
  if (!witness || !sourceCheck?.verified) return;
  const payload = { schemaVersion: 1, kind: 'everone-waytrace-witness', sourceCheck, visibleCount, witness };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'waytrace-' + witness.way.id + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fail(message) {
  witness = null;
  stopPlayback();
  element('workspace').hidden = true;
  element('source-state').textContent = message;
  element('source-status').dataset.state = 'error';
  element('error-message').hidden = false;
  element('error-message').textContent = '未显示解码结果：' + message;
  element('progress-label').textContent = '读取或解码失败';
  element('progress-value').textContent = '失败';
  element('load-progress').value = 0;
  element('export-json').disabled = true;
}

element('step-range').addEventListener('input', event => { stopPlayback(); showStep(Number(event.target.value)); });
element('step-prev').addEventListener('click', () => { stopPlayback(); showStep(visibleCount - 1); });
element('step-next').addEventListener('click', () => { stopPlayback(); showStep(visibleCount + 1); });
element('replay-reset').addEventListener('click', () => { stopPlayback(); showStep(1); });
element('play-toggle').addEventListener('click', () => {
  if (playback) { stopPlayback(); return; }
  if (!witness) return;
  showStep(1);
  element('play-toggle').textContent = '暂停';
  element('play-toggle').setAttribute('aria-pressed', 'true');
  playback = setInterval(() => {
    showStep(visibleCount + 1);
    if (visibleCount === witness.way.refs.length) stopPlayback();
  }, 1100);
});
element('export-json').addEventListener('click', downloadWitness);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlayback(); });

try {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  worker.addEventListener('error', event => { fail(event.message || '浏览器无法启动 PBF 解析 Worker。'); worker.terminate(); });
  worker.addEventListener('message', ({ data }) => {
    if (data.stage) {
      element('source-state').textContent = data.stage;
      element('progress-label').textContent = data.stage;
      element('progress-value').textContent = '处理中';
      element('load-progress').removeAttribute('value');
    }
    if (data.error) { fail(data.error); worker.terminate(); }
    if (data.result) {
      try {
        witness = data.result;
        sourceCheck = data.sourceCheck;
        if (!sourceCheck?.verified || witness.counts.correctHits !== witness.way.refs.length) throw new Error('选定 way 的节点证据不完整。');
        renderWitness();
        element('workspace').hidden = false;
        element('source-status').dataset.state = 'ok';
        element('source-state').textContent = '原始字节 SHA-256 已核验 · 选定 way 解码完成';
        element('progress-label').textContent = '归档核验与解码已完成';
        element('progress-value').textContent = '100%';
        element('load-progress').value = 100;
        document.querySelectorAll('#step-chain li').forEach(node => { node.dataset.state = 'done'; });
        ['step-range', 'play-toggle', 'replay-reset', 'export-json'].forEach(id => { element(id).disabled = false; });
      } catch (error) { fail(error.message); }
      worker.terminate();
    }
  });
  worker.postMessage({ type: 'LOAD_WAY' });
} catch (error) { fail(error.message); }
