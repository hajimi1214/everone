import { sunPosition } from './engine/solar.mjs';
import { createWorldView } from './world.mjs';
import { sampleScene, cloneScene } from './presets.mjs';
import { validateProject, parseProject, saveProject, loadSavedProject, exportProject } from './project.mjs';
import { createTimelineView } from './timeline-view.mjs';
import { compareOccupancyRanges } from './engine/sensitivity.mjs';
import { compareDates } from './engine/calendar.mjs';
import { summarizeDistribution } from './distribution.mjs';
import { compareResolutions } from './engine/resolution.mjs';
import { compareTemporalSensitivity } from './engine/temporal-sensitivity.mjs';
import { comparePlans } from './engine/analysis.mjs';
import { compareFacilityRemovalEffects } from './engine/marginal.mjs';
import { renderDateComparison, renderTreeAssumptions } from './calendar-view.mjs';
import { createExperience } from './experience-view.mjs';
import { createLayoutStudy } from './layout-study-view.mjs';
import { createRouteStudy } from './route-view.mjs';
import { createMarginalView } from './marginal-view.mjs';
import { createZonePatternStudy } from './zone-pattern-view.mjs';
import { createZoneContinuityStudy } from './zone-continuity-view.mjs';
import { createFieldObservationView } from './field-observation-view.mjs';
import { createOperationalContextView } from './operational-context-view.mjs';
import { applyPlacePreset, placePresets } from './place-presets.mjs';
import { createBlankTryDraft, loadTrySample, resolveTrySession } from './try-session.mjs';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const analysisOptions = { stepMinutes: 30, cellSize: 2 };
const zoneColors = ['#d5815a', '#d5ae67', '#819d9c', '#8c89aa', '#789d78'];
const zoneLabels = ['活动区', '社区花园', '临时等候'];
const state = {
  scene: null,
  trySession: null,
  tryInitialScene: null,
  layer: 'shadows',
  baseline: false,
  hour: 12,
  objective: 'fair',
  facilityCount: 2,
  facilityKind: 'sail',
  shadeFloorPercent: null,
  selectedId: null,
  placing: null,
  comparison: null,
  timeline: null,
  analysisBusy: false,
  optimizerBusy: false,
  planRequestId: 0,
  analysisRevision: 0,
  worker: null,
  pendingTasks: new Map(),
  taskId: 0,
  toastTimer: null,
  zoneEditorId: null,
  objectEditorId: null,
  explanation: '',
  appliedObjective: 'manual',
  alternatives: null,
  floorResult: null,
  sensitivityPercent: 25,
  calendar: null,
  calendarBusy: false,
  calendarRequestId: 0,
  calendarYear: null,
  calendarDefaults: null,
  calendarTreeMode: false,
  calendarTransmissionDrafts: Object.create(null),
  calendarPreview: null,
  resolutionRequestId: 0,
  resolutionBusy: false,
  resolution: null,
  temporalSensitivityRequestId: 0,
  temporalSensitivityBusy: false,
  temporalSensitivityWorkerTimedOut: false,
  temporalSensitivity: null,
  optimizerSensitivityRequestId: 0,
  optimizerSensitivityBusy: false,
  optimizerSensitivityWorkerTimedOut: false,
  optimizerSensitivity: null,
  occupancyWindowRequestId: 0,
  occupancyWindowBusy: false,
  occupancyWindowWorkerTimedOut: false,
  occupancyWindowResult: null,
  occupancyWindowRevision: 0,
  facilityRemovalWorkerTimedOut: false,
  facilityRemovalBusy: false,
  facilityRemovalRequestId: 0,
  facilityRemovalResult: null,
  facilityRemovalMessage: '',
  marginalView: null,
  history: [],
  lastMoveId: null,
  lastMoveAt: 0,
  layoutStudy: null,
  routeStudy: null,
  zonePatternStudy: null,
  zoneContinuityStudy: null,
  fieldObservationView: null,
  operationalContextView: null,
  siteDialog: null
};

const objectNames = { tree: '树冠', sail: '遮阳棚', building: '建筑' };

function makeScene() {
  const saved = loadSavedProject();
  const candidate = saved ?? cloneScene(sampleScene);
  const issues = validateProject(candidate);
  return issues.length === 0 ? candidate : cloneScene(sampleScene);
}

function persistScene(scene) {
  if (state.trySession?.mode === 'temporary') {
    const issues = validateProject(scene);
    if (issues.length) throw new Error(`临时场景没有更新：${issues[0].path} ${issues[0].message}`);
    return;
  }
  saveProject(scene);
}

function formatHour(hour) {
  const totalMinutes = Math.round(hour * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatNumber(value, digits = 1) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(value);
}

function formatChange(value) {
  const magnitude = Math.abs(value);
  if (magnitude > 1e-9 && magnitude < .01) return '<0.01';
  return formatNumber(magnitude, magnitude < .1 ? 2 : 1);
}

function readableDate(date) {
  const parsed = new Date(`${date}T12:00:00Z`);
  return new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit', timeZone: 'UTC' }).format(parsed).toUpperCase();
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3400);
}

function setStateLabel(message, tone = 'ready') {
  const label = $('#analysis-status');
  label.classList.toggle('is-working', tone === 'working');
  label.classList.toggle('has-error', tone === 'error');
  label.querySelector('span:last-child').textContent = message;
}

function rememberScene() {
  if (!state.scene) return;
  state.history.push(structuredClone(state.scene));
  if (state.history.length > 24) state.history.shift();
  $('#undo-button').disabled = state.history.length === 0;
}

function activeScene() {
  if (!state.scene || !state.calendarPreview) return state.scene;
  const effectiveTransmission = state.calendarPreview.treeTransmissions ?? {};
  return {
    ...state.scene,
    site: { ...state.scene.site, date: state.calendarPreview.date },
    objects: state.scene.objects.map((object) => object.kind === 'tree' && effectiveTransmission[object.id] !== undefined
      ? { ...object, transmission: effectiveTransmission[object.id] }
      : object)
  };
}

function replaceScene(nextScene, message = '', remember = true, configure = null) {
  const issues = validateProject(nextScene);
  if (issues.length) {
    notify(`场景没有保存：${issues[0].path} ${issues[0].message}`);
    return false;
  }
  const acceptedScene = structuredClone(nextScene);
  try { persistScene(acceptedScene); }
  catch (error) { notify(error.message || '无法保存；当前布置保持不变'); return false; }
  if (remember) rememberScene();
  state.planRequestId += 1;
  state.scene = acceptedScene;
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
  clearFacilityRemoval('场地条件已变化；旧的逐设施反事实已清除。');
  state.selectedId = null;
  state.placing = null;
  state.comparison = null;
  state.timeline = null;
  clearOccupancyWindows();
  state.explanation = '';
  state.appliedObjective = 'manual';
  state.alternatives = null;
  state.floorResult = null;
  $('#tradeoff-card').hidden = true;
  resetCalendarTreeAssumptions();
  clearCalendar({ recalculatePreview: false });
  state.lastMoveId = null;
  $('#report-button').disabled = true;
  state.zoneEditorId = null;
  closeZoneEditor();
  closeObjectEditor();
  configure?.();
  updateStaticText(true);
  renderActivities();
  syncPlacementButtons();
  renderWorld();
  requestAnalysis(message);
  return true;
}

function adoptExperience({ scene, objective, hour }) {
  if (!['fair', 'total'].includes(objective) || !Number.isFinite(hour) || hour < 6 || hour > 20) {
    return { ok: false, message: '演示结果无效，没有替换当前场地。' };
  }
  const shelter = scene.objects.find((object) => object.kind === 'sail' && object.added);
  if (!shelter || scene.objects.filter((object) => object.added).length !== 1) {
    return { ok: false, message: '演示方案不是单棚布局，没有替换当前场地。' };
  }
  const changed = replaceScene(scene, '已接手单棚演示；拖动棚体观察各组变化', true, () => {
    state.routeStudy?.clear();
    state.hour = hour;
    state.baseline = false;
    state.facilityCount = 1;
    state.facilityKind = 'sail';
    state.objective = objective;
    state.appliedObjective = objective;
    state.explanation = '从独立只读演示接手的单棚布局；只适用于虚构场景与其输入假设。';
    state.selectedId = shelter.id;
    $('#hour-slider').value = hour;
    $('#baseline-button').setAttribute('aria-pressed', 'false');
    $('#baseline-button').textContent = '看现状';
    $('#facility-count').value = '1';
    $('#facility-count-readout').textContent = '1 座';
    $('#facility-kind').value = 'sail';
    $$('input[name="objective"]').forEach((input) => { input.checked = input.value === objective; });
    syncFloorControls();
    setLayer('shadows');
  });
  if (!changed) return { ok: false, message: '没有替换当前场地。请看页面提示；原场景仍保留。' };
  return { ok: true };
}

function updateStaticText(resetDates = false) {
  const site = activeScene().site;
  const year = site.date.slice(0, 4);
  const days = ['03-21', '06-21', '09-21', '12-21'];
  if (state.calendarDefaults === null) {
    state.calendarDefaults = days.map((day) => `${year}-${day}`);
    state.calendarDefaults.forEach((date, index) => { $(`#calendar-date-${index}`).value = date; });
  } else if (resetDates && state.calendarYear !== year) {
    const nextDefaults = days.map((day) => `${year}-${day}`);
    state.calendarDefaults.forEach((previous, index) => {
      const input = $(`#calendar-date-${index}`);
      if (input.value === previous) input.value = nextDefaults[index];
    });
    state.calendarDefaults = nextDefaults;
  }
  if (resetDates || state.calendarYear === null) state.calendarYear = year;
  const offsetMinutes = Math.round(Math.abs(site.utcOffset) * 60);
  const utcOffsetLabel = `UTC${site.utcOffset < 0 ? '−' : '+'}${String(Math.floor(offsetMinutes / 60)).padStart(2, '0')}:${String(offsetMinutes % 60).padStart(2, '0')}`;
  $('#calendar-time-basis').textContent = `${utcOffsetLabel} 固定偏移 · 本地 06:00–20:00 · 每 30 分钟、2 米区域采样。`;
  $('#project-state').textContent = `${state.trySession?.mode === 'temporary' ? '临时草稿' : state.calendarPreview ? '日期情景预览' : '本地原型'} · ${state.scene.title}`;
  $('#scene-title').textContent = state.scene.title;
  const temporarySession = state.trySession?.mode === 'temporary';
  $('#temporary-session-note').hidden = !temporarySession;
  $('#temporary-session-heading').textContent = state.trySession?.kind === 'blank'
    ? '空白草稿 · 只在此标签页'
    : '虚构样例 · 临时试用';
  $('#temporary-session-copy').textContent = state.trySession?.kind === 'blank'
    ? '不读取或改写设备保存的场地。初始地点、日期和 48×34 米边界都只是占位；先填写自己的场地条件，再添加活动区和设施。编辑只留在本页；刷新恢复空白草稿。需要保留请导出 JSON。'
    : '不会读取或改写设备保存的场地。导入、编辑与撤销只在本页生效；刷新会重新载入链接样例。需要保留当前试用草稿，请用“导出场地”。离线缓存不包含样例文件。';
  $('#reset-button').title = state.trySession?.mode === 'temporary'
    ? state.trySession.kind === 'blank'
      ? '恢复当前链接的空白草稿，不改写本机保存的场地'
      : '恢复当前链接中的虚构样例，不改写本机保存的场地'
    : '恢复一方小院的初始演示场景';
  $('#export-button').title = temporarySession
    ? '单独导出当前临时草稿为 JSON，不会改写本机保存的场地'
    : state.calendarPreview
      ? '导出当前日期与逐树透射率预览场景；完整跨日期假设请下载方案报告'
      : '导出当前本机场景';
  $('#scene-persistence-note').textContent = temporarySession
    ? state.trySession.kind === 'blank' ? '仅本页临时；刷新恢复空白草稿' : '仅本页临时；刷新恢复样例'
    : '你的场地 · 本机保存';
  $('#plan-consequence').textContent = `${state.trySession?.mode === 'temporary'
    ? state.trySession.kind === 'blank'
      ? '空白草稿编辑只留在本页；刷新会恢复空白起点。需要保留请先导出 JSON。'
      : '试用编辑只留在本页；刷新会重新载入链接样例。需要保留请先导出 JSON。'
    : '会替换当前新增设施并保存到本机；本页可撤销，刷新后无法撤销回旧摆法。如需保留，请先导出 JSON。'}候选受摆位与采样限制；设施数量上限不是价格预算。底线未达标时不会应用。`;
  $('#site-coordinate').textContent = `${Math.abs(site.latitude).toFixed(2)}° ${site.latitude >= 0 ? 'N' : 'S'}　${Math.abs(site.longitude).toFixed(2)}° ${site.longitude >= 0 ? 'E' : 'W'}`;
  $('#site-date-readout').textContent = readableDate(site.date);
  $('#site-dialog-title').textContent = `换一个日子和地点`;
  $('#hour-readout').textContent = formatHour(state.hour);
  $('#hour-slider').setAttribute('aria-valuetext', formatHour(state.hour));
}

function createWorker() {
  if (typeof Worker === 'undefined') return null;
  try {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event) => {
      const task = state.pendingTasks.get(event.data?.requestId);
      if (!task) return;
      state.pendingTasks.delete(event.data.requestId);
      if (event.data.ok) task.resolve(event.data.result);
      else task.reject(Object.assign(new Error(event.data.error?.message ?? '计算失败'), event.data.error));
    });
    const failPending = (message) => {
      for (const task of state.pendingTasks.values()) task.reject(new Error(message));
      state.pendingTasks.clear();
      worker.terminate();
      if (state.worker === worker) state.worker = null;
    };
    worker.addEventListener('error', (event) => failPending(`本地计算线程未能启动：${event.message || '模块导入失败'}`));
    worker.addEventListener('messageerror', () => failPending('本地计算线程返回了无法读取的结果。'));
    return worker;
  } catch { return null; }
}

function runTask(type, payload, timeoutMs = 5000) {
  if (!state.worker) return Promise.reject(new Error('当前浏览器不支持本地计算线程'));
  const requestId = ++state.taskId;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      const task = state.pendingTasks.get(requestId);
      if (!task) return;
      state.pendingTasks.delete(requestId);
      const worker = state.worker;
      state.worker = null;
      worker?.terminate();
      if (type === 'occupancyWindows') state.occupancyWindowWorkerTimedOut = true;
      if (type === 'facilityRemoval') state.facilityRemovalWorkerTimedOut = true;
      if (type === 'temporalSensitivity') state.temporalSensitivityWorkerTimedOut = true;
      if (type === 'optimizerSensitivity') state.optimizerSensitivityWorkerTimedOut = true;
      const timeoutError = new Error('本地计算线程超时。');
      timeoutError.code = 'WORKER_TIMEOUT';
      task.reject(timeoutError);
    }, timeoutMs);
    state.pendingTasks.set(requestId, {
      resolve: (value) => { clearTimeout(timeout); resolve(value); },
      reject: (error) => { clearTimeout(timeout); reject(error); }
    });
    try { state.worker.postMessage({ requestId, type, payload }); }
    catch (error) { state.pendingTasks.delete(requestId); clearTimeout(timeout); reject(error); }
  });
}

