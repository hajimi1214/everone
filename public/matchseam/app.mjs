import {analyzeProject, SAMPLE} from './engine.mjs';
import {makeSheet} from './sheet.mjs';

const $ = id => document.getElementById(id);
const fields = ['offset', 'clearance', 'divisions', 'count'];
const names = ['A', 'B'];
let solved = analyzeProject(SAMPLE);
let revision = 0;
let invalidDraft = false;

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
  for (const site of solved.sites) {
    const {point: [cx, cy], reason, nearest, margin} = site.checks[side];
    const choice = (solved.selected ?? []).indexOf(site.tick);
    const mark = svg('circle', {cx, cy, r: choice >= 0 ? 1.15 : .55, class: choice >= 0 ? 'hole selected' : site.admissible ? 'hole' : 'hole reject'});
    mark.append(svg('title', {}, '格点 ' + site.tick + ' · ' + (reason === 'outside' ? '轮廓外' : reason === 'clearance'
      ? '距本片第 ' + (nearest + 1) + ' 边仅 ' + mm(margin) : site.admissible ? '两片均符合边距' : '另一片不符合')));
    board.append(mark);
    if (choice >= 0) {
      board.append(svg('text', {class: 'alignment-label', x: cx + frame.normal[0] * 3, y: cy + frame.normal[1] * 3,
        'text-anchor': 'middle', 'dominant-baseline': 'central'}, choice + 1));
    }
  }
  $(side ? 'edge-b' : 'edge-a').textContent = '第 ' + (piece.edge + 1) + ' 边 · ' + mm(frame.length) + ' · X ↔ Y';
}

function render() {
  const {status, project, commonCount, selected, maxGap, lengths} = solved;
  draw(0);
  draw(1);
  $('project-json').disabled = invalidDraft;
  $('plan-svg').disabled = invalidDraft || status !== 'ready';
  $('reverse-help').textContent = project.reverse ? 'A 边的起点，对应 B 边的终点。' : 'A 边的起点，对应 B 边的起点。';
  $('positions').replaceChildren();
  if (status === 'mismatch') {
    $('result').textContent = '两条边长度不同（' + lengths.map(mm).join(' / ') + '）。改选边；不会拉伸轮廓。';
    return;
  }
  if (status === 'shortfall') {
    $('result').textContent = '两片共同可用 ' + commonCount + ' 个格位，放不下 ' + project.count + ' 个中心。没有输出可打印模板。';
    return;
  }
  const unit = lengths[0] / project.divisions;
  $('result').textContent = '最大无孔间距 ' + mm(maxGap * unit) + ' · ' + commonCount + ' 个共用格位 · ' + selected.length + ' 对中心';
  selected.forEach((tick, index) => {
    const item = document.createElement('li');
    item.textContent = '孔 ' + (index + 1) + '：距 X ' + mm(tick * unit);
    $('positions').append(item);
  });
}

function syncFields() {
  fields.forEach(id => { $(id).value = solved.project[id]; });
  $('reverse').checked = solved.project.reverse;
  solved.project.pieces.forEach((piece, side) => { $('points-' + names[side].toLowerCase()).value = piece.points.map(point => point.join(', ')).join('\n'); });
}

function readFields() {
  revision += 1;
  try {
    solved = analyzeProject({...solved.project, reverse: $('reverse').checked,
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
        if (point.some(value => !Number.isInteger(value))) throw new RangeError(names[side] + ' 片第 ' + (index + 1) + ' 行不是两个整数。');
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

syncFields();
render();
$('status').textContent = '已打开错位凹口示例。';
