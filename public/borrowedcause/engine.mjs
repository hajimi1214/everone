export const LIMITS = Object.freeze({
  minimumDelayMs: -300, maximumDelayMs: 300,
  minimumRadius: 16, maximumRadius: 32,
  minimumSpeed: 160, maximumSpeed: 400
});

export const DEFAULT_SCENE = Object.freeze({
  schemaVersion: 1, context: 'none', delayMs: 0, radius: 24, speed: 240,
  width: 960, height: 480, durationMs: 2400, targetEventMs: 1200, motionMs: 700
});

export const FRAME_COLUMNS = Object.freeze([
  'rafTimestampMs', 'tMs',
  'target.B.x', 'target.B.y', 'target.A.x', 'target.A.y',
  'context.B.x', 'context.B.y', 'context.A.x', 'context.A.y'
]);

export const FRAME_TIME_BASIS = 'requestAnimationFrame 回调时戳；不代表物理呈现时刻。';

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(label + '必须是普通对象。');
  }
}

function requireKeys(value, allowed, label, complete = false) {
  requireRecord(value, label);
  if (Object.keys(value).some(key => !allowed.includes(key))
    || (complete && allowed.some(key => !Object.hasOwn(value, key)))) {
    throw new TypeError(label + '字段不符合约定。');
  }
}

function requireNumber(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(label + '必须是 ' + minimum + ' 到 ' + maximum + ' 之间的有限数。');
  }
}

export function createScene(options = {}) {
  requireKeys(options, ['context', 'delayMs', 'radius', 'speed'], '场景选项');
  return validateScene({ ...DEFAULT_SCENE, ...options });
}

