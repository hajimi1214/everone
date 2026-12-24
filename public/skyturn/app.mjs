import { bearingPoint, circularDifference } from './circular.mjs';
import { compareEvidence, describeCondition, evidenceSnapshot, FIELD_LABELS, FIELD_REVERSAL_SWEEP, findObservation, OBSERVATIONS, OUTDOOR_EXPERIMENTS, PROTOCOLS, RF_EXPERIMENT, SEASON_LABELS, SKY_LABELS, SOURCES, SPECTRUM_LABELS, STAR_REPETITION } from './evidence.mjs';

const element = (selector) => document.querySelector(selector);
const state = { protocol: 'stars2025', season: 'spring', sky: 'rotated', field: 'nulled', spectrum: 'full', repetitionPhase: 'B', outdoorCondition: 'outdoor-blue500', rfCondition: 'rf-nmf0-on', pinned: OBSERVATIONS.find(record => record.id === 'stars-spring-natural') };
const gridFields = ['nulled', 'natural', 'reversed'];
const gridSkies = ['natural', 'rotated', 'scrambled'];

function html(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function updateSelection() {
  state.protocol = element('#protocol').value;
  state.season = element('#season').value;
  state.spectrum = element('#spectrum').value;
}

function renderSelectors() {
  element('#protocol').replaceChildren(...PROTOCOLS.map(protocol => html('option', protocol.label, { value: protocol.id })));
  const options = [
    ['#season', SEASON_LABELS, 'spring'],
    ['#spectrum', SPECTRUM_LABELS, 'full']
  ];
  for (const [selector, labels, value] of options) {
    const control = element(selector);
    control.replaceChildren(...Object.entries(labels).map(([key, label]) => html('option', label, { value: key })));
    control.value = value;
  }
}

function choiceButton(sky, field) {
  const selection = { protocol: state.protocol, season: state.season, spectrum: state.spectrum, sky, field };
  const record = findObservation(selection);
  const pressed = state.sky === sky && state.field === field;
  const button = html('button', '', {
    type: 'button', 'data-measured': String(Boolean(record)), 'aria-pressed': String(pressed),
    'aria-label': `${SKY_LABELS[sky]}；${FIELD_LABELS[field]}；${record ? `有论文汇总记录 n=${record.count}` : '本版没有收录该条件'}`
  });
  button.append(html('span', record ? '● 已测' : '— 未收录'));
  button.append(html('span', sky === 'rotated' ? '星图旋转 180°' : sky === 'scrambled' ? '星点重排' : '实验星图'));
  if (pressed) button.setAttribute('aria-current', 'true');
  button.addEventListener('click', () => { state.sky = sky; state.field = field; render(); });
  return button;
}

function renderMatrix() {
  const restoreFocus = element('#matrix-body').contains(document.activeElement);
  const head = document.createElement('tr');
  head.append(html('th', '星空 ↓', { scope: 'col' }));
  for (const field of gridFields) head.append(html('th', FIELD_LABELS[field], { scope: 'col' }));
  element('#matrix-head').replaceChildren(head);
  const rows = gridSkies.map(sky => {
    const row = document.createElement('tr');
    row.append(html('th', SKY_LABELS[sky], { scope: 'row' }));
    for (const field of gridFields) {
      const cell = document.createElement('td');
      cell.append(choiceButton(sky, field));
      row.append(cell);
    }
    return row;
  });
  element('#matrix-body').replaceChildren(...rows);
  if (restoreFocus) element('#matrix-body').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
}

function pointToSvg(cx, cy, degrees, radius) {
  const point = bearingPoint(degrees, radius);
  return `${cx + point.x},${cy + point.y}`;
}

function svgElement(name, attributes, label) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (label) node.setAttribute('aria-label', label);
  return node;
}

function svgText(svg, x, y, text, size, fill, anchor = 'middle', tracking = 0) {
  const node = svgElement('text', { x, y, 'font-size': size, fill, 'text-anchor': anchor, 'letter-spacing': tracking });
  node.textContent = text;
  svg.append(node);
}

