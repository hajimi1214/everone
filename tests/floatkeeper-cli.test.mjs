import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import test from 'node:test';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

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
  assert.match(result.stdout, /不会覆盖输入稿/u);
});

test('CLI rejects inputs above the whole-workbench WIF byte limit before solving', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'everday-floatkeeper-'));
  try {
    const input = path.join(directory, 'large.wif');
    const output = path.join(directory, 'must-not-exist.wif');
    await writeFile(input, Buffer.alloc(512 * 1024 + 1));
    const result = await runCli(['reduce-treadles', input, '--output', output]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /512 KiB/u);
    await assert.rejects(readFile(output));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});
