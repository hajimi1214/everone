import {replaceLiftplan, replaceTreadling, replacePickSequence, parseWholeWif, readWholeWifSections,
  isPrivateWifSectionName} from './whole-wif.mjs';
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

function sameStructureExceptTieup(left, right) {
  return left.columns === right.columns && left.mode === right.mode && left.shafts === right.shafts
    && left.treadles === right.treadles && left.risingShed === right.risingShed
    && sameRows(left.threading, right.threading);
}

function sameCoreStructure(left, right) {
  return sameStructureExceptTieup(left, right) && sameRows(left.tieup ?? [], right.tieup ?? []);
}

function normalizeReturnedTreadles(base, returned, requestedTreadleMap) {
  if (base.rows !== returned.rows || !base.treadling || !returned.treadling
    || !sameStructureExceptTieup(base, returned) || sameCoreStructure(base, returned) && requestedTreadleMap === undefined) return null;
  const signature = shafts => [...shafts].sort((first, second) => first - second).join(',');
  const baseSignatures = base.tieup.map(signature);
  const returnedSignatures = returned.tieup.map(signature);
  const sortedBaseSignatures = [...baseSignatures].sort();
  if ([...returnedSignatures].sort().some((key, index) => key !== sortedBaseSignatures[index])) return null;
  const localBySignature = new Map();
  baseSignatures.forEach((key, index) => {
    if (!localBySignature.has(key)) localBySignature.set(key, []);
    localBySignature.get(key).push(index + 1);
  });
  const treadleMappingChoices = returnedSignatures.map(key => localBySignature.get(key));
  const ambiguous = treadleMappingChoices.some(choices => choices.length !== 1);
  if (requestedTreadleMap === undefined && ambiguous) {
    return {mappingRequired: true, treadleMappingChoices,
      uniqueMap: treadleMappingChoices.map(choices => choices.length === 1 ? choices[0] : null)};
  }
  let returnedTreadleMap;
  if (requestedTreadleMap === undefined) returnedTreadleMap = treadleMappingChoices.map(choices => choices[0]);
  else {
    if (!Array.isArray(requestedTreadleMap) || Object.getPrototypeOf(requestedTreadleMap) !== Array.prototype
      || requestedTreadleMap.length !== returned.treadles || Reflect.ownKeys(requestedTreadleMap).length !== returned.treadles + 1) {
      throw new RangeError('回导踏板对号须为每个 WIF 踏板各填一个本机编号。');
    }
    returnedTreadleMap = Array.from({length: returned.treadles}, (_unused, index) => {
      const field = Object.getOwnPropertyDescriptor(requestedTreadleMap, String(index));
      if (!field?.enumerable || !Object.hasOwn(field, 'value') || !Number.isSafeInteger(field.value)
        || !treadleMappingChoices[index].includes(field.value)) {
        throw new RangeError('回导踏板对号须完整，且每对踏板的受动综集合必须完全一致。');
      }
      return field.value;
    });
    if (new Set(returnedTreadleMap).size !== returned.treadles) {
      throw new RangeError('回导踏板对号必须让每块本机踏板恰好对应一次。');
    }
  }
  const treadling = returned.treadling.map(pick => pick.map(treadle => returnedTreadleMap[treadle - 1]).sort((a, b) => a - b));
  const recomputed = treadling.map(pick => [...new Set(pick.flatMap(treadle => base.tieup[treadle - 1]))]);
  if (!sameRows(recomputed, returned.effectiveLiftplan)) throw new Error('重新对号未逐梭复现 CAD 受动综片，未生成候选。');
  return {returned: {...returned, treadling, tieup: base.tieup}, returnedTreadleMap,
    explicitTreadleMap: requestedTreadleMap !== undefined};
}

function equalRow(left, right, offset, columns) {
  for (let column = 0; column < columns; column += 1) {
    if (left.cells[offset + column] !== right.cells[offset + column]) return false;
  }
  return true;
}

function sameActionRow(left, right, row, rightRow = row) {
  const sameDirection = (first, second) => first === null || second === null ? first === second
    : sameRows([first[row]], [second[rightRow]]);
  return sameDirection(left.treadling, right.treadling) && sameDirection(left.liftplan, right.liftplan);
}