function compassArrow(svg, record, variant) {
  if (!record || !record.orientationSupported || record.meanDegrees === null) return;
  const centerX = 270;
  const centerY = 264;
  const settings = variant === 'current'
    ? { stroke: '#edc77e', width: 5, marker: 'arrow-gold', dash: '' }
    : { stroke: '#8fc5b6', width: 3, marker: 'arrow-mint', dash: '7 6' };
  const arrow = svgElement('line', { x1: centerX, y1: centerY, x2: pointToSvg(centerX, centerY, record.meanDegrees, 108).split(',')[0], y2: pointToSvg(centerX, centerY, record.meanDegrees, 108).split(',')[1], stroke: settings.stroke, 'stroke-width': settings.width, 'stroke-dasharray': settings.dash, 'stroke-linecap': 'round', 'marker-end': `url(#${settings.marker})` }, `${variant === 'current' ? '当前' : '参考'}群体均向 ${record.meanDegrees} 度`);
  svg.append(arrow);
  const label = bearingPoint(record.meanDegrees, 147);
  svgText(svg, centerX + label.x, centerY + label.y + 4, `${Math.round(record.meanDegrees)}°`, 15, settings.stroke);
}

function drawCompass(current, pinned) {
  const svg = element('#compass');
  svg.replaceChildren();
  svg.setAttribute('aria-label', `${current?.orientationSupported ? `群体均向 ${current.meanDegrees} 度。` : current ? '当前记录未检出群体定向。' : '当前条件没有收录记录。'}${pinned?.orientationSupported ? `留下的参考均向 ${pinned.meanDegrees} 度。` : '参考没有定向箭头。'}箭头等长，不表示集中程度。图中的星星仅为示意。`);

  const defs = svgElement('defs', {});
  const makeMarker = (id, fill) => {
    const marker = svgElement('marker', { id, viewBox: '0 0 12 12', refX: 10, refY: 6, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
    marker.append(svgElement('path', { d: 'M 0 1 L 11 6 L 0 11 z', fill }));
    defs.append(marker);
  };
  makeMarker('arrow-gold', '#edc77e');
  makeMarker('arrow-mint', '#8fc5b6');
  svg.append(defs);
  svg.append(svgElement('circle', { cx: 270, cy: 264, r: 202, fill: '#14252b', stroke: '#40565a', 'stroke-width': 1 }));
  svg.append(svgElement('circle', { cx: 270, cy: 264, r: 141, fill: 'none', stroke: '#283c42', 'stroke-dasharray': '2 9' }));
  svg.append(svgElement('circle', { cx: 270, cy: 264, r: 79, fill: 'none', stroke: '#283c42', 'stroke-dasharray': '2 9' }));
  svg.append(svgElement('line', { x1: 270, y1: 65, x2: 270, y2: 461, stroke: '#40565a', 'stroke-width': 1 }));
  svg.append(svgElement('line', { x1: 70, y1: 264, x2: 470, y2: 264, stroke: '#40565a', 'stroke-width': 1 }));

  const stars = svgElement('g', { transform: state.sky === 'rotated' ? 'rotate(180 270 264)' : '' });
  let seed = state.sky === 'scrambled' ? 819 : 194;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let index = 0; index < 33; index += 1) {
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * 184;
    const x = 270 + Math.cos(angle) * radius;
    const y = 264 + Math.sin(angle) * radius;
    stars.append(svgElement('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: index % 7 === 0 ? 2.2 : 1.2, fill: '#d4d2c4', opacity: (0.35 + random() * 0.5).toFixed(2) }));
  }
  svg.append(stars);

  if (state.sky === 'scrambled') {
    svg.append(svgElement('path', { d: 'M 135 148 C 208 190, 332 192, 405 148 M 135 360 C 208 318, 332 317, 405 360', fill: 'none', stroke: '#bcc5bc', opacity: 0.65, 'stroke-width': 1.1, 'stroke-dasharray': '1 7', 'stroke-linecap': 'round' }));
    svgText(svg, 270, 109, '星点重排 · 无空间图样', 11, '#abb7b6');
  } else if (state.sky === 'rotated') {
    svg.append(svgElement('path', { d: 'M 156 173 C 231 128, 318 128, 386 168 M 157 343 C 228 381, 324 376, 383 336', fill: 'none', stroke: '#8fc5b6', opacity: 0.48, 'stroke-width': 2 }));
    svgText(svg, 270, 105, '实验星图 · 旋转 180°', 11, '#abb7b6');
  } else {
    svg.append(svgElement('path', { d: 'M 155 354 C 216 319, 323 317, 385 354', fill: 'none', stroke: '#8fc5b6', opacity: 0.56, 'stroke-width': 1.5 }));
    svgText(svg, 270, 105, '实验星图 · 自然朝向', 11, '#abb7b6');
  }

  if (state.field !== 'nulled') {
    svgText(svg, 270, 365, state.field === 'reversed' ? '磁北水平转 180° · 倾角不变' : '当地自然地磁条件', 10, '#8fc5b6');
  } else {
    svgText(svg, 270, 365, '实验磁场近零 · 地磁线索被移除', 10, '#abb7b6');
  }

  const pinnedIsCurrent = Boolean(current && pinned && current.id === pinned.id);
  compassArrow(svg, pinnedIsCurrent ? null : pinned, 'pinned');
  compassArrow(svg, current, 'current');
  svg.append(svgElement('circle', { cx: 270, cy: 264, r: 4, fill: '#edeadf' }));
  svgText(svg, 270, 37, '北 · 0°', 12, '#edeadf');
  svgText(svg, 491, 269, '东', 10, '#abb7b6');
  svgText(svg, 270, 489, '南 · 180°', 11, '#abb7b6');
  svgText(svg, 49, 269, '西', 10, '#abb7b6');
}

function renderReading(record) {
  element('#record-tag').textContent = record ? `${record.figure} · n = ${record.count}` : '此格留空 / NO OBSERVATION';
  const headline = element('#outcome');
  const details = element('#record-details');
  if (record?.orientationSupported) {
    headline.replaceChildren(html('strong', `${Math.round(record.meanDegrees)}°`), document.createTextNode('群体定向'));
    details.textContent = `${describeCondition(record)}。论文汇总朝向 α = ${record.meanDegrees}°；R* = ${record.statisticValue}；论文原报 P = ${record.pLabel}。这是群体统计，不是个体飞行路线。`;
  } else if (record) {
    headline.textContent = '未检出群体定向';
    details.textContent = `${describeCondition(record)}。论文原报 R* = ${record.statisticValue}；P = ${record.pLabel}。没有箭头不代表证明各方向完全均匀。`;
  } else {
    headline.textContent = '这个交叉点，没有已收录的测量箭头。';
    details.textContent = `${describeCondition(state)}。空白表示这版作品没有相同条件的群体汇总记录；不虚构方向，不插值到邻近条件，也不把另一篇实验的结果挪来填格。`;
  }
}

function renderComparison(current) {
  const pinned = state.pinned;
  const label = element('#pin-label');
  const difference = element('#difference');
  const note = element('#comparison-note');
  if (!pinned) {
    label.textContent = '没有留下参考条件。';
    difference.textContent = '';
    note.textContent = '点“把当前留作参考”，再试着撤换一条线索。';
    return;
  }
  label.textContent = `${describeCondition(pinned)}。${pinned.orientationSupported ? ` α = ${pinned.meanDegrees}°，n = ${pinned.count}。` : '没有群体定向箭头。'}`;
  const comparison = compareEvidence(pinned, current);
  if (comparison.kind === 'missing') {
    difference.textContent = '另一侧是空白，不做角度减法。';
    note.textContent = '论文没有收录相同条件下的方向汇总。空白不是零度或随机分布。';
  } else if (comparison.kind === 'not-directed') {
    difference.textContent = '至少一侧没有定向箭头。';
    note.textContent = '不将非显著条件压成 0°，也不对没有群体方向的条件计算朝向差。';
  } else if (comparison.kind === 'same-context') {
    if (comparison.degrees === 0) difference.textContent = '两次选择落在同一条汇总记录。';
    else {
      const direction = comparison.degrees > 0 ? '顺时针' : '逆时针';
      difference.textContent = `群体均向转 ${Math.abs(comparison.degrees)}° / ${direction}`;
    }
    note.textContent = '比较群体均向的最短圆周角差；不是检验两组是否显著不同，也不是个体转向量。';
  } else {
    difference.textContent = '两个记录的群体均向不同。';
    note.textContent = '期间、季节或谱条件也变了；此并排对照不能把群体差异归因给单一线索。';
  }
}

function renderPresets() {
  const presets = [
    ['stars-spring-natural', '春 · 自然星图', '南向 168°'],
    ['stars-spring-rotated', '春 · 转过半圈', '北向附近 355°'],
    ['stars-spring-scrambled', '春 · 打乱星图', '未检出定向'],
    ['stars-autumn-natural', '秋 · 自然星图', '北西向 341°'],
    ['stars-autumn-rotated', '秋 · 转过半圈', '南向附近 167°'],
    ['stars-autumn-scrambled', '秋 · 打乱星图', '未检出定向'],
    ['magnet-spring-natural', '随机星空 · 地磁仍在', '2026 春季群体均向 223°'],
    ['magnet-spring-reversed', '随机星空 · 磁北转半圈', '2026 春季群体均向 32°'],
    ['magnet-spring-filtered', '随机星空 · 阻断 UV–蓝光', '自然磁场条件 · 未检出定向']
  ];
  element('#presets').replaceChildren(...presets.map(([id, title, subtitle]) => {
    const record = OBSERVATIONS.find(item => item.id === id);
    const button = html('button', '', { type: 'button', 'aria-label': `查看 ${title}；${subtitle}` });
    button.append(document.createTextNode(title), html('span', `${subtitle} · ${record.figure}`));
    button.addEventListener('click', () => {
      state.protocol = record.protocol;
      state.season = record.season;
      state.sky = record.sky;
      state.field = record.field;
      state.spectrum = record.spectrum;
      syncControls();
      render();
    });
    return button;
  }));
}

function syncControls() {
  element('#protocol').value = state.protocol;
  element('#season').value = state.season;
  element('#spectrum').value = state.spectrum;
}

function renderSources() {
  const descriptions = {
    stars2025: 'Fig. 3c–f 汇总 2018–2019 年在近零磁场下的自然、旋转和打乱星图条件。R* 来自 Moore 修正 Rayleigh 检验，不是 0–1 区间的普通合向量长度。按原图注报告 n、α、R* 与 P，不重建个体分布。',
    magnet2026: 'Fig. 2 与 Fig. 4a 是室内随机星空下不同的磁场/照明实验。Fig. 6 在两个磁场方位分别测 RF OFF / RF ON 群体，并报告 no-RF 方向与 RF-on 未检出定向。图注的 RF-on α 是绘图值，不足以当作显著群体均向。条件级单侧 Moore 检验 P 与组间比较不是一回事；本页不重算或把 RF 关联说成分子机制证明。Fig. 4b–d 则是在自然星图/近零场条件下同一群体的 A1→B→A2 可见罗盘复测。'
  };
  const cards = Object.entries(SOURCES).map(([id, source]) => {
    const card = document.createElement('div');
    card.append(html('h3', `${source.authors} · ${source.year} · ${source.title}`));
    card.append(html('p', descriptions[id]));
    if (id === 'magnet2026') {
      card.append(html('p', '户外 Fig. 5：黑盘阻断直接星空线索，周围景观仍透过透明侧壁可见，α 按地理北 gN。实验 1 与 2 分别是透明/UV 和透明/UV–蓝光场地的两阶段交换对照；Experiment 3 的中性密度减光是另一个单条件控制。'));
      card.append(html('p', '各组的原报方向检验 P，不是组与组之间的角度差检验。相位/实验间检验见 Watson–Wheeler test；未显著不等于相同或等效。'));
      card.append(html('a', 'Fig. 5 原图注 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9#figure-5-desc', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'Nature Source Data Fig. 5 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9#MOESM7', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'Extended Data Table 2 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9/tables/2', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'Fig. 6 射频扰动实验 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9#figure-6-desc', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'Nature Source Data Fig. 6 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9#MOESM8', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'Extended Data Table 3 · RF 场参数 ↗', { href: 'https://www.nature.com/articles/s41586-026-11322-9/tables/3', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('p', '低强度宽带 RF 干扰符合自由基对模型的一项预测；观察到磁罗盘定向受扰，仍不足以单独确认具体自由基或受体。评述：Lohmann, “Magnetosensation: the unsolved mystery” (2025)。'));
      card.append(html('a', '磁感受机制评述 · Physiol Rev 2025 ↗', { href: 'https://doi.org/10.1152/physrev.00032.2025', target: '_blank', rel: 'noopener noreferrer' }));
      card.append(html('a', 'RF 效应与经典 radical-pair 模型 · 2017 理论分析 ↗', { href: 'https://doi.org/10.1016/j.bpj.2017.07.031', target: '_blank', rel: 'noopener noreferrer' }));
    }
    for (const [url, label] of [[source.url, 'Nature 正式论文 ↗'], [source.archive, '开放全文存档 ↗'], [source.license, 'CC BY 4.0 ↗']]) {
      if (url) card.append(html('a', label, { href: url, target: '_blank', rel: 'noopener noreferrer' }));
    }
    return card;
  });
  element('#source-list').replaceChildren(...cards);
  element('#wavelength-note').textContent = '原文之间的差异也保留：2026 正式论文 Fig. 4、Fig. 5 及方法写 >500 nm；对应 Nature 源数据表与 Figshare v8 条件栏写 >480 nm。这里用“UV–蓝光阻断”标条件，不擅自认定实际精确滤光边界，也不把它当作生物学阈值。源数据表仅提供来源链接，不复制或重新托管。';
  element('#wavelength-note').append(document.createTextNode(' '), html('a', '对照源表 Fig. 4 ↗', { href: 'https://static-content.springer.com/esm/art%3A10.1038%2Fs41586-026-11322-9/MediaObjects/41586_2026_11322_MOESM6_ESM.xlsx', target: '_blank', rel: 'noopener noreferrer' }));
  renderRepetition();
  const fieldCards = FIELD_REVERSAL_SWEEP.records.map(record => {
    const card = html('article', '', { class: 'field-sweep-card' });
    const plot = svgElement('svg', { viewBox: '0 0 150 120', role: 'img', 'aria-label': `${record.label}；图注汇总群体均向 ${record.meanDegrees} 度` });
    plot.append(svgElement('circle', { cx: 75, cy: 58, r: 43, fill: 'none', stroke: '#40565a' }));
    const point = bearingPoint(record.meanDegrees, 35);
    plot.append(svgElement('line', { x1: 75, y1: 58, x2: 75 + point.x, y2: 58 + point.y, stroke: '#edc77e', 'stroke-width': 3 }));
    plot.append(svgElement('circle', { cx: 75 + point.x, cy: 58 + point.y, r: 3, fill: '#edc77e' }));
    svgText(plot, 75, 11, '北', 9, '#abb7b6');
    svgText(plot, 75, 117, record.meanDegrees + '°', 13, '#edc77e');
    card.append(html('h4', record.label), plot);
    if (record.note) card.append(html('p', record.note));
    card.append(html('p', `n = ${record.count} · R* = ${record.statisticValue}`), html('p', `论文原报 P = ${record.pLabel}`));
    return card;
  });
  element('#field-sweep-records').replaceChildren(...fieldCards);
  renderOutdoor();
  renderRfStudy();
}

function renderRepetition() {
  const restoreFocus = element('#repetition-records').contains(document.activeElement);
  const baseline = STAR_REPETITION.records[0];
  const selected = STAR_REPETITION.records.find(record => record.phase === state.repetitionPhase) ?? baseline;
  const phases = STAR_REPETITION.records.map(record => {
    const card = html('button', '', {
      type: 'button', class: 'repetition-card', 'aria-pressed': String(record.phase === selected.phase),
      'aria-label': `选择 ${record.phase}；${SPECTRUM_LABELS[record.spectrum]}；群体均向 ${record.meanDegrees} 度；样本数 ${STAR_REPETITION.count}`
    });
    const plot = svgElement('svg', { viewBox: '0 0 150 120', role: 'img', 'aria-label': `A1 参考 ${baseline.meanDegrees} 度；当前 ${record.phase} 群体均向 ${record.meanDegrees} 度；等长箭头表示方向` });
    plot.append(svgElement('circle', { cx: 75, cy: 58, r: 43, fill: 'none', stroke: '#40565a' }));
    const initialPoint = bearingPoint(baseline.meanDegrees, 35);
    const selectedPoint = bearingPoint(record.meanDegrees, 35);
    plot.append(svgElement('line', { x1: 75, y1: 58, x2: 75 + initialPoint.x, y2: 58 + initialPoint.y, stroke: '#8fc5b6', 'stroke-width': 2, 'stroke-dasharray': '4 3' }));
    plot.append(svgElement('line', { x1: 75, y1: 58, x2: 75 + selectedPoint.x, y2: 58 + selectedPoint.y, stroke: '#edc77e', 'stroke-width': 3 }));
    svgText(plot, 75, 11, '地理北 gN', 8, '#abb7b6');
    svgText(plot, 75, 117, record.meanDegrees + '°', 13, '#edc77e');
    card.append(html('span', record.phase + ' · ' + SPECTRUM_LABELS[record.spectrum], { class: 'phase-title' }), plot, html('span', `n = 56 · R* = ${record.statisticValue} · 论文原报 P = ${record.pLabel}`, { class: 'phase-statistics' }));
    card.addEventListener('click', () => { state.repetitionPhase = record.phase; renderRepetition(); });
    return card;
  });
  element('#repetition-records').replaceChildren(...phases);
  if (restoreFocus) element('#repetition-records').querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  const formatDifference = difference => `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${Math.abs(difference)}°`;
  const reportedOffsets = STAR_REPETITION.records
    .map(record => `${record.phase} ${formatDifference(circularDifference(record.meanDegrees, baseline.meanDegrees))}`)
    .join('；');
  element('#repetition-status').textContent = `当前显示 ${selected.phase}：组均向 α = ${selected.meanDegrees}°；相对 A1 的组均向圆周角差：${reportedOffsets}。这些是三次实验的群体汇总，不是个体路线。`;
}

function findOutdoorSelection(conditionId) {
  for (const experiment of OUTDOOR_EXPERIMENTS) {
    const condition = experiment.conditions.find(record => record.id === conditionId);
    if (condition) return { experiment, condition };
  }
  return null;
}

function renderOutdoor() {
  const restoreFocus = element('#outdoor-experiments').contains(document.activeElement);
  const choices = OUTDOOR_EXPERIMENTS.map(experiment => {
    const group = document.createElement('fieldset');
    group.className = 'outdoor-experiment';
    group.append(html('legend', experiment.label));
    group.append(html('p', experiment.design, { class: 'outdoor-design-note' }));
    const controls = document.createElement('div');
    controls.className = 'outdoor-controls';
    for (const condition of experiment.conditions) {
      const selected = condition.id === state.outdoorCondition;
      const button = html('button', '', {
        type: 'button', class: 'outdoor-condition', 'aria-pressed': String(selected),
        'data-oriented': String(condition.orientationSupported),
        'aria-label': `${condition.panel}；${condition.label}；${condition.orientationSupported ? `群体均向 ${condition.meanDegrees} 度` : '未检出群体定向'}；样本数 ${condition.n}；论文原报 P ${condition.pLabel}`
      });
      button.append(html('span', condition.label), html('span', `${condition.panel} · n = ${condition.n} · ${condition.orientationSupported ? `α = ${condition.meanDegrees}°` : '未检出定向'}`));
      button.addEventListener('click', () => { state.outdoorCondition = condition.id; renderOutdoor(); });
      controls.append(button);
    }
    group.append(controls);
    return group;
  });
  element('#outdoor-experiments').replaceChildren(...choices);
  if (restoreFocus) {
    const active = element('#outdoor-experiments').querySelector('[aria-pressed="true"]');
    if (active) active.focus({ preventScroll: true });
  }
  const selected = findOutdoorSelection(state.outdoorCondition) ?? {
    experiment: OUTDOOR_EXPERIMENTS[0], condition: OUTDOOR_EXPERIMENTS[0].conditions[0]
  };
  const { experiment, condition } = selected;
  element('#outdoor-angle').textContent = condition.orientationSupported ? `α = ${condition.meanDegrees}°` : '未检出群体定向';
  const figureAngleNote = condition.figureAngleDegrees === undefined ? '' : ` 论文图中还标出组均向 α = ${condition.figureAngleDegrees}°；P = ${condition.pLabel} 不支持把这支箭头解释为群体定向，因此此页不绘制方向箭头。`;
  element('#outdoor-reading').textContent = `${experiment.label} · ${condition.panel} · ${condition.label} · n = ${condition.n} · R* = ${condition.statisticValue} · 论文原报 P = ${condition.pLabel}。${condition.orientationSupported ? '这是户外条件下的群体均向，不是从试验场到迁徙终点的路线。' : `没有证据支持把结果解读为群体定向；未显著不等于证明随机。${figureAngleNote}`}`;
  element('#outdoor-design').textContent = experiment.design;
}

function renderRfStudy() {
  const container = element('#rf-grid');
  const restoreFocus = container.contains(document.activeElement);
  const radioColumns = ['RF OFF · 待机背景', 'RF ON · broadband'];
  const magneticRows = [...new Set(RF_EXPERIMENT.comparisons.map(record => record.field))];
  const table = document.createElement('table');
  table.className = 'rf-matrix';
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.append(html('th', '线圈磁场', { scope: 'col' }));
  for (const radio of radioColumns) headRow.append(html('th', radio, { scope: 'col' }));
  head.append(headRow);
  const body = document.createElement('tbody');
  for (const field of magneticRows) {
    const row = document.createElement('tr');
    row.append(html('th', field, { scope: 'row' }));
    for (const radio of radioColumns) {
      const comparison = RF_EXPERIMENT.comparisons.find(record => record.field === field && record.radio === radio);
      const cell = document.createElement('td');
      if (comparison) {
        const button = html('button', '', {
          type: 'button', class: 'rf-condition', 'aria-pressed': String(comparison.id === state.rfCondition),
          'data-oriented': String(comparison.orientationSupported),
          'aria-label': `${comparison.field}；${comparison.radio}；${comparison.orientationSupported ? `群体均向 ${comparison.meanDegrees} 度` : '未检出群体定向'}；n=${comparison.count}；R*=${comparison.resultantStatistic}；P=${comparison.pLabel}`
        });
        button.append(html('span', comparison.orientationSupported ? `● α = ${comparison.meanDegrees}°` : '— 未检出定向'), html('span', `${comparison.panel} · n = ${comparison.count}`));
        button.addEventListener('click', () => { state.rfCondition = comparison.id; renderRfStudy(); });
        cell.append(button);
      }
      row.append(cell);
    }
    body.append(row);
  }
  table.append(head, body);
  container.replaceChildren(table);
  if (restoreFocus) {
    const selected = container.querySelector('[aria-pressed="true"]');
    if (selected) selected.focus({ preventScroll: true });
  }
  const record = RF_EXPERIMENT.comparisons.find(item => item.id === state.rfCondition) ?? RF_EXPERIMENT.comparisons[0];
  element('#rf-reading').textContent = record.orientationSupported ? `群体定向 α = ${record.meanDegrees}°` : '未检出群体定向';
  const plottedAngleNote = record.plottedAngleDegrees === undefined ? '' : `原论文圆图仍标 α=${record.plottedAngleDegrees}°；这是无显著方向组的图示角，不能当作群体均向。`;
  element('#rf-detail').textContent = `${record.field} · ${record.radio} · ${record.panel} · n = ${record.count} · R* = ${record.resultantStatistic} · 论文原报 P = ${record.pLabel}。${plottedAngleNote} ${RF_EXPERIMENT.setting} ${RF_EXPERIMENT.stimulus}`;
}

function render() {
  const current = findObservation(state);
  const pinned = state.pinned;
  renderMatrix();
  element('#protocol-note').textContent = PROTOCOLS.find(item => item.id === state.protocol)?.note ?? '';
  renderReading(current);
  renderComparison(current);
  drawCompass(current, pinned);
  element('#pin-current').disabled = !current;
}

function download(data, type, filename) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function currentEvidenceSnapshot() {
  const baseline = STAR_REPETITION.records[0];
  const selected = STAR_REPETITION.records.find(record => record.phase === state.repetitionPhase) ?? baseline;
  return {
    ...evidenceSnapshot(state, state.pinned?.id ?? null),
    repeatedGroup: {
      ...STAR_REPETITION,
      selectedPhase: selected.phase,
      offsetsFromA1: STAR_REPETITION.records.map(record => ({
        phase: record.phase, degrees: circularDifference(record.meanDegrees, baseline.meanDegrees)
      }))
    },
    outdoorSelection: (() => {
      const outdoor = findOutdoorSelection(state.outdoorCondition);
      return outdoor ? {
        experiment: outdoor.experiment.label,
        design: outdoor.experiment.design,
        condition: { ...outdoor.condition },
        boundary: 'Published paper group summary under natural geomagnetic field. Not a paired individual heading change, interpolated flight path, or outdoor migrant track.'
      } : null;
    })(),
    rfSelection: {
      experiment: RF_EXPERIMENT,
      selected: RF_EXPERIMENT.comparisons.find(record => record.id === state.rfCondition) ?? RF_EXPERIMENT.comparisons[0],
    }
  };
}

function exportComparisonSvg() {
  const copy = element('#compass').cloneNode(true);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', '1080');
  copy.setAttribute('height', '1380');
  const background = svgElement('rect', { x: 0, y: 0, width: 540, height: 690, fill: '#111e24' });
  copy.prepend(background);
  const record = findObservation(state);
  const pinned = state.pinned;
  const statistics = item => item ? `${item.orientationSupported ? 'α = ' + item.meanDegrees + '°' : '未检出群体定向'} · n = ${item.count} · R* = ${item.statisticValue} · 原报 P = ${item.pLabel} · ${item.figure}` : '此组合没有本版收录的测量；空白不代表 0° 或随机分布。';
  const footer = svgElement('g', { transform: 'translate(270 0)' });
  svgText(footer, 0, 19, 'EVERONE / SKY TURN · 论文汇总示意', 10, '#edc77e');
  svgText(footer, 0, 520, '当前 / 金：' + describeCondition(state), 8, '#edc77e');
  svgText(footer, 0, 535, statistics(record), 8, '#edeadf');
  svgText(footer, 0, 556, pinned ? '参考 / 绿：' + describeCondition(pinned) : '参考：未固定', 8, '#8fc5b6');
  if (pinned) svgText(footer, 0, 571, statistics(pinned), 8, '#edeadf');
  svgText(footer, 0, 594, '等长箭头只表示群体方向；星点为程序示意，无个体轨迹或插值。跨研究不能隔离单一线索。', 7, '#abb7b6');
  svgText(footer, 0, 608, '滤光标签：2026 正文 >500 nm，源表 >480 nm。这里不推定实际精确截止值或生物阈值。', 7, '#abb7b6');
  const outdoor = findOutdoorSelection(state.outdoorCondition);
  if (outdoor) {
    const condition = outdoor.condition;
    const bearing = condition.orientationSupported
      ? `α = ${condition.meanDegrees}° · n = ${condition.n} · R* = ${condition.statisticValue} · P = ${condition.pLabel}`
      : `no supported direction · n = ${condition.n} · R* = ${condition.statisticValue} · P = ${condition.pLabel}`;
    svgText(footer, 0, 620, `户外 / OUTDOOR · ${outdoor.experiment.label} · ${condition.panel} · ${condition.label} · ${bearing}`, 6.3, '#edc77e');
  }
  const rf = RF_EXPERIMENT.comparisons.find(record => record.id === state.rfCondition) ?? RF_EXPERIMENT.comparisons[0];
  const rfHeading = rf.orientationSupported ? `α ${rf.meanDegrees}°` : '未检出方向';
  svgText(footer, 0, 632, `RF / ${rf.field} · ${rf.radio} · ${rfHeading} · n ${rf.count} · R* ${rf.resultantStatistic} · P ${rf.pLabel}`, 6.3, '#8fc5b6');
  let baseline = 648;
  for (const source of Object.values(SOURCES)) {
    const link = svgElement('a', { href: source.url });
    svgText(link, 0, baseline, source.authors + ' ' + source.year + ' · doi:' + source.doi + ' · CC BY 4.0', 7, '#8fc5b6');
    footer.append(link);
    baseline += 12;
  }
  svgText(footer, 0, 671, '图注数值转录、翻译与重绘 / CC BY 4.0: https://creativecommons.org/licenses/by/4.0/', 6.5, '#abb7b6');
  const metadata = svgElement('metadata', {});
  metadata.textContent = JSON.stringify(currentEvidenceSnapshot());
  copy.append(metadata);
  copy.setAttribute('viewBox', '0 0 540 690');
  copy.append(footer);
  const serializer = new XMLSerializer();
  const source = '<?xml version="1.0" encoding="UTF-8"?>\n' + serializer.serializeToString(copy);
  download(source, 'image/svg+xml;charset=utf-8', 'everone-skyturn-evidence.svg');
}

renderSelectors();
renderSources();
renderPresets();
syncControls();
for (const selector of ['#protocol', '#season', '#spectrum']) element(selector).addEventListener('change', () => { updateSelection(); render(); });
element('#pin-current').addEventListener('click', () => { const record = findObservation(state); if (record) state.pinned = { ...record }; render(); });
element('#clear-pin').addEventListener('click', () => { state.pinned = null; render(); });
element('#export-json').addEventListener('click', () => { download(JSON.stringify(currentEvidenceSnapshot(), null, 2), 'application/json', 'everone-skyturn-evidence.json'); element('#file-status').textContent = '已保存选择、复测组均向角差、证据边界与来源；无个体轨迹。'; });
element('#export-svg').addEventListener('click', () => { exportComparisonSvg(); element('#file-status').textContent = '已保存独立 SVG 比较片；记录出处与箭头边界保存在画面内。'; });
render();
