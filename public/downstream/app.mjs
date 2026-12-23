import {
  RIVER_HEIGHT,
  RIVER_INLET,
  RIVER_OUTLET,
  RIVER_WIDTH,
  createWorld,
  moveSand,
  replayWorld,
  stepWorld,
  totalSoil,
  totalWater
} from './river.mjs';

const element = (id) => document.getElementById(id);
const svgNamespace = 'http://www.w3.org/2000/svg';
let world = createWorld();
let selectedCell = null;
let activeCell = { x: Math.floor(RIVER_WIDTH / 2), z: Math.floor(RIVER_HEIGHT / 2) };
let lifted = null;
let timer = null;
let hasImportedWorld = false;
let importedEventCount = 0;
let gridCells = null;
let viewWorld = null;
let historyPosition = 0;
let waterInTotal = 0;
let waterOutTotal = 0;

function svgNode(name, attributes = {}) {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function indexOf(point) {
  return point.z * RIVER_WIDTH + point.x;
}

function makeCell(point) {
  const x = point.x * 25;
  const y = point.z * 25;
  const group = svgNode('g');
  const terrain = svgNode('rect', { x, y, width: 25, height: 25, fill: '#baab86' });
  const water = svgNode('rect', { x: x + 1, y: y + 1, width: 23, height: 23, rx: 1.5, fill: '#8ec9b8', visibility: 'hidden' });
  const highlight = svgNode('rect', { x: x + 1.5, y: y + 1.5, width: 22, height: 22, fill: 'none', visibility: 'hidden', 'pointer-events': 'none' });
  const hit = svgNode('rect', {
    class: 'map-cell', 'data-x': point.x, 'data-z': point.z,
    x, y, width: 25, height: 25, fill: 'transparent',
    stroke: '#dfddc94a', 'stroke-width': 0.45, role: 'gridcell', tabindex: -1,
    'aria-rowindex': point.z + 1, 'aria-colindex': point.x + 1, 'aria-selected': false
  });
  group.append(terrain, water, highlight, hit);
  return { point, group, terrain, water, highlight, hit };
}

function waterHistoryTotals(sourceWorld = world) {
  let entered = 0; let exited = 0;
  for (const event of sourceWorld.history) {
    if (event.type !== 'water-step') continue;
    entered += event.inflow; exited += event.outflow;
  }
  return { entered, exited };
}

function originText() {
  if (hasImportedWorld) {
    return '当前地形来自你主动导入的接力文件；文件内含 ' + importedEventCount + ' 个既有模型事件。此后真正新做的搬沙与水步继续记在后面；不验证参与者身份。';
  }
  if (world.history.length > 0) {
    return '这是一条在当前标签页实际生成的河，已有 ' + world.history.length + ' 个模型事件；尚未导出交给后来者。没有导入历史，也不伪装曾有其他参与者。';
  }
  return '这是没有参与者历史的起始河床；入水尚未发生。想接上别人的改动，必须先获得并主动导入交接文件。';
}

function updateMap() {
  const map = element('river-map');
  const displayedWorld = viewWorld ?? world;
  if (gridCells === null) {
    gridCells = [];
    for (let z = 0; z < RIVER_HEIGHT; z += 1) {
      for (let x = 0; x < RIVER_WIDTH; x += 1) gridCells.push(makeCell({ x, z }));
    }
    map.replaceChildren(
      ...gridCells.map(cell => cell.group),
      svgNode('path', { d: 'M3 275L20 266V284Z', fill: '#d0ddc7', 'pointer-events': 'none' }),
      svgNode('path', { d: 'M997 275L980 266V284Z', fill: '#d0ddc7', 'pointer-events': 'none' })
    );
  }
  for (const cell of gridCells) {
    const point = cell.point;
    const bed = displayedWorld.bed[indexOf(point)];
    const depth = displayedWorld.water[indexOf(point)];
    const isLiftedFrom = lifted !== null && lifted.from.x === point.x && lifted.from.z === point.z;
    const isSelected = selectedCell !== null && selectedCell.x === point.x && selectedCell.z === point.z;
    const isActive = activeCell.x === point.x && activeCell.z === point.z;
    const terrainShade = Math.max(0.17, Math.min(0.79, 0.12 + bed * 0.028 + ((point.x * 7 + point.z * 3) % 6) * 0.014));
    cell.terrain.setAttribute('opacity', String(terrainShade));
    cell.water.setAttribute('visibility', depth > 0 ? 'visible' : 'hidden');
    cell.water.setAttribute('opacity', String(Math.min(0.88, 0.37 + Math.log2(depth + 1) * 0.15)));
    cell.highlight.setAttribute('visibility', isLiftedFrom || isSelected || isActive ? 'visible' : 'hidden');
    cell.highlight.setAttribute('stroke', isLiftedFrom ? '#eaddb2' : isSelected ? '#f2e8cf' : '#ffffff');
    cell.highlight.setAttribute('stroke-width', String(isLiftedFrom ? 1.7 : isSelected ? 1.2 : 1.1));
    cell.highlight.setAttribute('stroke-dasharray', isLiftedFrom ? '3 2' : isSelected ? 'none' : '2 2');
    cell.hit.setAttribute('tabindex', isActive ? '0' : '-1');
    cell.hit.setAttribute('aria-selected', String(isSelected));
    cell.hit.setAttribute('aria-label', '第 ' + (point.z + 1) + ' 行，第 ' + (point.x + 1) + ' 列；沙床 ' + bed + ' 格，存水 ' + depth + ' 格'
      + (point.x === RIVER_INLET.x && point.z === RIVER_INLET.z ? '；来水入口' : '')
      + (point.x === RIVER_OUTLET.x && point.z === RIVER_OUTLET.z ? '；排水出口' : ''));
  }
}

function render() {
  const displayedWorld = viewWorld ?? world;
  const reviewing = viewWorld !== null || historyPosition !== world.history.length;
  const waterTotals = viewWorld === null
    ? { entered: waterInTotal, exited: waterOutTotal }
    : waterHistoryTotals(viewWorld);
  const inside = displayedWorld.water.reduce((sum, amount) => sum + amount, 0);
  element('water-inside').textContent = inside.toLocaleString();
  element('water-entered').textContent = waterTotals.entered.toLocaleString();
  element('water-exited').textContent = waterTotals.exited.toLocaleString();
  element('sand-in-hand').textContent = String(viewWorld === null ? lifted?.units ?? 0 : 0);
  element('model-clock').textContent = displayedWorld.tick === 0 ? '尚未走水' : '第 ' + displayedWorld.tick.toLocaleString() + ' 步';
  element('world-origin').textContent = originText();
  element('handoff-preview').hidden = world.history.length === 0;
  element('handoff-button').disabled = reviewing;
  const amount = Number(element('sand-amount').value);
  const selectedSoil = selectedCell === null ? 0 : world.bed[indexOf(selectedCell)];
  element('scoop-sand').disabled = Boolean(timer) || reviewing || selectedCell === null || selectedSoil < amount;
  element('drop-sand').disabled = Boolean(timer) || reviewing || lifted === null || selectedCell === null;
  element('cancel-scoop').disabled = lifted === null || Boolean(timer);
  element('step-water').disabled = Boolean(timer) || reviewing;
  element('toggle-river').textContent = timer ? '■ 先停下河流' : '▷ 让河继续流';
  element('toggle-river').disabled = !timer && reviewing;
  element('toggle-river').setAttribute('aria-pressed', String(Boolean(timer)));
  element('history-position').max = String(world.history.length);
  element('history-position').value = String(historyPosition);
  element('history-position').disabled = world.history.length === 0;
  element('history-replay').disabled = world.history.length === 0;
  element('history-live').disabled = !reviewing;
  element('history-position-label').textContent = reviewing
    ? '回看第 ' + historyPosition + ' / ' + world.history.length + ' 个事件'
    : '现时 · ' + world.history.length + ' 个模型事件';
  updateMap();
}

function stopFlow() {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function addWaterStep() {
  const result = stepWorld(world, { inflow: 1 });
  world = result.world;
  viewWorld = null; historyPosition = world.history.length;
  waterInTotal += result.ledger.inflow;
  waterOutTotal += result.ledger.outflow;
  element('river-status').textContent = '第 ' + result.ledger.tick + ' 步：入口 +' + result.ledger.inflow
    + '，出口 −' + result.ledger.outflow + '；格内 ' + result.ledger.storedBefore + ' → '
    + result.ledger.storedAfter + '，账差 ' + result.ledger.residual + '。';
  render();
}

function selectMapCell(point, { focus = false } = {}) {
  if (viewWorld !== null || historyPosition !== world.history.length) {
    element('history-status').textContent = '当前显示的是河流历史，不能改动这张截图；回到最末位置后才可接手。';
    return;
  }
  selectedCell = { x: point.x, z: point.z };
  activeCell = { ...selectedCell };
  element('cell-column').value = String(point.x + 1);
  element('cell-row').value = String(point.z + 1);
  render();
  if (focus) {
    element('river-map').querySelector('[data-x="' + point.x + '"][data-z="' + point.z + '"]')?.focus({ preventScroll: true });
  }
}

function handoff() {
  if (world.history.length === 0 || viewWorld !== null || historyPosition !== world.history.length) return;
  const content = JSON.stringify(world, null, 2);
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'downstream-turn-' + world.history.length + '.json';
  document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  element('handoff-status').textContent = '已生成 ' + link.download + '；没有发送。交给下一位并由他主动导入，河床和 '
    + world.history.length + ' 个模型事件才会接续。';
}

async function importHandoff(event) {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new RangeError('交接文件上限为 2 MiB。');
    const candidate = JSON.parse(await file.text());
    totalSoil(candidate);
    totalWater(candidate);
    const carriedEvents = candidate.history.length;
    const recovered = replayWorld(candidate);
    const ledgerTotals = waterHistoryTotals(candidate);
    stopFlow();
    world = recovered; viewWorld = null; historyPosition = carriedEvents;
    hasImportedWorld = true; importedEventCount = carriedEvents; lifted = null;
    waterInTotal = ledgerTotals.entered; waterOutTotal = ledgerTotals.exited;
    element('river-status').textContent = '已接住包含 ' + carriedEvents + ' 个模型事件的河。模型会核对记录连续性，但不核验编辑者身份。';
    element('handoff-status').textContent = '已导入本页内存；如需转交，之后仍须主动另存。旧本机世界没有被写入。';
    render();
  } catch (error) {
    element('handoff-status').textContent = '没有替换当前河：' + error.message + ' 现有地形与水账保持不变。';
  } finally { event.target.value = ''; }
}

element('river-map').addEventListener('click', (event) => {
  const cell = event.target.closest('.map-cell');
  if (!cell) return;
  selectMapCell({ x: Number(cell.dataset.x), z: Number(cell.dataset.z) }, { focus: true });
});

element('select-cell').addEventListener('click', () => {
  const x = Number(element('cell-column').value) - 1;
  const z = Number(element('cell-row').value) - 1;
  if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || x >= RIVER_WIDTH || z < 0 || z >= RIVER_HEIGHT) {
    element('river-status').textContent = '列应为 1–40 的整数，行应为 1–22 的整数；没选出格点。';
    return;
  }
  selectMapCell({ x, z }, { focus: true });
});

