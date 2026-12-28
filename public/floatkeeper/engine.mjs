import {validateKnownDraftAttribution} from './sample-attribution.mjs';

const schemaVersion = 1;
const minimumDimension = 4;
const maximumDimension = 16;
const defaultNodeLimit = 30000;
const maximumNodeLimit = 1000000;
const requiredDraftKeys = ['schemaVersion', 'columns', 'rows', 'maxFloat', 'cells', 'locked'];
const draftAttributionKey = 'sourceAttribution';

export const MODEL = Object.freeze({ schemaVersion: 1, defaultColumns: 8, defaultRows: 8, defaultMaxFloat: 2 });
export const LIMITS = Object.freeze({ minimumDimension, maximumDimension, maximumCells: maximumDimension ** 2,
  defaultNodeLimit, maximumNodeLimit });

function requirePlainRecord(source, label, requiredKeys) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)
    || Object.getPrototypeOf(source) !== Object.prototype) {
    throw new TypeError(label + '必须是普通对象。');
  }
  const keys = Reflect.ownKeys(source);
  if (keys.length !== requiredKeys.length || keys.some((key) => !requiredKeys.includes(key))) {
    throw new TypeError(label + '字段不完整或包含额外字段。');
  }
  for (const key of requiredKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '字段 ' + key + ' 必须是可枚举的数据属性，不能使用访问器。');
    }
  }
}

function readDenseArray(source, size, label, accept) {
  if (!Array.isArray(source) || Object.getPrototypeOf(source) !== Array.prototype
    || source.length !== size) {
    throw new TypeError(label + '必须是长度为 ' + size + ' 的普通稠密数组。');
  }
  const keys = Reflect.ownKeys(source);
  if (keys.length !== size + 1 || keys.some((key) => key !== 'length'
    && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= size))) {
    throw new TypeError(label + '不能含稀疏项或额外字段。');
  }
  const result = new Array(size);
  for (let index = 0; index < size; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '第 ' + index + ' 项必须是可枚举的数据属性，不能使用访问器。');
    }
    result[index] = accept(descriptor.value, index);
  }
  return result;
}

export function createScene() {
  const { defaultColumns: columns, defaultRows: rows, defaultMaxFloat: maxFloat } = MODEL;
  const cells = Array.from({ length: columns * rows }, (_unused, index) =>
    (Math.floor(index / columns) + index % columns) % 2);
  return { schemaVersion, columns, rows, maxFloat, cells, locked: Array(cells.length).fill(false) };
}

export function validateDraft(input) {
  const keys = input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, draftAttributionKey)
    ? [...requiredDraftKeys, draftAttributionKey] : requiredDraftKeys;
  requirePlainRecord(input, '草稿', keys);
  if (input.schemaVersion !== schemaVersion) {
    throw new RangeError('草稿 schemaVersion 必须为 ' + schemaVersion + '。');
  }
  for (const [name, value] of [['columns', input.columns], ['rows', input.rows]]) {
    if (!Number.isInteger(value) || value < minimumDimension || value > maximumDimension) {
      throw new RangeError(name + ' 必须是 ' + minimumDimension + ' 至 ' + maximumDimension + ' 的整数。');
    }
  }
  if (!Number.isInteger(input.maxFloat) || input.maxFloat < 1
    || input.maxFloat >= Math.min(input.rows, input.columns)) {
    throw new RangeError('maxFloat 必须是 1 至 ' + (Math.min(input.rows, input.columns) - 1) + ' 的整数。');
  }
  const size = input.columns * input.rows;
  if (size > maximumDimension ** 2) {
    throw new RangeError('格子总数不能超过 ' + maximumDimension ** 2 + '。');
  }
  const cells = readDenseArray(input.cells, size, 'cells', (value, index) => {
    if (value !== 0 && value !== 1) throw new TypeError('cells 第 ' + index + ' 项必须为 0 或 1。');
    return value;
  });
  const locked = readDenseArray(input.locked, size, 'locked', (value, index) => {
    if (typeof value !== 'boolean') throw new TypeError('locked 第 ' + index + ' 项必须为布尔值。');
    return value;
  });
  const result = { schemaVersion, columns: input.columns, rows: input.rows, maxFloat: input.maxFloat, cells, locked };
  if (keys.length > requiredDraftKeys.length) {
    const sourceAttribution = validateKnownDraftAttribution(input[draftAttributionKey]);
    if (!sourceAttribution) throw new TypeError('sourceAttribution 必须与受支持的公开织稿署名记录完全匹配。');
    result.sourceAttribution = sourceAttribution;
  }
  return result;
}

