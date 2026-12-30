import {readWifWarpYarns} from './source-colors.mjs';

export const MAX_ENDS_PER_BOUT = 128;
export const MAX_LENGTH_PER_END_MM = 1000000;

export function createWarpWindingPlan(source, {endsPerBout, order, lengthPerEndMm = null}) {
  return createWarpWindingPlanner(source)({endsPerBout, order, lengthPerEndMm});
}

export function createWarpWindingPlanner(source) {
  const ends = readWifWarpYarns(source).map((yarn, index) => ({...yarn, end: index + 1}));
  return options => planWarpWinding(ends, options);
}

function planWarpWinding(ends, {endsPerBout, order, lengthPerEndMm = null}) {
  if (!Number.isSafeInteger(endsPerBout) || endsPerBout < 1 || endsPerBout > MAX_ENDS_PER_BOUT) {
    throw new RangeError('每束经线根数须为 1–' + MAX_ENDS_PER_BOUT + ' 的整数。');
  }
  if (order !== 'ascending' && order !== 'descending') throw new RangeError('请选择经线编号顺序。');
  if (lengthPerEndMm !== null && (!Number.isSafeInteger(lengthPerEndMm) || lengthPerEndMm < 1
    || lengthPerEndMm > MAX_LENGTH_PER_END_MM)) throw new RangeError('单根整经长度须在 0.001–1000 米内，最多三位小数。');

  const orderedEnds = order === 'descending' ? [...ends].reverse() : ends;
  const lengthFor = count => lengthPerEndMm === null ? null : count * lengthPerEndMm;
  function tally(sequence) {
    const groups = new Map();
    for (const {paletteIndex, rgb} of sequence) {
      if (!groups.has(paletteIndex)) groups.set(paletteIndex, {paletteIndex, rgb, ends: 0});
      groups.get(paletteIndex).ends += 1;
    }
    return [...groups.values()].map(group => ({...group, lengthMm: lengthFor(group.ends)}));
  }

  const bouts = [];
  for (let offset = 0; offset < orderedEnds.length; offset += endsPerBout) {
    const sequence = orderedEnds.slice(offset, offset + endsPerBout);
    const runs = [];
    for (const {end, paletteIndex, rgb} of sequence) {
      const last = runs.at(-1);
      if (last && last.paletteIndex === paletteIndex) {
        last.lastEnd = end;
        last.ends += 1;
      } else runs.push({paletteIndex, rgb, firstEnd: end, lastEnd: end, ends: 1});
    }
    bouts.push({number: bouts.length + 1, firstEnd: sequence[0].end, lastEnd: sequence.at(-1).end,
      ends: sequence.length, yarns: tally(sequence), runs});
  }
  const yarns = tally(orderedEnds);
  return {endCount: ends.length, endsPerBout, order, lengthPerEndMm, totalLengthMm: lengthFor(ends.length),
    unknownEnds: yarns.find(yarn => yarn.paletteIndex === null)?.ends ?? 0, yarns, bouts};
}