function computeZonePattern(scene, zoneId, signal) {
  return new Promise((resolve, reject) => {
    let worker = null;
    let timeout = null;
    let finished = false;
    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker?.terminate();
      if (error) reject(error); else resolve(result);
    }
    function abort() { finish(new Error('场地或选区已变化，旧请求已取消。')); }
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    try {
      worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data?.requestId !== 1) return;
        finish(data.ok ? null : new Error(data.error?.message || '空间格点计算失败'), data.result);
      };
      worker.onerror = () => finish(new Error('本地计算线程不可用；不会改到页面线程重算。'));
      timeout = setTimeout(() => finish(new Error('空间格点计算超过 5 秒，已停止；请简化活动区或设施。')), 5000);
      worker.postMessage({ requestId: 1, type: 'zonePattern', payload: { scene, zoneId } });
    } catch { finish(new Error('当前浏览器无法启动本地计算线程，未生成时段图。')); }
  });
}

function computeZoneContinuity(scene, zoneId, options, signal) {
  return new Promise((resolve, reject) => {
    let worker = null;
    let timeout = null;
    let finished = false;
    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker?.terminate();
      if (error) reject(error); else resolve(result);
    }
    function abort() { finish(new Error('场地或选区已变化，旧的连续性核对已取消。')); }
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    try {
      worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data?.requestId !== 1) return;
        finish(data.ok ? null : new Error(data.error?.message || '连续性核对失败'), data.result);
      };
      worker.onerror = () => finish(new Error('本地计算线程不可用；不会改到页面线程重算。'));
      timeout = setTimeout(() => finish(new Error('固定位置连续性核对超过 5 秒，已停止；请缩小活动区或简化设施。')), 5000);
      worker.postMessage({ requestId: 1, type: 'zoneContinuity', payload: { scene, zoneId, options } });
    } catch { finish(new Error('当前浏览器无法启动本地计算线程，未生成连续性核对。')); }
  });
}

function fallbackTask(type, payload) {
  if (type === 'facilityRemoval') return Promise.resolve(compareFacilityRemovalEffects(payload.scene, payload.options));
  if (type === 'temporalSensitivity') return Promise.resolve(compareTemporalSensitivity(payload.scene));
  if (type === 'resolution') return Promise.resolve(compareResolutions(payload.scene, {
    minimumShadeFraction: payload.minimumShadeFraction
  }));
  if (type === 'floor') return import('./engine/floor.mjs').then(({ optimizeWithShadeFloor }) => optimizeWithShadeFloor(payload.scene, payload.options));
  if (type === 'calendar') return Promise.resolve(compareDates(payload.scene, payload.dates, payload.options));
  if (type === 'occupancyWindows') return import('./engine/availability-windows.mjs')
    .then(({ compareAvailableOccupancyWindows }) => compareAvailableOccupancyWindows(payload.scene, payload.options));
  return import('./engine/analysis.mjs').then(({ analyzePlan, comparePlans, optimizePlan }) => {
    if (type === 'analyze') return analyzePlan(payload.scene, payload.options);
    if (type === 'compare') return comparePlans(payload.scene, payload.options);
    return optimizePlan(payload.scene, payload.options);
  });
}

async function compute(type, payload) {
  if (type === 'compare') return fallbackTask(type, payload);
  if (type === 'occupancyWindows' && state.occupancyWindowWorkerTimedOut) {
    state.worker = createWorker();
    if (!state.worker) throw new Error('时段比较线程无法重启；请刷新页面后再试。');
    state.occupancyWindowWorkerTimedOut = false;
  }
  if (type === 'facilityRemoval' && state.facilityRemovalWorkerTimedOut) {
    state.worker = createWorker();
    if (!state.worker) throw new Error('逐设施分析线程无法重启；请刷新页面后再试。');
    state.facilityRemovalWorkerTimedOut = false;
  }
  if (type === 'temporalSensitivity' && state.temporalSensitivityWorkerTimedOut) {
    state.worker = createWorker();
    if (!state.worker) throw new Error('时间采样核对线程无法重启；请刷新页面后再试。');
    state.temporalSensitivityWorkerTimedOut = false;
  }
  if (type === 'optimizerSensitivity' && state.optimizerSensitivityWorkerTimedOut) {
    state.worker = createWorker();
    if (!state.worker) throw new Error('摆位稳定性核对线程无法重启；请刷新页面后再试。');
    state.optimizerSensitivityWorkerTimedOut = false;
  }
  if (!state.worker) {
    if (type === 'optimizerSensitivity') {
      throw new Error('摆位稳定性核对需要本地计算线程；当前浏览器无法运行，不会在页面线程重新计算。');
    }
    return fallbackTask(type, payload);
  }
  const timeout = type === 'floor' || type === 'occupancyWindows' || type === 'facilityRemoval'
    || type === 'temporalSensitivity' || type === 'optimizerSensitivity' ? 30000 : 5000;
  try { return await runTask(type, payload, timeout); }
  catch (error) {
    if (!state.worker) {
      if (type === 'occupancyWindows') state.occupancyWindowWorkerTimedOut = true;
      if (type === 'temporalSensitivity') {
        state.temporalSensitivityWorkerTimedOut = error.code === 'WORKER_TIMEOUT';
        throw new Error(error.code === 'WORKER_TIMEOUT'
          ? '时间采样核对用时过长；线程已停止，没有在页面中重新计算。'
          : `时间采样核对线程已停止，没有在页面中重新计算：${error.message}`);
      }
      if (type === 'optimizerSensitivity') {
        state.optimizerSensitivityWorkerTimedOut = true;
        throw new Error(error.code === 'WORKER_TIMEOUT'
          ? '摆位稳定性核对用时过长；线程已停止，没有在页面中重新计算。'
          : `摆位稳定性核对线程已停止，没有在页面中重新计算：${error.message}`);
      }
      if (type === 'floor' && error.code === 'WORKER_TIMEOUT') {
        throw new Error('保底方案搜索用时过长；当前场景候选位置太多，请减少区域或改用现有两种方案。');
      }
      if (type === 'occupancyWindows' && error.code === 'WORKER_TIMEOUT') {
        throw new Error('时段比较用时过长；请缩小活动区域或减少场景设施后重试。');
      }
      if (type === 'facilityRemoval') {
        state.facilityRemovalWorkerTimedOut = true;
        throw new Error(`逐设施分析线程已停止，没有在页面中重新计算：${error.message}`);
      }
      if (type === 'occupancyWindows') {
        throw new Error(`时段比较线程已停止，没有在页面中重新计算：${error.message}`);
      }
      return fallbackTask(type, payload);
    }
    throw error;
  }
}

async function requestAnalysis(message = '') {
  if (!state.scene) return;
  clearResolution();
  state.floorResult = null;
  const revision = ++state.analysisRevision;
  const snapshot = structuredClone(activeScene());
  state.analysisBusy = true;
  syncCalculationControls();
  if (!state.optimizerBusy) setStateLabel('计算日照', 'working');
  $('#plan-button').disabled = true;
  $('#report-button').disabled = true;
  try {
    const comparison = await compute('compare', { scene: snapshot, options: analysisOptions });
    if (revision !== state.analysisRevision) return;
    state.comparison = comparison;
    await updateTimeline(snapshot, revision);
    if (revision !== state.analysisRevision) return;
    renderActivities();
    renderWorld();
    setStateLabel('已更新');
    if (message) notify(message);
  } catch (error) {
    if (revision !== state.analysisRevision) return;
    setStateLabel('计算失败', 'error');
    notify(error.message || '计算失败，请检查场景数据');
  } finally {
    if (revision === state.analysisRevision) {
      state.analysisBusy = false;
      $('#plan-button').disabled = state.optimizerBusy;
      syncCalculationControls();
      syncReportButton();
      state.fieldObservationView?.render();
      state.operationalContextView?.render();
    }
  }
}

function renderWorld() {
  if (!state.world) return;
  const scene = activeScene();
  const placing = state.placing === 'existing-tree' ? 'tree' : state.placing;
  state.world.render({ scene, hour: state.hour, layer: state.layer, comparison: state.comparison, selectedId: state.selectedId, placing, baseline: state.baseline, route: state.routeStudy?.render() ?? null });
  updateSunReadout();
  renderTimeline();
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
  state.zonePatternStudy?.render();
  state.zoneContinuityStudy?.render();
  const selected = [...scene.objects, ...scene.zones].find((item) => item.id === state.selectedId);
  const chip = $('#selection-chip');
  if (selected) {
    chip.hidden = false;
    const label = document.createElement('span');
    label.textContent = selected.kind ? `${objectNames[selected.kind]} · ${selected.added ? '可调整' : '固定物件'}` : selected.label;
    chip.replaceChildren(label);
    if (selected.kind && selected.added) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '移除';
      remove.setAttribute('aria-label', `移除${objectNames[selected.kind]}`);
      remove.addEventListener('click', removeSelectedObject);
      chip.append(remove);
    }
  } else chip.hidden = true;
}

function renderTimeline() {
  state.timelineView?.render({ scene: activeScene(), timeline: state.timeline, hour: state.hour, baseline: state.baseline });
}

async function updateTimeline(scene = structuredClone(activeScene()), revision = state.analysisRevision) {
  const { analyzeTimeline } = await import('./engine/timeline.mjs');
  const timeline = analyzeTimeline(scene, analysisOptions);
  if (revision !== state.analysisRevision) return;
  state.timeline = timeline;
  renderTimeline();
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
}

function updateSunReadout() {
  const position = sunPosition(activeScene().site, state.hour);
  const altitude = Math.max(0, position.altitude);
  $('#sun-readout').textContent = altitude > 0 ? `高度 ${Math.round(altitude)}° · ${Math.round(position.azimuth)}°` : '太阳在地平线下';
  $('#sun-symbol').textContent = altitude > 0 ? '☼' : '◌';
  $('#hour-readout').textContent = formatHour(state.hour);
}

function setLayer(layer) {
  state.layer = layer;
  $('#layer-shadows').classList.toggle('is-active', layer === 'shadows');
  $('#layer-exposure').classList.toggle('is-active', layer === 'exposure');
  $('#layer-shadows').setAttribute('aria-pressed', String(layer === 'shadows'));
  $('#layer-exposure').setAttribute('aria-pressed', String(layer === 'exposure'));
  renderWorld();
}

function renderActivities() {
  const list = $('#activity-list');
  if (!state.scene) return;
  syncCalculationControls();
  const displayed = state.baseline ? state.comparison?.baseline : state.comparison?.proposal;
  const byId = new Map(displayed?.zones?.map((zone) => [zone.id, zone]) ?? []);
  list.replaceChildren(...state.scene.zones.map((zone) => {
    const result = byId.get(zone.id);
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `activity-card${state.selectedId === zone.id ? ' is-selected' : ''}`;
    item.style.setProperty('--zone-color', zone.color);
    item.setAttribute('aria-label', `编辑${zone.label}活动区域`);
    item.innerHTML = `<span class="zone-dot" aria-hidden="true"></span><span class="activity-details"><strong>${escapeHtml(zone.label)}</strong><small>${zone.people} 人 · ${formatHour(zone.start)}–${formatHour(zone.end)}</small></span><span class="activity-exposure">${result ? formatNumber(result.shadeFraction * 100, 0) : '—'}%<span>被遮蔽</span></span>`;
    item.addEventListener('click', () => openZoneEditor(zone.id));
    return item;
  }));
  if (!state.scene.zones.length) {
    const empty = document.createElement('p');
    empty.className = 'group-helper';
    empty.textContent = '还没有活动区域；点击下方“添加一群人”，再填写名称、人数和时段。';
    list.append(empty);
  }
  const footnote = $('.score-footnote');
  if (state.comparison) {
    const gain = state.comparison.avoidedPersonHours;
    $('#score-caption').textContent = state.baseline
      ? `沙盘显示现状（${formatNumber(state.comparison.baseline.totalPersonHours)} 人时直射）；下方仍并列当前方案。`
      : gain > 0 ? `现状 ${formatNumber(state.comparison.baseline.totalPersonHours)} → 方案 ${formatNumber(state.comparison.proposal.totalPersonHours)} 人时，少 ${formatNumber(gain)}。`
        : '先放置一座树或棚，再看谁得到更多阴凉。';
  }
  footnote.innerHTML = `<span aria-hidden="true">⌁</span> 上方沙盘可切换现状或方案；下表始终并列两者。人均数值是活动区面积平均，不代表个人位置。`;
  updateZoneScores();
}

function renderFacilityRemoval() {
  if (!state.marginalView || !state.scene) return;
  state.marginalView.render({
    scene: activeScene(),
    result: state.facilityRemovalResult,
    busy: state.facilityRemovalBusy,
    message: state.facilityRemovalMessage
  });
  const otherCalculationBusy = state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy;
  $('#facility-removal-run').disabled = state.facilityRemovalBusy || otherCalculationBusy
    || !activeScene().objects.some((object) => object.added);
}

function clearFacilityRemoval(message = '') {
  state.facilityRemovalRequestId += 1;
  state.facilityRemovalBusy = false;
  state.facilityRemovalResult = null;
  state.facilityRemovalMessage = message;
  renderFacilityRemoval();
}

async function analyzeFacilityRemovalEffects() {
  if (state.facilityRemovalBusy || state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy) return;
  const scene = structuredClone(activeScene());
  if (!scene.objects.some((object) => object.added)) return;
  const requestId = ++state.facilityRemovalRequestId;
  const revision = state.analysisRevision;
  state.facilityRemovalBusy = true;
  state.facilityRemovalResult = null;
  state.facilityRemovalMessage = '';
  renderFacilityRemoval();
  syncCalculationControls();
  try {
    const result = await compute('facilityRemoval', { scene, options: analysisOptions });
    if (requestId !== state.facilityRemovalRequestId || revision !== state.analysisRevision) return;
    state.facilityRemovalResult = result;
    state.facilityRemovalMessage = result.status === 'no-added-facilities' ? '当前场景没有新增设施。' : '';
  } catch (error) {
    if (requestId !== state.facilityRemovalRequestId) return;
    state.facilityRemovalResult = null;
    state.facilityRemovalMessage = `这次没有得到结果；当前场景未改变。${error.message || '计算失败'}`;
  } finally {
    if (requestId === state.facilityRemovalRequestId) {
      state.facilityRemovalBusy = false;
      renderFacilityRemoval();
      syncCalculationControls();
    }
  }
}