export function resampleDraft(input, columns, rows) {
  const source = validateDraft(input);
  for (const [name, value] of [['columns', columns], ['rows', rows]]) {
    if (!Number.isInteger(value) || value < minimumDimension || value > maximumDimension) {
      throw new RangeError(name + ' 必须是 ' + minimumDimension + ' 至 ' + maximumDimension + ' 的整数。');
    }
  }
  const cells = [];
  const locked = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const sourceColumn = Math.min(source.columns - 1, Math.floor(column * source.columns / columns));
      const sourceRow = Math.min(source.rows - 1, Math.floor(row * source.rows / rows));
      const index = sourceRow * source.columns + sourceColumn;
      cells.push(source.cells[index]);
      locked.push(source.locked[index]);
    }
  }
  return validateDraft({
    schemaVersion, columns, rows, maxFloat: Math.min(source.maxFloat, columns - 1, rows - 1), cells, locked,
    ...(source.sourceAttribution ? {sourceAttribution: source.sourceAttribution} : {})
  });
}

export const validateScene = validateDraft;

function axisWindows(draft, axis) {
  const windows = [];
  const length = axis === 'row' ? draft.columns : draft.rows;
  const lines = axis === 'row' ? draft.rows : draft.columns;
  const windowLength = draft.maxFloat + 1;
  for (let line = 0; line < lines; line += 1) {
    for (let start = 0; start < length; start += 1) {
      const indices = new Array(windowLength);
      for (let offset = 0; offset < windowLength; offset += 1) {
        const position = (start + offset) % length;
        indices[offset] = axis === 'row' ? line * draft.columns + position
          : position * draft.columns + line;
      }
      windows.push({ axis, line, start, indices });
    }
  }
  return windows;
}

function maximumCircularRun(values) {
  if (values.every((value) => value === values[0])) return null;
  let best = 0;
  let run = 0;
  let previous = 1 - values[0];
  for (let offset = 0; offset < 2 * values.length; offset += 1) {
    const value = values[offset % values.length];
    run = value === previous ? run + 1 : 1;
    previous = value;
    best = Math.max(best, Math.min(run, values.length));
  }
  return best;
}

export function analyzeDraft(input) {
  const draft = validateDraft(input);
  const violations = [];
  const violating = new Uint8Array(draft.cells.length);
  for (const window of [...axisWindows(draft, 'row'), ...axisWindows(draft, 'column')]) {
    const value = draft.cells[window.indices[0]];
    if (window.indices.every((index) => draft.cells[index] === value)) {
      violations.push({ ...window, value });
      for (const index of window.indices) violating[index] = 1;
    }
  }
  let maxRowRun = 0;
  for (let line = 0; line < draft.rows; line += 1) {
    const run = maximumCircularRun(draft.cells.slice(line * draft.columns, (line + 1) * draft.columns));
    if (run === null) {
      maxRowRun = null;
      break;
    }
    maxRowRun = Math.max(maxRowRun, run);
  }
  let maxColumnRun = 0;
  for (let line = 0; line < draft.columns; line += 1) {
    const values = Array.from({ length: draft.rows }, (_unused, row) => draft.cells[row * draft.columns + line]);
    const run = maximumCircularRun(values);
    if (run === null) {
      maxColumnRun = null;
      break;
    }
    maxColumnRun = Math.max(maxColumnRun, run);
  }
  const violatingCells = [];
  for (let index = 0; index < violating.length; index += 1) {
    if (violating[index]) violatingCells.push(index);
  }
  return { valid: violations.length === 0, violations, violationCount: violations.length,
    maxRowRun, maxColumnRun, violatingCells };
}

