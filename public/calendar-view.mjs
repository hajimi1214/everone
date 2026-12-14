function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function number(value, digits = 1) {
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

export function renderDateComparison(container, scene, result, onSelectDate) {
  if (!result) {
    container.replaceChildren(element('p', 'calendar-empty', '填写一至四个日期，比较当前设施在不同日子的表现。'));
    return;
  }
  const table = element('table', 'calendar-table');
  table.append(element('caption', '', '同一套设施与占用假设，逐日独立计算；点击日期可在沙盘查看，不重新布置设施。'));
  const head = element('thead');
  const headings = element('tr');
  const labelHeading = element('th', '', '直射日照 / 遮蔽');
  labelHeading.scope = 'col';
  headings.append(labelHeading);
  result.entries.forEach(({ date }) => {
    const cell = element('th');
    cell.scope = 'col';
    const button = element('button', 'calendar-date-button', date);
    button.type = 'button';
    button.setAttribute('aria-label', `在沙盘查看 ${date} 的同一布局`);
    if (date === scene.site.date) button.setAttribute('aria-current', 'date');
    button.addEventListener('click', () => onSelectDate(date));
    cell.append(button);
    headings.append(cell);
  });
  head.append(headings);
  table.append(head);
  const body = element('tbody');
  const metrics = [
    ['现状 · 直射人时', ({ comparison }) => `${number(comparison.baseline.totalPersonHours)} 人时`],
    ['当前摆法 · 直射人时', ({ comparison }) => `${number(comparison.proposal.totalPersonHours)} 人时`],
    ['减少的直射人时', ({ comparison }) => `${number(comparison.avoidedPersonHours)} 人时`]
  ];
  metrics.forEach(([label, value]) => {
    const row = element('tr', 'calendar-metric-row');
    const heading = element('th', '', label);
    heading.scope = 'row';
    row.append(heading);
    result.entries.forEach((entry) => row.append(element('td', '', value(entry))));
    body.append(row);
  });
  scene.zones.forEach((zone) => {
    const row = element('tr');
    const heading = element('th');
    heading.scope = 'row';
    heading.append(element('strong', '', zone.label), element('small', '', `${number(zone.people, Number.isInteger(zone.people) ? 0 : 1)} 人 · 当前摆法`));
    row.append(heading);
    result.entries.forEach(({ comparison }) => {
      const measured = comparison.proposal.zones.find((candidate) => candidate.id === zone.id);
      const cell = element('td');
      if (measured.scheduledHours > 0) {
        cell.append(element('strong', '', `${number(measured.shadeFraction * 100, 0)}% 遮蔽`));
        cell.append(element('small', '', `${number(measured.exposureHours)} h 直射 / 人`));
        cell.append(element('small', '', `日间占用 ${number(measured.scheduledHours)} h`));
      } else {
        cell.append(element('span', '', '无日间占用'));
      }
      row.append(cell);
    });
    body.append(row);
  });
  table.append(body);
  container.replaceChildren(table);
}
