import manifest from './data.json' with { type: 'json' };

const NS = 'http://www.w3.org/2000/svg';
const $ = id => document.getElementById(id);
let study = null;
let selectedCycle = 10;
let selectedLevel = null;
let worker = null;

function format(value, digits = 3) { return Number.isFinite(value) ? value.toFixed(digits) : '—'; }
function signed(value, digits = 6) { return Number.isFinite(value) ? (value > 0 ? '+' : '') + value.toFixed(digits) : '—'; }
function currentProfile() { return study.profiles.find(profile => profile.cycle === selectedCycle); }
function node(tag, attributes = {}, parent = null) {
  const element = document.createElementNS(NS, tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, String(value)));
  if (parent) parent.append(element);
  return element;
}
function svgText(parent, x, y, className, value, anchor) {
  const element = node('text', { x, y, class: className, ...(anchor ? { 'text-anchor': anchor } : {}) }, parent);
  element.textContent = value;
  return element;
}
function setError(message) {
  $('workspace').hidden = true;
  $('source-status').dataset.state = 'error';
  $('source-status').textContent = '本机校验失败；没有显示未经核验的数据：' + message;
  document.querySelectorAll('[data-cycle]').forEach(button => { button.disabled = true; });
}
function bySelectedLevel(profile) {
  if (!Number.isSafeInteger(selectedLevel) || selectedLevel < 0 || selectedLevel >= profile.levels.length) selectedLevel = profile.levels.find(level => level.deep && level.adjustedQC1)?.index ?? 0;
  return profile.levels[selectedLevel];
}

function addLine(host, points, className) {
  let commands = '';
  let open = false;
  points.forEach(point => {
    if (!point) { open = false; return; }
    commands += (open ? 'L' : 'M') + point.x.toFixed(2) + ',' + point.y.toFixed(2) + ' ';
    open = true;
  });
  if (commands) node('path', { d: commands, class: className }, host);
}

