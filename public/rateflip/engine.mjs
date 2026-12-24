export const MAX_TASKS = 8;
export const MAX_SEARCH_SCHEDULES = 100000;
export const MAX_RETURNED_WITNESSES = 500;
const COST_SCALE = 2000n;

function integer(value, label, minimum, maximum) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new TypeError(label + '必须是范围内的安全整数。');
  return value;
}

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(label + '字段不符合定义。');
  }
}

function copyModel(source) {
  exactKeys(source, ['slots', 'powerCapW', 'rates', 'tasks'], '模型');
  const slots = integer(source.slots, '半小时格数', 2, 48);
  if (!Array.isArray(source.rates) || source.rates.length !== 2) throw new TypeError('必须恰好定义 A、B 两种费率。');
  const rates = source.rates.map((rate, index) => {
    exactKeys(rate, ['id', 'label', 'dailyFeeCents', 'centsPerKwh'], '费率 ' + (index + 1));
    if (rate.id !== (index === 0 ? 'A' : 'B') || typeof rate.label !== 'string' || !rate.label.trim() || rate.label.length > 100) throw new TypeError('费率顺序与名称无效。');
    const dailyFeeCents = integer(rate.dailyFeeCents, '每日固定费', 0, 1000000);
    if (!Array.isArray(rate.centsPerKwh) || rate.centsPerKwh.length !== slots) throw new TypeError('每种费率必须为每个半小时格提供一个价格。');
    const prices = rate.centsPerKwh.map(price => integer(price, '分时电价', 0, 100000));
    return { id: rate.id, label: rate.label, dailyFeeCents, centsPerKwh: prices };
  });
  const powerCapW = integer(source.powerCapW, '同时负载上限', 1, 100000);
  if (!Array.isArray(source.tasks) || source.tasks.length < 1 || source.tasks.length > MAX_TASKS) throw new RangeError('任务数量必须在 1–' + MAX_TASKS + ' 项。');
  const ids = new Set();
  const tasks = source.tasks.map((task, index) => {
    exactKeys(task, ['id', 'label', 'powerW', 'durationSlots', 'startSlots', 'currentStartSlot'], '任务 ' + (index + 1));
    if (typeof task.id !== 'string' || !task.id.trim() || task.id.length > 64 || ids.has(task.id)) throw new TypeError('任务 ID 必须非空、唯一且不超过 64 字符。');
    ids.add(task.id);
    if (typeof task.label !== 'string' || !task.label.trim() || task.label.length > 100) throw new TypeError('任务名称必须非空且不超过 100 字符。');
    const powerW = integer(task.powerW, '任务功率', 1, powerCapW);
    const durationSlots = integer(task.durationSlots, '任务时长', 1, slots);
    if (!Array.isArray(task.startSlots) || task.startSlots.length < 1) throw new TypeError('每个任务至少需要一个允许开始时刻。');
    const startSlots = task.startSlots.map(start => integer(start, '任务开始时刻', 0, slots - durationSlots));
    if (new Set(startSlots).size !== startSlots.length) throw new TypeError('任务允许时刻不能重复。');
    const currentStartSlot = integer(task.currentStartSlot, '当前开始时刻', 0, slots - durationSlots);
    if (!startSlots.includes(currentStartSlot)) throw new RangeError('当前开始时刻必须在允许集合内。');
    return { id: task.id, label: task.label, powerW, durationSlots, startSlots, currentStartSlot };
  });
  const model = { slots, powerCapW, rates, tasks };
  const current = model.tasks.map(task => task.currentStartSlot);
  if (!isFeasible(model, current)) throw new RangeError('当前排程超过同时负载上限。');
  return model;
}

function isFeasible(model, starts) {
  const load = Array(model.slots).fill(0);
  for (let index = 0; index < model.tasks.length; index += 1) {
    const task = model.tasks[index];
    const start = starts[index];
    if (!task.startSlots.includes(start)) return false;
    for (let slot = start; slot < start + task.durationSlots; slot += 1) {
      load[slot] += task.powerW;
      if (load[slot] > model.powerCapW) return false;
    }
  }
  return true;
}

function cost(model, starts, rate) {
  let units = BigInt(rate.dailyFeeCents) * COST_SCALE;
  model.tasks.forEach((task, index) => {
    for (let slot = starts[index]; slot < starts[index] + task.durationSlots; slot += 1) {
      units += BigInt(task.powerW) * BigInt(rate.centsPerKwh[slot]);
    }
  });
  return units;
}