element('river-map').addEventListener('keydown', (event) => {
  const cell = event.target.closest('.map-cell');
  if (!cell) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    selectMapCell({ x: Number(cell.dataset.x), z: Number(cell.dataset.z) }, { focus: true });
    return;
  }
  const point = { ...activeCell };
  if (event.key === 'ArrowLeft') point.x -= 1;
  else if (event.key === 'ArrowRight') point.x += 1;
  else if (event.key === 'ArrowUp') point.z -= 1;
  else if (event.key === 'ArrowDown') point.z += 1;
  else if (event.key === 'Home') point.x = 0;
  else if (event.key === 'End') point.x = RIVER_WIDTH - 1;
  else return;
  event.preventDefault();
  point.x = Math.max(0, Math.min(RIVER_WIDTH - 1, point.x));
  point.z = Math.max(0, Math.min(RIVER_HEIGHT - 1, point.z));
  activeCell = point;
  render();
  element('river-map').querySelector('[data-x="' + point.x + '"][data-z="' + point.z + '"]')?.focus({ preventScroll: true });
});

element('sand-amount').addEventListener('change', render);
element('scoop-sand').addEventListener('click', () => {
  if (selectedCell === null || viewWorld !== null || historyPosition !== world.history.length) return;
  const amount = Math.min(Number(element('sand-amount').value), world.bed[indexOf(selectedCell)]);
  if (amount < 1) { element('river-status').textContent = '这里没有可取出的沙。选择另一格，或降低搬运量。'; return; }
  lifted = { from: { ...selectedCell }, units: amount };
  element('river-status').textContent = '暂时拿起 ' + amount + ' 格沙；河床尚未改变。选另一格放下，或取消。';
  render();
});

