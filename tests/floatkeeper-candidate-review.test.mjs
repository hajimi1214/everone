import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {compareFloatChanges} from '../public/floatkeeper/float-changes.mjs';
import {inspectCandidateReview, MAX_CANDIDATE_REVIEW_BYTES, MAX_CANDIDATE_WIF_BYTES} from '../public/floatkeeper/candidate-review.mjs';
import {parseWholeWif, replaceLiftplan, replaceTreadling, replaceTieupAction} from '../public/floatkeeper/whole-wif.mjs';

const currentWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

function draft(model) {
  return {columns: model.columns, rows: model.rows, cells: [...model.cells]};
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function profile(scan) {
  return {limit: scan.limit, periodic: scan.periodic, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0)};
}

function floatChanges(comparison) {
  return {counts: {...comparison.floatChanges.counts},
    entries: comparison.floatChanges.entries.map(entry => ({kind: entry.kind, axis: entry.axis, line: entry.line,
      value: entry.value, before: entry.before.map(span => ({...span})), after: entry.after.map(span => ({...span})),
      beforePenalty: entry.beforePenalty, afterPenalty: entry.afterPenalty,
      beforeLongest: entry.beforeLongest, afterLongest: entry.afterLongest}))};
}

function patternCounts(model) {
  const rows = new Set(); const columns = new Set();
  for (let row = 0; row < model.rows; row += 1) {
    let pattern = '';
    for (let column = 0; column < model.columns; column += 1) pattern += model.cells[row * model.columns + column];
    rows.add(pattern);
  }
  for (let column = 0; column < model.columns; column += 1) {
    let pattern = '';
    for (let row = 0; row < model.rows; row += 1) pattern += model.cells[row * model.columns + column];
    columns.add(pattern);
  }
  return {rows: rows.size, columns: columns.size};
}

function patternFingerprint(before, after) {
  const beforePatterns = patternCounts(before); const afterPatterns = patternCounts(after);
  let unchangedRows = 0; let unchangedColumns = 0;
  for (let row = 0; row < before.rows; row += 1) {
    if (before.cells.slice(row * before.columns, (row + 1) * before.columns)
      .every((value, column) => value === after.cells[row * after.columns + column])) unchangedRows += 1;
  }
  for (let column = 0; column < before.columns; column += 1) {
    let unchanged = true;
    for (let row = 0; row < before.rows; row += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) {
        unchanged = false; break;
      }
    }
    if (unchanged) unchangedColumns += 1;
  }
  return {before: beforePatterns, after: afterPatterns, unchangedRows, unchangedColumns};
}

function reportFor(source, candidateSource, {lockedPicks = [], protectedRegions = [], start = 0, end, limit = 3} = {}) {
  const before = parseWholeWif(source); const after = parseWholeWif(candidateSource);
  const comparison = compareFloatChanges(draft(before), draft(after), limit, {includeChangedRows: true});
  const lifting = before.mode === 'liftplan';
  const beforeActions = lifting ? before.liftplan : before.treadling;
  const afterActions = lifting ? after.liftplan : after.treadling;
  const changes = [];
  for (let row = 0; row < before.rows; row += 1) {
    if (JSON.stringify(beforeActions[row]) === JSON.stringify(afterActions[row])) continue;
    let changedCells = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) changedCells += 1;
    }
    changes.push({row, before: [...beforeActions[row]], after: [...afterActions[row]], changedCells});
  }
  const report = {format: 'everone-floatkeeper-candidate-review', version: 1,
    identity: {currentWifSha256: hash(source), candidateWifSha256: hash(candidateSource), columns: before.columns,
      picks: before.rows, mode: before.mode, risingShed: before.risingShed},
    scope: {floatLimit: limit, editablePicks: {start, end: end ?? before.rows - 1, zeroBasedInclusive: true},
      lockedPicks: [...lockedPicks], protectedRegions: protectedRegions.map(region => ({...region}))},
    comparison: {before: profile(comparison.before), after: profile(comparison.after),
      changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount,
      changedPicks: changes.length},
    actions: changes, floatChanges: floatChanges(comparison),
    patternFingerprint: patternFingerprint(before, after),
    claims: ['test record', 'not a solver certificate', 'exact source replay', 'binary fingerprint only']};
  return {report, currentSha256: report.identity.currentWifSha256, candidateSha256: report.identity.candidateWifSha256,
    reviewText: JSON.stringify(report, null, 2) + '\n'};
}