function interlacementComponents(cells, columns, rows) {
  const graph = Array.from({ length: columns + rows }, () => []);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const value = cells[row * columns + column];
      if (value !== 0) graph[column].push(columns + row);
      if (value !== 1) graph[columns + row].push(column);
    }
  }
  const indices = new Int8Array(graph.length).fill(-1);
  const lowlinks = new Int8Array(graph.length);
  const active = new Uint8Array(graph.length);
  const stack = [];
  const components = [];
  let nextIndex = 0;
  const visit = vertex => {
    indices[vertex] = nextIndex;
    lowlinks[vertex] = nextIndex;
    nextIndex += 1;
    stack.push(vertex);
    active[vertex] = 1;
    for (const neighbor of graph[vertex]) {
      if (indices[neighbor] === -1) {
        visit(neighbor);
        lowlinks[vertex] = Math.min(lowlinks[vertex], lowlinks[neighbor]);
      } else if (active[neighbor]) {
        lowlinks[vertex] = Math.min(lowlinks[vertex], indices[neighbor]);
      }
    }
    if (lowlinks[vertex] !== indices[vertex]) return;
    const component = [];
    let member;
    do {
      member = stack.pop();
      active[member] = 0;
      component.push(member);
    } while (member !== vertex);
    components.push(component.sort((first, second) => first - second));
  };
  for (let vertex = 0; vertex < graph.length; vertex += 1) {
    if (indices[vertex] === -1) visit(vertex);
  }
  components.sort((first, second) => first[0] - second[0]);
  return { graph, components };
}

function interlacementAnalysis(cells, columns, rows) {
  const { graph, components } = interlacementComponents(cells, columns, rows);
  const describe = nodes => ({
    warps: nodes.filter(vertex => vertex < columns).map(vertex => vertex + 1),
    wefts: nodes.filter(vertex => vertex >= columns).map(vertex => vertex - columns + 1)
  });
  const result = { interlaced: components.length === 1, components: components.map(describe), separation: null };
  if (result.interlaced) return result;
  const componentOf = new Uint8Array(graph.length);
  components.forEach((component, index) => {
    for (const vertex of component) componentOf[vertex] = index;
  });
  const incoming = new Uint8Array(components.length);
  graph.forEach((neighbors, vertex) => {
    for (const neighbor of neighbors) {
      if (componentOf[vertex] !== componentOf[neighbor]) incoming[componentOf[neighbor]] = 1;
    }
  });
  const source = incoming.indexOf(0);
  const upper = components[source];
  const lower = Array.from({ length: graph.length }, (_unused, vertex) => vertex)
    .filter(vertex => componentOf[vertex] !== source);
  const crossings = [];
  for (let index = 0; index < cells.length; index += 1) {
    const warpUpper = componentOf[index % columns] === source;
    const weftUpper = componentOf[columns + Math.floor(index / columns)] === source;
    if (warpUpper !== weftUpper) crossings.push(index);
  }
  result.separation = { upper: describe(upper), lower: describe(lower), crossings };
  return result;
}

export function analyzeInterlacement(input) {
  const draft = validateDraft(input);
  return interlacementAnalysis(draft.cells, draft.columns, draft.rows);
}

export function surfaceInterlacement(value, face = 'front') {
  if (value !== 0 && value !== 1) throw new TypeError('交点状态必须为 0 或 1。');
  if (face !== 'front' && face !== 'back') throw new RangeError('织物面必须为 front 或 back。');
  return face === 'front' ? value : 1 - value;
}

export const evaluateScene = analyzeDraft;

function buildClauses(draft) {
  const clauses = [];
  for (const window of [...axisWindows(draft, 'row'), ...axisWindows(draft, 'column')]) {
    clauses.push({ indices: window.indices, desired: 0 });
    clauses.push({ indices: window.indices, desired: 1 });
  }
  return clauses;
}

function assignedCost(assignments, original) {
  let cost = 0;
  for (let index = 0; index < assignments.length; index += 1) {
    if (assignments[index] !== -1 && assignments[index] !== original[index]) cost += 1;
  }
  return cost;
}