element('drop-sand').addEventListener('click', () => {
  if (lifted === null || selectedCell === null || viewWorld !== null || historyPosition !== world.history.length) return;
  try {
    world = moveSand(world, { from: lifted.from, to: selectedCell, units: lifted.units });
    viewWorld = null; historyPosition = world.history.length;
    element('river-status').textContent = '实际挖出并移走 ' + lifted.units + ' 格沙；来自第 '
      + (lifted.from.x + 1) + ' 列，放到第 ' + (selectedCell.x + 1) + ' 列。沙床总量仍为 ' + world.soilTotal + '。';
    lifted = null;
    render();
  } catch (error) {
    element('river-status').textContent = error.message + ' 原沙床没有替换。';
  }
});

element('cancel-scoop').addEventListener('click', () => {
  lifted = null;
  element('river-status').textContent = '取沙已取消；地形与模型历史没有改变。';
  render();
});

element('step-water').addEventListener('click', addWaterStep);
element('toggle-river').addEventListener('click', () => {
  if (timer === null && (viewWorld !== null || historyPosition !== world.history.length)) return;
  if (timer !== null) stopFlow();
  else timer = window.setInterval(addWaterStep, 650);
  render();
});

element('handoff-button').addEventListener('click', handoff);
element('world-file').addEventListener('change', importHandoff);
element('history-position').addEventListener('input', (event) => {
  historyPosition = Number(event.target.value);
  element('history-position-label').textContent = '准备回看第 ' + historyPosition + ' / ' + world.history.length + ' 个事件';
  element('history-status').textContent = '位置已选定；点击“回看这一刻”后，格点才会更新为该条记录。';
  render();
});
element('history-replay').addEventListener('click', () => {
  try {
    if (historyPosition === world.history.length) {
      viewWorld = null;
      element('history-status').textContent = '回到现时；可继续改动或交接。';
    } else {
      viewWorld = replayWorld(world, { through: historyPosition });
      const event = viewWorld.history.at(-1);
      element('history-status').textContent = historyPosition === 0
        ? '回到记录起点：还没有任何可证明的参与者改动。'
        : event.type === 'sand-move'
          ? '回到第 ' + historyPosition + ' 个模型事件：沙从第 ' + (event.from.x + 1) + ' 列搬到第 ' + (event.to.x + 1) + ' 列，数量 ' + event.units + '。记录不证明由谁留下。'
          : '回到第 ' + historyPosition + ' 个模型事件：入水 ' + event.inflow + '、出水 ' + event.outflow + '，账差 ' + event.residual + '。记录不证明由谁留下。';
    }
    render();
  } catch (error) {
    element('history-status').textContent = '记录回放不完整：' + error.message + ' 当前水面仍显示原位。';
  }
});
element('history-live').addEventListener('click', () => {
  viewWorld = null; historyPosition = world.history.length;
  element('history-status').textContent = '回到现时；现在的沙床仍是接力世界当前状态。';
  render();
});
document.addEventListener('visibilitychange', () => { if (document.hidden && timer !== null) { stopFlow(); render(); } });
window.addEventListener('pagehide', stopFlow);

render();
