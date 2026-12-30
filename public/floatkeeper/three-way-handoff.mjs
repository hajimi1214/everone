import {replaceLiftplan, replaceTreadling, parseWholeWif} from './whole-wif.mjs';
import {countProtectedChanges, validateProtectedRegions} from './protected-regions.mjs';

function sameRows(left, right) {
  return left === null || right === null ? left === right : left.length === right.length && left.every((row, index) => {
    const first = Array.isArray(row) ? row : [row];
    const second = Array.isArray(right[index]) ? right[index] : [right[index]];
    return first.length === second.length && first.every(value => second.includes(value));
  });
}

function sameStructure(left, right) {
  return left.columns === right.columns && left.rows === right.rows && left.mode === right.mode
    && left.shafts === right.shafts && left.treadles === right.treadles && left.risingShed === right.risingShed
    && sameRows(left.threading, right.threading) && sameRows(left.tieup ?? [], right.tieup ?? []);
}

function equalRow(left, right, offset, columns) {
  for (let column = 0; column < columns; column += 1) {
    if (left.cells[offset + column] !== right.cells[offset + column]) return false;
  }
  return true;
}

function sameActionRow(left, right, row) {
  const sameDirection = (first, second) => first === null || second === null ? first === second
    : sameRows([first[row]], [second[row]]);
  return sameDirection(left.treadling, right.treadling) && sameDirection(left.liftplan, right.liftplan);
}

function sameBranchRow(left, right, row) {
  return equalRow(left, right, row * left.columns, left.columns) && sameActionRow(left, right, row);
}

function actionRow(model, row) {
  return {treadling: model.treadling === null ? null : [...model.treadling[row]],
    liftplan: model.liftplan === null ? null : [...model.liftplan[row]]};
}

function changedCells(left, right, offset, columns) {
  let count = 0;
  const ranges = [];
  for (let column = 0; column < columns; column += 1) {
    if (left.cells[offset + column] === right.cells[offset + column]) continue;
    count += 1;
    const last = ranges.at(-1);
    if (last?.end === column - 1) last.end = column;
    else ranges.push({start: column, end: column});
  }
  return {count, ranges};
}

function sameLineage(base, local, returned) {
  const common = base;
  if (!sameStructure(common, local) || !sameStructure(common, returned)) {
    throw new RangeError('三份稿的尺寸、综片／踏板数、穿综、系综、动作表示或升沉方向不同；不能按梭合并。');
  }
}

function inspect(baseWif, localWif, returnedWif) {
  const base = parseWholeWif(baseWif);
  const local = parseWholeWif(localWif);
  const returned = parseWholeWif(returnedWif);
  sameLineage(base, local, returned);
  const rows = [];
  const counts = {unchanged: 0, localOnly: 0, returnedOnly: 0, converged: 0, conflict: 0};
  for (let row = 0; row < base.rows; row += 1) {
    const offset = row * base.columns;
    const changedFromBase = !sameBranchRow(base, local, row);
    const returnedFromBase = !sameBranchRow(base, returned, row);
    let kind;
    if (!changedFromBase && !returnedFromBase) kind = 'unchanged';
    else if (changedFromBase && !returnedFromBase) kind = 'local-only';
    else if (!changedFromBase && returnedFromBase) kind = 'returned-only';
    else if (sameBranchRow(local, returned, row)) kind = 'converged';
    else kind = 'conflict';
    counts[{unchanged: 'unchanged', 'local-only': 'localOnly', 'returned-only': 'returnedOnly',
      converged: 'converged', conflict: 'conflict'}[kind]] += 1;
    if (kind === 'unchanged') continue;
    const localChanges = changedCells(base, local, offset, base.columns);
    const returnedChanges = changedCells(base, returned, offset, base.columns);
    const branches = changedCells(local, returned, offset, base.columns);
    rows.push({row, kind, localChangedCells: localChanges.count, localRanges: localChanges.ranges,
      returnedChangedCells: returnedChanges.count, returnedRanges: returnedChanges.ranges,
      branchDisagreementCells: branches.count, branchDisagreementRanges: branches.ranges,
      localActionChanged: !sameActionRow(base, local, row),
      returnedActionChanged: !sameActionRow(base, returned, row),
      branchActionsDiffer: !sameActionRow(local, returned, row),
      baseActions: actionRow(base, row), localActions: actionRow(local, row), returnedActions: actionRow(returned, row)});
  }
  return {base, local, returned, counts, rows,
    automaticallyImportedRows: rows.filter(entry => entry.kind === 'returned-only').map(entry => entry.row),
    conflictRows: rows.filter(entry => entry.kind === 'conflict').map(entry => entry.row)};
}

function readChoices(choices, conflictRows) {
  if (!Array.isArray(choices) || choices.length > conflictRows.length
    || Reflect.ownKeys(choices).length !== choices.length + 1) {
    throw new RangeError('合并选择只能列出互相冲突且实际存在的梭号，不能重复或留空项。');
  }
  const selected = Array.from({length: choices.length}, (_unused, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(choices, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
      || !Number.isSafeInteger(descriptor.value) || descriptor.value < 0) {
      throw new RangeError('合并选择只能列出互相冲突且实际存在的梭号，不能重复或留空项。');
    }
    return descriptor.value;
  });
  if (new Set(selected).size !== selected.length || selected.some(row => !conflictRows.includes(row))) {
    throw new RangeError('合并选择只能列出互相冲突且实际存在的梭号，不能重复或留空项。');
  }
  return selected.sort((left, right) => left - right);
}

