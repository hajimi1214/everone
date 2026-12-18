const observationStates = [
  ['sun', '直晒较多'],
  ['mixed', '明暗混合'],
  ['shade', '遮蔽较多'],
  ['unknown', '无法判断']
];

function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function parseClock(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minutes) || hour > 23 || minutes > 59) return null;
  const result = hour + minutes / 60;
  return result;
}

function modelDescription(timeline, zoneId, hour, activity) {
  if (!timeline) return '模型正在整理这一时刻。';
  const index = timeline.slots.findIndex((slot) => hour >= slot.start && hour < slot.end);
  if (index < 0) return '模型未覆盖这一时刻（仅 06:00–20:00）；现场记录仍保留原时刻，不作模型比较。';
  if (activity && (hour < activity.start || hour >= activity.end)) {
    return `模型：此刻不在该活动组的假设时段（${clock(activity.start)}–${clock(activity.end)}）；不作同刻比较。`;
  }
  const zone = timeline.zones.find((candidate) => candidate.id === zoneId);
  const slot = zone?.slots[index];
  const interval = timeline.slots[index];
  if (!slot || !interval || !slot.occupied) return '模型：不在该活动组的假设时段。';
  if (!slot.daylight || slot.scheduledHours <= 0) return '模型：对应时段未采到日间直射；不代表此刻的现场状况。';
  const describeExposure = (exposure) => {
    const direct = Math.max(0, Math.min(1, exposure / slot.scheduledHours));
    return `${Math.round(direct * 100)}% 等效直射 / ${Math.round((1 - direct) * 100)}% 等效遮蔽`;
  };
  return `模型（${clock(interval.start)}–${clock(interval.end)}，现状 → 方案）：${describeExposure(slot.baselineExposureHours)} → ${describeExposure(slot.proposalExposureHours)}。这是该时段占用部分的区域均值，不是 ${clock(hour)} 的瞬时值。`;
}

function createFieldObservationExport(records) {
  if (!Array.isArray(records)) throw new TypeError('现场记录必须是数组。');
  return {
    format: 'commonshade-field-observations',
    formatVersion: 2,
    observations: records.map(({ id, sceneId, sceneTitle, date, utcOffset, zoneId, zoneLabel, hour, state, stateLabel, note, modelSnapshot }) => ({
      id, sceneId, sceneTitle, date, utcOffset, zoneId, zoneLabel, hour, state, stateLabel, note,
      modelSnapshot: modelSnapshot ? { ...modelSnapshot } : null
    }))
  };
}