function syncCalculationControls() {
  const select = $('#occupancy-window-zone');
  if (!select || !state.scene) return;
  const selectedId = select.value;
  select.replaceChildren(...state.scene.zones.map((zone) => {
    const option = document.createElement('option');
    option.value = zone.id;
    option.textContent = zone.label;
    return option;
  }));
  if (state.scene.zones.some((zone) => zone.id === selectedId)) select.value = selectedId;
  select.disabled = state.scene.zones.length === 0 || state.occupancyWindowBusy;
  $('#occupancy-window-range').disabled = state.occupancyWindowBusy;
  $('#occupancy-window-availability-start').disabled = state.occupancyWindowBusy;
  $('#occupancy-window-availability-end').disabled = state.occupancyWindowBusy;
  $('#occupancy-window-allowed-starts').disabled = state.occupancyWindowBusy;
  $('#occupancy-window-compare').disabled = state.scene.zones.length === 0 || state.occupancyWindowBusy
    || state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy
    || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.facilityRemovalBusy;
  $('#calendar-compare').disabled = state.calendarBusy || state.analysisBusy
    || state.optimizerBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy
    || state.occupancyWindowBusy || state.facilityRemovalBusy;
  $('#plan-button').disabled = state.analysisBusy || state.optimizerBusy
    || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy
    || state.occupancyWindowBusy || state.facilityRemovalBusy;
  $('#resolution-button').disabled = state.resolutionBusy || state.analysisBusy
    || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.optimizerBusy || state.calendarBusy
    || state.occupancyWindowBusy || state.facilityRemovalBusy;
  $('#temporal-sensitivity-button').disabled = state.temporalSensitivityBusy || state.analysisBusy
    || state.optimizerSensitivityBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy
    || state.occupancyWindowBusy || state.facilityRemovalBusy;
  $('#optimizer-sensitivity-button').disabled = state.optimizerSensitivityBusy || state.analysisBusy
    || state.optimizerBusy || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy
    || state.occupancyWindowBusy || state.facilityRemovalBusy || !state.comparison;
  $('#facility-count').disabled = state.optimizerSensitivityBusy;
  $('#facility-kind').disabled = state.optimizerSensitivityBusy;
  $$('input[name="objective"]').forEach(input => { input.disabled = state.optimizerSensitivityBusy; });
  $$('[id^="calendar-date-"]').forEach(input => { input.disabled = state.calendarBusy; });
  $('#calendar-tree-mode').disabled = state.calendarBusy;
  $$('#calendar-tree-fields input').forEach(input => { input.disabled = state.calendarBusy; });
  renderFacilityRemoval();
  state.layoutStudy?.render();
  state.zonePatternStudy?.render();
  state.zoneContinuityStudy?.render();
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
  if (state.routeStudy && state.world) renderWorld();
}

function clearOccupancyWindows(message = '这是一个可撤销的日程假设；若活动时间不能调整，请忽略这项比较。') {
  state.occupancyWindowRequestId += 1;
  const wasBusy = state.occupancyWindowBusy;
  state.occupancyWindowResult = null;
  state.occupancyWindowRevision = state.analysisRevision;
  const button = $('#occupancy-window-compare');
  if (button) button.disabled = !state.scene?.zones.length || state.occupancyWindowBusy
    || state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy
    || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.facilityRemovalBusy;
  const range = $('#occupancy-window-range');
  if (range) range.disabled = state.occupancyWindowBusy;
  const status = $('#occupancy-window-status');
  if (status) {
    status.classList.remove('has-error');
    status.textContent = wasBusy
      ? '条件已变化；旧比较正在结束，完成后可重新计算。'
      : message;
  }
  const results = $('#occupancy-window-results');
  if (results) {
    results.hidden = true;
    results.replaceChildren();
  }
}

function syncOccupancyAvailabilityReadout() {
  const start = Number($('#occupancy-window-availability-start').value);
  const end = Number($('#occupancy-window-availability-end').value);
  $('#occupancy-window-availability-readout').textContent = Number.isFinite(start) && Number.isFinite(end)
    ? `${formatHour(start)}–${formatHour(end)}` : '请填写范围';
}

function parseOccupancyAllowedStarts(rawValue) {
  const normalized = rawValue.trim();
  if (!normalized) return [];
  const values = normalized.split(',').map(value => {
    const match = /^(\d{1,2}):(00|30)$/.exec(value.trim());
    if (!match) return NaN;
    return Number(match[1]) + (match[2] === '30' ? 0.5 : 0);
  });
  if (values.some(value => !Number.isFinite(value) || value < 6 || value >= 20)
    || new Set(values).size !== values.length) return null;
  return values.sort((left, right) => left - right);
}

function renderOccupancyWindowResult(result, scene) {
  const container = $('#occupancy-window-results');
  const zone = scene.zones.find(item => item.id === result.zoneId);
  if (!zone) return;
  const previewLabel = state.calendarPreview ? `日期预览 ${readableDate(scene.site.date)}（只读） · ` : '';
  if (result.status !== 'ready' && result.choices.length === 0) {
    const message = result.status === 'inactive-zone'
      ? '这群人的假设人数为零，没有可比较的人时。'
      : result.status === 'no-daylight'
        ? '当前时段没有模型中的日间直射；更换日期或地点后可以再比较。'
        : '可安排时段和移动范围内，没有保持相同日间占用时长的替代窗口。';
    $('#occupancy-window-status').textContent = `${previewLabel}${message}`;
    container.hidden = true;
    container.replaceChildren();
    return;
  }
  const caption = document.createElement('p');
  caption.className = 'occupancy-window-caption';
  caption.textContent = `${previewLabel}${zone.label} 当前 ${formatHour(result.current.start)}–${formatHour(result.current.end)} · 可安排 ${formatHour(result.availabilityStart)}–${formatHour(result.availabilityEnd)} · 现状 ${formatNumber(result.current.baselinePersonHours, 2)} 人时 → 方案 ${formatNumber(result.current.proposalPersonHours, 2)} 人时。以下只比较同样 ${formatNumber(result.current.scheduledHours, 2)} 小时的日间占用。${state.calendarPreview ? '候选窗口仅供比较，不会应用。' : ''}`;
  const tableWrap = document.createElement('div');
  tableWrap.className = 'occupancy-window-table-wrap';
  tableWrap.tabIndex = 0;
  tableWrap.setAttribute('role', 'region');
  tableWrap.setAttribute('aria-label', `${zone.label}活动时段直接日照人时比较表，可横向滚动查看全部列`);
  const table = document.createElement('table');
  table.className = 'occupancy-window-table';
  const captionNode = document.createElement('caption');
  captionNode.textContent = `活动区一天的直接日照人时；设施固定不动。${state.calendarPreview ? '日期预览为只读，候选窗口不会应用。' : ''}`;
  const head = document.createElement('thead');
  const heading = document.createElement('tr');
  for (const [index, text] of ['活动时段', '没有新设施', '当前设施方案', '方案相对当前时段', '操作'].entries()) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = text;
    if (index === 0) cell.className = 'occupancy-window-time-heading';
    heading.append(cell);
  }
  head.append(heading);
  const body = document.createElement('tbody');
  for (const choice of result.choices) {
    const row = document.createElement('tr');
    const isCurrent = Math.abs(choice.start - result.current.start) < 1e-9;
    if (isCurrent) row.classList.add('is-current-window');
    const interval = document.createElement('th');
    interval.scope = 'row';
    interval.textContent = `${formatHour(choice.start)}–${formatHour(choice.end)}${isCurrent ? ' · 当前' : ''}`;
    row.append(interval);
    const baseline = document.createElement('td');
    baseline.textContent = formatNumber(choice.baselinePersonHours, 2);
    row.append(baseline);
    const proposal = document.createElement('td');
    proposal.textContent = formatNumber(choice.proposalPersonHours, 2);
    row.append(proposal);
    const delta = document.createElement('td');
    delta.className = choice.proposalChangePersonHours < -1e-8
      ? 'is-improved-window'
      : choice.proposalChangePersonHours > 1e-8 ? 'is-worse-window' : '';
    delta.textContent = Math.abs(choice.proposalChangePersonHours) <= 1e-8
      ? '与当前相同'
      : `${choice.proposalChangePersonHours < 0 ? '少' : '多'} ${formatNumber(Math.abs(choice.proposalChangePersonHours), 2)}`;
    row.append(delta);
    const action = document.createElement('td');
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'occupancy-window-apply';
    apply.textContent = isCurrent ? '当前时段' : '试用';
    apply.setAttribute('aria-label', state.calendarPreview && !isCurrent
      ? `日期预览中不可试用 ${zone.label} ${formatHour(choice.start)}–${formatHour(choice.end)}`
      : isCurrent
        ? `${zone.label} 当前时段 ${formatHour(choice.start)}–${formatHour(choice.end)}`
        : `试用 ${zone.label} ${formatHour(choice.start)}–${formatHour(choice.end)}`);
    apply.disabled = isCurrent || state.calendarPreview !== null;
    apply.addEventListener('click', () => applyOccupancyWindow(result.zoneId, choice.start, choice.end));
    action.append(apply);
    row.append(action);
    body.append(row);
  }
  table.append(captionNode, head, body);
  tableWrap.append(table);
  container.replaceChildren(caption, tableWrap);
  container.hidden = false;
  const alternatives = result.choices.filter(choice => Math.abs(choice.shiftHours) > 1e-9);
  const better = alternatives.filter(choice => choice.proposalChangePersonHours < -1e-8);
  $('#occupancy-window-status').textContent = `${previewLabel}${result.status === 'no-equivalent-window'
    ? `${result.allowedStarts ? '指定开始时刻' : '可安排时段'}内没有等日间占用候选；表中只保留当前时段作参考。`
    : better.length
      ? `${better.length} 个候选窗口在当前方案下估算出较少的直射人时；结果只适用于所选日期和模型假设。`
      : '可安排范围内没有比当前时段更低的直射人时；设施与活动时长均保持不变。'}`;
}

async function compareOccupancyWindows() {
  if (!state.scene || state.occupancyWindowBusy || state.analysisBusy || state.optimizerBusy
    || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.facilityRemovalBusy) return;
  const zoneId = $('#occupancy-window-zone').value;
  if (!zoneId) {
    $('#occupancy-window-status').textContent = '请先添加一个活动区域。';
    return;
  }
  const scene = structuredClone(activeScene());
  const revision = state.analysisRevision;
  const requestId = ++state.occupancyWindowRequestId;
  const maxShiftHours = Number($('#occupancy-window-range').value);
  const availabilityStart = Number($('#occupancy-window-availability-start').value);
  const availabilityEnd = Number($('#occupancy-window-availability-end').value);
  const allowedStarts = parseOccupancyAllowedStarts($('#occupancy-window-allowed-starts').value);
  if (!Number.isFinite(availabilityStart) || !Number.isFinite(availabilityEnd)
    || availabilityStart < 6 || availabilityEnd > 20 || availabilityStart >= availabilityEnd
    || Math.abs(availabilityStart * 2 - Math.round(availabilityStart * 2)) > 1e-9
    || Math.abs(availabilityEnd * 2 - Math.round(availabilityEnd * 2)) > 1e-9
    || allowedStarts === null || allowedStarts?.length > 28
    || allowedStarts?.some(start => start < availabilityStart || start >= availabilityEnd)) {
    $('#occupancy-window-status').classList.add('has-error');
    $('#occupancy-window-status').textContent = '请填写有效区间；指定开始时刻须唯一、位于区间内、为 HH:00 或 HH:30（最多 28 个）。';
    return;
  }
  state.occupancyWindowBusy = true;
  state.occupancyWindowResult = null;
  state.occupancyWindowRevision = revision;
  syncReportButton();
  $('#occupancy-window-compare').disabled = true;
  $('#occupancy-window-status').classList.remove('has-error');
  $('#occupancy-window-status').textContent = state.calendarPreview
    ? `日期预览 ${readableDate(scene.site.date)}（只读）：正在比较等时窗口；候选时段不会应用…`
    : '正在按当前排期约束比较时段，并复算固定设施…';
  $('#occupancy-window-results').hidden = true;
  syncCalculationControls();
  try {
    const result = await compute('occupancyWindows', { scene, options: {
      zoneId, maxShiftHours, availabilityStart, availabilityEnd,
      ...(allowedStarts.length ? { allowedStarts } : {})
    } });
    if (requestId !== state.occupancyWindowRequestId || revision !== state.analysisRevision) return;
    state.occupancyWindowResult = result;
    state.occupancyWindowRevision = revision;
    renderOccupancyWindowResult(result, scene);
  } catch (error) {
    if (requestId !== state.occupancyWindowRequestId || revision !== state.analysisRevision) return;
    $('#occupancy-window-status').classList.add('has-error');
    $('#occupancy-window-status').textContent = `${state.calendarPreview ? `日期预览 ${readableDate(scene.site.date)}（只读） · ` : ''}时段比较未完成：${error.message}`;
  } finally {
    state.occupancyWindowBusy = false;
    syncCalculationControls();
    syncReportButton();
  }
}

function applyOccupancyWindow(zoneId, start, end) {
  if (state.calendarPreview || state.occupancyWindowRevision !== state.analysisRevision
    || !state.occupancyWindowResult || state.occupancyWindowResult.zoneId !== zoneId) {
    notify('场景已变化，请重新比较时段后再试用。');
    clearOccupancyWindows('场景已变化；请重新比较当前活动时段。');
    return;
  }
  const next = structuredClone(state.scene);
  const zone = next.zones.find(item => item.id === zoneId);
  if (!zone) return;
  zone.start = start;
  zone.end = end;
  replaceScene(next, `已试用 ${zone.label} ${formatHour(start)}–${formatHour(end)}；可撤销`);
}

