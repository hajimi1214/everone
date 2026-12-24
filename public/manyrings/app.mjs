import { dataset } from './data.mjs';
import { inspectYear, validateDataset } from './engine.mjs';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const result = inspectYear(dataset);
let selectedId = 'GRS361';
let order = 'percent';
const labels = {
  pairCount: document.querySelector('#pair-count'),
  decreasedCount: document.querySelector('#decreased-count'),
  increasedCount: document.querySelector('#increased-count'),
  unchangedCount: document.querySelector('#unchanged-count'),
  rawMeanChange: document.querySelector('#raw-mean-change'),
  sampleMedianChange: document.querySelector('#sample-median-change'),
  indexChange: document.querySelector('#index-change')
};

function assertInterface() {
  for (const [id, element] of Object.entries(labels)) {
    if (!element) throw new Error(`缺少实验结果显示项：${id}`);
  }
  for (const selector of ['#summary-lede', '#chart-status', '#map-status', '#sample-map', '#chronology-chart', '#series-table-body']) {
    if (!document.querySelector(selector)) throw new Error(`作品页面缺少必要区域：${selector}`);
  }
}

function createSvgElement(name, attributes = {}, textContent) {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (textContent !== undefined) element.textContent = textContent;
  return element;
}

function formatNumber(value, maximumFractionDigits = 2) {
  if (value === null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits }).format(value);
}

