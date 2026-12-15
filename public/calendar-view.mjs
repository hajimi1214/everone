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
  table.append(element('caption', '', '同一套设施与占用假设，逐日独立计算；树冠透射率见表。点击日期会采用该日的树冠假设，不重新布置设施。'));
  const head = element('thead');
  const headings = element('tr');
  const labelHeading = element('th', '', '直射日照 / 遮蔽');
  labelHeading.scope = 'col';
  headings.append(labelHeading);
  result.entries.forEach(({ date, treeTransmissions }) => {
    const cell = element('th');
    cell.scope = 'col';
    const button = element('button', 'calendar-date-button', date);
    button.type = 'button';
    button.setAttribute('aria-label', `在沙盘查看 ${date} 的同一布局`);
    const treesMatch = scene.objects.filter((object) => object.kind === 'tree').every((tree) => treeTransmissions?.[tree.id] === undefined || Math.abs(treeTransmissions[tree.id] - tree.transmission) < 1e-10);
    if (date === scene.site.date && treesMatch) button.setAttribute('aria-current', 'date');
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
  scene.objects.filter((object) => object.kind === 'tree').forEach((tree) => {
    const row = element('tr', 'calendar-tree-result');
    const heading = element('th');
    heading.scope = 'row';
    heading.append(element('span', '', '树冠透射假设'), element('small', '', tree.id));
    row.append(heading);
    result.entries.forEach(({ treeTransmissions }) => {
      const value = treeTransmissions?.[tree.id] ?? tree.transmission;
      row.append(element('td', '', `${number(value * 100, 1)}% 透过`));
    });
    body.append(row);
  });
  table.append(body);
  container.replaceChildren(table);
}

export function renderTreeAssumptions(container, scene, dates, drafts, onInput) {
  const trees = scene.objects.filter((object) => object.kind === 'tree');
  if (trees.length === 0) {
    container.replaceChildren(element('p', 'calendar-empty', '当前场地没有树冠；日期比较仍可使用建筑与遮阳棚。'));
    return;
  }
  const table = element('table', 'calendar-tree-table');
  table.append(element('caption', '', '直射透射率：0% 全部遮挡，100% 全部透过。各日初值都来自当前场景，可自行修改；这些数值不代表现场测量。空白日期对应的输入不会采用。'));
  const head = element('thead');
  const headings = element('tr');
  const treeHeading = element('th', '', '树冠 / ID');
  treeHeading.scope = 'col';
  headings.append(treeHeading);
  dates.forEach((date, index) => {
    const cell = element('th', '', date || `日期${['一', '二', '三', '四'][index]}未填写`);
    cell.scope = 'col';
    headings.append(cell);
  });
  head.append(headings);
  table.append(head);
  const body = element('tbody');
  trees.forEach((tree) => {
    const row = element('tr');
    const heading = element('th');
    heading.scope = 'row';
    heading.append(element('span', '', `${tree.added ? '新增' : '既有'}树冠`), element('small', '', tree.id));
    row.append(heading);
    dates.forEach((date, index) => {
      const cell = element('td');
      const input = element('input');
      input.type = 'number';
      input.min = '0';
      input.max = '100';
      input.step = 'any';
      input.required = Boolean(date);
      input.disabled = !date;
      input.value = drafts[tree.id]?.[index] ?? String(tree.transmission * 100);
      input.setAttribute('aria-label', `${tree.id} · 日期${['一', '二', '三', '四'][index]}${date ? ` ${date}` : ''} · 直射透射率百分比`);
      input.addEventListener('input', () => onInput(tree.id, index, input.value));
      cell.append(input);
      row.append(cell);
    });
    body.append(row);
  });
  table.append(body);
  container.replaceChildren(table);
}