function equalRowsAt(left, right, leftRow, rightRow, columns) {
  for (let column = 0; column < columns; column += 1) {
    if (left.cells[leftRow * left.columns + column] !== right.cells[rightRow * right.columns + column]) return false;
  }
  return true;
}

function sameBranchRow(left, right, row, rightRow = row) {
  return equalRowsAt(left, right, row, rightRow, left.columns) && sameActionRow(left, right, row, rightRow);
}

function actionDifference(base, branch) {
  const baseSet = new Set(base);
  const branchSet = new Set(branch);
  return [...new Set([...base, ...branch])].filter(action => baseSet.has(action) !== branchSet.has(action)).sort((a, b) => a - b);
}

function composeActionRow(base, local, returned, row, returnedRow = row) {
  const actionName = base.mode === 'liftplan' ? 'liftplan' : 'treadling';
  const baseActions = base[actionName][row];
  const localChanges = actionDifference(baseActions, local[actionName][row]);
  const returnedChanges = actionDifference(baseActions, returned[actionName][returnedRow]);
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
    const returnedCell = returned.cells[returnedRow * base.columns + column];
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

function withoutRow(model, excludedRow) {
  const rows = model.rows - 1;
  const copyRows = values => values === null ? null : values.filter((_value, index) => index !== excludedRow).map(value => [...value]);
  const cells = new Array(model.columns * rows);
  for (let row = 0; row < model.rows; row += 1) {
    if (row === excludedRow) continue;
    for (let column = 0; column < model.columns; column += 1) {
      const targetRow = row - Number(row > excludedRow);
      cells[targetRow * model.columns + column] = model.cells[row * model.columns + column];
    }
  }
  return {...model, rows, cells, treadling: copyRows(model.treadling), liftplan: copyRows(model.liftplan),
    effectiveLiftplan: copyRows(model.effectiveLiftplan)};
}

function validateInsertionIndex(rows, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index > rows) throw new RangeError('插入梭位置须在 1–' + (rows + 1) + ' 之间。');
}

function rejectPerPickWeftMetadata(sources) {
  const rowSections = new Set(['TEXT', 'WEFT COLORS', 'WEFT SYMBOLS', 'WEFT SPACING', 'WEFT SPACING ZOOM', 'WEFT THICKNESS', 'WEFT THICKNESS ZOOM']);
  for (const source of sources) {
    for (const section of readWholeWifSections(source).sections) {
      if (!rowSections.has(section.name)) continue;
      const lines = section.raw.split(/\r\n|\r|\n/u).slice(1);
      if (lines.some(line => line.trim() && !line.trimStart().startsWith(';'))) {
        throw new RangeError('梭序变动会改变 [' + section.name + '] 的逐梭编号；当前首版不迁移这类行级数据。');
      }
    }
  }
}

function rejectAnnotatedActionRows(sources) {
  for (const source of sources) {
    for (const section of readWholeWifSections(source).sections) {
      if (!['TREADLING', 'LIFTPLAN'].includes(section.name)) continue;
      const lines = section.raw.split(/\r\n|\r|\n/u).slice(1);
      if (lines.some(line => line.trim() && !/^\s*\d+\s*=\s*[^;\r\n]*\s*$/u.test(line))) {
        throw new RangeError('梭序变动会重排 [' + section.name + '] 行；带注释或非标准动作行的分支不自动合并。');
      }
    }
  }
}

