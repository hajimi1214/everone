import { analyzeCutoffs, createCutoffReport, cutoffSvg, parseMeasurement } from './engine.mjs';
import { measurement } from './data.mjs';

const form = document.querySelector('#cutoff-form');
const firstInput = document.querySelector('#first-cutoff');
const secondInput = document.querySelector('#second-cutoff');
const message = document.querySelector('#cutoff-message');
const downloadButton = document.createElement('button');
downloadButton.id = 'download-report';
downloadButton.className = 'download-button';
downloadButton.type = 'button';
downloadButton.disabled = true;
downloadButton.textContent = '保存本次计算证书 ↓';
document.querySelector('#cutoff-form .message').before(downloadButton);
const results = document.querySelector('#threshold-results');
const difference = document.querySelector('#threshold-difference');
const plot = document.querySelector('#plot');
const integrity = document.querySelector('#integrity-message');
let measured;
let applied;

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function format(value, decimals) {
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

function renderResult(result, label) {
  const crossingWord = result.status === 'interpolated-crossing' ? '括在两个实测点之间' : result.status === 'exact-recorded-point' ? '恰为一行实测值' : '本次捕获中没有向下越过';
  const elapsed = result.elapsedHours === null ? '未测得下穿' : format(result.elapsedHours, 4) + ' 小时';
  const charge = result.chargeMilliampHours === null ? '没有向内推算积分' : format(result.chargeMilliampHours, 4) + ' mAh';
  const bracket = result.bracket
    ? '<p class="result-note">夹点 #' + result.bracket.previousPointIndex + ' (' + result.bracket.previousTimeMilliseconds + ' ms, ' + format(result.bracket.previousVoltageVolts, 7) + ' V) → #' + result.bracket.nextPointIndex + ' (' + result.bracket.nextTimeMilliseconds + ' ms, ' + format(result.bracket.nextVoltageVolts, 7) + ' V)；插值比例 ' + format(result.bracket.interpolationFraction * 100, 3) + '%。</p>'
    : '';
  return '<article class="threshold-result"><span class="result-tag">' + label + ' · ' + crossingWord + '</span><h3>' + format(result.cutoffVolts, 2) + ' V</h3><div class="metrics"><div class="metric"><span>首次下穿 / RELATIVE TIME</span><strong>' + elapsed + '</strong></div><div class="metric"><span>累计放电 / CURRENT INTEGRAL</span><strong>' + charge + '</strong></div></div>' + bracket + '</article>';
}

function updateLimits() {
  if (!measured) return;
  const lower = measured.coverage.minimumVoltage;
  const upper = measured.coverage.maximumVoltage;
  for (const control of [firstInput, secondInput]) {
    control.min = String(lower);
    control.max = String(upper);
    const value = control.value === '' ? NaN : Number(control.value);
    const valid = Number.isFinite(value) && value >= lower && value <= upper;
    control.setAttribute('aria-invalid', String(!valid));
    control.setCustomValidity(valid ? '' : '阈值必须落在这次测量实际覆盖的 ' + format(lower, 4) + '–' + format(upper, 4) + ' V 内。');
    control.nextElementSibling.nextElementSibling.textContent = '本次测量实际范围：' + format(lower, 4) + '–' + format(upper, 4) + ' V；范围之外不外推。';
  }
}

async function boot() {
  try {
    const response = await fetch('./measurement.tsv', { credentials: 'omit', cache: 'no-store' });
    if (!response.ok) throw new Error('本页附带的已授权数据文件没有完整载入 (' + response.status + ')。');
    const bytes = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (fingerprint !== measurement.sha256) throw new Error('本页实测摘录的 SHA-256 不匹配，已停止计算。');
    const text = new TextDecoder().decode(bytes);
    measured = parseMeasurement(text);
    integrity.textContent = '已核对授权摘录 SHA-256 ' + fingerprint + '，与发布原始记录 MD5 ' + measurement.md5 + ' 一致；实测 ' + measured.coverage.pointCount + ' 点 · ' + measurement.temperatureCelsius + '°C · 间隔从 ' + measured.coverage.minimumGapMilliseconds + ' ms 到 ' + measured.coverage.maximumGapMilliseconds / 1000 + ' s，' + measured.coverage.irregularGapCount + ' 个间隔不恰为 1 s。按实际 millisecond 时间戳积分；仅此一次测量。';
    updateLimits();
    apply();
  } catch (error) {
    form.querySelectorAll('input,button').forEach((control) => { control.disabled = true; });
    integrity.textContent = error.message + ' 没有显示先前计算或编造数值。';
    message.className = 'message error';
    message.textContent = error.message;
  }
}

function apply() {
  try {
    updateLimits();
    if (!firstInput.reportValidity() || !secondInput.reportValidity()) return;
    const analysis = analyzeCutoffs(measured, { firstVolts: Number(firstInput.value), secondVolts: Number(secondInput.value) });
    const rendered = cutoffSvg(measured, analysis);
    applied = { inputs: { firstVolts: Number(firstInput.value), secondVolts: Number(secondInput.value) }, analysis, svg: rendered };
    downloadButton.disabled = false;
    const svgObject = new DOMParser().parseFromString(rendered, 'image/svg+xml').documentElement;
    plot.replaceChildren(document.importNode(svgObject, true));
    results.innerHTML = analysis.thresholds.map((result, index) => renderResult(result, index === 0 ? 'A' : 'B')).join('');
    if (analysis.difference) {
      difference.hidden = false;
      difference.innerHTML = '<strong>较低截止点晚 ' + format(analysis.difference.elapsedHours * 60, 1) + ' 分钟</strong><strong>多 ' + format(analysis.difference.chargeMilliampHours, 2) + ' mAh</strong><span>较低电压阈值 − 较高电压阈值；本次曲线积分差，不是产品续航。</span>';
    } else {
      difference.hidden = true;
      difference.textContent = '';
    }
    message.className = 'message';
    message.textContent = '已按实测毫秒时戳复算并核实相邻括点。图中没有记录阈值的向外外推。';
  } catch (error) {
    message.className = 'message error';
    message.textContent = error.message + ' 上次完整结果与图仍保留。';
  }
}

form.addEventListener('submit', (event) => { event.preventDefault(); apply(); });
form.addEventListener('input', (event) => {
  if (event.target.type !== 'number') return;
  const current = applied;
  const dirty = !current || Number(firstInput.value) !== current.inputs.firstVolts || Number(secondInput.value) !== current.inputs.secondVolts;
  updateLimits();
  if (dirty) {
    downloadButton.disabled = true;
    message.className = 'message';
    message.textContent = '阈值有未应用更改；上次完整图和结果保持不变。选择“从真实时戳重算”后才更新。';
  } else downloadButton.disabled = false;
});

downloadButton.addEventListener('click', () => {
  if (!applied) return;
  const certificate = createCutoffReport(measurement, measured, applied.analysis, applied.inputs, applied.svg);
  const url = URL.createObjectURL(new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cutoff-' + applied.inputs.firstVolts.toFixed(2).replace('.', '_') + 'V-to-' + applied.inputs.secondVolts.toFixed(2).replace('.', '_') + 'V.json';
  link.click();
  URL.revokeObjectURL(url);
});

boot();
