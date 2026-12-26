import { validateDraft, validateThreading } from './engine.mjs';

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
  const plan = deriveShaftPlan(draft, options);
  const hasEmptyPick = plan.liftplan.some((shafts) => shafts.length === 0);
  const unusedShaft = hasEmptyPick ? Array.from({ length: plan.shafts }, (_, index) => index + 1)
    .find(shaft => plan.shaftColumns[shaft - 1].length === 0) ?? plan.shafts + 1 : null;
  const shaftCount = Math.max(plan.shafts, unusedShaft ?? 0);
  const sections = [
    ['TEXT', ['Title=Floatkeeper periodic drawdown']],
    ['WEAVING', [`Shafts=${shaftCount}`, `Treadles=${shaftCount}`, 'Rising Shed=true']],
    ['COLOR PALETTE', ['Entries=2', 'Range=0,255']],
    ['COLOR TABLE', ['1=38,59,48', '2=243,222,170']],
    ['WARP', [`Threads=${draft.columns}`, 'Color=1', 'Units=Centimeters']],
    ['WEFT', [`Threads=${draft.rows}`, 'Color=2', 'Units=Centimeters']],
    ['THREADING', plan.threading.map((shaft, index) => `${index + 1}=${shaft}`)],
    ['TIEUP', Array.from({ length: shaftCount }, (_, index) => `${index + 1}=${index + 1}`)],
    ['TREADLING', plan.liftplan.map((shafts, index) =>
      `${index + 1}=${shafts.length ? shafts.join(',') : unusedShaft}`)]
  ];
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
    '; One independent treadle is tied to each shaft.',
    '; Abstract rising-shed interlacement, not a machine control file.',
    '; Float caps, edit locks and solver claims are not encoded here.',
    '',
    '[CONTENTS]',
    ...sections.map(([name]) => `${name}=true`),
    ...sections.flatMap(([name, lines]) => ['', `[${name}]`, ...lines]),
    ''
  ].join('\r\n');
}
