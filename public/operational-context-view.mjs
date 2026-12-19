const contextTags = [
  ['wait', '必须等待'],
  ['seat', '座椅或停留点'],
  ['queue', '排队或候车区'],
  ['access', '通行/无障碍约束'],
  ['maintenance', '维护责任'],
  ['future', '未来需求']
];

export function createOperationalContextExport(records) {
  if (!Array.isArray(records)) throw new TypeError('运营背景记录必须是数组。');
  return {
    format: 'commonshade-operational-context',
    formatVersion: 1,
    records: records.map(({ id, sceneId, sceneTitle, date, utcOffset, zoneId, zoneLabel, tags, tagLabels, note }) => ({
      id, sceneId, sceneTitle, date, utcOffset, zoneId, zoneLabel, tags: [...tags], tagLabels: [...tagLabels], note
    }))
  };
}

function sceneSignature(scene) {
  return JSON.stringify(scene);
}

export function createOperationalContextView({ document, getScene, isBusy = () => false, isPreview = () => false, onExport = () => {}, onChange = () => {} } = {}) {
  if (!document?.querySelector || typeof getScene !== 'function') throw new TypeError('运营背景记录需要文档和场景读取器。');
  const form = document.querySelector('#operational-context-form');
  const zoneSelect = document.querySelector('#operational-context-zone');
  const noteInput = document.querySelector('#operational-context-note');
  const basis = document.querySelector('#operational-context-basis');
  const status = document.querySelector('#operational-context-status');
  const context = document.querySelector('#operational-context-context');
  const results = document.querySelector('#operational-context-results');
  const exportButton = document.querySelector('#operational-context-export');
  const clearButton = document.querySelector('#operational-context-clear');
  const submitButton = document.querySelector('#operational-context-submit');
  const tagInputs = () => [...form.querySelectorAll('input[name="operational-context-tag"]')];
  let records = [];
  let nextId = 1;
  let statusMessage = '';
  const sceneReferences = new Map();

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
    if (!records.length) {
      const empty = document.createElement('p');
      empty.className = 'operational-context-empty';
      empty.textContent = '还没有运营背景记录。记录只留在本页，刷新后会消失。';
      results.append(empty);
      return;
    }
    records.forEach((record) => {
      const item = document.createElement('article');
      item.className = 'operational-context-item';
      const heading = document.createElement('h3');
      heading.textContent = record.zoneLabel + ' · ' + (record.tagLabels.join('、') || '补充说明');
      const note = document.createElement('p');
      note.textContent = record.note ? '补充：' + record.note : '没有补充说明。';
      const saved = document.createElement('p');
      saved.className = 'operational-context-recorded';
      saved.textContent = '记录条件：' + record.date + ' · UTC' + (record.utcOffset >= 0 ? '+' : '') + record.utcOffset + ' · ' + record.sceneTitle;
      item.append(heading, note, saved);
      const same = sceneReferences.get(record.id) === sceneSignature(scene)
        && record.sceneId === scene.id
        && record.sceneTitle === scene.title
        && record.date === scene.site.date
        && record.utcOffset === scene.site.utcOffset;
      if (!same) {
        const changed = document.createElement('p');
        changed.className = 'operational-context-changed';
        changed.textContent = '与当前场景不同；上面的背景仍是记录当时的条件。';
        item.append(changed);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'operational-context-remove';
      remove.textContent = '删除这一条';
      remove.disabled = Boolean(isBusy()) || Boolean(isPreview());
      remove.addEventListener('click', () => {
        if (isBusy() || isPreview()) return;
        records = records.filter((candidate) => candidate.id !== record.id);
        sceneReferences.delete(record.id);
        statusMessage = '已删除这一条运营背景。';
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
    [zoneSelect, noteInput, submitButton, ...tagInputs()].forEach((element) => { element.disabled = locked; });
    exportButton.disabled = records.length === 0 || Boolean(isBusy());
    clearButton.disabled = records.length === 0 || Boolean(isBusy()) || Boolean(isPreview());
    basis.textContent = isPreview()
      ? '日期预览是只读的；回到原场地后再记录运营背景。'
      : '记录条件：' + scene.site.date + ' · UTC' + (scene.site.utcOffset >= 0 ? '+' : '') + scene.site.utcOffset + '（场地固定偏移）· ' + scene.title + '。背景不会进入日照计算。';
    status.textContent = isPreview() ? '日期预览只读；背景记录不会被当前预览改写。'
      : isBusy() ? '场景正在更新；更新完成后再记录运营背景。'
        : scene.zones.length ? statusMessage || '记录运营背景，不修改模型。' : '先添加活动组，运营背景才有对应对象。';
    const signature = sceneSignature(scene);
    const changedCount = records.filter((record) => sceneReferences.get(record.id) !== signature
      || record.sceneId !== scene.id
      || record.sceneTitle !== scene.title
      || record.date !== scene.site.date
      || record.utcOffset !== scene.site.utcOffset).length;
    context.textContent = changedCount ? changedCount + ' 条记录来自其他场景条件；不会被当前编辑重新解释。' : '';
    renderRecords(scene);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (isBusy() || isPreview()) return;
    const scene = getScene();
    const zone = scene?.zones.find((candidate) => candidate.id === zoneSelect.value);
    const selected = tagInputs().filter((input) => input.checked).map((input) => input.value);
    const note = noteInput.value.trim();
    if (!zone || (!selected.length && !note)) {
      statusMessage = '请选择至少一个背景，或写下补充说明；也可以不记录。';
      status.textContent = statusMessage;
      return;
    }
    if (note.length > 500) {
      statusMessage = '补充说明请控制在 500 字以内；尚未记录。';
      status.textContent = statusMessage;
      return;
    }
    const labels = selected.map((value) => contextTags.find(([key]) => key === value)?.[1] ?? value);
    const id = 'context-' + nextId++;
    records.push({ id, sceneId: scene.id, sceneTitle: scene.title, date: scene.site.date, utcOffset: scene.site.utcOffset, zoneId: zone.id, zoneLabel: zone.label, tags: selected, tagLabels: labels, note });
    sceneReferences.set(id, sceneSignature(scene));
    noteInput.value = '';
    tagInputs().forEach((input) => { input.checked = false; });
    statusMessage = '已记下 ' + zone.label + ' 的运营背景。';
    render();
    onChange();
  });

  exportButton.addEventListener('click', () => { if (records.length && !isBusy()) onExport(createOperationalContextExport(records)); });
  clearButton.addEventListener('click', () => {
    if (!records.length || isBusy() || isPreview()) return;
    if (document.defaultView?.confirm && !document.defaultView.confirm('清空本页运营背景？未导出的记录会消失。')) return;
    records = [];
    sceneReferences.clear();
    statusMessage = '本页运营背景已清空。';
    render();
    onChange();
  });
  render();
  return { render, getRecords: () => records.map((record) => ({ ...record, tags: [...record.tags], tagLabels: [...record.tagLabels] })) };
}
