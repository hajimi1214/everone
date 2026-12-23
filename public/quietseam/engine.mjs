function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label}必须是对象。`);
  }
}

export function validateScene(source) {
  requireRecord(source, '场景');
  if (source.schemaVersion !== 1) throw new Error('场景版本必须是 1。');
  if (typeof source.title !== 'string') throw new Error('场景标题必须是字符串。');
  const horizon = source.horizon;
  if (!Number.isFinite(horizon) || horizon < 1 || horizon > 120) {
    throw new Error('时域必须是 1 到 120 分钟之间的有限数值。');
  }
  if (!Array.isArray(source.events) || source.events.length > 12) {
    throw new Error('任务必须是最多包含 12 项的数组。');
  }
  const seen = new Set();
  const events = [];
  for (const sourceEvent of source.events) {
    requireRecord(sourceEvent, '任务');
    const { id, label, duration, release, deadline, start } = sourceEvent;
    if (typeof id !== 'string' || id.trim().length === 0 || id.length > 64) {
      throw new Error('任务 ID 必须是 1 到 64 字符的非空白字符串。');
    }
    if (seen.has(id)) throw new Error('任务 ID 不能重复。');
    if (typeof label !== 'string') throw new Error('任务名称必须是字符串。');
    if (![duration, release, deadline, start].every(Number.isFinite)) {
      throw new Error('任务时长、时窗和开始时间必须是有限数值。');
    }
    if (duration <= 0 || release < 0 || deadline > horizon || duration > deadline - release) {
      throw new Error('任务时长必须为正，且完整容纳在时域内的可用时窗中。');
    }
    if (start < release || start + duration > deadline) {
      throw new Error('任务的初始安排必须完整位于其可用时窗内。');
    }
    seen.add(id);
    events.push({ id, label, duration, release, deadline, start });
  }
  const ordered = [...events].sort((first, second) => first.start - second.start);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].start < ordered[index - 1].start + ordered[index - 1].duration) {
      throw new Error('初始安排中的任务不能重叠；端点相接允许。');
    }
  }
  return { schemaVersion: 1, title: source.title, horizon, events };
}

export function analyzeSchedule(scene) {
  const validated = validateScene(scene);
  const ordered = [...validated.events].sort((first, second) => first.start - second.start);
  const quietIntervals = [];
  let busyMinutes = 0;
  let previousEnd = 0;
  for (const event of ordered) {
    if (event.start > previousEnd) quietIntervals.push({ start: previousEnd, end: event.start });
    busyMinutes += event.duration;
    previousEnd = event.start + event.duration;
  }
  if (previousEnd < validated.horizon) {
    quietIntervals.push({ start: previousEnd, end: validated.horizon });
  }
  return {
    busyMinutes,
    quietMinutes: validated.horizon - busyMinutes,
    longestQuietMinutes: Math.max(0, ...quietIntervals.map(({ start, end }) => end - start)),
    quietIntervals
  };
}

function precedesByInput(candidateMask, currentMask, eventCount) {
  for (let index = 0; index < eventCount; index += 1) {
    const eventBit = 1 << index;
    if ((candidateMask & eventBit) !== (currentMask & eventBit)) {
      return (candidateMask & eventBit) !== 0;
    }
  }
  return false;
}

export function reserveQuiet(scene, request) {
  const validated = validateScene(scene);
  requireRecord(request, '安静时段');
  const { start, end } = request;
  if (!Number.isFinite(start) || !Number.isFinite(end)
    || start < 0 || start >= end || end > validated.horizon) {
    throw new Error('安静时段必须满足 0 ≤ 开始 < 结束 ≤ 时域。');
  }
  const quiet = { start, end };
  const { events } = validated;
  const stateCount = 1 << events.length;
  const finishes = new Float64Array(stateCount).fill(Infinity);
  const chosenEvents = new Int16Array(stateCount).fill(-1);
  const chosenStarts = new Float64Array(stateCount);
  finishes[0] = 0;
  for (let mask = 0; mask < stateCount; mask += 1) {
    if (!Number.isFinite(finishes[mask])) continue;
    for (let eventIndex = 0; eventIndex < events.length; eventIndex += 1) {
      const eventBit = 1 << eventIndex;
      if ((mask & eventBit) !== 0) continue;
      const event = events[eventIndex];
      let eventStart = Math.max(finishes[mask], event.release);
      if (eventStart < quiet.end && eventStart + event.duration > quiet.start) {
        eventStart = quiet.end;
      }
      const finish = eventStart + event.duration;
      const nextMask = mask | eventBit;
      if (finish <= event.deadline && finish < finishes[nextMask]) {
        finishes[nextMask] = finish;
        chosenEvents[nextMask] = eventIndex;
        chosenStarts[nextMask] = eventStart;
      }
    }
  }

  const fullMask = stateCount - 1;
  if (!Number.isFinite(finishes[fullMask])) {
    const subsetSizes = new Uint8Array(stateCount);
    let blockingMask = 0;
    let blockingSize = events.length + 1;
    for (let mask = 1; mask < stateCount; mask += 1) {
      subsetSizes[mask] = subsetSizes[mask >> 1] + (mask & 1);
      if (Number.isFinite(finishes[mask])) continue;
      if (subsetSizes[mask] < blockingSize
        || subsetSizes[mask] === blockingSize && precedesByInput(mask, blockingMask, events.length)) {
        blockingMask = mask;
        blockingSize = subsetSizes[mask];
      }
    }
    return {
      status: 'infeasible', quiet, scene: null,
      blockingIds: events.filter((_event, index) => (blockingMask & (1 << index)) !== 0).map(({ id }) => id)
    };
  }

  let mask = fullMask;
  while (mask !== 0) {
    const eventIndex = chosenEvents[mask];
    events[eventIndex].start = chosenStarts[mask];
    mask ^= 1 << eventIndex;
  }
  return { status: 'feasible', quiet, scene: validated, blockingIds: [] };
}

export function createExample(kind = 'open') {
  if (kind !== 'open' && kind !== 'constrained') throw new Error('未知的庭院示例类型。');
  const open = kind === 'open';
  const tasks = [
    { id: 'A', label: '搬摆庭院桌椅' },
    { id: 'B', label: '清扫院内小径' },
    { id: 'C', label: '整理花盆工具' },
    { id: 'D', label: '收拢活动用品' }
  ];
  return {
    schemaVersion: 1,
    title: open ? '虚构庭院 · 自由时窗' : '虚构庭院 · 分段时窗',
    horizon: 12,
    events: tasks.map(({ id, label }, index) => ({
      id, label, duration: open ? 1 : 2,
      release: open || index < 2 ? 0 : 6,
      deadline: open || index >= 2 ? 12 : 6,
      start: index * 3
    }))
  };
}