function inspectAssignments(assignments, original, clauses) {
  let branchClause = null;
  const packingSupports = [];
  for (const clause of clauses) {
    const support = [];
    let satisfied = false;
    for (const index of clause.indices) {
      const value = assignments[index];
      if (value === clause.desired) {
        satisfied = true;
        break;
      }
      if (value === -1) support.push(index);
    }
    if (satisfied) continue;
    if (support.length === 0) return { conflict: true, unit: null, branchClause: null, packingSupports: [] };
    if (support.length === 1) return { conflict: false, unit: { index: support[0], value: clause.desired },
      branchClause: null, packingSupports: [] };
    if (support.every((index) => original[index] !== clause.desired)) packingSupports.push(support);
    if (branchClause === null || support.length < branchClause.support.length) {
      branchClause = { indices: support, desired: clause.desired, support };
    }
  }
  packingSupports.sort((first, second) => first.length - second.length);
  const claimed = new Uint8Array(assignments.length);
  let packingBound = 0;
  for (const support of packingSupports) {
    if (support.every((index) => claimed[index] === 0)) {
      packingBound += 1;
      for (const index of support) claimed[index] = 1;
    }
  }
  return { conflict: false, unit: null, branchClause, packingBound };
}

export function validateThreading(input, columns) {
  if (input === null) return null;
  const labels = readDenseArray(input, columns, 'threading', (value, index) => {
    if (!Number.isSafeInteger(value) || value < 1 || value > 256) {
      throw new RangeError(`threading 第 ${index} 项必须为 1 至 256 的综片编号。`);
    }
    return value;
  });
  const compact = new Map();
  return labels.map(label => {
    if (!compact.has(label)) compact.set(label, compact.size + 1);
    return compact.get(label);
  });
}

function fixedCrossingGroups(threading, columns, rows) {
  if (threading === null) return null;
  const groupedColumns = new Map();
  threading.forEach((shaft, column) => {
    if (!groupedColumns.has(shaft)) groupedColumns.set(shaft, []);
    groupedColumns.get(shaft).push(column);
  });
  return Array.from({ length: rows }, (_, row) =>
    [...groupedColumns.values()].map(group => group.map(column => row * columns + column))).flat();
}

function inspectRowDomains(assignments, original, rowPatterns, columns) {
  if (rowPatterns === null) return { conflict: false, domains: null, bound: 0 };
  const domains = [];
  let bound = 0;
  for (let start = 0; start < assignments.length; start += columns) {
    const patterns = rowPatterns.filter(pattern => pattern.every((value, column) =>
      assignments[start + column] === -1 || assignments[start + column] === value));
    if (patterns.length === 0) return { conflict: true };
    let cheapest = null;
    let minimumCost = Infinity;
    for (const pattern of patterns) {
      const cost = pattern.reduce((sum, value, column) => sum + Number(value !== original[start + column]), 0);
      if (cost < minimumCost) {
        minimumCost = cost;
        cheapest = pattern;
      }
    }
    bound += minimumCost;
    domains.push({ patterns, cheapest });
  }
  return { conflict: false, domains, bound };
}

function propagate(assignments, original, clauses, fixedGroups, rowPatterns, columns) {
  while (true) {
    let changed = false;
    if (fixedGroups !== null) {
      for (const group of fixedGroups) {
        let value = -1;
        for (const index of group) {
          if (assignments[index] === -1) continue;
          if (value !== -1 && value !== assignments[index]) return { conflict: true };
          value = assignments[index];
        }
        if (value !== -1) for (const index of group) {
          if (assignments[index] === -1) changed = true;
          assignments[index] = value;
        }
      }
    }
    const rowInspection = inspectRowDomains(assignments, original, rowPatterns, columns);
    if (rowInspection.conflict) return rowInspection;
    if (rowInspection.domains !== null) {
      rowInspection.domains.forEach(({ patterns }, row) => {
        for (let column = 0; column < columns; column += 1) {
          const index = row * columns + column;
          if (assignments[index] !== -1) continue;
          const value = patterns[0][column];
          if (patterns.every(pattern => pattern[column] === value)) {
            assignments[index] = value;
            changed = true;
          }
        }
      });
    }
    const inspection = inspectAssignments(assignments, original, clauses);
    if (inspection.conflict) return inspection;
    if (inspection.unit !== null) {
      assignments[inspection.unit.index] = inspection.unit.value;
    } else if (!changed) {
      return { ...inspection, rowDomains: rowInspection.domains, rowBound: rowInspection.bound };
    }
  }
}