export function suggestReturnedPickInsertions(baseWif, returnedWif) {
  const base = parseWholeWif(baseWif);
  const returned = parseWholeWif(returnedWif);
  if (!sameCoreStructure(base, returned) || returned.rows !== base.rows + 1) {
    throw new RangeError('只建议单份 CAD 回导稿恰多一梭、且穿综／系综／动作表示与升沉方向一致的插入位置。');
  }
  const identities = new Map();
  let nextIdentity = 0;
  const rowIdentities = model => Array.from({length: model.rows}, (_unused, row) => {
    const actions = JSON.stringify([model.treadling?.[row] ?? null, model.liftplan?.[row] ?? null]);
    const offset = row * model.columns;
    const cells = Array.from(model.cells.slice(offset, offset + model.columns)).join('');
    const signature = actions + '|' + cells;
    if (!identities.has(signature)) identities.set(signature, nextIdentity++);
    return identities.get(signature);
  });
  const baseRows = rowIdentities(base);
  const returnedRows = rowIdentities(returned);
  const candidates = Array.from({length: returned.rows}, (_unused, index) => {
    let matchedRows = 0;
    for (let row = 0; row < base.rows; row += 1) {
      if (baseRows[row] === returnedRows[row + Number(row >= index)]) matchedRows += 1;
    }
    return {returnedInsertedPick: index + 1, exactAnchorRows: matchedRows};
  });
  const best = Math.max(...candidates.map(candidate => candidate.exactAnchorRows));
  return {columns: base.columns, baseRows: base.rows, returnedRows: returned.rows, bestExactAnchorRows: best,
    candidates: candidates.map(candidate => ({...candidate, best: candidate.exactAnchorRows === best}))};
}

