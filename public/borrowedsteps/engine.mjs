import { LEVELS } from './levels.mjs';

const DIRECTIONS = [
  { name: 'up', dx: 0, dy: -1 },
  { name: 'right', dx: 1, dy: 0 },
  { name: 'down', dx: 0, dy: 1 },
  { name: 'left', dx: -1, dy: 0 }
];
const graphs = new WeakMap();

export function validateLevel(level) {
  if (!level || typeof level.id !== 'string' || !Number.isInteger(level.width) || !Number.isInteger(level.height)
    || level.width < 1 || level.height < 1 || level.width > 8 || level.height > 8
    || !Array.isArray(level.cells) || level.cells.length < 2 || level.cells.length > 16
    || !Array.isArray(level.floors) || level.floors.length !== level.cells.length) {
    throw new Error('关卡尺寸无效。');
  }
  const addresses = new Set();
  for (const [index, cell] of level.cells.entries()) {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y) || cell.x < 0 || cell.y < 0
      || cell.x >= level.width || cell.y >= level.height || ![0, 1, 2].includes(level.floors[index])) {
      throw new Error('关卡地面无效。');
    }
    const address = `${cell.x},${cell.y}`;
    if (addresses.has(address)) throw new Error('关卡格子重叠。');
    addresses.add(address);
  }
  for (const field of ['starts', 'goals']) {
    if (!Array.isArray(level[field]) || level[field].length !== 2 || level[field][0] === level[field][1]
      || level[field].some((index) => !Number.isInteger(index) || index < 0 || index >= level.cells.length)) {
      throw new Error('关卡起终点无效。');
    }
  }
  validateState(level, { floors: level.floors, positions: level.starts });
  return level;
}

export function validateState(level, state) {
  if (!state || !Array.isArray(state.floors) || state.floors.length !== level.cells.length
    || state.floors.some((floor) => !Number.isInteger(floor) || floor < 0 || floor > 2)
    || !Array.isArray(state.positions) || state.positions.length !== 2
    || state.positions[0] === state.positions[1]
    || state.positions.some((position, actor) => !Number.isInteger(position) || position < 0
      || position >= level.cells.length || ![0, actor + 1].includes(state.floors[position]))) {
    throw new Error('局面无效。');
  }
  return state;
}

function graphFor(level) {
  if (graphs.has(level)) return graphs.get(level);
  validateLevel(level);
  const byAddress = new Map(level.cells.map((cell, index) => [`${cell.x},${cell.y}`, index]));
  const graph = level.cells.map((cell) => DIRECTIONS.map((direction) => ({
    direction: direction.name,
    to: byAddress.get(`${cell.x + direction.dx},${cell.y + direction.dy}`) ?? -1
  })).filter((edge) => edge.to >= 0));
  graphs.set(level, graph);
  return graph;
}

export function createState(level) {
  validateLevel(level);
  return { positions: [...level.starts], floors: [...level.floors] };
}

export function isSolved(level, state) {
  return state.positions[0] === level.goals[0] && state.positions[1] === level.goals[1];
}

export function step(level, state, actor, direction) {
  if (![0, 1].includes(actor) || isSolved(level, state)) return null;
  const edge = graphFor(level)[state.positions[actor]].find((candidate) => candidate.direction === direction);
  if (!edge || edge.to === state.positions[1 - actor]
    || (state.floors[edge.to] !== 0 && state.floors[edge.to] !== actor + 1)) return null;
  const next = { positions: [...state.positions], floors: [...state.floors] };
  next.floors[next.positions[actor]] = 2 - actor;
  next.positions[actor] = edge.to;
  return next;
}

export function legalMoves(level, state, actor) {
  return DIRECTIONS.flatMap(({ name }) => {
    const next = step(level, state, actor, name);
    return next ? [{ direction: name, to: next.positions[actor], state: next }] : [];
  });
}

export function solve(level, state = createState(level), { maxStates = 180000 } = {}) {
  validateState(level, state);
  if (!Number.isInteger(maxStates) || maxStates < 1 || maxStates > 1000000) throw new Error('搜索预算无效。');
  const graph = graphFor(level);
  const count = level.cells.length;
  const powers = level.cells.map((_, index) => 3 ** index);
  const initialCode = state.floors.reduce((total, floor, index) => total + floor * powers[index], 0);
  const encode = (code, first, second) => (code * count + first) * count + second;
  const nodes = [{ code: initialCode, first: state.positions[0], second: state.positions[1], parent: -1, move: null }];
  const seen = new Set([encode(initialCode, ...state.positions)]);
  for (let cursor = 0; cursor < nodes.length; cursor += 1) {
    const node = nodes[cursor];
    if (node.first === level.goals[0] && node.second === level.goals[1]) {
      const moves = [];
      for (let trace = cursor; nodes[trace].parent >= 0; trace = nodes[trace].parent) moves.push(nodes[trace].move);
      moves.reverse();
      return { status: 'solved', moves, visited: nodes.length };
    }
    for (const actor of [0, 1]) {
      const from = actor === 0 ? node.first : node.second;
      const other = actor === 0 ? node.second : node.first;
      for (const edge of graph[from]) {
        if (edge.to === other) continue;
        const destinationFloor = Math.floor(node.code / powers[edge.to]) % 3;
        if (destinationFloor !== 0 && destinationFloor !== actor + 1) continue;
        const oldFloor = Math.floor(node.code / powers[from]) % 3;
        const code = node.code + ((2 - actor) - oldFloor) * powers[from];
        const first = actor === 0 ? edge.to : node.first;
        const second = actor === 1 ? edge.to : node.second;
        const key = encode(code, first, second);
        if (seen.has(key)) continue;
        if (nodes.length >= maxStates) return { status: 'budget', moves: [], visited: nodes.length };
        seen.add(key);
        nodes.push({ code, first, second, parent: cursor, move: { actor, direction: edge.direction } });
      }
    }
  }
  return { status: 'unsolvable', moves: [], visited: nodes.length };
}

export function validateReplay(project) {
  if (!project || project.format !== 'everone-borrowedsteps' || project.version !== 1
    || typeof project.levelId !== 'string' || !Array.isArray(project.moves) || project.moves.length > 10000) {
    throw new Error('这不是有效的借径回放文件。');
  }
  const level = LEVELS.find((candidate) => candidate.id === project.levelId);
  if (!level) throw new Error('回放中的关卡不存在。');
  const states = [createState(level)];
  const moves = project.moves.map((move, index) => {
    if (!move || ![0, 1].includes(move.actor) || !DIRECTIONS.some(({ name }) => name === move.direction)) {
      throw new Error(`第 ${index + 1} 步格式无效。`);
    }
    const next = step(level, states.at(-1), move.actor, move.direction);
    if (!next) throw new Error(`第 ${index + 1} 步不能从前一步走出。`);
    states.push(next);
    return { actor: move.actor, direction: move.direction };
  });
  return { level, moves, states };
}

export function makeReplay(level, moves) {
  const project = { format: 'everone-borrowedsteps', version: 1, levelId: level.id, moves };
  const accepted = validateReplay(project);
  return { ...project, moves: accepted.moves };
}
