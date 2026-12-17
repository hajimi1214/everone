import { compareRouteAtTime } from './engine/route.mjs';

const number = (value, digits = 1) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);

function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function offsetLabel(offset) {
  const minutes = Math.round(Math.abs(offset) * 60);
  return `UTC${offset < 0 ? '−' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function colour(transmission) {
  return `rgb(${Math.round(78 + 128 * transmission)}, ${Math.round(132 + 19 * transmission)}, ${Math.round(128 - 35 * transmission)})`;
}

export function createRouteStudy({ document, getScene, getHour, getLayer, isBusy, isPreview, preparePick, onChange }) {
  const find = (selector) => document.querySelector(selector);
  let start = null;
  let end = null;
  let pick = null;
  let cursor = null;
  let result = null;
  let resultKey = null;
  let error = '';
  let inputError = '';
  let renderedKey = null;

  function element(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function writeCoordinates() {
    for (const [name, point] of [['start', start], ['end', end]]) {
      for (const axis of ['x', 'z']) find(`#route-${name}-${axis}`).value = point ? String(point[axis]) : '';
    }
  }

  function drawProfile() {
    const target = find('#route-results');
    target.replaceChildren();
    if (!result) return;
    if (result.status === 'no-sun') {
      target.append(element('p', '此刻太阳不在地平线上方；两侧直射等效长度均为 0 米，遮挡比较不适用。不是设施带来的“全程遮阴”。', 'route-no-sun'));
      return;
    }
    const metrics = element('div', undefined, 'route-metrics');
    for (const [name, value] of [['现状', result.baseline], ['方案', result.proposal]]) {
      const column = element('div');
      column.append(element('span', name), element('strong', `${number(value.equivalentSunlitMetres)} m`), element('span', `直射等效长度 · 平均透射 ${number(value.meanTransmission * 100)}%`), element('span', `最长采样正透射段 ${number(value.longestSunlitSegmentMetres)} m`));
      metrics.append(column);
    }
    const profiles = element('div', undefined, 'route-profiles');
    const scale = element('div', undefined, 'route-scale');
    scale.append(element('span', '起点 · 0 m'), element('span', `终点 · ${number(result.lengthMetres)} m`));
    for (const [label, field] of [['现状', 'baselineTransmission'], ['方案', 'proposalTransmission']]) {
      const row = element('div', undefined, 'route-profile-row');
      const strip = element('div', undefined, 'route-profile');
      strip.setAttribute('role', 'img');
      strip.setAttribute('aria-label', `${label}从起点到终点的瞬时直射透射剖面；平均 ${number(result[label === '现状' ? 'baseline' : 'proposal'].meanTransmission * 100)}%，每段不超过 0.5 米`);
      for (const sample of result.samples) {
        const segment = element('i');
        segment.style.backgroundColor = colour(sample[field]);
        segment.style.flexGrow = String(sample.toMetres - sample.fromMetres);
        segment.title = `${number(sample.fromMetres, 2)}–${number(sample.toMetres, 2)} m · 直射透射 ${number(sample[field] * 100)}%`;
        strip.append(segment);
      }
      row.append(element('span', label), strip);
      profiles.append(row);
    }
    const delta = result.avoidedEquivalentSunlitMetres;
    const change = Math.abs(delta) < 1e-9 ? '两侧直射等效长度相同。'
      : `相较现状，方案直射等效长度${delta > 0 ? '减少' : '增加'} ${Math.abs(delta) < 0.05 ? '<0.05' : number(Math.abs(delta))} 米。`;
    target.append(metrics, scale, profiles, element('p', `${change} 最长段只合并未舍入透射率严格大于零的相邻采样格；任意微小的正透射也计入。它是每格不超过 0.5 米的采样估计，不设健康或安全阈值，也不表示行走期间累计日晒。`, 'route-interpretation'));
  }

  function render() {
    const scene = getScene();
    const hour = getHour();
    const busy = isBusy();
    const visible = getLayer() === 'shadows';
    if (!visible) pick = null;
    if (pick && cursor) cursor = { x: Math.max(0, Math.min(scene.bounds.width, cursor.x)), z: Math.max(0, Math.min(scene.bounds.depth, cursor.z)) };
    const key = JSON.stringify([scene, hour, start, end]);
    if (busy) {
      result = null;
      resultKey = null;
    } else if (start && end && key !== resultKey) {
      resultKey = key;
      result = null;
      error = '';
      try { result = compareRouteAtTime(scene, { start, end }, hour); }
      catch (failure) { error = failure.message; }
    }
    if (resultKey !== renderedKey) {
      drawProfile();
      renderedKey = resultKey;
    }
    find('#route-pick').disabled = busy;
    find('#route-apply').disabled = busy;
    find('#route-cancel').hidden = !pick;
    find('#route-clear').disabled = !start && !end && !pick && !inputError;
    find('#route-coordinate-form').querySelectorAll('input').forEach((input) => {
      input.disabled = busy;
      input.max = input.id.endsWith('-x') ? scene.bounds.width : scene.bounds.depth;
    });
    const status = find('#route-status');
    status.dataset.tone = inputError || error ? 'caution' : 'neutral';
    status.textContent = !visible ? '全天暴露分布与瞬时剖面不是同一指标；请切回“日影”查看连线。端点仍保留。'
      : busy ? '场景正在计算；暂不显示旧剖面。计算完成后会使用最新条件更新。'
        : inputError || error || (pick === 'start' ? `起点光标 x=${number(cursor?.x ?? scene.bounds.width / 2)}、z=${number(cursor?.z ?? scene.bounds.depth / 2)} 米；方向键移动 0.5 米（Shift 2 米），Enter 确认，也可点地面或填写坐标。Esc 取消。`
          : pick === 'end' ? `终点光标 x=${number(cursor?.x ?? start.x)}、z=${number(cursor?.z ?? start.z)} 米；方向键移动 0.5 米（Shift 2 米），Enter 确认，也可点地面或填写坐标。连线不可接触建筑。`
            : result ? `${isPreview() ? '日期预览 · ' : ''}${scene.site.date} ${clock(hour)} · ${offsetLabel(scene.site.utcOffset)} · 连线 ${number(result.lengthMetres)} 米。`
              : '这是一条地面检测线，不是道路。点击取点或填写两端坐标；不会修改你的场地。');
    find('#route-results').hidden = !visible || busy || !result || Boolean(inputError) || Boolean(pick);
    find('#route-legend').hidden = !visible || !result || result.status !== 'ready' || Boolean(inputError) || Boolean(pick) || busy;
    if (!visible || (!start && !pick)) return null;
    return { start, end, cursor, pick, disabled: busy, result: inputError || pick ? null : result };
  }

  function clear() {
    start = null;
    end = null;
    cursor = null;
    pick = null;
    result = null;
    resultKey = null;
    renderedKey = null;
    error = '';
    inputError = '';
    find('#route-results').replaceChildren();
    writeCoordinates();
  }

  function point(value) {
    if (!pick || isBusy()) return;
    inputError = '';
    if (pick === 'start') {
      start = { ...value };
      end = null;
      pick = 'end';
      cursor = { ...start };
    } else {
      try {
        const checked = compareRouteAtTime(getScene(), { start, end: value }, getHour());
        end = { ...value };
        cursor = { ...end };
        result = checked;
        resultKey = null;
        pick = null;
      } catch (failure) { inputError = failure.message; }
    }
    writeCoordinates();
    onChange();
  }

  find('#route-pick').addEventListener('click', () => {
    if (isBusy()) return;
    clear();
    pick = 'start';
    const scene = getScene();
    cursor = { x: scene.bounds.width / 2, z: scene.bounds.depth / 2 };
    preparePick();
    onChange();
    document.querySelector('#site-viewport').scrollIntoView({ block: 'center' });
    document.querySelector('#site-svg').focus({ preventScroll: true });
  });
  find('#route-clear').addEventListener('click', () => { clear(); onChange(); });
  find('#route-cancel').addEventListener('click', cancelPick);
  find('#route-coordinate-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (isBusy()) return;
    const candidate = {};
    try {
      for (const name of ['start', 'end']) {
        candidate[name] = {};
        for (const axis of ['x', 'z']) {
          const input = find(`#route-${name}-${axis}`);
          if (input.value.trim() === '') throw new Error(`请填写${name === 'start' ? '起点' : '终点'} ${axis} 坐标；空白不是 0。`);
          candidate[name][axis] = Number(input.value);
        }
      }
      compareRouteAtTime(getScene(), candidate, getHour());
      start = candidate.start;
      end = candidate.end;
      cursor = { ...end };
      pick = null;
      resultKey = null;
      inputError = '';
      preparePick();
      writeCoordinates();
    } catch (failure) {
      inputError = `连线没有应用：${failure.message} 已接受的端点保持不变。`;
      writeCoordinates();
    }
    onChange();
  });

  function moveCursor(point) {
    if (!pick || isBusy() || !Number.isFinite(point?.x) || !Number.isFinite(point?.z)) return;
    const scene = getScene();
    cursor = { x: Math.max(0, Math.min(scene.bounds.width, point.x)), z: Math.max(0, Math.min(scene.bounds.depth, point.z)) };
    inputError = '';
    onChange();
  }

  function cancelPick() {
    if (pick === 'end' && !end) start = null;
    pick = null;
    cursor = null;
    inputError = '';
    writeCoordinates();
    onChange();
  }

  return { render, clear, point, moveCursor, hasRoute: () => Boolean(start || end), cancelPick, isPicking: () => Boolean(pick) };
}
