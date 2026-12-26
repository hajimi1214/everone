import { createScene, describeScene, evaluateScene } from './engine.mjs';

const canvas = document.getElementById('motion-canvas');
const context = canvas.getContext('2d');
const delayInput = document.getElementById('delay');
const delayValue = document.getElementById('delay-value');
const timeInput = document.getElementById('time');
const timeValue = document.getElementById('time-value');
const modelEvents = document.getElementById('model-events');
const status = document.getElementById('play-status');
const timingReport = document.getElementById('timing-report');
const playButton = document.getElementById('play');
const pauseButton = document.getElementById('pause');
const modes = [...document.querySelectorAll('input[name="context"]')];
let scene = createScene();
let currentTime = 0;
let animation = null;
let startTimestamp = null;
let previousTime = null;
let previousTimestamp = null;
let callbackCount = 0;
let maximumGap = 0;
let eventBrackets = {};

function paint() {
  const rectangle = canvas.getBoundingClientRect();
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(rectangle.width * pixelRatio));
  const height = Math.max(1, Math.round(rectangle.height * pixelRatio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.fillStyle = '#080e14';
  context.fillRect(0, 0, rectangle.width, rectangle.height);
  const scale = Math.min(rectangle.width / scene.width, rectangle.height / scene.height);
  context.save();
  context.translate((rectangle.width - scene.width * scale) / 2, (rectangle.height - scene.height * scale) / 2);
  context.scale(scale, scale);
  const frame = evaluateScene(scene, currentTime);
  context.font = '17px system-ui, sans-serif';
  context.fillStyle = '#8fa7ad';
  context.fillText('上排 · 只判断这一排', 36, 82);
  context.fillText(frame.context ? '下排 · 只有交接时间改变' : '下排隐藏', 36, 398);
  for (const pair of [frame.target, frame.context]) {
    if (!pair) continue;
    for (const disc of pair.discs) {
      context.beginPath();
      context.arc(disc.x, disc.y, disc.radius, 0, 2 * Math.PI);
      context.fillStyle = disc.id === 'A' ? '#ef756c' : '#9bd49e';
      context.fill();
    }
  }
  context.restore();
  timeInput.value = String(currentTime);
  timeValue.textContent = currentTime.toFixed(0) + ' ms';
}

function clearTiming(message) {
  callbackCount = 0;
  maximumGap = 0;
  eventBrackets = {};
  previousTimestamp = null;
  previousTime = null;
  timingReport.textContent = message;
}

function stopPlayback() {
  if (animation !== null) cancelAnimationFrame(animation);
  animation = null;
  playButton.disabled = false;
  pauseButton.disabled = true;
}

function renderParameters() {
  timeInput.max = String(scene.durationMs);
  const description = describeScene(scene);
  delayValue.textContent = scene.context === 'none' ? '下排隐藏'
    : scene.delayMs === 0 ? '同时 / 0 ms'
      : scene.delayMs < 0 ? '下排提前 ' + Math.abs(scene.delayMs) + ' ms' : '下排延后 ' + scene.delayMs + ' ms';
  modelEvents.textContent = '模型：上排重叠在 ' + description.targetEventMs + ' ms；'
    + (description.contextEventMs === null ? '没有下排事件。' : '下排边缘相接在 ' + description.contextEventMs + ' ms。')
    + ' 位置用逻辑单位，不是视角度数或标定后的物理尺寸。';
  paint();
}

function selectCondition(mode) {
  stopPlayback();
  const delayMs = mode === 'sync' ? 0 : mode === 'early' ? -200 : Number(delayInput.value);
  scene = createScene({ context: mode === 'none' ? 'none' : 'launch', delayMs });
  if (mode === 'sync' || mode === 'early') delayInput.value = String(delayMs);
  currentTime = 0;
  clearTiming('条件已改变，旧的回调记录已清除。');
  renderParameters();
  status.textContent = '条件已设置；按“播放一次”重新观察，上排路径与时刻保持相同。';
}

function bracketText(key, label) {
  const interval = eventBrackets[key];
  return interval ? label + '对应回调前后模型时间 [' + interval[0].toFixed(1) + ', ' + interval[1].toFixed(1) + '] ms。' : label + '尚未跨过。';
}

function showTiming() {
  timingReport.textContent = callbackCount + ' 次动画回调；最大相邻回调间隔 ' + maximumGap.toFixed(1) + ' ms。'
    + bracketText('target', '上排')
    + (scene.context === 'none' ? '' : bracketText('context', '下排'))
    + (maximumGap > 50 ? ' 出现大于 50 ms 的回调间隙，请勿用这次播放比较细微时差。' : '')
    + ' 这些区间不是物理显示延迟或屏幕刷新精度的测量。';
}

function tick(timestamp) {
  if (document.hidden) {
    stopPlayback();
    clearTiming('页面进入后台，本次播放终止，不保留不完整的计时。');
    return;
  }
  if (startTimestamp === null) startTimestamp = timestamp;
  currentTime = Math.min(scene.durationMs, Math.max(0, timestamp - startTimestamp));
  if (previousTimestamp !== null) maximumGap = Math.max(maximumGap, timestamp - previousTimestamp);
  callbackCount += 1;
  for (const [key, eventTime] of [['target', scene.targetEventMs], ['context', scene.context === 'none' ? null : scene.targetEventMs + scene.delayMs]]) {
    if (eventTime !== null && previousTime !== null && previousTime < eventTime && currentTime >= eventTime) {
      eventBrackets[key] = [previousTime, currentTime];
    }
  }
  previousTimestamp = timestamp;
  previousTime = currentTime;
  paint();
  if (currentTime < scene.durationMs) {
    animation = requestAnimationFrame(tick);
  } else {
    stopPlayback();
    showTiming();
    status.textContent = '播放完毕。现在可以只改变旁边那次运动的时差，再看一次。';
  }
}

playButton.addEventListener('click', () => {
  stopPlayback();
  currentTime = 0;
  startTimestamp = null;
  clearTiming('正在播放；完成后显示本次回调区间。');
  playButton.disabled = true;
  pauseButton.disabled = false;
  status.textContent = '正在播放：只判断上排的运动。';
  animation = requestAnimationFrame(tick);
});

pauseButton.addEventListener('click', () => {
  stopPlayback();
  showTiming();
  status.textContent = '已停在模型 ' + currentTime.toFixed(0) + ' ms；静态帧不能代表动态的知觉体验。';
});

timeInput.addEventListener('input', () => {
  stopPlayback();
  currentTime = Number(timeInput.value);
  clearTiming('这是手动逐时刻查看，不是一次真实时间播放。');
  paint();
  status.textContent = '逐时刻查看：上排位置只随模型时间改变，不随下排条件改变。';
});

document.getElementById('contact').addEventListener('click', () => {
  stopPlayback();
  currentTime = scene.targetEventMs;
  clearTiming('查看解析交接时刻；没有播放计时记录。');
  paint();
  status.textContent = '上排两圆在同一中心，前景圆遮住后景圆。下排若同步，此刻只是两圆边缘相接。';
});

modes.forEach(input => input.addEventListener('change', () => {
  if (input.checked) selectCondition(input.value);
}));

delayInput.addEventListener('input', () => {
  modes.forEach(input => { input.checked = input.value === 'custom'; });
  selectCondition('custom');
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden || animation === null) return;
  stopPlayback();
  clearTiming('页面进入后台，本次播放终止，不保留不完整的计时。');
  status.textContent = '因页面进入后台已终止播放；回到前台不会自动补播，请手动重新播放。';
});

window.addEventListener('resize', () => {
  if (animation !== null) {
    stopPlayback();
    clearTiming('窗口尺寸已改变，本次播放终止。');
    status.textContent = '窗口尺寸改变；请在稳定尺寸下重新播放。';
  }
  paint();
});

renderParameters();
