import { MARKER_IDS, TAXON_RANKS, analyzeSample, buildEvidence, summarizeRankAcrossSamples, validateCorpus } from './engine.mjs';

const nodes = Object.fromEntries([
  'startup', 'error', 'instrument', 'source-state', 'sample-select', 'rank-select', 'export', 'sample-title', 'sample-meta',
  'visible-count', 'shared-count', 'lost-count', 'rank-label', 'assays', 'counterfactual-text', 'taxon-search', 'matrix-status',
  'taxa', 'detail-name', 'detail-paths', 'ladder-sample-count', 'rank-ladder', 'provenance'
].map(id => [id.replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase()), document.getElementById(id)]));
const markerDetails = {
  '12S': '线粒体标记 · V5–V6',
  '18S': '真核生物标记 · V9',
  COI: '细胞色素氧化酶 I'
};
const state = { corpus: null, sampleId: '', rank: 'Species', activeMarkers: [...MARKER_IDS], search: '', selectedTaxon: '' };

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function getSample() {
  return state.corpus.samples.find(sample => sample.sampleId === state.sampleId);
}

function escapeRegExp(value) {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
}

function showError(message) {
  nodes.startup.hidden = true;
  nodes.instrument.hidden = true;
  nodes.error.hidden = false;
  nodes.error.textContent = message;
}

async function readCorpus() {
  const response = await fetch('./data.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('本地数据文件返回 ' + response.status);
  const corpus = await response.json();
  validateCorpus(corpus);
  if (!globalThis.crypto?.subtle) throw new Error('此浏览器无法核验数据指纹；请使用可信 localhost 或 HTTPS。');
  const bytes = new TextEncoder().encode(JSON.stringify(corpus.samples));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actual = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual !== corpus.samplesSha256) throw new Error('39 瓶样本的本地数据指纹不匹配。');
  return corpus;
}

function renderAssays(analysis) {
  nodes.assays.replaceChildren();
  const sample = getSample();
  for (const marker of sample.markers) {
    const details = analysis.perMarker[marker.markerId];
    const button = element('button', 'assay-card');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(details.active));
    button.setAttribute('aria-label', (details.active ? '收起' : '展开') + ' ' + marker.markerId + ' 标记');
    const top = element('span', 'assay-top');
    top.append(element('strong', '', marker.markerId));
    top.append(element('span', 'assay-count', details.labelCount.toLocaleString('zh-CN') + ' 个标签'));
    button.append(top);
    button.append(element('span', 'assay-subtitle', markerDetails[marker.markerId]));
    button.append(element('span', 'assay-context', marker.recordCount.toLocaleString('zh-CN') + ' 条 occurrence 记录 · 分类层级为空 ' + marker.unrankedRecordCount.toLocaleString('zh-CN') + ' 条'));
    const database = marker.referenceDatabase.replace(/^custom;/, '');
    button.append(element('span', 'assay-subtitle', '参考库标签：' + database));
    button.addEventListener('click', () => toggleMarker(marker.markerId));
    nodes.assays.append(button);
  }
}

function renderLineage(taxon) {
  nodes.detailName.textContent = taxon ? taxon.name : '选择一个标签';
  nodes.detailPaths.replaceChildren();
  if (!taxon) {
    nodes.detailPaths.append(element('p', '', '此处会显示各标记在来源表里记录的 higherClassification。'));
    return;
  }
  for (const marker of MARKER_IDS) {
    const paths = taxon.parentsByMarker[marker];
    if (!paths) continue;
    for (const path of paths) {
      const item = element('p');
      item.append(element('strong', '', marker + ' · '));
      item.append(element('span', '', path || '来源未提供更高分类路径'));
      nodes.detailPaths.append(item);
    }
  }
  if (taxon.parentPathDiffers) {
    const notice = element('p', 'path-warning', '同名标签的 higherClassification 字符串不一致；名称重叠不等同于完整分类路径一致。');
    nodes.detailPaths.append(notice);
  }
}