function lowerBound(assignments, original, clauses, rowPatterns, columns) {
  const inspection = inspectAssignments(assignments, original, clauses);
  const cost = assignedCost(assignments, original);
  const rowInspection = inspectRowDomains(assignments, original, rowPatterns, columns);
  const clauseBound = inspection.conflict || inspection.unit !== null ? cost : cost + inspection.packingBound;
  return Math.max(clauseBound, rowInspection.conflict ? cost : rowInspection.bound);
}

function validateRowPatterns(input, columns) {
  if (input === null) return null;
  if (!Array.isArray(input) || input.length > 256) {
    throw new TypeError('rowPatterns 必须为 null 或至多包含 256 行的普通稠密数组。');
  }
  const patterns = readDenseArray(input, input.length, 'rowPatterns', (pattern, row) =>
    readDenseArray(pattern, columns, `rowPatterns 第 ${row} 行`, (value, column) => {
      if (value !== 0 && value !== 1) {
        throw new TypeError(`rowPatterns 第 ${row} 行第 ${column} 项必须为 0 或 1。`);
      }
      return value;
    }));
  return [...new Map(patterns.map(pattern => [pattern.join(''), pattern])).values()];
}

function normalizeOptions(options, columns) {
  if (options === undefined) return { maxNodes: defaultNodeLimit, maxShafts: null, threading: null,
    rowPatterns: null, requireInterlaced: false };
  if (options === null || typeof options !== 'object' || Array.isArray(options)
    || Object.getPrototypeOf(options) !== Object.prototype) {
    throw new TypeError('求解选项必须是普通对象。');
  }
  const keys = Reflect.ownKeys(options);
  if (keys.some((key) => !['maxNodes', 'maxShafts', 'threading', 'rowPatterns', 'requireInterlaced'].includes(key))) {
    throw new TypeError('求解选项只能包含 maxNodes、maxShafts、threading、rowPatterns 和 requireInterlaced。');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(key + ' 必须是可枚举的数据属性，不能使用访问器。');
    }
  }
  const maxNodes = Object.hasOwn(options, 'maxNodes') ? options.maxNodes : defaultNodeLimit;
  const maxShafts = Object.hasOwn(options, 'maxShafts') ? options.maxShafts : null;
  const requireInterlaced = Object.hasOwn(options, 'requireInterlaced') ? options.requireInterlaced : false;
  if (typeof requireInterlaced !== 'boolean') {
    throw new TypeError('requireInterlaced 必须为布尔值。');
  }
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 0 || maxNodes > maximumNodeLimit) {
    throw new RangeError('maxNodes 必须是 0 至 ' + maximumNodeLimit + ' 的安全整数。');
  }
  if (maxShafts !== null && (!Number.isSafeInteger(maxShafts) || maxShafts < 1 || maxShafts > columns)) {
    throw new RangeError('maxShafts 必须是 null 或 1 至 columns 的安全整数。');
  }
  const threading = validateThreading(Object.hasOwn(options, 'threading') ? options.threading : null, columns);
  const rowPatterns = validateRowPatterns(Object.hasOwn(options, 'rowPatterns') ? options.rowPatterns : null, columns);
  return { maxNodes, maxShafts, threading, rowPatterns, requireInterlaced };
}

function makeResult(status, cells, original, upperBound, lower, nodes, exhausted, maxShafts, threading, reason = null) {
  const changes = [];
  if (cells !== null) {
    for (let index = 0; index < cells.length; index += 1) {
      if (cells[index] !== original[index]) changes.push(index);
    }
  }
  return { status, cells: cells === null ? null : Array.from(cells), changes, upperBound,
    lowerBound: lower, nodes, exhausted, maxShafts, threading: threading === null ? null : [...threading], reason };
}

