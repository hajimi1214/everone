import manifest from './data.json' with { type: 'json' };
import { compareScales, formatLeapRows, parseLeapSeconds } from './engine.mjs';
const $ = id => document.getElementById(id);
let entries = null;
async function sha256(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join(''); }
function setRange(start, end) { $('start').value = start; $('end').value = end; compare(); }
function compare() {
  try {
    const result = compareScales(entries, $('start').value, $('end').value);
    $('posix').textContent = result.posixSeconds.toFixed(0);
    $('leaps').textContent = result.leapSeconds > 0 ? '+' + result.leapSeconds : String(result.leapSeconds);
    $('tai').textContent = result.taiSeconds.toFixed(0);
    $('offset').textContent = result.endOffset + ' s';
    $('interpretation').textContent = result.leapSeconds ? '这段边界在 JS / POSIX 中显示 ' + result.posixSeconds.toFixed(0) + ' 秒，但 TAI 线性计数多走了 ' + result.leapSeconds + ' 秒。跨过的不是一个“格式错误”，而是 UTC 标签里真实存在的闰秒接缝。' : '这段边界没有跨过已归档的闰秒，因此两种秒数一致；这不证明所有 UTC 日都固定为 86,400 秒。';
    $('crossed-list').replaceChildren();
    if (!result.crossed.length) { const p = document.createElement('p'); p.textContent = '没有跨过已归档的闰秒。'; $('crossed-list').append(p); } else result.crossed.forEach(entry => { const p = document.createElement('p'); p.textContent = entry.leapLabel + ' · 生效后 TAI−UTC = ' + entry.offset + ' s'; $('crossed-list').append(p); });
    const timeline = $('timeline'); timeline.replaceChildren(); const startMs = Date.parse(result.startIso); const endMs = Date.parse(result.endIso); const points = [{ label: result.startIso, ms: startMs }, ...result.crossed.map(entry => ({ label: entry.leapLabel, ms: entry.effectiveMs - 1000 })), { label: result.endIso, ms: endMs }]; points.forEach((point, index) => { const p = document.createElement('div'); p.className = index === 0 || index === points.length - 1 ? 'point endpoint' : 'point seam'; p.style.left = (point.ms - startMs) / (endMs - startMs) * 100 + '%'; const label = document.createElement('span'); label.textContent = point.label; p.append(label); timeline.append(p); });
  } catch (error) { $('interpretation').textContent = error.message; }
}
function renderTable() { const table = document.createElement('table'); table.innerHTML = '<thead><tr><th>UTC 插入标签</th><th>生效日期</th><th>TAI−UTC</th></tr></thead>'; const body = document.createElement('tbody'); formatLeapRows(entries).forEach(entry => { const row = document.createElement('tr'); [entry.leapLabel, entry.effectiveUtc, entry.offset + ' s'].forEach(value => { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }); row.addEventListener('click', () => setRange(new Date(entry.effectiveMs - 2000).toISOString(), new Date(entry.effectiveMs + 2000).toISOString())); body.append(row); }); table.append(body); $('leap-table').append(table); }
async function start() { try { const response = await fetch('./leap-seconds.list', { cache: 'no-store' }); const bytes = await response.arrayBuffer(); const digest = await sha256(bytes); if (bytes.byteLength !== manifest.bytesUtf8 || digest !== manifest.sha256) throw new Error('闰秒表长度或 SHA-256 与清单不符。'); entries = parseLeapSeconds(new TextDecoder().decode(bytes)); $('source-state').dataset.state = 'ok'; $('source-state').textContent = entries.length - 1 + ' 次闰秒 · IANA 文件 SHA-256 已核验'; $('compare').disabled = false; $('workspace').hidden = false; renderTable(); compare(); } catch (error) { $('source-state').dataset.state = 'error'; $('source-state').textContent = '来源校验失败：' + error.message; } }
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => { const preset = button.dataset.preset; if (preset === 'window') setRange('2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z'); if (preset === 'era') setRange('1972-01-01T00:00:00Z', '2017-01-01T00:00:00Z'); if (preset === 'day') setRange('2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z'); }));
$('compare').addEventListener('click', compare);
start();