function inputFor(candidate = null, report = null) {
  const built = report ?? reportFor(currentWif, candidate);
  return {currentWif, candidateWif: candidate ?? currentWif, reviewText: built.reviewText,
    currentSha256: built.currentSha256, candidateSha256: built.candidateSha256, report: built.report};
}

function tieupReviewInput() {
  const source = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'LIFTPLAN=yes', 'NOTES=yes', '[WEAVING]',
    'Shafts=2', 'Treadles=2', 'Rising Shed=yes', '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4',
    '[THREADING]', '1=1', '2=2', '3=1', '4=2', '[TIEUP]', '1=1', '2=', '[TREADLING]',
    '1=1', '2=2', '3=1', '4=2', '[LIFTPLAN]', '1=1', '2=0', '3=1', '4=0', '[NOTES]', '1=source', ''].join('\n');
  const candidateWif = replaceTieupAction(source, 2, [1]);
  const before = parseWholeWif(source); const after = parseWholeWif(candidateWif);
  const comparison = compareFloatChanges(draft(before), draft(after), 3, {includeChangedRows: true});
  const changes = [];
  for (let row = 0; row < before.rows; row += 1) {
    if (JSON.stringify(before.effectiveLiftplan[row]) === JSON.stringify(after.effectiveLiftplan[row])) continue;
    let changedCells = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) changedCells += 1;
    }
    changes.push({row, before: [...before.effectiveLiftplan[row]], after: [...after.effectiveLiftplan[row]], changedCells});
  }
  const report = {format: 'everone-floatkeeper-candidate-review', version: 2,
    identity: {currentWifSha256: hash(source), candidateWifSha256: hash(candidateWif), columns: before.columns,
      picks: before.rows, mode: before.mode, risingShed: before.risingShed},
    scope: {floatLimit: 3, editablePicks: {start: 0, end: 3, zeroBasedInclusive: true}, lockedPicks: [], protectedRegions: []},
    comparison: {before: profile(comparison.before), after: profile(comparison.after),
      changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount, changedPicks: changes.length},
    actions: [], tieupChanges: [{treadle: 2, before: [], after: [1]}], floatChanges: floatChanges(comparison),
    patternFingerprint: patternFingerprint(before, after), claims: ['test tie-up v2 record']};
  return {currentWif: source, candidateWif, reviewText: JSON.stringify(report, null, 2) + '\n', report,
    currentSha256: report.identity.currentWifSha256, candidateSha256: report.identity.candidateWifSha256};
}

test('replays version 2 tie-up changes and affected effective liftplan rows', () => {
  const input = tieupReviewInput();
  const result = inspectCandidateReview(input);
  assert.equal(result.model.mode, 'both');
  assert.deepEqual(result.candidate.model.tieup[1], [1]);
  assert.deepEqual(result.candidate.model.treadling, result.model.treadling);
  assert.deepEqual(result.candidate.model.liftplan, result.candidate.model.effectiveLiftplan);
  assert.deepEqual(result.candidate.tieupChanges, input.report.tieupChanges);
  assert.deepEqual(result.candidate.changes.map(change => change.row), [1, 3]);
  const tampered = structuredClone(input.report);
  tampered.tieupChanges[0].after = [2];
  assert.throws(() => inspectCandidateReview({...input, reviewText: JSON.stringify(tampered)}), /重放|不一致/u);
  const redundant = structuredClone(input.report);
  redundant.tieupChanges.unshift({treadle: 1, before: [1], after: [1]});
  assert.throws(() => inspectCandidateReview({...input, reviewText: JSON.stringify(redundant)}), /实际发生变化/u);
});