function countWarpHistories(cells, columns, rows) {
  const histories = new Set();
  for (let column = 0; column < columns; column += 1) {
    let history = '';
    for (let row = 0; row < rows; row += 1) history += cells[row * columns + column];
    histories.add(history);
  }
  return histories.size;
}

function countMask(mask) {
  let total = 0;
  while (mask !== 0) {
    mask &= mask - 1;
    total += 1;
  }
  return total;
}

function shaftCapacityImpossible(assignments, columns, rows, maxShafts) {
  if (maxShafts >= columns) return false;
  if (maxShafts < 2) return true;
  const incompatible = new Array(columns).fill(0);
  for (let first = 0; first < columns; first += 1) {
    for (let second = first + 1; second < columns; second += 1) {
      let conflict = false;
      for (let row = 0; row < rows; row += 1) {
        const firstValue = assignments[row * columns + first];
        const secondValue = assignments[row * columns + second];
        if (firstValue !== -1 && secondValue !== -1 && firstValue !== secondValue) {
          conflict = true;
          break;
        }
      }
      if (conflict) {
        incompatible[first] |= 1 << second;
        incompatible[second] |= 1 << first;
      }
    }
  }
  let lower = 0;
  const search = (candidates, size) => {
    lower = Math.max(lower, size);
    if (lower > maxShafts || size + countMask(candidates) <= lower) return;
    while (candidates !== 0) {
      if (size + countMask(candidates) <= lower) return;
      const vertexBit = candidates & -candidates;
      const vertex = 31 - Math.clz32(vertexBit);
      candidates ^= vertexBit;
      search(candidates & incompatible[vertex], size + 1);
      if (lower > maxShafts) return;
    }
  };
  search((1 << columns) - 1, 0);
  return Math.max(lower, 2) > maxShafts;
}

