import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {compareFloatChanges} from '../public/floatkeeper/float-changes.mjs';
import {createCandidatePackage} from '../public/floatkeeper/candidate-package.mjs';
import {parseWholeWif, replacePickSequence, replaceTieupAction, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {createReadingProgressPackage, readReadingProgressPackage, createThreeWayMergePackage} from '../public/floatkeeper/handoff-package.mjs';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {createReadingIdentity} from '../public/floatkeeper/reading-bookmark.mjs';
import {createReadingProgress, serializeReadingProgress} from '../public/floatkeeper/reading-progress.mjs';
import {parseWholeWifForSequenceRecord, replaceLiftplan} from '../public/floatkeeper/whole-wif.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {solveTreadlingSequence} from '../public/floatkeeper/sequence-repair.mjs';
import {solveLiftplanSequence} from '../public/floatkeeper/liftplan-sequence.mjs';
import {createSequenceRecord} from '../public/floatkeeper/sequence-record.mjs';
import {createPeriodDiagnosticRecord} from '../public/floatkeeper/period-diagnostic.mjs';
import {createShaftOrderTrialPackage} from '../public/floatkeeper/shaft-order-trial-package.mjs';
import {exportAdaCadStructure} from '../public/floatkeeper/adacad-preflight.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sample = path.join(root, 'public/floatkeeper/samples/pankratz-herringbone.wif');
const cli = path.join(root, 'bin/floatkeeper.mjs');

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({code, stdout, stderr}));
  });
}

function draft(model) {
  return {columns: model.columns, rows: model.rows, cells: [...model.cells]};
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function reviewForUnchanged(source) {
  const model = parseWholeWif(source); const comparison = compareFloatChanges(draft(model), draft(model), 3, {includeChangedRows: true});
  const profile = scan => ({limit: scan.limit, periodic: scan.periodic, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0)});
  const floatChanges = {counts: {...comparison.floatChanges.counts}, entries: comparison.floatChanges.entries.map(entry => ({
    kind: entry.kind, axis: entry.axis, line: entry.line, value: entry.value,
    before: entry.before.map(span => ({...span})), after: entry.after.map(span => ({...span})),
    beforePenalty: entry.beforePenalty, afterPenalty: entry.afterPenalty,
    beforeLongest: entry.beforeLongest, afterLongest: entry.afterLongest}))};
  const patterns = {rows: new Set(model.cells.reduce((rows, value, index) => {
    const row = Math.floor(index / model.columns);
    (rows[row] ??= []).push(value); return rows;
  }, []).map(row => row.join(''))).size,
  columns: new Set(Array.from({length: model.columns}, (_unused, column) =>
    Array.from({length: model.rows}, (_unused, row) => model.cells[row * model.columns + column]).join(''))).size};
  return {format: 'everone-floatkeeper-candidate-review', version: 1,
    identity: {currentWifSha256: hash(source), candidateWifSha256: hash(source), columns: model.columns,
      picks: model.rows, mode: model.mode, risingShed: model.risingShed},
    scope: {floatLimit: 3, editablePicks: {start: 0, end: model.rows - 1, zeroBasedInclusive: true},
      lockedPicks: [], protectedRegions: []},
    comparison: {before: profile(comparison.before), after: profile(comparison.after),
      changedRowCount: 0, changedCellCount: 0, changedPicks: 0}, actions: [], floatChanges,
    patternFingerprint: {before: patterns, after: patterns, unchangedRows: model.rows, unchangedColumns: model.columns},
    claims: ['test unchanged review']};
}

function reviewForTieupEdit(source, candidate, tieupChanges) {
  const before = parseWholeWif(source); const after = parseWholeWif(candidate);
  const comparison = compareFloatChanges(draft(before), draft(after), 3, {includeChangedRows: true});
  const profile = scan => ({limit: scan.limit, periodic: scan.periodic, violationCount: scan.violationCount,
    violatingCellCount: scan.violatingCellCount, longestWarp: scan.longestWarp, longestWeft: scan.longestWeft,
    penalty: scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0)});
  const changes = [];
  for (let row = 0; row < before.rows; row += 1) {
    if (JSON.stringify(before.effectiveLiftplan[row]) === JSON.stringify(after.effectiveLiftplan[row])) continue;
    let changedCells = 0;
    for (let column = 0; column < before.columns; column += 1) {
      if (before.cells[row * before.columns + column] !== after.cells[row * after.columns + column]) changedCells += 1;
    }
    changes.push({row, before: [...before.effectiveLiftplan[row]], after: [...after.effectiveLiftplan[row]], changedCells});
  }
  const patterns = model => {
    const rows = new Set(); const columns = new Set();
    for (let row = 0; row < model.rows; row += 1) {
      rows.add(model.cells.slice(row * model.columns, (row + 1) * model.columns).join(''));
    }
    for (let column = 0; column < model.columns; column += 1) {
      columns.add(Array.from({length: model.rows}, (_unused, row) => model.cells[row * model.columns + column]).join(''));
    }
    return {rows: rows.size, columns: columns.size};
  };
  let unchangedRows = 0; let unchangedColumns = 0;
  for (let row = 0; row < before.rows; row += 1) {
    if (before.cells.slice(row * before.columns, (row + 1) * before.columns)
      .every((cell, column) => cell === after.cells[row * after.columns + column])) unchangedRows += 1;
  }
  for (let column = 0; column < before.columns; column += 1) {
    if (Array.from({length: before.rows}, (_unused, row) => before.cells[row * before.columns + column])
      .every((cell, row) => cell === after.cells[row * after.columns + column])) unchangedColumns += 1;
  }
  const floatChanges = {counts: {...comparison.floatChanges.counts}, entries: comparison.floatChanges.entries.map(entry => ({
    kind: entry.kind, axis: entry.axis, line: entry.line, value: entry.value,
    before: entry.before.map(span => ({...span})), after: entry.after.map(span => ({...span})),
    beforePenalty: entry.beforePenalty, afterPenalty: entry.afterPenalty,
    beforeLongest: entry.beforeLongest, afterLongest: entry.afterLongest}))};
  return {format: 'everone-floatkeeper-candidate-review', version: 2,
    identity: {currentWifSha256: hash(source), candidateWifSha256: hash(candidate), columns: before.columns,
      picks: before.rows, mode: before.mode, risingShed: before.risingShed},
    scope: {floatLimit: 3, editablePicks: {start: 0, end: before.rows - 1, zeroBasedInclusive: true},
      lockedPicks: [], protectedRegions: []},
    comparison: {before: profile(comparison.before), after: profile(comparison.after),
      changedRowCount: comparison.changedRowCount, changedCellCount: comparison.changedCellCount,
      changedPicks: changes.length}, actions: [], tieupChanges, floatChanges,
    patternFingerprint: {before: patterns(before), after: patterns(after), unchangedRows, unchangedColumns},
    claims: ['test v2 tie-up handoff']};
}