function renderChart(profile, selected) {
  const svg = $('profile-chart');
  svg.replaceChildren();
  const bounds = { left: 74, right: 930, top: 23, bottom: 365 };
  const qualified = study.profiles.flatMap(entry => entry.levels.flatMap(level => {
    const output = [];
    if (level.psal !== null) output.push(level.psal);
    if (level.psalAdjusted !== null) output.push(level.psalAdjusted);
    return output;
  }));
  const pressures = study.profiles.flatMap(entry => entry.levels.flatMap(level => [level.pressure, level.pressureAdjusted].filter(Number.isFinite)));
  const rawLow = Math.min(...qualified);
  const rawHigh = Math.max(...qualified);
  const pad = Math.max(0.025, (rawHigh - rawLow) * 0.06);
  const minimumSalinity = rawLow - pad;
  const maximumSalinity = rawHigh + pad;
  const maximumPressure = Math.max(2000, ...pressures) * 1.04;
  const plotWidth = bounds.right - bounds.left;
  const plotHeight = bounds.bottom - bounds.top;
  const xAt = value => bounds.left + (value - minimumSalinity) / (maximumSalinity - minimumSalinity) * plotWidth;
  const yAt = value => bounds.top + value / maximumPressure * plotHeight;
  svg.setAttribute('aria-label', 'cycle ' + String(profile.cycle).padStart(3, '0') + ' salinity profile: unadjusted values at PRES and delayed-mode adjusted values at PRES_ADJUSTED; click a level for its source fields.');
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = minimumSalinity + (maximumSalinity - minimumSalinity) * tick / 4;
    const x = xAt(value);
    node('line', { x1: x, x2: x, y1: bounds.top, y2: bounds.bottom, class: tick === 0 ? 'plot-axis' : 'plot-grid' }, svg);
    svgText(svg, x, bounds.bottom + 19, 'plot-tick', value.toFixed(3), 'middle');
  }
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = maximumPressure * tick / 4;
    const y = yAt(value);
    node('line', { x1: bounds.left, x2: bounds.right, y1: y, y2: y, class: tick === 0 ? 'plot-axis' : 'plot-grid' }, svg);
    svgText(svg, bounds.left - 9, y + 3, 'plot-tick', String(Math.round(value)), 'end');
  }
  svgText(svg, (bounds.left + bounds.right) / 2, 409, 'plot-note', 'Practical salinity (PSU) · reported field values', 'middle');
  const axisLabel = svgText(svg, 14, 8, 'plot-note', 'PRES / PRES_ADJUSTED (dbar) · pressure increases downward', 'start');
  axisLabel.setAttribute('dominant-baseline', 'hanging');

  const rawPoints = profile.levels.map(level => level.psal !== null && level.pressure !== null ? { x: xAt(level.psal), y: yAt(level.pressure) } : null);
  const adjustedPoints = profile.levels.map(level => level.adjustedQC1 && level.psalAdjusted !== null && level.pressureAdjusted !== null ? { x: xAt(level.psalAdjusted), y: yAt(level.pressureAdjusted) } : null);
  addLine(svg, rawPoints, 'raw-line');
  addLine(svg, adjustedPoints, 'adjusted-line');
  profile.levels.forEach(level => {
    if (level.psal !== null && level.pressure !== null) {
      const point = node('circle', { cx: xAt(level.psal), cy: yAt(level.pressure), r: level.index === selected.index ? 5 : 2.6, class: 'raw-point clickable-point', role: 'button', tabindex: 0, 'aria-label': 'Raw PSAL at original pressure, level ' + level.index }, svg);
      point.addEventListener('click', () => selectLevel(level.index));
      point.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectLevel(level.index); } });
    }
    if (level.psalAdjusted !== null && level.pressureAdjusted !== null && level.psalAdjustedQC === '4') {
      const x = xAt(level.psalAdjusted); const y = yAt(level.pressureAdjusted);
      const point = node('path', { d: 'M' + (x - 4) + ' ' + (y - 4) + 'L' + (x + 4) + ' ' + (y + 4) + 'M' + (x - 4) + ' ' + (y + 4) + 'L' + (x + 4) + ' ' + (y - 4), class: 'bad-point clickable-point', role: 'button', tabindex: 0, 'aria-label': 'Adjusted value flagged QC 4; select level ' + level.index }, svg);
      point.addEventListener('click', () => selectLevel(level.index));
      point.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectLevel(level.index); } });
    } else if (level.adjustedQC1 && level.psalAdjusted !== null && level.pressureAdjusted !== null) {
      const point = node('circle', { cx: xAt(level.psalAdjusted), cy: yAt(level.pressureAdjusted), r: level.index === selected.index ? 5 : 2.6, class: 'adjusted-point clickable-point', role: 'button', tabindex: 0, 'aria-label': 'Adjusted PSAL with QC 1 at adjusted pressure, level ' + level.index }, svg);
      point.addEventListener('click', () => selectLevel(level.index));
      point.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectLevel(level.index); } });
    }
  });
  if (selected.pressure !== null) node('line', { x1: bounds.left, x2: bounds.right, y1: yAt(selected.pressure), y2: yAt(selected.pressure), class: 'selection-line' }, svg);
}

function renderDetails(profile, selected) {
  const qualifiers = [
    'level ' + (selected.index + 1) + ' / ' + profile.levelCount,
    'PRES ' + format(selected.pressure, 2) + ' dbar · QC ' + (selected.pressureQC || 'missing'),
    'PRES_ADJUSTED ' + format(selected.pressureAdjusted, 2) + ' dbar · QC ' + (selected.pressureAdjustedQC || 'missing'),
    'PSAL ' + format(selected.psal, 5) + ' · QC ' + (selected.psalQC || 'missing'),
    'PSAL_ADJUSTED ' + format(selected.psalAdjusted, 5) + ' · QC ' + (selected.psalAdjustedQC || 'missing'),
    'delta ' + signed(selected.delta, 6),
    'adjusted error ' + format(selected.adjustedError, 6)
  ];
  $('level-detail').textContent = qualifiers.join('    ·    ') + (selected.psalAdjustedQC === '4' ? '    ·    QC 4 = bad; excluded from correction summaries.' : '');
}