function updateZoneScores() {
  const wrap = $('#zone-list');
  const comparison = state.comparison;
  const summary = $('#distribution-summary');
  if (!state.scene || !comparison) {
    wrap.innerHTML = '<div class="loading-placeholder"><span class="placeholder-pulse"></span>添加活动区域后，这里会显示谁得到阴凉。</div>';
    summary.textContent = '等现状和方案完成计算后，会显示各活动组的遮蔽变化。';
    summary.dataset.tone = 'neutral';
    return;
  }
  const distribution = summarizeDistribution(state.scene, comparison);
  if (!distribution.zones.length) {
    wrap.innerHTML = '<div class="loading-placeholder">还没有活动区域；添加一群人后，这里会显示谁得到阴凉。</div>';
    summary.textContent = '还没有活动区域可供比较。';
    summary.dataset.tone = 'neutral';
    return;
  }
  const zonesById = new Map(state.scene.zones.map((zone) => [zone.id, zone]));
  const items = distribution.zones.map((result) => {
    const zone = zonesById.get(result.id);
    const article = document.createElement('article');
    article.className = `zone-score${result.active ? '' : ' is-inactive'}`;
    article.style.setProperty('--zone-color', zone?.color ?? '#7d9779');
    const change = result.shadeFractionChange * 100;
    const changeLabel = !result.active ? '不适用'
      : Math.abs(change) < 1e-9 ? '±0 个百分点'
        : `${change > 0 ? '+' : '−'}${formatChange(change)} 个百分点`;
    const directChange = result.baselineExposureHours - result.proposalExposureHours;
    const directChangeLabel = !result.active ? (result.people > 0 ? '该时段没有日间直射' : '人数为 0，未计入人时')
      : Math.abs(directChange) < 1e-9 ? '活动区平均直射时长没有变化'
        : `活动区平均直射时长${directChange > 0 ? '减少' : '增加'} ${formatChange(directChange)} 小时/人`;
    const groupChangeLabel = !result.active ? ''
      : Math.abs(result.avoidedPersonHours) < 1e-9 ? '人时不变'
        : result.avoidedPersonHours > 0 ? `少 ${formatChange(result.avoidedPersonHours)} 人时`
          : `多 ${formatChange(result.avoidedPersonHours)} 人时`;
    article.innerHTML = `<div class="zone-score-heading"><span class="zone-dot" aria-hidden="true"></span><span class="zone-name">${escapeHtml(zone?.label ?? result.id)}</span><span class="zone-fraction${change < -.05 ? ' is-negative' : ''}">${changeLabel}</span></div><p class="zone-demographic">${formatNumber(result.people, Number.isInteger(result.people) ? 0 : 1)} 人 · ${formatHour(zone?.start ?? 6)}–${formatHour(zone?.end ?? 20)}</p><div class="zone-comparison"><div><span>现状遮蔽</span><strong>${result.active ? `${formatNumber(result.baselineShadeFraction * 100, 0)}%` : '—'}</strong></div><span class="zone-comparison-arrow" aria-hidden="true">→</span><div><span>当前方案</span><strong>${result.active ? `${formatNumber(result.proposalShadeFraction * 100, 0)}%` : '—'}</strong></div></div><div class="zone-scale"><span></span></div><div class="zone-hours-row"><span class="zone-hours">人均直射 ${result.active ? `${formatNumber(result.baselineExposureHours)} → ${formatNumber(result.proposalExposureHours)} h` : '—'}</span><span class="zone-human-hours">直射人时 ${formatNumber(result.baselinePersonHours)} → ${formatNumber(result.proposalPersonHours)}</span></div><p class="zone-change-note${directChange < -.005 ? ' is-negative' : ''}">${directChangeLabel}${groupChangeLabel ? ` · 组内${groupChangeLabel}` : ''}</p>`;
    const currentFraction = state.baseline ? result.baselineShadeFraction : result.proposalShadeFraction;
    article.querySelector('.zone-scale > span').style.width = `${Math.max(0, Math.min(100, currentFraction * 100))}%`;
    article.querySelector('.zone-dot').style.color = zone?.color ?? '#7d9779';
    return article;
  });
  wrap.replaceChildren(...items);
  const active = distribution.zones.filter((zone) => zone.active);
  const gainers = active.filter((zone) => zone.shadeFractionChange > 1e-9)
    .sort((left, right) => right.shadeFractionChange - left.shadeFractionChange);
  const decliners = active.filter((zone) => zone.shadeFractionChange < -1e-9);
  const noGain = active.filter((zone) => Math.abs(zone.shadeFractionChange) <= 1e-9);
  const leastProtected = distribution.leastProtectedIds
    .map((id) => distribution.zones.find((zone) => zone.id === id))
    .filter(Boolean);
  const leastLabel = leastProtected.length
    ? `当前遮蔽最低：${leastProtected.map((zone) => `${zonesById.get(zone.id)?.label ?? zone.id}（${formatNumber(zone.proposalShadeFraction * 100, 1)}%）`).join('、')}`
    : '';
  if (!active.length) {
    summary.textContent = '本日没有同时满足“有人在场”和“有日间直射”的活动组，遮蔽比例不适用。';
    summary.dataset.tone = 'neutral';
  } else if (!gainers.length && !decliners.length) {
    summary.textContent = [`当前方案没有改变 ${active.length} 个日间活动组的遮蔽分配`, leastLabel].filter(Boolean).join('。') + '。';
    summary.dataset.tone = 'neutral';
  } else {
    const parts = [];
    if (gainers.length) {
      const lead = gainers[0];
      parts.push(`改善最多：${zonesById.get(lead.id)?.label ?? lead.id}（活动区平均遮蔽增加 ${formatChange(lead.shadeFractionChange * 100)} 个百分点）`);
    }
    if (leastLabel) parts.push(leastLabel);
    if (noGain.length) parts.push(`没有新增遮蔽：${noGain.map((zone) => zonesById.get(zone.id)?.label ?? zone.id).join('、')}`);
    if (decliners.length) parts.push(`遮蔽有所下降：${decliners.map((zone) => zonesById.get(zone.id)?.label ?? zone.id).join('、')}`);
    summary.textContent = parts.join('。') + '。';
    summary.dataset.tone = decliners.length ? 'caution' : 'gain';
  }
}

function syncReportButton() {
  $('#report-button').disabled = !state.comparison || state.analysisBusy || state.optimizerBusy
    || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy
    || state.optimizerSensitivityBusy || state.occupancyWindowBusy;
}

function clearResolution() {
  state.resolutionRequestId += 1;
  state.resolutionBusy = false;
  state.resolution = null;
  clearTemporalSensitivity();
  clearOptimizerSensitivity();
  $('#resolution-button').disabled = false;
  $('#resolution-button').setAttribute('aria-expanded', 'false');
  $('#resolution-panel').hidden = true;
  $('#resolution-results').replaceChildren();
  $('#resolution-ready').hidden = true;
  syncReportButton();
}

function clearTemporalSensitivity() {
  state.temporalSensitivityRequestId += 1;
  state.temporalSensitivityBusy = false;
  state.temporalSensitivity = null;
  const button = $('#temporal-sensitivity-button');
  if (button) {
    button.disabled = false;
    button.setAttribute('aria-expanded', 'false');
  }
  const panel = $('#temporal-sensitivity-panel');
  if (panel) panel.hidden = true;
  $('#temporal-sensitivity-status')?.classList.remove('has-warning');
  $('#temporal-sensitivity-results')?.replaceChildren();
  const ready = $('#temporal-sensitivity-ready');
  if (ready) ready.hidden = true;
  syncReportButton();
}

function clearOptimizerSensitivity() {
  state.optimizerSensitivityRequestId += 1;
  state.optimizerSensitivity = null;
  const button = $('#optimizer-sensitivity-button');
  if (button) {
    button.disabled = false;
    button.setAttribute('aria-expanded', 'false');
  }
  const panel = $('#optimizer-sensitivity-panel');
  if (panel) panel.hidden = true;
  $('#optimizer-sensitivity-status')?.classList.remove('has-error');
  $('#optimizer-sensitivity-results')?.replaceChildren();
  const ready = $('#optimizer-sensitivity-ready');
  if (ready) ready.hidden = true;
  syncCalculationControls();
  syncReportButton();
}

function renderOptimizerSensitivity(result) {
  const status = $('#optimizer-sensitivity-status');
  const placements = result.placementsChanged;
  status.textContent = `候选中心共 ${result.candidateCount} 个；预估 ${formatNumber(result.estimatedWork, 0)} 个采样-物件步骤。在 30/5 分钟两种选址步长下，公平优先摆位${placements.fair ? '不同' : '相同'}，总量优先摆位${placements.total ? '不同' : '相同'}。结果仅表示这两个选定步长下的启发式敏感性。`;
  const row = (values, header = false) => {
    const tr = document.createElement('tr');
    values.forEach((value, index) => {
      const cell = document.createElement(header || index === 0 ? 'th' : 'td');
      if (header) cell.scope = 'col'; else if (index === 0) cell.scope = 'row';
      cell.textContent = value;
      tr.append(cell);
    });
    return tr;
  };
  const table = document.createElement('table');
  table.className = 'resolution-table';
  const caption = document.createElement('caption');
  caption.textContent = '两种目标各自在 30/5 分钟重新选址，再用两种步长交叉复评；布局与评分均用 2 米空间采样。';
  const head = document.createElement('thead');
  head.append(row(['目标', '选址步长', '复评步长', '设施中心（米）', '复评结果'], true));
  const body = document.createElement('tbody');
  const objectiveLabels = { fair: '先改善最少遮荫组', total: '减少总直射人时' };
  const relationLabels = { better: '遮蔽比例逐级比较较好', tie: '遮蔽比例逐级比较持平', worse: '遮蔽比例逐级比较较差' };
  const activeZones = activeScene().zones;
  const activeZoneIds = new Set(activeZones.filter(zone => zone.people > 0).map(zone => zone.id));
  const zoneLabels = new Map(activeZones.map(zone => [zone.id, zone.label]));
  const orderedFractions = comparison => comparison.zones
    .filter(metric => activeZoneIds.has(metric.id) && metric.scheduledHours > 0)
    .map(metric => ({ id: metric.id, fraction: metric.shadeFraction }))
    .sort((left, right) => left.fraction - right.fraction || left.id.localeCompare(right.id));
  for (const evaluation of result.crossEvaluations) {
    const coordinates = evaluation.objects.length
      ? evaluation.objects.map(object => `(${formatNumber(object.x, 1)}, ${formatNumber(object.z, 1)})`).join('、')
      : '没有找到正收益摆位';
    const proposal = evaluation.comparison.proposal;
    const reference = result.entries.find(entry => entry.stepMinutes === evaluation.evaluationStepMinutes)
      .objectives[evaluation.objective].comparison.proposal;
    const selectedFractions = evaluation.objective === 'fair' ? orderedFractions(proposal) : [];
    const referenceFractions = reference ? orderedFractions(reference) : [];
    const firstDifferentRank = selectedFractions.findIndex((metric, index) => (
      Math.abs(metric.fraction - (referenceFractions[index]?.fraction ?? metric.fraction)) > 1e-10
    ));
    const fairDetail = !selectedFractions.length && !referenceFractions.length ? '没有有效日间占用组'
      : selectedFractions.length !== referenceFractions.length
      ? `有效日间组 ${selectedFractions.length} 对 ${referenceFractions.length}`
      : firstDifferentRank < 0
        ? '各排序比例相同'
        : `第 ${firstDifferentRank + 1} 位：${zoneLabels.get(selectedFractions[firstDifferentRank].id) ?? selectedFractions[firstDifferentRank].id}（同位参考：${zoneLabels.get(referenceFractions[firstDifferentRank].id) ?? referenceFractions[firstDifferentRank].id}），遮蔽比例${selectedFractions[firstDifferentRank].fraction
          >= referenceFractions[firstDifferentRank].fraction ? '高' : '低'} ${formatNumber(Math.abs(
            selectedFractions[firstDifferentRank].fraction - referenceFractions[firstDifferentRank].fraction
          ) * 100, 2)} 个百分点`;
    const totalDifference = proposal.totalPersonHours - reference.totalPersonHours;
    const totalDifferenceLabel = Math.abs(totalDifference) <= 1e-9
      ? '与该步长所选布局持平'
      : `比该步长所选布局${totalDifference > 0 ? '多' : '少'} ${formatNumber(Math.abs(totalDifference), 2)} 人·h`;
    const metric = evaluation.objective === 'total'
      ? `${formatNumber(proposal.totalPersonHours, 2)} 人·h；${totalDifferenceLabel}`
      : `${relationLabels[evaluation.leximinRelationToEvaluationStepChoice]}；${fairDetail}`;
    body.append(row([
      objectiveLabels[evaluation.objective],
      `${evaluation.designStepMinutes} 分钟`,
      `${evaluation.evaluationStepMinutes} 分钟`,
      coordinates,
      metric
    ]));
  }
  table.append(caption, head, body);
  $('#optimizer-sensitivity-results').replaceChildren(table);
}

async function checkOptimizerSensitivity() {
  if (state.optimizerSensitivityBusy || state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.resolutionBusy || state.temporalSensitivityBusy || state.occupancyWindowBusy
    || state.facilityRemovalBusy || !state.comparison) return;
  const panel = $('#optimizer-sensitivity-panel');
  panel.hidden = !panel.hidden;
  $('#optimizer-sensitivity-button').setAttribute('aria-expanded', String(!panel.hidden));
  if (panel.hidden || state.optimizerSensitivity) return;
  const requestId = ++state.optimizerSensitivityRequestId;
  const revision = state.analysisRevision;
  const scene = structuredClone(activeScene());
  const options = { count: state.facilityCount, kind: state.facilityKind };
  state.optimizerSensitivityBusy = true;
  syncCalculationControls();
  syncReportButton();
  $('#optimizer-sensitivity-status').classList.remove('has-error');
  $('#optimizer-sensitivity-status').textContent = '以 30/5 分钟分别重新寻找公平与总量布局，再交叉复评中…';
  try {
    const result = await compute('optimizerSensitivity', { scene, options });
    if (requestId !== state.optimizerSensitivityRequestId || revision !== state.analysisRevision) return;
    renderOptimizerSensitivity(result);
    state.optimizerSensitivity = result;
    $('#optimizer-sensitivity-ready').hidden = false;
  } catch (error) {
    if (requestId === state.optimizerSensitivityRequestId) {
      $('#optimizer-sensitivity-status').classList.add('has-error');
      $('#optimizer-sensitivity-status').textContent = `摆位敏感性核对未完成：${error.message}`;
    }
  } finally {
    state.optimizerSensitivityBusy = false;
    syncCalculationControls();
    syncReportButton();
  }
}