test('recomputes a real CC BY sample candidate and returns full-ui compatible state', () => {
  const sourceModel = parseWholeWif(currentWif);
  const picks = sourceModel.treadling.map(pick => [...pick]);
  picks[0] = [2];
  const candidateWif = replaceTreadling(currentWif, picks);
  const input = inputFor(candidateWif);
  const result = inspectCandidateReview(input);
  assert.equal(result.model.mode, 'tieup');
  assert.equal(result.model.columns, sourceModel.columns);
  assert.deepEqual(result.model.threading, sourceModel.threading);
  assert.deepEqual(result.candidate.model.treadling[0], [2]);
  assert.equal(result.candidate.source, candidateWif);
  assert.equal(result.candidate.status, 'imported-review');
  assert.deepEqual(result.candidate.changes, input.report.actions);
  assert.equal(result.candidate.comparison.changedCellCount, input.report.comparison.changedCellCount);
  assert.equal(result.candidate.beforePenalty, input.report.comparison.before.penalty);
  assert.equal(result.candidate.afterPenalty, input.report.comparison.after.penalty);
  assert.deepEqual(result.settings, {limit: 3, start: 0, end: sourceModel.rows - 1,
    lockedPicks: [], protectedRegions: [], maxChanges: 8});
  assert.equal(result.colors.available, false);
  assert.equal(Object.hasOwn(result.candidate, 'sequence'), false);
  assert.equal(Object.hasOwn(result.candidate, 'iterative'), false);
});

test('preserves a valid search-path action order while replaying each distinct pick', () => {
  const model = parseWholeWif(currentWif);
  const picks = model.treadling.map(action => [...action]); picks[0] = [2]; picks[1] = [1];
  const candidateWif = replaceTreadling(currentWif, picks);
  const input = inputFor(candidateWif);
  input.report.actions.reverse();
  input.reviewText = JSON.stringify(input.report);
  const result = inspectCandidateReview(input);
  assert.deepEqual(result.candidate.changes.map(change => change.row), [0, 1]);
});

test('rejects tampered summaries, actions, fingerprints, float entries, hashes, locks, protections and source sections', () => {
  const sourceModel = parseWholeWif(currentWif);
  const picks = sourceModel.treadling.map(pick => [...pick]); picks[0] = [2];
  const candidateWif = replaceTreadling(currentWif, picks);
  const base = inputFor(candidateWif);
  const changedColumn = sourceModel.cells.slice(0, sourceModel.columns)
    .findIndex((value, column) => value !== parseWholeWif(candidateWif).cells[column]);
  assert.ok(changedColumn >= 0);
  const mutations = [
    report => { report.comparison.changedCellCount += 1; },
    report => { report.actions[0].changedCells += 1; },
    report => { report.patternFingerprint.after.rows += 1; },
    report => { report.floatChanges.counts.introduced += 1; },
    report => { report.identity.mode = 'liftplan'; },
    report => { report.scope.lockedPicks = [0]; },
    report => { report.scope.protectedRegions = [{startRow: 0, endRow: 0, startColumn: changedColumn, endColumn: changedColumn}]; },
    report => { report.scope.editablePicks.start = 1; },
  ];
  for (const mutate of mutations) {
    const report = structuredClone(base.report); mutate(report);
    assert.throws(() => inspectCandidateReview({...base, reviewText: JSON.stringify(report)}));
  }
  const rowAction = reportFor(currentWif, candidateWif, {limit: 1});
  assert.ok(rowAction.report.floatChanges.entries.length);
  const changedFloatReport = structuredClone(rowAction.report);
  changedFloatReport.floatChanges.entries[0].beforeLongest += 1;
  assert.throws(() => inspectCandidateReview({...base, reviewText: JSON.stringify(changedFloatReport)}));
  const changedNote = candidateWif.replace('Pankratz', 'Tampered source section');
  const changedNoteReport = structuredClone(base.report);
  changedNoteReport.identity.candidateWifSha256 = hash(changedNote);
  assert.throws(() => inspectCandidateReview({...base, candidateWif: changedNote,
    candidateSha256: hash(changedNote), reviewText: JSON.stringify(changedNoteReport)}), /重放/u);
  assert.throws(() => inspectCandidateReview({...base, currentSha256: '0'.repeat(64)}));
  assert.throws(() => inspectCandidateReview({...base, reviewText: JSON.stringify({...base.report, sequence: {}})}));
});

