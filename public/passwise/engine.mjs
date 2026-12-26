const MAX_SHAPES = 16;
const BOARD_LIMIT = 100;

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} 必须是普通对象。`);
  }
}

function cross(first, second, third) {
  return (second.x - first.x) * (third.y - second.y) - (second.y - first.y) * (third.x - second.x);
}

function polygonInterior(points) {
  let direction = 0;
  for (let index = 0; index < points.length; index += 1) {
    const turn = cross(points[index], points[(index + 1) % points.length], points[(index + 2) % points.length]);
    if (turn === 0) return false;
    if (direction && Math.sign(turn) !== direction) return false;
    direction = Math.sign(turn);
  }
  for (let edge = 0; edge < points.length; edge += 1) {
    for (let vertex = 0; vertex < points.length; vertex += 1) {
      if (vertex === edge || vertex === (edge + 1) % points.length) continue;
      if (Math.sign(cross(points[edge], points[(edge + 1) % points.length], points[vertex])) !== direction) return false;
    }
  }
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - point.y * next.x;
  }, 0) !== 0;
}

export function validateDesign(raw) {
  record(raw, '设计');
  if (raw.schemaVersion !== 1 || !Array.isArray(raw.shapes) || raw.shapes.length < 1 || raw.shapes.length > MAX_SHAPES) {
    throw new RangeError(`版本须为 1，实心图形数量须为 1–${MAX_SHAPES}。`);
  }
  const ids = new Set();
  const shapes = raw.shapes.map((shape, index) => {
    record(shape, `第 ${index + 1} 个图形`);
    if (typeof shape.id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(shape.id) || ids.has(shape.id)) {
      throw new TypeError('图形 ID 须唯一且只含英文字母、数字、_ 或 -。');
    }
    ids.add(shape.id);
    if (typeof shape.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(shape.color)) throw new TypeError(`${shape.id} 需要不透明十六进制颜色。`);
    if (!Array.isArray(shape.points) || shape.points.length < 3 || shape.points.length > 8) {
      throw new RangeError(`${shape.id} 必须含 3–8 个凸多边形顶点。`);
    }
    const points = shape.points.map((point, pointIndex) => {
      record(point, `${shape.id} 顶点 ${pointIndex + 1}`);
      if (!Number.isInteger(point.x) || !Number.isInteger(point.y) || point.x < 0 || point.x > BOARD_LIMIT
        || point.y < 0 || point.y > BOARD_LIMIT) {
        throw new RangeError(`${shape.id} 顶点须落在整数网格 0–${BOARD_LIMIT}。`);
      }
      return { x: point.x, y: point.y };
    });
    if (!polygonInterior(points)) throw new RangeError(`${shape.id} 必须是严格凸、非退化多边形；不含空洞或曲线。`);
    return { id: shape.id, color: shape.color.toLowerCase(), points };
  });
  return { schemaVersion: 1, shapes };
}

export function interiorsOverlap(first, second) {
  for (const polygon of [first, second]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index];
      const end = polygon[(index + 1) % polygon.length];
      const axisX = start.y - end.y;
      const axisY = end.x - start.x;
      const firstMin = Math.min(...first.map(point => point.x * axisX + point.y * axisY));
      const firstMax = Math.max(...first.map(point => point.x * axisX + point.y * axisY));
      const secondMin = Math.min(...second.map(point => point.x * axisX + point.y * axisY));
      const secondMax = Math.max(...second.map(point => point.x * axisX + point.y * axisY));
      if (firstMax <= secondMin || secondMax <= firstMin) return false;
    }
  }
  return true;
}

function buildDependencies(shapes) {
  return shapes.map((shape, index) => {
    let predecessors = 0;
    for (let earlier = 0; earlier < index; earlier += 1) {
      if (shapes[earlier].color !== shape.color && interiorsOverlap(shapes[earlier].points, shape.points)) {
        predecessors |= 1 << earlier;
      }
    }
    return predecessors;
  });
}

function addEnabledColor(shapes, predecessors, mask, color) {
  let next = mask;
  let changed;
  do {
    changed = false;
    for (let index = 0; index < shapes.length; index += 1) {
      const bit = 1 << index;
      if (!(next & bit) && shapes[index].color === color && (predecessors[index] & next) === predecessors[index]) {
        next |= bit;
        changed = true;
      }
    }
  } while (changed);
  return next;
}

function collectSteps(shapes, previous, selectedColor, goal) {
  const reversed = [];
  for (let mask = goal; mask !== 0; mask = previous[mask]) {
    const before = previous[mask];
    const color = selectedColor[mask];
    const shapeIds = [];
    for (let index = 0; index < shapes.length; index += 1) {
      if ((mask & 1 << index) && !(before & 1 << index)) shapeIds.push(shapes[index].id);
    }
    reversed.push({ color, shapeIds });
  }
  return reversed.reverse();
}

function exactSchedule(shapes, predecessors, colors) {
  const stateCount = 1 << shapes.length;
  const goal = stateCount - 1;
  const previous = new Int32Array(stateCount).fill(-1);
  const selectedColor = new Array(stateCount);
  const queue = new Int32Array(stateCount);
  previous[0] = 0;
  let tail = 1;
  for (let head = 0; head < tail && previous[goal] === -1; head += 1) {
    const mask = queue[head];
    for (const color of colors) {
      const next = addEnabledColor(shapes, predecessors, mask, color);
      if (next === mask || previous[next] !== -1) continue;
      previous[next] = mask;
      selectedColor[next] = color;
      queue[tail++] = next;
    }
  }
  if (previous[goal] === -1) throw new Error('有向先后约束无法完成。');
  return { steps: collectSteps(shapes, previous, selectedColor, goal), visitedStates: tail };
}

function greedyReadySchedule(shapes, predecessors, colors) {
  const goal = (1 << shapes.length) - 1;
  let mask = 0;
  const steps = [];
  while (mask !== goal) {
    const choices = colors.map(color => {
      const next = addEnabledColor(shapes, predecessors, mask, color);
      const shapeIds = shapes.filter((shape, index) => (next & 1 << index) && !(mask & 1 << index))
        .map(shape => shape.id);
      return { color, next, shapeIds };
    }).sort((first, second) => second.shapeIds.length - first.shapeIds.length);
    const choice = choices[0];
    if (!choice.shapeIds.length) throw new Error('贪心参考次序无法完成。');
    steps.push({ color: choice.color, shapeIds: choice.shapeIds });
    mask = choice.next;
  }
  return steps;
}

export function optimizeBatches(raw) {
  const { shapes } = validateDesign(raw);
  const colors = [...new Set(shapes.map(shape => shape.color))];
  const predecessorMasks = buildDependencies(shapes);
  const dependencies = [];
  for (let after = 0; after < shapes.length; after += 1) {
    for (let before = 0; before < after; before += 1) {
      if (predecessorMasks[after] & 1 << before) {
        dependencies.push({ beforeId: shapes[before].id, afterId: shapes[after].id });
      }
    }
  }
  const optimum = exactSchedule(shapes, predecessorMasks, colors);
  const greedySteps = greedyReadySchedule(shapes, predecessorMasks, colors);
  return {
    objectCount: shapes.length, colorCount: colors.length, dependencyCount: dependencies.length,
    dependencies, exact: { batches: optimum.steps.length, changes: optimum.steps.length - 1, steps: optimum.steps },
    greedy: { batches: greedySteps.length, changes: greedySteps.length - 1, steps: greedySteps },
    visitedStates: optimum.visitedStates, totalPossibleStates: 1 << shapes.length
  };
}

export function renderOrderSvg(raw, schedule) {
  const { shapes } = validateDesign(raw);
  if (!Array.isArray(schedule) || schedule.some(step => !step || !Array.isArray(step.shapeIds))
    || schedule.reduce((sum, step) => sum + step.shapeIds.length, 0) !== shapes.length) {
    throw new TypeError('导出次序必须恰好含全部图形一次。');
  }
  const remaining = new Set(shapes.map(shape => shape.id));
  const positions = new Map();
  const groups = schedule.map((step, index) => {
    if (!step || typeof step.color !== 'string' || !/^#[0-9a-f]{6}$/.test(step.color) || !Array.isArray(step.shapeIds)) {
      throw new TypeError('导出色批不符合格式。');
    }
    const polygons = step.shapeIds.map(id => {
      if (!remaining.has(id)) throw new RangeError('导出次序含未知或重复图形。');
      remaining.delete(id);
      positions.set(id, index);
      const shape = shapes.find(item => item.id === id);
      if (shape.color !== step.color) throw new RangeError('图形颜色与所在色批不符。');
      return `    <polygon id="${shape.id}" points="${shape.points.map(point => `${point.x},${point.y}`).join(' ')}" fill="${shape.color}"/>`;
    });
    return `  <g id="pass-${index + 1}" data-color="${step.color}">\n${polygons.join('\n')}\n  </g>`;
  });
  if (remaining.size) throw new RangeError('导出次序遗漏图形。');
  for (const predecessors of buildDependencies(shapes).entries()) {
    const [afterIndex, mask] = predecessors;
    for (let beforeIndex = 0; beforeIndex < afterIndex; beforeIndex += 1) {
      if ((mask & 1 << beforeIndex) && positions.get(shapes[beforeIndex].id) > positions.get(shapes[afterIndex].id)) {
        throw new RangeError('导出次序违反了实际相交的异色图形先后关系。');
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img">\n${groups.join('\n')}\n</svg>\n`;
}

