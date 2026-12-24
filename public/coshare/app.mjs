import { analyzeNetwork } from './engine.mjs';

const example = { durationMinutes: 12, source: 'entrance', target: 'platform', nodes: [{ id: 'entrance', label: '入口', x: 9, y: 50 }, { id: 'stairs', label: '楼梯', x: 51, y: 23 }, { id: 'lift', label: '电梯', x: 51, y: 77 }, { id: 'platform', label: '站台', x: 91, y: 50 }], edges: [{ id: 'entry-stairs', from: 'entrance', to: 'stairs', upMinutes: 6 }, { id: 'stairs-platform', from: 'stairs', to: 'platform', upMinutes: 6 }, { id: 'entry-lift', from: 'entrance', to: 'lift', upMinutes: 6 }, { id: 'lift-platform', from: 'lift', to: 'platform', upMinutes: 6 }] };
const form = document.querySelector('#scenario-form');
const input = document.querySelector('#scenario-json');
const message = document.querySelector('#form-message');
const download = document.querySelector('#download-result');
const diagram = document.querySelector('#network-diagram');
const rangeLine = document.querySelector('#range-line');
const rangeSvg = document.querySelector('#range-svg');
const witnesses = document.querySelector('#witness-grid');
let latest = null;

function safe(value) { return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]); }
function point(node) { return { x: 32 + node.x * 6.96, y: 28 + node.y * 2.24 }; }

function showNetwork(scenario) {
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  let edges = '';
  for (const edge of scenario.edges) {
    const from = point(nodes.get(edge.from)); const to = point(nodes.get(edge.to));
    const x = (from.x + to.x) / 2; const y = (from.y + to.y) / 2 - 9;
    edges += '<g class="network-edge"><path d="M ' + from.x + ' ' + from.y + ' L ' + to.x + ' ' + to.y + '" marker-end="url(#route-arrow)"/><rect x="' + (x - 43) + '" y="' + (y - 13) + '" width="86" height="22" rx="3"/><text x="' + x + '" y="' + (y + 2) + '" text-anchor="middle">' + safe(edge.id) + ' · ' + edge.upMinutes + '′</text></g>';
  }
  let circles = '';
  for (const node of scenario.nodes) {
    const { x, y } = point(node);
    const kind = node.id === scenario.source || node.id === scenario.target ? 'endpoint-node' : 'intermediate-node';
    circles += '<g class="' + kind + '"><circle cx="' + x + '" cy="' + y + '" r="19"/><text x="' + x + '" y="' + (y + 4) + '" text-anchor="middle">' + safe(node.label) + '</text></g>';
  }
  diagram.innerHTML = '<svg viewBox="0 0 760 280" role="img" aria-label="' + safe(nodes.get(scenario.source).label) + ' 至 ' + safe(nodes.get(scenario.target).label) + '，每条边标出设备可用分钟"><defs><marker id="route-arrow" markerWidth="9" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M 0 0 L 8 4 L 0 8 z"/></marker></defs>' + edges + circles + '</svg>';
}