async function checkResolution() {
  if (state.resolutionBusy || state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy || !state.comparison) return;
  const panel = $('#resolution-panel');
  panel.hidden = !panel.hidden;
  $('#resolution-button').setAttribute('aria-expanded', String(!panel.hidden));
  if (panel.hidden || state.resolution) return;
  const requestId = ++state.resolutionRequestId;
  const revision = state.analysisRevision;
  state.resolutionBusy = true;
  syncCalculationControls();
  syncReportButton();
  const checkingFloor = state.appliedObjective === 'floor' && state.floorResult?.status === 'feasible';
  const floorTarget = checkingFloor ? state.floorResult.minimumShadeFraction : null;
  $('#resolution-status').textContent = '用 2、1、0.5 米空间采样和 16 个 1 米格网相位核对中…';
  const scene = structuredClone(activeScene());
  try {
    const result = await compute('resolution', { scene, minimumShadeFraction: floorTarget });
    if (requestId !== state.resolutionRequestId || revision !== state.analysisRevision) return;
    const summaries = result.entries.map((entry) => summarizeDistribution(scene, entry.comparison));
    const names = new Map(scene.zones.map((zone) => [zone.id, zone.label]));
    const least = summaries.map((summary) => summary.leastProtectedIds.map((id) => names.get(id) ?? id).join('、') || '不适用');
    const changed = summaries.some((summary) => [...summary.leastProtectedIds].sort().join('\n') !== [...summaries[0].leastProtectedIds].sort().join('\n'));
    const resolutionSummary = changed
      ? '最低遮蔽组随采样变了：请结合下表判断，别把粗网格的名次当成定论。'
      : summaries[0].leastProtectedIds.length
        ? '这三次采样中，最低遮蔽组保持一致；这不保证其他采样或现场也相同。'
        : '这些采样下都没有有效的日间占用组，最低遮蔽组不适用。';
    const phaseCheck = result.phaseCheck;
    const activeZones = scene.zones.filter(zone => zone.people > 0
      && phaseCheck.phases[0].proposal.zones.find(metric => metric.id === zone.id)?.scheduledHours > 0);
    const phasesMeetingFloor = phaseCheck.minimumShadeFraction === null
      ? null
      : phaseCheck.phases.filter(phase => phase.meetsFloor === true).length;
    const phaseSummary = checkingFloor
      ? `${phaseCheck.phaseCount} 个预设格网相位中，${phasesMeetingFloor}/${phaseCheck.phaseCount} 个相位的所有有效组同时达到 ${(floorTarget * 100).toFixed(2)}% 底线。`
      : `另以 1 米采样比较 ${phaseCheck.phaseCount} 个预设格网相位；相位结果见下表。`;
    $('#resolution-status').textContent = `${resolutionSummary} ${phaseSummary}`;
    const floorFailures = checkingFloor ? result.entries.slice(1).flatMap((entry) => (
      entry.comparison.proposal.zones.flatMap((metric) => {
        const source = scene.zones.find((zone) => zone.id === metric.id);
        if (!source || source.people <= 0 || metric.scheduledHours <= 0
          || metric.shadeFraction >= floorTarget) return [];
        return [{ cellSize: entry.cellSize, label: source.label,
          margin: (metric.shadeFraction - floorTarget) * 100 }];
      })
    )) : [];
    if (checkingFloor) {
      const floorSummary = floorFailures.length
        ? `细采样下未全部满足 ${(floorTarget * 100).toFixed(2)}% 底线：${floorFailures.map(({ label, cellSize, margin }) => `${label}（${cellSize} 米 ${margin < 0 ? '−' : '+'}${formatNumber(Math.abs(margin), 3)} 个百分点）`).join('；')}。这是固定布局的再次估算，不是地面真值。`
        : `固定布局在 2、1、0.5 米采样下均达到 ${(floorTarget * 100).toFixed(2)}% 底线；这些仍是模型估算，不构成现场保证。`;
      $('#resolution-status').textContent = `${floorSummary} ${phaseSummary}`;
    }
    const table = document.createElement('table');
    table.className = 'resolution-table';
    const row = (values, header = false) => {
      const tr = document.createElement('tr');
      values.forEach((value, index) => {
        const cell = document.createElement(header || index === 0 ? 'th' : 'td');
        if (header) cell.scope = 'col'; else if (index === 0) cell.scope = 'row';
        cell.textContent = value;
        tr.append(cell);
      });
      return tr;
    };
    const caption = document.createElement('caption');
    caption.textContent = '同一布局、30 分钟时间步长；下方为当前方案的等效遮蔽比例。';
    const head = document.createElement('thead');
    head.append(row(['固定布局核对', ...result.entries.map((entry) => `${entry.cellSize} 米`)], true));
    const body = document.createElement('tbody');
    body.append(row(['全体直射人时', ...result.entries.map((entry) => formatNumber(entry.comparison.proposal.totalPersonHours, 2))]));
    body.append(row(['最低遮蔽组', ...least]));
    for (const zone of scene.zones) {
      body.append(row([zone.label, ...summaries.map((summary) => {
        const metric = summary.zones.find((candidate) => candidate.id === zone.id);
        return metric.active ? `${formatNumber(metric.proposalShadeFraction * 100, 1)}%` : '—';
      })]));
      if (checkingFloor) {
        body.append(row([`${zone.label} · 距底线`, ...summaries.map((summary) => {
          const metric = summary.zones.find((candidate) => candidate.id === zone.id);
          if (!metric.active) return '—';
          const margin = (metric.proposalShadeFraction - floorTarget) * 100;
          return `${margin < 0 ? '−' : '+'}${formatNumber(Math.abs(margin), 3)} 个百分点`;
        })]));
      }
    }
    table.append(caption, head, body);
    const phaseTable = document.createElement('table');
    phaseTable.className = 'resolution-table phase-table';
    const phaseCaption = document.createElement('caption');
    phaseCaption.textContent = '固定布局、1 米空间采样；每个区域分别以其西、北边界起算 0、0.25、0.5、0.75 米偏移，共 16 组预设相位。';
    const phaseHead = document.createElement('thead');
    phaseHead.append(row(['格网相位核对', '遮蔽比例范围', '达到底线的相位'], true));
    const phaseBody = document.createElement('tbody');
    for (const zone of scene.zones) {
      const metric = phaseCheck.zoneRanges.find(candidate => candidate.id === zone.id);
      const active = zone.people > 0
        && phaseCheck.phases[0].proposal.zones.find(candidate => candidate.id === zone.id)?.scheduledHours > 0;
      phaseBody.append(row([
        zone.label,
        active ? `${formatNumber(metric.minShadeFraction * 100, 2)}%–${formatNumber(metric.maxShadeFraction * 100, 2)}%` : '—',
        phaseCheck.minimumShadeFraction === null
          ? '未设底线'
          : !active
            ? '—'
          : `${metric.phasesMeetingFloor}/${metric.phaseCount}`
      ]));
    }
    if (checkingFloor) {
      phaseBody.append(row([
        '所有有效组同时达标',
        '—',
        activeZones.length ? `${phasesMeetingFloor}/${phaseCheck.phaseCount}` : '—'
      ]));
    }
    phaseTable.append(phaseCaption, phaseHead, phaseBody);
    $('#resolution-results').replaceChildren(table, phaseTable);
    state.resolution = result;
    $('#resolution-ready').hidden = false;
  } catch (error) {
    if (requestId === state.resolutionRequestId) $('#resolution-status').textContent = `采样核对未完成：${error.message}`;
  } finally {
    if (requestId === state.resolutionRequestId) {
      state.resolutionBusy = false;
      syncCalculationControls();
      syncReportButton();
    }
  }
}

async function checkTemporalSensitivity() {
  if (state.temporalSensitivityBusy || state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.resolutionBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy || !state.comparison) return;
  const panel = $('#temporal-sensitivity-panel');
  panel.hidden = !panel.hidden;
  $('#temporal-sensitivity-button').setAttribute('aria-expanded', String(!panel.hidden));
  if (panel.hidden || state.temporalSensitivity) return;
  const requestId = ++state.temporalSensitivityRequestId;
  const revision = state.analysisRevision;
  const scene = structuredClone(activeScene());
  state.temporalSensitivityBusy = true;
  syncCalculationControls();
  syncReportButton();
  $('#temporal-sensitivity-status').textContent = '固定布局，按五种中点时间步长重算中…';
  try {
    const result = await compute('temporalSensitivity', { scene });
    if (requestId !== state.temporalSensitivityRequestId || revision !== state.analysisRevision) return;
    const totals = result.entries.map(entry => entry.comparison.proposal.totalPersonHours);
    const minimum = Math.min(...totals);
    const maximum = Math.max(...totals);
    const activeSets = result.entries.map(entry => entry.comparison.proposal.zones
      .filter(metric => scene.zones.some(zone => zone.id === metric.id && zone.people > 0)
        && metric.scheduledHours > 0)
      .map(metric => metric.id).sort().join('\n'));
    const changedActivity = activeSets.some(value => value !== activeSets[0]);
    const shortDaylightWarnings = scene.zones.flatMap(zone => {
      if (zone.people <= 0) return [];
      const coarse = result.entries[0].comparison.proposal.zones.find(metric => metric.id === zone.id);
      const finer = result.entries.slice(1).map(entry => entry.comparison.proposal.zones.find(metric => metric.id === zone.id)?.scheduledHours ?? 0);
      const maximumFinerHours = Math.max(0, ...finer);
      return coarse?.scheduledHours <= 0 && maximumFinerHours > 0
        ? [`${zone.label}（30 分钟为 0 小时，较细步长最多显示 ${formatNumber(maximumFinerHours, 2)} 小时）`]
        : [];
    });
    const totalSummary = totals.every(value => value === 0)
      ? '五种步长下方案直射人时均为 0.00 人·小时'
      : `五种步长下方案直射人时为 ${formatNumber(minimum, 2)}–${formatNumber(maximum, 2)} 人·小时`;
    const daylightWarning = shortDaylightWarnings.length
      ? `注意：${shortDaylightWarnings.join('；')}。30 分钟中点采样可能漏掉短时日照；这只是敏感性提示，不会替换主分析。`
      : '';
    const status = $('#temporal-sensitivity-status');
    status.classList.toggle('has-warning', shortDaylightWarnings.length > 0);
    status.textContent = `${totalSummary}；${changedActivity ? '有效日间占用组随步长变化' : '有效日间占用组保持一致'}。这是敏感性范围，不是误差界。${daylightWarning}`;
    const row = (values, header = false) => {
      const tr = document.createElement('tr');
      values.forEach((value, index) => {
        const cell = document.createElement(header || index === 0 ? 'th' : 'td');
        if (header) cell.scope = 'col'; else if (index === 0) cell.scope = 'row';
        cell.textContent = value;
        tr.append(cell);
      });
      return tr;
    };
    const table = document.createElement('table');
    table.className = 'resolution-table';
    const caption = document.createElement('caption');
    caption.textContent = '固定布局、2 米空间格网；只改变中点时间步长，不重新优化。“—”表示无人或没有日间占用。';
    const head = document.createElement('thead');
    head.append(row(['时间步长', ...result.entries.map(entry => `${entry.stepMinutes} 分钟`)], true));
    const body = document.createElement('tbody');
    body.append(row(['全体方案直射人时', ...totals.map(value => formatNumber(value, 2))]));
    body.append(row(['相对现状减少人时', ...result.entries.map(entry => formatNumber(entry.comparison.avoidedPersonHours, 2))]));
    for (const zone of scene.zones) {
      body.append(row([
        `${zone.label} · 日间占用 / 直射人时 / 遮蔽`,
        ...result.entries.map(entry => {
          const metric = entry.comparison.proposal.zones.find(candidate => candidate.id === zone.id);
          if (zone.people <= 0 || metric.scheduledHours <= 0) return '—';
          return `${formatNumber(metric.scheduledHours, 2)}h / ${formatNumber(metric.personHours, 2)} 人·h / ${formatNumber(metric.shadeFraction * 100, 1)}%`;
        })
      ]));
    }
    table.append(caption, head, body);
    $('#temporal-sensitivity-results').replaceChildren(table);
    state.temporalSensitivity = result;
    $('#temporal-sensitivity-ready').hidden = false;
  } catch (error) {
    if (requestId === state.temporalSensitivityRequestId) {
      $('#temporal-sensitivity-status').textContent = `时间敏感性核对未完成：${error.message}`;
    }
  } finally {
    if (requestId === state.temporalSensitivityRequestId) {
      state.temporalSensitivityBusy = false;
      syncCalculationControls();
      syncReportButton();
    }
  }
}

function openZoneEditor(id, focusInput = true) {
  const zone = state.scene.zones.find((item) => item.id === id);
  if (!zone) return;
  state.selectedId = id;
  state.zoneEditorId = id;
  $('#zone-editor').hidden = false;
  $('#edit-label').value = zone.label;
  $('#edit-people').value = zone.people;
  $('#edit-start').value = zone.start;
  $('#edit-end').value = zone.end;
  $('#edit-zone-x').value = zone.x;
  $('#edit-zone-z').value = zone.z;
  $('#edit-zone-width').value = zone.width;
  $('#edit-zone-depth').value = zone.depth;
  closeObjectEditor();
  renderActivities();
  renderWorld();
  if (focusInput) $('#edit-label').focus();
}

function closeZoneEditor() {
  $('#zone-editor').hidden = true;
  state.zoneEditorId = null;
}

function updateOpenZone() {
  const id = state.zoneEditorId;
  const existing = state.scene?.zones.find((item) => item.id === id);
  if (!existing) return;
  const label = $('#edit-label').value.trim();
  const people = Number($('#edit-people').value);
  const start = Number($('#edit-start').value);
  const end = Number($('#edit-end').value);
  if (!label || !Number.isFinite(people) || !Number.isFinite(start) || !Number.isFinite(end) || people < 1 || start < 6 || end > 20 || end <= start) {
    notify('请填写有效的名称、人数和时段（结束时间要晚于开始时间）。');
    return;
  }
  const next = structuredClone(activeScene());
  const updated = next.zones.find((item) => item.id === id);
  updated.label = label;
  updated.people = Math.round(people);
  updated.start = start;
  updated.end = end;
  for (const field of ['x', 'z', 'width', 'depth']) updated[field] = Number($(`#edit-zone-${field}`).value);
  if (replaceScene(next)) {
    openZoneEditor(id, false);
    $('#apply-zone').focus({ preventScroll: true });
  }
}

function openObjectEditor(id) {
  const object = activeScene().objects.find((item) => item.id === id);
  if (!object) return;
  closeZoneEditor();
  state.objectEditorId = id;
  $('#object-editor').hidden = false;
  $('#object-editor-title').textContent = `${objectNames[object.kind]} · 尺寸与位置`;
  $('#object-editor-context').textContent = object.added ? '改变提案设施；只影响方案结果。' : '这是现状的一部分；修改后现状与方案一并重算。';
  for (const field of ['x', 'z', 'width', 'depth', 'height']) $(`#edit-object-${field}`).value = object[field];
  $('#edit-object-transmission').value = Math.round(object.transmission * 100);
  $('#edit-object-transmission').disabled = object.kind === 'building';
}

function closeObjectEditor() {
  state.objectEditorId = null;
  $('#object-editor').hidden = true;
}

function updateObject() {
  const id = state.objectEditorId;
  const next = structuredClone(activeScene());
  const object = next.objects.find((item) => item.id === id);
  if (!object) return;
  for (const field of ['x', 'z', 'width', 'depth', 'height']) object[field] = Number($(`#edit-object-${field}`).value);
  object.transmission = object.kind === 'building' ? 0 : Number($('#edit-object-transmission').value) / 100;
  if (replaceScene(next, '物件假设已更新')) { state.selectedId = id; openObjectEditor(id); renderWorld(); }
}

function addZone() {
  const index = state.scene.zones.length;
  const width = 8;
  const depth = 5;
  const overlaps = (first, second) => Math.abs(first.x - second.x) * 2 < first.width + second.width
    && Math.abs(first.z - second.z) * 2 < first.depth + second.depth;
  let position = null;
  for (let z = depth / 2; z <= state.scene.bounds.depth - depth / 2 && !position; z += 2.5) {
    for (let x = width / 2; x <= state.scene.bounds.width - width / 2; x += 2.5) {
      const candidate = { x, z, width, depth };
      const collides = state.scene.zones.some((other) => overlaps(candidate, other))
        || state.scene.objects.some((object) => object.kind === 'building' && overlaps(candidate, object));
      if (!collides) { position = { x, z }; break; }
    }
  }
  if (!position) { notify('场地里已经没有足够空位容纳新活动区域。'); return; }
  const zone = { id: `zone-${Date.now()}`, label: zoneLabels[index % zoneLabels.length], color: zoneColors[index % zoneColors.length], ...position, width, depth, people: 8, start: 11, end: 15 };
  const next = structuredClone(activeScene());
  next.zones.push(zone);
  if (replaceScene(next)) openZoneEditor(zone.id);
}

function deleteOpenZone() {
  const id = state.zoneEditorId;
  if (!id) return;
  const next = structuredClone(activeScene());
  next.zones = next.zones.filter((zone) => zone.id !== id);
  replaceScene(next, '活动区域已移除');
}

