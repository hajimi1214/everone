const format = (value, digits = 1) => new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: digits,
  maximumFractionDigits: digits
}).format(value);

function difference(value) {
  if (value !== 0 && Math.abs(value) < 0.005) return '<0.01';
  return format(value, 2);
}

const kindLabels = { tree: '树冠', sail: '遮阳棚', building: '建筑' };

export function createMarginalView({ document }) {
  const find = (selector) => document.querySelector(selector);
  const run = find('#facility-removal-run');
  const status = find('#facility-removal-status');
  const results = find('#facility-removal-results');

  function element(tagName, text, className) {
    const node = document.createElement(tagName);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function clearResults() {
    results.replaceChildren();
    results.hidden = true;
  }

  function render({ scene, result, busy = false, message = '' }) {
    const added = scene?.objects.filter((object) => object.added) ?? [];
    run.disabled = busy || added.length === 0;
    status.dataset.tone = message ? 'caution' : 'neutral';
    status.textContent = busy ? '正在逐一移除新增设施并重算全日活动人时…'
      : message || (added.length ? '这项分析不会改变当前方案。' : '当前摆法没有新增设施；先放置或比较一座树冠、遮阳棚。');
    clearResults();
    if (!result || busy || result.status !== 'ready') return;

    const aggregate = result.totalAvoidedPersonHours > 0
      ? `整套方案比现状少 ${format(result.totalAvoidedPersonHours, 2)} 直射人时`
      : result.totalAvoidedPersonHours < 0
        ? `整套方案比现状多 ${format(Math.abs(result.totalAvoidedPersonHours), 2)} 直射人时`
        : '整套方案与现状的总直射人时相同';
    const summary = element('p', `${aggregate}。每张卡片问的是：保持其他新增设施不动，只移除这一件时，逐组人时会怎样。`);
    const cards = element('div', undefined, 'facility-removal-list');
    for (const facility of result.facilities) {
      const card = element('article', undefined, 'facility-removal-item');
      const title = element('h3', `${kindLabels[facility.kind] ?? '新增设施'} · ${format(facility.width)} × ${format(facility.depth)} m`);
      const position = element('p', `场地中心 x=${format(facility.x)}、z=${format(facility.z)} m · 高 ${format(facility.height)} m · 直射透射 ${format(facility.transmission * 100, 0)}%`);
      const headline = element('p', `当前方案全体 ${format(result.proposalTotalPersonHours)} 人时；移除后 ${format(facility.withoutFacilityProposalPersonHours)}。条件差值 ${difference(facility.conditionalAvoidedPersonHours)} 人时。`, 'facility-removal-total');
      const groups = element('ul', undefined, 'facility-removal-zones');
      for (const zone of facility.zones) {
        const source = scene.zones.find((candidate) => candidate.id === zone.zoneId);
        const shade = !zone.active ? source?.people === 0 ? '设定人数为 0，不计人时' : '没有模型日间占用，遮蔽比例不适用'
          : zone.proposalShadeFraction === null || zone.withoutFacilityShadeFraction === null
            ? '遮蔽比例不适用'
            : `遮蔽 ${format(zone.withoutFacilityShadeFraction * 100)}% → ${format(zone.proposalShadeFraction * 100)}%`;
        const impact = zone.conditionalAvoidedPersonHours > 0
          ? `当前方案少 ${difference(zone.conditionalAvoidedPersonHours)} 人时`
          : zone.conditionalAvoidedPersonHours < 0
            ? `当前方案多 ${difference(Math.abs(zone.conditionalAvoidedPersonHours))} 人时`
            : '移除差值 0.00 人时';
        groups.append(element('li', `${source?.label ?? zone.zoneId} · ${format(source?.people ?? 0, 0)} 人 · ${format(source?.start ?? 0)}–${format(source?.end ?? 0)} · ${shade} · 移除后 ${format(zone.withoutFacilityPersonHours)}、当前 ${format(zone.proposalPersonHours)} 人时；${impact}`));
      }
      card.append(title, position, headline, groups);
      cards.append(card);
    }
    results.append(summary, cards, element('p', result.note, 'facility-removal-note'));
    results.hidden = false;
  }

  return { render };
}
