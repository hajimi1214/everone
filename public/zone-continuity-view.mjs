import { createZonePointPicker } from './zone-point-picker.mjs';

const number = (value) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value);

function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function createZoneContinuityStudy({ document, getScene, isBusy, isPreview, compute }) {
  const panel = document.querySelector('#zone-continuity-card');
  const select = document.querySelector('#zone-continuity-zone');
  const stepSelect = document.querySelector('#zone-continuity-step');
  const run = document.querySelector('#zone-continuity-run');
  const status = document.querySelector('#zone-continuity-status');
  const results = document.querySelector('#zone-continuity-results');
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

  function contextKey() { return JSON.stringify([getScene(), select.value, Number(stepSelect.value)]); }
  function clear() { results.replaceChildren(); results.hidden = true; acceptedKey = null; }
  function cancel() { generation += 1; controller?.abort(); controller = null; pendingKey = null; }

  function renderResult(scene, result) {
    const zone = scene.zones.find((item) => item.id === result.zoneId);
    results.replaceChildren();
    results.hidden = false;
    if (result.status === 'no-daylight') { results.append(element('p', '不适用：所选活动时段没有模型日间直射；没有连续性数值。', 'zone-continuity-empty')); return; }
    if (zone.people === 0) results.append(element('p', '假设人数为 0；这里只显示固定采样点的日照中点状态，不代表有人正在等候。', 'zone-continuity-zero'));
    const cellSelect = element('select');
    cellSelect.id = 'zone-continuity-cell';
    cellSelect.setAttribute('aria-label', '选择活动区内固定采样点');
    cellSelect.replaceChildren(...result.cells.map((cell, index) => { const option = element('option', `位置 x=${number(cell.x)}、z=${number(cell.z)} m`); option.value = String(index); return option; }));
    const positionLabel = element('label', '固定采样点（格内中点）');
    positionLabel.htmlFor = cellSelect.id; positionLabel.append(cellSelect);
    const position = element('p', undefined, 'zone-continuity-position');
    const matrix = element('div', undefined, 'zone-continuity-grid');
    matrix.setAttribute('role', 'grid');
    const selected = { cell: 0, slot: 0, row: 0 };
    const selectedText = element('div', undefined, 'zone-continuity-summaries');
    selectedText.setAttribute('role', 'status');
    selectedText.setAttribute('aria-live', 'polite');
    const layouts = [['baseline', '现状'], ['proposal', '方案']];
    let slotButtons = [];

    function stateLabel(slot, layout) {
      if (!slot.daylight) return '无日间直射';
      const transmission = slot[`${layout}Transmission`];
      const state = transmission < 1 - 1e-10 ? '直射有所减弱' : '直射未减弱';
      return `${state} · 等效直射 ${number(transmission * 100)}%`;
    }

    function updateSelection(rowIndex, slotIndex) {
      selected.row = rowIndex;
      selected.slot = slotIndex;
      slotButtons.forEach((buttons, currentRow) => buttons.forEach((button, currentSlot) => {
        const active = currentRow === selected.row && currentSlot === selected.slot;
        button.tabIndex = active ? 0 : -1;
        button.setAttribute('aria-selected', String(active));
        button.setAttribute('aria-current', String(currentSlot === selected.slot));
      }));
      const slot = result.cells[selected.cell].timeline[selected.slot];
      const [layout, label] = layouts[selected.row];
      selectedText.replaceChildren(element('p', `${label} · 所选采样区间 ${clock(slot.start)}–${clock(slot.end)}：${stateLabel(slot, layout)}。这是固定布局在区间中点的几何判断。`, 'zone-continuity-selected'));
    }

    function navigate(event, rowIndex, slotIndex) {
      const lastSlot = result.cells[selected.cell].timeline.length - 1;
      const destinations = {
        ArrowLeft: [rowIndex, Math.max(0, slotIndex - 1)],
        ArrowRight: [rowIndex, Math.min(lastSlot, slotIndex + 1)],
        ArrowUp: [0, slotIndex],
        ArrowDown: [1, slotIndex],
        Home: [rowIndex, 0],
        End: [rowIndex, lastSlot]
      };
      if (!Object.hasOwn(destinations, event.key)) return;
      event.preventDefault();
      const [nextRow, nextSlot] = destinations[event.key];
      updateSelection(nextRow, nextSlot);
      slotButtons[nextRow][nextSlot].focus();
    }

    function renderMatrix() {
      const cell = result.cells[selected.cell]; const timeline = cell.timeline;
      position.textContent = `位置 x=${number(cell.x)}、z=${number(cell.z)} m · ${number(cell.width)} × ${number(cell.depth)} m；每格按所示区间中点采样，不是连续日影轨迹。`;
      matrix.replaceChildren();
      slotButtons = [];
      const header = element('div', undefined, 'zone-continuity-row zone-continuity-header');
      header.setAttribute('role', 'row');
      header.style.gridTemplateColumns = `190px repeat(${timeline.length}, minmax(58px, 1fr))`;
      const corner = element('span', '时间', 'zone-continuity-row-label');
      corner.setAttribute('role', 'columnheader');
      header.append(corner);
      timeline.forEach((slot) => {
        const heading = element('span', `${clock(slot.start)}–${clock(slot.end)}`, 'zone-continuity-time');
        heading.setAttribute('role', 'columnheader');
        header.append(heading);
      });
      matrix.append(header);
      layouts.forEach(([layout, label], rowIndex) => {
        const row = element('div', undefined, 'zone-continuity-row'); row.setAttribute('role', 'row'); row.style.gridTemplateColumns = `190px repeat(${timeline.length}, minmax(58px, 1fr))`;
        const metric = cell[layout];
        const rowHeading = element('span', `${label} · 累计等效直射 ${number(metric.exposureHours)} h · 最长连续减弱 ${number(metric.longestReducedDirectRunHours)} h · 最长连续未减弱 ${number(metric.longestUnblockedDirectRunHours)} h`, 'zone-continuity-row-label');
        rowHeading.setAttribute('role', 'rowheader');
        row.append(rowHeading);
        const buttons = [];
        timeline.forEach((slot, slotIndex) => {
          const state = stateLabel(slot, layout); const button = element('button', state, 'zone-continuity-slot'); button.type = 'button'; button.setAttribute('role', 'gridcell');
          button.setAttribute('aria-label', `${label}，${clock(slot.start)}–${clock(slot.end)}，${state}；采样点 x=${number(cell.x)}、z=${number(cell.z)} m`);
          button.addEventListener('focus', () => updateSelection(rowIndex, slotIndex));
          button.addEventListener('click', () => updateSelection(rowIndex, slotIndex));
          button.addEventListener('keydown', (event) => navigate(event, rowIndex, slotIndex));
          buttons.push(button);
          row.append(button);
        });
        slotButtons.push(buttons);
        matrix.append(row);
      });
      updateSelection(selected.row, selected.slot);
    }

    function chooseCell(index) {
      selected.cell = index;
      cellSelect.value = String(index);
      pointPicker.select(index);
      renderMatrix();
    }

    const pointPicker = createZonePointPicker({ document, zone, cells: result.cells, onSelect: chooseCell });
    const location = element('div', undefined, 'zone-continuity-location');
    const locationReadout = element('div', undefined, 'zone-continuity-location-readout');
    locationReadout.append(positionLabel, position);
    location.append(pointPicker.element, locationReadout);
    cellSelect.value = '0';
    cellSelect.addEventListener('change', () => chooseCell(Number(cellSelect.value)));
    const heading = element('p', `${isPreview() ? '只读日期预览 · ' : ''}${zone.label} · ${scene.site.date} · 固定 UTC${scene.site.utcOffset >= 0 ? '+' : ''}${scene.site.utcOffset} · ${result.sampling.stepMinutes} 分钟中点采样。`, 'zone-continuity-context');
    matrix.setAttribute('aria-label', '选中固定采样点的现状与方案时间格；左右方向键浏览时间，上下切换现状与方案，Home/End 到首尾');
    const note = element('p', '每个位置单独报告，不把格点平均成整区连续性。夜间或无日间直射时段会中断连续段。', 'zone-continuity-note');
    const scroll = element('div', undefined, 'zone-continuity-scroll');
    scroll.append(matrix);
    results.append(heading, location, scroll, selectedText, note); renderMatrix();
  }

  function render() {
    const scene = getScene(); const zones = scene?.zones ?? []; const nextOptionsKey = JSON.stringify(zones.map((zone) => [zone.id, zone.label]));
    if (nextOptionsKey !== optionsKey) { const previous = select.value; select.replaceChildren(...zones.map((zone) => { const option = element('option', zone.label); option.value = zone.id; return option; })); select.value = zones.some((zone) => zone.id === previous) ? previous : zones[0]?.id ?? ''; optionsKey = nextOptionsKey; }
    const busy = isBusy(); select.disabled = busy || zones.length === 0; stepSelect.disabled = busy || zones.length === 0; run.disabled = busy || zones.length === 0 || pendingKey !== null; if (!panel.open) return;
    const key = contextKey(); if (busy || (acceptedKey !== null && acceptedKey !== key) || (pendingKey !== null && pendingKey !== key)) { cancel(); clear(); run.disabled = busy || zones.length === 0; }
    if (busy) status.textContent = '场地正在更新；旧矩阵已隐藏。'; else if (!zones.length) status.textContent = '没有活动区；先添加一群人的地点与时段。'; else if (pendingKey !== null) status.textContent = '正在按所选固定采样位置核对时间格…'; else if (acceptedKey !== key) status.textContent = '选择活动组和采样步长，再生成现状/方案固定位置矩阵。';
  }

  async function generate() {
    render(); if (isBusy() || !panel.open || !select.value) return; const key = contextKey(); if (acceptedKey === key || pendingKey === key) return; cancel(); clear();
    const serial = generation; const snapshot = structuredClone(getScene()); const zoneId = select.value; const options = { stepMinutes: Number(stepSelect.value), cellSize: 2 }; controller = new AbortController(); pendingKey = key; render();
    try { const result = await compute(snapshot, zoneId, options, controller.signal); if (serial !== generation || key !== contextKey() || !panel.open || isBusy()) return; renderResult(snapshot, result); acceptedKey = key; status.textContent = '只读连续性矩阵已生成；仅描述固定采样点，不追踪等待者。'; }
    catch (error) { if (serial !== generation) return; clear(); status.textContent = `没有生成连续性矩阵：${error.message}`; }
    finally { if (serial === generation) { pendingKey = null; controller = null; run.disabled = isBusy() || !getScene()?.zones.length; } }
  }

  panel.addEventListener('toggle', () => { if (panel.open) generate(); else { cancel(); run.disabled = isBusy(); } });
  select.addEventListener('change', generate); stepSelect.addEventListener('change', generate); run.addEventListener('click', generate);
  return { render };
}