function formatChange(value, maximumFractionDigits = 2) {
  if (value === null || !Number.isFinite(value)) return '不可计算';
  const signed = formatNumber(Math.abs(value), maximumFractionDigits);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${signed}%`;
}

function scaleLinear(value, minimum, maximum, start, end) {
  const range = maximum - minimum;
  return range === 0 ? (start + end) / 2 : start + ((value - minimum) / range) * (end - start);
}

function appendAxis(svg, minimum, maximum, ticks, startX, endX, baselineY, formatTick = (value) => formatNumber(value, 1)) {
  svg.append(createSvgElement('line', { x1: startX, x2: endX, y1: baselineY, y2: baselineY, class: 'axis-line' }));
  for (const value of ticks) {
    const x = scaleLinear(value, minimum, maximum, startX, endX);
    svg.append(createSvgElement('line', { x1: x, x2: x, y1: baselineY, y2: baselineY + 6, class: 'axis-line' }));
    svg.append(createSvgElement('text', { x, y: baselineY + 22, 'text-anchor': 'middle', class: 'axis-label' }, formatTick(value)));
  }
}

function renderReadout() {
  validateDataset(dataset);
  const { raw, chronology } = result;
  labels.pairCount.textContent = String(result.pairCount);
  labels.decreasedCount.textContent = String(result.decreasedCount);
  labels.increasedCount.textContent = String(result.increasedCount);
  labels.unchangedCount.textContent = String(result.unchangedCount);
  labels.rawMeanChange.textContent = formatChange(raw.meanRelativeChangePercent);
  labels.sampleMedianChange.textContent = formatChange(raw.medianPercentChange);
  labels.indexChange.textContent = formatChange(chronology.relativeChangePercent);
  document.querySelector('#summary-lede').textContent = `标准化年表向上 ${formatChange(chronology.relativeChangePercent)}；与之对应的 ${result.pairCount} 条原始测量中，${result.decreasedCount} 条变窄、${result.increasedCount} 条变宽。`;
  document.querySelector('#chart-status').textContent = `同一 26 条样芯配对：平均原始宽度 ${formatNumber(raw.beforeMeanMm, 3)} → ${formatNumber(raw.afterMeanMm, 3)} mm；比例中位数 ${formatChange(raw.medianPercentChange)}。`;
}

function renderChronology() {
  const svg = document.querySelector('#chronology-chart');
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 1100 210');
  const { chronology } = result;
  const entries = [chronology.before, chronology.after];
  const minimum = Math.floor((Math.min(...entries.map((entry) => entry.index)) - 0.02) * 100) / 100;
  const maximum = Math.ceil((Math.max(...entries.map((entry) => entry.index)) + 0.02) * 100) / 100;
  const ticks = Array.from({ length: Math.ceil((maximum - minimum) / 0.01) + 1 }, (_, index) => minimum + index * 0.01);
  const xPositions = [300, 800];
  const yPosition = (value) => scaleLinear(value, minimum, maximum, 130, 46);
  for (const value of ticks) {
    const y = yPosition(value);
    svg.append(createSvgElement('line', { x1: 130, x2: 970, y1: y, y2: y, class: 'axis-line' }));
    svg.append(createSvgElement('text', { x: 112, y: y + 4, 'text-anchor': 'end', class: 'axis-label' }, formatNumber(value, 2)));
  }
  svg.append(createSvgElement('text', { x: 34, y: 24, class: 'axis-title' }, '标准化生长指数 · 局部纵轴'));
  svg.append(createSvgElement('line', { x1: xPositions[0], y1: yPosition(entries[0].index), x2: xPositions[1], y2: yPosition(entries[1].index), class: 'chronology-line' }));
  entries.forEach((entry, index) => {
    const x = xPositions[index];
    const y = yPosition(entry.index);
    svg.append(createSvgElement('circle', { cx: x, cy: y, r: 8, class: index === 0 ? 'chronology-point chronology-point-before' : 'chronology-point chronology-point-after' }));
    svg.append(createSvgElement('text', { x, y: y - 17, 'text-anchor': 'middle', class: 'point-value' }, formatNumber(entry.index, 3)));
    svg.append(createSvgElement('text', { x, y: 187, 'text-anchor': 'middle', class: 'axis-label' }, String(entry.year)));
    svg.append(createSvgElement('text', { x: x + 14, y: y + 4, class: 'point-count' }, `n = ${entry.sampleCount}`));
  });
}

function sortedRows() {
  return [...result.rows].sort((first, second) => {
    if (order === 'id') return first.id.localeCompare(second.id);
    if (order === 'delta') return first.deltaUnits - second.deltaUnits || first.id.localeCompare(second.id);
    const firstChange = first.percentChange ?? Math.sign(first.deltaUnits) * Number.POSITIVE_INFINITY;
    const secondChange = second.percentChange ?? Math.sign(second.deltaUnits) * Number.POSITIVE_INFINITY;
    return firstChange - secondChange || first.id.localeCompare(second.id);
  });
}

function renderSampleMap() {
  const svg = document.querySelector('#sample-map');
  svg.replaceChildren();
  svg.setAttribute('viewBox', '0 0 1100 640');
  const rows = sortedRows();
  const chartStartX = 210;
  const chartEndX = 1025;
  const axisY = 75;
  const top = 128;
  const rowStep = 18;
  const smallest = Math.floor(Math.min(...rows.flatMap((row) => [row.beforeUnits, row.afterUnits])) / 20) * 20;
  const largest = Math.ceil(Math.max(...rows.flatMap((row) => [row.beforeUnits, row.afterUnits])) / 20) * 20;
  svg.append(createSvgElement('text', { x: 24, y: 31, class: 'axis-title' }, '同一条样芯配对测量 · 原始宽度（mm）'));
  svg.append(createSvgElement('text', { x: 44, y: axisY + 4, class: 'axis-label' }, '样芯编号'));
  appendAxis(
    svg,
    smallest,
    largest,
    Array.from({ length: (largest - smallest) / 20 + 1 }, (_, index) => smallest + index * 20),
    chartStartX,
    chartEndX,
    axisY,
    (units) => formatNumber(units / 100, 2)
  );
  svg.append(createSvgElement('text', { x: chartStartX, y: 52, 'text-anchor': 'middle', class: 'year-label' }, '1929 · 空心'));
  svg.append(createSvgElement('text', { x: chartEndX, y: 52, 'text-anchor': 'middle', class: 'year-label' }, '1930 · 实心'));
  rows.forEach((row, index) => {
    const y = top + index * rowStep;
    const beforeX = scaleLinear(row.beforeUnits, smallest, largest, chartStartX, chartEndX);
    const afterX = scaleLinear(row.afterUnits, smallest, largest, chartStartX, chartEndX);
    const className = row.deltaUnits > 0 ? 'sample-line sample-increased' : row.deltaUnits < 0 ? 'sample-line sample-decreased' : 'sample-line sample-unchanged';
    const description = `${row.id}：1929 年 ${formatNumber(row.beforeUnits / 100, 2)} mm；1930 年 ${formatNumber(row.afterUnits / 100, 2)} mm；变化 ${formatChange(row.percentChange)}`;
    const group = createSvgElement('g', { class: `sample-row${selectedId === row.id ? ' sample-selected' : ''}`, 'data-series-id': row.id });
    if (selectedId === row.id) {
      group.append(createSvgElement('rect', { x: 25, y: y - 8, width: 1030, height: 18, fill: '#e2e6d7' }));
    }
    group.append(createSvgElement('title', {}, description));
    group.append(createSvgElement('text', { x: 44, y: y + 4, class: 'sample-id' }, row.id));
    group.append(createSvgElement('line', { x1: beforeX, y1: y, x2: afterX, y2: y, class: className }));
    group.append(createSvgElement('circle', { cx: beforeX, cy: y, r: 4.1, class: 'sample-point sample-point-before' }));
    group.append(createSvgElement('circle', { cx: afterX, cy: y, r: 4.6, class: `sample-point sample-point-after ${className}` }));
    svg.append(group);
  });
  document.querySelector('#map-status').textContent = `${result.pairCount} 条配对序列完整显示；在每一行中，空心标记是 1929，实心标记是 1930。缺测记录不会画成零。`;
}

function renderTable() {
  const body = document.querySelector('#series-table-body');
  body.replaceChildren();
  for (const row of sortedRows()) {
    const tr = document.createElement('tr');
    const values = [
      row.id,
      `${formatNumber(row.beforeUnits / 100, 2)} mm`,
      `${formatNumber(row.afterUnits / 100, 2)} mm`,
      formatChange(row.percentChange)
    ];
    for (const [index, value] of values.entries()) {
      const cell = document.createElement(index === 0 ? 'th' : 'td');
      if (index === 0) {
        cell.scope = 'row';
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.seriesId = row.id;
        button.textContent = value;
        button.setAttribute('aria-pressed', String(row.id === selectedId));
        button.setAttribute('aria-label', `查看样芯 ${row.id} 的原始宽度配对`);
        cell.append(button);
      } else {
        cell.textContent = value;
      }
      if (index === 3) cell.className = row.deltaUnits < 0 ? 'numeric-negative' : row.deltaUnits > 0 ? 'numeric-positive' : 'numeric-neutral';
      tr.append(cell);
    }
    body.append(tr);
  }
}

function renderSelectedSample() {
  const row = result.rows.find((entry) => entry.id === selectedId);
  if (!row) return;
  const detail = document.querySelector('#sample-detail');
  if (detail) detail.textContent = `${row.id}：${formatNumber(row.beforeUnits / 100, 2)} → ${formatNumber(row.afterUnits / 100, 2)} mm；差值 ${row.deltaUnits > 0 ? '+' : ''}${formatNumber(row.deltaUnits / 100, 2)} mm，变化 ${formatChange(row.percentChange)}。26 条记录仍全部参与汇总。`;
  for (const button of document.querySelectorAll('#series-table-body button[data-series-id]')) {
    button.setAttribute('aria-pressed', String(button.dataset.seriesId === selectedId));
  }
}

function widthChangeTotals() {
  const positive = result.rows.reduce((sum, row) => sum + Math.max(0, row.deltaUnits), 0);
  const negative = result.rows.reduce((sum, row) => sum + Math.min(0, row.deltaUnits), 0);
  return { positiveMm: positive / 100, negativeMagnitudeMm: -negative / 100, netMm: (positive + negative) / 100 };
}

function renderSignedLedger() {
  const totals = widthChangeTotals();
  const outputs = [
    ['#gain-total', totals.positiveMm],
    ['#loss-total', totals.negativeMagnitudeMm],
    ['#net-total', totals.netMm]
  ];
  for (const [selector, units] of outputs) {
    const output = document.querySelector(selector);
    if (output) output.textContent = `${selector === '#net-total' && units > 0 ? '+' : ''}${formatNumber(units, 2)} mm`;
  }
}

function bindInspection() {
  document.querySelector('#series-order')?.addEventListener('change', (event) => {
    order = event.target.value;
    renderSampleMap();
    renderTable();
    renderSelectedSample();
  });
  document.querySelector('#series-table-body').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-series-id]');
    if (!button) return;
    selectedId = button.dataset.seriesId;
    renderSampleMap();
    renderSelectedSample();
  });
}

function witnessPayload() {
  return {
    format: 'everone-manyrings-witness',
    version: 1,
    source: { investigator: dataset.site.measurementSource, site: dataset.site.name, siteCode: dataset.site.code, species: dataset.site.species, locality: dataset.site.locality },
    pairedYears: [result.previousYear, result.year],
    inspection: { selectedSeries: selectedId, order },
    unit: 'mm',
    sampleSeriesCount: result.pairCount,
    directionCounts: { narrower: result.decreasedCount, wider: result.increasedCount, unchanged: result.unchangedCount },
    pairedRawWidthChangeSums: widthChangeTotals(),
    comparison: {
      rawWidthMean: { before: result.raw.beforeMeanMm, after: result.raw.afterMeanMm, ratioChangePercent: result.raw.meanRelativeChangePercent, meanIndividualPercentChange: result.raw.meanPercentChange, medianIndividualPercentChange: result.raw.medianPercentChange },
      standardizedChronology: { ...result.chronology }
    },
    pairedSeries: result.rows.map((row) => ({ id: row.id, beforeMm: row.beforeUnits / 100, afterMm: row.afterUnits / 100, percentChange: row.percentChange })),
    dataExcerptNote: dataset.note,
    provenance: dataset.provenance,
    sources: dataset.sources
  };
}

function download(filename, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function copySvgForExport(selector, titleText, descriptionText) {
  const source = document.querySelector(selector);
  const copy = source.cloneNode(true);
  const sourceElements = [source, ...source.querySelectorAll('*')];
  const copyElements = [copy, ...copy.querySelectorAll('*')];
  sourceElements.forEach((sourceElement, index) => {
    const computed = getComputedStyle(sourceElement);
    for (const property of ['fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-weight', 'opacity', 'display']) {
      copyElements[index].setAttribute(property, computed.getPropertyValue(property));
    }
  });
  copy.setAttribute('xmlns', SVG_NAMESPACE);
  copy.setAttribute('width', '1100');
  copy.setAttribute('role', 'img');
  copy.insertBefore(createSvgElement('title', {}, titleText), copy.firstChild);
  copy.insertBefore(createSvgElement('desc', {}, descriptionText), copy.children[1] ?? null);
  return copy;
}

function bindExports() {
  document.querySelector('#year-witness')?.addEventListener('click', () => {
    const map = document.querySelector('#sample-map')?.closest('.map-scroll');
    map?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    map?.focus({ preventScroll: true });
  });
  document.querySelector('#export-json')?.addEventListener('click', () => {
    const text = `${JSON.stringify(witnessPayload(), null, 2)}\n`;
    download('many-rings-az523-1929-1930.json', text, 'application/json;charset=utf-8');
  });
  document.querySelector('#export-svg')?.addEventListener('click', () => {
    const poster = createSvgElement('svg', { xmlns: SVG_NAMESPACE, viewBox: '0 0 1100 1040', width: 1100, height: 1040, role: 'img' });
    poster.append(createSvgElement('title', {}, '众轮 · AZ523 · 1929–1930 的年表和 26 条配对测量'));
    poster.append(createSvgElement('metadata', {}, JSON.stringify(witnessPayload())));
    poster.append(createSvgElement('rect', { width: 1100, height: 1040, fill: '#f3f0e7' }));
    poster.append(createSvgElement('text', { x: 32, y: 43, fill: '#233d32', 'font-size': 25 }, '众轮 / Many Rings · 1929 → 1930 · AZ523'));
    poster.append(createSvgElement('text', { x: 32, y: 77, fill: '#374d41', 'font-size': 16 }, '年表 +0.83%；26 条样芯测量中 14 条变窄、12 条变宽。指数与原始宽度是不同统计量。'));
    const chronology = copySvgForExport('#chronology-chart', '发布的标准化年表指数', '1.209 → 1.219；不是毫米宽度或气候推断。');
    chronology.setAttribute('y', '93');
    chronology.setAttribute('height', '210');
    const samples = copySvgForExport('#sample-map', '26 条原始测量的配对宽度，毫米', '一条序列不等于一棵树；空心为 1929，实心为 1930。');
    samples.setAttribute('y', '320');
    samples.setAttribute('height', '640');
    poster.append(chronology, samples);
    poster.append(createSvgElement('text', { x: 32, y: 988, fill: '#374d41', 'font-size': 15 }, 'Data: Graybill, D.A. (1997), Grasshopper Recollection, ITRDB AZ523. NOAA NCEI.'));
    poster.append(createSvgElement('text', { x: 32, y: 1016, fill: '#374d41', 'font-size': 15 }, 'Source DOI: 10.25921/98e4-0a86. 原始配对值与完整出处已嵌入 metadata；仅为两个年份的描述。'));
    download('many-rings-az523-1929-1930.svg', new XMLSerializer().serializeToString(poster), 'image/svg+xml;charset=utf-8');
  });
}

assertInterface();
renderReadout();
renderChronology();
renderSampleMap();
renderTable();
renderSelectedSample();
renderSignedLedger();
bindInspection();
bindExports();
