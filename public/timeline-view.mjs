function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function shadeColor(fraction) {
  const amount = Math.max(0, Math.min(1, fraction));
  const sunlight = [222, 158, 106];
  const shade = [117, 151, 133];
  return `rgb(${sunlight.map((channel, index) => Math.round(channel * (1 - amount) + shade[index] * amount)).join(',')})`;
}

const unoccupiedBackground = 'repeating-linear-gradient(135deg,#f0f1e9,#f0f1e9 3px,#e6e9dd 3px,#e6e9dd 4px)';
const nightBackground = '#c1ced3';

function exposureSummary(exposureHours, scheduledHours) {
  if (!Number.isFinite(exposureHours) || !Number.isFinite(scheduledHours) || scheduledHours <= 0) {
    return null;
  }
  const directFraction = Math.max(0, Math.min(1, exposureHours / scheduledHours));
  const directPercent = Math.round(directFraction * 100);
  return {
    directPercent,
    shadePercent: 100 - directPercent,
    color: shadeColor(1 - directFraction)
  };
}

function stateDescription(slot) {
  if (!slot.occupied) return '未占用，不在假设的活动时段';
  if (!slot.daylight || slot.scheduledHours <= 0) return '活动时段内没有日间直射';
  return null;
}

function layoutDescription(label, summary) {
  if (!summary) return `${label}：没有可用的等效直射数值`;
  return `${label} ${summary.directPercent}% 等效直射，${summary.shadePercent}% 等效遮蔽`;
}

function createBand(document, className) {
  const band = document.createElement('span');
  band.className = className;
  band.setAttribute('aria-hidden', 'true');
  return band;
}