function renderMatrix(analysis) {
  const expression = state.search ? new RegExp(escapeRegExp(state.search), 'i') : null;
  const items = analysis.taxa.filter(taxon => !expression || expression.test(taxon.name));
  nodes.taxa.replaceChildren();
  for (const taxon of items) {
    const row = element('tr', taxon.visible ? '' : 'lost-row');
    const nameCell = element('td');
    const nameButton = element('button', 'taxon-button', taxon.name);
    nameButton.type = 'button';
    nameButton.setAttribute('aria-label', '查看 ' + taxon.name + ' 的原始父级分类路径');
    nameButton.addEventListener('click', () => {
      state.selectedTaxon = taxon.rank + '\u001f' + taxon.name;
      renderLineage(taxon);
    });
    nameCell.append(nameButton, element('span', 'taxon-rank', taxon.rank));
    row.append(nameCell);
    for (const marker of MARKER_IDS) {
      const present = taxon.markers.includes(marker);
      const active = state.activeMarkers.includes(marker);
      const cell = element('td', 'marker-cell' + (present && active ? ' observed' : '') + (present && !active ? ' inactive' : ''), present ? (active ? '●' : '○') : '—');
      cell.setAttribute('aria-label', marker + ': ' + (present ? (active ? '本视图显示' : '来源有记录但当前已收起') : '该标记未提供此标签'));
      row.append(cell);
    }
    const status = taxon.visible
      ? (taxon.visibleMarkers.length > 1 ? '同名 ' + taxon.visibleMarkers.length + ' 路' + (taxon.parentPathDiffers ? ' · 父级路径不同' : '') : '仅 ' + taxon.visibleMarkers[0])
      : '因收起 ' + taxon.markers.filter(marker => !state.activeMarkers.includes(marker)).join('、') + ' 而隐去';
    row.append(element('td', 'row-status', status));
    nodes.taxa.append(row);
  }
  nodes.matrixStatus.textContent = state.search
    ? '筛出 ' + items.length.toLocaleString('zh-CN') + ' / ' + analysis.taxa.length.toLocaleString('zh-CN') + ' 个 ' + state.rank + ' 标签。'
    : '归档中本层级共有 ' + analysis.taxa.length.toLocaleString('zh-CN') + ' 个不同名称；红色行是从完整三标记视图隐藏的标签，不是缺席发现。';
  const selection = analysis.taxa.find(taxon => taxon.rank + '\u001f' + taxon.name === state.selectedTaxon && taxon.visible)
    ?? analysis.taxa.find(taxon => taxon.visible && taxon.visibleMarkers.length > 1)
    ?? analysis.taxa.find(taxon => taxon.visible);
  if (selection) {
    state.selectedTaxon = selection.rank + '\u001f' + selection.name;
    renderLineage(selection);
  } else {
    state.selectedTaxon = '';
    renderLineage(null);
  }
}

function renderLadder() {
  nodes.rankLadder.replaceChildren();
  const values = TAXON_RANKS.map(rank => summarizeRankAcrossSamples(state.corpus, rank));
  const maxShare = Math.max(...values.map(item => item.sharedSampleLabelIncidences / Math.max(item.labelSampleIncidences, 1)));
  nodes.ladderSampleCount.textContent = values[0].sampleCount + ' 瓶共享样本';
  for (const value of values) {
    const share = value.sharedSampleLabelIncidences / Math.max(value.labelSampleIncidences, 1);
    const row = element('article', 'rank-row' + (value.rank === state.rank ? ' current' : ''));
    row.append(element('span', 'rank-name', value.rank));
    const bars = element('span', 'rank-bars');
    const track = element('span', 'rank-track');
    const fill = element('span', 'rank-fill');
    fill.style.width = Math.max(share / maxShare * 100, 1) + '%';
    track.append(fill);
    bars.append(track, element('span', 'rank-overlap', value.labelSampleIncidences.toLocaleString('zh-CN') + ' 个标签样本出现'));
    row.append(bars);
    const overlap = element('span', 'rank-overlap');
    overlap.append(element('strong', '', value.sharedSampleLabelIncidences.toLocaleString('zh-CN')));
    overlap.append(document.createTextNode(' 共名 · ' + (share * 100).toFixed(1) + '%'));
    row.append(overlap);
    nodes.rankLadder.append(row);
  }
}

