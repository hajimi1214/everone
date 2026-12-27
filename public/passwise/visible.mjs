import { validateDesign } from './engine.mjs';
import { convexCells } from './arrangement.mjs';

function terminalConstraints(shapes, regions) {
  return shapes.map((shape, index) => [...new Set(regions
    .filter(region => (region.coveringMask & 1 << index) && region.targetColor !== shape.color)
    .map(region => region.targetMask))]);
}

function rectangleCells(raw) {
  const { shapes } = validateDesign(raw);
  const rectangles = shapes.map(shape => {
    const horizontal = [...new Set(shape.points.map(point => point.x))].sort((first, second) => first - second);
    const vertical = [...new Set(shape.points.map(point => point.y))].sort((first, second) => first - second);
    if (shape.points.length !== 4 || horizontal.length !== 2 || vertical.length !== 2
      || shape.points.some((point, index) => {
        const next = shape.points[(index + 1) % shape.points.length];
        return point.x !== next.x && point.y !== next.y;
      })) {
      throw new RangeError('只保最终画面的精确模式目前只接受轴对齐矩形；三角形和斜四边形请用交叠对保序模式。');
    }
    return { left: horizontal[0], right: horizontal[1], top: vertical[0], bottom: vertical[1] };
  });
  const horizontalEdges = [...new Set(rectangles.flatMap(rectangle => [rectangle.left, rectangle.right]))].sort((first, second) => first - second);
  const verticalEdges = [...new Set(rectangles.flatMap(rectangle => [rectangle.top, rectangle.bottom]))].sort((first, second) => first - second);
  const regions = new Map();
  let cellCount = 0;
  for (let column = 0; column + 1 < horizontalEdges.length; column += 1) {
    for (let row = 0; row + 1 < verticalEdges.length; row += 1) {
      const twiceHorizontal = horizontalEdges[column] + horizontalEdges[column + 1];
      const twiceVertical = verticalEdges[row] + verticalEdges[row + 1];
      let coveringMask = 0;
      let topIndex = -1;
      for (let index = 0; index < rectangles.length; index += 1) {
        const rectangle = rectangles[index];
        if (2 * rectangle.left < twiceHorizontal && twiceHorizontal < 2 * rectangle.right
          && 2 * rectangle.top < twiceVertical && twiceVertical < 2 * rectangle.bottom) {
          coveringMask |= 1 << index;
          topIndex = index;
        }
      }
      if (coveringMask) {
        cellCount += 1;
        const targetColor = shapes[topIndex].color;
        let targetMask = 0;
        for (let index = 0; index < shapes.length; index += 1) {
          if ((coveringMask & 1 << index) && shapes[index].color === targetColor) targetMask |= 1 << index;
        }
        regions.set(coveringMask, { coveringMask, targetColor, targetMask });
      }
    }
  }
  const constraints = terminalConstraints(shapes, [...regions.values()]);
  return { shapes, regions: [...regions.values()], constraints, cellCount };
}

function batchRuns(orderedShapes) {
  const steps = [];
  for (const shape of orderedShapes) {
    const previous = steps.at(-1);
    if (previous?.color === shape.color) previous.shapeIds.push(shape.id);
    else steps.push({ color: shape.color, shapeIds: [shape.id] });
  }
  return steps;
}

