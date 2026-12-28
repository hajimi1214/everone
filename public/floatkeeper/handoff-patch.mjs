import {parseWholeWif, replaceLiftplan, replaceTreadling} from './whole-wif.mjs';

function sameSets(left, right) {
  return left.length === right.length && left.every((items, index) => {
    const other = right[index];
    const normalized = Array.isArray(items) ? items : [items];
    const normalizedOther = Array.isArray(other) ? other : [other];
    return normalized.length === normalizedOther.length && normalized.every(item => normalizedOther.includes(item));
  });
}

export function applyHandoffPickPatch(source, returnedSource, rows) {
  const current = parseWholeWif(source);
  const returned = parseWholeWif(returnedSource);
  if (current.columns !== returned.columns || current.rows !== returned.rows || current.mode !== returned.mode
    || current.shafts !== returned.shafts || current.treadles !== returned.treadles
    || current.risingShed !== returned.risingShed || !sameSets(current.threading, returned.threading)
    || !sameSets(current.tieup ?? [], returned.tieup ?? [])) {
    throw new RangeError('回导稿的尺寸、穿综、系综、综／踏板数量、动作表示或升沉方向不同；只能整稿另行核对，不能选择性采用。');
  }
  if (!Array.isArray(rows) || !rows.length || Object.keys(rows).length !== rows.length
    || rows.some(row => !Number.isSafeInteger(row) || row < 0 || row >= current.rows)
    || new Set(rows).size !== rows.length) throw new RangeError('所选回导梭号无效。');
  const selected = new Set(rows);
  if (rows.some(row => current.cells.slice(row * current.columns, (row + 1) * current.columns)
    .every((cell, column) => cell === returned.cells[row * current.columns + column]))) {
    throw new RangeError('所选梭没有回导交点变化；请重新核对后选择。');
  }
  const lifting = current.mode === 'liftplan';
  const actions = (lifting ? current.liftplan : current.treadling).map((pick, row) =>
    [...(selected.has(row) ? (lifting ? returned.liftplan : returned.treadling)[row] : pick)]);
  const merged = (lifting ? replaceLiftplan : replaceTreadling)(source, actions);
  const checked = parseWholeWif(merged);
  for (let row = 0; row < current.rows; row += 1) {
    const offset = row * current.columns;
    const expected = selected.has(row) ? returned.cells : current.cells;
    for (let column = 0; column < current.columns; column += 1) {
      if (checked.cells[offset + column] !== expected[offset + column]) {
        throw new Error('第 ' + (row + 1) + ' 梭未通过选择性回导逐格复核。');
      }
    }
  }
  return {source: merged, rows: [...rows].sort((left, right) => left - right),
    changedCells: rows.reduce((sum, row) => sum + current.cells.slice(row * current.columns, (row + 1) * current.columns)
      .filter((cell, column) => cell !== returned.cells[row * current.columns + column]).length, 0)};
}
