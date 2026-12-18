const svgNamespace = 'http://www.w3.org/2000/svg';
const number = (value, digits = 2) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits }).format(value);

function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function colour(hours) {
  const fraction = Math.max(0, Math.min(1, hours / 14));
  return `rgb(${Math.round(91 + 123 * fraction)},${Math.round(145 + 5 * fraction)},${Math.round(140 - 49 * fraction)})`;
}

export function createZonePatternStudy({ document, getScene, isBusy, isPreview, compute }) {
  const panel = document.querySelector('#zone-pattern-card');
  const select = document.querySelector('#zone-pattern-zone');
  const run = document.querySelector('#zone-pattern-run');
  const status = document.querySelector('#zone-pattern-status');
  const results = document.querySelector('#zone-pattern-results');
  let optionsKey = '';
  let acceptedKey = null;
  let pendingKey = null;
  let controller = null;
  let generation = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function svgElement(tag, attributes, text) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function contextKey() {
    return JSON.stringify([getScene(), select.value]);
  }

  function clear() {
    results.replaceChildren();
    results.hidden = true;
    acceptedKey = null;
  }

  function cancel() {
    generation += 1;
    controller?.abort();
    controller = null;
    pendingKey = null;
  }

  function renderResult(scene, result) {
    const zone = scene.zones.find(item => item.id === result.zoneId);
    const preview = isPreview() ? '只读日期预览 · ' : '';
    const header = element('p', `${preview}${zone.label} · ${scene.site.date} · ${clock(zone.start)}–${clock(zone.end)} · 固定 UTC${scene.site.utcOffset >= 0 ? '+' : ''}${scene.site.utcOffset}。`, 'zone-pattern-context');
    results.replaceChildren(header);
    results.hidden = false;
    if (result.status === 'no-daylight') {
      results.append(element('p', '不适用：当前采样下没有模型日间占用；不把无日照解释为设施完全遮蔽。'));
      return;
    }
    if (zone.people === 0) results.append(element('p', '假设人数为 0，仅展示空间日照，不解释为有人受益。'));
    const mean = element('p', `活动区面积加权平均：现状 ${number(result.baseline.exposureHours)} → 方案 ${number(result.proposal.exposureHours)} 等效直射小时；模型日间占用 ${number(result.scheduledHours)} h。`, 'zone-pattern-mean');
    const maps = element('div', undefined, 'zone-pattern-maps');
    const detail = element('p', undefined, 'zone-pattern-cell');
    detail.setAttribute('role', 'status');
    detail.setAttribute('aria-live', 'polite');
    const cellsByMap = [];
    let selectedIndex = 0;
    const columns = Math.ceil(zone.width / result.sampling.cellSize);

    function choose(index) {
      selectedIndex = index;
      const cell = result.cells[index];
      detail.textContent = `所选采样格：中心 x=${number(cell.x)}、z=${number(cell.z)} m，实际尺寸 ${number(cell.width)} × ${number(cell.depth)} m；现状 ${number(cell.baselineExposureHours)} → 方案 ${number(cell.proposalExposureHours)} 等效直射小时。数值取格内中点，不是整格的实测。`;
      for (const map of cellsByMap) {
        for (let cellIndex = 0; cellIndex < map.length; cellIndex += 1) {
          map[cellIndex].setAttribute('stroke', cellIndex === index ? '#233a35' : '#fffefa');
          map[cellIndex].setAttribute('stroke-width', cellIndex === index ? '2.5' : '0.6');
        }
      }
    }

    for (const [name, label] of [['baseline', '现状 · 无新增设施'], ['proposal', '方案 · 含新增设施']]) {
      const card = element('figure', undefined, 'zone-pattern-map');
      card.append(element('figcaption', label));
      const svg = svgElement('svg', {
        viewBox: '0 0 360 260', role: 'group', tabindex: '0',
        'aria-label': `${zone.label} ${label}，活动时段空间等效直射日照。可用方向键选择采样格，Home 首格，End 末格；两图的深色边框标记同一位置。`
      });
      const scale = Math.min(290 / zone.width, 175 / zone.depth);
      const left = zone.x - zone.width / 2;
      const top = zone.z - zone.depth / 2;
      const originX = (360 - zone.width * scale) / 2;
      const originZ = (260 - zone.depth * scale) / 2;
      svg.append(svgElement('text', { x: 12, y: 18, class: 'zone-pattern-axis' }, '北 ↑ · x 向东 → · z 向南 ↓'));
      const marks = result.cells.map((cell, index) => {
        const rect = svgElement('rect', {
          x: originX + (cell.x - cell.width / 2 - left) * scale,
          y: originZ + (cell.z - cell.depth / 2 - top) * scale,
          width: cell.width * scale, height: cell.depth * scale,
          fill: colour(cell[`${name}ExposureHours`]), stroke: '#fffefa',
          'vector-effect': 'non-scaling-stroke', 'aria-hidden': 'true'
        });
        rect.append(svgElement('title', {}, `x=${number(cell.x)}、z=${number(cell.z)} m · ${number(cell[`${name}ExposureHours`])} h`));
        rect.addEventListener('click', () => choose(index));
        svg.append(rect);
        return rect;
      });
      cellsByMap.push(marks);
      svg.append(svgElement('text', { x: 12, y: 243, class: 'zone-pattern-axis' }, `左上 x=${number(left)}、z=${number(top)} m · ${number(zone.width)} × ${number(zone.depth)} m`));
      svg.addEventListener('keydown', event => {
        const rowStart = Math.floor(selectedIndex / columns) * columns;
        const choices = {
          ArrowLeft: Math.max(rowStart, selectedIndex - 1),
          ArrowRight: Math.min(rowStart + columns - 1, result.cells.length - 1, selectedIndex + 1),
          ArrowUp: selectedIndex >= columns ? selectedIndex - columns : selectedIndex,
          ArrowDown: selectedIndex + columns < result.cells.length ? selectedIndex + columns : selectedIndex,
          Home: 0, End: result.cells.length - 1
        };
        if (choices[event.key] === undefined) return;
        event.preventDefault();
        choose(choices[event.key]);
      });
      card.append(svg);
      maps.append(card);
    }
    const legend = element('div', undefined, 'zone-pattern-legend');
    legend.append(element('span', '0 h'), element('i'), element('span', '14 h'));
    results.append(mean, maps, legend, element('p', '两图固定同一 0–14 小时色标。点击格子，或聚焦图后用方向键读取同一位置；改变沙盘瞬时时刻不会改变这张时段累计图。', 'zone-pattern-instructions'), detail);
    choose(0);
  }

  function render() {
    const scene = getScene();
    const zones = scene?.zones ?? [];
    const nextOptionsKey = JSON.stringify(zones.map(zone => [zone.id, zone.label]));
    if (nextOptionsKey !== optionsKey) {
      const previous = select.value;
      select.replaceChildren(...zones.map(zone => {
        const option = element('option', zone.label);
        option.value = zone.id;
        return option;
      }));
      select.value = zones.some(zone => zone.id === previous) ? previous : zones[0]?.id ?? '';
      optionsKey = nextOptionsKey;
    }
    const busy = isBusy();
    select.disabled = busy || zones.length === 0;
    run.disabled = busy || zones.length === 0 || pendingKey !== null;
    if (!panel.open) return;
    const key = contextKey();
    if (busy || (acceptedKey !== null && acceptedKey !== key) || (pendingKey !== null && pendingKey !== key)) {
      cancel();
      clear();
      run.disabled = busy || zones.length === 0;
    }
    if (busy) status.textContent = '场地正在更新；旧图已隐藏，等主计算完成后再生成。';
    else if (!zones.length) status.textContent = '没有活动区；先添加一群人的地点与时段。';
    else if (pendingKey !== null) status.textContent = '正在按这组时段计算现状与方案的空间格点…';
    else if (acceptedKey !== key) status.textContent = '选择活动组，再生成时段图；不会改变场景或设施布局。';
  }

  async function generate() {
    render();
    if (isBusy() || !panel.open || !select.value) return;
    const key = contextKey();
    if (acceptedKey === key || pendingKey === key) return;
    cancel();
    clear();
    const serial = generation;
    const snapshot = structuredClone(getScene());
    const zoneId = select.value;
    controller = new AbortController();
    pendingKey = key;
    render();
    try {
      const result = await compute(snapshot, zoneId, controller.signal);
      if (serial !== generation || key !== contextKey() || !panel.open || isBusy()) return;
      renderResult(snapshot, result);
      acceptedKey = key;
      status.textContent = '只读时段图已生成；它展示固定位置的累计直射，不追踪任何人。';
    } catch (error) {
      if (serial !== generation) return;
      clear();
      status.textContent = `没有生成时段图：${error.message}`;
    } finally {
      if (serial === generation) {
        pendingKey = null;
        controller = null;
        run.disabled = isBusy() || !getScene()?.zones.length;
      }
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) generate();
    else { cancel(); run.disabled = isBusy(); }
  });
  select.addEventListener('change', generate);
  run.addEventListener('click', generate);
  return { render };
}