export function createTimelineView(container, { onTime = () => {} } = {}) {
  if (!container?.ownerDocument) throw new TypeError('时间分布需要一个页面容器。');
  const document = container.ownerDocument;

  function render({ scene, timeline, hour = 12 } = {}) {
    const activeElement = document.activeElement;
    const focusedSlot = activeElement?.dataset?.timelineSlot
      && container.contains(activeElement)
      ? activeElement.dataset.timelineSlot
      : null;
    if (!timeline) {
      const pending = document.createElement('p');
      pending.className = 'timeline-pending';
      pending.textContent = '正在整理每群人的停留与日照时段…';
      container.replaceChildren(pending);
      return;
    }
    const content = document.createElement('div');
    content.className = 'timeline-content';
    content.style.setProperty('--timeline-slots', timeline.slots.length);
    const axis = document.createElement('div');
    axis.className = 'timeline-axis';
    for (const hourMark of [6, 9, 12, 15, 18, 20]) {
      const label = document.createElement('span');
      label.textContent = clock(hourMark);
      label.style.left = `${(hourMark - timeline.start) / (timeline.end - timeline.start) * 100}%`;
      if (hourMark === timeline.start) label.className = 'is-first';
      if (hourMark === timeline.end) label.className = 'is-last';
      axis.append(label);
    }
    const axisRow = document.createElement('div');
    axisRow.className = 'timeline-row timeline-axis-row';
    const axisLabel = document.createElement('span');
    axisLabel.textContent = '本地时刻';
    axisLabel.className = 'timeline-axis-label';
    axisRow.append(axisLabel, axis);
    content.append(axisRow);

    for (const result of timeline.zones) {
      const zone = scene.zones.find((candidate) => candidate.id === result.id);
      if (!zone) continue;
      const row = document.createElement('div');
      row.className = 'timeline-row';
      const name = document.createElement('span');
      name.className = 'timeline-zone-name';
      name.textContent = zone.label;
      name.title = `${zone.label} · ${zone.people} 人 · ${clock(zone.start)}–${clock(zone.end)}`;
      name.style.setProperty('--zone-color', zone.color);
      const strip = document.createElement('div');
      strip.className = 'timeline-strip';
      strip.setAttribute('role', 'group');
      strip.setAttribute('aria-label', `${zone.label}的占用日照时间分布；每格上带现状、下带方案`);
      const cells = [];
      const focusedIndex = result.slots.findIndex((_slot, index) => focusedSlot === `${zone.id}:${index}`);
      const selectedIndex = result.slots.findIndex((_slot, index) => {
        const interval = timeline.slots[index];
        return hour >= interval.start && hour < interval.end;
      });
      const tabIndex = focusedIndex >= 0
        ? focusedIndex
        : selectedIndex >= 0
          ? selectedIndex
          : 0;

      result.slots.forEach((slot, index) => {
        const interval = timeline.slots[index];
        const selected = hour >= interval.start && hour < interval.end;
        const baselineSummary = exposureSummary(slot.baselineExposureHours, slot.scheduledHours);
        const proposalSummary = exposureSummary(slot.proposalExposureHours, slot.scheduledHours);
        const state = stateDescription(slot);
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.timelineSlot = `${zone.id}:${index}`;
        cell.tabIndex = index === tabIndex ? 0 : -1;
        cell.className = 'timeline-slot';
        cell.setAttribute('aria-pressed', String(selected));

        const bands = document.createElement('span');
        bands.className = 'timeline-slot-bands';
        bands.setAttribute('aria-hidden', 'true');
        const baselineBand = createBand(document, 'timeline-slot-band timeline-slot-band-baseline');
        const proposalBand = createBand(document, 'timeline-slot-band timeline-slot-band-proposal');
        if (state) {
          baselineBand.style.background = slot.occupied ? nightBackground : unoccupiedBackground;
          proposalBand.style.background = slot.occupied ? nightBackground : unoccupiedBackground;
          cell.classList.add(slot.occupied ? 'is-night' : 'is-unoccupied');
        } else {
          baselineBand.style.backgroundColor = baselineSummary?.color ?? 'transparent';
          proposalBand.style.backgroundColor = proposalSummary?.color ?? 'transparent';
        }
        bands.append(baselineBand, proposalBand);
        cell.append(bands);

        const from = slot.occupied ? Math.max(interval.start, zone.start) : interval.start;
        const to = slot.occupied ? Math.min(interval.end, zone.end) : interval.end;
        const selectedTime = clock((from + to) / 2);
        const values = state
          ? `现状：${state}；方案：${state}`
          : `${layoutDescription('现状', baselineSummary)}；${layoutDescription('方案', proposalSummary)}`;
        cell.title = `${zone.label} ${clock(interval.start)}–${clock(interval.end)}：${values}`;
        cell.setAttribute('aria-label', `${cell.title}；点击把沙盘切到 ${selectedTime} 本地时刻的日影`);
        cell.addEventListener('click', () => {
          onTime((from + to) / 2);
        });
        cell.addEventListener('keydown', (event) => {
          const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: cells.length - 1 };
          if (!Object.hasOwn(targets, event.key)) return;
          event.preventDefault();
          const destination = Math.max(0, Math.min(cells.length - 1, targets[event.key]));
          cells.forEach((candidate, slotIndex) => { candidate.tabIndex = slotIndex === destination ? 0 : -1; });
          cells[destination]?.focus({ preventScroll: true });
        });
        cells.push(cell);
        strip.append(cell);
      });
      row.append(name, strip);
      content.append(row);
    }
    if (!timeline.zones.length) {
      const empty = document.createElement('p');
      empty.className = 'timeline-pending';
      empty.textContent = '添加活动区域，才有属于这群人的时间分布。';
      content.append(empty);
    }
    container.replaceChildren(content);
    if (focusedSlot) {
      const previous = [...container.querySelectorAll('[data-timeline-slot]')]
        .find((cell) => cell.dataset.timelineSlot === focusedSlot);
      previous?.focus({ preventScroll: true });
    }
  }

  function destroy() { container.replaceChildren(); }
  return { render, destroy };
}
