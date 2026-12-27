import {analyzeProject, SAMPLE} from './engine.mjs';
import {makeSheet} from './sheet.mjs';
import {parseSvgPieces, MAX_SVG_BYTES} from './svg-import.mjs';

const $ = id => document.getElementById(id);
const fields = ['offset', 'clearance', 'divisions', 'count', 'minimumSpacing'];
const names = ['A', 'B'];
let solved = analyzeProject(SAMPLE);
let revision = 0;
let invalidDraft = false;
let pendingSvg = null;
let svgRevision = 0;

function svg(tag, attributes = {}, content) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [attribute, value] of Object.entries(attributes)) node.setAttribute(attribute, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

const mm = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2}).format(value) + ' mm';

function selectEdge(side, edge, keyboard) {
  if (invalidDraft) return;
  const next = structuredClone(solved.project);
  next.pieces[side].edge = edge;
  revision += 1;
  solved = analyzeProject(next);
  $('status').textContent = names[side] + ' 片已选择第 ' + (edge + 1) + ' 边。';
  render();
  if (keyboard) $('edge-choice-' + side + '-' + edge)?.focus();
}

function draw(side) {
  const piece = solved.project.pieces[side];
  const frame = solved.frames[side];
  const board = $(side ? 'piece-b' : 'piece-a');
  const chooser = $(side ? 'edge-select-b' : 'edge-select-a');
  const min = [Math.min(...piece.points.map(point => point[0])), Math.min(...piece.points.map(point => point[1]))];
  const max = [Math.max(...piece.points.map(point => point[0])), Math.max(...piece.points.map(point => point[1]))];
  board.setAttribute('viewBox', [min[0] - 10, min[1] - 10, max[0] - min[0] + 20, max[1] - min[1] + 20].join(' '));
  board.replaceChildren(svg('polygon', {class: 'outline', points: piece.points.map(point => point.join(',')).join(' ')}));
  chooser.replaceChildren();
  for (const [index, [[x1, y1], [x2, y2]]] of frame.edges.entries()) {
    const active = index === piece.edge;
    const description = names[side] + ' 片第 ' + (index + 1) + ' 边 · ' + mm(Math.hypot(x2 - x1, y2 - y1));
    chooser.append(new Option(description, index, active, active));
    const line = svg('line', {class: active ? 'edge active' : 'edge', id: 'edge-choice-' + side + '-' + index,
      x1, y1, x2, y2, role: 'button', tabindex: '0', 'aria-pressed': active,
      'aria-label': description});
    line.addEventListener('click', () => selectEdge(side, index, false));
    line.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      selectEdge(side, index, true);
    });
    board.append(line);
  }
  chooser.disabled = invalidDraft;
  const ends = side && solved.project.reverse ? [frame.end, frame.start] : [frame.start, frame.end];
  for (const [index, [horizontal, vertical]] of ends.entries()) {
    board.append(svg('text', {class: 'alignment-label', x: horizontal - frame.normal[0] * 4,
      y: vertical - frame.normal[1] * 4, 'text-anchor': 'middle', 'dominant-baseline': 'central'}, ['X', 'Y'][index]));
  }
  if (solved.project.placement === 'continuous') {
    for (const [start, end] of solved.intervals ?? []) {
      const positions = [start, end].map(position => {
        const distance = side && solved.project.reverse ? frame.length - position : position;
        return frame.start.map((coordinate, axis) => coordinate + distance * frame.direction[axis] / frame.length + solved.project.offset * frame.normal[axis]);
      });
      const line = svg('line', {class: 'availability', x1: positions[0][0], y1: positions[0][1], x2: positions[1][0], y2: positions[1][1]});
      line.append(svg('title', {}, '共同可用区间：距 X ' + mm(start) + ' 至 ' + mm(end)));
      board.append(line);
    }
  }
  for (const site of solved.project.placement === 'grid' ? solved.sites : []) {
    const {point: [cx, cy], reason, nearest, margin} = site.checks[side];
    const mark = svg('circle', {cx, cy, r: .55, class: site.admissible ? 'hole' : 'hole reject'});
    mark.append(svg('title', {}, '格点 ' + site.tick + ' · ' + (reason === 'outside' ? '轮廓外' : reason === 'clearance'
      ? '距本片第 ' + (nearest + 1) + ' 边仅 ' + mm(margin) : site.admissible ? '两片均符合边距' : '另一片不符合')));
    board.append(mark);
  }
  for (const [index, mark] of solved.marks.entries()) {
    const [cx, cy] = mark.checks[side].point;
    board.append(svg('circle', {cx, cy, r: 1.15, class: 'hole selected'}));
    board.append(svg('text', {class: 'alignment-label', x: cx + frame.normal[0] * 3, y: cy + frame.normal[1] * 3,
      'text-anchor': 'middle', 'dominant-baseline': 'central'}, index + 1));
  }
  $(side ? 'edge-b' : 'edge-a').textContent = '第 ' + (piece.edge + 1) + ' 边 · ' + mm(frame.length) + ' · X ↔ Y';
}