function showWitness(title, witness, duration) {
  let rows = '';
  for (const device of witness.devices) {
    let segments = '';
    for (const interval of device.intervals) {
      const status = interval.up ? '可用' : '停机';
      const color = interval.up ? 'piece-up' : 'piece-down';
      const width = (interval.endMinute - interval.startMinute) * 100 / duration;
      const start = interval.startMinute * 100 / duration;
      segments += '<rect x="' + start + '" y="0" width="' + width + '" height="10" fill="' + (interval.up ? '#d9aa56' : '#e4e7e0') + '"><title>' + interval.startMinute + '–' + interval.endMinute + ' 分钟：' + status + '</title></rect>';
    }
    let explanation = '';
    for (const interval of device.intervals) explanation += interval.startMinute + ' 至 ' + interval.endMinute + ' ' + (interval.up ? '可用' : '停机') + '，';
    rows += '<div class="timeline-row"><span class="timeline-name" title="' + safe(device.id) + '">' + safe(device.id) + '</span><svg class="timeline-track" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="' + safe(device.id) + '，' + device.upMinutes + ' 分钟可用。' + safe(explanation) + '">' + segments + '</svg><strong>' + device.upMinutes + '′</strong></div>';
  }
  let intervals = witness.connectedIntervals.map(({ startMinute, endMinute }) => startMinute + '–' + endMinute + '′').join(' · ');
  if (!intervals) intervals = '整个窗口都没有完整路径';
  const seal = witness.connectedMinutes === 0 ? '断续相对照' : witness.connectedMinutes === duration ? '连续可达见证' : '逐段排程';
  return '<article class="witness-card"><div class="witness-card-head"><div><span>' + title + '</span><strong>' + witness.connectedMinutes + ' <small>/ ' + duration + ' 分钟可达</small></strong></div><span class="witness-seal">' + seal + '</span></div><div class="axis-label"><span>0</span><span>' + duration + ' min · 所有行共用同一时间轴</span></div><div class="timeline-list">' + rows + '</div><div class="connectivity-note"><span>端点确实可达</span><strong>' + safe(intervals) + '</strong></div></article>';
}

function display(analysis) {
  latest = analysis;
  showNetwork(analysis.scenario);
  const result = analysis.result;
  document.querySelector('#range-end').textContent = result.durationMinutes + ' 分钟';
  document.querySelector('#minimum-value').textContent = result.minimumReachableMinutes + '′';
  document.querySelector('#maximum-value').textContent = result.maximumReachableMinutes + '′';
  document.querySelector('#bound-explanation').textContent = result.durationMinutes + ' 分钟里，各设备总可用时长精确固定；未知时序让端点可达总时长处在这两个可实际复现的边界之间。';
  rangeSvg.innerHTML = '<line x1="0" y1="6" x2="1000" y2="6" stroke="#d1d7cd" stroke-width="2"/><line x1="' + (result.minimumPercent * 10) + '" y1="6" x2="' + (result.maximumPercent * 10) + '" y2="6" stroke="#315f52" stroke-width="2"/><circle cx="' + (result.minimumPercent * 10) + '" cy="6" r="5" fill="#315f52"/><circle cx="' + (result.maximumPercent * 10) + '" cy="6" r="5" fill="#9a694b"/>';
  rangeLine.setAttribute('aria-label', '观察 ' + result.durationMinutes + ' 分钟；最低可达 ' + result.minimumReachableMinutes + ' 分钟，最高可达 ' + result.maximumReachableMinutes + ' 分钟。');
  witnesses.innerHTML = showWitness('A / 让可达时段最少', analysis.witnesses.minimum, result.durationMinutes) + showWitness('B / 让可达时段最多', analysis.witnesses.maximum, result.durationMinutes);
  download.disabled = false;
}

function calculate() {
  try {
    display(analyzeNetwork(JSON.parse(input.value)));
    message.className = 'form-message message-ok';
    message.textContent = '两份排程已复算：各设备总可用分钟一致，分别精确达到两个边界。';
  } catch (error) {
    message.className = 'form-message message-error';
    message.textContent = (error instanceof SyntaxError ? 'JSON 格式无效。' : error.message) + ' 原有分析与见证保持不变。';
  }
}

input.value = JSON.stringify(example, null, 2);
display(analyzeNetwork(example));
form.addEventListener('submit', (event) => { event.preventDefault(); calculate(); });
document.querySelector('#reset-scenario').addEventListener('click', () => { input.value = JSON.stringify(example, null, 2); calculate(); });
download.addEventListener('click', () => {
  if (!latest) return;
  const output = new Blob([JSON.stringify({ work: '同开 / Co-Available', method: 'exact integer max-flow and minimum downtime path', ...latest }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(output); const link = document.createElement('a'); link.href = url; link.download = 'coavailable-bound-witnesses.json'; link.click(); URL.revokeObjectURL(url);
});
