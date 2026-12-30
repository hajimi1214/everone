import {replaceLiftplan, replaceTreadling, parseWholeWif, readWholeWifSections} from './whole-wif.mjs';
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

function actionDifference(base, branch) {
  const baseSet = new Set(base);
  const branchSet = new Set(branch);
  return [...new Set([...base, ...branch])].filter(action => baseSet.has(action) !== branchSet.has(action)).sort((a, b) => a - b);
}

function composeActionRow(base, local, returned, row) {
  const actionName = base.mode === 'liftplan' ? 'liftplan' : 'treadling';
  const baseActions = base[actionName][row];
  const localChanges = actionDifference(baseActions, local[actionName][row]);
  const returnedChanges = actionDifference(baseActions, returned[actionName][row]);
  if (localChanges.some(action => returnedChanges.includes(action))) return null;
  const actions = new Set(baseActions);
  for (const action of [...localChanges, ...returnedChanges]) {
    if (actions.has(action)) actions.delete(action);
    else actions.add(action);
  }
  const orderedActions = [...actions].sort((a, b) => a - b);
  const offset = row * base.columns;
  const cells = [];
  for (let column = 0; column < base.columns; column += 1) {
    const baseCell = base.cells[offset + column];
    const localCell = local.cells[offset + column];
    const returnedCell = returned.cells[offset + column];
    if (localCell !== baseCell && returnedCell !== baseCell && localCell !== returnedCell) return null;
    cells.push(localCell === baseCell ? returnedCell : localCell);
  }
  const shafts = base.mode === 'liftplan' ? orderedActions
    : [...new Set(orderedActions.flatMap(treadle => base.tieup[treadle - 1]))].sort((a, b) => a - b);
  const cellsFromActions = base.threading.map(threaded => {
    const ends = Array.isArray(threaded) ? threaded : [threaded];
    const raised = ends.some(shaft => shafts.includes(shaft));
    return Number(base.risingShed ? raised : !raised);
  });
  if (cells.some((cell, column) => cell !== cellsFromActions[column])) return null;
  return {actions: orderedActions, cells};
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

function sourceSectionChanges(baseWif, localWif, returnedWif) {
  const actionSections = new Set(['TREADLING', 'LIFTPLAN']);
  const readSections = source => {
    const document = readWholeWifSections(source);
    return new Map([['FILE PREFIX', document.prefix], ...document.sections
      .filter(section => !actionSections.has(section.name)).map(section => [section.name, section.raw])]);
  };
  const base = readSections(baseWif);
  const local = readSections(localWif);
  const returned = readSections(returnedWif);
  const names = [...new Set([...base.keys(), ...local.keys(), ...returned.keys()])].sort();
  const changes = {localOnly: [], returnedOnly: [], converged: [], divergent: []};
  for (const name of names) {
    const baseText = base.get(name);
    const localText = local.get(name);
    const returnedText = returned.get(name);
    const localChanged = localText !== baseText;
    const returnedChanged = returnedText !== baseText;
    if (!localChanged && !returnedChanged) continue;
    const kind = !returnedChanged ? 'localOnly' : !localChanged ? 'returnedOnly'
      : localText === returnedText ? 'converged' : 'divergent';
    changes[kind].push(name);
  }
  return changes;
}

const nonMergeableSections = new Set(['FILE PREFIX', 'WEAVING', 'THREADING', 'TIEUP', 'TREADLING', 'LIFTPLAN']);

function applyReturnedSections(localWif, returnedWif, selectedNames) {
  if (!selectedNames.length) return localWif;
  const localDocument = readWholeWifSections(localWif);
  const returnedDocument = readWholeWifSections(returnedWif);
  const localSections = new Map(localDocument.sections.map(section => [section.name, section.raw]));
  const returnedSections = new Map(returnedDocument.sections.map(section => [section.name, section.raw]));
  const selected = new Set(selectedNames);
  const chunks = [];
  for (const section of localDocument.sections) {
    if (!selected.has(section.name)) chunks.push(section.raw);
    else if (returnedSections.has(section.name)) chunks.push(returnedSections.get(section.name));
  }
  const additions = returnedDocument.sections.filter(section => selected.has(section.name) && !localSections.has(section.name));
  const separator = /\r\n/u.test(localWif) ? '\r\n' : /\r/u.test(localWif) ? '\r' : '\n';
  let body = chunks.reduce((joined, chunk) => joined + (joined && !/[\r\n]$/u.test(joined) ? separator : '') + chunk, '');
  for (const section of additions) {
    if (body && !/[\r\n]$/u.test(body)) body += separator;
    body += section.raw;
  }
  return localDocument.prefix + body;
}

function inspect(baseWif, localWif, returnedWif, {composeIndependentActions = true} = {}) {
  const base = parseWholeWif(baseWif);
  const local = parseWholeWif(localWif);
  const returned = parseWholeWif(returnedWif);
  sameLineage(base, local, returned);
  const rows = [];
  const counts = {unchanged: 0, localOnly: 0, returnedOnly: 0, converged: 0, conflict: 0,
    ...(composeIndependentActions ? {composed: 0} : {})};
  const composedRows = [];
  for (let row = 0; row < base.rows; row += 1) {
    const offset = row * base.columns;
    const changedFromBase = !sameBranchRow(base, local, row);
    const returnedFromBase = !sameBranchRow(base, returned, row);
    let kind;
    let composition = null;
    if (!changedFromBase && !returnedFromBase) kind = 'unchanged';
    else if (changedFromBase && !returnedFromBase) kind = 'local-only';
    else if (!changedFromBase && returnedFromBase) kind = 'returned-only';
    else if (sameBranchRow(local, returned, row)) kind = 'converged';
    else if (composeIndependentActions && (composition = composeActionRow(base, local, returned, row))) kind = 'composed';
    else kind = 'conflict';
    counts[{unchanged: 'unchanged', 'local-only': 'localOnly', 'returned-only': 'returnedOnly',
      converged: 'converged', conflict: 'conflict', composed: 'composed'}[kind]] += 1;
    if (kind === 'composed') composedRows.push({row, ...composition});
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
      ...(kind === 'composed' ? {composedActions: composition.actions} : {}),
      baseActions: actionRow(base, row), localActions: actionRow(local, row), returnedActions: actionRow(returned, row)});
  }
  const sectionChanges = sourceSectionChanges(baseWif, localWif, returnedWif);
  return {base, local, returned, counts, rows, sourceSectionChanges: sectionChanges,
    automaticallyImportedRows: rows.filter(entry => entry.kind === 'returned-only').map(entry => entry.row),
    composedRows,
    automaticallyComposedRows: composedRows.map(entry => entry.row),
    selectableReturnedSections: [...new Set([...sectionChanges.returnedOnly, ...sectionChanges.divergent])]
      .filter(name => !nonMergeableSections.has(name)).sort(),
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

export function reviewThreeWayWifHandoff(baseWif, localWif, returnedWif, options) {
  const result = inspect(baseWif, localWif, returnedWif, options);
  return {columns: result.base.columns, rows: result.base.rows, counts: result.counts,
    entries: result.rows, automaticallyImportedRows: result.automaticallyImportedRows,
    automaticallyComposedRows: result.automaticallyComposedRows,
    sourceSectionChanges: result.sourceSectionChanges,
    selectableReturnedSections: result.selectableReturnedSections,
    conflictRows: result.conflictRows,
    claims: ['Rows compare both action selections and binary drawdowns against one explicit common base. Equal dimensions alone are not used to align revisions.',
      'A conflict is a pick changed differently in its recorded actions or drawdown by both branches; changes producing the same actions and row are converged.',
      'Independent action-selector differences are composed only when disjoint and when their recomputed drawdown exactly matches the per-cell three-way result.',
      'The review does not infer insertions, deletions, rotations, translations, shaft remaps, or authorship.']};
}

export function mergeThreeWayWifHandoff({baseWif, localWif, returnedWif, returnedConflictRows = [],
  lockedPicks = [], protectedRegions = [], returnedSections = [], floatLimit = 3, composeIndependentActions = true}) {
  if (!Number.isSafeInteger(floatLimit) || floatLimit < 1 || floatLimit > 64) {
    throw new RangeError('浮长上限须为 1–64 格。');
  }
  const inspected = inspect(baseWif, localWif, returnedWif, {composeIndependentActions});
  const choices = readChoices(returnedConflictRows, inspected.conflictRows);
  if (!Array.isArray(returnedSections) || returnedSections.length > inspected.selectableReturnedSections.length
    || Reflect.ownKeys(returnedSections).length !== returnedSections.length + 1
    || returnedSections.some((name, index) => typeof name !== 'string' || !Object.hasOwn(returnedSections, index)
      || !inspected.selectableReturnedSections.includes(name))
    || new Set(returnedSections).size !== returnedSections.length) {
    throw new RangeError('采用的非动作 WIF 节只能是不重复、实际发生变化且允许单独替换的回导节名。');
  }
  const selectedReturnedSections = [...returnedSections].sort();
  const locks = readLockedPicks(lockedPicks, inspected.base.rows);
  const skippedLockedRows = [...inspected.automaticallyImportedRows, ...inspected.automaticallyComposedRows]
    .filter(row => locks.has(row));
  const automaticallyImportedRows = inspected.automaticallyImportedRows.filter(row => !locks.has(row));
  const automaticallyComposedRows = inspected.automaticallyComposedRows.filter(row => !locks.has(row));
  const selectedRows = [...automaticallyImportedRows, ...choices].sort((left, right) => left - right);
  const composedActions = new Map(inspected.composedRows.filter(entry => automaticallyComposedRows.includes(entry.row))
    .map(entry => [entry.row, entry.actions]));
  const locked = selectedRows.find(row => locks.has(row));
  if (locked !== undefined) throw new RangeError('合并会改动已保护的第 ' + (locked + 1) + ' 梭；未生成候选。');
  let source = applyReturnedSections(localWif, returnedWif, selectedReturnedSections);
  if (selectedRows.length || automaticallyComposedRows.length) {
    const returnedActions = inspected.base.mode === 'liftplan' ? inspected.returned.liftplan : inspected.returned.treadling;
    const currentActions = inspected.local.mode === 'liftplan' ? inspected.local.liftplan : inspected.local.treadling;
    const selected = new Set(selectedRows);
    const actions = currentActions.map((action, row) => [...(composedActions.get(row)
      ?? (selected.has(row) ? returnedActions[row] : action))]);
    source = inspected.base.mode === 'liftplan'
      ? replaceLiftplan(source, actions) : replaceTreadling(source, actions);
  }
  const merged = parseWholeWif(source);
  if (!sameStructure(inspected.base, merged)) throw new Error('合并后 WIF 的共同结构发生变化。');
  for (let row = 0; row < inspected.base.rows; row += 1) {
    const offset = row * inspected.base.columns;
    const composition = inspected.composedRows.find(entry => entry.row === row && automaticallyComposedRows.includes(row));
    const expected = selectedRows.includes(row) ? inspected.returned : inspected.local;
    const composedMatches = composition && composition.cells.every((cell, column) => merged.cells[offset + column] === cell)
      && sameRows([merged[inspected.base.mode === 'liftplan' ? 'liftplan' : 'treadling'][row]], [composition.actions]);
    if (composition ? !composedMatches
      : !equalRow(merged, expected, offset, inspected.base.columns) || !sameActionRow(merged, expected, row)) {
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
    automaticallyComposedRows, selectedReturnedSections,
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