function render() {
  const {status, project, commonCount, maxGap, lengths} = solved;
  const continuous = project.placement === 'continuous';
  draw(0);
  draw(1);
  $('project-json').disabled = invalidDraft;
  $('plan-svg').disabled = invalidDraft || status !== 'ready';
  $('reverse-help').textContent = project.reverse ? 'A 边的起点，对应 B 边的终点。' : 'A 边的起点，对应 B 边的起点。';
  $('divisions').disabled = continuous;
  $('minimumSpacing').disabled = !continuous;
  $('continuous-notes').hidden = !continuous;
  $('grid-notes').hidden = continuous;
  $('availability-key').hidden = !continuous;
  $('intervals').replaceChildren();
  for (const [start, end] of solved.intervals ?? []) {
    const item = document.createElement('li');
    item.textContent = mm(start) + ' — ' + mm(end);
    $('intervals').append(item);
  }
  $('placement-detail').textContent = continuous ? '按线段的边距等值事件求区间，不是格点抽样。' : '在当前格点中先最小化最大间距，再最小化间距平方和。';
  $('positions').replaceChildren();
  if (status === 'mismatch') {
    $('result').textContent = '两条边长度不同（' + lengths.map(mm).join(' / ') + '）。改选边；不会拉伸轮廓。';
    return;
  }
  if (status === 'shortfall') {
    $('result').textContent = continuous ? '共同区间无法容纳 ' + project.count + ' 个、彼此至少相距 ' + mm(project.minimumSpacing) + ' 的中心。没有输出模板。'
      : '两片共同可用 ' + commonCount + ' 个格位，放不下 ' + project.count + ' 个中心。没有输出可打印模板。';
    return;
  }
  if (status === 'numerical-limit') {
    $('result').textContent = '浮点区间重放未通过，未生成方案。尝试更宽的边距余量或使用格点模式。';
    return;
  }
  const actualGap = continuous ? solved.gapBracket[1] : maxGap * lengths[0] / project.divisions;
  $('result').textContent = '最大无孔间距 ' + mm(actualGap) + (continuous ? ' · 连续位置 · ' + solved.intervals.length + ' 段共同区间' : ' · ' + commonCount + ' 个共用格位') + ' · ' + solved.marks.length + ' 对中心';
  if (continuous) $('placement-detail').textContent += ' 数值搜索括区 [' + solved.gapBracket.map(value => value.toFixed(7)).join(', ')
    + '] mm。这是浮点定位，不是严格误差证书；未继续优化间距平方和。';
  solved.marks.forEach((mark, index) => {
    const item = document.createElement('li');
    item.textContent = '孔 ' + (index + 1) + '：距 X ' + mm(mark.position);
    $('positions').append(item);
  });
}

function syncFields() {
  fields.forEach(id => { $(id).value = solved.project[id]; });
  $('reverse').checked = solved.project.reverse;
  $('placement').value = solved.project.placement;
  solved.project.pieces.forEach((piece, side) => { $('points-' + names[side].toLowerCase()).value = piece.points.map(point => point.join(', ')).join('\n'); });
}

function readFields() {
  revision += 1;
  try {
    solved = analyzeProject({...solved.project, reverse: $('reverse').checked, placement: $('placement').value,
      ...Object.fromEntries(fields.map(id => [id, $(id).valueAsNumber]))});
    invalidDraft = false;
    $('status').textContent = '已按当前参数重算。';
    render();
  } catch (error) {
    invalidDraft = true;
    $('project-json').disabled = true;
    $('plan-svg').disabled = true;
    $('edge-select-a').disabled = true;
    $('edge-select-b').disabled = true;
    $('status').textContent = error.message + ' 图中保留上次有效结果。';
  }
}