export const EXAMPLES = Object.freeze({
  greedyTrap: { schemaVersion: 1, shapes: [
    { id: 'shape-1', color: '#d2a744', points: [{ x: 40, y: 60 }, { x: 60, y: 60 }, { x: 60, y: 100 }, { x: 40, y: 100 }] },
    { id: 'shape-2', color: '#b7462d', points: [{ x: 80, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 70 }, { x: 80, y: 70 }] },
    { id: 'shape-3', color: '#2f6d79', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }, { x: 0, y: 30 }] },
    { id: 'shape-4', color: '#d2a744', points: [{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }, { x: 60, y: 90 }] },
    { id: 'shape-5', color: '#b7462d', points: [{ x: 0, y: 60 }, { x: 50, y: 60 }, { x: 50, y: 70 }, { x: 0, y: 70 }] },
    { id: 'shape-6', color: '#b7462d', points: [{ x: 10, y: 60 }, { x: 60, y: 60 }, { x: 60, y: 100 }, { x: 10, y: 100 }] },
    { id: 'shape-7', color: '#d2a744', points: [{ x: 0, y: 20 }, { x: 30, y: 20 }, { x: 30, y: 30 }, { x: 0, y: 30 }] },
    { id: 'shape-8', color: '#b7462d', points: [{ x: 60, y: 40 }, { x: 100, y: 40 }, { x: 100, y: 50 }, { x: 60, y: 50 }] },
    { id: 'shape-9', color: '#b7462d', points: [{ x: 40, y: 20 }, { x: 50, y: 20 }, { x: 50, y: 30 }, { x: 40, y: 30 }] },
    { id: 'shape-10', color: '#b7462d', points: [{ x: 50, y: 30 }, { x: 100, y: 30 }, { x: 100, y: 70 }, { x: 50, y: 70 }] }
  ] },
  diagonalClearance: { schemaVersion: 1, shapes: [
    { id: 'red-under', color: '#b7462d', points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 0, y: 80 }] },
    { id: 'blue-between', color: '#2f6d79', points: [{ x: 80, y: 80 }, { x: 80, y: 20 }, { x: 20, y: 80 }] },
    { id: 'red-later', color: '#b7462d', points: [{ x: 20, y: 0 }, { x: 80, y: 0 }, { x: 20, y: 60 }] }
  ] }
});