test('replays synchronized sinking-shed dual WIFs without changing source sections', () => {
  const baseModel = parseWholeWif(currentWif);
  const consistent = currentWif.replace('TREADLING=yes', 'TREADLING=yes\nLIFTPLAN=yes')
    + '[LIFTPLAN]\n' + baseModel.effectiveLiftplan.map((pick, row) =>
      (row + 1) + '=' + (pick.join(',') || '0')).join('\n') + '\n';
  const source = consistent.replace('Rising Shed=yes', 'Rising Shed=no');
  const model = parseWholeWif(source);
  const picks = model.treadling.map(pick => [...pick]); picks[0] = [];
  const candidate = replaceTreadling(source, picks);
  const input = reportFor(source, candidate, {limit: 1, start: 0, end: 3});
  const result = inspectCandidateReview({currentWif: source, candidateWif: candidate,
    reviewText: input.reviewText, currentSha256: input.currentSha256, candidateSha256: input.candidateSha256});
  assert.equal(result.model.mode, 'both');
  assert.equal(result.model.risingShed, false);
  assert.equal(result.candidate.model.mode, 'both');
  assert.deepEqual(result.candidate.model.liftplan[0], []);
  assert.deepEqual(result.settings, {limit: 1, start: 0, end: 3, lockedPicks: [], protectedRegions: [], maxChanges: 8});
});

test('replays native sinking-shed LIFTPLAN actions without accepting unrelated source edits', () => {
  const source = ['[WIF]', 'Version=1.1', 'Source Program=Native liftplan review', '[CONTENTS]',
    'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes', 'NOTES=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=0', 'Rising Shed=no', '[WARP]', 'Threads=4',
    '[WEFT]', 'Threads=4', '[THREADING]', '1=1', '2=2', '3=1', '4=2', '[LIFTPLAN]',
    '1=1', '2=2', '3=1', '4=2', '[NOTES]', '1=source note', ''].join('\r\n');
  const picks = parseWholeWif(source).liftplan.map(action => [...action]); picks[0] = [];
  const candidateWif = replaceLiftplan(source, picks);
  const input = reportFor(source, candidateWif, {start: 0, end: 2});
  const result = inspectCandidateReview({currentWif: source, candidateWif, reviewText: input.reviewText,
    currentSha256: input.currentSha256, candidateSha256: input.candidateSha256});
  assert.equal(result.model.mode, 'liftplan');
  assert.equal(result.model.risingShed, false);
  assert.deepEqual(result.candidate.model.liftplan[0], []);
  assert.equal(result.candidate.source, candidateWif);
  assert.equal(result.settings.end, 2);
  const tampered = candidateWif.replace('source note', 'edited note');
  const changedReport = structuredClone(input.report);
  changedReport.identity.candidateWifSha256 = hash(tampered);
  assert.throws(() => inspectCandidateReview({currentWif: source, candidateWif: tampered,
    reviewText: JSON.stringify(changedReport), currentSha256: input.currentSha256, candidateSha256: hash(tampered)}), /重放/u);
});

test('enforces the bounded WIF and review text inputs before semantic replay', () => {
  const sourceModel = parseWholeWif(currentWif);
  const picks = sourceModel.treadling.map(pick => [...pick]); picks[0] = [2];
  const candidateWif = replaceTreadling(currentWif, picks);
  const base = inputFor(candidateWif);
  assert.throws(() => inspectCandidateReview({...base, currentWif: 'x'.repeat(MAX_CANDIDATE_WIF_BYTES + 1)}), /512 KiB/u);
  assert.throws(() => inspectCandidateReview({...base, reviewText: ' '.repeat(MAX_CANDIDATE_REVIEW_BYTES + 1)}), /8 MiB/u);
});