export function createFieldObservationView({
  document,
  getScene,
  getTimeline,
  isBusy = () => false,
  isPreview = () => false,
  onExport = () => {},
  onChange = () => {}
} = {}) {
  if (!document?.querySelector || typeof getScene !== 'function' || typeof getTimeline !== 'function') {
    throw new TypeError('现场核对需要文档和场景/时间读取器。');
  }

  const card = document.querySelector('#field-observation-card');
  const form = document.querySelector('#field-observation-form');
  const zoneSelect = document.querySelector('#field-observation-zone');
  const timeInput = document.querySelector('#field-observation-time');
  const stateSelect = document.querySelector('#field-observation-state');
  const noteInput = document.querySelector('#field-observation-note');
  const status = document.querySelector('#field-observation-status');
  const context = document.querySelector('#field-observation-context');
  const basis = document.querySelector('#field-observation-basis');
  const match = document.querySelector('#field-observation-match');
  const results = document.querySelector('#field-observation-results');
  const exportButton = document.querySelector('#field-observation-export');
  const clearButton = document.querySelector('#field-observation-clear');
  const submitButton = document.querySelector('#field-observation-submit');
  let observations = [];
  let nextId = 1;
  let statusMessage = '';
  let statusTone = 'ready';
  const sceneReferences = new Map();

  function setStatus(message, tone = 'ready') {
    statusMessage = message;
    statusTone = tone;
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function renderZones(scene) {
    const selected = zoneSelect.value;
    zoneSelect.replaceChildren(...scene.zones.map((zone) => {
      const option = document.createElement('option');
      option.value = zone.id;
      option.textContent = zone.label;
      return option;
    }));
    if (scene.zones.some((zone) => zone.id === selected)) zoneSelect.value = selected;
    else if (scene.zones[0]) zoneSelect.value = scene.zones[0].id;
  }

  function renderMatch() {
    const scene = getScene();
    if (!scene) return;
    const hour = parseClock(timeInput.value);
    const activity = scene.zones.find((zone) => zone.id === zoneSelect.value);
    if (isBusy() || isPreview() || !getTimeline()) {
      match.textContent = '回到可编辑场景并等日照更新完成后，显示对应模型时段。';
    } else if (hour === null || !activity) {
      match.textContent = '选择活动组，并填写实际观察的时、分；无需凑整半小时。';
    } else {
      match.textContent = modelDescription(getTimeline(), activity.id, hour, activity);
    }
  }

  function renderRecords(scene) {
    results.replaceChildren();
    if (!observations.length) {
      const empty = document.createElement('p');
      empty.className = 'field-observation-empty';
      empty.textContent = '还没有现场记录。记录只留在本页，刷新后会消失。';
      results.append(empty);
      return;
    }
    const timeline = getTimeline();
    observations.forEach((observation) => {
      const item = document.createElement('article');
      item.className = 'field-observation-item';
      const heading = document.createElement('h3');
      heading.textContent = `${observation.zoneLabel} · ${clock(observation.hour)}`;
      const observed = document.createElement('p');
      observed.textContent = `现场看到：${observation.stateLabel}`;
      const modeled = document.createElement('p');
      modeled.textContent = `记录时模型：${observation.modelSnapshot?.description ?? modelDescription(timeline, observation.zoneId, observation.hour)}`;
      item.append(heading, observed, modeled);
      const recordedContext = document.createElement('p');
      recordedContext.className = 'field-observation-context';
      recordedContext.textContent = `记录条件：${observation.date} · UTC${observation.utcOffset >= 0 ? '+' : ''}${observation.utcOffset}`;
      item.append(recordedContext);
      const sameContext = sceneReferences.get(observation.id) === scene
        && observation.sceneId === scene.id
        && observation.sceneTitle === scene.title
        && observation.date === scene.site.date
        && observation.utcOffset === scene.site.utcOffset;
      if (!sameContext) {
        const changed = document.createElement('p');
        changed.className = 'field-observation-context field-observation-context-changed';
        changed.textContent = '与当前场景不同；上面的模型快照仍是记录当时的结果。';
        item.append(changed);
      }
      if (observation.note) {
        const note = document.createElement('p');
        note.className = 'field-observation-note-text';
        note.textContent = `补充：${observation.note}`;
        item.append(note);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'field-observation-remove';
      remove.textContent = '删除这一条';
      remove.addEventListener('click', () => {
        observations = observations.filter((candidate) => candidate.id !== observation.id);
        sceneReferences.delete(observation.id);
        setStatus('已删除这一条现场记录。');
        render();
        onChange();
      });
      item.append(remove);
      results.append(item);
    });
  }

  function render() {
    const scene = getScene();
    if (!scene) return;
    const timeline = getTimeline();
    renderZones(scene);
    basis.textContent = `记录日期：${scene.site.date} · UTC${scene.site.utcOffset >= 0 ? '+' : ''}${scene.site.utcOffset}（场地固定偏移）· ${scene.title}。请确认与观察当天一致；日期不符时先用页首“修改日期、位置与时区”。这不是设备的当前日期或时间。`;
    renderMatch();
    const locked = Boolean(isBusy()) || Boolean(isPreview()) || scene.zones.length === 0 || !timeline;
    [zoneSelect, timeInput, stateSelect, noteInput, submitButton].forEach((element) => { element.disabled = locked; });
    exportButton.disabled = observations.length === 0 || Boolean(isBusy());
    clearButton.disabled = observations.length === 0 || Boolean(isBusy());
    if (isPreview()) {
      setStatus('日期预览是只读的；回到原场地后再记录现场观察。', 'caution');
    } else if (isBusy()) {
      setStatus('日照正在更新；更新完成后再记现场观察。', 'working');
    } else if (!timeline) {
      setStatus('日照还在更新；结果出现后再记现场观察。', 'working');
    } else if (scene.zones.length === 0) {
      setStatus('先添加活动组，现场记录才有对应对象。');
    } else if (statusTone === 'working' || statusMessage === '日期预览是只读的；回到原场地后再记录现场观察。') {
      setStatus('记录你的观察，不修改模型。');
    } else if (statusMessage) {
      setStatus(statusMessage, statusTone);
    } else {
      setStatus('记录你的观察，不修改模型。');
    }
    const changedCount = observations.filter((observation) => sceneReferences.get(observation.id) !== scene
      || observation.sceneId !== scene.id
      || observation.sceneTitle !== scene.title
      || observation.date !== scene.site.date
      || observation.utcOffset !== scene.site.utcOffset).length;
    context.textContent = changedCount
      ? `${changedCount} 条记录来自其他场景条件；不会被当前日期预览或编辑重新解释。`
      : '';
    renderRecords(scene);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (isBusy() || isPreview() || !getTimeline()) return;
    const scene = getScene();
    const hour = parseClock(timeInput.value);
    const zone = scene.zones.find((candidate) => candidate.id === zoneSelect.value);
    const stateEntry = observationStates.find(([value]) => value === stateSelect.value);
    const note = noteInput.value.trim();
    if (!zone || hour === null || !stateEntry) {
      setStatus('请选择活动组、有效的现场时刻（00:00–23:59）和现场状态。', 'caution');
      return;
    }
    if (note.length > 500) {
      setStatus('补充说明最多 500 个字符。', 'caution');
      return;
    }
    const timeline = getTimeline();
    const id = `observation-${nextId++}`;
    observations.push({
      id,
      sceneId: scene.id,
      sceneTitle: scene.title,
      date: scene.site.date,
      utcOffset: scene.site.utcOffset,
      zoneId: zone.id,
      zoneLabel: zone.label,
      hour,
      state: stateEntry[0],
      stateLabel: stateEntry[1],
      note,
      modelSnapshot: {
        description: modelDescription(timeline, zone.id, hour, zone),
        stepMinutes: timeline.stepMinutes ?? 30,
        cellSize: 2
      }
    });
    sceneReferences.set(id, scene);
    noteInput.value = '';
    setStatus(`已记下 ${zone.label} ${clock(hour)} 的现场观察。`);
    render();
    onChange();
  });

  exportButton.addEventListener('click', () => {
    if (!observations.length || isBusy()) return;
    onExport(createFieldObservationExport(observations));
  });

  clearButton.addEventListener('click', () => {
    if (!observations.length || isBusy()) return;
    const confirm = document.defaultView?.confirm;
    if (typeof confirm === 'function' && !confirm('清空本页现场记录？未导出的记录会消失。')) return;
    observations = [];
    setStatus('本页现场记录已清空。');
    render();
    onChange();
  });

  function getRecords() {
    return structuredClone(observations);
  }

  function destroy() {
    observations = [];
    sceneReferences.clear();
    results.replaceChildren();
  }

  card.addEventListener('toggle', render);
  [zoneSelect, timeInput].forEach((element) => {
    element.addEventListener('input', renderMatch);
    element.addEventListener('change', renderMatch);
  });
  render();
  return { render, getRecords, destroy };
}

export { createFieldObservationExport, modelDescription, parseClock };