function displayCost(units) { return Number(units) / Number(COST_SCALE * 100n); }

function loadFor(model, starts) {
  const values = Array(model.slots).fill(0);
  model.tasks.forEach((task, index) => {
    for (let slot = starts[index]; slot < starts[index] + task.durationSlots; slot += 1) values[slot] += task.powerW;
  });
  return values;
}

function evaluate(model, starts) {
  const aUnits = cost(model, starts, model.rates[0]);
  const bUnits = cost(model, starts, model.rates[1]);
  return {
    starts: [...starts],
    aUnits: String(aUnits), bUnits: String(bUnits),
    aCost: displayCost(aUnits), bCost: displayCost(bUnits),
    aMinusBUnits: String(aUnits - bUnits),
    loadW: loadFor(model, starts),
    movedTaskIds: model.tasks.flatMap((task, index) => starts[index] === task.currentStartSlot ? [] : [task.id]),
    movedCount: model.tasks.reduce((count, task, index) => count + Number(starts[index] !== task.currentStartSlot), 0)
  };
}

export function analyzeTariffs(source) {
  const model = copyModel(source);
  let feasibleSchedules = 0;
  const baseline = evaluate(model, model.tasks.map(task => task.currentStartSlot));
  const baselineWinner = BigInt(baseline.aUnits) < BigInt(baseline.bUnits) ? 'A' : BigInt(baseline.bUnits) < BigInt(baseline.aUnits) ? 'B' : 'equal';
  let contrastingSchedules = 0;
  let oneMoveContrasts = 0;
  let minimumMoves = null;
  let minimumWitnessCount = 0;
  let witnesses = [];
  let closestOneMove = null;
  const starts = Array(model.tasks.length).fill(0);
  const load = Array(model.slots).fill(0);
  function search(index) {
    if (index === model.tasks.length) {
      feasibleSchedules += 1;
      if (feasibleSchedules > MAX_SEARCH_SCHEDULES) throw new RangeError('可行排程超过搜索上限 ' + MAX_SEARCH_SCHEDULES + '；收紧开始时刻或任务范围。');
      const schedule = evaluate(model, starts);
      const aUnits = BigInt(schedule.aUnits);
      const bUnits = BigInt(schedule.bUnits);
      const strictFlip = baselineWinner === 'A' ? bUnits < aUnits : baselineWinner === 'B' ? aUnits < bUnits : false;
      if (schedule.movedCount === 1) {
        if (strictFlip) oneMoveContrasts += 1;
        const gap = BigInt(schedule.aMinusBUnits);
        const nearer = closestOneMove === null || (baselineWinner === 'A' && gap > BigInt(closestOneMove.aMinusBUnits))
          || (baselineWinner === 'B' && gap < BigInt(closestOneMove.aMinusBUnits));
        if (nearer && baselineWinner !== 'equal') closestOneMove = schedule;
      }
      if (strictFlip) {
        contrastingSchedules += 1;
        if (minimumMoves === null || schedule.movedCount < minimumMoves) {
          minimumMoves = schedule.movedCount;
          minimumWitnessCount = 1;
          witnesses = [schedule];
        } else if (schedule.movedCount === minimumMoves) {
          minimumWitnessCount += 1;
          if (witnesses.length < MAX_RETURNED_WITNESSES) witnesses.push(schedule);
        }
      }
      return;
    }
    const task = model.tasks[index];
    for (const start of task.startSlots) {
      let valid = true;
      for (let slot = start; slot < start + task.durationSlots; slot += 1) if (load[slot] + task.powerW > model.powerCapW) { valid = false; break; }
      if (!valid) continue;
      starts[index] = start;
      for (let slot = start; slot < start + task.durationSlots; slot += 1) load[slot] += task.powerW;
      search(index + 1);
      for (let slot = start; slot < start + task.durationSlots; slot += 1) load[slot] -= task.powerW;
    }
  }
  search(0);
  const maximumLoad = Math.max(...baseline.loadW);
  return {
    model,
    summary: { feasibleSchedules, baselineWinner, minimumMoves, minimumWitnessCount, returnedWitnesses: witnesses.length, witnessesComplete: minimumWitnessCount === witnesses.length, contrastingSchedules, oneMoveContrasts, maximumLoadW: maximumLoad },
    baseline,
    closestOneMove,
    witnesses: witnesses.map(witness => ({ ...witness })),
    tariffLabels: model.rates.map(rate => rate.label)
  };
}
