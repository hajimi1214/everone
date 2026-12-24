export const MIN_SIZE = 2;
export const MAX_SIZE = 6;
export const MAX_EDITS = 2;

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) throw new TypeError(label + '字段不符合定义。');
}

function integer(value, minimum, maximum, label) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(label + '必须是范围内的整数。');
  return value;
}

function copySide(source, size, label) {
  if (!Array.isArray(source) || source.length !== size) throw new TypeError(label + '必须为完整列表。');
  const entries = Array.from({ length: source.length }, (_, index) => source[index]);
  if (entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry))) throw new TypeError(label + '必须为完整列表。');
  return entries.map((entry, index) => {
    exactKeys(entry, ['id', 'label', 'preferences'], label + (index + 1));
    if (entry.id !== index || typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 50) throw new TypeError(label + '编号或名称无效。');
    if (!Array.isArray(entry.preferences) || entry.preferences.length !== size || new Set(entry.preferences).size !== size || entry.preferences.some(value => !Number.isSafeInteger(value) || value < 0 || value >= size)) throw new TypeError(label + '偏好必须是完整排列。');
    return { id: index, label: entry.label, preferences: [...entry.preferences] };
  });
}

export function validateModel(source) {
  exactKeys(source, ['size', 'left', 'right', 'target'], '模型');
  const size = integer(source.size, MIN_SIZE, MAX_SIZE, '人数');
  const left = copySide(source.left, size, '左侧');
  const right = copySide(source.right, size, '右侧');
  exactKeys(source.target, ['left', 'right'], '目标');
  const target = { left: integer(source.target.left, 0, size - 1, '目标左侧'), right: integer(source.target.right, 0, size - 1, '目标右侧') };
  return { size, left, right, target };
}

function ranking(side) {
  return side.map(entry => { const result = Array(entry.preferences.length); entry.preferences.forEach((value, index) => { result[value] = index; }); return result; });
}

function permutations(size) {
  const output = [];
  function visit(prefix, unused) {
    if (!unused.length) { output.push(prefix); return; }
    unused.forEach((value, index) => visit([...prefix, value], [...unused.slice(0, index), ...unused.slice(index + 1)]));
  }
  visit([], Array.from({ length: size }, (_, index) => index));
  return output;
}

function stable(leftToRight, leftRank, rightRank) {
  const rightToLeft = Array(leftToRight.length);
  leftToRight.forEach((right, left) => { rightToLeft[right] = left; });
  for (let left = 0; left < leftToRight.length; left += 1) {
    for (let right = 0; right < leftToRight.length; right += 1) {
      const currentRight = leftToRight[left];
      const currentLeft = rightToLeft[right];
      if (leftRank[left][right] < leftRank[left][currentRight] && rightRank[right][left] < rightRank[right][currentLeft]) return false;
    }
  }
  return true;
}

function matchRecord(leftToRight) {
  const rightToLeft = Array(leftToRight.length);
  leftToRight.forEach((right, left) => { rightToLeft[right] = left; });
  return { leftToRight: [...leftToRight], rightToLeft };
}

function galeShapley(model, proposer) {
  const proposing = proposer === 'left' ? model.left : model.right;
  const receiving = proposer === 'left' ? model.right : model.left;
  const receiveRank = ranking(receiving);
  const next = Array(model.size).fill(0);
  const partner = Array(model.size).fill(-1);
  const queue = Array.from({ length: model.size }, (_, index) => index);
  while (queue.length) {
    const proposerIndex = queue.shift();
    const receiverIndex = proposing[proposerIndex].preferences[next[proposerIndex]];
    next[proposerIndex] += 1;
    const previous = partner[receiverIndex];
    if (previous < 0 || receiveRank[receiverIndex][proposerIndex] < receiveRank[receiverIndex][previous]) {
      partner[receiverIndex] = proposerIndex;
      if (previous >= 0) queue.push(previous);
    } else queue.push(proposerIndex);
  }
  if (proposer === 'left') {
    const leftToRight = Array(model.size);
    partner.forEach((left, right) => { leftToRight[left] = right; });
    return matchRecord(leftToRight);
  }
  const rightToLeft = partner;
  const leftToRight = Array(model.size);
  rightToLeft.forEach((left, right) => { leftToRight[left] = right; });
  return matchRecord(leftToRight);
}