function renderCorrectionChart(profile, selected) {
  const svg = $('correction-chart');
  svg.replaceChildren();
  const bounds = { left: 74, right: 930, top: 22, bottom: 245 };
  const deltas = profile.levels.map(level => level.delta).filter(Number.isFinite);
  const minimum = Math.min(0, ...deltas);
  const maximum = Math.max(0, ...deltas);
  const differencePadding = Math.max(0.00015, (maximum - minimum) * 0.1);
  const minDelta = minimum - differencePadding;
  const maxDelta = maximum + differencePadding;
  const pressures = profile.levels.flatMap(level => [level.pressure, level.pressureAdjusted].filter(Number.isFinite));
  const maxPressure = Math.max(2000, ...pressures) * 1.04;
  const xAt = value => bounds.left + (value - minDelta) / (maxDelta - minDelta || 1) * (bounds.right - bounds.left);
  const yAt = value => bounds.top + value / maxPressure * (bounds.bottom - bounds.top);
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = minDelta + (maxDelta - minDelta) * tick / 4;
    const x = xAt(value);
    node('line', { x1: x, x2: x, y1: bounds.top, y2: bounds.bottom, class: Math.abs(value) < (maxDelta - minDelta) / 12 ? 'zero-line' : 'plot-grid' }, svg);
    svgText(svg, x, bounds.bottom + 18, 'plot-tick', value.toFixed(5), 'middle');
  }
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = maxPressure * tick / 4;
    const y = yAt(value);
    node('line', { x1: bounds.left, x2: bounds.right, y1: y, y2: y, class: 'plot-grid' }, svg);
    svgText(svg, bounds.left - 9, y + 3, 'plot-tick', String(Math.round(value)), 'end');
  }
  svgText(svg, (bounds.left + bounds.right) / 2, 280, 'plot-note', 'Δ = PSAL_ADJUSTED − PSAL (PSU) · zero is explicitly shown', 'middle');
  profile.levels.forEach(level => {
    if (level.delta === null || level.pressureAdjusted === null) return;
    const x = xAt(level.delta);
    const y = yAt(level.pressureAdjusted);
    const current = level.index === selected.index;
    const state = level.psalAdjustedQC === '4' ? 'bad-point' : level.psalAdjustedQC === '1' ? 'adjusted-point' : 'other-point';
    const point = level.psalAdjustedQC === '4'
      ? node('path', { d: 'M' + (x - (current ? 4.5 : 3.5)) + ' ' + (y - (current ? 4.5 : 3.5)) + 'L' + (x + (current ? 4.5 : 3.5)) + ' ' + (y + (current ? 4.5 : 3.5)) + 'M' + (x - (current ? 4.5 : 3.5)) + ' ' + (y + (current ? 4.5 : 3.5)) + 'L' + (x + (current ? 4.5 : 3.5)) + ' ' + (y - (current ? 4.5 : 3.5)), class: state + ' clickable-point', role: 'button', tabindex: 0, 'aria-label': 'Level ' + (level.index + 1) + ', quality flag ' + level.psalAdjustedQC + ', salinity adjustment ' + level.delta + ' practical salinity units.' }, svg)
      : node('circle', { cx: x, cy: y, r: current ? 5 : 3, class: state + ' clickable-point', role: 'button', tabindex: 0, 'aria-label': 'Level ' + (level.index + 1) + ', quality flag ' + level.psalAdjustedQC + ', salinity adjustment ' + level.delta + ' practical salinity units.' }, svg);
    point.addEventListener('click', () => selectLevel(level.index));
    point.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectLevel(level.index); } });
  });
  const adjustment = profile.medianAdjustment === null ? '该 profile 没有进入已定义汇总口径的 QC=1 深层样本。' : '本 cycle 自身深于 ' + profile.deepPressureDbar + ' dbar、QC=1 的 ' + profile.eligibleCount + ' 层中位 Δ 为 ' + signed(profile.medianAdjustment) + ' PSU。';
  $('correction-note').textContent = adjustment + ' QC 4 仅按档案标为 bad；此处红叉用于保留拒绝事实，不等于可采用的修正。';
}

