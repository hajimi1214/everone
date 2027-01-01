import {MAX_SHAFTS_AND_TREADLES, WHOLE_WIF_LIMITS, parseWholeWifForSequenceRecord} from './whole-wif.mjs';

const loomKeys = new Set(['threading', 'treadling', 'tieup']);
const settingsKeys = new Set(['type', 'frames', 'treadles', 'epi', 'ppi', 'units']);
const maxTieupReferences = 16_777_216;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function savedList(value, minimum, maximum, label) {
  if (!Array.isArray(value) && !isRecord(value)) throw new TypeError(label + '没有完整保存。');
  const keys = Object.keys(value);
  if (keys.length < minimum || keys.length > maximum || (Array.isArray(value) && keys.length !== value.length)
    || keys.some((key, index) => key !== String(index))) {
    throw new TypeError(label + '的尺寸或数字索引不完整；不会补猜缺项。');
  }
  return Array.isArray(value) ? value : keys.map(key => value[key]);
}

function checkDeclaredCount(settings, name, minimum, explicitCount, label) {
  if (Object.hasOwn(settings, name) && (!Number.isSafeInteger(settings[name]) || settings[name] < minimum
    || settings[name] > explicitCount)) {
    throw new TypeError('已声明的' + label + '与完整系综矩阵不相容；不会补猜系综。');
  }
}

function oneBased(id, count, label) {
  if (!Number.isSafeInteger(id) || id < 0 || id >= count) {
    throw new TypeError(label + '没有指向明确保存的编号；不会改穿或补造动作。');
  }
  return id + 1;
}

function writeActions(name, rows) {
  return ['[' + name + ']', ...rows.map((ids, index) => (index + 1) + '=' + (ids.join(',') || '0'))];
}

function sameActions(actual, expected) {
  return actual?.length === expected.length && actual.every((ids, row) =>
    ids.length === expected[row].length && ids.every((id, index) => id === expected[row][index]));
}