function targetState(matchings, target) {
  const possible = matchings.some(match => match.leftToRight[target.left] === target.right);
  const forced = matchings.length > 0 && matchings.every(match => match.leftToRight[target.left] === target.right);
  return { possible, forced, status: forced ? 'forced' : possible ? 'possible' : 'impossible' };
}

function analyzeCanonical(model) {
  const leftRank = ranking(model.left);
  const rightRank = ranking(model.right);
  const matchings = permutations(model.size).filter(candidate => stable(candidate, leftRank, rightRank)).map(matchRecord);
  const target = targetState(matchings, model.target);
  const pairStates = Array.from({ length: model.size }, (_, left) => Array.from({ length: model.size }, (_, right) => targetState(matchings, { left, right })));
  return { matchings, target, pairStates, leftProposing: galeShapley(model, 'left'), rightProposing: galeShapley(model, 'right') };
}

function adjacentOperations(model) {
  const output = [];
  for (const side of ['left', 'right']) {
    for (let person = 0; person < model.size; person += 1) {
      for (let rank = 0; rank < model.size - 1; rank += 1) output.push({ side, person, rank });
    }
  }
  return output;
}

function applyOperations(model, operations) {
  const copy = structuredClone(model);
  operations.forEach(({ side, person, rank }) => {
    const preferences = copy[side][person].preferences;
    [preferences[rank], preferences[rank + 1]] = [preferences[rank + 1], preferences[rank]];
  });
  return validateModel(copy);
}

function editLabel(operation, model) {
  const side = operation.side === 'left' ? '左侧' : '右侧';
  const person = model[operation.side][operation.person].label;
  const preferences = model[operation.side][operation.person].preferences;
  return side + ' ' + person + '：交换第 ' + (operation.rank + 1) + ' / ' + (operation.rank + 2) + ' 顺位（' + preferences[operation.rank] + ' ↔ ' + preferences[operation.rank + 1] + '）';
}

export function analyzePairing(source) {
  const model = validateModel(source);
  const result = analyzeCanonical(model);
  return { model, ...result, counts: { stable: result.matchings.length } };
}

export function solvePairing(source) {
  const model = validateModel(source);
  const baseline = analyzeCanonical(model);
  const levels = [{ edits: 0, candidates: 1, forcedCount: baseline.target.forced ? 1 : 0, stableRange: [baseline.matchings.length, baseline.matchings.length] }];
  const breaking = { status: baseline.target.forced ? 'already-forced' : 'not-found-within-bound', maxEdits: MAX_EDITS, minimumEdits: baseline.target.forced ? 0 : null, count: baseline.target.forced ? 1 : 0, witnesses: baseline.target.forced ? [{ operations: [], target: baseline.target }] : [], levels, searchedCandidates: 1 };
  if (baseline.target.forced) return { model, ...baseline, breaking };
  const operations = adjacentOperations(model);
  for (let editCount = 1; editCount <= MAX_EDITS; editCount += 1) {
    const candidates = [];
    function visit(start, chosen) {
      if (chosen.length === editCount) {
        const changed = applyOperations(model, chosen);
        const result = analyzeCanonical(changed);
        candidates.push({ operations: chosen.map(operation => ({ ...operation })), model: changed, result });
        return;
      }
      for (let index = start; index < operations.length; index += 1) visit(index + 1, [...chosen, operations[index]]);
    }
    visit(0, []);
    const level = { edits: editCount, candidates: candidates.length, forcedCount: candidates.filter(candidate => candidate.result.target.forced).length, stableRange: [Math.min(...candidates.map(candidate => candidate.result.matchings.length)), Math.max(...candidates.map(candidate => candidate.result.matchings.length))] };
    levels.push(level); breaking.searchedCandidates += candidates.length;
    const winners = candidates.filter(candidate => candidate.result.target.forced && candidate.result.target.possible).map(candidate => ({ operations: candidate.operations, target: candidate.result.target, stableCount: candidate.result.matchings.length, labels: candidate.operations.map(operation => editLabel(operation, model)) }));
    if (winners.length) { Object.assign(breaking, { status: 'found', minimumEdits: editCount, count: winners.length, witnesses: winners }); break; }
  }
  return { model, ...baseline, breaking };
}

export { applyOperations, galeShapley };