function renderProvenance() {
  const source = state.corpus.source;
  nodes.provenance.textContent = JSON.stringify({
    source: source.title,
    version: source.version,
    doi: source.doi,
    license: source.license,
    selectedSampleRule: state.corpus.selection.rule,
    sampleCount: state.corpus.samples.length,
    sourceFiles: source.sourceFiles,
    selectedSamplesSha256: state.corpus.samplesSha256
  }, null, 2);
}

function render() {
  const sample = getSample();
  if (!sample) return;
  const analysis = analyzeSample(sample, state.rank, state.activeMarkers);
  nodes.sampleTitle.textContent = sample.sampleId;
  nodes.sampleMeta.textContent = sample.date.replace('T', ' ').replace('Z', ' UTC') + ' · ' + sample.depthMeters.toFixed(3) + ' m · ' + sample.sampleCollectionDevice + ' · DNA 提取用水量 ' + sample.extractedWaterVolume + ' · ' + sample.latitude.toFixed(6) + ', ' + sample.longitude.toFixed(6);
  nodes.visibleCount.textContent = analysis.visibleLabels.toLocaleString('zh-CN');
  nodes.sharedCount.textContent = analysis.sharedLabels.toLocaleString('zh-CN');
  nodes.lostCount.textContent = analysis.lostLabels.toLocaleString('zh-CN');
  nodes.rankLabel.textContent = state.rank + ' · 只比较当前样本归档的名称集合';
  const selectionText = analysis.lostLabels === 0
    ? '当前显示 ' + state.activeMarkers.length + '/' + MARKER_IDS.length + ' 个标记，标签集合与完整三标记视图相同；此层级没有标签仅依赖被收起的标记。'
    : '当前显示 ' + state.activeMarkers.join('、') + '。相对完整三标记视图，' + analysis.lostLabels + ' 个 ' + state.rank + ' 标签不再可见；这是删去输出列的算术结果，不是对海洋做了阴性检测。';
  nodes.counterfactualText.textContent = selectionText;
  renderAssays(analysis);
  renderMatrix(analysis);
  renderLadder();
}

function toggleMarker(marker) {
  const active = new Set(state.activeMarkers);
  if (active.has(marker)) {
    if (active.size === 1) {
      nodes.counterfactualText.textContent = '至少保留一个标记才能显示标签并集。';
      return;
    }
    active.delete(marker);
  } else {
    active.add(marker);
  }
  state.activeMarkers = MARKER_IDS.filter(id => active.has(id));
  render();
}

function exportEvidence() {
  const evidence = buildEvidence(state.corpus, state.sampleId, state.rank, state.activeMarkers);
  const blob = new Blob([JSON.stringify(evidence, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'samebottle-' + state.sampleId + '-' + state.rank.toLowerCase() + '.json';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function start() {
  try {
    state.corpus = await readCorpus();
    state.sampleId = state.corpus.samples[0].sampleId;
    for (const sample of state.corpus.samples) {
      const option = element('option', '', sample.sampleId + ' · ' + sample.depthMeters.toFixed(1) + ' m');
      option.value = sample.sampleId;
      nodes.sampleSelect.append(option);
    }
    nodes.sampleSelect.addEventListener('change', () => { state.sampleId = nodes.sampleSelect.value; render(); });
    nodes.rankSelect.addEventListener('change', () => { state.rank = nodes.rankSelect.value; render(); });
    nodes.taxonSearch.addEventListener('input', () => { state.search = nodes.taxonSearch.value.trim(); renderMatrix(analyzeSample(getSample(), state.rank, state.activeMarkers)); });
    nodes.export.addEventListener('click', exportEvidence);
    nodes.sourceState.textContent = 'NOAA / GBIF v1.4 · 本地指纹已核验';
    renderProvenance();
    render();
    nodes.instrument.hidden = false;
    nodes.startup.hidden = true;
  } catch (error) {
    showError('来源验证失败：' + error.message);
  }
}

start();