export function recoverAdaCadSavedLoom(loom, settings, draft) {
  if (loom == null) return {status: 'missing', reason: '没有已保存的综踏动作。'};
  try {
    if (!isRecord(loom) || Object.keys(loom).some(key => !loomKeys.has(key))) {
      throw new TypeError('已保存的织机记录含不支持的数据。');
    }
    if (!isRecord(settings) || Object.keys(settings).some(key => !settingsKeys.has(key))
      || (settings.type !== 'frame' && settings.type !== 'direct')) {
      throw new TypeError('没有明确且受支持的综踏式或直提式织机设置。');
    }
    const {cells, nodeId, draftId, index} = draft ?? {};
    const dimension = WHOLE_WIF_LIMITS.dimension;
    const threaded = savedList(loom.threading, 1, dimension, '穿综记录');
    const treadled = savedList(loom.treadling, 1, dimension, '逐梭动作');
    const columns = draft?.columns ?? threaded.length;
    const rows = draft?.rows ?? treadled.length;
    const hasDrawdown = cells instanceof Uint8Array || Array.isArray(cells);
    const dimensionsWereDeclared = draft?.columns !== undefined || draft?.rows !== undefined;
    if (![columns, rows].every(count => Number.isSafeInteger(count) && count >= 1 && count <= dimension)
      || threaded.length !== columns || treadled.length !== rows
      || (hasDrawdown && cells.length !== columns * rows)
      || (dimensionsWereDeclared && !hasDrawdown)) {
      throw new TypeError('缺少可逐格核对的完整已保存稿格。');
    }
    const {type: kind} = settings;
    const matrix = savedList(loom.tieup, 1, MAX_SHAFTS_AND_TREADLES, '系综矩阵');
    const shafts = matrix.length;
    const slots = savedList(matrix[0], 1, MAX_SHAFTS_AND_TREADLES, '系综矩阵第 1 综').length;
    checkDeclaredCount(settings, 'frames', 0, shafts, '综片数');
    if (Object.hasOwn(settings, 'treadles') && (!Number.isSafeInteger(settings.treadles)
      || (settings.treadles !== -1 && (settings.treadles < 0 || settings.treadles > slots)))) {
      throw new TypeError('已声明的踏板数与完整系综矩阵不相容；不会补猜系综。');
    }
    if (kind === 'direct' && shafts !== slots) throw new TypeError('直提式系综不是明确的逐综一一对应。');
    const tieup = Array.from({length: slots}, () => []);
    for (const [shaft, row] of matrix.entries()) {
      const links = savedList(row, slots, slots, '系综矩阵第 ' + (shaft + 1) + ' 综');
      for (const [treadle, linked] of links.entries()) {
        if (typeof linked !== 'boolean') throw new TypeError('系综矩阵含非布尔值；不会猜测连接。');
        if (kind === 'direct' && linked !== (shaft === treadle)) {
          throw new TypeError('直提式系综不是明确的逐综一一对应。');
        }
        if (linked) tieup[treadle].push(shaft + 1);
      }
    }
    const threading = threaded.map((id, column) => oneBased(id, shafts, '第 ' + (column + 1) + ' 根经线'));
    let referenceCount = 0;
    const picks = treadled.map((rawPick, row) => {
      const label = '第 ' + (row + 1) + ' 梭动作';
      const pick = savedList(rawPick, 0, slots, label);
      if (pick.length === 1 && pick[0] === -1) return [];
      const action = pick.map(id => oneBased(id, slots, label));
      if (new Set(action).size !== action.length) throw new TypeError(label + '有重复编号。');
      if (kind === 'frame') {
        for (const id of action) referenceCount += tieup[id - 1].length;
        if (referenceCount > maxTieupReferences) throw new RangeError('系综动作超出完整重读的运算上限。');
      }
      return action;
    });
    const frame = kind === 'frame';
    const treadles = frame ? slots : 0;
    const wifThreading = threading.slice().reverse();
    const identity = [nodeId, draftId, Number.isSafeInteger(index) ? index + 1 : null].find(Number.isSafeInteger);
    const source = [
      '[WIF]', 'Version=1.1', 'Source Program=EVERDAY Lab AdaCAD saved loom'
        + (identity === undefined ? '' : ' adacad-saved-node-' + identity), '',
      '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
      ...(frame ? ['TIEUP=yes', 'TREADLING=yes'] : ['LIFTPLAN=yes']), '',
      '[WEAVING]', 'Shafts=' + shafts, 'Treadles=' + treadles, 'Rising Shed=yes', '',
      '[WARP]', 'Threads=' + columns, '', '[WEFT]', 'Threads=' + rows, '',
      '[THREADING]', ...wifThreading.map((shaft, column) => (column + 1) + '=' + shaft), '',
      ...(frame ? [...writeActions('TIEUP', tieup), '', ...writeActions('TREADLING', picks)] : writeActions('LIFTPLAN', picks)), ''
    ].join('\n');
    const parsed = parseWholeWifForSequenceRecord(source);
    if (parsed.columns !== columns || parsed.rows !== rows || parsed.shafts !== shafts || parsed.treadles !== treadles
      || parsed.risingShed !== true || parsed.mode !== (frame ? 'tieup' : 'liftplan')
      || parsed.threading.some((id, column) => id !== wifThreading[column])
      || (frame ? !sameActions(parsed.tieup, tieup) || !sameActions(parsed.treadling, picks) : !sameActions(parsed.liftplan, picks))) {
      throw new TypeError('生成的 WIF 未通过穿综和动作结构重读核验。');
    }
    const mismatch = hasDrawdown ? parsed.cells.findIndex((bit, cell) => {
      const row = Math.floor(cell / columns);
      const column = cell % columns;
      return bit !== cells[row * columns + columns - 1 - column];
    }) : -1;
    if (mismatch !== -1) {
      throw new TypeError('按 AdaCAD 原生经线坐标反转后，综踏动作与稿格不一致：第 '
        + (Math.floor(mismatch / columns) + 1) + ' 梭、第 ' + (columns - mismatch % columns)
        + ' 根经线。');
    }
    const recoveredCells = hasDrawdown ? cells : Uint8Array.from({length: parsed.cells.length}, (_unused, cell) => {
      const row = Math.floor(cell / columns);
      const column = cell % columns;
      return parsed.cells[row * columns + columns - 1 - column];
    });
    return {status: 'available', source, shafts, treadles, kind, columns, rows, cells: recoveredCells,
      recoveredFrom: hasDrawdown ? 'saved-grid' : 'complete-loom'};
  } catch (error) {
    return {status: 'invalid', reason: error instanceof Error ? error.message : '已保存综踏动作无法核验。'};
  }
}
