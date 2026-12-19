const svgNamespace = 'http://www.w3.org/2000/svg';

export function createZonePointPicker({ document, zone, cells, onSelect }) {
  function svgElement(tag, attributes, text) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const element = document.createElement('div');
  element.className = 'zone-point-picker';
  const instructions = document.createElement('p');
  instructions.setAttribute('id', 'zone-continuity-point-help');
  instructions.textContent = '只示意活动区采样位置，不含设施、座椅或通行条件。点击采样格，或用方向键在同行、同列内选择；Home / End 到全部首尾，Tab 离开。棕色描边只标记所选位置。';

  const firstRowEnd = cells.findIndex((cell) => cell.z !== cells[0].z);
  const columns = firstRowEnd === -1 ? cells.length : firstRowEnd;
  const svg = svgElement('svg', {
    id: 'zone-continuity-point-grid', viewBox: '0 0 360 260',
    width: 360, height: 260, preserveAspectRatio: 'xMidYMid meet',
    role: 'grid', tabindex: 0,
    'aria-label': `${zone.label}的固定采样位置，x 向东、z 向南，北在上、东在右`,
    'aria-describedby': 'zone-continuity-point-help',
    'aria-rowcount': cells.length / columns, 'aria-colcount': columns
  });
  const scale = Math.min(290 / zone.width, 175 / zone.depth);
  const left = zone.x - zone.width / 2;
  const top = zone.z - zone.depth / 2;
  const originX = (360 - zone.width * scale) / 2;
  const originZ = (260 - zone.depth * scale) / 2;
  svg.append(svgElement('text', { x: 12, y: 20, 'font-size': 12, fill: '#62584b', 'aria-hidden': 'true' }, '北 N ↑ · 东 E → · z 向南 ↓'));
  svg.append(svgElement('rect', {
    x: originX, y: originZ, width: zone.width * scale, height: zone.depth * scale,
    fill: 'none', stroke: '#968b7b', 'stroke-width': 1,
    'vector-effect': 'non-scaling-stroke', 'aria-hidden': 'true', 'pointer-events': 'none'
  }));
  const rows = [];
  const marks = cells.map((cell, index) => {
    const rowIndex = Math.floor(index / columns);
    const columnIndex = index % columns;
    if (columnIndex === 0) {
      const row = svgElement('g', { role: 'row', 'aria-rowindex': rowIndex + 1 });
      rows.push(row);
      svg.append(row);
    }
    const mark = svgElement('g', {
      id: `zone-continuity-point-${index}`, role: 'gridcell',
      'aria-selected': 'false', 'aria-rowindex': rowIndex + 1, 'aria-colindex': columnIndex + 1,
      'aria-label': `第 ${rowIndex + 1} 行第 ${columnIndex + 1} 列，中心 x=${cell.x}、z=${cell.z} 米，采样格宽 ${cell.width} 米、深 ${cell.depth} 米`
    });
    const rect = svgElement('rect', {
      x: originX + (cell.x - cell.width / 2 - left) * scale,
      y: originZ + (cell.z - cell.depth / 2 - top) * scale,
      width: cell.width * scale, height: cell.depth * scale,
      fill: 'transparent', stroke: '#b7aea1', 'stroke-width': 0.8,
      'vector-effect': 'non-scaling-stroke', 'aria-hidden': 'true'
    });
    const midpoint = svgElement('circle', {
      cx: originX + (cell.x - left) * scale, cy: originZ + (cell.z - top) * scale,
      r: 2.5, fill: '#6b5b4b', 'aria-hidden': 'true', 'pointer-events': 'none'
    });
    mark.append(rect, midpoint);
    mark.addEventListener('click', () => choose(index));
    rows[rowIndex].append(mark);
    return { element: mark, rect };
  });
  svg.append(svgElement('text', { x: 12, y: 243, 'font-size': 12, fill: '#62584b', 'aria-hidden': 'true' }, `活动区 ${zone.width} × ${zone.depth} 米 · 东西、南北同一比例`));
  element.append(instructions, svg);
  let selectedIndex = -1;

  function updateMark(index, active) {
    marks[index].element.setAttribute('aria-selected', String(active));
    marks[index].rect.setAttribute('stroke', active ? '#79543a' : '#b7aea1');
    marks[index].rect.setAttribute('stroke-width', active ? '2.5' : '0.8');
  }

  function select(index) {
    if (!Number.isInteger(index) || index < 0 || index >= marks.length || index === selectedIndex) return;
    if (selectedIndex >= 0) updateMark(selectedIndex, false);
    selectedIndex = index;
    updateMark(index, true);
    svg.setAttribute('aria-activedescendant', `zone-continuity-point-${index}`);
  }

  function choose(index) {
    const changed = index !== selectedIndex;
    select(index);
    svg.focus();
    if (changed) onSelect(index);
  }

  svg.addEventListener('keydown', (event) => {
    const rowStart = Math.floor(selectedIndex / columns) * columns;
    const destinations = {
      ArrowLeft: Math.max(rowStart, selectedIndex - 1),
      ArrowRight: Math.min(rowStart + columns - 1, cells.length - 1, selectedIndex + 1),
      ArrowUp: selectedIndex >= columns ? selectedIndex - columns : selectedIndex,
      ArrowDown: selectedIndex + columns < cells.length ? selectedIndex + columns : selectedIndex,
      Home: 0, End: cells.length - 1
    };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    choose(destinations[event.key]);
  });
  select(0);
  return { element, select };
}