function readLockedPicks(lockedPicks, rows) {
  if (!Array.isArray(lockedPicks) || lockedPicks.length > rows || Object.keys(lockedPicks).length !== lockedPicks.length
    || lockedPicks.some(row => !Number.isSafeInteger(row) || row < 0 || row >= rows)
    || new Set(lockedPicks).size !== lockedPicks.length) throw new RangeError('保护梭列表无效。');
  return new Set(lockedPicks);
}

function penalty(analysis, limit) {
  return analysis.violations.reduce((sum, violation) => sum + violation.length - limit, 0);
}

export function reviewThreeWayWifHandoff(baseWif, localWif, returnedWif) {
  const result = inspect(baseWif, localWif, returnedWif);
  return {columns: result.base.columns, rows: result.base.rows, counts: result.counts,
    entries: result.rows, automaticallyImportedRows: result.automaticallyImportedRows,
    conflictRows: result.conflictRows,
    claims: ['Rows compare both action selections and binary drawdowns against one explicit common base. Equal dimensions alone are not used to align revisions.',
      'A conflict is a pick changed differently in its recorded actions or drawdown by both branches; changes producing the same actions and row are converged.',
      'The review does not infer insertions, deletions, rotations, translations, shaft remaps, or authorship.']};
}

export function mergeThreeWayWifHandoff({baseWif, localWif, returnedWif, returnedConflictRows = [],
  lockedPicks = [], protectedRegions = [], floatLimit = 3}) {
  if (!Number.isSafeInteger(floatLimit) || floatLimit < 1 || floatLimit > 64) {
    throw new RangeError('浮长上限须为 1–64 格。');
  }
  const inspected = inspect(baseWif, localWif, returnedWif);
  const choices = readChoices(returnedConflictRows, inspected.conflictRows);
  const locks = readLockedPicks(lockedPicks, inspected.base.rows);
  const skippedLockedRows = inspected.automaticallyImportedRows.filter(row => locks.has(row));
  const automaticallyImportedRows = inspected.automaticallyImportedRows.filter(row => !locks.has(row));
  const selectedRows = [...automaticallyImportedRows, ...choices].sort((left, right) => left - right);
  const locked = selectedRows.find(row => locks.has(row));
  if (locked !== undefined) throw new RangeError('合并会改动已保护的第 ' + (locked + 1) + ' 梭；未生成候选。');
  let source = localWif;
  if (selectedRows.length) {
    const returnedActions = inspected.base.mode === 'liftplan' ? inspected.returned.liftplan : inspected.returned.treadling;
    const currentActions = inspected.local.mode === 'liftplan' ? inspected.local.liftplan : inspected.local.treadling;
    const selected = new Set(selectedRows);
    const actions = currentActions.map((action, row) => [...(selected.has(row) ? returnedActions[row] : action)]);
    source = inspected.base.mode === 'liftplan'
      ? replaceLiftplan(localWif, actions) : replaceTreadling(localWif, actions);
  }
  const merged = parseWholeWif(source);
  if (!sameStructure(inspected.base, merged)) throw new Error('合并后 WIF 的共同结构发生变化。');
  for (let row = 0; row < inspected.base.rows; row += 1) {
    const offset = row * inspected.base.columns;
    const expected = selectedRows.includes(row) ? inspected.returned : inspected.local;
    if (!equalRow(merged, expected, offset, inspected.base.columns) || !sameActionRow(merged, expected, row)) {
      throw new Error('合并后第 ' + (row + 1) + ' 梭未复现选定分支的交点。');
    }
  }
  const regions = validateProtectedRegions(protectedRegions, inspected.local.columns, inspected.local.rows);
  const protectedChange = countProtectedChanges(inspected.local, merged, regions);
  if (protectedChange.count) {
    throw new RangeError('合并会改变保护花块内第 ' + (protectedChange.first.row + 1) + ' 梭、第 '
      + (protectedChange.first.column + 1) + ' 根经线；未生成候选。');
  }
  const changedRows = [];
  let changedCells = 0;
  for (let row = 0; row < inspected.local.rows; row += 1) {
    const offset = row * inspected.local.columns;
    const difference = changedCellsBetween(inspected.local, merged, offset, inspected.local.columns);
    if (!difference.count) continue;
    changedCells += difference.count;
    changedRows.push({row, changedCells: difference.count, ranges: difference.ranges});
  }
  return {source, columns: merged.columns, rows: merged.rows, sameStructure: true,
    changedCells, changedRows, selectedRows, automaticallyImportedRows, skippedLockedRows,
    returnedConflictRows: choices, keptLocalConflictRows: inspected.conflictRows.filter(row => !choices.includes(row)),
    baseToLocal: inspected.counts.localOnly, baseToReturned: inspected.counts.returnedOnly,
    converged: inspected.counts.converged, conflicts: inspected.counts.conflict,
    limit: floatLimit};
}

function changedCellsBetween(left, right, offset, columns) {
  let count = 0;
  const ranges = [];
  for (let column = 0; column < columns; column += 1) {
    if (left.cells[offset + column] === right.cells[offset + column]) continue;
    count += 1;
    const last = ranges.at(-1);
    if (last?.end === column - 1) last.end = column;
    else ranges.push({start: column, end: column});
  }
  return {count, ranges};
}
