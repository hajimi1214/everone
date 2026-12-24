export const MIN_VARIABLES = 1;
export const MAX_VARIABLES = 12;
export const MIN_CONSTRAINTS = 1;
export const MAX_CONSTRAINTS = 12;

function exactKeys(value, expected, label) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) throw new TypeError(label + '字段不符合定义。'); }
function integer(value, minimum, maximum, label) { if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + '必须是范围内的整数。'); return value; }
function validateVariables(source) {
  if (!Array.isArray(source) || source.length < MIN_VARIABLES || source.length > MAX_VARIABLES) throw new RangeError('变量数量超出有限范围。');
  const entries = Array.from({ length: source.length }, (_, index) => source[index]);
  if (entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry))) throw new TypeError('变量列表不能有空槽。');
  return entries.map((entry, index) => { exactKeys(entry, ['id', 'label'], '变量'); if (entry.id !== index || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 50) throw new TypeError('变量编号或名称无效。'); return { id: index, label: entry.label }; });
}
function validateVariablesList(values, count, variableCount, label) { if (!Array.isArray(values) || values.length < 1 || values.length > variableCount || new Set(values).size !== values.length || values.some(value => !Number.isSafeInteger(value) || value < 0 || value >= variableCount)) throw new TypeError(label + '必须是非空变量子集。'); return [...values]; }
function validateConstraint(entry, index, variableCount) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TypeError('约束 ' + (index + 1) + '无效。');
  if (typeof entry.kind !== 'string' || !['fixed', 'atLeast', 'atMost', 'exactly', 'implies', 'notBoth'].includes(entry.kind)) throw new TypeError('约束类型无效。');
  if (entry.id !== index || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 100) throw new TypeError('约束编号或名称无效。');
  if (entry.kind === 'fixed') { exactKeys(entry, ['id', 'label', 'kind', 'variable', 'value'], '固定约束'); if (typeof entry.value !== 'boolean') throw new TypeError('固定值必须是布尔值。'); return { ...entry, variable: integer(entry.variable, 0, variableCount - 1, '固定变量') }; }
  if (entry.kind === 'implies') { exactKeys(entry, ['id', 'label', 'kind', 'ifVariable', 'thenVariable'], '蕴含约束'); return { ...entry, ifVariable: integer(entry.ifVariable, 0, variableCount - 1, '蕴含前件'), thenVariable: integer(entry.thenVariable, 0, variableCount - 1, '蕴含后件') }; }
  if (entry.kind === 'notBoth') { exactKeys(entry, ['id', 'label', 'kind', 'first', 'second'], '互斥约束'); return { ...entry, first: integer(entry.first, 0, variableCount - 1, '互斥变量'), second: integer(entry.second, 0, variableCount - 1, '互斥变量') }; }
  exactKeys(entry, ['id', 'label', 'kind', 'variables', 'count'], '计数约束'); const variables = validateVariablesList(entry.variables, entry.count, variableCount, '计数变量'); const count = integer(entry.count, 0, variables.length, '计数'); return { ...entry, variables, count };
}
export function validateModel(source) {
  exactKeys(source, ['variables', 'constraints'], '模型');
  const variables = validateVariables(source.variables); if (!Array.isArray(source.constraints) || source.constraints.length < MIN_CONSTRAINTS || source.constraints.length > MAX_CONSTRAINTS) throw new RangeError('约束数量超出有限范围。');
  const entries = Array.from({ length: source.constraints.length }, (_, index) => source.constraints[index]);
  if (entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry))) throw new TypeError('约束列表不能有空槽。');
  const constraints = entries.map((entry, index) => validateConstraint(entry, index, variables.length)); return { variables, constraints };
}

function satisfies(constraint, assignment) {
  if (constraint.kind === 'fixed') return assignment[constraint.variable] === constraint.value;
  if (constraint.kind === 'implies') return !assignment[constraint.ifVariable] || assignment[constraint.thenVariable];
  if (constraint.kind === 'notBoth') return !(assignment[constraint.first] && assignment[constraint.second]);
  const total = constraint.variables.reduce((sum, variable) => sum + (assignment[variable] ? 1 : 0), 0);
  if (constraint.kind === 'atLeast') return total >= constraint.count;
  if (constraint.kind === 'atMost') return total <= constraint.count;
  return total === constraint.count;
}
function assignments(variableCount) { const output = []; for (let mask = 0; mask < 2 ** variableCount; mask += 1) output.push(Array.from({ length: variableCount }, (_, index) => Boolean(mask & (1 << index)))); return output; }
function subsets(size, visit, start = 0, picked = []) { visit([...picked]); for (let index = start; index < size; index += 1) subsets(size, visit, index + 1, [...picked, index]); }
function indicesLabel(indices, constraints) { return indices.map(index => constraints[index].label); }
function makeSolver(model) {
  const worlds = assignments(model.variables.length);
  const constraintMasks = model.constraints.map(constraint => { let mask = 0n; worlds.forEach((assignment, index) => { if (satisfies(constraint, assignment)) mask |= 1n << BigInt(index); }); return mask; });
  const cache = new Map();
  const fullMask = (1n << BigInt(worlds.length)) - 1n;
  function feasibleMask(indices) {
    const key = indices.join(',');
    if (cache.has(key)) return cache.get(key);
    let mask = fullMask;
    indices.forEach(index => { mask &= constraintMasks[index]; });
    cache.set(key, mask);
    return mask;
  }
  function hasWorld(indices) { return feasibleMask(indices) !== 0n; }
  function listWorlds(indices) { const mask = feasibleMask(indices); return worlds.filter((_assignment, index) => mask & (1n << BigInt(index))); }
  return { worlds, hasWorld, listWorlds };
}
function minimalUnsatCores(model, solver) {
  const cores = [];
  subsets(model.constraints.length, indices => {
    if (!indices.length || solver.hasWorld(indices)) return;
    if (indices.every(index => solver.hasWorld(indices.filter(other => other !== index)))) cores.push({ indices, labels: indicesLabel(indices, model.constraints) });
  });
  return cores;
}
function minimalRepairs(model, solver) {
  const repairs = [];
  subsets(model.constraints.length, removed => {
    const remaining = model.constraints.flatMap((_constraint, index) => removed.includes(index) ? [] : [index]);
    if (!solver.hasWorld(remaining) || !removed.every(index => !solver.hasWorld([...remaining, index]))) return;
    repairs.push({ removed, labels: indicesLabel(removed, model.constraints), remaining });
  });
  return repairs;
}
export function analyzeConstraints(source) {
  const model = validateModel(source); const solver = makeSolver(model); const full = model.constraints.map((_constraint, index) => index); const solutions = solver.listWorlds(full); const result = { model, solutions, status: solutions.length ? 'satisfiable' : 'unsatisfiable', forced: model.variables.map((_variable, index) => solutions.length && solutions.every(assignment => assignment[index]) ? true : solutions.length && solutions.every(assignment => !assignment[index]) ? false : null), counts: { solutions: solutions.length, constraints: model.constraints.length } };
  if (!solutions.length) { result.cores = minimalUnsatCores(model, solver); result.repairs = minimalRepairs(model, solver); result.minimumCoreSize = Math.min(...result.cores.map(core => core.indices.length)); result.minimumRepairSize = Math.min(...result.repairs.map(repair => repair.removed.length)); } else { result.cores = []; result.repairs = []; result.minimumCoreSize = null; result.minimumRepairSize = null; }
  return result;
}
export function solveConstraints(source) { return analyzeConstraints(source); }