test('CLI exports a separately named minimum-treadle WIF and JSON provenance', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'pankratz-reduced.wif');
    const report = path.join(directory, 'result.json');
    const result = await runCli(['reduce-treadles', sample, '--output', output, '--report', report, '--max-treadles', '8']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /已证明最少 4 踏/u);
    const record = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(record.status, 'feasible');
    assert.equal(record.minimumProven, true);
    assert.equal(record.minimumTreadles, 4);
    const sourceModel = parseWholeWif(await readFile(sample, 'utf8'));
    const outputModel = parseWholeWif(await readFile(output, 'utf8'));
    assert.deepEqual(outputModel.threading, sourceModel.threading);
    assert.deepEqual(outputModel.effectiveLiftplan, sourceModel.effectiveLiftplan);
    assert.deepEqual(outputModel.cells, sourceModel.cells);
    assert.equal(record.generatedWifSha256.length, 64);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI replays a sequence certificate and writes no candidate when replay claims are altered', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-sequence-record-'));
  try {
    const source = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
      'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=3',
      'Rising Shed=yes', '[WARP]', 'Threads=3', '[WEFT]', 'Threads=3', '[THREADING]',
      '1=1', '2=2', '3=3', '[TIEUP]', '1=1', '2=2', '3=3', '[TREADLING]', '1=2,3', '2=1,3', '3=0', ''].join('\n');
    const model = parseWholeWifForSequenceRecord(source);
    const solved = solveTreadlingSequence(source, 2);
    const candidateSource = replaceTreadling(source, solved.treadling);
    const candidateModel = parseWholeWifForSequenceRecord(candidateSource);
    const comparison = compareWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells},
      {columns: candidateModel.columns, rows: candidateModel.rows, cells: candidateModel.cells}, 2);
    const certificate = await createSequenceRecord({source, candidateSource, model, candidateModel,
      evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: solved.beforePenalty,
      afterPenalty: solved.afterPenalty, changes: solved.changes, lockedPicks: [], protectedRegions: []});
    const input = path.join(directory, 'input.wif'); const record = path.join(directory, 'record.json');
    const output = path.join(directory, 'replayed.wif'); const blockedOutput = path.join(directory, 'blocked.wif');
    await writeFile(input, source); await writeFile(record, JSON.stringify(certificate));
    const verified = await runCli(['verify-sequence-record', input, record, '--output', output, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).strictTwoAxisBound, true);
    assert.equal(await readFile(output, 'utf8'), candidateSource);

    const tampered = structuredClone(certificate); tampered.result.minimumPenalty = 1;
    await writeFile(record, JSON.stringify(tampered));
    const rejected = await runCli(['verify-sequence-record', input, record, '--output', blockedOutput, '--json']);
    assert.equal(rejected.code, 1);
    await assert.rejects(readFile(blockedOutput), {code: 'ENOENT'});
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI replays a source-bound periodic infeasibility diagnostic without writing a candidate', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-period-diagnostic-'));
  try {
    const source = await readFile(sample, 'utf8');
    const diagnostic = await createPeriodDiagnosticRecord({source,
      floatProfile: {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 2}, preservePeriod: 4,
      startPick: 0, endPick: 23, lockedPicks: [], protectedRegions: []});
    const input = path.join(directory, 'source.wif'); const recordPath = path.join(directory, 'diagnostic.json');
    await writeFile(input, source); await writeFile(recordPath, JSON.stringify(diagnostic));
    const verified = await runCli(['verify-period-diagnostic', input, recordPath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    const report = JSON.parse(verified.stdout);
    assert.equal(report.verified, true);
    assert.equal(report.minimumPenalty, 132);
    assert.equal(report.minimumChangedCrossings, 288);
    assert.equal(report.containsWifText, false);
    const modified = structuredClone(diagnostic);
    modified.result.spans[0].line += 1;
    await writeFile(recordPath, JSON.stringify(modified));
    const rejected = await runCli(['verify-period-diagnostic', input, recordPath, '--json']);
    assert.equal(rejected.code, 1);
    assert.match(rejected.stderr, /最近邻跨度或复算指标不一致/u);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI replays both physical shaft-order assumptions against the supplied source WIF', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-shaft-order-trial-'));
  try {
    const source = await readFile(sample, 'utf8');
    const archive = await createShaftOrderTrialPackage({sourceWif: source});
    const input = path.join(directory, 'source.wif'); const packagePath = path.join(directory, 'order-trials.zip');
    await writeFile(input, source); await writeFile(packagePath, archive);
    const verified = await runCli(['verify-shaft-order-trials', input, packagePath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    const report = JSON.parse(verified.stdout);
    assert.equal(report.verified, true);
    assert.deepEqual(report.assumptions.map(value => value.sourceShaftOrder), [[1, 2, 3, 4], [4, 3, 2, 1]]);
    assert.equal(report.containsWifText, false);
    const differentSource = source.replace('Source Program=EVERDAY Lab parameter transcription', 'Source Program=Different source');
    await writeFile(input, differentSource);
    const rejected = await runCli(['verify-shaft-order-trials', input, packagePath, '--json']);
    assert.equal(rejected.code, 1);
    assert.match(rejected.stderr, /方向假设 ZIP 与原 WIF/u);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI packages and replays the original WIF, exact sequence candidate and replayable record', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-sequence-package-'));
  try {
    const source = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
      'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=3',
      'Rising Shed=yes', '[WARP]', 'Threads=3', '[WEFT]', 'Threads=3', '[THREADING]',
      '1=1', '2=2', '3=3', '[TIEUP]', '1=1', '2=2', '3=3', '[TREADLING]', '1=2,3', '2=1,3', '3=0', ''].join('\n');
    const model = parseWholeWifForSequenceRecord(source); const solved = solveTreadlingSequence(source, 2);
    const candidateWif = replaceTreadling(source, solved.treadling);
    const candidateModel = parseWholeWifForSequenceRecord(candidateWif);
    const comparison = compareWholeDraft(draft(model), draft(candidateModel), 2);
    const record = await createSequenceRecord({source, candidateSource: candidateWif, model, candidateModel,
      evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: solved.beforePenalty,
      afterPenalty: solved.afterPenalty, changes: solved.changes, lockedPicks: [], protectedRegions: []});
    const input = path.join(directory, 'source.wif'); const report = path.join(directory, 'record.json');
    const archive = path.join(directory, 'handoff.zip'); const received = path.join(directory, 'received.wif');
    const blocked = path.join(directory, 'blocked.wif');
    await writeFile(input, source); await writeFile(report, JSON.stringify(record));
    const created = await runCli(['package-sequence-record', input, report, '--output', archive, '--json']);
    assert.equal(created.code, 0, created.stderr);
    assert.equal(JSON.parse(created.stdout).created, true);
    const verified = await runCli(['verify-sequence-package', archive, '--output', received, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).strictTwoAxisBound, true);
    assert.equal(await readFile(received, 'utf8'), candidateWif);

    const archiveBytes = await readFile(archive); archiveBytes[80] ^= 0x01;
    const damaged = path.join(directory, 'damaged.zip'); await writeFile(damaged, archiveBytes);
    const rejected = await runCli(['verify-sequence-package', damaged, '--output', blocked, '--json']);
    assert.equal(rejected.code, 1);
    await assert.rejects(readFile(blocked), {code: 'ENOENT'});
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI packages and independently replays a native liftplan subset-domain v5 sequence record', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-sequence-subsets-'));
  try {
    const source = await readFile(path.join(root, 'public/floatkeeper/samples/weavedraft-diamond-liftplan.wif'), 'utf8');
    const model = parseWholeWifForSequenceRecord(source);
    const solved = solveLiftplanSequence(source, 2, {actionDomain: 'per-pick-original-shaft-subsets'});
    const candidateWif = replaceLiftplan(source, solved.liftplan);
    const candidateModel = parseWholeWifForSequenceRecord(candidateWif);
    const comparison = compareWholeDraft(draft(model), draft(candidateModel), 2, {includeChangedRows: true});
    const record = await createSequenceRecord({source, candidateSource: candidateWif, model, candidateModel,
      evidence: {...solved.sequence, requireZeroPenalty: true}, comparison, beforePenalty: solved.beforePenalty,
      afterPenalty: solved.afterPenalty, changes: solved.changes, lockedPicks: [], protectedRegions: []});
    assert.equal(record.version, 5);
    assert.equal(record.scope.actionDomain, 'per-pick-original-shaft-subsets');
    assert.equal(record.result.minimumPenalty, 0);
    const input = path.join(directory, 'source.wif'); const report = path.join(directory, 'record.json');
    const archive = path.join(directory, 'subset-handoff.zip'); const received = path.join(directory, 'received.wif');
    await writeFile(input, source); await writeFile(report, JSON.stringify(record));
    const created = await runCli(['package-sequence-record', input, report, '--output', archive, '--json']);
    assert.equal(created.code, 0, created.stderr);
    const verified = await runCli(['verify-sequence-package', archive, '--output', received, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).strictTwoAxisBound, true);
    assert.equal(await readFile(received, 'utf8'), candidateWif);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI solves a real liftplan WIF into a replayable unadopted candidate and refuses impossible strict exports', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-sequence-solve-'));
  try {
    const input = path.join(root, 'public/floatkeeper/samples/weavedraft-diamond-liftplan.wif');
    const originalBytes = await readFile(input);
    const output = path.join(directory, 'diamond-candidate.wif');
    const recordPath = path.join(directory, 'diamond-record.json');
    const solved = await runCli(['repair-sequence', input, '--float-limit', '2', '--strict-two-axis',
      '--action-domain', 'per-pick-original-shaft-subsets', '--max-changed-cells', '155',
      '--output', output, '--record', recordPath, '--json']);
    assert.equal(solved.code, 0, solved.stderr);
    const summary = JSON.parse(solved.stdout);
    assert.equal(summary.status, 'written-unadopted-candidate');
    assert.equal(summary.adopted, false);
    assert.equal(summary.minimumPenalty, 0);
    assert.equal(summary.changedPicks, 12);
    assert.equal(summary.changedCrossings, 155);
    assert.equal(summary.inputOverlengthSpans, 213);
    assert.equal(summary.candidateOverlengthSpans, 0);
    assert.equal(summary.changedPickDetails.length, 12);
    assert.equal(summary.changedPickDetails.reduce((sum, pick) => sum + pick.changedCrossings, 0), 155);
    assert.deepEqual(await readFile(input), originalBytes);
    const candidate = await readFile(output);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    assert.equal(record.version, 5);
    assert.equal(record.scope.actionDomain, 'per-pick-original-shaft-subsets');
    assert.equal(record.scope.maxChangedCells, 155);
    assert.equal(record.scope.feasibility.requireZeroPenalty, true);
    assert.equal(record.candidate.sha256, hash(candidate));

    const verifiedPath = path.join(directory, 'verified-candidate.wif');
    const verified = await runCli(['verify-sequence-record', input, recordPath, '--output', verifiedPath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).strictTwoAxisBound, true);
    assert.deepEqual(await readFile(verifiedPath), candidate);

    const strictOutput = path.join(directory, 'diamond-strict.wif');
    const strictRecordPath = path.join(directory, 'diamond-strict.json');
    const strict = await runCli(['repair-sequence', input, '--float-limit', '2', '--strict-two-axis',
      '--action-domain', 'per-pick-original-shaft-subsets', '--output', strictOutput, '--record', strictRecordPath, '--json']);
    assert.equal(strict.code, 0, strict.stderr);
    const strictRecord = JSON.parse(await readFile(strictRecordPath, 'utf8'));
    assert.equal(strictRecord.version, 6);
    assert.equal(strictRecord.result.minimumChangedCrossings, 155);
    const strictReplay = path.join(directory, 'diamond-strict-replayed.wif');
    const verifiedStrict = await runCli(['verify-sequence-record', input, strictRecordPath, '--output', strictReplay]);
    assert.equal(verifiedStrict.code, 0, verifiedStrict.stderr);
    assert.deepEqual(await readFile(strictOutput), await readFile(strictReplay));

    const blockedCandidate = path.join(directory, 'protected-candidate.wif');
    const blockedRecord = path.join(directory, 'protected-record.json');
    const impossible = await runCli(['repair-sequence', input, '--float-limit', '2', '--strict-two-axis',
      '--action-domain', 'per-pick-original-shaft-subsets', '--protected-region', '1:24:1:30',
      '--output', blockedCandidate, '--record', blockedRecord, '--json']);
    assert.equal(impossible.code, 1);
    assert.match(impossible.stderr, /严格双向 F=2.*不可行/u);
    await assert.rejects(readFile(blockedCandidate), {code: 'ENOENT'});
    await assert.rejects(readFile(blockedRecord), {code: 'ENOENT'});
    assert.deepEqual(await readFile(input), originalBytes);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI applies strict joint search to an exact source-treadle domain and replays its certificate', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'floatkeeper-treadling-solve-'));
  try {
    const source = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
      'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=3',
      'Rising Shed=yes', '[WARP]', 'Threads=3', '[WEFT]', 'Threads=3', '[THREADING]',
      '1=1', '2=2', '3=3', '[TIEUP]', '1=1', '2=2', '3=3', '[TREADLING]',
      '1=2,3', '2=1,3', '3=0', ''].join('\n');
    const input = path.join(directory, 'small-native.wif');
    const output = path.join(directory, 'candidate.wif');
    const recordPath = path.join(directory, 'record.json');
    await writeFile(input, source);
    const solved = await runCli(['repair-sequence', input, '--float-limit', '2', '--strict-two-axis',
      '--output', output, '--record', recordPath, '--json']);
    assert.equal(solved.code, 0, solved.stderr);
    const summary = JSON.parse(solved.stdout);
    assert.equal(summary.actionKind, 'TREADLING');
    assert.equal(summary.inputOverlengthSpans, 1);
    assert.equal(summary.candidateOverlengthSpans, 0);
    assert.equal(summary.changedPickDetails.length, 1);
    const record = JSON.parse(await readFile(recordPath, 'utf8'));
    assert.equal(record.version, 1);
    assert.equal(record.result.minimumPenalty, 0);
    const candidate = await readFile(output, 'utf8');
    assert.notDeepEqual(parseWholeWif(candidate).cells, parseWholeWif(source).cells);
    assert.equal(record.result.inputOverlengthSpans, 1);
    assert.equal(record.result.candidateOverlengthSpans, 0);
    const verified = await runCli(['verify-sequence-record', input, recordPath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).candidateSha256, hash(Buffer.from(candidate)));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI exports a verified pure liftplan copy without replacing source or existing output', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'pankratz-liftplan.wif');
    const reportPath = path.join(directory, 'liftplan-report.json');
    const originalBytes = await readFile(sample);
    const original = parseWholeWif(originalBytes.toString('utf8'));
    assert.notEqual(original.mode, 'liftplan');
    const exported = await runCli(['export-liftplan', sample, '--output', output, '--report', reportPath, '--json']);
    assert.equal(exported.code, 0, exported.stderr);
    const convertedBytes = await readFile(output);
    const converted = parseWholeWif(convertedBytes.toString('utf8'));
    assert.equal(converted.mode, 'liftplan');
    assert.deepEqual(converted.cells, original.cells);
    assert.deepEqual(converted.threading, original.threading);
    assert.deepEqual(converted.effectiveLiftplan, original.effectiveLiftplan);
    assert.deepEqual(await readFile(sample), originalBytes);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.status, 'written-unadopted-copy');
    assert.equal(report.containsWifText, false);
    assert.equal(report.inputSha256, hash(originalBytes));
    assert.equal(report.outputSha256, hash(convertedBytes));
    assert.equal(JSON.parse(exported.stdout).outputSha256, report.outputSha256);
    const repeat = await runCli(['export-liftplan', sample, '--output', output, '--report', reportPath]);
    assert.equal(repeat.code, 1);
    assert.deepEqual(await readFile(output), convertedBytes);
    const samePath = await runCli(['export-liftplan', sample, '--output', sample]);
    assert.equal(samePath.code, 1);
    assert.deepEqual(await readFile(sample), originalBytes);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI exports a private-input AdaCAD structure copy with hashes and without replacing the source', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const sourceBytes = await readFile(sample);
    for (const [name, sourceBytesToUse, expectedShedConversion] of [
      ['rising', sourceBytes, false],
      ['sinking', Buffer.from(sourceBytes.toString('utf8').replace('Rising Shed=yes', 'Rising Shed=no')), true]
    ]) {
      const sourcePath = path.join(directory, name + '.wif');
      const outputPath = path.join(directory, name + '-exchange.wif');
      const reportPath = path.join(directory, name + '-exchange.json');
      await writeFile(sourcePath, sourceBytesToUse);
      const source = sourceBytesToUse.toString('utf8');
      const original = parseWholeWif(source);
      const exported = await runCli(['export-adacad-wif', sourcePath, '--output', outputPath,
        '--report', reportPath, '--json']);
      assert.equal(exported.code, 0, exported.stderr);
      const outputBytes = await readFile(outputPath);
      const result = parseWholeWif(outputBytes.toString('utf8'));
      const report = JSON.parse(await readFile(reportPath, 'utf8'));
      assert.deepEqual(result.cells, original.cells);
      assert.deepEqual(result.threading, original.threading);
      assert.deepEqual(result.effectiveLiftplan, parseWholeWif(exportAdaCadStructure(source).source).effectiveLiftplan);
      assert.equal(report.status, 'written-unadopted-copy');
      assert.equal(report.containsWifText, false);
      assert.equal(report.sameInterlacementVerified, true);
      assert.equal(report.shedConverted, expectedShedConversion);
      assert.equal(report.inputSha256, hash(sourceBytesToUse));
      assert.equal(report.outputSha256, hash(outputBytes));
      assert.equal(JSON.parse(exported.stdout).outputSha256, report.outputSha256);
      assert.deepEqual(await readFile(sourcePath), sourceBytesToUse);
      const repeat = await runCli(['export-adacad-wif', sourcePath, '--output', outputPath]);
      assert.equal(repeat.code, 1);
      assert.deepEqual(await readFile(outputPath), outputBytes);
      const samePath = await runCli(['export-adacad-wif', sourcePath, '--output', sourcePath]);
      assert.equal(samePath.code, 1);
      assert.deepEqual(await readFile(sourcePath), sourceBytesToUse);
    }
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI merges three WIF branches from an explicit base, chooses conflicts, and scans all drafts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const basePath = path.join(directory, 'base.wif');
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const output = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge-report.json');
    const baseText = await readFile(sample, 'utf8');
    const baseModel = parseWholeWif(baseText);
    const localActions = baseModel.treadling.map((action, row) => row === 0 ? [2] : action);
    const returnedActions = baseModel.treadling.map((action, row) => row === 0 ? [3] : row === 3 ? [1] : action);
    await writeFile(basePath, baseText);
    await writeFile(localPath, replaceTreadling(baseText, localActions));
    await writeFile(returnedPath, replaceTreadling(baseText, returnedActions)
      .replace('Source Program=EVERDAY Lab parameter transcription', 'Source Program=CAD return'));
    const command = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', output,
      '--report', reportPath, '--use-returned', '1', '--float-limit', '3', '--json']);
    assert.equal(command.code, 0, command.stderr);
    const merged = parseWholeWif(await readFile(output, 'utf8'));
    assert.deepEqual(merged.treadling[0], [3]);
    assert.deepEqual(merged.treadling[3], [1]);
    assert.deepEqual(merged.treadling.slice(1, 3), baseModel.treadling.slice(1, 3));
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.deepEqual(report.conflictRows, [1]);
    assert.deepEqual(report.sourceSectionChanges, {localOnly: [], returnedOnly: ['WIF'], converged: [], divergent: []});
    assert.deepEqual(report.selectedReturnedRows, [1]);
    assert.deepEqual(report.automaticallyImportedRows, [4]);
    assert.equal(report.metrics.merged.limit, 3);
    assert.equal(report.containsWifText, false);
    assert.equal(Object.hasOwn(report, 'returnedTreadleMap'), false);
    assert.equal(JSON.parse(command.stdout).candidate.sha256, report.candidate.sha256);
    const verified = await runCli(['verify-merge-wif', basePath, localPath, returnedPath, reportPath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).verified, true);
    assert.deepEqual(JSON.parse(verified.stdout).sourceSectionChanges, report.sourceSectionChanges);
    assert.equal(Object.hasOwn(JSON.parse(verified.stdout), 'returnedTreadleMap'), false);
    const packagePath = path.join(directory, 'merge.zip');
    const archive = await createThreeWayMergePackage({baseWif: baseText,
      localWif: await readFile(localPath, 'utf8'), returnedWif: await readFile(returnedPath, 'utf8'),
      recordText: JSON.stringify(report) + '\n'});
    await writeFile(packagePath, archive);
    const packageVerification = await runCli(['verify-merge-package', packagePath, '--json']);
    assert.equal(packageVerification.code, 0, packageVerification.stderr);
    assert.equal(JSON.parse(packageVerification.stdout).verified, true);
    assert.deepEqual(JSON.parse(packageVerification.stdout).sourceSectionChanges, report.sourceSectionChanges);
    assert.equal(Object.hasOwn(JSON.parse(packageVerification.stdout), 'returnedTreadleMap'), false);
    assert.equal(JSON.parse(packageVerification.stdout).files['merged.wif'].sha256, report.candidate.sha256);
    const altered = {...report, metrics: {...report.metrics,
      merged: {...report.metrics.merged, violationCount: report.metrics.merged.violationCount + 1}}};
    await writeFile(reportPath, JSON.stringify(altered));
    const rejected = await runCli(['verify-merge-wif', basePath, localPath, returnedPath, reportPath]);
    assert.equal(rejected.code, 1);
    const lockedOutput = path.join(directory, 'locked.wif');
    const locked = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', lockedOutput,
      '--use-returned', '1', '--locked-picks', '1']);
    assert.equal(locked.code, 1);
    await assert.rejects(readFile(lockedOutput), error => error.code === 'ENOENT');
    const protectedOutput = path.join(directory, 'protected.wif');
    const protectedMerge = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', protectedOutput,
      '--protected-region', '4:4:1:48']);
    assert.equal(protectedMerge.code, 1);
    await assert.rejects(readFile(protectedOutput), error => error.code === 'ENOENT');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI reports normalized CAD treadles and replays a v7 merge with a returned pick edit', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const output = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge.json');
    const packagePath = path.join(directory, 'merge.zip');
    const originalBytes = await readFile(sample);
    const baseText = originalBytes.toString('utf8');
    const base = parseWholeWif(baseText);
    const returnedTreadleMap = [3, 1, 4, 2];
    const localActions = base.treadling.map((pick, row) => row === 0 ? [2] : pick);
    const returnedActions = base.treadling.map((pick, row) => (row === 3 ? [1, 3] : pick)
      .map(treadle => returnedTreadleMap.indexOf(treadle) + 1));
    const localText = replaceTreadling(baseText, localActions);
    const reorderedTieup = returnedTreadleMap.reduce((source, treadle, index) =>
      replaceTieupAction(source, index + 1, base.tieup[treadle - 1]), baseText);
    const returnedText = replaceTreadling(reorderedTieup, returnedActions);
    await writeFile(localPath, localText);
    await writeFile(returnedPath, returnedText);

    const mapSummary = /回导→基线／本机）：1→3、2→1、3→4、4→2/u;
    const merge = await runCli(['merge-wif', sample, localPath, returnedPath, '--output', output, '--report', reportPath]);
    assert.equal(merge.code, 0, merge.stderr);
    assert.match(merge.stdout, mapSummary);
    const candidate = replaceTreadling(localText, localActions.map((pick, row) => row === 3 ? [1, 3] : pick));
    assert.equal(await readFile(output, 'utf8'), candidate);
    const recordText = await readFile(reportPath, 'utf8');
    const record = JSON.parse(recordText);
    assert.equal(record.formatVersion, 7);
    assert.deepEqual(record.returnedTreadleMap, returnedTreadleMap);
    assert.deepEqual(record.automaticallyImportedRows, [4]);
    assert.equal(record.candidate.sha256, hash(candidate));
    await writeFile(packagePath, await createThreeWayMergePackage({baseWif: baseText,
      localWif: localText, returnedWif: returnedText, recordText}));
    for (const command of [['verify-merge-wif', sample, localPath, returnedPath, reportPath],
      ['verify-merge-package', packagePath]]) {
      const checked = await runCli([...command, '--json']);
      assert.equal(checked.code, 0, checked.stderr);
      const summary = JSON.parse(checked.stdout);
      assert.equal(summary.verified, true);
      assert.deepEqual(summary.returnedTreadleMap, returnedTreadleMap);
      assert.equal(summary.candidateSha256, record.candidate.sha256);
      const plain = await runCli(command);
      assert.equal(plain.code, 0, plain.stderr);
      assert.match(plain.stdout, mapSummary);
    }
    assert.deepEqual(await readFile(sample), originalBytes);
    assert.deepEqual(await readFile(localPath), Buffer.from(localText));
    assert.deepEqual(await readFile(returnedPath), Buffer.from(returnedText));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI resolves a sample-derived duplicate tie-up permutation explicitly and verifies the v8 record', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const basePath = path.join(directory, 'base.wif');
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const output = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge.json');
    const packagePath = path.join(directory, 'merge.zip');
    const sampleText = await readFile(sample, 'utf8');
    const baseText = replaceTieupAction(sampleText, 2, parseWholeWif(sampleText).tieup[0]);
    const base = parseWholeWif(baseText);
    const map = [3, 1, 4, 2];
    const localActions = base.treadling.map((pick, row) => row === 0 ? [3] : pick);
    const returnedActions = base.treadling.map((pick, row) => row === 3 ? [1, 3] : pick);
    const localText = replaceTreadling(baseText, localActions);
    const reorderedTieup = map.reduce((source, treadle, index) =>
      replaceTieupAction(source, index + 1, base.tieup[treadle - 1]), baseText);
    const returnedText = replaceTreadling(reorderedTieup, returnedActions.map(pick =>
      pick.map(treadle => map.indexOf(treadle) + 1)));
    await Promise.all([[basePath, baseText], [localPath, localText], [returnedPath, returnedText]]
      .map(([file, source]) => writeFile(file, source)));

    const command = ['merge-wif', basePath, localPath, returnedPath, '--output', output, '--report', reportPath];
    const flag = '--returned-treadle-map';
    for (const [args, diagnostic] of [
      [[], /重复系综/u],
      [[flag], /--returned-treadle-map 需要一个值/u],
      ...['3,,4,2', '3,1,1,2', '3,0,4,2', '3,1,5,2', '3,1e0,4,2'].map(value =>
        [[flag, value], /--returned-treadle-map.*完整踏板排列/u]),
      [[flag, '3,1,4,2', flag, '3,2,4,1'], /--returned-treadle-map 只能指定一次/u],
      [[flag, '1,2,3'], /每个 WIF 踏板/u],
      [[flag, '1,3,4,2'], /受动综集合必须完全一致/u],
    ]) {
      const rejected = await runCli([...command, ...args]);
      assert.equal(rejected.code, 1, rejected.stderr);
      assert.match(rejected.stderr, diagnostic);
    }
    await assert.rejects(readFile(output), {code: 'ENOENT'});
    await assert.rejects(readFile(reportPath), {code: 'ENOENT'});

    const merged = await runCli([...command, flag, '3, 1, 4, 2', '--json']);
    assert.equal(merged.code, 0, merged.stderr);
    const record = JSON.parse(merged.stdout);
    assert.equal(record.formatVersion, 8);
    assert.deepEqual(record.returnedTreadleMap, map);
    assert.deepEqual(record.automaticallyImportedRows, [4]);
    const candidate = replaceTreadling(localText, localActions.map((pick, row) => row === 3 ? returnedActions[row] : pick));
    assert.equal(await readFile(output, 'utf8'), candidate);
    const recordText = await readFile(reportPath, 'utf8');
    await writeFile(packagePath, await createThreeWayMergePackage({baseWif: baseText,
      localWif: localText, returnedWif: returnedText, recordText}));
    const verify = ['verify-merge-wif', basePath, localPath, returnedPath, reportPath, '--json'];
    for (const args of [verify, ['verify-merge-package', packagePath, '--json']]) {
      const verified = await runCli(args);
      assert.equal(verified.code, 0, verified.stderr);
      const summary = JSON.parse(verified.stdout);
      assert.equal(summary.verified, true);
      assert.deepEqual(summary.returnedTreadleMap, map);
      assert.equal(summary.candidateSha256, hash(candidate));
    }
    await writeFile(reportPath, JSON.stringify({...record, returnedTreadleMap: [3, 2, 4, 1]}));
    const tampered = await runCli(verify);
    assert.equal(tampered.code, 1, tampered.stderr);
    assert.match(tampered.stderr, /合并记录与这三份 WIF.*不一致/u);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI keeps one explicitly identified inserted CAD pick and verifies its replay record', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const basePath = path.join(directory, 'base.wif');
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const outputPath = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge.json');
    const baseText = await readFile(sample, 'utf8');
    const baseModel = parseWholeWif(baseText);
    const localActions = baseModel.treadling.map((action, row) => row === 0 ? [action.length === 1 && action[0] === 1 ? 2 : 1] : [...action]);
    const returnedActions = baseModel.treadling.map(action => [...action]);
    returnedActions.splice(5, 0, []);
    await writeFile(basePath, baseText);
    await writeFile(localPath, replaceTreadling(baseText, localActions));
    await writeFile(returnedPath, replacePickSequence(baseText, returnedActions));
    const missingAlignment = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', outputPath]);
    assert.equal(missingAlignment.code, 1);
    await assert.rejects(readFile(outputPath), error => error.code === 'ENOENT');
    const command = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', outputPath,
      '--report', reportPath, '--inserted-pick', '6', '--json']);
    assert.equal(command.code, 0, command.stderr);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.formatVersion, 5);
    assert.deepEqual(report.alignment, {kind: 'one-returned-insertion', returnedInsertedPick: 6,
      basePicks: baseModel.rows, returnedPicks: baseModel.rows + 1});
    const merged = parseWholeWif(await readFile(outputPath, 'utf8'));
    assert.equal(merged.rows, baseModel.rows + 1);
    assert.deepEqual(merged.treadling[0], localActions[0]);
    assert.deepEqual(merged.treadling[5], []);
    const verified = await runCli(['verify-merge-wif', basePath, localPath, returnedPath, reportPath, '--json']);
    assert.equal(verified.code, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).verified, true);
    const bundlePath = path.join(directory, 'merge.zip');
    const archive = await createThreeWayMergePackage({baseWif: baseText,
      localWif: await readFile(localPath, 'utf8'), returnedWif: await readFile(returnedPath, 'utf8'),
      recordText: JSON.stringify(report) + '\n'});
    await writeFile(bundlePath, archive);
    const checkedPackage = await runCli(['verify-merge-package', bundlePath, '--json']);
    assert.equal(checkedPackage.code, 0, checkedPackage.stderr);
    assert.equal(JSON.parse(checkedPackage.stdout).verified, true);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI keeps one explicitly mapped CAD deletion, preserves other local edits, and replays v6 package', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const basePath = path.join(directory, 'base.wif');
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const outputPath = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge.json');
    const baseText = await readFile(sample, 'utf8');
    const baseModel = parseWholeWif(baseText);
    const localActions = baseModel.treadling.map((pick, row) => row === 0 ? [pick[0] === 1 ? 2 : 1] : [...pick]);
    const returnedActions = baseModel.treadling.map(pick => [...pick]);
    returnedActions.splice(5, 1);
    await writeFile(basePath, baseText);
    await writeFile(localPath, replaceTreadling(baseText, localActions));
    await writeFile(returnedPath, replacePickSequence(baseText, returnedActions));
    const missingMapping = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', outputPath]);
    assert.equal(missingMapping.code, 1);
    await assert.rejects(readFile(outputPath), error => error.code === 'ENOENT');
    const command = await runCli(['merge-wif', basePath, localPath, returnedPath, '--output', outputPath,
      '--report', reportPath, '--deleted-pick', '6', '--json']);
    assert.equal(command.code, 0, command.stderr);
    const record = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(record.formatVersion, 6);
    assert.deepEqual(record.alignment, {kind: 'one-returned-deletion', baseDeletedPick: 6,
      basePicks: baseModel.rows, returnedPicks: baseModel.rows - 1});
    const merged = parseWholeWif(await readFile(outputPath, 'utf8'));
    assert.equal(merged.rows, baseModel.rows - 1);
    assert.deepEqual(merged.treadling[0], localActions[0]);
    const verify = await runCli(['verify-merge-wif', basePath, localPath, returnedPath, reportPath, '--json']);
    assert.equal(verify.code, 0, verify.stderr);
    assert.equal(JSON.parse(verify.stdout).verified, true);
    const bundlePath = path.join(directory, 'merge.zip');
    await writeFile(bundlePath, await createThreeWayMergePackage({baseWif: baseText,
      localWif: await readFile(localPath, 'utf8'), returnedWif: await readFile(returnedPath, 'utf8'),
      recordText: JSON.stringify(record) + '\n'}));
    const verifyPackage = await runCli(['verify-merge-package', bundlePath, '--json']);
    assert.equal(verifyPackage.code, 0, verifyPackage.stderr);
    assert.equal(JSON.parse(verifyPackage.stdout).verified, true);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI composes disjoint same-pick actions and reports the replayed composition', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const basePath = path.join(directory, 'base.wif');
    const localPath = path.join(directory, 'local.wif');
    const returnedPath = path.join(directory, 'returned.wif');
    const output = path.join(directory, 'merged.wif');
    const reportPath = path.join(directory, 'merge-report.json');
    const baseText = await readFile(sample, 'utf8');
    const baseModel = parseWholeWif(baseText);
    const localActions = baseModel.treadling.map((action, row) => row === 0 ? [1, 2] : action);
    const returnedActions = baseModel.treadling.map((action, row) => row === 0 ? [1, 3] : action);
    await writeFile(basePath, baseText);
    await writeFile(localPath, replaceTreadling(baseText, localActions));
    await writeFile(returnedPath, replaceTreadling(baseText, returnedActions)
      .replace('Source Program=EVERDAY Lab parameter transcription', 'Source Program=CAD return'));

    const command = await runCli(['merge-wif', basePath, localPath, returnedPath,
      '--output', output, '--report', reportPath, '--use-returned-section', 'WIF', '--json']);
    assert.equal(command.code, 0, command.stderr);
    const merged = parseWholeWif(await readFile(output, 'utf8'));
    assert.deepEqual(merged.treadling[0], [1, 2, 3]);
    assert.match(await readFile(output, 'utf8'), /Source Program=CAD return/u);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.formatVersion, 4);
    assert.deepEqual(report.automaticallyComposedRows, [1]);
    assert.deepEqual(report.selectedReturnedSections, ['WIF']);
    assert.deepEqual(report.sourceSectionChanges.returnedOnly, ['WIF']);
    assert.equal(report.classifications[0].kind, 'composed');
    assert.deepEqual(report.classifications[0].composedActions, [1, 2, 3]);
    assert.deepEqual(JSON.parse(command.stdout).candidate, report.candidate);
    const verification = await runCli(['verify-merge-wif', basePath, localPath, returnedPath,
      reportPath]);
    assert.equal(verification.code, 0, verification.stderr);
    assert.match(verification.stdout, /自动汇合 1 梭/u);
    assert.match(verification.stdout, /显式采用 CAD 节 \[WIF\]/u);
    const textOutput = path.join(directory, 'merged-text-summary.wif');
    const textSummary = await runCli(['merge-wif', basePath, localPath, returnedPath,
      '--output', textOutput, '--use-returned-section', 'WIF']);
    assert.equal(textSummary.code, 0, textSummary.stderr);
    assert.match(textSummary.stdout, /非动作节 0 个留在本机文本版本/u);

    const packagePath = path.join(directory, 'merge.zip');
    const archive = await createThreeWayMergePackage({baseWif: baseText,
      localWif: await readFile(localPath, 'utf8'), returnedWif: await readFile(returnedPath, 'utf8'),
      recordText: JSON.stringify(report) + '\n'});
    await writeFile(packagePath, archive);
    const packageVerification = await runCli(['verify-merge-package', packagePath, '--json']);
    assert.equal(packageVerification.code, 0, packageVerification.stderr);
    assert.deepEqual(JSON.parse(packageVerification.stdout).automaticallyComposedRows, [1]);
    assert.deepEqual(JSON.parse(packageVerification.stdout).sourceSectionChanges, report.sourceSectionChanges);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI applies an explicit source-shaft order without changing pick order or drawdown', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'pankratz-loom-order.wif');
    const report = path.join(directory, 'order.json');
    const result = await runCli(['order-shafts', sample, '--shaft-order', '4,3,2,1',
      '--output', output, '--report', report]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /已核对 1152 个交点/u);
    const sourceModel = parseWholeWif(await readFile(sample, 'utf8'));
    const outputModel = parseWholeWif(await readFile(output, 'utf8'));
    assert.equal(outputModel.mode, sourceModel.mode);
    assert.equal(outputModel.risingShed, sourceModel.risingShed);
    assert.deepEqual(outputModel.threading, sourceModel.threading.map(shaft => sourceModel.shafts + 1 - shaft));
    assert.deepEqual(outputModel.tieup, sourceModel.tieup.map(pick => pick.map(shaft => sourceModel.shafts + 1 - shaft)));
    assert.deepEqual(outputModel.treadling, sourceModel.treadling);
    assert.deepEqual(outputModel.cells, sourceModel.cells);
    const record = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(record.command, 'order-shafts');
    assert.deepEqual(record.sourceShaftOrder, [4, 3, 2, 1]);
    assert.equal(record.status, 'feasible');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI writes a single-warp threading impact card and detached JSON report', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'threading-impact.html');
    const report = path.join(directory, 'threading-impact.json');
    const sourceBefore = await readFile(sample);
    const result = await runCli(['threading-impact', sample, '--column', '1', '--observed-shafts', '2',
      '--output', output, '--report', report, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const html = await readFile(output, 'utf8');
    assert.match(html, /单根经线影响核对卡/u);
    assert.doesNotMatch(html, /Version=1.1|THREADING/u);
    const record = JSON.parse(await readFile(report, 'utf8'));
    assert.equal(record.command, 'threading-impact');
    assert.equal(record.containsWifText, false);
    assert.equal(record.column, 1);
    assert.deepEqual(record.observedShafts, [2]);
    assert.equal(record.totalPicks, 24);
    assert.match(result.stdout, /threading-impact-cli-result/u);
    assert.deepEqual(await readFile(sample), sourceBefore);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI verifies a field progress package against the exact WIF identity', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const source = await readFile(sample, 'utf8');
    const sheet = createPickSheet(source);
    const identity = await createReadingIdentity(source, sheet);
    const progress = createReadingProgress({wifSha256: identity.wifSha256, columns: identity.columns,
      rows: identity.rows, risingShed: identity.risingShed, shaftOrder: identity.shaftOrder}, 2);
    const archive = await createReadingProgressPackage({currentWif: source,
      progressText: serializeReadingProgress(progress) + String.fromCharCode(10),
      remainingHtml: '<p>remaining</p>', fullHtml: '<p>full</p>', shaftOrder: null,
      risingShed: identity.risingShed, mode: 'shafts'});
    const packagePath = path.join(directory, 'progress.zip'); const reportPath = path.join(directory, 'progress.json');
    await writeFile(packagePath, archive);
    const result = await runCli(['review-progress', packagePath, '--report', reportPath, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.status, 'valid');
    assert.equal(report.containsWifText, false);
    assert.equal(report.completedThrough, 2);
    assert.equal(report.nextPick, 2);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI rejects field progress bound to another same-shape WIF without writing a report', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const source = await readFile(sample, 'utf8');
    const alternateSource = source + String.fromCharCode(10);
    const identity = await createReadingIdentity(source, createPickSheet(source));
    const alternateIdentity = await createReadingIdentity(alternateSource, createPickSheet(alternateSource));
    assert.notEqual(alternateIdentity.wifSha256, identity.wifSha256);
    assert.deepEqual({...alternateIdentity, wifSha256: identity.wifSha256}, identity);
    const progress = createReadingProgress({wifSha256: alternateIdentity.wifSha256, columns: alternateIdentity.columns,
      rows: alternateIdentity.rows, risingShed: alternateIdentity.risingShed, shaftOrder: alternateIdentity.shaftOrder}, 2);
    const progressText = serializeReadingProgress(progress) + String.fromCharCode(10);
    const archive = await createReadingProgressPackage({currentWif: source, progressText,
      remainingHtml: '<p>remaining</p>', fullHtml: '<p>full</p>', shaftOrder: null,
      risingShed: identity.risingShed, mode: 'shafts'});
    await readReadingProgressPackage(archive);
    const packagePath = path.join(directory, 'progress.zip'); const reportPath = path.join(directory, 'must-not-exist.json');
    await writeFile(packagePath, archive);
    const result = await runCli(['review-progress', packagePath, '--report', reportPath, '--json']);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /阅读进度与当前 WIF 的原文 SHA-256/u);
    await assert.rejects(readFile(reportPath), error => error.code === 'ENOENT');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI rejects non-decimal observed shaft syntax before reading output paths', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'must-not-exist.html');
    for (const observed of ['+2', '2e0', '2,']) {
      const result = await runCli(['threading-impact', sample, '--column', '1', '--observed-shafts', observed,
        '--output', output]);
      assert.notEqual(result.code, 0);
      assert.match(result.stderr, /observed-shafts/u);
    }
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI order-shafts requires a complete permutation and does not write rejected output', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'must-not-exist.wif');
    const result = await runCli(['order-shafts', sample, '--shaft-order', '4,4,2,1', '--output', output]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /完整置换/u);
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI refuses an infeasible bound without creating an output file', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'must-not-exist.wif');
    const result = await runCli(['reduce-treadles', sample, '--output', output, '--max-treadles', '3']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /不可行/u);
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI refuses path collisions and never overwrites existing output', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const output = path.join(directory, 'existing.wif');
    await writeFile(output, 'keep this file');
    const existing = await runCli(['reduce-treadles', sample, '--output', output]);
    assert.notEqual(existing.code, 0);
    assert.equal(await readFile(output, 'utf8'), 'keep this file');
    const collision = await runCli(['reduce-treadles', sample, '--output', output, '--report', output]);
    assert.notEqual(collision.code, 0);
    const sourceCollision = await runCli(['reduce-treadles', sample, '--output', output, '--report', sample]);
    assert.notEqual(sourceCollision.code, 0);
    assert.equal((await readFile(sample, 'utf8')).length > 0, true);
    const alternateOutput = path.join(directory, 'unused.wif');
    const existingReport = path.join(directory, 'existing.json');
    await writeFile(existingReport, 'keep report');
    const reportCollision = await runCli(['reduce-treadles', sample, '--output', alternateOutput, '--report', existingReport]);
    assert.notEqual(reportCollision.code, 0);
    assert.equal(await readFile(existingReport, 'utf8'), 'keep report');
    await assert.rejects(readFile(alternateOutput));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI preserves multi-shaft threading instead of rejecting equivalent nested arrays', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const input = path.join(directory, 'multi-thread.wif');
    const output = path.join(directory, 'multi-thread-reduced.wif');
    const source = (await readFile(sample, 'utf8')).replace('[THREADING]\r\n1=1\r\n', '[THREADING]\r\n1=1,2\r\n');
    await writeFile(input, source, 'utf8');
    const result = await runCli(['reduce-treadles', input, '--output', output]);
    assert.equal(result.code, 0, result.stderr);
    const sourceModel = parseWholeWif(source);
    const outputModel = parseWholeWif(await readFile(output, 'utf8'));
    assert.deepEqual(outputModel.threading, sourceModel.threading);
    assert.deepEqual(outputModel.effectiveLiftplan, sourceModel.effectiveLiftplan);
    assert.deepEqual(outputModel.cells, sourceModel.cells);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI rejects malformed UTF-8 without producing an output file', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const input = path.join(directory, 'invalid.wif');
    const output = path.join(directory, 'must-not-exist.wif');
    await writeFile(input, Buffer.from([0x5b, 0x57, 0x49, 0x46, 0x5d, 0x0a, 0xff]));
    const result = await runCli(['reduce-treadles', input, '--output', output]);
    assert.notEqual(result.code, 0);
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI help prints the supported local workflow without starting a search', async () => {
  const result = await runCli(['--help']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /--max-treadles/u);
  assert.match(result.stdout, /order-shafts/u);
  assert.match(result.stdout, /threading-impact/u);
  assert.match(result.stdout, /不会覆盖输入稿/u);
});

