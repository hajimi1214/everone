import { captureLayout, checkLayoutCompatibility, compareLayouts } from './layouts.mjs';

const epsilon = 1e-9;

function number(value, digits = 1) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}

function signed(value, unit) {
  if (Math.abs(value) < epsilon) return `不变（0 ${unit}）`;
  const magnitude = Math.abs(value);
  return `${value > 0 ? '+' : '−'}${magnitude < 0.05 ? '<0.05' : number(magnitude)} ${unit}`;
}

export function createLayoutStudy({ document, getScene, isPreview, isBusy, onLoad }) {
  const find = (selector) => document.querySelector(selector);
  const snapshots = { a: null, b: null };
  let result = null;
  let lastMessage = '';

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function availability() {
    if (isPreview()) return { compatible: false, reason: '日期预览只读。请先回到原场地，再记录或载入手工摆法。' };
    const reference = snapshots.a ?? snapshots.b;
    if (!reference) return { compatible: true, reason: '' };
    return checkLayoutCompatibility(reference, getScene());
  }

  function renderResult() {
    const container = find('#layout-study-results');
    container.replaceChildren();
    if (!result) return;
    const source = result.a.scene;
    const baseline = result.a.comparison.baseline.totalPersonHours;
    const totalA = result.a.comparison.proposal.totalPersonHours;
    const totalB = result.b.comparison.proposal.totalPersonHours;
    const summary = element('p', `全体直射人时：共同现状 ${number(baseline)} · A ${number(totalA)} · B ${number(totalB)}。B 相对 A ${signed(result.totalPersonHoursChange, '人时')}。`, 'layout-study-total');
    const cards = element('div', undefined, 'layout-study-groups');
    for (const row of result.zones) {
      const zone = source.zones.find((item) => item.id === row.id);
      const card = element('article', undefined, 'layout-study-group');
      const heading = element('h3', zone.label);
      const assumption = element('p', `${zone.people} 人 · 活动区面积平均；不是个人轨迹`, 'layout-study-context');
      const values = element('dl');
      for (const [label, shadeFraction, personHours] of [
        ['现状', row.baselineShadeFraction, row.baselinePersonHours],
        ['A', row.aShadeFraction, row.aPersonHours],
        ['B', row.bShadeFraction, row.bPersonHours]
      ]) {
        const column = element('div');
        column.append(element('dt', label), element('dd', row.active ? `${number(shadeFraction * 100)}% 遮蔽` : '遮蔽比例不适用'), element('dd', `${number(personHours)} 直射人时`));
        values.append(column);
      }
      const change = element('p', row.active
        ? `B − A：遮蔽 ${signed(row.shadeFractionChange * 100, '个百分点')}；直射 ${signed(row.personHoursChange, '人时')}。`
        : zone.people > 0 ? '无模型日间占用；不将该组作为遮蔽受益组。' : '人数为 0；不计入全体直射人时。', 'layout-study-change');
      change.dataset.tone = row.active && row.personHoursChange > epsilon ? 'more-sun' : 'neutral';
      card.append(heading, assumption, values, change);
      cards.append(card);
    }
    container.append(summary, cards);
  }

  function render() {
    const current = getScene();
    if (!current) return;
    const status = availability();
    const busy = isBusy();
    for (const slot of ['a', 'b']) {
      const label = slot.toUpperCase();
      const snapshot = snapshots[slot];
      const save = find(`#layout-study-save-${slot}`);
      save.textContent = snapshot ? `用当前更新 ${label}` : `记下当前为 ${label}`;
      save.disabled = busy || !status.compatible;
      find(`#layout-study-load-${slot}`).disabled = busy || !status.compatible || !snapshot;
      const facilities = snapshot?.objects.filter((object) => object.added) ?? [];
      find(`#layout-study-slot-${slot}`).textContent = !snapshot ? '还没有记录'
        : `已记录 · ${facilities.length} 座新增设施 · ${snapshot.site.date}`;
    }
    find('#layout-study-reset').disabled = !snapshots.a && !snapshots.b;
    const output = find('#layout-study-status');
    output.dataset.tone = status.compatible ? 'neutral' : 'caution';
    output.textContent = !status.compatible
      ? `${status.reason} 两份记录仍在；恢复共同条件，或清空后重新记录。`
      : busy ? '场景正在计算；完成后可记录或载入摆法。'
        : lastMessage || (result ? '两份摆法使用相同活动假设和新增设施配置。不自动评判哪一版更好。'
          : snapshots.a || snapshots.b ? '已留住一版。移动新增棚或树冠后，再记下另一版；只改变摆位，不改变共同假设。'
            : '先记下一版，再移动新增棚或树冠，记下另一版。记录不会替换当前场景。');
    find('#layout-study-results').hidden = !result || !status.compatible;
  }

  function save(slot) {
    if (isBusy() || !availability().compatible) return;
    try {
      const next = captureLayout(getScene());
      const other = snapshots[slot === 'a' ? 'b' : 'a'];
      const pair = other ? compareLayouts(slot === 'a' ? next : other, slot === 'b' ? next : other) : null;
      snapshots[slot] = next;
      result = pair;
      lastMessage = '';
      renderResult();
      render();
    } catch (error) {
      lastMessage = `没有记录：${error.message}；原来的记录仍保留。`;
      render();
    }
  }

  function load(slot) {
    if (isBusy() || !availability().compatible || !snapshots[slot]) return;
    if (onLoad(captureLayout(snapshots[slot]), slot.toUpperCase())) {
      lastMessage = `已载入 ${slot.toUpperCase()} 到主沙盘；可撤销。继续试摆不会改写这份记录。`;
      render();
    }
  }

  for (const slot of ['a', 'b']) {
    find(`#layout-study-save-${slot}`).addEventListener('click', () => save(slot));
    find(`#layout-study-load-${slot}`).addEventListener('click', () => load(slot));
  }
  find('#layout-study-reset').addEventListener('click', () => {
    snapshots.a = null;
    snapshots.b = null;
    result = null;
    lastMessage = '两份会话记录已清空；当前场景与撤销记录没有改动。';
    renderResult();
    render();
  });

  return {
    render,
    reportInput() {
      if (!result || !availability().compatible) return undefined;
      return { a: captureLayout(snapshots.a), b: captureLayout(snapshots.b) };
    }
  };
}