export function validateScene(scene) {
  requireKeys(scene, Object.keys(DEFAULT_SCENE), '场景', true);
  for (const key of ['schemaVersion', 'width', 'height', 'durationMs', 'targetEventMs', 'motionMs']) {
    if (scene[key] !== DEFAULT_SCENE[key]) throw new RangeError('不支持的固定场景字段：' + key);
  }
  if (!['none', 'launch'].includes(scene.context)) throw new TypeError('context 必须是 none 或 launch。');
  requireNumber(scene.delayMs, LIMITS.minimumDelayMs, LIMITS.maximumDelayMs, '下方交接延迟 ms');
  requireNumber(scene.radius, LIMITS.minimumRadius, LIMITS.maximumRadius, '半径');
  requireNumber(scene.speed, LIMITS.minimumSpeed, LIMITS.maximumSpeed, '速度（逻辑单位/秒）');
  return { ...scene };
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function pairFrame(scene, tMs, eventMs, centerY, contactDistance) {
  const relativeMs = tMs - eventMs;
  const centerX = scene.width / 2;
  const incomingX = centerX - contactDistance + scene.speed * clamp(relativeMs, -scene.motionMs, 0) / 1000;
  const outgoingX = centerX + scene.speed * clamp(relativeMs, 0, scene.motionMs) / 1000;
  const incomingVelocity = relativeMs >= -scene.motionMs && relativeMs < 0 ? scene.speed : 0;
  const outgoingVelocity = relativeMs >= 0 && relativeMs < scene.motionMs ? scene.speed : 0;
  const phase = relativeMs < -scene.motionMs ? 'waiting'
    : relativeMs < 0 ? 'approach' : relativeMs < scene.motionMs ? 'depart' : 'finished';
  return {
    discs: [
      { id: 'B', x: outgoingX, y: centerY, radius: scene.radius, vx: outgoingVelocity, vy: 0 },
      { id: 'A', x: incomingX, y: centerY, radius: scene.radius, vx: incomingVelocity, vy: 0 }
    ],
    drawOrder: ['B', 'A'],
    phase
  };
}

export function evaluateScene(scene, tMs) {
  const valid = validateScene(scene);
  requireNumber(tMs, 0, valid.durationMs, '场景绝对时间 ms');
  return {
    tMs,
    hasSynchronousLowerCollision: valid.context === 'launch' && valid.delayMs === 0,
    target: pairFrame(valid, tMs, valid.targetEventMs, 184, 0),
    context: valid.context === 'none' ? null
      : pairFrame(valid, tMs, valid.targetEventMs + valid.delayMs, 184 + 4 * valid.radius, 2 * valid.radius)
  };
}

function segment(startMs, endMs, fromX, toX, centerY) {
  return { startMs, endMs, from: { x: fromX, y: centerY }, to: { x: toX, y: centerY } };
}

function pairDescription(scene, eventMs, centerY, contactDistance) {
  const centerX = scene.width / 2;
  const travel = scene.speed * scene.motionMs / 1000;
  const incomingEnd = centerX - contactDistance;
  const incomingStart = incomingEnd - travel;
  const outgoingEnd = centerX + travel;
  const startMs = eventMs - scene.motionMs;
  const endMs = eventMs + scene.motionMs;
  return {
    startMs, eventMs, endMs,
    minimumCenterDistance: contactDistance, minimumAtMs: eventMs,
    signedEdgeGapAtMinimum: contactDistance - 2 * scene.radius,
    paths: [
      { id: 'A', segments: [
        segment(0, startMs, incomingStart, incomingStart, centerY),
        segment(startMs, eventMs, incomingStart, incomingEnd, centerY),
        segment(eventMs, scene.durationMs, incomingEnd, incomingEnd, centerY)
      ] },
      { id: 'B', segments: [
        segment(0, eventMs, centerX, centerX, centerY),
        segment(eventMs, endMs, centerX, outgoingEnd, centerY),
        segment(endMs, scene.durationMs, outgoingEnd, outgoingEnd, centerY)
      ] }
    ]
  };
}

export function describeScene(scene) {
  const valid = validateScene(scene);
  const present = valid.context === 'launch';
  const contextEventMs = present ? valid.targetEventMs + valid.delayMs : null;
  return {
    timeBasis: '声明的连续模型时间 ms；不是实测呈现时刻。',
    durationMs: valid.durationMs, targetEventMs: valid.targetEventMs, contextEventMs,
    delayMs: present ? valid.delayMs : null,
    hasSynchronousLowerCollision: present && valid.delayMs === 0,
    rowCenterDistance: 4 * valid.radius, blankGap: 2 * valid.radius,
    target: pairDescription(valid, valid.targetEventMs, 184, 0),
    context: present ? {
      ...pairDescription(valid, contextEventMs, 184 + 4 * valid.radius, 2 * valid.radius),
      signedEdgeGapAtTargetEvent: valid.speed * Math.abs(valid.delayMs) / 1000
    } : null,
    identityReadings: {
      launch: { incomingId: 'A', outgoingId: 'B' },
      passing: { movingIds: ['A', 'B'], stationaryIds: ['B', 'A'], requiresColorChange: true }
    }
  };
}

export function playbackTime(elapsedMs, options = {}) {
  requireNumber(elapsedMs, 0, Number.MAX_SAFE_INTEGER, '播放经过时间 ms');
  requireKeys(options, ['phaseMs', 'startMs', 'endMs'], '播放选项');
  const startMs = Object.hasOwn(options, 'startMs') ? options.startMs : 0;
  const endMs = Object.hasOwn(options, 'endMs') ? options.endMs : DEFAULT_SCENE.durationMs;
  const phaseMs = Object.hasOwn(options, 'phaseMs') ? options.phaseMs : startMs;
  requireNumber(startMs, 0, DEFAULT_SCENE.durationMs, '播放窗口起点 ms');
  requireNumber(endMs, 0, DEFAULT_SCENE.durationMs, '播放窗口终点 ms');
  if (startMs >= endMs) throw new RangeError('播放窗口起点必须早于终点。');
  requireNumber(phaseMs, startMs, endMs, '播放相位 ms');
  return clamp(phaseMs + elapsedMs, startMs, endMs);
}

export function recordFrame(scene, tMs, rafTimestampMs) {
  requireNumber(rafTimestampMs, 0, Number.MAX_SAFE_INTEGER, 'rAF 回调时戳 ms');
  const frame = evaluateScene(scene, tMs);
  return [rafTimestampMs, tMs, ...frame.target.discs.flatMap(disc => [disc.x, disc.y]),
    ...(frame.context ? frame.context.discs.flatMap(disc => [disc.x, disc.y]) : [null, null, null, null])];
}
