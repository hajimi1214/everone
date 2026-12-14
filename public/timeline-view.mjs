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

export function createTimelineView(container, { onTime = () => {} } = {}) {
  if (!container?.ownerDocument) throw new TypeError('时间分布需要一个页面容器。');
  const document = container.ownerDocument;

  function render({ scene, timeline, hour = 12, baseline = false }) {
    const focusedSlot = container.contains(document.activeElement) ? document.activeElement.dataset.timelineSlot : null;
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
    axisLabel.textContent = baseline ? '现状 · 本地时刻' : '方案 · 本地时刻';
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
      strip.setAttribute('aria-label', `${zone.label}的占用日照时间分布`);

      result.slots.forEach((slot, index) => {
        const interval = timeline.slots[index];
        const selected = hour >= interval.start && hour < interval.end;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.timelineSlot = `${zone.id}:${index}`;
        cell.tabIndex = selected ? 0 : -1;
        cell.className = 'timeline-slot';
        cell.setAttribute('aria-pressed', String(selected));
        let description;
        if (!slot.occupied) {
          cell.classList.add('is-unoccupied');
          description = '不在假设的活动时段';
        } else if (!slot.daylight || slot.scheduledHours <= 0) {
          cell.classList.add('is-night');
          description = '活动时段内没有日间直射';
        } else {
          const exposure = baseline ? slot.baselineExposureHours : slot.proposalExposureHours;
          const fraction = Math.max(0, Math.min(1, exposure / slot.scheduledHours));
          cell.style.backgroundColor = shadeColor(1 - fraction);
          description = `${Math.round(fraction * 100)}% 等效直射，${Math.round((1 - fraction) * 100)}% 等效遮蔽`;
        }
        cell.title = `${zone.label} ${clock(interval.start)}–${clock(interval.end)}：${description}`;
        cell.setAttribute('aria-label', `${cell.title}，查看此刻日影`);
        cell.addEventListener('click', () => {
          const from = slot.occupied ? Math.max(interval.start, zone.start) : interval.start;
          const to = slot.occupied ? Math.min(interval.end, zone.end) : interval.end;
          onTime((from + to) / 2);
        });
        cell.addEventListener('keydown', (event) => {
          const targets = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: result.slots.length - 1 };
          if (!Object.hasOwn(targets, event.key)) return;
          event.preventDefault();
          const destination = Math.max(0, Math.min(result.slots.length - 1, targets[event.key]));
          const cells = [...strip.querySelectorAll('button')];
          cells.forEach((candidate, slotIndex) => { candidate.tabIndex = slotIndex === destination ? 0 : -1; });
          cells[destination]?.focus();
        });
        strip.append(cell);
      });
      if (![...strip.querySelectorAll('button')].some((cell) => cell.tabIndex === 0)) strip.querySelector('button')?.setAttribute('tabindex', '0');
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
      const previous = [...container.querySelectorAll('[data-timeline-slot]')].find((cell) => cell.dataset.timelineSlot === focusedSlot);
      previous?.focus({ preventScroll: true });
    }
  }

  function destroy() { container.replaceChildren(); }
  return { render, destroy };
}