function download(filename, type, content) {
  const href = URL.createObjectURL(new Blob([content], {type}));
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

fields.forEach(id => $(id).addEventListener('input', readFields));
['edge-select-a', 'edge-select-b'].forEach((id, side) => $(id).addEventListener('change', event => selectEdge(side, Number(event.target.value), false)));
$('reverse').addEventListener('change', readFields);
$('placement').addEventListener('change', readFields);
$('sample').addEventListener('click', () => {
  revision += 1;
  solved = analyzeProject(SAMPLE);
  invalidDraft = false;
  syncFields();
  $('status').textContent = '已还原错位凹口示例。';
  render();
});
$('project-json').addEventListener('click', () => download('matchseam-project.json', 'application/json', JSON.stringify(solved.project, null, 2)));
$('plan-svg').addEventListener('click', () => download('matchseam-centers.svg', 'image/svg+xml', makeSheet(solved.project)));
$('apply-points').addEventListener('click', () => {
  if (invalidDraft) return;
  try {
    const pieces = names.map((name, side) => {
      const rows = $('points-' + name.toLowerCase()).value.trim().split(/\r?\n/u);
      const points = rows.map((row, index) => {
        const pair = row.trim().split(/[,，\s]+/u);
        if (pair.length !== 2 || pair.some(value => value === '')) throw new RangeError(names[side] + ' 片第 ' + (index + 1) + ' 行须写作 x,y。');
        const point = pair.map(Number);
        if (point.some(value => !Number.isFinite(value))) throw new RangeError(names[side] + ' 片第 ' + (index + 1) + ' 行不是两个有效数值。');
        return point;
      });
      return {...solved.project.pieces[side], points};
    });
    const next = analyzeProject({...solved.project, pieces});
    revision += 1;
    solved = next;
    syncFields();
    $('status').textContent = '两片轮廓已完整校验并重算。';
    render();
  } catch (error) {
    $('status').textContent = '未替换任何轮廓：' + error.message;
  }
});
$('open-project').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const reading = ++revision;
  try {
    if (file.size > 20_000) throw new RangeError('项目文件超过 20 KB。');
    const next = analyzeProject(JSON.parse(await file.text()));
    if (reading !== revision) return;
    solved = next;
    invalidDraft = false;
    syncFields();
    render();
    $('status').textContent = '已打开项目并用轮廓重算，未采用文件里的旧答案。';
  } catch (error) {
    if (reading === revision) $('status').textContent = '未替换项目：' + error.message;
  }
});

function clearSvgPreview(message) {
  svgRevision += 1;
  pendingSvg = null;
  $('svg-preview').hidden = true;
  $('svg-preview-board').replaceChildren();
  $('svg-status').textContent = message;
}

$('open-svg').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  clearSvgPreview('正在校验 SVG 的毫米尺寸与两片完整轮廓。');
  const reading = svgRevision;
  try {
    if (file.size > MAX_SVG_BYTES) throw new RangeError('SVG 超过允许的文件大小。');
    const parsed = parseSvgPieces(await file.text());
    if (reading !== svgRevision) return;
    pendingSvg = parsed.pieces;
    const sizes = pendingSvg.map(piece => [0, 1].map(axis => Math.max(...piece.points.map(point => point[axis]))));
    const gap = 12;
    const height = Math.max(...sizes.map(size => size[1]));
    const board = $('svg-preview-board');
    board.setAttribute('viewBox', [-4, -4, sizes[0][0] + sizes[1][0] + gap + 8, height + 8].join(' '));
    pendingSvg.forEach((piece, index) => {
      board.append(svg('polygon', {class: 'outline', points: piece.points.map(point => point.join(',')).join(' '),
        transform: 'translate(' + (index ? sizes[0][0] + gap : 0) + ' 0)'}));
    });
    const dimension = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 3}).format(value) + ' mm';
    $('svg-dimensions').textContent = sizes.map((size, index) => names[index] + '：' + size.map(dimension).join(' × ') + '，' + pendingSvg[index].points.length + ' 个顶点').join('；');
    $('svg-preview').hidden = false;
    $('svg-status').textContent = '完整校验通过；图为统一比例预览，当前工程尚未替换。';
  } catch (error) {
    if (reading === svgRevision) clearSvgPreview('未替换任何轮廓：' + error.message);
  }
});

$('cancel-svg').addEventListener('click', () => clearSvgPreview('已丢弃待采用轮廓，当前工程未改变。'));
$('adopt-svg').addEventListener('click', () => {
  if (!pendingSvg) return;
  if (invalidDraft) {
    $('svg-status').textContent = '请先修正当前参数；未替换任何轮廓。';
    return;
  }
  try {
    const next = analyzeProject({...solved.project, pieces: pendingSvg});
    revision += 1;
    solved = next;
    syncFields();
    render();
    clearSvgPreview('已采用两片毫米轮廓，其他参数保持不变。');
    $('status').textContent = '已带入 SVG 轮廓。请核对两片配缝边与 X/Y 对端；未自动寻找或拉伸边。';
  } catch (error) {
    $('svg-status').textContent = '未替换任何轮廓：' + error.message;
  }
});

syncFields();
render();
$('status').textContent = '已打开错位凹口示例。';