function syncPlacementButtons() {
  for (const kind of ['tree', 'sail', 'building', 'existing-tree']) {
    const button = $(`#place-${kind}`);
    const armed = state.placing === kind;
    button.disabled = Boolean(state.routeStudy?.isPicking());
    button.classList.toggle('is-armed', armed);
    button.setAttribute('aria-pressed', String(armed));
  }
  const hint = $('#placement-hint');
  hint.hidden = !state.placing;
  if (state.placing) hint.textContent = state.placing === 'existing-tree'
    ? '点击沙盘空位录入既有树冠；现状与方案都会包含它。录入后请修改冠幅、冠面高度与透射率；再次点击按钮取消。'
    : `点击沙盘空位放置${objectNames[state.placing]}，也可以拖动已放置的设施。`;
}

function syncFloorControls() {
  const active = state.objective === 'floor';
  $('#shade-floor-control').hidden = !active;
  $('#shade-floor-count-warning').hidden = !active || state.facilityCount <= 2;
}

function clearPlanAlternatives() {
  state.planRequestId += 1;
  state.alternatives = null;
  state.floorResult = null;
  clearOptimizerSensitivity();
  $('#tradeoff-card').hidden = true;
  $('#tradeoff-options').replaceChildren();
  $('#floor-result-summary').hidden = true;
}

function togglePlacement(kind) {
  if (state.baseline && kind !== 'building' && kind !== 'existing-tree') {
    state.baseline = false;
    $('#baseline-button').setAttribute('aria-pressed', 'false');
    $('#baseline-button').textContent = '看现状';
  }
  state.placing = state.placing === kind ? null : kind;
  syncPlacementButtons();
  renderWorld();
}

function placeObject(kind, x, z) {
  const existingTree = kind === 'tree' && state.placing === 'existing-tree';
  const defaults = kind === 'tree' ? { width: 6, depth: 6, height: 5, transmission: .15 }
    : kind === 'building' ? { width: 8, depth: 6, height: 6, transmission: 0 }
      : { width: 6, depth: 6, height: 3.5, transmission: 0 };
  const next = structuredClone(activeScene());
  const object = {
    id: `${kind}-${Date.now()}`, kind,
    x: Math.max(defaults.width / 2, Math.min(next.bounds.width - defaults.width / 2, x)),
    z: Math.max(defaults.depth / 2, Math.min(next.bounds.depth - defaults.depth / 2, z)),
    ...defaults, added: kind !== 'building' && !existingTree
  };
  next.objects.push(object);
  const placed = replaceScene(next, existingTree ? '既有树冠已录入；请核对尺寸与透射假设' : `${objectNames[kind]}已放置，正在重新计算`);
  if (placed && existingTree) {
    state.selectedId = object.id;
    openObjectEditor(object.id);
    renderWorld();
  }
}

function moveEntity(id, x, z) {
  const object = state.scene.objects.find((item) => item.id === id);
  const zone = state.scene.zones.find((item) => item.id === id);
  if (!zone && !object?.added) return;
  const next = structuredClone(activeScene());
  const updated = [...next.objects, ...next.zones].find((item) => item.id === id);
  updated.x = x;
  updated.z = z;
  if (validateProject(next).length) return;
  try { persistScene(next); }
  catch (error) { notify(error.message || '场景未能保存到本机'); return; }
  const now = Date.now();
  if (state.lastMoveId !== id || now - state.lastMoveAt > 500) rememberScene();
  state.lastMoveId = id;
  state.lastMoveAt = now;
  state.scene = next;
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
  clearFacilityRemoval('场地布局已变化；旧的逐设施反事实已清除。');
  clearOccupancyWindows('活动区或设施已移动；请重新比较当前时段。');
  clearResolution();
  state.timeline = null;
  state.explanation = '';
  state.appliedObjective = 'manual';
  clearPlanAlternatives();
  resetCalendarTreeAssumptions();
  clearCalendar({ recalculatePreview: false });
  updateStaticText(true);
  $('#report-button').disabled = true;
  setStateLabel('等待日照更新', 'working');
  if (zone && state.zoneEditorId === id) {
    $('#edit-zone-x').value = formatNumber(x, 1).replaceAll(',', '');
    $('#edit-zone-z').value = formatNumber(z, 1).replaceAll(',', '');
  }
  if (object && state.objectEditorId === id) {
    $('#edit-object-x').value = formatNumber(x, 1).replaceAll(',', '');
    $('#edit-object-z').value = formatNumber(z, 1).replaceAll(',', '');
  }
  state.analysisRevision += 1;
  renderWorld();
  clearTimeout(state.moveTimer);
  state.moveTimer = setTimeout(() => requestAnalysis(), 180);
}

function removeSelectedObject() {
  const object = state.scene.objects.find((item) => item.id === state.selectedId);
  if (!object) return;
  const next = structuredClone(activeScene());
  next.objects = next.objects.filter((item) => item.id !== object.id);
  replaceScene(next, `${objectNames[object.kind]}已移除`);
}

function openSiteDialog() {
  const site = activeScene().site;
  $('#site-place').value = '';
  $('#site-place-status').textContent = '选择城市只会填入近似坐标与 UTC+8，可继续手动修改。';
  $('#site-date').value = site.date;
  $('#site-latitude').value = site.latitude;
  $('#site-longitude').value = site.longitude;
  $('#site-offset').value = site.utcOffset;
  $('#site-title').value = state.scene.title;
  $('#site-width').value = state.scene.bounds.width;
  $('#site-depth').value = state.scene.bounds.depth;
  $('#site-dialog').showModal();
}

function appendPlaceOptions() {
  const select = $('#site-place');
  if (select.options.length > 1) return;
  for (const place of placePresets) {
    const option = document.createElement('option');
    option.value = place.id;
    option.textContent = place.name;
    select.append(option);
  }
}

function applySelectedPlace() {
  const place = applyPlacePreset($('#site-place').value, {
    latitude: $('#site-latitude'),
    longitude: $('#site-longitude'),
    utcOffset: $('#site-offset')
  });
  $('#site-place-status').textContent = place
    ? `已填入${place.name}的城市参照点与 UTC+8；不是具体场址，可继续手动微调。`
    : '不选择城市时，继续手动填写坐标与 UTC 偏移。';
}

function returnToManualPlace() {
  const select = $('#site-place');
  if (!select.value) return;
  select.value = '';
  $('#site-place-status').textContent = '经纬度已手动修改；UTC 偏移仍按上方所填值，请核对。';
}

function saveSite(event) {
  event.preventDefault();
  const date = $('#site-date').value;
  const latitude = Number($('#site-latitude').value);
  const longitude = Number($('#site-longitude').value);
  const utcOffset = Number($('#site-offset').value);
  if (!date || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(utcOffset) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || utcOffset < -12 || utcOffset > 14) {
    notify('请填写范围内的日期、经纬度和 UTC 偏移。');
    return;
  }
  const next = structuredClone(activeScene());
  next.site = { ...next.site, date, latitude, longitude, utcOffset };
  next.title = $('#site-title').value.trim();
  next.bounds = { width: Number($('#site-width').value), depth: Number($('#site-depth').value) };
  if (replaceScene(next, '场地与日照假设已更新')) $('#site-dialog').close();
}

function exportCurrent() {
  try {
    const text = exportProject(activeScene());
    const blob = new Blob([text], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${state.scene.id || 'commonshade'}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
    notify('场景已导出；这是一个独立 JSON 文件。');
  } catch (error) { notify(error.message || '场景导出失败'); }
}

function exportFieldObservations(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${state.scene.id || 'commonshade'}-现场记录.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
  notify('现场记录已导出；它没有写入场景 JSON。');
}

function exportOperationalContext(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = (state.scene.id || 'commonshade') + '-运营背景.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 0);
  notify('运营背景已导出；它没有写入场景 JSON。');
}

async function importFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const imported = parseProject(text);
    replaceScene(imported, '场景已导入', true, () => state.routeStudy?.clear());
  } catch (error) {
    const detail = error.issues?.[0];
    notify(detail ? `文件 ${file.name} · ${detail.path} ${detail.message} 原值 ${detail.raw}` : `导入未完成：${error.message}`);
  }
}

