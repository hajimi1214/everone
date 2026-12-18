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
  if (!Number.isInteger(hour) || !Number.isInteger(minutes) || hour > 24 || minutes > 59) return null;
  const result = hour + minutes / 60;
  return result <= 24 && minutes % 30 === 0 ? result : null;
}

function modelDescription(timeline, zoneId, hour) {
  if (!timeline) return '模型正在整理这一时刻。';
  const index = hour >= timeline.end
    ? timeline.slots.length - 1
    : timeline.slots.findIndex((slot) => hour >= slot.start && hour < slot.end);
  if (index < 0) return '模型没有对应的日间时段。';
  const zone = timeline.zones.find((candidate) => candidate.id === zoneId);
  const slot = zone?.slots[index];
  const interval = timeline.slots[index];
  if (!slot || !interval || !slot.occupied) return '模型：不在该活动组的假设时段。';
  if (!slot.daylight || slot.scheduledHours <= 0) return '模型：该活动时段没有日间直射。';
  const describeExposure = (exposure) => {
    const direct = Math.max(0, Math.min(1, exposure / slot.scheduledHours));
    return `${Math.round(direct * 100)}% 等效直射 / ${Math.round((1 - direct) * 100)}% 等效遮蔽`;
  };
  return `模型（${clock(interval.start)}–${clock(interval.end)}，现状 → 方案）：${describeExposure(slot.baselineExposureHours)} → ${describeExposure(slot.proposalExposureHours)}`;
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
  const results = document.querySelector('#field-observation-results');
  const exportButton = document.querySelector('#field-observation-export');
  const clearButton = document.querySelector('#field-observation-clear');
  const submitButton = document.querySelector('#field-observation-submit');
  let observations = [];
  let nextId = 1;
  let statusMessage = '';
  let statusTone = 'ready';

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
      modeled.textContent = modelDescription(timeline, observation.zoneId, observation.hour);
      item.append(heading, observed, modeled);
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
    renderZones(scene);
    const locked = Boolean(isBusy()) || Boolean(isPreview()) || scene.zones.length === 0;
    [zoneSelect, timeInput, stateSelect, noteInput, submitButton].forEach((element) => { element.disabled = locked; });
    exportButton.disabled = observations.length === 0 || Boolean(isBusy());
    clearButton.disabled = observations.length === 0 || Boolean(isBusy());
    if (isPreview()) {
      setStatus('日期预览是只读的；回到原场地后再记录现场观察。', 'caution');
    } else if (isBusy()) {
      setStatus('日照正在更新；更新完成后再记现场观察。', 'working');
    } else if (scene.zones.length === 0) {
      setStatus('先添加活动组，现场记录才有对应对象。');
    } else if (statusTone === 'working' || statusMessage === '日期预览是只读的；回到原场地后再记录现场观察。') {
      setStatus('记录你的观察，不修改模型。');
    } else if (statusMessage) {
      setStatus(statusMessage, statusTone);
    } else {
      setStatus('记录你的观察，不修改模型。');
    }
    renderRecords(scene);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (isBusy() || isPreview()) return;
    const scene = getScene();
    const hour = parseClock(timeInput.value);
    const zone = scene.zones.find((candidate) => candidate.id === zoneSelect.value);
    const stateEntry = observationStates.find(([value]) => value === stateSelect.value);
    const note = noteInput.value.trim();
    if (!zone || hour === null || !stateEntry) {
      setStatus('请选择活动组、半小时边界时刻和现场状态。', 'caution');
      return;
    }
    if (note.length > 500) {
      setStatus('补充说明最多 500 个字符。', 'caution');
      return;
    }
    observations.push({
      id: `observation-${nextId++}`,
      sceneId: scene.id,
      date: scene.site.date,
      zoneId: zone.id,
      zoneLabel: zone.label,
      hour,
      state: stateEntry[0],
      stateLabel: stateEntry[1],
      note
    });
    noteInput.value = '';
    setStatus(`已记下 ${zone.label} ${clock(hour)} 的现场观察。`);
    render();
    onChange();
  });

  exportButton.addEventListener('click', () => {
    if (!observations.length || isBusy()) return;
    onExport(structuredClone(observations), structuredClone(getScene()));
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

  function clear(message = '场景条件已变化；旧的现场记录已清除。') {
    observations = [];
    setStatus(message, 'caution');
    render();
  }

  function getRecords() {
    return structuredClone(observations);
  }

  function destroy() {
    observations = [];
    results.replaceChildren();
  }

  card.addEventListener('toggle', render);
  render();
  return { render, clear, getRecords, destroy };
}

export { modelDescription, parseClock };
