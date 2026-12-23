export const RIVER_WIDTH = 40;
export const RIVER_HEIGHT = 22;
export const RIVER_INLET = Object.freeze({ x: 0, z: 11 });
export const RIVER_OUTLET = Object.freeze({ x: 39, z: 11 });

const CELL_COUNT = RIVER_WIDTH * RIVER_HEIGHT;
const SCHEMA_VERSION = 1;

function cellIndex(point) {
  if (!point || !Number.isInteger(point.x) || !Number.isInteger(point.z)
    || point.x < 0 || point.x >= RIVER_WIDTH || point.z < 0 || point.z >= RIVER_HEIGHT) {
    throw new RangeError('沙床坐标必须是河床边界内的整数格。');
  }
  return point.z * RIVER_WIDTH + point.x;
}

function copyHistory(history) {
  return history.map(event => ({
    ...event,
    ...(event.from ? { from: { ...event.from } } : {}),
    ...(event.to ? { to: { ...event.to } } : {})
  }));
}

function copyOrigin(world) {
  return {
    initialBed: world.initialBed === undefined ? makeRiverbed() : [...world.initialBed],
    initialWater: world.initialWater === undefined ? new Array(CELL_COUNT).fill(0) : [...world.initialWater]
  };
}

function sumGrid(grid, label) {
  let total = 0;
  for (const value of grid) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label}格必须是非负安全整数。`);
    }
    total += value;
    if (!Number.isSafeInteger(total)) throw new RangeError(`${label}总量超出安全整数范围。`);
  }
  return total;
}

function validateWorld(world) {
  if (!world || typeof world !== 'object' || Array.isArray(world)) {
    throw new TypeError('河流世界必须是对象。');
  }
  if (world.schemaVersion !== SCHEMA_VERSION || world.width !== RIVER_WIDTH || world.height !== RIVER_HEIGHT) {
    throw new RangeError('河流世界格式或有限网格尺寸不匹配。');
  }
  if (world.inlet?.x !== RIVER_INLET.x || world.inlet?.z !== RIVER_INLET.z
    || world.outlet?.x !== RIVER_OUTLET.x || world.outlet?.z !== RIVER_OUTLET.z) {
    throw new RangeError('入口和出口固定在沙床两端。');
  }
  if (!Array.isArray(world.bed) || world.bed.length !== CELL_COUNT
    || !Array.isArray(world.water) || world.water.length !== CELL_COUNT) {
    throw new RangeError('沙床和水格必须正好覆盖 40 × 22 个格子。');
  }
  const soilTotal = sumGrid(world.bed, '沙床');
  const waterTotal = sumGrid(world.water, '水');
  if (soilTotal !== world.soilTotal) throw new RangeError('沙床总量与保存的土量不一致。');
  if ((world.initialBed === undefined) !== (world.initialWater === undefined)
    || (world.initialBed !== undefined && (!Array.isArray(world.initialBed) || world.initialBed.length !== CELL_COUNT
      || !Array.isArray(world.initialWater) || world.initialWater.length !== CELL_COUNT
      || sumGrid(world.initialBed, '起始沙床') !== soilTotal))) {
    throw new RangeError('回放所需的起始状态无效或土量不一致。');
  }
  if (world.initialWater !== undefined) sumGrid(world.initialWater, '起始水');
  if (!Number.isSafeInteger(world.tick) || world.tick < 0 || !Array.isArray(world.history)) {
    throw new RangeError('水步数或交接历史无效。');
  }

  let waterSteps = 0;
  let previousWaterAfter = null;
  for (let index = 0; index < world.history.length; index += 1) {
    const event = world.history[index];
    if (!event || event.sequence !== index + 1) {
      throw new RangeError('交接历史的顺序或水步数不连续。');
    }
    if (event.type === 'sand-move') {
      const fromIndex = cellIndex(event.from);
      const toIndex = cellIndex(event.to);
      if (event.tick !== waterSteps || fromIndex === toIndex || !Number.isSafeInteger(event.units) || event.units < 1
        || event.soilBefore !== event.soilAfter || event.soilAfter !== soilTotal) {
        throw new RangeError('搬沙历史不是等量的格内转移。');
      }
      continue;
    }
    if (event.type !== 'water-step' || event.tick !== waterSteps + 1) {
      throw new RangeError('交接历史包含无效事件或水步数空洞。');
    }
    const ledgerValues = [event.storedBefore, event.inflow, event.outflow, event.storedAfter, event.residual];
    if (!ledgerValues.every(Number.isSafeInteger) || event.storedBefore < 0 || event.inflow < 0
      || event.outflow < 0 || event.storedAfter < 0 || event.residual !== 0
      || !Number.isSafeInteger(event.storedBefore + event.inflow)
      || !Number.isSafeInteger(event.outflow + event.storedAfter)
      || event.storedBefore + event.inflow - event.outflow !== event.storedAfter
      || (previousWaterAfter !== null && previousWaterAfter !== event.storedBefore)) {
      throw new RangeError('进出水 ledger 不守恒或前后步不衔接。');
    }
    waterSteps += 1;
    previousWaterAfter = event.storedAfter;
  }
  if (waterSteps !== world.tick || (previousWaterAfter !== null && previousWaterAfter !== waterTotal)) {
    throw new RangeError('世界水步数或当前水量与交接历史不一致。');
  }
  return { soilTotal, waterTotal };
}

function makeRiverbed() {
  const bed = new Array(CELL_COUNT);
  for (let z = 0; z < RIVER_HEIGHT; z += 1) {
    for (let x = 0; x < RIVER_WIDTH; x += 1) {
      const channelGrade = Math.floor((RIVER_WIDTH - 1 - x) / 8);
      bed[z * RIVER_WIDTH + x] = channelGrade + 2 * Math.abs(z - RIVER_INLET.z);
    }
  }
  return bed;
}

export function createWorld({ bed = makeRiverbed(), water = new Array(CELL_COUNT).fill(0) } = {}) {
  if (!Array.isArray(bed) || bed.length !== CELL_COUNT || !Array.isArray(water) || water.length !== CELL_COUNT) {
    throw new RangeError('初始沙床和水格必须正好覆盖 40 × 22 个格子。');
  }
  const nextBed = [...bed];
  const nextWater = [...water];
  const soilTotal = sumGrid(nextBed, '沙床');
  sumGrid(nextWater, '水');
  return {
    schemaVersion: SCHEMA_VERSION,
    width: RIVER_WIDTH,
    height: RIVER_HEIGHT,
    inlet: { ...RIVER_INLET },
    outlet: { ...RIVER_OUTLET },
    tick: 0,
    soilTotal,
    initialBed: [...nextBed],
    initialWater: [...nextWater],
    bed: nextBed,
    water: nextWater,
    history: []
  };
}

export function totalSoil(world) {
  return validateWorld(world).soilTotal;
}

export function totalWater(world) {
  return validateWorld(world).waterTotal;
}

export function moveSand(world, { from, to, units } = {}) {
  const totals = validateWorld(world);
  const fromIndex = cellIndex(from);
  const toIndex = cellIndex(to);
  if (!Number.isSafeInteger(units) || units < 1) throw new RangeError('搬运量必须是正整数格。');
  if (fromIndex === toIndex) throw new RangeError('沙子必须搬到另一格。');
  if (world.bed[fromIndex] < units) throw new RangeError('起点没有足够的沙子可挖。');
  if (!Number.isSafeInteger(world.bed[toIndex] + units)) throw new RangeError('终点沙床高度超出安全整数范围。');

  const bed = [...world.bed];
  bed[fromIndex] -= units;
  bed[toIndex] += units;
  const history = copyHistory(world.history);
  history.push({
    sequence: history.length + 1,
    type: 'sand-move',
    tick: world.tick,
    from: { ...from },
    to: { ...to },
    units,
    soilBefore: totals.soilTotal,
    soilAfter: totals.soilTotal
  });
  return { ...world, ...copyOrigin(world), inlet: { ...world.inlet }, outlet: { ...world.outlet }, bed, water: [...world.water], history };
}

function downstreamCell(index, bed, water) {
  const x = index % RIVER_WIDTH;
  const z = Math.floor(index / RIVER_WIDTH);
  const surface = bed[index] + water[index];
  const neighbors = [];
  if (x + 1 < RIVER_WIDTH) neighbors.push({ index: index + 1, priority: 0, east: true });
  if (z > 0) neighbors.push({ index: index - RIVER_WIDTH, priority: 1, east: false });
  if (z + 1 < RIVER_HEIGHT) neighbors.push({ index: index + RIVER_WIDTH, priority: 2, east: false });
  if (x > 0) neighbors.push({ index: index - 1, priority: 3, east: false });
  const lower = neighbors.filter(neighbor => bed[neighbor.index] + water[neighbor.index] < surface);
  if (lower.length > 0) {
    lower.sort((first, second) => bed[first.index] + water[first.index] - bed[second.index] - water[second.index]
      || first.priority - second.priority);
    return lower[0].index;
  }
  const east = neighbors.find(neighbor => neighbor.east
    && bed[neighbor.index] + water[neighbor.index] === surface);
  return east?.index ?? -1;
}

function advanceWaterState(bed, currentWater, inlet, outlet, inflow) {
  const storedBefore = sumGrid(currentWater, '水');
  if (!Number.isSafeInteger(storedBefore + inflow)) throw new RangeError('入口水量使总水量超出安全整数范围。');
  const sourceWater = [...currentWater];
  const inletIndex = cellIndex(inlet);
  sourceWater[inletIndex] += inflow;
  if (!Number.isSafeInteger(sourceWater[inletIndex])) throw new RangeError('入口水量超出安全整数范围。');

  const water = [...sourceWater];
  const outletIndex = cellIndex(outlet);
  for (let index = 0; index < CELL_COUNT; index += 1) {
    if (index === outletIndex) continue;
    const nextIndex = downstreamCell(index, bed, sourceWater);
    if (nextIndex < 0 || sourceWater[index] === 0) continue;
    water[index] -= sourceWater[index];
    water[nextIndex] += sourceWater[index];
    if (!Number.isSafeInteger(water[nextIndex])) throw new RangeError('局部积水超出安全整数范围。');
  }
  const outflow = water[outletIndex];
  water[outletIndex] = 0;
  const storedAfter = sumGrid(water, '水');
  const residual = storedBefore + inflow - outflow - storedAfter;
  if (residual !== 0) throw new Error('内部水账不守恒。');
  return { water, storedBefore, outflow, storedAfter, residual };
}

export function stepWorld(world, { inflow = 1 } = {}) {
  validateWorld(world);
  if (!Number.isSafeInteger(inflow) || inflow < 0) throw new RangeError('入口水量必须是非负整数。');
  const transition = advanceWaterState(world.bed, world.water, world.inlet, world.outlet, inflow);
  const tick = world.tick + 1;
  const ledger = {
    sequence: world.history.length + 1,
    type: 'water-step',
    tick,
    storedBefore: transition.storedBefore,
    inflow,
    outflow: transition.outflow,
    storedAfter: transition.storedAfter,
    residual: transition.residual
  };
  const nextWorld = {
    ...world,
    ...copyOrigin(world),
    inlet: { ...world.inlet },
    outlet: { ...world.outlet },
    tick,
    bed: [...world.bed],
    water: transition.water,
    history: [...copyHistory(world.history), ledger]
  };
  return { world: nextWorld, ledger: { ...ledger } };
}

export function replayWorld(world, { through = world?.history?.length } = {}) {
  const totals = validateWorld(world);
  if (!Number.isInteger(through) || through < 0 || through > world.history.length) {
    throw new RangeError('回看位置必须是现有历史中的非负事件序号。');
  }
  const start = createWorld({
    bed: world.initialBed ?? makeRiverbed(),
    water: world.initialWater ?? new Array(CELL_COUNT).fill(0)
  });
  const bed = [...start.bed];
  let water = [...start.water];
  let tick = 0;
  for (let eventIndex = 0; eventIndex < through; eventIndex += 1) {
    const event = world.history[eventIndex];
    if (event.type === 'sand-move') {
      const fromIndex = cellIndex(event.from);
      const toIndex = cellIndex(event.to);
      if (bed[fromIndex] < event.units) throw new RangeError('历史搬沙记录要求挖走不存在的沙。');
      bed[fromIndex] -= event.units;
      bed[toIndex] += event.units;
      continue;
    }
    const transition = advanceWaterState(bed, water, world.inlet, world.outlet, event.inflow);
    if (transition.storedBefore !== event.storedBefore || transition.outflow !== event.outflow
      || transition.storedAfter !== event.storedAfter || transition.residual !== event.residual) {
      throw new RangeError('历史水账无法从前一个河流状态复算。');
    }
    water = transition.water;
    tick += 1;
  }
  if (through === world.history.length && (tick !== world.tick
    || bed.some((amount, index) => amount !== world.bed[index])
    || water.some((amount, index) => amount !== world.water[index]))) {
    throw new RangeError('当前河床与水格不能由完整历史回放得到。');
  }
  return {
    ...start,
    inlet: { ...world.inlet },
    outlet: { ...world.outlet },
    tick,
    soilTotal: totals.soilTotal,
    bed,
    water,
    history: copyHistory(world.history.slice(0, through))
  };
}