test('CLI rejects inputs above the 8 MiB whole-workbench WIF byte limit before solving', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const input = path.join(directory, 'large.wif');
    const output = path.join(directory, 'must-not-exist.wif');
    await writeFile(input, Buffer.alloc(8 * 1024 * 1024 + 1));
    const result = await runCli(['reduce-treadles', input, '--output', output]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /8 MiB/u);
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI replays a candidate review ZIP without adopting either WIF', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const current = await readFile(sample, 'utf8');
    const reviewText = JSON.stringify(reviewForUnchanged(current), null, 2) + '\n';
    const archive = await createCandidatePackage({currentWif: current, candidateWif: current, reviewText});
    const packagePath = path.join(directory, 'review.zip'); const reportPath = path.join(directory, 'review.json');
    await writeFile(packagePath, archive);
    const result = await runCli(['review-candidate', packagePath, '--report', reportPath, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const record = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(record.status, 'valid');
    assert.equal(record.adopted, false);
    assert.equal(record.containsWifText, false);
    assert.equal(record.packageSha256.length, 64);
    assert.equal(record.reviewVersion, 1);
    assert.equal(record.changedPicks, 0);
    assert.equal(record.changedCells, 0);
    assert.deepEqual(record.tieupChanges, []);
    assert.match(result.stdout, /"status":"valid"/u);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI replays a v2 tie-up ZIP and reports only verified derived changes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const current = ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
      'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'LIFTPLAN=yes', '[WEAVING]', 'Shafts=2',
      'Treadles=2', 'Rising Shed=yes', '[WARP]', 'Threads=4', '[WEFT]', 'Threads=4', '[THREADING]',
      '1=1', '2=2', '3=1', '4=2', '[TIEUP]', '1=1', '2=', '[TREADLING]', '1=1', '2=2', '3=1',
      '4=2', '[LIFTPLAN]', '1=1', '2=0', '3=1', '4=0', ''].join('\n');
    const candidate = replaceTieupAction(current, 2, [1]);
    const tieupChanges = [{treadle: 2, before: [], after: [1]}];
    const reviewText = JSON.stringify(reviewForTieupEdit(current, candidate, tieupChanges), null, 2) + '\n';
    const archive = await createCandidatePackage({currentWif: current, candidateWif: candidate, reviewText});
    const packagePath = path.join(directory, 'tieup-review.zip'); const reportPath = path.join(directory, 'verified.json');
    await writeFile(packagePath, archive);
    const originalPackage = await readFile(packagePath);
    const result = await runCli(['review-candidate', packagePath, '--report', reportPath, '--json']);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(await readFile(packagePath), originalPackage);
    const report = JSON.parse(await readFile(reportPath, 'utf8'));
    assert.equal(report.reviewVersion, 2);
    assert.equal(report.adopted, false);
    assert.equal(report.containsWifText, false);
    assert.equal(report.packageSha256.length, 64);
    assert.equal(report.changedPicks, 2);
    assert.equal(report.changedCells, 4);
    assert.deepEqual(report.tieupChanges, tieupChanges);
    assert.equal(JSON.stringify(report).includes('THREADING='), false);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI compare-wif gates on crossings rather than text and hashes the original bytes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const returned = path.join(directory, 'returned.wif');
    const sourceBefore = await readFile(sample);
    const args = ['compare-wif', sample, returned, '--require-same-crossings', '--float-limit', '5', '--json'];
    await writeFile(returned, sourceBefore);
    const exact = await runCli(args);
    assert.equal(exact.code, 0, exact.stderr);
    assert.equal(JSON.parse(exact.stdout).sameText, true);
    assert.equal(JSON.parse(exact.stdout).colorComparison.status, 'incomplete');
    assert.equal(JSON.parse(exact.stdout).colorComparison.counts.warp.unknownCurrent, 48);
    assert.equal(JSON.parse(exact.stdout).threadSettings.status, 'same');
    assert.equal(JSON.parse(exact.stdout).threadSettings.fields.length, 8);
    const correspondence = JSON.parse(exact.stdout).shaftCorrespondence;
    assert.equal(correspondence.status, 'unique');
    assert.equal(correspondence.basis, 'threading');
    assert.deepEqual(correspondence.order, [1, 2, 3, 4]);
    assert.deepEqual(await readFile(returned), sourceBefore);

    const returnedBefore = Buffer.from('\uFEFF' + sourceBefore.toString('utf8').replace(/^\uFEFF/u, '')
      .replace(/^Source Program=.*$/mu, 'Source Program=Compare WIF return fixture')
      .replace(/\r?\n/gu, '\r\n'), 'utf8');
    await writeFile(returned, returnedBefore);
    const equivalent = await runCli(args);
    assert.equal(equivalent.code, 0, equivalent.stderr);
    const record = JSON.parse(equivalent.stdout);
    assert.equal(record.status, 'compared');
    assert.equal(record.sameDimensions, true);
    assert.equal(record.sameCrossings, true);
    assert.equal(record.sameText, false);
    assert.equal(record.changedCellCount, 0);
    assert.equal(record.floatComparison.limit, 5);
    assert.equal(record.sourceWifSha256, hash(sourceBefore));
    assert.equal(record.returnedWifSha256, hash(returnedBefore));
    assert.equal(record.containsWifText, false);
    assert.doesNotMatch(equivalent.stdout, /\[WIF\]/u);
    assert.deepEqual(await readFile(sample), sourceBefore);
    assert.deepEqual(await readFile(returned), returnedBefore);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI compare-wif reports changed WIF thread properties without treating them as crossing changes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const sourcePath = path.join(directory, 'settings-source.wif');
    const returned = path.join(directory, 'settings-return.wif');
    const sourceText = (await readFile(sample, 'utf8')).replace(/\r\n?/gu, '\n')
      .replace('WEAVING=yes\n', 'WEAVING=yes\nWARP SPACING=yes\n')
      .replace(/(\[WARP\]\r?\nThreads=48\r?\n)/u, '$1Units=Inches\nSpacing=1\n')
      + '[WARP SPACING]\n2=0.5\n';
    const returnedText = sourceText.replace('Units=Inches', 'Units=Centimeters').replace('Spacing=1', 'Spacing=2.54')
      .replace('2=0.5', '2=1.27');
    await writeFile(sourcePath, sourceText);
    await writeFile(returned, returnedText);
    const result = await runCli(['compare-wif', sourcePath, returned, '--json']);
    assert.equal(result.code, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.sameCrossings, true);
    assert.equal(report.threadSettings.status, 'changed');
    const spacing = report.threadSettings.fields.find(field => field.id === 'warp-spacing');
    assert.equal(spacing.default.comparison.status, 'same');
    assert.equal(spacing.counts.changed, 0);
    assert.match(spacing.detail, /单位 Inches → Centimeters/u);
    assert.doesNotMatch(result.stdout, /\[WIF\]/u);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI compare-wif reports a one-pick change and gates crossing or dimension mismatches', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const returned = path.join(directory, 'one-pick-edited.wif');
    const report = path.join(directory, 'comparison.json');
    const sourceBefore = await readFile(sample);
    const sourceText = sourceBefore.toString('utf8');
    const returnedBefore = Buffer.from(sourceText.replace(/(\[TREADLING\]\r?\n)1=1(?=\r?\n)/u,
      (_match, header) => header + '1=2'));
    await writeFile(returned, returnedBefore);
    const args = ['compare-wif', sample, returned, '--json'];
    const result = await runCli(args);
    assert.equal(result.code, 0, result.stderr);
    const gated = await runCli([...args, '--require-same-crossings', '--report', report]);
    assert.equal(gated.code, 2, gated.stderr);
    const reportText = await readFile(report, 'utf8');
    for (const json of [result.stdout, gated.stdout, reportText]) {
      const record = JSON.parse(json);
      assert.equal(record.status, 'compared');
      assert.equal(record.sameDimensions, true);
      assert.equal(record.sameCrossings, false);
      assert.equal(record.sameText, false);
      assert.equal(record.changedCellCount, 24);
      assert.equal(record.containsWifText, false);
      assert.doesNotMatch(json, /\[WIF\]/u);
    }

    const shorter = path.join(directory, 'one-pick-shorter.wif');
    const shorterBefore = Buffer.from(sourceText.replace(/(\[WEFT\]\r?\n)Threads=24(?=\r?\n)/u, '$1Threads=23')
      .replace(/^24=4\r?\n(?=\r?\n\[NOTES\])/mu, ''));
    await writeFile(shorter, shorterBefore);
    const mismatch = await runCli(['compare-wif', sample, shorter, '--require-same-crossings', '--json']);
    assert.equal(mismatch.code, 2, mismatch.stderr);
    const record = JSON.parse(mismatch.stdout);
    assert.equal(record.status, 'compared');
    assert.equal(record.sameDimensions, false);
    assert.equal(record.changedCellCount, null);
    assert.deepEqual(await readFile(sample), sourceBefore);
    assert.deepEqual(await readFile(returned), returnedBefore);
    assert.deepEqual(await readFile(shorter), shorterBefore);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI compare-wif exits 1 on input or report errors without overwriting files', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const sourceBefore = await readFile(sample);
    const returned = path.join(directory, 'returned.wif');
    const malformed = path.join(directory, 'malformed.wif');
    const malformedBefore = Buffer.from([0x5b, 0x57, 0x49, 0x46, 0x5d, 0x0a, 0xff]);
    const existingReport = path.join(directory, 'existing.json');
    const noReport = path.join(directory, 'must-not-exist.json');
    await writeFile(returned, sourceBefore);
    await writeFile(malformed, malformedBefore);
    await writeFile(existingReport, 'keep report');
    for (const [label, input, report] of [
      ['malformed returned input', malformed, noReport],
      ['existing report', returned, existingReport],
      ['report would overwrite returned input', returned, returned],
      ['report parent is not a directory', returned, path.join(existingReport, 'child.json')],
    ]) {
      const result = await runCli(['compare-wif', sample, input, '--json', '--report', report]);
      assert.equal(result.code, 1, label + ': ' + result.stderr);
    }
    await assert.rejects(readFile(noReport), error => error.code === 'ENOENT');
    assert.equal(await readFile(existingReport, 'utf8'), 'keep report');
    assert.deepEqual(await readFile(sample), sourceBefore);
    assert.deepEqual(await readFile(returned), sourceBefore);
    assert.deepEqual(await readFile(malformed), malformedBefore);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI separately repairs only missing palette Entries and never overwrites the input', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const sample = path.join(root, 'public/floatkeeper/samples/weavedraft-diamond-liftplan.wif');
    const text = await readFile(sample, 'utf8');
    const source = path.join(directory, 'returned.wif');
    const output = path.join(directory, 'returned-repaired.wif');
    const rejected = path.join(directory, 'unused-table-copy.wif');
    const broken = text.replace('Entries=2\n', '');
    await writeFile(source, broken);
    const before = await readFile(source);
    const repair = await runCli(['repair-palette-entries', source, '--output', output, '--json']);
    assert.equal(repair.code, 0, repair.stderr);
    const report = JSON.parse(repair.stdout);
    assert.equal(report.status, 'written-unadopted-copy');
    assert.equal(report.containsWifText, false);
    assert.deepEqual(report.added, {section: 'COLOR PALETTE', key: 'Entries', value: 2});
    assert.deepEqual(report.restoredColors, {warp: 30, weft: 24});
    assert.equal(report.sameCore, true);
    const repaired = await readFile(output, 'utf8');
    assert.equal(repaired.replace('Entries=2\n', ''), broken);
    assert.deepEqual(await readFile(source), before);

    await writeFile(source, broken.replace('2=150,20,20', '2=150,20,20\n3=1,2,3'));
    const unsafe = await runCli(['repair-palette-entries', source, '--output', rejected, '--json']);
    assert.equal(unsafe.code, 1);
    await assert.rejects(readFile(rejected), error => error.code === 'ENOENT');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('CLI palette Entries repair preserves source bytes and returns a separately verifiable copy', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const original = await readFile(path.join(root, 'public/floatkeeper/samples/weavedraft-diamond-liftplan.wif'), 'utf8');
    const input = path.join(directory, 'broken-return.wif');
    const output = path.join(directory, 'repaired-return.wif');
    const revised = original.replace('Entries=2\n', '');
    const sourceBefore = Buffer.from(revised);
    await writeFile(input, revised);
    const command = await runCli(['repair-palette-entries', input, '--output', output, '--json']);
    assert.equal(command.code, 0, command.stderr);
    const result = JSON.parse(command.stdout);
    assert.equal(result.status, 'written-unadopted-copy');
    assert.equal(result.sameCore, true);
    assert.deepEqual(result.restoredColors, {warp: 30, weft: 24});
    assert.deepEqual(await readFile(input), sourceBefore);
    assert.equal(await readFile(output, 'utf8'), revised.replace('[COLOR PALETTE]\n', '[COLOR PALETTE]\nEntries=2\n'));
    const compare = await runCli(['compare-wif', input, output, '--json']);
    assert.equal(compare.code, 0, compare.stderr);
    const review = JSON.parse(compare.stdout);
    assert.equal(review.sameCrossings, true);
    assert.equal(review.colorComparison.status, 'incomplete');
    assert.equal(review.colorComparison.counts.warp.unknownReturned, 0);
    assert.equal(review.colorComparison.counts.warp.unknownCurrent, 30);
    const completeCompare = await runCli(['compare-wif', path.join(root, 'public/floatkeeper/samples/weavedraft-diamond-liftplan.wif'), output, '--json']);
    assert.equal(completeCompare.code, 0, completeCompare.stderr);
    const completeReview = JSON.parse(completeCompare.stdout);
    assert.equal(completeReview.sameCrossings, true);
    assert.equal(completeReview.colorComparison.status, 'compared');
    assert.equal(completeReview.colorComparison.counts.warp.changed, 0);
    assert.equal(completeReview.colorComparison.counts.weft.changed, 0);
    assert.equal(review.colorComparison.counts.warp.changed, 0);
    assert.equal(review.colorComparison.counts.weft.changed, 0);
    assert.deepEqual(await readFile(input), sourceBefore);

    await writeFile(input, revised.replace('2=150,20,20', '2=150,20,20\n3=1,2,3'));
    const blocked = await runCli(['repair-palette-entries', input, '--output', output, '--json']);
    assert.equal(blocked.code, 1);
    assert.equal(await readFile(output, 'utf8'), revised.replace('[COLOR PALETTE]\n', '[COLOR PALETTE]\nEntries=2\n'));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});
