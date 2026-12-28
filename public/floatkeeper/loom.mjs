import { validateDraft, validateThreading } from './engine.mjs';
import {createAttributionNotes, validateKnownDraftAttribution} from './sample-attribution.mjs';

function readTieupArray(input, minimum, maximum, label, accept) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype
    || input.length < minimum || input.length > maximum) {
    throw new TypeError(`${label} 必须是长度 ${minimum} 至 ${maximum} 的普通稠密数组。`);
  }
  if (Reflect.ownKeys(input).length !== input.length + 1) {
    throw new TypeError(`${label} 不能含稀疏项或额外字段。`);
  }
  const result = [];
  for (let index = 0; index < input.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} 第 ${index + 1} 项必须是自有数据属性。`);
    }
    result.push(accept(descriptor.value));
  }
  return result;
}

function validateFixedTieup(input) {
  const required = ['shafts', 'risingShed', 'threading', 'ties'];
  if (input === null || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype
    || Reflect.ownKeys(input).length !== required.length) {
    throw new TypeError('原系综必须是含 shafts、risingShed、threading、ties 的普通对象。');
  }
  const source = {};
  for (const key of required) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`原系综 ${key} 必须是自有数据属性。`);
    }
    source[key] = descriptor.value;
  }
  if (!Number.isSafeInteger(source.shafts) || source.shafts < 1 || source.shafts > 256) {
    throw new RangeError('原系综 shafts 必须是 1 至 256 的整数。');
  }
  if (typeof source.risingShed !== 'boolean') throw new TypeError('原系综必须明确 risingShed 布尔方向。');
  const shaftId = value => {
    if (!Number.isSafeInteger(value) || value < 1 || value > source.shafts) {
      throw new RangeError(`原系综编号必须是 1 至 ${source.shafts} 的整数。`);
    }
    return value;
  };
  const threading = readTieupArray(source.threading, 4, 16, '原穿综', shaftId);
  const ties = readTieupArray(source.ties, 1, 16, '原踏板（最多 16 个）', tie => {
    const shafts = readTieupArray(tie, 0, source.shafts, '踏板系综', shaftId);
    if (new Set(shafts).size !== shafts.length) throw new TypeError('同一踏板系综不能重复综片编号。');
    return shafts;
  });
  return { shafts: source.shafts, risingShed: source.risingShed, threading, ties };
}

function enumerateTreadleChoices(fixedTieup, maxPresses) {
  if (maxPresses !== 1 && maxPresses !== 2) throw new RangeError('每梭最多踏板数必须是 1 或 2。');
  const choices = new Map();
  const add = treadles => {
    const affected = new Set(treadles.flatMap(treadle => fixedTieup.ties[treadle - 1]));
    const cells = fixedTieup.threading.map(shaft =>
      Number(fixedTieup.risingShed ? affected.has(shaft) : !affected.has(shaft)));
    const key = cells.join('');
    if (!choices.has(key)) choices.set(key, { cells, treadles });
  };
  for (let first = 1; first <= fixedTieup.ties.length; first += 1) add([first]);
  if (maxPresses === 2) {
    for (let first = 1; first <= fixedTieup.ties.length; first += 1) {
      for (let second = first + 1; second <= fixedTieup.ties.length; second += 1) add([first, second]);
    }
  }
  return [...choices.values()];
}

export function deriveTreadleChoices(fixedTieup, maxPresses = 2) {
  return enumerateTreadleChoices(validateFixedTieup(fixedTieup), maxPresses);
}

export function deriveShaftPlan(input, { threading: fixedThreading = null } = {}) {
  const draft = validateDraft(input);
  const fixed = validateThreading(fixedThreading, draft.columns);
  if (fixed !== null) {
    const shafts = Math.max(...fixed);
    const shaftColumns = Array.from({ length: shafts }, () => []);
    fixed.forEach((shaft, column) => shaftColumns[shaft - 1].push(column + 1));
    const liftplan = Array.from({ length: draft.rows }, (_, row) => {
      const lifted = [];
      shaftColumns.forEach((columns, shaft) => {
        if (columns.length === 0) return;
        const value = draft.cells[row * draft.columns + columns[0] - 1];
        if (columns.some(column => draft.cells[row * draft.columns + column - 1] !== value)) {
          throw new RangeError(`第 ${row + 1} 梭与原穿综第 ${shaft + 1} 片综冲突：同综经线不能分开升降。请先采用兼容方案，或取消保留穿综。`);
        }
        if (value === 1) lifted.push(shaft + 1);
      });
      return lifted;
    });
    return { shafts, shaftColumns, threading: fixed, liftplan };
  }
  const shaftBySignature = new Map();
  const shaftColumns = [];
  const threading = [];
  for (let column = 0; column < draft.columns; column += 1) {
    const signature = Array.from({ length: draft.rows }, (_, row) =>
      draft.cells[row * draft.columns + column]).join('');
    let shaft = shaftBySignature.get(signature);
    if (shaft === undefined) {
      shaft = shaftColumns.length + 1;
      shaftBySignature.set(signature, shaft);
      shaftColumns.push([column + 1]);
    } else {
      shaftColumns[shaft - 1].push(column + 1);
    }
    threading.push(shaft);
  }
  const liftplan = Array.from({ length: draft.rows }, (_, row) =>
    shaftColumns.flatMap((columns, shaft) =>
      draft.cells[row * draft.columns + columns[0] - 1] === 1 ? [shaft + 1] : []));
  return { shafts: shaftColumns.length, shaftColumns, threading, liftplan };
}

export function renderWeavingWif(input, options = {}) {
  const draft = validateDraft(input);
  const { fixedTieup = null, maxPresses = 2 } = options;
  let shaftCount;
  let risingShed = true;
  let threading;
  let ties;
  let treadling;
  if (fixedTieup !== null) {
    const source = validateFixedTieup(fixedTieup);
    if (source.threading.length !== draft.columns) throw new RangeError('原系综穿综列数必须与草稿一致。');
    const requested = validateThreading(options.threading ?? null, draft.columns);
    const canonical = validateThreading(source.threading, draft.columns);
    if (requested !== null && requested.some((shaft, index) => shaft !== canonical[index])) {
      throw new RangeError('指定穿综与原系综的经线共综关系不一致，不能重新穿综。');
    }
    const choices = new Map(enumerateTreadleChoices(source, maxPresses)
      .map(choice => [choice.cells.join(''), choice.treadles]));
    treadling = Array.from({ length: draft.rows }, (_, row) => {
      const cells = draft.cells.slice(row * draft.columns, (row + 1) * draft.columns);
      const treadles = choices.get(cells.join(''));
      if (treadles === undefined) {
        throw new RangeError(`第 ${row + 1} 梭不能由原系综的 1 至 ${maxPresses} 个踏板表示。`);
      }
      return treadles;
    });
    ({ shafts: shaftCount, risingShed, threading, ties } = source);
  } else {
    const plan = deriveShaftPlan(draft, options);
    const hasEmptyPick = plan.liftplan.some((shafts) => shafts.length === 0);
    const unusedShaft = hasEmptyPick ? Array.from({ length: plan.shafts }, (_, index) => index + 1)
      .find(shaft => plan.shaftColumns[shaft - 1].length === 0) ?? plan.shafts + 1 : null;
    shaftCount = Math.max(plan.shafts, unusedShaft ?? 0);
    threading = plan.threading;
    ties = Array.from({ length: shaftCount }, (_, index) => [index + 1]);
    treadling = plan.liftplan.map(shafts => shafts.length ? shafts : [unusedShaft]);
  }
  const sections = [
    ['TEXT', [`Title=Floatkeeper ${fixedTieup === null ? 'periodic' : 'fixed source tie-up'} drawdown`]],
    ['WEAVING', [`Shafts=${shaftCount}`, `Treadles=${ties.length}`, `Rising Shed=${risingShed}`]],
    ['COLOR PALETTE', ['Entries=2', 'Range=0,255']],
    ['COLOR TABLE', ['1=38,59,48', '2=243,222,170']],
    ['WARP', [`Threads=${draft.columns}`, 'Color=1', 'Units=Centimeters']],
    ['WEFT', [`Threads=${draft.rows}`, 'Color=2', 'Units=Centimeters']],
    ['THREADING', threading.map((shaft, index) => `${index + 1}=${shaft}`)],
    ['TIEUP', ties.map((shafts, index) => `${index + 1}=${shafts.length ? shafts.join(',') : 0}`)],
    ['TREADLING', treadling.map((treadles, index) => `${index + 1}=${treadles.join(',')}`)]
  ];
  const sourceAttribution = validateKnownDraftAttribution(options.attribution ?? draft.sourceAttribution);
  if (sourceAttribution) sections.push(['NOTES', createAttributionNotes(sourceAttribution)]);
  return [
    '[WIF]',
    'Version=1.1',
    'Date=April 20, 1997',
    'Developers=https://github.com/hajimi1214/everone',
    'Source Program=EVERONE Floatkeeper',
    'Source Version=1',
    '; The developer contact is the public source repository URL.',
    '; Each column is one warp end, left column is end 1.',
    '; Each row is one pick, top row is pick 1.',
    ...(fixedTieup === null ? ['; One independent treadle is tied to each shaft.']
      : ['; Original shaft labels, threading, tie-up and shed direction are preserved.',
        `; Each pick uses 1 to ${maxPresses} original treadles; no zero presses.`]),
    `; Abstract ${risingShed ? 'rising' : 'sinking'}-shed interlacement, not a machine control file.`,
    '; Float caps, edit locks and solver claims are not encoded here.',
    '',
    '[CONTENTS]',
    ...sections.map(([name]) => `${name}=true`),
    ...sections.flatMap(([name, lines]) => ['', `[${name}]`, ...lines]),
    ''
  ].join('\r\n');
}