export function solveDraft(input, options) {
  const draft = validateDraft(input);
  const { maxNodes, maxShafts, threading, rowPatterns, requireInterlaced } = normalizeOptions(options, draft.columns);
  const original = draft.cells;
  const fixedGroups = fixedCrossingGroups(threading, draft.columns, draft.rows);
  const allowedPatterns = rowPatterns === null || threading === null ? rowPatterns
    : rowPatterns.filter(pattern => pattern.every((value, column) =>
      value === pattern[threading.indexOf(threading[column])]));
  if (allowedPatterns !== null && allowedPatterns.length === 0) {
    return makeResult('infeasible', null, original, null, null, 0, true, maxShafts, threading);
  }
  const fixedCompatible = fixedGroups === null
    || fixedGroups.every(group => group.every(index => original[index] === original[group[0]]));
  if (threading !== null && maxShafts !== null && Math.max(...threading) > maxShafts) {
    return makeResult('infeasible', null, original, null, null, 0, true, maxShafts, threading,
      { kind: 'fixed-shaft-cap', required: Math.max(...threading), limit: maxShafts });
  }
  if (threading !== null) {
    const sameShaftWindow = axisWindows(draft, 'row').find(window => window.line === 0
      && window.indices.every(index => threading[index] === threading[window.indices[0]]));
    if (sameShaftWindow) {
      return makeResult('infeasible', null, original, null, null, 0, true, maxShafts, threading,
        { kind: 'fixed-float-span', shaft: threading[sameShaftWindow.indices[0]],
          columns: sameShaftWindow.indices.map(index => index + 1), limit: draft.maxFloat });
    }
  }
  if (analyzeDraft(draft).valid
    && fixedCompatible
    && (allowedPatterns === null || Array.from({ length: draft.rows }, (_unused, row) =>
      allowedPatterns.some(pattern => pattern.every((value, column) =>
        value === original[row * draft.columns + column]))).every(Boolean))
    && (maxShafts === null || countWarpHistories(original, draft.columns, draft.rows) <= maxShafts)
    && (!requireInterlaced || interlacementComponents(original, draft.columns, draft.rows).components.length === 1)) {
    return makeResult('optimal', original, original, 0, 0, 0, true, maxShafts, threading);
  }
  const clauses = buildClauses(draft);
  const assignments = new Int8Array(original.length);
  assignments.fill(-1);
  for (let index = 0; index < draft.locked.length; index += 1) {
    if (draft.locked[index]) assignments[index] = original[index];
  }
  const stack = [{ assignments }];
  let incumbent = null;
  let nodes = 0;
  while (stack.length > 0 && nodes < maxNodes) {
    const current = stack.pop().assignments;
    nodes += 1;
    const inspection = propagate(current, original, clauses, fixedGroups, allowedPatterns, draft.columns);
    if (inspection.conflict) continue;
    if (maxShafts !== null && shaftCapacityImpossible(current, draft.columns, draft.rows, maxShafts)) continue;
    if (requireInterlaced && interlacementComponents(current, draft.columns, draft.rows).components.length !== 1) continue;
    const cost = assignedCost(current, original);
    const bound = Math.max(cost + inspection.packingBound, inspection.rowBound);
    if (incumbent !== null && bound >= incumbent.cost) continue;
    if (inspection.branchClause === null) {
      const cells = new Int8Array(current);
      if (inspection.rowDomains !== null) {
        inspection.rowDomains.forEach(({ cheapest }, row) => cells.set(cheapest, row * draft.columns));
      } else if (fixedGroups !== null) {
        for (const group of fixedGroups) {
          if (cells[group[0]] !== -1) continue;
          const ones = group.reduce((sum, index) => sum + original[index], 0);
          const value = ones * 2 > group.length ? 1 : ones * 2 < group.length ? 0 : original[group[0]];
          for (const index of group) cells[index] = value;
        }
      } else {
        for (let index = 0; index < cells.length; index += 1) {
          if (cells[index] === -1) cells[index] = original[index];
        }
      }
      const separation = requireInterlaced
        ? interlacementAnalysis(cells, draft.columns, draft.rows).separation : null;
      if (separation === null
        && (maxShafts === null || countWarpHistories(cells, draft.columns, draft.rows) <= maxShafts)) {
        const completedCost = assignedCost(cells, original);
        if (incumbent === null || completedCost < incumbent.cost) incumbent = { cells, cost: completedCost };
        continue;
      }
      const unassigned = separation === null ? current.findIndex(value => value === -1)
        : separation.crossings.find(index => current[index] === -1) ?? -1;
      if (unassigned === -1) continue;
      const preferred = separation === null ? original[unassigned] : 1 - cells[unassigned];
      const alternateAssignments = new Int8Array(current);
      alternateAssignments[unassigned] = 1 - preferred;
      const preferredAssignments = new Int8Array(current);
      preferredAssignments[unassigned] = preferred;
      stack.push({ assignments: alternateAssignments }, { assignments: preferredAssignments });
      continue;
    }
    const index = inspection.branchClause.indices[0];
    const preferred = inspection.branchClause.desired;
    const alternateAssignments = new Int8Array(current);
    alternateAssignments[index] = 1 - preferred;
    const preferredAssignments = new Int8Array(current);
    preferredAssignments[index] = preferred;
    stack.push({ assignments: alternateAssignments }, { assignments: preferredAssignments });
  }
  const exhausted = stack.length === 0;
  if (exhausted && incumbent === null) return makeResult('infeasible', null, original, null, null, nodes, true, maxShafts, threading);
  if (exhausted) return makeResult('optimal', incumbent.cells, original, incumbent.cost, incumbent.cost, nodes, true, maxShafts, threading);
  let frontierBound = Infinity;
  for (const state of stack) {
    frontierBound = Math.min(frontierBound,
      lowerBound(state.assignments, original, clauses, allowedPatterns, draft.columns));
  }
  const provenLowerBound = incumbent === null ? frontierBound : Math.min(incumbent.cost, frontierBound);
  if (incumbent !== null) return makeResult('bounded', incumbent.cells, original, incumbent.cost, provenLowerBound, nodes, false, maxShafts, threading);
  return makeResult('unknown', null, original, null, provenLowerBound, nodes, false, maxShafts, threading);
}