function exactVisibleSchedule(shapes, constraints, colors) {
  const maskCount = 1 << shapes.length;
  const goal = maskCount - 1;
  const stride = colors.length + 1;
  const stateCount = maskCount * stride;
  const start = colors.length;
  const distance = new Uint8Array(stateCount).fill(255);
  const parent = new Int32Array(stateCount).fill(-1);
  const shapeColor = new Map(colors.map((color, index) => [color, index]));
  distance[start] = 0;
  let visitedStates = 0;
  for (let mask = 0; mask < maskCount; mask += 1) {
    for (let lastColor = 0; lastColor <= colors.length; lastColor += 1) {
      const state = mask * stride + lastColor;
      const currentDistance = distance[state];
      if (currentDistance === 255) continue;
      visitedStates += 1;
      for (let index = 0; index < shapes.length; index += 1) {
        const bit = 1 << index;
        if ((mask & bit) || !constraints[index].every(targetMask => (targetMask & ~mask) !== 0)) continue;
        const colorIndex = shapeColor.get(shapes[index].color);
        const nextMask = mask | bit;
        const nextState = nextMask * stride + colorIndex;
        const nextDistance = currentDistance + Number(lastColor !== colorIndex);
        if (nextDistance < distance[nextState]) {
          distance[nextState] = nextDistance;
          parent[nextState] = state;
        }
      }
    }
  }
  let bestState = -1;
  let bestDistance = 255;
  for (let colorIndex = 0; colorIndex < colors.length; colorIndex += 1) {
    const state = goal * stride + colorIndex;
    if (distance[state] < bestDistance) {
      bestDistance = distance[state];
      bestState = state;
    }
  }
  if (bestState === -1) throw new Error('未找到满足最终实色画面的次序。');
  const reversed = [];
  for (let state = bestState; state !== start; state = parent[state]) {
    const mask = Math.floor(state / stride);
    const previousMask = Math.floor(parent[state] / stride);
    const shapeIndex = Math.log2(mask ^ previousMask);
    reversed.push(shapes[shapeIndex]);
  }
  return { steps: batchRuns(reversed.reverse()), visitedStates, stateCount };
}

function analyzeCells({ shapes, regions, constraints, cellCount }, model) {
  const colors = [...new Set(shapes.map(shape => shape.color))];
  const exact = exactVisibleSchedule(shapes, constraints, colors);
  const greedy = batchRuns(shapes);
  return {
    model, objectCount: shapes.length, colorCount: colors.length,
    referenceLabel: 'source-order',
    dependencyCount: null, dependencies: [], cellCount, regionCount: regions.length,
    constraintCount: constraints.reduce((total, list) => total + list.length, 0),
    exact: { batches: exact.steps.length, changes: exact.steps.length - 1, steps: exact.steps },
    greedy: { batches: greedy.length, changes: greedy.length - 1, steps: greedy },
    visitedStates: exact.visitedStates, totalPossibleStates: exact.stateCount
  };
}

export function analyzeVisibleRectangles(raw) {
  return analyzeCells(rectangleCells(raw), 'visible-rectangles');
}

export function analyzeVisiblePolygons(raw) {
  const partition = convexCells(raw);
  return {
    ...analyzeCells({ ...partition, constraints: terminalConstraints(partition.shapes, partition.regions) }, 'visible-polygons'),
    geometry: { method: 'exact-rational-vertical-decomposition', slabCount: partition.slabCount },
    regions: partition.regions
  };
}

export function renderVisibleSvg(raw, schedule) {
  const { shapes, regions } = convexCells(raw);
  if (!Array.isArray(schedule) || schedule.some(step => !step || !Array.isArray(step.shapeIds))
    || schedule.reduce((total, step) => total + step.shapeIds.length, 0) !== shapes.length) {
    throw new TypeError('导出次序必须恰好含全部原图形一次。');
  }
  const placed = new Set();
  const finalColors = new Map();
  const groups = schedule.map((step, index) => {
    if (typeof step.color !== 'string' || !/^#[0-9a-f]{6}$/.test(step.color) || !step.shapeIds.length) {
      throw new TypeError('每个色批需要合法颜色及原图形 ID。');
    }
    const polygons = step.shapeIds.map(id => {
      const shapeIndex = shapes.findIndex(shape => shape.id === id);
      if (shapeIndex < 0 || placed.has(id)) throw new RangeError('导出次序含未知或重复图形。');
      const shape = shapes[shapeIndex];
      if (shape.color !== step.color) throw new RangeError('图形原颜色与所在色批不一致。');
      placed.add(id);
      for (const region of regions) {
        if (region.coveringMask & 1 << shapeIndex) finalColors.set(region.coveringMask, shape.color);
      }
      return `    <polygon id="${shape.id}" points="${shape.points.map(point => `${point.x},${point.y}`).join(' ')}" fill="${shape.color}"/>`;
    });
    return `  <g id="pass-${index + 1}" data-color="${step.color}">\n${polygons.join('\n')}\n  </g>`;
  });
  if (placed.size !== shapes.length || regions.some(region => finalColors.get(region.coveringMask) !== region.targetColor)) {
    throw new RangeError('导出次序改变了至少一个多边形开区域的最终实色。');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img">\n${groups.join('\n')}\n</svg>\n`;
}