function renderSummary() {
  const profile = currentProfile();
  const selected = bySelectedLevel(profile);
  $('data-mode').textContent = 'profile ' + profile.mode + ' / PSAL ' + profile.salinityMode + ' (' + profile.salinityModeSource + ')';
  $('deep-count').textContent = String(profile.deepLevelCount);
  $('good-count').textContent = String(profile.eligibleCount);
  $('profile-date').textContent = profile.dateUtc ? profile.dateUtc.slice(0, 10) : '—';
  $('profile-identity').textContent = profile.dateUtc + ' UTC · ' + format(profile.position.latitude, 4) + '° latitude · ' + format(profile.position.longitude, 4) + '° longitude · ' + profile.levelCount + ' level records';
  $('plot-description').textContent = '同一条 level index 的 PSAL/PRES 与 PSAL_ADJUSTED/PRES_ADJUSTED 成对显示；调整字段只在 QC=1 时连线。红叉是原档 QC=4，不进入深于 600 dbar 的 QC=1 中位数。';
  $('filter-rule').textContent = '规则：PRES ≥ 600 dbar，profile DATA_MODE = D（Core-Argo 文件没有逐参数 PARAMETER_DATA_MODE），并且 PSAL_ADJUSTED_QC = 1；调整差按记录内各自层位计算。';
  const profiles = study.profiles;
  const activeProfile = profiles.find(item => item.cycle === selectedCycle);
  const root = $('summary');
  root.replaceChildren();
  profiles.forEach((entry, index) => {
    const card = document.createElement('article');
    card.className = 'metric' + (entry.cycle === selectedCycle ? ' current-row' : '') + (entry.eligibleCount === 0 ? ' warn' : '');
    const title = document.createElement('h4');
    title.textContent = 'cycle ' + String(entry.cycle).padStart(3, '0') + (entry.cycle === selectedCycle ? ' · 当前' : '');
    const method = document.createElement('p');
    method.className = 'rule';
    method.textContent = entry.dateUtc + ' · D / PSAL D · ' + entry.eligibleCount + ' eligible levels';
    const definitions = document.createElement('dl');
    const rows = [['QC=1 深水层', String(entry.eligibleCount)], ['median(调整−PSAL)', signed(entry.medianAdjustment)], ['median(ADJUSTED_ERROR)', format(entry.medianAdjustedError, 3)], ['QC4 深水层', String(entry.adjustedSalinityQCCounts['4'] ?? 0)]];
    rows.forEach(([label, value]) => { const term = document.createElement('dt'); term.textContent = label; const detail = document.createElement('dd'); detail.textContent = value; definitions.append(term, detail); });
    card.append(title, method, definitions);
    root.append(card);
  });
  const table = $('summary-table');
  table.replaceChildren();
  study.summaries.forEach((summary, index) => {
    const row = document.createElement('tr');
    if (summary.cycle === selectedCycle) row.className = 'current-row';
    const values = [String(summary.cycle).padStart(3, '0'), String(summary.eligibleCount), signed(summary.medianAdjustment), format(summary.medianAdjustedError, 3), index === 0 ? '—' : signed(summary.changeFromPreviousCycle)];
    values.forEach(value => { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); });
    table.append(row);
  });
  const levelChoice = $('level-detail');
  levelChoice.dataset.cycle = String(activeProfile.cycle);
  renderDetails(profile, selected);
  renderChart(profile, selected);
  renderCorrectionChart(profile, selected);
}

function selectLevel(index) { selectedLevel = index; if (study) renderSummary(); }

function start() {
  worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
  const timeout = setTimeout(() => { worker?.terminate(); worker = null; setError('三份归档没有在 10 秒内全部核验和解析。'); }, 10000);
  worker.addEventListener('message', ({ data }) => {
    clearTimeout(timeout);
    if (data?.error || !data?.result) { setError(data?.error || 'profile validation returned no result.'); return; }
    study = data.result;
    if (study.sourceChecks.length !== manifest.profiles.length || study.sourceChecks.some((check, index) => !check.verified || check.sha256 !== manifest.profiles[index].sha256)) { setError('profile SHA-256 results do not match the manifest.'); return; }
    const totalBytes = study.sourceChecks.reduce((sum, check) => sum + check.bytes, 0);
    $('source-status').dataset.state = 'ok';
    $('source-status').textContent = '三份 NetCDF 本机 SHA-256 均通过 · ' + totalBytes.toLocaleString('en-US') + ' bytes · 只使用随项目归档的 profile 数据';
    $('workspace').hidden = false;
    document.querySelectorAll('[data-cycle]').forEach(button => { button.disabled = false; button.setAttribute('aria-pressed', String(Number(button.dataset.cycle) === selectedCycle)); });
    renderSummary();
  }, { once: true });
  worker.addEventListener('error', event => { clearTimeout(timeout); setError(event.message || '本地解析模块无法运行。'); }, { once: true });
  worker.postMessage({ type: 'LOAD_PROFILES', id: 1 });
}

document.querySelectorAll('[data-cycle]').forEach(button => button.addEventListener('click', () => {
  selectedCycle = Number(button.dataset.cycle);
  selectedLevel = null;
  document.querySelectorAll('[data-cycle]').forEach(candidate => candidate.setAttribute('aria-pressed', String(candidate === button)));
  renderSummary();
}));

start();