export function suggestReturnedPickDeletions(baseWif, returnedWif) {
  const base = parseWholeWif(baseWif);
  const returned = parseWholeWif(returnedWif);
  if (!sameCoreStructure(base, returned) || returned.rows !== base.rows - 1) {
    throw new RangeError('只建议单份 CAD 回导稿恰少一梭、且穿综／系综／动作表示与升沉方向一致的删除位置。');
  }
  const identities = new Map();
  let nextIdentity = 0;
  const rowIdentities = model => Array.from({length: model.rows}, (_unused, row) => {
    const actions = JSON.stringify([model.treadling?.[row] ?? null, model.liftplan?.[row] ?? null]);
    const offset = row * model.columns;
    const cells = Array.from(model.cells.slice(offset, offset + model.columns)).join('');
    const signature = actions + '|' + cells;
    if (!identities.has(signature)) identities.set(signature, nextIdentity++);
    return identities.get(signature);
  });
  const baseRows = rowIdentities(base);
  const returnedRows = rowIdentities(returned);
  const candidates = Array.from({length: base.rows}, (_unused, index) => {
    let matchedRows = 0;
    for (let row = 0; row < returned.rows; row += 1) {
      if (returnedRows[row] === baseRows[row + Number(row >= index)]) matchedRows += 1;
    }
    return {baseDeletedPick: index + 1, exactAnchorRows: matchedRows};
  });
  const best = Math.max(...candidates.map(candidate => candidate.exactAnchorRows));
  return {columns: base.columns, baseRows: base.rows, returnedRows: returned.rows, bestExactAnchorRows: best,
    candidates: candidates.map(candidate => ({...candidate, best: candidate.exactAnchorRows === best}))};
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

function inspect(baseWif, localWif, returnedWif, {composeIndependentActions = true,
  returnedInsertionIndex = null, returnedDeletionIndex = null, allowReturnedTreadleNormalization = true,
  returnedTreadleMap} = {}) {
  let base = parseWholeWif(baseWif);
  let local = parseWholeWif(localWif);
  const rawLocal = local;
  const rawReturned = parseWholeWif(returnedWif);
  if (base.rows !== local.rows || !sameCoreStructure(base, local)) {
    throw new RangeError('本机分支与共同基线的尺寸、综片／踏板数、穿综、系综、动作表示或升沉方向不同；不能按梭合并。');
  }
  if (returnedTreadleMap !== undefined && (!allowReturnedTreadleNormalization || base.rows !== rawReturned.rows
    || returnedInsertionIndex !== null || returnedDeletionIndex !== null)) {
    throw new RangeError('踏板对号只用于没有增删梭的三方合并，不能与梭序对齐同时使用。');
  }
  let returned = rawReturned;
  if (base.rows + 1 === rawReturned.rows) {
    if ([base, local, rawReturned].some(model => model.privateSections.length)) {
      throw new RangeError('梭序变动会移动不透明私有 WIF 节；必须先在来源软件中核对其逐梭语义。');
    }
    rejectPerPickWeftMetadata([baseWif, localWif, returnedWif]);
    rejectAnnotatedActionRows([baseWif, localWif, returnedWif]);
    if (returnedInsertionIndex === null) return {alignmentRequired: suggestReturnedPickInsertions(baseWif, returnedWif)};
    validateInsertionIndex(base.rows, returnedInsertionIndex);
    returned = withoutRow(rawReturned, returnedInsertionIndex);
  } else if (returnedInsertionIndex !== null) {
    throw new RangeError('梭序插入映射只适用于 CAD 回导稿恰好多一梭的情况。');
  }
  if (base.rows - 1 === rawReturned.rows) {
    if ([base, local, rawReturned].some(model => model.privateSections.length)) {
      throw new RangeError('梭序变动会移动不透明私有 WIF 节；必须先在来源软件中核对其逐梭语义。');
    }
    rejectPerPickWeftMetadata([baseWif, localWif, returnedWif]);
    rejectAnnotatedActionRows([baseWif, localWif, returnedWif]);
    if (returnedDeletionIndex === null) return {alignmentRequired: suggestReturnedPickDeletions(baseWif, returnedWif)};
    validateInsertionIndex(base.rows - 1, returnedDeletionIndex);
    const baseRow = base.cells.slice(returnedDeletionIndex * base.columns,
      (returnedDeletionIndex + 1) * base.columns);
    const localRow = local.cells.slice(returnedDeletionIndex * local.columns,
      (returnedDeletionIndex + 1) * local.columns);
    if (!sameBranchRow(base, local, returnedDeletionIndex)
      || baseRow.some((cell, column) => cell !== localRow[column])) {
      throw new RangeError('CAD 删除的第 ' + (returnedDeletionIndex + 1) + ' 梭已被本机分支修改；首版不自动裁决删除与本机修改冲突。');
    }
    base = withoutRow(base, returnedDeletionIndex);
    local = withoutRow(local, returnedDeletionIndex);
    returned = rawReturned;
  } else if (returnedDeletionIndex !== null) {
    throw new RangeError('梭序删除映射只适用于 CAD 回导稿恰少一梭的情况。');
  }
  const normalized = allowReturnedTreadleNormalization && returnedInsertionIndex === null && returnedDeletionIndex === null
    ? normalizeReturnedTreadles(base, returned, returnedTreadleMap) : null;
  if (returnedTreadleMap !== undefined && !normalized) {
    throw new RangeError('这三份 WIF 的系综、编织结构或动作表示不能按给定踏板映射对齐。');
  }
  if (normalized?.mappingRequired) return {base, local, rawReturned, rawLocal, treadleMappingRequired: true,
    treadleMappingChoices: normalized.treadleMappingChoices, uniqueTreadleMap: normalized.uniqueMap};
  if (normalized) returned = normalized.returned;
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
    rawReturned, rawLocal, returnedInsertionIndex, returnedDeletionIndex,
    ...(normalized ? {returnedTreadleMap: normalized.returnedTreadleMap,
      explicitTreadleMap: normalized.explicitTreadleMap} : {}),
    automaticallyImportedRows: rows.filter(entry => entry.kind === 'returned-only').map(entry => entry.row),
    composedRows,
    automaticallyComposedRows: composedRows.map(entry => entry.row),
    selectableReturnedSections: [...new Set([...sectionChanges.returnedOnly, ...sectionChanges.divergent])]
      .filter(name => !nonMergeableSections.has(name)
        && (!normalized || !isPrivateWifSectionName(name))
        && (returnedInsertionIndex === null && returnedDeletionIndex === null || !['TEXT', 'WEFT', 'WEFT COLORS', 'WEFT SYMBOLS', 'WEFT SPACING',
          'WEFT SPACING ZOOM', 'WEFT THICKNESS', 'WEFT THICKNESS ZOOM'].includes(name))).sort(),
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
  if (result.treadleMappingRequired) return {status: 'treadle-mapping-required', columns: result.base.columns, rows: result.base.rows,
    returnedRows: result.rawReturned.rows, treadleMappingChoices: result.treadleMappingChoices,
    uniqueTreadleMap: result.uniqueTreadleMap,
    claims: ['Some treadles have identical full tie-up shaft sets; their IDs cannot be inferred from the tie-up alone.',
      'Select one bijective returned-to-local ID mapping from the exact shaft-set matches before any picks can be compared.']};
  if (result.alignmentRequired) return {status: 'alignment-required', columns: result.alignmentRequired.columns,
    rows: result.alignmentRequired.baseRows, returnedRows: result.alignmentRequired.returnedRows,
    alignmentCandidates: result.alignmentRequired.candidates,
    alignmentKind: Object.hasOwn(result.alignmentRequired.candidates[0] ?? {}, 'baseDeletedPick') ? 'deletion' : 'insertion',
    claims: ['Candidate anchor counts compare exact action selections and binary rows only.',
      Object.hasOwn(result.alignmentRequired.candidates[0] ?? {}, 'baseDeletedPick')
        ? 'Deletion position is never chosen automatically; the operator must confirm the base pick deleted in the returned WIF.'
        : 'Insertion position is never chosen automatically; the operator must confirm the returned pick that was inserted.']};
  return {columns: result.base.columns, rows: result.base.rows, counts: result.counts,
    returnedRows: result.rawReturned.rows,
    ...(result.returnedTreadleMap ? {returnedTreadleMap: result.returnedTreadleMap} : {}),
    ...(result.explicitTreadleMap ? {explicitTreadleMap: true} : {}),
    ...(result.returnedInsertionIndex === null ? {} : {returnedInsertedPick: result.returnedInsertionIndex + 1}),
    ...(result.returnedDeletionIndex === null ? {} : {returnedDeletedPick: result.returnedDeletionIndex + 1}),
    ...(result.returnedInsertionIndex === null ? {} : {insertedPick: {returnedPick: result.returnedInsertionIndex + 1,
      mode: result.rawReturned.mode,
      actions: [...(result.rawReturned.mode === 'liftplan' ? result.rawReturned.liftplan[result.returnedInsertionIndex]
        : result.rawReturned.treadling[result.returnedInsertionIndex])],
      raisedCrossings: Array.from(result.rawReturned.cells.slice(result.returnedInsertionIndex * result.base.columns,
        (result.returnedInsertionIndex + 1) * result.base.columns)).reduce((sum, cell) => sum + cell, 0)}}),
    entries: result.rows, automaticallyImportedRows: result.automaticallyImportedRows,
    automaticallyComposedRows: result.automaticallyComposedRows,
    sourceSectionChanges: result.sourceSectionChanges,
    selectableReturnedSections: result.selectableReturnedSections,
    conflictRows: result.conflictRows,
    claims: ['Rows compare both action selections and binary drawdowns against one explicit common base. Equal dimensions alone are not used to align revisions.',
      'A conflict is a pick changed differently in its recorded actions or drawdown by both branches; changes producing the same actions and row are converged.',
      'Independent action-selector differences are composed only when disjoint and when their recomputed drawdown exactly matches the per-cell three-way result.',
      ...(result.returnedTreadleMap ? [result.explicitTreadleMap
        ? 'CAD treadle IDs follow the operator-confirmed map, checked for bijection and exact tie-up shaft sets; this does not establish historical treadle identity.'
        : 'CAD treadle identifiers were normalized to local identifiers by unique exact tie-up shaft sets; each returned pick preserves its complete affected-shaft set.'] : []),
      ...(result.returnedInsertionIndex === null ? ['The review does not infer insertions, deletions, rotations, translations, shaft remaps, or authorship.']
        : ['One manually identified inserted returned pick is retained; the selected mapping is an operator assertion, not an inferred row identity.']),
    ]};
}

export function mergeThreeWayWifHandoff({baseWif, localWif, returnedWif, returnedConflictRows = [],
  lockedPicks = [], protectedRegions = [], returnedSections = [], floatLimit = 3, composeIndependentActions = true,
  returnedInsertionIndex = null, returnedDeletionIndex = null, allowReturnedTreadleNormalization = true,
  returnedTreadleMap}) {
  if (!Number.isSafeInteger(floatLimit) || floatLimit < 1 || floatLimit > 64) {
    throw new RangeError('浮长上限须为 1–64 格。');
  }
  const inspected = inspect(baseWif, localWif, returnedWif,
    {composeIndependentActions, returnedInsertionIndex, returnedDeletionIndex, allowReturnedTreadleNormalization, returnedTreadleMap});
  if (inspected.treadleMappingRequired) {
    throw new RangeError('CAD 踏板系综存在重复组；请先逐项指定回导到本机的踏板编号。');
  }
  if (inspected.alignmentRequired) throw new RangeError(inspected.alignmentRequired.candidates[0]?.baseDeletedPick === undefined
    ? 'CAD 回导稿多一梭；请先逐条指定返回稿中新插入的梭号，再复核共同基线。'
    : 'CAD 回导稿少一梭；请先逐条指定被删除的基线梭号，再复核共同基线。');
  const choices = readChoices(returnedConflictRows, inspected.conflictRows);
  if (!Array.isArray(returnedSections) || returnedSections.length > inspected.selectableReturnedSections.length
    || Reflect.ownKeys(returnedSections).length !== returnedSections.length + 1
    || returnedSections.some((name, index) => typeof name !== 'string' || !Object.hasOwn(returnedSections, index)
      || !inspected.selectableReturnedSections.includes(name))
    || new Set(returnedSections).size !== returnedSections.length) {
    throw new RangeError('采用的非动作 WIF 节只能是不重复、实际发生变化且允许单独替换的回导节名。');
  }
  const selectedReturnedSections = [...returnedSections].sort();
  if (inspected.returnedDeletionIndex !== null && lockedPicks.includes(inspected.returnedDeletionIndex)) {
    throw new RangeError('CAD 删除的第 ' + (inspected.returnedDeletionIndex + 1) + ' 梭受本机保护；未生成候选。');
  }
  const alignedLockedPicks = inspected.returnedDeletionIndex === null ? lockedPicks
    : lockedPicks.filter(row => row !== inspected.returnedDeletionIndex)
      .map(row => row > inspected.returnedDeletionIndex ? row - 1 : row);
  const locks = readLockedPicks(alignedLockedPicks, inspected.base.rows);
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
  if (inspected.returnedInsertionIndex !== null) {
    const returnedActions = inspected.base.mode === 'liftplan' ? inspected.returned.liftplan : inspected.returned.treadling;
    const insertedActions = inspected.base.mode === 'liftplan' ? inspected.rawReturned.liftplan : inspected.rawReturned.treadling;
    const currentActions = inspected.base.mode === 'liftplan' ? inspected.local.liftplan : inspected.local.treadling;
    const selected = new Set(selectedRows);
    const actions = [];
    for (let row = 0; row < currentActions.length; row += 1) {
      if (row === inspected.returnedInsertionIndex) actions.push([...insertedActions[row]]);
      actions.push([...(composedActions.get(row) ?? (selected.has(row) ? returnedActions[row] : currentActions[row]))]);
    }
    if (inspected.returnedInsertionIndex === currentActions.length) actions.push([...insertedActions.at(-1)]);
    source = replacePickSequence(source, actions);
  }
  if (inspected.returnedInsertionIndex === null && inspected.returnedDeletionIndex === null
    && (selectedRows.length || automaticallyComposedRows.length)) {
    const returnedActions = inspected.base.mode === 'liftplan' ? inspected.returned.liftplan : inspected.returned.treadling;
    const currentActions = inspected.local.mode === 'liftplan' ? inspected.local.liftplan : inspected.local.treadling;
    const selected = new Set(selectedRows);
    const actions = currentActions.map((action, row) => [...(composedActions.get(row)
      ?? (selected.has(row) ? returnedActions[row] : action))]);
    source = inspected.base.mode === 'liftplan'
      ? replaceLiftplan(source, actions) : replaceTreadling(source, actions);
  }
  if (inspected.returnedDeletionIndex !== null) {
    const returnedActions = inspected.base.mode === 'liftplan' ? inspected.returned.liftplan : inspected.returned.treadling;
    const currentActions = inspected.local.mode === 'liftplan' ? inspected.local.liftplan : inspected.local.treadling;
    const selected = new Set(selectedRows);
    const actions = currentActions.map((action, row) => [...(composedActions.get(row)
      ?? (selected.has(row) ? returnedActions[row] : action))]);
    source = replacePickSequence(source, actions);
  }
  const merged = parseWholeWif(source);
  const expectedRows = inspected.base.rows + Number(inspected.returnedInsertionIndex !== null);
  if (!sameCoreStructure(inspected.base, merged) || merged.rows !== expectedRows) throw new Error('合并后 WIF 的共同结构或梭数发生变化。');
  for (let row = 0; row < inspected.base.rows; row += 1) {
    const outputRow = row + Number(inspected.returnedInsertionIndex !== null && row >= inspected.returnedInsertionIndex);
    const composition = inspected.composedRows.find(entry => entry.row === row && automaticallyComposedRows.includes(row));
    const expected = selectedRows.includes(row) ? inspected.returned : inspected.local;
    const composedMatches = composition && composition.cells.every((cell, column) => merged.cells[outputRow * inspected.base.columns + column] === cell)
      && sameRows([merged[inspected.base.mode === 'liftplan' ? 'liftplan' : 'treadling'][outputRow]], [composition.actions]);
    if (composition ? !composedMatches
      : !equalRowsAt(merged, expected, outputRow, row, inspected.base.columns)
        || !sameActionRow(merged, expected, outputRow, row)) {
      throw new Error('合并后第 ' + (row + 1) + ' 梭未复现选定分支的交点。');
    }
  }
  if (inspected.returnedInsertionIndex !== null
    && !sameBranchRow(merged, inspected.rawReturned, inspected.returnedInsertionIndex, inspected.returnedInsertionIndex)) {
    throw new Error('CAD 插入梭未按原动作与交点保留。');
  }
  const regions = validateProtectedRegions(protectedRegions, inspected.local.columns,
    inspected.returnedDeletionIndex === null ? inspected.local.rows : inspected.rawLocal.rows);
  if (inspected.returnedDeletionIndex !== null && regions.some(region => inspected.returnedDeletionIndex >= region.startRow
    && inspected.returnedDeletionIndex <= region.endRow)) throw new RangeError('CAD 删除梭落在保护花块内；必须先重新审视保护范围。');
  const alignedRegions = inspected.returnedDeletionIndex === null ? regions : regions.map(region => ({...region,
    startRow: region.startRow - Number(region.startRow > inspected.returnedDeletionIndex),
    endRow: region.endRow - Number(region.endRow > inspected.returnedDeletionIndex)}));
  const alignedMerged = inspected.returnedInsertionIndex === null ? merged : withoutRow(merged, inspected.returnedInsertionIndex);
  if (inspected.returnedInsertionIndex !== null && regions.some(region => inspected.returnedInsertionIndex >= region.startRow
    && inspected.returnedInsertionIndex <= region.endRow)) throw new RangeError('CAD 插入梭落在保护花块内；必须先重新审视保护范围。');
  const protectedChange = countProtectedChanges(inspected.local, alignedMerged, alignedRegions);
  if (protectedChange.count) {
    throw new RangeError('合并会改变保护花块内第 ' + (protectedChange.first.row + 1) + ' 梭、第 '
      + (protectedChange.first.column + 1) + ' 根经线；未生成候选。');
  }
  const changedRows = [];
  let changedCells = 0;
  for (let row = 0; row < inspected.local.rows; row += 1) {
    const offset = row * inspected.local.columns;
    const difference = changedCellsBetween(inspected.local, alignedMerged, offset, inspected.local.columns);
    if (!difference.count) continue;
    changedCells += difference.count;
    changedRows.push({row, changedCells: difference.count, ranges: difference.ranges});
  }
  return {source, columns: merged.columns, rows: merged.rows, baseRows: inspected.base.rows,
    ...(inspected.returnedTreadleMap ? {returnedTreadleMap: inspected.returnedTreadleMap} : {}),
    ...(inspected.explicitTreadleMap ? {explicitTreadleMap: true} : {}),
    ...(inspected.returnedInsertionIndex === null ? {} : {returnedInsertedPick: inspected.returnedInsertionIndex + 1}),
    ...(inspected.returnedDeletionIndex === null ? {} : {returnedDeletedPick: inspected.returnedDeletionIndex + 1}), sameStructure: true,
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