async function exportReport() {
  if (!state.comparison || state.analysisBusy || state.optimizerBusy || state.calendarBusy
    || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy) {
    notify('请等当前日照或采样核对更新后导出报告。');
    return;
  }
  try {
    const { createReportHtml } = await import('./report.mjs');
    const scene = activeScene();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const view = createWorldView(svg);
    view.render({ scene, hour: state.hour, layer: state.layer, comparison: state.comparison, baseline: false });
    const svgMarkup = new XMLSerializer().serializeToString(svg);
    view.destroy();
    const layoutStudy = state.layoutStudy?.reportInput();
    if (layoutStudy) {
      for (const slot of ['a', 'b']) {
        const diagram = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const diagramView = createWorldView(diagram, { readOnly: true });
        diagramView.render({ scene: layoutStudy[slot], hour: state.hour, layer: 'shadows', baseline: false });
        layoutStudy[slot === 'a' ? 'svgA' : 'svgB'] = new XMLSerializer().serializeToString(diagram);
        diagramView.destroy();
      }
    }
    const html = createReportHtml({ scene, comparison: state.comparison, hour: state.hour, objective: state.calendarPreview ? 'manual' : state.appliedObjective, explanation: state.calendarPreview ? '当前日期情景的临时预览；沿用设施位置，并采用跨日期表中记录的树冠透射假设。' : state.explanation, svgMarkup, alternatives: state.calendarPreview ? undefined : state.alternatives ?? undefined, sensitivityPercentage: state.sensitivityPercent, calendar: state.calendar ?? undefined, occupancyWindow: state.occupancyWindowResult ?? undefined, occupancyWindowPreviewOnly: state.calendarPreview !== null, resolution: state.resolution ?? undefined, temporalSensitivity: state.temporalSensitivity ?? undefined, optimizerSensitivity: state.optimizerSensitivity ?? undefined, floorCheck: state.calendarPreview ? undefined : state.floorResult ?? undefined, layoutStudy, routeStudyExcluded: state.routeStudy?.hasRoute() ?? false });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    link.download = `${state.scene.id}-方案报告.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    notify('报告已下载；打开后可直接打印，也可以独立分享。');
  } catch (error) { notify(`报告未生成：${error.message}`); }
}

function activeMinimum(result) {
  const ids = new Set(state.scene.zones.filter((zone) => zone.people > 0).map((zone) => zone.id));
  const fractions = result.comparison.proposal.zones.filter((zone) => ids.has(zone.id) && zone.scheduledHours > 0).map((zone) => zone.shadeFraction);
  return fractions.length ? Math.min(...fractions) : 0;
}

function applyAlternative(objective, remember = true) {
  if (state.calendarPreview && state.alternatives?.sourceRevision !== state.analysisRevision) {
    notify('日期情景预览中不能直接套用旧摆法；先回到原场地或重新比较摆法。');
    return;
  }
  const result = objective === 'floor' ? state.floorResult : state.alternatives?.[objective];
  if (!result) return;
  if (objective === 'floor' && state.floorResult?.status !== 'feasible') return;
  const next = structuredClone(activeScene());
  next.objects = structuredClone(result.objects);
  persistScene(next);
  if (remember) rememberScene();
  state.scene = next;
  state.fieldObservationView?.render();
  state.operationalContextView?.render();
  clearFacilityRemoval('设施方案已变；旧的逐设施反事实已清除。');
  clearOccupancyWindows('设施方案已变；请重新比较当前时段。');
  clearResolution();
  resetCalendarTreeAssumptions();
  clearCalendar({ recalculatePreview: false });
  updateStaticText(true);
  state.selectedId = null;
  state.placing = null;
  state.baseline = false;
  state.analysisRevision += 1;
  state.comparison = result.comparison.proposal.grid
    ? result.comparison : comparePlans(next, analysisOptions);
  state.timeline = null;
  state.explanation = result.explanation;
  state.appliedObjective = objective;
  state.objective = objective;
  syncFloorControls();
  $('#tradeoff-options').replaceChildren();
  $$('input[name="objective"]').forEach((input) => { input.checked = input.value === objective; });
  $('#baseline-button').setAttribute('aria-pressed', 'false');
  $('#baseline-button').textContent = '看现状';
  $('#report-button').disabled = false;
  closeZoneEditor();
  closeObjectEditor();
  syncPlacementButtons();
  renderActivities();
  renderWorld();
  renderAlternatives();
  updateTimeline().catch((error) => notify(`时段分布未能更新：${error.message}`));
  if (objective === 'floor') queueMicrotask(() => checkResolution());
}

function renderAlternatives() {
  const alternatives = state.alternatives;
  const floorOutcome = state.floorResult;
  $('#tradeoff-card').hidden = !alternatives && !floorOutcome;
  const floorSummary = $('#floor-result-summary');
  floorSummary.hidden = !floorOutcome;
  floorSummary.classList.toggle('is-unmet', Boolean(floorOutcome && floorOutcome.status !== 'feasible'));
  floorSummary.textContent = floorOutcome?.message ?? '';
  if (!alternatives && !floorOutcome) return;
  $('#tradeoff-resource').textContent = floorOutcome && !alternatives
    ? `至少 ${state.shadeFloorPercent}% 遮蔽` : `最多 ${alternatives.count} 座${objectNames[alternatives.kind]}`;
  if (!alternatives) {
    $('#tradeoff-options').replaceChildren();
    $('#tradeoff-note').textContent = floorOutcome.message;
    if (floorOutcome.status === 'feasible') {
      $('#tradeoff-options').replaceChildren(makeFloorOption(floorOutcome));
    } else if (floorOutcome.status === 'infeasible' && floorOutcome.comparison) {
      const active = floorOutcome.comparison.proposal.zones.filter((zone) => zone.scheduledHours > 0
        && state.scene.zones.find((source) => source.id === zone.id)?.people > 0);
      const bestRatio = Math.min(...active.map((zone) => zone.shadeFraction));
      $('#tradeoff-note').textContent = `${floorOutcome.message} 当前候选中，最高可达布局的总减免为 ${formatNumber(floorOutcome.comparison.avoidedPersonHours)} 人时；此布局只供诊断，不会应用。`;
      $('#tradeoff-options').replaceChildren(makeFloorOption({
        count: 0,
        comparison: floorOutcome.comparison
      }, { diagnostic: true, bestRatio }));
    }
    return;
  }
  $('#tradeoff-resource').textContent = `最多 ${alternatives.count} 座${objectNames[alternatives.kind]}`;
  const titles = { fair: '先照顾最晒的人', total: '先减少总暴露' };
  const buttons = ['fair', 'total'].map((objective) => {
    const result = alternatives[objective];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tradeoff-option';
    button.setAttribute('aria-pressed', String(state.appliedObjective === objective));
    button.setAttribute('aria-label', `采用${titles[objective]}的摆法`);
    button.innerHTML = `<h3>${titles[objective]}</h3><strong>${formatNumber(result.comparison.avoidedPersonHours)}</strong><small>相较现状少的直晒人时</small><div class="tradeoff-zone-list"></div><div class="tradeoff-foot"><span>最弱组 ${formatNumber(activeMinimum(result) * 100)}% 遮蔽</span><b>${state.appliedObjective === objective ? '正在画布上' : '应用这版摆法 ↗'}</b></div>`;
    const rows = result.comparison.proposal.zones.map((zoneResult) => {
      const zone = state.scene.zones.find((candidate) => candidate.id === zoneResult.id);
      const row = document.createElement('span');
      row.className = 'tradeoff-zone';
      row.innerHTML = `<span>${escapeHtml(zone?.label ?? zoneResult.id)}</span><i><b></b></i><span>${formatNumber(zoneResult.shadeFraction * 100, 0)}%</span>`;
      const bar = row.querySelector('b');
      bar.style.width = `${zoneResult.shadeFraction * 100}%`;
      bar.style.background = zone?.color ?? '#8ca182';
      return row;
    });
    button.querySelector('.tradeoff-zone-list').replaceChildren(...rows);
    button.addEventListener('click', () => {
      if (state.analysisBusy || state.optimizerBusy || state.facilityRemovalBusy) return;
      try { applyAlternative(objective); } catch (error) { notify(error.message); }
    });
    return button;
  });
  if (floorOutcome?.status === 'feasible') buttons.push(makeFloorOption(floorOutcome));
  else if (floorOutcome?.status === 'infeasible' && floorOutcome.comparison) {
    buttons.push(makeFloorOption({ count: 0, comparison: floorOutcome.comparison }, {
      diagnostic: true,
      bestRatio: floorOutcome.maximumAttainableShadeFraction
    }));
    $('#tradeoff-note').textContent = `${floorOutcome.message} 当前候选中，最高可达布局减少 ${formatNumber(floorOutcome.comparison.avoidedPersonHours)} 人时；该布局仅供诊断，不会应用。`;
  } else if (floorOutcome && floorOutcome.status !== 'feasible') {
    $('#tradeoff-note').textContent = floorOutcome.message;
  }
  $('#tradeoff-options').replaceChildren(...buttons);
  const total = alternatives.total.comparison.proposal.totalPersonHours;
  const fair = alternatives.fair.comparison.proposal.totalPersonHours;
  const difference = fair - total;
  const priorityNote = Math.abs(difference) < .1
    ? '在当前输入与候选位置里，两种优先级的总量结果接近。改变人数、时段或空间，取舍也可能改变。'
    : difference > 0
      ? `把最弱组放在前面，本次多留下 ${formatNumber(difference)} 人时的全体直射暴露。这个代价是否值得，交给你判断。`
      : `当前候选搜索中，公平摆法还少 ${formatNumber(-difference)} 人时暴露。贪心搜索可能漏掉更好的总量摆法；这不是最优性证明。`;
  if (floorOutcome?.status === 'infeasible' && floorOutcome.comparison) {
    $('#tradeoff-note').textContent = `${floorOutcome.message} 最高可达布局减少 ${formatNumber(floorOutcome.comparison.avoidedPersonHours)} 人时；仅供诊断，不会应用。${priorityNote}`;
  } else {
    $('#tradeoff-note').textContent = priorityNote;
  }
  updateSensitivity().catch((error) => { $('#sensitivity-summary').textContent = `人数范围未能计算：${error.message}`; });
}

function makeFloorOption(result, { diagnostic = false, bestRatio = null } = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tradeoff-option floor-result-option';
  button.disabled = diagnostic;
  button.setAttribute('aria-pressed', String(!diagnostic && state.appliedObjective === 'floor'));
  const active = result.comparison.proposal.zones.filter((zone) => zone.scheduledHours > 0
    && state.scene.zones.find((source) => source.id === zone.id)?.people > 0);
  const minimum = active.length ? Math.min(...active.map((zone) => zone.shadeFraction)) : 0;
  const shownMinimum = (bestRatio ?? minimum) * 100;
  button.innerHTML = `<h3>${diagnostic ? '最高可达布局 · 仅供诊断' : '先守住每组底线'}</h3><strong>${formatNumber(result.comparison.avoidedPersonHours)}</strong><small>相较现状少的直晒人时 · ${diagnostic ? '当前候选位置中的最佳可达' : `${result.count} 座设施`}</small><div class="tradeoff-zone-list"></div><div class="tradeoff-foot"><span>最弱组 ${formatNumber(shownMinimum)}% / 目标 ${formatNumber(state.floorResult.minimumShadeFraction * 100, 2)}%</span><b>${diagnostic ? '未达标 · 不会应用' : state.appliedObjective === 'floor' ? '正在画布上' : '应用这版摆法 ↗'}</b></div>`;
  const rows = result.comparison.proposal.zones.map((zoneResult) => {
    const zone = state.scene.zones.find((candidate) => candidate.id === zoneResult.id);
    const row = document.createElement('span');
    row.className = 'tradeoff-zone';
    row.innerHTML = `<span>${escapeHtml(zone?.label ?? zoneResult.id)}</span><i><b></b></i><span>${formatNumber(zoneResult.shadeFraction * 100, 0)}%</span>`;
    row.querySelector('b').style.width = `${zoneResult.shadeFraction * 100}%`;
    row.querySelector('b').style.background = zone?.color ?? '#8ca182';
    return row;
  });
  button.querySelector('.tradeoff-zone-list').replaceChildren(...rows);
  if (!diagnostic) button.addEventListener('click', () => {
    if (state.analysisBusy || state.optimizerBusy || state.facilityRemovalBusy) return;
    try { applyAlternative('floor'); } catch (error) { notify(error.message); }
  });
  return button;
}

async function updateSensitivity() {
  const alternatives = state.alternatives;
  const percentage = state.sensitivityPercent;
  if (!alternatives) return;
  const result = compareOccupancyRanges(state.scene, alternatives, percentage);
  const crossesZero = result.minimumDifference < -1e-9 && result.maximumDifference > 1e-9;
  const summaries = {
    total: '在这些人数范围里，总量摆法始终带来更少的全体直晒人时。它仍可能让某一组分不到荫。',
    fair: '在这些人数范围里，公平摆法的全体直晒人时始终更少。这也提示候选搜索可能还有更好的总量摆法。',
    tie: '在这些人数范围里，两种布局的全体直晒人时相同；可以继续看各组得到的遮蔽。',
    sensitive: crossesZero
      ? '单看全体直晒人时，排名可能随人数变化而反转。下面两个人数组合给出了实际的反例。'
      : '这个人数范围包含两种布局总暴露持平的情况；目前不能说排名会反转。'
  };
  const summary = $('#sensitivity-summary');
  summary.textContent = summaries[result.stability];
  summary.classList.toggle('is-sensitive', result.stability === 'sensitive');
  $('#sensitivity-people').replaceChildren(...result.ranges.map((range) => {
    const name = state.scene.zones.find((zone) => zone.id === range.id)?.label ?? range.id;
    const label = document.createElement('span');
    label.textContent = `${name} ${range.minimum}–${range.maximum} 人`;
    return label;
  }));
  const signed = (value) => `${value >= .005 ? '+' : ''}${formatNumber(Math.abs(value) < .005 ? 0 : value, 2)}`;
  $('#sensitivity-difference').textContent = `公平布局减总量布局的全体直晒差值：${signed(result.minimumDifference)} 至 ${signed(result.maximumDifference)} 人时；负值表示公平布局的全体暴露更少。`;
  $('#sensitivity-range').setAttribute('aria-valuetext', `每组人数上下浮动 ${percentage}%`);
  const witnesses = [
    { title: '差值最低的人数组合', counts: result.minimumCounts, difference: result.minimumDifference },
    { title: '差值最高的人数组合', counts: result.maximumCounts, difference: result.maximumDifference }
  ].map(({ title, counts, difference }) => {
    const card = document.createElement('article');
    card.className = 'sensitivity-witness';
    const heading = document.createElement('h4');
    heading.textContent = title;
    const people = document.createElement('p');
    people.textContent = state.scene.zones.map((zone) => `${zone.label} ${formatNumber(counts[zone.id], Number.isInteger(counts[zone.id]) ? 0 : 1)} 人`).join(' · ');
    const outcome = document.createElement('strong');
    outcome.textContent = Math.abs(difference) < 1e-9
      ? '两个固定布局的总暴露持平'
      : `${difference > 0 ? '总量' : '公平'}布局少 ${formatNumber(Math.abs(difference), 2)} 人时`;
    card.append(heading, people, outcome);
    return card;
  });
  $('#sensitivity-witnesses').replaceChildren(...witnesses);
}

function clearCalendar({ recalculatePreview = true, redrawControls = true } = {}) {
  const wasPreviewing = state.calendarPreview !== null;
  state.calendarPreview = null;
  if (wasPreviewing) {
    clearOccupancyWindows('日期预览已结束；旧窗口结果已清除。');
    state.selectedId = null;
    closeZoneEditor();
    closeObjectEditor();
    state.analysisRevision += 1;
    state.comparison = null;
    state.timeline = null;
  }
  state.calendarRequestId += 1;
  state.calendar = null;
  state.calendarBusy = false;
  syncCalculationControls();
  syncReportButton();
  $('#calendar-status').classList.remove('has-error');
  $('#calendar-status').textContent = '填写 1–4 个日期；空白项会跳过。';
  if (wasPreviewing && recalculatePreview) {
    updateStaticText();
    renderActivities();
    renderWorld();
    requestAnalysis();
  }
  renderCalendar();
  if (redrawControls) renderCalendarTreeControls();
}

function selectedCalendarDates() {
  return [0, 1, 2, 3].map((index) => $(`#calendar-date-${index}`).value);
}

function resetCalendarTreeAssumptions() {
  state.calendarTreeMode = false;
  state.calendarTransmissionDrafts = Object.create(null);
  $('#calendar-tree-mode').checked = false;
}

function invalidateCalendarOnly() {
  clearCalendar({ redrawControls: false });
  $('#calendar-status').textContent = '树冠假设已变化，请重新比较日期。';
}

function renderCalendarTreeControls() {
  const container = $('#calendar-tree-fields');
  container.hidden = !state.calendarTreeMode;
  if (!state.calendarTreeMode) {
    container.replaceChildren();
    return;
  }
  const dates = selectedCalendarDates();
  const trees = state.scene.objects.filter((object) => object.kind === 'tree');
  trees.forEach((tree) => {
    state.calendarTransmissionDrafts[tree.id] ??= Object.create(null);
    dates.filter(Boolean).forEach((date) => {
      state.calendarTransmissionDrafts[tree.id][date] ??= String(tree.transmission * 100);
    });
  });
  const draftsByTree = Object.fromEntries(trees.map((tree) => [
    tree.id,
    dates.map((date) => date ? state.calendarTransmissionDrafts[tree.id]?.[date] : undefined)
  ]));
  renderTreeAssumptions(container, state.scene, dates, draftsByTree, (treeId, dateIndex, rawValue) => {
    const date = dates[dateIndex];
    if (!date) return;
    state.calendarTransmissionDrafts[treeId] ??= Object.create(null);
    state.calendarTransmissionDrafts[treeId][date] = rawValue;
    invalidateCalendarOnly();
  });
}

function renderCalendar() {
  $('#calendar-preview-note').hidden = !state.calendarPreview;
  $('#calendar-preview-note p').textContent = state.trySession?.mode === 'temporary'
    ? state.trySession.kind === 'blank'
      ? '沙盘正在临时预览所选日期及树冠假设。继续编辑仍只更改本页空白草稿；刷新会恢复空白起点。'
      : '沙盘正在临时预览所选日期及树冠假设。继续编辑仍只更改本页试用草稿；刷新会重新载入链接样例。'
    : '沙盘正在临时预览所选日期及树冠假设，本机原场地没有改写。导出带走当前预览；继续编辑会保存当前假设。';
  renderDateComparison($('#calendar-results'), activeScene(), state.calendar, (date) => {
    const entry = state.calendar?.entries.find((candidate) => candidate.date === date);
    if (!entry) return;
    if (state.calendarPreview === entry) return;
    clearFacilityRemoval('日期预览已改变；旧的逐设施反事实已清除。');
    state.calendarPreview = entry;
    clearOccupancyWindows(`日期预览 ${readableDate(entry.date)}（只读）；旧窗口结果已清除。${state.occupancyWindowBusy ? '旧计算结束后可重新比较。' : '可重新比较相同日间占用时长的窗口。'}`);
    state.comparison = null;
    state.timeline = null;
    clearPlanAlternatives();
    state.objective = 'fair';
    $$('input[name="objective"]').forEach((input) => { input.checked = input.value === 'fair'; });
    state.appliedObjective = 'manual';
    state.explanation = '';
    $('#tradeoff-card').hidden = true;
    state.selectedId = null;
    closeZoneEditor();
    closeObjectEditor();
    updateStaticText();
    renderActivities();
    renderWorld();
    renderCalendar();
    requestAnalysis(`临时预览 ${date}，设施位置与${state.trySession?.mode === 'temporary' ? '当前试用草稿' : '本机原场地'}保持不变`);
  });
}

function returnFromCalendarPreview() {
  if (!state.calendarPreview) return;
  clearFacilityRemoval('已回到原场地；旧的逐设施反事实已清除。');
  state.calendarPreview = null;
  clearOccupancyWindows();
  state.selectedId = null;
  closeZoneEditor();
  closeObjectEditor();
  state.comparison = null;
  state.timeline = null;
  updateStaticText();
  renderActivities();
  renderWorld();
  renderCalendar();
  requestAnalysis(state.trySession?.mode === 'temporary' ? '已回到当前临时试用场景' : '已回到本机保存的原场地');
}

async function compareCalendarDates() {
  if (state.calendarBusy || state.analysisBusy || state.optimizerBusy || state.resolutionBusy
    || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy) {
    notify('请等当前场地计算完成，再比较日期。');
    return;
  }
  const dates = selectedCalendarDates().filter(Boolean);
  if (dates.length === 0) {
    const status = $('#calendar-status');
    status.classList.add('has-error');
    status.textContent = '请至少填写一个比较日期。';
    return;
  }
  if (state.calendarPreview) returnFromCalendarPreview();
  const snapshot = structuredClone(state.scene);
  const revision = state.analysisRevision;
  const requestId = ++state.calendarRequestId;
  const status = $('#calendar-status');
  state.calendar = null;
  state.calendarBusy = true;
  syncCalculationControls();
  $('#report-button').disabled = true;
  status.classList.remove('has-error');
  status.textContent = '正在比较同一套设施…';
  renderCalendar();
  try {
    const options = { ...analysisOptions };
    if (state.calendarTreeMode) {
      options.treeTransmissions = {};
      for (const date of dates) {
        const transmissions = Object.create(null);
        for (const tree of snapshot.objects.filter((object) => object.kind === 'tree')) {
          const rawValue = state.calendarTransmissionDrafts[tree.id]?.[date] ?? String(tree.transmission * 100);
          const percentage = Number(rawValue);
          if (rawValue.trim() === '' || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
            throw new RangeError(`${date} · ${tree.id} 的直射透射率须为 0–100%。当前值：${rawValue || '空'}`);
          }
          transmissions[tree.id] = percentage / 100;
        }
        if (Object.keys(transmissions).length) options.treeTransmissions[date] = transmissions;
      }
    }
    if (Object.keys(options.treeTransmissions ?? {}).length === 0) delete options.treeTransmissions;
    const result = await compute('calendar', { scene: snapshot, dates, options });
    if (requestId !== state.calendarRequestId || revision !== state.analysisRevision) return;
    state.calendar = result;
    renderCalendar();
    status.textContent = `已比较 ${result.entries.length} 个日期；这是逐日结果，不是全年估计。`;
  } catch (error) {
    if (requestId !== state.calendarRequestId || revision !== state.analysisRevision) return;
    status.classList.add('has-error');
    status.textContent = `日期未能比较：${error.message}`;
  } finally {
    if (requestId === state.calendarRequestId) {
      state.calendarBusy = false;
      $('#calendar-compare').disabled = false;
      syncCalculationControls();
      syncReportButton();
    }
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function bind() {
  $('#resolution-button').addEventListener('click', checkResolution);
  $('#temporal-sensitivity-button').addEventListener('click', checkTemporalSensitivity);
  $('#optimizer-sensitivity-button').addEventListener('click', checkOptimizerSensitivity);
  $('#occupancy-window-compare').addEventListener('click', compareOccupancyWindows);
  $('#occupancy-window-zone').addEventListener('change', () => clearOccupancyWindows());
  $('#occupancy-window-range').addEventListener('input', (event) => {
    $('#occupancy-window-range-readout').textContent = `±${formatNumber(Number(event.target.value), 1)} 小时`;
    clearOccupancyWindows();
  });
  ['start', 'end'].forEach((side) => {
    $(`#occupancy-window-availability-${side}`).addEventListener('input', () => {
      syncOccupancyAvailabilityReadout();
      clearOccupancyWindows();
    });
  });
  $('#occupancy-window-allowed-starts').addEventListener('input', () => clearOccupancyWindows());
  $('#calendar-compare').addEventListener('click', compareCalendarDates);
  $('#calendar-return').addEventListener('click', returnFromCalendarPreview);
  [0, 1, 2, 3].forEach((index) => $(`#calendar-date-${index}`).addEventListener('input', clearCalendar));
  $('#calendar-tree-mode').addEventListener('change', (event) => {
    state.calendarTreeMode = event.target.checked;
    invalidateCalendarOnly();
    renderCalendarTreeControls();
  });
  $('#sensitivity-range').addEventListener('input', (event) => {
    state.sensitivityPercent = Number(event.target.value);
    $('#sensitivity-percentage').textContent = `±${state.sensitivityPercent}%`;
    updateSensitivity().catch((error) => { $('#sensitivity-summary').textContent = `人数范围未能计算：${error.message}`; });
  });
  $('#undo-button').addEventListener('click', () => {
    const previous = state.history.at(-1);
    if (!previous) return;
    if (replaceScene(previous, '已撤销上一次场地编辑', false)) state.history.pop();
    $('#undo-button').disabled = state.history.length === 0;
  });
  $('#baseline-button').addEventListener('click', () => {
    state.baseline = !state.baseline;
    $('#baseline-button').setAttribute('aria-pressed', String(state.baseline));
    $('#baseline-button').textContent = state.baseline ? '回到方案' : '看现状';
    renderActivities();
    renderWorld();
  });
  $('#hour-slider').addEventListener('input', (event) => { state.hour = Number(event.target.value); renderWorld(); });
  $('#layer-shadows').addEventListener('click', () => setLayer('shadows'));
  $('#layer-exposure').addEventListener('click', () => { state.routeStudy?.cancelPick(); setLayer('exposure'); });
  $('#place-tree').addEventListener('click', () => togglePlacement('tree'));
  $('#place-sail').addEventListener('click', () => togglePlacement('sail'));
  $('#place-building').addEventListener('click', () => togglePlacement('building'));
  $('#place-existing-tree').addEventListener('click', () => togglePlacement('existing-tree'));
  $('#facility-count').addEventListener('input', (event) => {
    state.facilityCount = Number(event.target.value);
    $('#facility-count-readout').textContent = `${state.facilityCount} 座`;
    clearPlanAlternatives();
    syncFloorControls();
  });
  $('#facility-kind').addEventListener('change', (event) => { state.facilityKind = event.target.value; clearPlanAlternatives(); });
  $('#shade-floor-input').addEventListener('input', (event) => {
    const raw = event.target.value.trim();
    state.shadeFloorPercent = raw === '' ? null : Number(raw);
    clearPlanAlternatives();
  });
  $$('input[name="objective"]').forEach((input) => input.addEventListener('change', (event) => {
    state.objective = event.target.value;
    clearPlanAlternatives();
    syncFloorControls();
  }));
  $('#plan-button').addEventListener('click', async () => {
    if (state.optimizerBusy || state.analysisBusy || state.calendarBusy
      || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy) return;
    if (state.objective === 'floor') {
      const rawTarget = $('#shade-floor-input').value.trim();
      const targetPercent = Number(rawTarget);
      if (rawTarget === '' || !Number.isFinite(targetPercent) || targetPercent < 0 || targetPercent > 100) {
        notify('请先填写 0–100% 的活动区平均遮蔽下限。');
        $('#shade-floor-input').focus();
        return;
      }
      if (state.facilityCount > 2) {
        notify('当前底线搜索最多枚举两座设施，请先把数量调到 1 或 2 座。');
        return;
      }
      state.shadeFloorPercent = targetPercent;
    }
    const revision = state.analysisRevision;
    const snapshot = structuredClone(activeScene());
    const configuration = { count: state.facilityCount, kind: state.facilityKind, objective: state.objective, shadeFloorPercent: state.shadeFloorPercent };
    clearPlanAlternatives();
    const requestId = state.planRequestId;
    state.optimizerBusy = true;
    $('#plan-button').disabled = true;
    syncCalculationControls();
    setStateLabel(configuration.objective === 'floor' ? '枚举底线方案' : '寻找摆法', 'working');
    try {
      const tasks = ['fair', 'total'].map((objective) => compute('optimize', { scene: snapshot, options: { count: configuration.count, kind: configuration.kind, objective, ...analysisOptions } }));
      if (configuration.objective === 'floor') tasks.push(compute('floor', { scene: snapshot, options: {
        minimumShadeFraction: configuration.shadeFloorPercent / 100,
        count: configuration.count,
        kind: configuration.kind
      } }));
      const [fair, total, floor] = await Promise.all([
        ...tasks,
      ]);
      if (requestId !== state.planRequestId) {
        setStateLabel('条件已变');
        notify('方案条件已变化，请按当前条件重新比较；本次结果没有应用。');
        return;
      }
      if (revision !== state.analysisRevision) { notify('场景刚有变化，先刷新日照结果再比较摆法。'); return; }
      state.alternatives = { fair, total, count: configuration.count, kind: configuration.kind, sourceRevision: revision };
      state.floorResult = floor;
      renderAlternatives();
      if (configuration.objective === 'floor' && floor.status !== 'feasible') {
        setStateLabel('底线未达');
        notify(floor.message);
        return;
      }
      applyAlternative(configuration.objective);
      setStateLabel('已更新');
      notify(configuration.objective === 'floor' ? floor.message : '候选摆法已算好；下方可切换比较取舍。');
    } catch (error) { setStateLabel('计算失败', 'error'); notify(error.message || '方案计算失败'); }
    finally {
      state.optimizerBusy = false;
      $('#plan-button').disabled = state.analysisBusy;
      syncCalculationControls();
      syncReportButton();
    }
  });
  $('#add-zone').addEventListener('click', addZone);
  $('#close-zone-editor').addEventListener('click', closeZoneEditor);
  $('#delete-zone').addEventListener('click', deleteOpenZone);
  $('#apply-zone').addEventListener('click', updateOpenZone);
  $('#apply-object').addEventListener('click', updateObject);
  $('#close-object-editor').addEventListener('click', closeObjectEditor);
  $('#delete-object').addEventListener('click', () => {
    state.selectedId = state.objectEditorId;
    removeSelectedObject();
  });
  $('#edit-site-button').addEventListener('click', openSiteDialog);
  $('#method-button').addEventListener('click', () => { const note = $('#method-note'); note.hidden = !note.hidden; $('#method-button').setAttribute('aria-expanded', String(!note.hidden)); });
  $('#export-button').addEventListener('click', exportCurrent);
  $('#report-button').addEventListener('click', exportReport);
  $('#facility-removal-run').addEventListener('click', analyzeFacilityRemovalEffects);
  $('#import-button').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (event) => { importFile(event.target.files?.[0]); event.target.value = ''; });
  $('#reset-button').addEventListener('click', () => {
    const message = state.trySession?.mode === 'temporary'
      ? state.trySession.kind === 'blank'
        ? '恢复到空白草稿？当前临时改动会被替换；如需保留，请先导出场景。'
        : '恢复到链接中的虚构样例？当前试用草稿会被替换；如需保留，请先导出场景。'
      : '恢复到演示小院？本机保存的布置会被替换；先导出场景可以保留。';
    if (window.confirm(message)) {
      const restored = state.trySession?.mode === 'temporary'
        ? structuredClone(state.tryInitialScene)
        : cloneScene(sampleScene);
      const label = state.trySession?.mode === 'temporary' && state.trySession.kind === 'blank'
        ? '已恢复空白草稿'
        : state.trySession?.mode === 'temporary'
          ? '已恢复链接中的虚构样例'
          : '已恢复演示场景';
      replaceScene(restored, label, true, () => state.routeStudy?.clear());
    }
  });
  $('#location-button').addEventListener('click', openSiteDialog);
  appendPlaceOptions();
  $('#site-place').addEventListener('change', applySelectedPlace);
  ['#site-latitude', '#site-longitude'].forEach((selector) => {
    $(selector).addEventListener('input', returnToManualPlace);
  });
  $('#site-dialog').addEventListener('click', (event) => { if (event.target === $('#site-dialog')) $('#site-dialog').close(); });
  $('#site-form').addEventListener('submit', saveSite);
  $('#cancel-site').addEventListener('click', () => $('#site-dialog').close());
  $('#cancel-site-secondary').addEventListener('click', () => $('#site-dialog').close());
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Delete' || state.routeStudy?.isPicking() || !event.target.closest?.('#site-svg')) return;
    removeSelectedObject();
  });
}

