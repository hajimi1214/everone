import manifest from './data.json' with { type: 'json' };
import { compareScales, formatLeapRows, parseLeapSeconds } from './engine.mjs';
const $ = id => document.getElementById(id);
let entries = null;
async function sha256(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join(''); }
function formatSeconds(value) { return Number(value.toFixed(3)).toString(); }
function clearResult(message = '输入已修改，尚未应用。', state = 'pending') { ['posix', 'leaps', 'tai', 'offset'].forEach(id => { $(id).textContent = '—'; }); $('interpretation').dataset.state = state; $('interpretation').textContent = message; $('crossed-list').replaceChildren(); $('timeline').replaceChildren(); }
function setRange(start, end) { $('start').value = start; $('end').value = end; compare(); }
function compare() {
  try {
    const result = compareScales(entries, $('start').value, $('end').value);
    $('posix').textContent = formatSeconds(result.posixSeconds);
    $('leaps').textContent = result.leapSeconds > 0 ? '+' + formatSeconds(result.leapSeconds) : formatSeconds(result.leapSeconds);
    $('tai').textContent = formatSeconds(result.taiSeconds);
    $('offset').textContent = result.endOffset + ' s';
    $('interpretation').dataset.state = 'ok';
    $('interpretation').textContent = result.leapSeconds ? '这段边界在 JS / POSIX 中显示 ' + formatSeconds(result.posixSeconds) + ' 秒，但 TAI 线性计数多走了 ' + formatSeconds(result.leapSeconds) + ' 秒。跨过的不是一个“格式错误”，而是 UTC 标签里真实存在的闰秒接缝。' : '这段边界没有跨过已归档的闰秒，因此两种秒数一致；这不证明所有 UTC 日都固定为 86,400 秒。';
    $('crossed-list').replaceChildren();
    if (!result.crossed.length) { const p = document.createElement('p'); p.textContent = '没有跨过已归档的闰秒。'; $('crossed-list').append(p); } else result.crossed.forEach(entry => { const p = document.createElement('p'); p.textContent = entry.leapLabel + ' · 生效后 TAI−UTC = ' + entry.offset + ' s'; $('crossed-list').append(p); });
    const timeline = $('timeline'); timeline.replaceChildren(); const totalTaiSeconds = result.taiSeconds; const points = [{ className: 'point endpoint', left: 0, label: 'TAI elapsed 0/' + formatSeconds(totalTaiSeconds) + ' s · ' + result.startIso }, ...result.crossed.map((entry, index) => { const seamStart = (entry.effectiveMs - result.startMs) / 1000 + index; return { className: 'point seam', left: seamStart / totalTaiSeconds * 100, width: 1 / totalTaiSeconds * 100, label: entry.leapLabel + ' · TAI elapsed ' + formatSeconds(seamStart) + '/' + formatSeconds(totalTaiSeconds) + ' → ' + formatSeconds(seamStart + 1) + '/' + formatSeconds(totalTaiSeconds) + ' s' }; }), { className: 'point endpoint', left: 100, label: 'TAI elapsed ' + formatSeconds(totalTaiSeconds) + '/' + formatSeconds(totalTaiSeconds) + ' s · ' + result.endIso }]; points.forEach(point => { const p = document.createElement('div'); p.className = point.className; p.style.left = point.left + '%'; if (point.width !== undefined) p.style.width = point.width + '%'; const label = document.createElement('span'); label.textContent = point.label; p.append(label); timeline.append(p); });
  } catch (error) { clearResult('未应用：' + error.message, 'error'); }
}
function renderTable() { const table = document.createElement('table'); table.innerHTML = '<thead><tr><th>UTC 插入标签</th><th>生效日期</th><th>TAI−UTC</th></tr></thead>'; const body = document.createElement('tbody'); formatLeapRows(entries).forEach(entry => { const row = document.createElement('tr'); const labelCell = document.createElement('td'); const action = document.createElement('button'); action.type = 'button'; action.className = 'leap-row-action'; action.textContent = entry.leapLabel; action.addEventListener('click', () => setRange(new Date(entry.effectiveMs - 2000).toISOString(), new Date(entry.effectiveMs + 2000).toISOString())); labelCell.append(action); row.append(labelCell); [entry.effectiveUtc, entry.offset + ' s'].forEach(value => { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }); body.append(row); }); table.append(body); $('leap-table').append(table); }
async function start() { try { const response = await fetch('./leap-seconds.list', { cache: 'no-store' }); const bytes = await response.arrayBuffer(); const digest = await sha256(bytes); if (bytes.byteLength !== manifest.bytesUtf8 || digest !== manifest.sha256) throw new Error('闰秒表长度或 SHA-256 与清单不符。'); entries = parseLeapSeconds(new TextDecoder().decode(bytes)); $('source-state').dataset.state = 'ok'; $('source-state').textContent = entries.length - 1 + ' 次闰秒 · IANA 文件 SHA-256 已核验'; $('compare').disabled = false; $('workspace').hidden = false; renderTable(); compare(); } catch (error) { $('source-state').dataset.state = 'error'; $('source-state').textContent = '来源校验失败：' + error.message; } }
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => { const preset = button.dataset.preset; if (preset === 'window') setRange('2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z'); if (preset === 'era') setRange('1972-01-01T00:00:00Z', '2017-01-01T00:00:00Z'); if (preset === 'day') setRange('2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z'); }));
['start', 'end'].forEach(id => $(id).addEventListener('input', () => clearResult()));
$('compare').addEventListener('click', compare);
start();
