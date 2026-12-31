import {parseWholeWif, replaceLiftplan, replaceTreadling} from './whole-wif.mjs';

const MAX_WORK = 32_000_000;

function referenceCells(reference, model) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) {
    throw new TypeError('二值基准必须是包含行列尺寸和交点的对象。');
  }
  const [columns, rows, cells] = ['columns', 'rows', 'cells'].map(key => {
    const field = Object.getOwnPropertyDescriptor(reference, key);
    if (!field || !Object.hasOwn(field, 'value')) throw new TypeError('二值基准缺少有效的 ' + key + ' 字段。');
    return field.value;
  });
  if (columns !== model.columns || rows !== model.rows) {
    throw new RangeError('二值基准与 WIF 的行列尺寸必须相同。');
  }
  if (!(Array.isArray(cells) || cells instanceof Uint8Array) || cells.length !== model.cells.length) {
    throw new RangeError('二值基准的交点数必须与行列尺寸一致。');
  }
  const result = new Uint8Array(model.cells.length);
  const plain = Array.isArray(cells);
  for (let index = 0; index < result.length; index += 1) {
    const value = plain ? Object.getOwnPropertyDescriptor(cells, String(index))?.value : cells[index];
    if (value !== 0 && value !== 1) throw new TypeError('二值基准交点须逐格为 0 或 1，不能含空项或访问器。');
    result[index] = value;
  }
  return result;
}

function requireBudget(work) {
  if (work > MAX_WORK) throw new RangeError('二值校正的重建工作量超出预算；未生成候选 WIF。');
}

function coverLiftplanRow(original, reference, threading, shaftCount, affectedValue) {
  const forbiddenBy = new Uint16Array(shaftCount + 1);
  const selected = new Uint8Array(shaftCount + 1);
  for (let column = 0; column < threading.length; column += 1) {
    if (reference[column] === affectedValue) continue;
    for (const shaft of threading[column]) if (!forbiddenBy[shaft]) forbiddenBy[shaft] = column + 1;
  }
  const action = original.filter(shaft => !forbiddenBy[shaft]);
  for (const shaft of action) selected[shaft] = 1;
  for (let column = 0; column < threading.length; column += 1) {
    if (reference[column] !== affectedValue) continue;
    let available = Infinity;
    for (const shaft of threading[column]) {
      if (selected[shaft]) { available = 0; break; }
      if (!forbiddenBy[shaft] && shaft < available) available = shaft;
    }
    if (available === 0) continue;
    if (available === Infinity) {
      const shafts = threading[column];
      const examples = shafts.slice(0, 4).map(shaft => '第 ' + shaft + ' 综会牵动第 ' + forbiddenBy[shaft] + ' 经');
      return {reason: '第 ' + (column + 1) + ' 经必须受动，但其每片穿入综都与至少一根不得受动的经线相连（'
        + examples.join('、') + (shafts.length > examples.length ? '等' : '') + '）。'};
    }
    selected[available] = 1;
    action.push(available);
  }
  return {action};
}

function tieupVisits(model, picks) {
  let visits = 0;
  for (const action of picks) for (const treadle of action) visits += model.tieup[treadle - 1].length;
  return visits;
}

function indexTreadlingPatterns(model, threading, threadingLinks, replayWork) {
  const domain = new Map([['', []]]);
  for (let treadle = 1; treadle <= model.treadles; treadle += 1) domain.set(String(treadle), [treadle]);
  for (const pick of model.treadling) {
    const sorted = [...pick].sort((left, right) => left - right);
    const key = sorted.join(',');
    if (!domain.has(key)) domain.set(key, sorted);
  }
  const work = replayWork + domain.size * (threadingLinks + model.shafts + 2 * model.columns)
    + tieupVisits(model, domain.values());
  requireBudget(work);
  const patterns = new Map();
  const affected = new Uint8Array(model.shafts + 1);
  const row = new Uint8Array(model.columns);
  for (const action of domain.values()) {
    affected.fill(0);
    for (const treadle of action) for (const shaft of model.tieup[treadle - 1]) affected[shaft] = 1;
    for (let column = 0; column < model.columns; column += 1) {
      const moves = threading[column].some(shaft => affected[shaft] === 1);
      row[column] = Number(moves === model.risingShed);
    }
    const key = row.join('');
    if (!patterns.has(key)) patterns.set(key, action);
  }
  return {patterns, work};
}

export function reconcileBitmapWif(source, reference) {
  const model = parseWholeWif(source);
  const expected = referenceCells(reference, model);
  const changedRows = [];
  const blockedRows = [];
  let changedCells = 0;
  for (let row = 0; row < model.rows; row += 1) {
    const before = changedCells;
    const offset = row * model.columns;
    for (let index = offset; index < offset + model.columns; index += 1) {
      if (model.cells[index] !== expected[index]) changedCells += 1;
    }
    if (changedCells !== before) changedRows.push(row + 1);
  }
  const result = {source: null, changedRows, changedCells, blockedRows};
  if (!changedCells) return {status: 'matching', ...result};

  const lifting = model.mode === 'liftplan';
  const picks = (lifting ? model.liftplan : model.treadling).slice();
  const threading = model.threading.map(entry => Array.isArray(entry) ? entry : [entry]);
  const threadingLinks = threading.reduce((total, entry) => total + entry.length, 0);
  const replayWork = 4 * model.rows * (threadingLinks + model.columns);
  let treadlingIndex;
  if (lifting) requireBudget(replayWork + changedRows.length * (threadingLinks + 2 * model.columns + 3 * model.shafts));
  else treadlingIndex = indexTreadlingPatterns(model, threading, threadingLinks, replayWork + tieupVisits(model, picks));

  for (const pick of changedRows) {
    const row = pick - 1;
    const offset = row * model.columns;
    const target = expected.subarray(offset, offset + model.columns);
    if (lifting) {
      const {action, reason} = coverLiftplanRow(picks[row], target, threading, model.shafts, Number(model.risingShed));
      if (action) picks[row] = action;
      else blockedRows.push({pick, reason});
    } else {
      const action = treadlingIndex.patterns.get(target.join(''));
      if (action) picks[row] = action;
      else blockedRows.push({pick, reason: '单踏板、原稿已用组合及空动作均不能精确匹配该梭。'});
    }
  }
  if (blockedRows.length) return {status: 'unrepresentable', ...result};

  if (!lifting) requireBudget(treadlingIndex.work + 3 * tieupVisits(model, picks));
  const candidate = (lifting ? replaceLiftplan : replaceTreadling)(source, picks);
  const replay = parseWholeWif(candidate);
  if (replay.mode !== model.mode || replay.columns !== model.columns || replay.rows !== model.rows
    || !expected.every((value, index) => replay.cells[index] === value)) {
    throw new Error('候选 WIF 重解析后未与基准逐格吻合；未生成候选 WIF。');
  }
  return {status: 'reconciled', ...result, source: candidate};
}
