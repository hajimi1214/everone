#!/usr/bin/env node

import {createHash} from 'node:crypto';
import {access, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';
import {exportTreadleReductionWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {solveTreadleReduction} from '../public/floatkeeper/treadle-reduction.mjs';

const usage = '用法：\n  node bin/floatkeeper.mjs reduce-treadles INPUT.wif --output OUTPUT.wif [选项]\n\n'
  + '输入稿始终只读；不会覆盖输入稿或任何已有输出文件。\n\n'
  + '选项：\n  --report FILE.json      另存机器可读结果；不写入 WIF 文本\n'
  + '  --json                  将机器可读结果输出到标准输出\n'
  + '  --max-treadles N        踏板上限，默认 8\n  --max-pressed N         每梭最多同时踩 1 或 2 踏，默认 2\n'
  + '  --max-states N          最少踏数搜索状态预算，默认 50000\n'
  + 'WIF 文件大小上限为 512 KiB；输入稿只读，不覆盖已有输出。';

function fail(message) {
  throw new Error(message + '\n\n' + usage);
}

function integer(value, name, minimum, maximum) {
  if (!/^\d+$/u.test(value)) fail(name + ' 必须是整数。');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    fail(name + ' 必须在 ' + minimum + '–' + maximum + ' 之间。');
  }
  return parsed;
}

function parseArgs(argv) {
  if (argv[0] !== 'reduce-treadles' || !argv[1]) fail('必须提供 reduce-treadles 和输入 WIF。');
  const options = {input: argv[1], output: null, report: null, json: false, maxTreadles: 8, maxPressed: 2, maxStates: 50000};
  for (let index = 2; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--json') { options.json = true; continue; }
    const value = argv[++index];
    if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
    if (flag === '--output') options.output = value;
    else if (flag === '--report') options.report = value;
    else if (flag === '--max-treadles') options.maxTreadles = integer(value, flag, 1, 64);
    else if (flag === '--max-pressed') options.maxPressed = integer(value, flag, 1, 2);
    else if (flag === '--max-states') options.maxStates = integer(value, flag, 1, 50000);
    else fail('未知选项：' + flag);
  }
  if (!options.output) fail('必须用 --output 指定独立输出 WIF；不会覆盖输入稿。');
  return options;
}

function hash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sameArray(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function samePicks(left, right) {
  return left.length === right.length && left.every((pick, row) => sameArray(pick, right[row]));
}

function pathKey(value) {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function ensureVacant(value, label) {
  try {
    await access(value);
    fail(label + ' 已存在；CLI 不覆盖已有文件。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function verify(sourceModel, generatedSource) {
  const generated = parseWholeWif(generatedSource);
  if (generated.columns !== sourceModel.columns || generated.rows !== sourceModel.rows
    || generated.shafts !== sourceModel.shafts || generated.risingShed !== sourceModel.risingShed
    || !samePicks(generated.threading.map(shaft => Array.isArray(shaft) ? shaft : [shaft]),
      sourceModel.threading.map(shaft => Array.isArray(shaft) ? shaft : [shaft]))
    || !sameArray(generated.cells, sourceModel.cells)
    || generated.effectiveLiftplan.some((pick, row) => !sameArray(pick, sourceModel.effectiveLiftplan[row]))) {
    throw new Error('生成 WIF 未通过完整穿综、升沉方向、逐梭受动综片和全部交点核对；未写出输出。');
  }
  return generated;
}

function reportFor(options, source, model, result, output) {
  return {
    format: 'everday-floatkeeper-cli-result', formatVersion: 1, command: 'reduce-treadles',
    input: path.basename(options.input), output: result.status === 'feasible' ? path.basename(output) : null,
    sourceWifSha256: hash(source), status: result.status, columns: model.columns, rows: model.rows,
    shafts: model.shafts, risingShed: model.risingShed, maxTreadles: result.maxTreadles,
    maxPressed: result.maxPressed, distinctPatterns: result.distinctPatterns,
    ...(result.status === 'feasible' ? {
      generatedWifSha256: hash(result.source), actualTreadles: result.tieup.length,
      minimumTreadles: result.minimumTreadles, minimumProven: result.minimumProven,
      states: result.states, operations: result.operations
    } : {}),
    ...(result.proof ? {proof: result.proof} : {}),
    ...(result.reason ? {reason: result.reason} : {}),
    ...(result.minimumSearchReason ? {minimumSearchReason: result.minimumSearchReason} : {})
  };
}

function printResult(result, crossings) {
  if (result.status === 'feasible') {
    return '可行：' + result.actualTreadles + ' 踏；'
      + (result.minimumProven ? '已证明最少 ' + result.minimumTreadles + ' 踏' : '未证明最少')
      + '；' + result.columns + '×' + result.rows + '；已核对 ' + crossings + ' 个交点。';
  }
  return result.status === 'infeasible'
    ? '不可行：' + (result.proof ?? '有限约束内没有方案') + '。'
    : '未知：' + (result.reason ?? result.proof ?? '计算预算耗尽') + '；没有写出 WIF。';
}

export async function run(argv, {stdout = process.stdout} = {}) {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) {
    stdout.write(usage + '\n');
    return {help: true};
  }
  const options = parseArgs(argv);
  const inputKey = pathKey(options.input);
  const outputKey = pathKey(options.output);
  const reportKey = options.report ? pathKey(options.report) : null;
  if (reportKey && (reportKey === inputKey || reportKey === outputKey)) {
    fail('--report 必须与输入和输出 WIF 使用不同路径。');
  }
  if (inputKey === outputKey) fail('--output 必须与输入路径不同。');
  await ensureVacant(options.output, '--output');
  if (options.report) await ensureVacant(options.report, '--report');
  const bytes = await readFile(options.input);
  if (bytes.byteLength > 512 * 1024) fail('输入 WIF 超过 512 KiB 上限。');
  const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const model = parseWholeWif(source);
  const result = solveTreadleReduction(model, options);
  if (result.status !== 'feasible') {
    const report = reportFor(options, source, model, result, options.output);
    if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
    if (options.json) stdout.write(JSON.stringify(report) + '\n');
    else stdout.write(printResult(report, 0) + '\n');
    return report;
  }
  let outputModel = null;
  const generatedSource = exportTreadleReductionWif(source, result).source;
  outputModel = verify(model, generatedSource);
  await writeFile(options.output, generatedSource, {encoding: 'utf8', flag: 'wx'});
  result.source = generatedSource;
  const report = reportFor(options, source, model, result, options.output);
  if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write(printResult(report, outputModel?.cells.length ?? 0) + '\n');
  return report;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run(process.argv.slice(2)).catch(error => {
    process.stderr.write('Floatkeeper CLI 失败：' + error.message + '\n');
    process.exitCode = 1;
  });
}
