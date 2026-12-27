import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseWholeWif, replaceLiftplan} from '../../public/floatkeeper/whole-wif.mjs';
import {scanWholeDraft} from '../../public/floatkeeper/whole-analysis.mjs';
import {suggestLiftplanRepair} from '../../public/floatkeeper/whole-liftplan-repair.mjs';
import {solveLiftplanSequence} from '../../public/floatkeeper/liftplan-sequence.mjs';

const [inputPath, limitText = '3', ...extra] = process.argv.slice(2);
const limit = Number(limitText);
if (!inputPath || extra.length || !Number.isSafeInteger(limit) || limit < 1 || limit > 8) {
  throw new RangeError('Usage: node research/floatkeeper/compare-liftplan.mjs <local.wif> [F=1..8]');
}
const source = await readFile(inputPath, 'utf8');
if (Buffer.byteLength(source, 'utf8') > 512 * 1024) throw new RangeError('WIF exceeds the workbench 512 KiB input limit.');
const original = parseWholeWif(source);
if (original.mode !== 'liftplan') throw new TypeError('Use a single native LIFTPLAN source.');
const hash = text => createHash('sha256').update(text).digest('hex');
const scan = model => scanWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells}, limit);

function measure(model) {
  const analysis = scan(model);
  return {penalty: analysis.violations.reduce((total, span) => total + span.length - limit, 0),
    overlengthSpans: analysis.violationCount, longestWarp: analysis.longestWarp, longestWeft: analysis.longestWeft,
    changedCrossings: model.cells.reduce((total, value, index) => total + Number(value !== original.cells[index]), 0),
    changedPicks: model.liftplan.reduce((total, selection, row) => total
      + Number(selection.length !== original.liftplan[row].length
        || selection.some(shaft => !original.liftplan[row].includes(shaft))), 0)};
}

let greedySource = source;
const lockedPicks = [];
let rounds = 0;
const greedyStart = performance.now();
while (true) {
  const model = parseWholeWif(greedySource);
  const result = suggestLiftplanRepair(model, limit, {maxChanges: 8, lockedPicks});
  if (!result.changes.length) break;
  rounds += 1;
  for (const change of result.changes) {
    if (lockedPicks.includes(change.row)) throw new Error('Greedy comparison changed one pick more than once.');
    lockedPicks.push(change.row);
  }
  greedySource = replaceLiftplan(greedySource, result.liftplan);
}
const greedy = {complete: true, method: 'repeat production greedy, permanently locking each changed pick',
  ...measure(parseWholeWif(greedySource)), rounds, elapsedMilliseconds: Math.round(performance.now() - greedyStart),
  candidateSha256: hash(greedySource)};

let exact;
const exactStart = performance.now();
try {
  const result = solveLiftplanSequence(source, limit);
  const candidate = replaceLiftplan(source, result.liftplan);
  const replayed = parseWholeWif(candidate);
  if (replayed.cells.some((value, index) => value !== result.cells[index])) throw new Error('Candidate WIF replay disagrees.');
  const metrics = measure(replayed);
  if (metrics.penalty !== result.sequence.minimumPenalty || metrics.changedCrossings !== result.sequence.minimumChangedCells) {
    throw new Error('Exact result disagrees with a separate complete WIF scan.');
  }
  if (metrics.penalty > greedy.penalty
    || metrics.penalty === greedy.penalty && metrics.changedCrossings > greedy.changedCrossings) {
    throw new Error('Exact result loses to the same-domain greedy witness.');
  }
  exact = {complete: true, ...metrics, elapsedMilliseconds: Math.round(performance.now() - exactStart),
    candidateSha256: hash(candidate), evidence: result.sequence};
} catch (error) {
  if (!(error instanceof RangeError)) throw error;
  exact = {complete: false, error: error.message, elapsedMilliseconds: Math.round(performance.now() - exactStart)};
}
console.log(JSON.stringify({format: 'everday-liftplan-same-domain-comparison', version: 1,
  input: {sha256: hash(source), columns: original.columns, rows: original.rows, shafts: original.shafts,
    risingShed: original.risingShed, floatLimit: limit},
  domain: 'each pick unchanged or at most one original-number shaft toggled from the same input WIF',
  objective: 'minimum nonperiodic warp plus weft excess penalty, then minimum changed crossings',
  before: measure(original), greedy, exact,
  limits: ['This run has no pick or region protection; it does not compare other action domains.',
    'Timings are one local observation, not a performance guarantee.',
    'No yarn mechanics, physical loom, CAD round-trip or user outcomes were tested.']}, null, 2));