function showFatal(error) {
  const target = $('#app-startup');
  document.body.classList.add('is-starting');
  target.hidden = false;
  target.classList.add('has-error');
  target.setAttribute('role', 'alert');
  target.querySelector('strong').textContent = '场景没有启动';
  $('#app-startup-message').textContent = error.message || error;
}

async function start() {
  try {
    state.trySession = resolveTrySession(window.location.search);
    if (state.trySession.mode === 'invalid') throw new Error(state.trySession.message);
    $('#app-startup-message').textContent = state.trySession.mode === 'temporary'
      ? state.trySession.kind === 'blank'
        ? '正在创建临时空白草稿；不会读取或改写设备保存的场地。'
        : '正在下载并完整校验虚构样例；失败时不会读取或改写设备保存的场地。'
      : '正在读取并校验本机保存的场地…';
    state.scene = state.trySession.mode === 'temporary'
      ? state.trySession.kind === 'blank'
        ? createBlankTryDraft()
        : await loadTrySample(state.trySession)
      : makeScene();
    if (state.trySession.mode === 'temporary') state.tryInitialScene = structuredClone(state.scene);
    state.worker = createWorker();
    state.marginalView = createMarginalView({ document });
    state.timelineView = createTimelineView($('#timeline-view'), {
      onTime: (hour) => {
        state.hour = hour;
        $('#hour-slider').value = hour;
        renderWorld();
      }
    });
    state.fieldObservationView = createFieldObservationView({
      document,
      getScene: activeScene,
      getTimeline: () => state.timeline,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy
        || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      isPreview: () => state.calendarPreview !== null,
      onExport: exportFieldObservations
    });
    state.operationalContextView = createOperationalContextView({
      document,
      getScene: activeScene,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy
        || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      isPreview: () => state.calendarPreview !== null,
      onExport: exportOperationalContext
    });
    bind();
    createExperience({ document, compute, onAdopt: adoptExperience, temporary: state.trySession.mode === 'temporary' });
    state.layoutStudy = createLayoutStudy({
      document,
      getScene: () => state.scene,
      isPreview: () => state.calendarPreview !== null,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      onLoad(scene, slot) {
        const changed = replaceScene(scene, `已载入手工摆法 ${slot}；可撤销`, true, () => {
          state.baseline = false;
          state.selectedId = scene.objects.find((object) => object.added)?.id ?? null;
          $('#baseline-button').setAttribute('aria-pressed', 'false');
          $('#baseline-button').textContent = '看现状';
        });
        if (changed) {
          requestAnimationFrame(() => {
            $('#site-viewport').scrollIntoView({ block: 'center' });
            const selected = [...$('#site-svg').querySelectorAll('[data-entity-id]')].find((node) => node.getAttribute('data-entity-id') === state.selectedId);
            (selected ?? $('#site-svg')).focus({ preventScroll: true });
          });
        }
        return changed;
      }
    });
    state.routeStudy = createRouteStudy({
      document,
      getScene: activeScene,
      getHour: () => state.hour,
      getLayer: () => state.layer,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      isPreview: () => state.calendarPreview !== null,
      preparePick() {
        state.placing = null;
        state.selectedId = null;
        closeZoneEditor();
        closeObjectEditor();
        setLayer('shadows');
        syncPlacementButtons();
      },
      onChange: () => { syncPlacementButtons(); renderWorld(); }
    });
    state.zonePatternStudy = createZonePatternStudy({
      document,
      getScene: activeScene,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      isPreview: () => state.calendarPreview !== null,
      compute: computeZonePattern
    });
    state.zoneContinuityStudy = createZoneContinuityStudy({
      document,
      getScene: activeScene,
      isBusy: () => state.analysisBusy || state.optimizerBusy || state.calendarBusy || state.resolutionBusy || state.temporalSensitivityBusy || state.optimizerSensitivityBusy || state.occupancyWindowBusy || state.facilityRemovalBusy,
      isPreview: () => state.calendarPreview !== null,
      compute: computeZoneContinuity
    });
    state.world = createWorldView($('#site-svg'), {
      onSelect: (id) => {
        const zone = state.scene.zones.find((item) => item.id === id);
        if (zone) { openZoneEditor(id, false); return; }
        closeZoneEditor();
        state.selectedId = id;
        if (id) openObjectEditor(id); else closeObjectEditor();
        renderActivities();
        renderWorld();
      },
      onMove: moveEntity,
      onPlace: placeObject,
      onRoutePoint: (point) => state.routeStudy?.point(point),
      onRouteCursor: (point) => state.routeStudy?.moveCursor(point),
      onRouteCancel: () => state.routeStudy?.cancelPick()
    });
    renderFacilityRemoval();
    updateStaticText();
    $('#facility-count').value = state.facilityCount;
    $('#facility-count-readout').textContent = `${state.facilityCount} 座`;
    syncFloorControls();
    renderActivities();
    syncPlacementButtons();
    renderWorld();
    $('#main').setAttribute('aria-busy', 'false');
    $('#app-startup').hidden = true;
    document.body.classList.remove('is-starting');
    await requestAnalysis();
  } catch (error) { showFatal(error); throw error; }
}

start();
