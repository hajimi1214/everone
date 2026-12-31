#!/usr/bin/env node

import {createHash} from 'node:crypto';
import {access, readFile, unlink, writeFile} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {parseWholeWif, MAX_WIF_BYTES, parseWholeWifForSequenceRecord, replaceLiftplan, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {solveLiftplanSequence, solveStrictLiftplanSequence} from '../public/floatkeeper/liftplan-sequence.mjs';
import {solveTreadlingSequence} from '../public/floatkeeper/sequence-repair.mjs';
import {exportOrderedShaftWif, exportTreadleReductionWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {solveTreadleReduction} from '../public/floatkeeper/treadle-reduction.mjs';
import {readCandidatePackage} from '../public/floatkeeper/candidate-package.mjs';
import {inspectCandidateReview} from '../public/floatkeeper/candidate-review.mjs';
import {compareThreadingImpact, createThreadingImpactHtml} from '../public/floatkeeper/threading-impact.mjs';
import {readReadingProgressPackage, readThreeWayMergePackage, MAX_HANDOFF_BYTES} from '../public/floatkeeper/handoff-package.mjs';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {createReadingIdentity} from '../public/floatkeeper/reading-bookmark.mjs';
import {parseReadingProgress} from '../public/floatkeeper/reading-progress.mjs';
import {createWifHandoffReview} from '../public/floatkeeper/handoff-review.mjs';
import {repairMissingPaletteEntries} from '../public/floatkeeper/palette-entries-repair.mjs';
import {convertToLiftplan} from '../public/floatkeeper/liftplan-export.mjs';
import {exportAdaCadStructure} from '../public/floatkeeper/adacad-preflight.mjs';
import {createThreeWayMergeRecord, verifyThreeWayMergeRecord} from '../public/floatkeeper/three-way-record.mjs';
import {createSequenceRecord, verifySequenceRecord} from '../public/floatkeeper/sequence-record.mjs';
import {verifyPeriodDiagnosticRecord} from '../public/floatkeeper/period-diagnostic.mjs';
import {createSequenceHandoffPackage, readSequenceHandoffPackage} from '../public/floatkeeper/sequence-handoff-package.mjs';
import {verifyShaftOrderTrialPackage} from '../public/floatkeeper/shaft-order-trial-package.mjs';

const usage = '用法：\n  node bin/floatkeeper.mjs reduce-treadles INPUT.wif --output OUTPUT.wif [选项]\n'
  + '  node bin/floatkeeper.mjs order-shafts INPUT.wif --shaft-order 4,3,2,1 --output OUTPUT.wif [报告选项]\n\n'
  + '  node bin/floatkeeper.mjs repair-palette-entries INPUT.wif --output OUTPUT.wif [--json]\n\n'
  + '  node bin/floatkeeper.mjs export-liftplan INPUT.wif --output OUTPUT.wif [--report REPORT.json] [--json]\n\n'
  + '  node bin/floatkeeper.mjs export-adacad-wif INPUT.wif --output OUTPUT.wif [--report REPORT.json] [--json]\n'
  + '  node bin/floatkeeper.mjs merge-wif BASE.wif LOCAL.wif RETURNED.wif --output OUTPUT.wif [选项]\n\n'
  + '  merge-wif 可重复指定 --use-returned-section WIF_SECTION，显式采用已审阅的 CAD 非动作节\n'
  + '  唯一一致的 TIEUP 踏板编号置换会从动作对照与求解记录中自动按完整受动综片集合对号\n'
  + '  merge-wif --returned-treadle-map CSV 显式对号：按 CAD 踏板号升序列出全部 1-based 本机踏板号\n'
  + '  merge-wif --inserted-pick N 仅在 CAD 回导稿恰好多一梭时使用；N 是操作者确认的 1-based 新梭号\n'
  + '  merge-wif --deleted-pick N 仅在 CAD 回导稿恰少一梭时使用；N 是操作者确认被删的 1-based 基线梭号\n'
  + '  node bin/floatkeeper.mjs verify-merge-wif BASE.wif LOCAL.wif RETURNED.wif RECORD.json [--json]\n\n'
  + '  node bin/floatkeeper.mjs verify-merge-package MERGE.zip [--json]\n\n'
  + '  node bin/floatkeeper.mjs verify-sequence-record INPUT.wif RECORD.json [--output CANDIDATE.wif] [--json]\n\n'
  + '  node bin/floatkeeper.mjs verify-shaft-order-trials SOURCE.wif TRIALS.zip [--json]\n\n'
  + '  node bin/floatkeeper.mjs verify-period-diagnostic INPUT.wif DIAGNOSTIC.json [--json]\n\n'
  + '  node bin/floatkeeper.mjs repair-sequence INPUT.wif --float-limit N --output CANDIDATE.wif --record RECORD.json [选项]\n'
  + '  repair-sequence --strict-two-axis 要求经纬全稿零罚分，不可行时不写候选；--action-domain 仅适用于原生提综 WIF\n'
  + '  --start-pick / --end-pick / --locked-picks 使用 1-based 梭号；--protected-region 为起止梭号:起止经号\n'
  + '  --max-changed-cells 设实际净改交点上限；候选可由 verify-sequence-record 独立重放\n\n'
  + '  node bin/floatkeeper.mjs package-sequence-record INPUT.wif RECORD.json --output HANDOFF.zip [--json]\n'
  + '  node bin/floatkeeper.mjs verify-sequence-package HANDOFF.zip [--output CANDIDATE.wif] [--json]\n\n'
  + '  node bin/floatkeeper.mjs review-candidate PACKAGE.zip [--report FILE.json] [--json]\n\n'
  + '输入稿始终只读；不会覆盖输入稿或任何已有输出文件。\n\n'
  + '选项：\n  --report FILE.json      另存机器可读结果；不写入 WIF 文本\n'
  + '  --json                  将机器可读结果输出到标准输出\n'
  + '  --shaft-order LIST     order-shafts 专用：织者侧到后梁依次填写源 WIF 综号\n'
  + '  --max-treadles N        reduce-treadles 踏板上限，默认 8\n  --max-pressed N         每梭最多同时踩 1 或 2 踏，默认 2\n'
  + '  --max-states N          最少踏数搜索状态预算，默认 50000\n'
  + '  review-candidate 只读校验候选 ZIP，不采用、不改写 WIF；报告不嵌入 WIF 文本。\n'
  + 'WIF 文件大小上限为 8 MiB；输入稿只读，不覆盖已有输出。';

const THREADING_IMPACT_USAGE = String.fromCharCode(10) + '  node bin/floatkeeper.mjs threading-impact INPUT.wif --column N --observed-shafts 1,4 --output CARD.html [报告选项]' + String.fromCharCode(10)
  + '  --column N              WIF 1-based 经线号' + String.fromCharCode(10)
  + '  --observed-shafts LIST  现场观测综片编号' + String.fromCharCode(10);
const PROGRESS_REVIEW_USAGE = String.fromCharCode(10) + '  node bin/floatkeeper.mjs review-progress PACKAGE.zip [--report FILE.json] [--json]' + String.fromCharCode(10);
const COMPARE_USAGE = '\n  node bin/floatkeeper.mjs compare-wif SOURCE.wif RETURNED.wif [--float-limit N]\n'
  + '    [--require-same-crossings] [--report FILE.json] [--json]\n'
  + '  --float-limit N            浮长检查上限 1–64 格，默认 3，不改变逐格门槛\n'
  + '  --require-same-crossings  须同尺寸、同坐标且逐格相同；否则仍给报告，退出码 2\n';

function fail(message) {
  throw new Error(message + String.fromCharCode(10, 10) + usage + THREADING_IMPACT_USAGE + PROGRESS_REVIEW_USAGE + COMPARE_USAGE);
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
  if (argv[0] === 'repair-palette-entries') {
    if (!argv[1]) fail('repair-palette-entries 必须提供要单独修补的 WIF。');
    const options = {command: argv[0], input: argv[1], output: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output') fail('未知选项：' + flag);
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail('--output 需要一个值。');
      options.output = value;
    }
    if (!options.output) fail('repair-palette-entries 必须指定一个新输出路径。');
    return options;
  }
  if (argv[0] === 'export-liftplan') {
    if (!argv[1]) fail('export-liftplan 必须提供要另存的输入 WIF。');
    const options = {command: argv[0], input: argv[1], output: null, report: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output' && flag !== '--report') fail('未知选项：' + flag);
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--output') options.output = value;
      else options.report = value;
    }
    if (!options.output) fail('export-liftplan 必须用 --output 指定独立 WIF；不会覆盖输入稿。');
    return options;
  }
  if (argv[0] === 'export-adacad-wif') {
    if (!argv[1]) fail('export-adacad-wif 必须提供要另存的输入 WIF。');
    const options = {command: argv[0], input: argv[1], output: null, report: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output' && flag !== '--report') fail('未知选项：' + flag);
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--output') options.output = value;
      else options.report = value;
    }
    if (!options.output) fail('export-adacad-wif 必须用 --output 指定独立 WIF；不会覆盖输入稿。');
    return options;
  }
  if (argv[0] === 'merge-wif') {
    if (argv.slice(1, 4).length !== 3 || argv.slice(1, 4).some(value => !value || value.startsWith('--'))) {
      fail('merge-wif 须提供共同基线、本机分支和回导分支三份 WIF。');
    }
    const options = {command: argv[0], base: argv[1], input: argv[2], returned: argv[3], output: null,
      report: null, json: false, floatLimit: 3, useReturned: [], lockedPicks: [], protectedRegions: [], returnedSections: [],
      returnedInsertionIndex: null, returnedDeletionIndex: null};
    for (let index = 4; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--output') options.output = value;
      else if (flag === '--report') options.report = value;
      else if (flag === '--float-limit') options.floatLimit = integer(value, flag, 1, 64);
      else if (flag === '--inserted-pick') options.returnedInsertionIndex = integer(value, flag, 1, 1024) - 1;
      else if (flag === '--deleted-pick') options.returnedDeletionIndex = integer(value, flag, 1, 1024) - 1;
      else if (flag === '--returned-treadle-map') {
        if (options.returnedTreadleMap !== undefined) fail(flag + ' 只能指定一次。');
        const tokens = value.split(',').map(token => token.trim());
        const map = tokens.map(Number);
        if (tokens.some(token => !/^\d+$/u.test(token))
          || map.some(id => !Number.isSafeInteger(id) || id < 1 || id > map.length)
          || new Set(map).size !== map.length) {
          fail(flag + ' 须为逗号分隔的 1-based 完整踏板排列（每个 1–N 的本机编号恰好一次）。');
        }
        options.returnedTreadleMap = map;
      } else if (flag === '--use-returned-section') options.returnedSections.push(value.trim().toUpperCase());
      else if (flag === '--use-returned' || flag === '--locked-picks') {
        const rows = value.split(',').map(token => token.trim());
        if (rows.some(token => !/^\d+$/u.test(token) || Number(token) < 1 || !Number.isSafeInteger(Number(token)))) {
          fail(flag + ' 须为逗号分隔的 1-based 正整数梭号。');
        }
        options[flag === '--use-returned' ? 'useReturned' : 'lockedPicks'] = rows.map(token => Number(token) - 1);
      } else if (flag === '--protected-region') {
        const parts = value.split(':').map(token => token.trim());
        if (parts.length !== 4 || parts.some(token => !/^\d+$/u.test(token) || Number(token) < 1 || !Number.isSafeInteger(Number(token)))) {
          fail('--protected-region 须为 START_ROW:END_ROW:START_COLUMN:END_COLUMN，均为 1-based 正整数。');
        }
        const [startRow, endRow, startColumn, endColumn] = parts.map(token => Number(token) - 1);
        if (startRow > endRow || startColumn > endColumn) fail('--protected-region 的起止范围无效。');
        options.protectedRegions.push({startRow, endRow, startColumn, endColumn});
      } else fail('未知选项：' + flag);
    }
    if (!options.output) fail('merge-wif 必须用 --output 指定独立输出 WIF；不会覆盖输入稿。');
    return options;
  }
  if (argv[0] === 'verify-merge-wif') {
    if (argv.slice(1, 5).length !== 4 || argv.slice(1, 5).some(value => !value || value.startsWith('--'))) {
      fail('verify-merge-wif 须提供基线、本机、回导三份 WIF 和合并记录 JSON。');
    }
    if (argv.slice(5).some(flag => flag !== '--json')) fail('verify-merge-wif 仅支持 --json。');
    return {command: argv[0], base: argv[1], input: argv[2], returned: argv[3], record: argv[4],
      json: argv.includes('--json')};
  }
  if (argv[0] === 'verify-merge-package') {
    if (!argv[1] || argv[1].startsWith('--')) fail('verify-merge-package 须提供三方合并 ZIP。');
    if (argv.slice(2).some(flag => flag !== '--json')) fail('verify-merge-package 仅支持 --json。');
    return {command: argv[0], input: argv[1], json: argv.includes('--json')};
  }
  if (argv[0] === 'verify-sequence-record') {
    if (argv.slice(1, 3).length !== 2 || argv.slice(1, 3).some(value => !value || value.startsWith('--'))) {
      fail('verify-sequence-record 须提供来源 WIF 与求解记录 JSON。');
    }
    const options = {command: argv[0], input: argv[1], record: argv[2], output: null, json: false};
    for (let index = 3; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output') fail('verify-sequence-record 仅支持 --output 与 --json。');
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail('--output 需要一个值。');
      options.output = value;
    }
    return options;
  }
  if (argv[0] === 'verify-shaft-order-trials') {
    if (argv.slice(1, 3).length !== 2 || argv.slice(1, 3).some(value => !value || value.startsWith('--'))) {
      fail('verify-shaft-order-trials 须提供来源 WIF 与方向假设 ZIP。');
    }
    if (argv.slice(3).some(flag => flag !== '--json')) fail('verify-shaft-order-trials 仅支持 --json。');
    return {command: argv[0], input: argv[1], archive: argv[2], json: argv.includes('--json')};
  }
  if (argv[0] === 'verify-period-diagnostic') {
    if (argv.slice(1, 3).length !== 2 || argv.slice(1, 3).some(value => !value || value.startsWith('--'))) {
      fail('verify-period-diagnostic 须提供来源 WIF 与周期诊断 JSON。');
    }
    if (argv.slice(3).some(flag => flag !== '--json')) fail('verify-period-diagnostic 仅支持 --json。');
    return {command: argv[0], input: argv[1], record: argv[2], json: argv.includes('--json')};
  }
  if (argv[0] === 'repair-sequence') {
    if (!argv[1] || argv[1].startsWith('--')) fail('repair-sequence 须提供来源 WIF。');
    const options = {command: argv[0], input: argv[1], output: null, record: null, json: false,
      floatLimit: null, startPick: 0, endPick: null, lockedPicks: [], protectedRegions: [],
      maxChangedCells: null, actionDomain: 'per-pick-single-shaft-toggle', actionDomainExplicit: false, strictTwoAxis: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json' || flag === '--strict-two-axis') {
        if (flag === '--json') options.json = true; else options.strictTwoAxis = true;
        continue;
      }
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--output') options.output = value;
      else if (flag === '--record') options.record = value;
      else if (flag === '--float-limit') options.floatLimit = integer(value, flag, 1, 64);
      else if (flag === '--start-pick') options.startPick = integer(value, flag, 1, 1024) - 1;
      else if (flag === '--end-pick') options.endPick = integer(value, flag, 1, 1024) - 1;
      else if (flag === '--max-changed-cells') options.maxChangedCells = integer(value, flag, 0, 1024 * 1024);
      else if (flag === '--action-domain') {
        if (!['per-pick-single-shaft-toggle', 'per-pick-original-shaft-subsets'].includes(value)) {
          fail('--action-domain 仅支持 per-pick-single-shaft-toggle 或 per-pick-original-shaft-subsets。');
        }
        options.actionDomain = value;
        options.actionDomainExplicit = true;
      } else if (flag === '--locked-picks') {
        const tokens = value.split(',').map(token => token.trim());
        if (tokens.some(token => !/^\d+$/u.test(token) || Number(token) < 1 || !Number.isSafeInteger(Number(token)))) {
          fail('--locked-picks 须为逗号分隔的 1-based 正整数梭号。');
        }
        options.lockedPicks = tokens.map(token => Number(token) - 1);
      } else if (flag === '--protected-region') {
        const parts = value.split(':').map(token => token.trim());
        if (parts.length !== 4 || parts.some(token => !/^\d+$/u.test(token)
          || Number(token) < 1 || !Number.isSafeInteger(Number(token)))) {
          fail('--protected-region 须为 START_ROW:END_ROW:START_COLUMN:END_COLUMN，均为 1-based 正整数。');
        }
        const [startRow, endRow, startColumn, endColumn] = parts.map(token => Number(token) - 1);
        if (startRow > endRow || startColumn > endColumn) fail('--protected-region 的起止范围无效。');
        options.protectedRegions.push({startRow, endRow, startColumn, endColumn});
      } else fail('未知选项：' + flag);
    }
    if (options.floatLimit === null) fail('repair-sequence 须明确指定 --float-limit。');
    if (!options.output || !options.record) fail('repair-sequence 须同时指定独立 --output WIF 和 --record JSON 路径。');
    return options;
  }
  if (argv[0] === 'package-sequence-record') {
    if (argv.slice(1, 3).length !== 2 || argv.slice(1, 3).some(value => !value || value.startsWith('--'))) {
      fail('package-sequence-record 须提供原 WIF 与完整求解记录。');
    }
    const options = {command: argv[0], input: argv[1], record: argv[2], output: null, json: false};
    for (let index = 3; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output') fail('package-sequence-record 仅支持 --output 与 --json。');
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail('--output 需要一个值。');
      options.output = value;
    }
    if (!options.output) fail('package-sequence-record 必须指定新建 ZIP 路径。');
    return options;
  }
  if (argv[0] === 'verify-sequence-package') {
    if (!argv[1] || argv[1].startsWith('--')) fail('verify-sequence-package 须提供序列交接 ZIP。');
    const options = {command: argv[0], input: argv[1], output: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag !== '--output') fail('verify-sequence-package 仅支持 --output 与 --json。');
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail('--output 需要一个值。');
      options.output = value;
    }
    return options;
  }
  if (argv[0] === 'compare-wif') {
    if (argv.slice(1, 3).length !== 2 || argv.slice(1, 3).some(value => !value || value.startsWith('--'))) {
      fail('compare-wif 须提供来源及回导两份 WIF。');
    }
    const options = {command: argv[0], input: argv[1], returned: argv[2], floatLimit: 3,
      requireSameCrossings: false, report: null, json: false};
    for (let index = 3; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag === '--require-same-crossings') { options.requireSameCrossings = true; continue; }
      if (flag !== '--report' && flag !== '--float-limit') fail('未知选项：' + flag);
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--report') options.report = value;
      else options.floatLimit = integer(value, flag, 1, 64);
    }
    return options;
  }
  if (argv[0] === 'review-progress') {
    if (!argv[1]) fail('review-progress 必须提供现场续织 ZIP。');
    const options = {command: argv[0], input: argv[1], output: null, report: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag === '--report') {
        const value = argv[++index];
        if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
        options.report = value; continue;
      }
      fail('未知选项：' + flag);
    }
    return options;
  }
  if (argv[0] === 'review-candidate') {
    if (!argv[1]) fail('review-candidate 必须提供候选审阅 ZIP。');
    const options = {command: argv[0], input: argv[1], output: null, report: null, json: false};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      if (flag === '--report') {
        const value = argv[++index];
        if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
        options.report = value; continue;
      }
      fail('未知选项：' + flag);
    }
    return options;
  }
  if (argv[0] === 'threading-impact') {
    if (!argv[1]) fail('threading-impact 必须提供输入文件。');
    const options = {command: argv[0], input: argv[1], output: null, report: null, json: false, column: null, observedShafts: null};
    for (let index = 2; index < argv.length; index += 1) {
      const flag = argv[index];
      if (flag === '--json') { options.json = true; continue; }
      const value = argv[++index];
      if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
      if (flag === '--output') options.output = value;
      else if (flag === '--report') options.report = value;
      else if (flag === '--column') options.column = integer(value, flag, 1, 512);
      else if (flag === '--observed-shafts') {
        const tokens = value.split(',').map(token => token.trim());
        if (tokens.some(token => !token.length || [...token].some(character => character < '0' || character > '9')
          || !Number.isSafeInteger(Number(token)) || Number(token) < 1)) fail('--observed-shafts 须为逗号分隔的正整数。');
        options.observedShafts = tokens.map(Number);
      } else fail('未知选项：' + flag);
    }
    if (!options.output) fail('threading-impact 必须用 --output 指定静态 HTML；不会覆盖已有文件。');
    if (options.column === null || !options.observedShafts?.length) fail('threading-impact 须同时提供 --column 和 --observed-shafts。');
    return options;
  }
  if (!['reduce-treadles', 'order-shafts'].includes(argv[0]) || !argv[1]) {
    fail('必须提供有效命令及其输入文件。');
  }
  const options = {command: argv[0], input: argv[1], output: null, report: null, json: false,
    maxTreadles: 8, maxPressed: 2, maxStates: 50000, shaftOrder: null};
  for (let index = 2; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--json') { options.json = true; continue; }
    const value = argv[++index];
    if (!value || value.startsWith('--')) fail(flag + ' 需要一个值。');
    if (flag === '--output') options.output = value;
    else if (flag === '--report') options.report = value;
    else if (flag === '--shaft-order') {
      if (options.command !== 'order-shafts') fail('--shaft-order 仅适用于 order-shafts。');
      const tokens = value.split(',').map(token => token.trim());
      if (tokens.some(token => !/^\d+$/u.test(token))) fail('--shaft-order 须为逗号分隔的正整数置换。');
      options.shaftOrder = tokens.map(Number);
    }
    else if (['--max-treadles', '--max-pressed', '--max-states'].includes(flag)) {
      if (options.command !== 'reduce-treadles') fail(flag + ' 仅适用于 reduce-treadles。');
      if (flag === '--max-treadles') options.maxTreadles = integer(value, flag, 1, 64);
      if (flag === '--max-pressed') options.maxPressed = integer(value, flag, 1, 2);
      if (flag === '--max-states') options.maxStates = integer(value, flag, 1, 50000);
    }
    else fail('未知选项：' + flag);
  }
  if (!options.output) fail('必须用 --output 指定独立输出 WIF；不会覆盖输入稿。');
  if (options.command === 'order-shafts' && !options.shaftOrder) fail('order-shafts 须用 --shaft-order 显式声明完整综位顺序。');
  return options;
}

function hash(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function overlengthPenalty(scan) {
  return scan.violations.reduce((sum, span) => sum + span.length - scan.limit, 0);
}

function hashBytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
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

async function readComparisonWif(file, label) {
  const bytes = await readFile(file);
  if (bytes.byteLength > MAX_WIF_BYTES) throw new RangeError(label + '超过 8 MiB 上限。');
  const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  return {sha256: hashBytes(bytes), text};
}

async function runPaletteEntriesRepair(options, stdout) {
  if (pathKey(options.input) === pathKey(options.output)) {
    fail('--output 必须与待修补的输入 WIF 使用不同路径。');
  }
  await ensureVacant(options.output, '--output');
  const bytes = await readFile(options.input);
  if (bytes.byteLength > MAX_WIF_BYTES) fail('输入 WIF 超过 8 MiB 上限。');
  const input = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const result = repairMissingPaletteEntries(input);
  await writeFile(options.output, result.source, {encoding: 'utf8', flag: 'wx'});
  const report = {format: 'everday-floatkeeper-palette-entries-repair', formatVersion: 1,
    command: options.command, status: 'written-unadopted-copy', containsWifText: false,
    input: path.basename(options.input), output: path.basename(options.output),
    inputSha256: hashBytes(bytes), outputSha256: hash(result.source), added: result.added,
    sameCore: result.sameCore, restoredColors: {...result.restoredColors},
    claims: ['Only COLOR PALETTE.Entries was added.',
      'The source WIF was read only; no project or current draft was adopted.',
      'This file-only repair does not prove target CAD, yarn, cloth, or loom compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已另存独立回导副本：增加 COLOR PALETTE.Entries=' + result.added.value
    + '；恢复读取 ' + result.restoredColors.warp + ' 根经线和 ' + result.restoredColors.weft
    + ' 梭颜色。输入未写入；不证明 CAD／织机兼容。\n');
  return report;
}

async function runLiftplanExport(options, stdout) {
  const inputKey = pathKey(options.input); const outputKey = pathKey(options.output);
  const reportKey = options.report ? pathKey(options.report) : null;
  if (inputKey === outputKey) fail('--output 必须与输入 WIF 使用不同路径。');
  if (reportKey && [inputKey, outputKey].includes(reportKey)) fail('--report 必须与输入和输出 WIF 使用不同路径。');
  await ensureVacant(options.output, '--output');
  if (options.report) await ensureVacant(options.report, '--report');
  const bytes = await readFile(options.input);
  if (bytes.byteLength > MAX_WIF_BYTES) fail('输入 WIF 超过 8 MiB 上限。');
  const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const result = convertToLiftplan(source);
  await writeFile(options.output, result.source, {encoding: 'utf8', flag: 'wx'});
  const report = {format: 'everone-floatkeeper-liftplan-export-cli-result', formatVersion: 1,
    command: options.command, status: 'written-unadopted-copy', containsWifText: false,
    input: path.basename(options.input), output: path.basename(options.output),
    inputSha256: hashBytes(bytes), outputSha256: hash(result.source),
    columns: result.columns, picks: result.rows, shafts: result.shafts,
    risingShed: result.risingShed, emptyPicks: result.emptyPicks,
    sameInterlacementVerified: true, claims: ['The source WIF was read only and no project was adopted.',
      'The exported WIF was fully reparsed and matched the source interlacement and effective liftplan.',
      'This file-only conversion does not prove target CAD or loom compatibility.']};
  if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已另存独立纯 LIFTPLAN WIF：' + result.columns + ' 经×' + result.rows + ' 梭；完整交织已重读核对；原稿未改。不证明目标软件或织机兼容。\n');
  return report;
}

async function runAdaCadStructureExport(options, stdout) {
  const inputKey = pathKey(options.input); const outputKey = pathKey(options.output);
  const reportKey = options.report ? pathKey(options.report) : null;
  if (inputKey === outputKey) fail('--output 必须与输入 WIF 使用不同路径。');
  if (reportKey && [inputKey, outputKey].includes(reportKey)) fail('--report 必须与输入和输出 WIF 使用不同路径。');
  await ensureVacant(options.output, '--output');
  if (options.report) await ensureVacant(options.report, '--report');
  const bytes = await readFile(options.input);
  if (bytes.byteLength > MAX_WIF_BYTES) fail('输入 WIF 超过 8 MiB 上限。');
  const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const converted = exportAdaCadStructure(source);
  await writeFile(options.output, converted.source, {encoding: 'utf8', flag: 'wx'});
  const report = {format: 'everone-floatkeeper-adacad-structure-cli-result', formatVersion: 1,
    command: options.command, status: 'written-unadopted-copy', containsWifText: false,
    input: path.basename(options.input), output: path.basename(options.output),
    inputSha256: hashBytes(bytes), outputSha256: hash(converted.source),
    columns: converted.columns, picks: converted.rows, shafts: converted.shafts,
    exchangeTreadles: converted.treadles, emptyPicks: converted.emptyPicks,
    risingShed: true, shedConverted: converted.shedConverted, sameInterlacementVerified: true,
    claims: ['The source WIF was read only; no project or current draft was adopted.',
      'The separate WIF retains source threading IDs and was reparsed against every source interlacement.',
      'The WIF omits source colors, notes, original tie-up/treadling intent, locks and protection masks.',
      'The structure exchange is not evidence of target-CAD, device or loom compatibility.']};
  if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已另存独立 AdaCAD 组织交换 WIF：' + report.columns + ' 经×' + report.picks
    + ' 梭；' + report.exchangeTreadles + ' 个交换踏板；' + report.emptyPicks
    + ' 梭零动作；交织已逐格重读；原稿未改。副本不含原纱色／备注／踏法意图，不证明目标软件或织机兼容。\n');
  return report;
}

function returnedTreadleMapSummary(map) {
  return map ? '；CAD 回导踏板对号（回导→基线／本机）：'
    + map.map((id, index) => (index + 1) + '→' + id).join('、') : '';
}

async function runThreeWayMerge(options, stdout) {
  const inputKeys = [options.base, options.input, options.returned].map(pathKey);
  const outputKey = pathKey(options.output); const reportKey = options.report ? pathKey(options.report) : null;
  if (inputKeys.includes(outputKey)) fail('--output 必须与三份输入 WIF 使用不同路径。');
  if (reportKey && [...inputKeys, outputKey].includes(reportKey)) fail('--report 必须与输入和输出 WIF 使用不同路径。');
  await ensureVacant(options.output, '--output');
  if (options.report) await ensureVacant(options.report, '--report');
  const base = await readComparisonWif(options.base, '共同基线 WIF');
  const local = await readComparisonWif(options.input, '本机分支 WIF');
  const returned = await readComparisonWif(options.returned, '回导分支 WIF');
  const {record, mergedSource} = await createThreeWayMergeRecord({baseWif: base.text, localWif: local.text,
    returnedWif: returned.text, returnedConflictRows: options.useReturned,
    returnedSections: options.returnedSections, lockedPicks: options.lockedPicks,
    protectedRegions: options.protectedRegions, floatLimit: options.floatLimit,
    returnedInsertionIndex: options.returnedInsertionIndex, returnedDeletionIndex: options.returnedDeletionIndex,
    returnedTreadleMap: options.returnedTreadleMap});
  await writeFile(options.output, mergedSource, {encoding: 'utf8', flag: 'wx'});
  const report = record;
  if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已另存三方合并 WIF：' + report.columns + ' 经×' + report.picks
    + (report.alignment ? ' 基线梭；CAD 回导梭 ' + report.alignment.returnedPicks + '，操作者指定第 '
      + report.alignment.returnedInsertedPick + ' 梭为新增梭。' : '')
    + ' 梭，自动汇合独立动作 ' + report.automaticallyComposedRows.length + ' 梭，选用 CAD 冲突 '
    + report.selectedReturnedRows.length + ' 梭；显式采用 CAD 节 '
    + (report.selectedReturnedSections.length ? report.selectedReturnedSections.map(name => '[' + name + ']').join('、') : '无')
    + '；未采用的 CAD 独有／双方不同非动作节 '
    + (report.sourceSectionChanges.returnedOnly.length + report.sourceSectionChanges.divergent.length
      - report.selectedReturnedSections.length) + ' 个留在本机文本版本'
    + returnedTreadleMapSummary(report.returnedTreadleMap)
    + '；输入未改，四份指纹与全稿扫描已写入复核记录。\n');
  return report;
}

async function runThreeWayMergeVerification(options, stdout) {
  const [base, local, returned] = await Promise.all([
    readComparisonWif(options.base, '共同基线 WIF'), readComparisonWif(options.input, '本机分支 WIF'),
    readComparisonWif(options.returned, '回导分支 WIF')]);
  const recordBytes = await readFile(options.record);
  if (recordBytes.byteLength > 1024 * 1024) fail('合并记录 JSON 超过 1 MiB 上限。');
  const recordText = new TextDecoder('utf-8', {fatal: true}).decode(recordBytes);
  const verified = await verifyThreeWayMergeRecord({baseWif: base.text, localWif: local.text,
    returnedWif: returned.text, recordText});
  const record = verified.record;
  const sourceSectionChanges = record.sourceSectionChanges
    ?? {localOnly: [], returnedOnly: [], converged: [], divergent: []};
  const report = {format: 'everone-floatkeeper-three-way-merge-verification', formatVersion: 1,
    status: 'verified', verified: true, containsWifText: false, columns: record.columns, picks: record.picks,
    floatLimit: record.floatLimit, baseSha256: record.base.sha256, localSha256: record.local.sha256,
    returnedSha256: record.returned.sha256, candidateSha256: record.candidate.sha256,
    automaticallyComposedRows: record.automaticallyComposedRows ?? [],
    sourceSectionChanges,
    selectedReturnedSections: record.selectedReturnedSections ?? [],
    selectedReturnedRows: record.selectedReturnedRows, keptLocalConflictRows: record.keptLocalConflictRows,
    ...(record.returnedTreadleMap ? {returnedTreadleMap: record.returnedTreadleMap} : {}),
    metrics: record.metrics,
    claims: ['The record exactly matches a replay from the three supplied WIF files.',
      'Verification does not authenticate authorship or prove target CAD/loom compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('三方合并记录核验通过：' + report.columns + ' 经×' + report.picks
    + ' 梭；重放确认自动汇合 ' + report.automaticallyComposedRows.length
    + ' 梭，显式采用 CAD 节 ' + (report.selectedReturnedSections.length
      ? report.selectedReturnedSections.map(name => '[' + name + ']').join('、') : '无')
    + returnedTreadleMapSummary(report.returnedTreadleMap)
    + '；四份指纹和全稿指标一致，未采用稿件。\n');
  return report;
}

async function runSequenceRecordVerification(options, stdout) {
  if (options.output && [options.input, options.record].some(file => pathKey(file) === pathKey(options.output))) {
    fail('--output 须与原 WIF 和求解记录使用不同路径。');
  }
  const [input, recordBytes] = await Promise.all([readComparisonWif(options.input, '原始 WIF'), readFile(options.record)]);
  if (recordBytes.byteLength > 2 * 1024 * 1024) fail('求解记录 JSON 超过 2 MiB 上限。');
  const recordText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(recordBytes);
  const replay = await verifySequenceRecord({source: input.text, recordText});
  if (options.output) {
    await writeFile(options.output, replay.candidateSource, {encoding: 'utf8', flag: 'wx'});
  }
  const record = replay.record;
  const report = {format: 'everone-floatkeeper-sequence-record-verification', version: 1,
    verified: true, containsWifText: false, columns: record.scope.columns, picks: record.scope.rows,
    floatLimit: record.scope.floatLimit, strictTwoAxisBound: record.scope.feasibility?.requireZeroPenalty === true,
    inputSha256: record.input.sha256, candidateSha256: record.candidate.sha256,
    minimumPenalty: record.result.minimumPenalty, minimumChangedCrossings: record.result.minimumChangedCrossings,
    candidateOverlengthSpans: record.result.candidateOverlengthSpans,
    candidateOutputWritten: options.output ? path.basename(options.output) : null,
    claims: ['The WIF input and complete bounded action domain were re-parsed and re-solved locally.',
      'The replayed full-draft metrics, protections, exact objective, candidate bytes and all record fields match.',
      'Verification does not authenticate authorship or prove target CAD, yarn or loom compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('求解记录重放通过：' + report.columns + ' 经×' + report.picks
    + ' 梭，F=' + report.floatLimit + '，罚分 ' + report.minimumPenalty
    + '，改格 ' + report.minimumChangedCrossings + '；'
    + (options.output ? '候选已另存为 ' + path.basename(options.output) + '。\n' : '未写出候选。\n'));
  return report;
}

async function runPeriodDiagnosticVerification(options, stdout) {
  const [input, recordBytes] = await Promise.all([readComparisonWif(options.input, '来源 WIF'), readFile(options.record)]);
  if (recordBytes.byteLength > 2 * 1024 * 1024) fail('周期诊断 JSON 超过 2 MiB 上限。');
  const recordText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(recordBytes);
  const replay = await verifyPeriodDiagnosticRecord({source: input.text, recordText});
  const record = replay.record;
  const report = {format: 'everone-floatkeeper-period-diagnostic-verification', version: 1,
    verified: true, containsWifText: false, columns: record.scope.columns, picks: record.scope.rows,
    preservedPickPeriod: record.scope.preservedPickPeriod, minimumPenalty: record.result.minimumPenalty,
    minimumChangedCrossings: record.result.minimumChangedCells, residualCounts: record.result.counts,
    spanWitnesses: record.result.spans.length, omittedSpanCount: record.result.omittedSpanCount,
    inputSha256: record.input.sha256,
    claims: ['The source WIF, period, finite action domain, bounds, locks and protected regions were replayed locally.',
      'The nearest-period diagnostic fields and listed span witnesses exactly match the replay.',
      'No candidate WIF is produced by this report; verification does not establish loom or physical suitability.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('周期诊断重放通过：' + report.columns + ' 经×' + report.picks + ' 梭，保留周期 '
    + report.preservedPickPeriod + '；最小罚分 ' + report.minimumPenalty + '，改格 '
    + report.minimumChangedCrossings + '；没有候选 WIF。\n');
  return report;
}

async function runShaftOrderTrialVerification(options, stdout) {
  const [source, archiveBytes] = await Promise.all([readComparisonWif(options.input, '来源 WIF'), readFile(options.archive)]);
  if (archiveBytes.byteLength > 32 * 1024 * 1024) fail('方向假设 ZIP 超过 32 MiB 上限。');
  const replay = await verifyShaftOrderTrialPackage({sourceWif: source.text, packageInput: new Uint8Array(archiveBytes)});
  const report = {format: 'everone-floatkeeper-shaft-order-trial-verification', version: 1,
    verified: true, containsWifText: false, sourceSha256: replay.report.source.sha256,
    columns: replay.report.source.columns, picks: replay.report.source.picks, shafts: replay.report.source.shafts,
    assumptions: replay.report.assumptions.map(assumption => ({archiveEntry: assumption.archiveEntry,
      sourceShaftOrder: assumption.sourceShaftOrder})),
    nearWifBytes: new TextEncoder().encode(replay.nearWif).byteLength,
    farWifBytes: new TextEncoder().encode(replay.farWif).byteLength,
    claims: ['The complete package manifest, both named WIF byte streams, review JSON and static HTML were checked.',
      'Both mappings were regenerated from the supplied source WIF and their re-parsed drawdowns match it.',
      'Verification does not identify the physical loom or select the correct target-CAD orientation.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('综位方向对照包重放通过：' + report.columns + ' 经×' + report.picks + ' 梭×' + report.shafts
    + ' 综；近侧／远侧两份假设均与来源逐格一致，实际方向未被推断。\n');
  return report;
}

async function runSequenceRepair(options, stdout) {
  const paths = [options.input, options.output, options.record].map(pathKey);
  if (paths.some((file, index) => paths.indexOf(file) !== index)) {
    fail('来源 WIF、候选 WIF 和求解记录必须使用三个不同路径。');
  }
  await ensureVacant(options.output, '--output');
  await ensureVacant(options.record, '--record');
  const input = await readComparisonWif(options.input, '来源 WIF');
  const model = parseWholeWifForSequenceRecord(input.text);
  const endPick = options.endPick ?? model.rows - 1;
  if (endPick >= model.rows) fail('--end-pick 超过来源 WIF 梭数。');
  if (model.mode !== 'liftplan' && options.actionDomainExplicit) {
    fail('--action-domain 仅适用于原生单一 LIFTPLAN WIF。');
  }
  if (model.mode !== 'liftplan' && options.maxChangedCells !== null) {
    fail('--max-changed-cells 仅适用于原生 LIFTPLAN WIF。');
  }
  const strictLiftplan = model.mode === 'liftplan' && options.strictTwoAxis && options.maxChangedCells === null;
  const solve = strictLiftplan ? solveStrictLiftplanSequence : model.mode === 'liftplan' ? solveLiftplanSequence : solveTreadlingSequence;
  const solved = solve(input.text, options.floatLimit, {startPick: options.startPick, endPick,
    lockedPicks: options.lockedPicks, protectedRegions: options.protectedRegions,
    ...(model.mode === 'liftplan' && options.actionDomainExplicit ? {actionDomain: options.actionDomain} : {}),
    ...(options.maxChangedCells === null ? {} : {maxChangedCells: options.maxChangedCells})});
  if (options.strictTwoAxis && solved.sequence.minimumPenalty !== 0) {
    fail('严格双向 F=' + options.floatLimit + ' 在本次动作域、范围、保护与资源预算内不可行；最低罚分 '
      + (solved.sequence.minimumPenalty ?? '未计算（已排除零罚分）') + '；没有写出候选 WIF 或求解记录。');
  }
  const candidateSource = model.mode === 'liftplan'
    ? replaceLiftplan(input.text, solved.liftplan) : replaceTreadling(input.text, solved.treadling);
  const candidateModel = parseWholeWifForSequenceRecord(candidateSource);
  const comparison = compareWholeDraft({columns: model.columns, rows: model.rows, cells: model.cells},
    {columns: candidateModel.columns, rows: candidateModel.rows, cells: candidateModel.cells},
    options.floatLimit, {includeChangedRows: true});
  if (comparison.changedCellCount !== solved.sequence.minimumChangedCells
    || overlengthPenalty(comparison.after) !== solved.sequence.minimumPenalty) {
    throw new Error('命令行候选与整稿复算不一致；没有输出候选 WIF。');
  }
  const evidence = options.strictTwoAxis ? {...solved.sequence, requireZeroPenalty: true} : solved.sequence;
  const record = await createSequenceRecord({source: input.text, candidateSource, model, candidateModel, evidence,
    comparison, beforePenalty: solved.beforePenalty, afterPenalty: solved.afterPenalty,
    lockedPicks: options.lockedPicks, protectedRegions: options.protectedRegions, changes: solved.changes});
  const recordText = JSON.stringify(record, null, 2) + '\n';
  let outputWritten = false;
  try {
    await writeFile(options.output, candidateSource, {encoding: 'utf8', flag: 'wx'});
    outputWritten = true;
    await writeFile(options.record, recordText, {encoding: 'utf8', flag: 'wx'});
  } catch (error) {
    if (outputWritten) await unlink(options.output).catch(() => {});
    throw error;
  }
  const report = {format: 'everone-floatkeeper-sequence-repair-cli-result', formatVersion: 1,
    command: options.command, status: 'written-unadopted-candidate', adopted: false, containsWifText: false,
    input: path.basename(options.input), output: path.basename(options.output), record: path.basename(options.record),
    columns: model.columns, picks: model.rows, floatLimit: options.floatLimit,
    strictTwoAxisBound: options.strictTwoAxis, minimumPenalty: record.result.minimumPenalty,
    changedPicks: record.result.changedPicks, changedCrossings: record.result.minimumChangedCrossings,
    inputOverlengthSpans: comparison.before.violationCount,
    candidateOverlengthSpans: comparison.after.violationCount,
    longestWarp: comparison.after.longestWarp, longestWeft: comparison.after.longestWeft,
    actionKind: model.mode === 'liftplan' ? 'LIFTPLAN' : 'TREADLING',
    changedPickDetails: solved.changes.map(change => ({pick: change.row + 1,
      beforeAction: [...change.before], afterAction: [...change.after], changedCrossings: change.changedCells})),
    inputSha256: record.input.sha256, candidateSha256: record.candidate.sha256,
    claims: ['The input WIF was read only; the separate candidate was fully reparsed and its crossing changes rescanned.',
      'The replayable sequence record specifies the finite action domain, editable picks, protections and exact objective.',
      'This offline calculation does not authenticate WIF authorship or prove CAD, loom, yarn or textile compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已另存 ' + model.columns + ' 经×' + model.rows + ' 梭候选：F=' + options.floatLimit
    + '，全稿罚分 ' + solved.beforePenalty + '→' + solved.afterPenalty + '，改 ' + solved.changes.length
    + ' 梭／' + comparison.changedCellCount + ' 格；候选未采用。来源未改，已附可重放求解记录。\n');
  return report;
}

async function runSequencePackageCreation(options, stdout) {
  if ([options.input, options.record].some(file => pathKey(file) === pathKey(options.output))) {
    fail('序列交接 ZIP 路径须与来源 WIF 和求解记录不同。');
  }
  await ensureVacant(options.output, '--output');
  const [input, bytes] = await Promise.all([readComparisonWif(options.input, '来源 WIF'), readFile(options.record)]);
  if (bytes.byteLength > 2 * 1024 * 1024) fail('求解记录 JSON 超过 2 MiB 上限。');
  const recordText = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const replay = await verifySequenceRecord({source: input.text, recordText});
  const archive = await createSequenceHandoffPackage({sourceWif: input.text, candidateWif: replay.candidateSource, recordText});
  await writeFile(options.output, archive, {flag: 'wx'});
  const report = {format: 'everone-floatkeeper-sequence-handoff-package', version: 1, created: true,
    containsWifText: true, package: path.basename(options.output), packageBytes: archive.byteLength,
    columns: replay.record.scope.columns, picks: replay.record.scope.rows,
    minimumPenalty: replay.record.result.minimumPenalty, minimumChangedCrossings: replay.record.result.minimumChangedCrossings,
    inputSha256: replay.record.input.sha256, candidateSha256: replay.record.candidate.sha256};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('已打包并复核序列交接 ZIP：原 WIF、候选、完整求解记录与 manifest；'
    + report.packageBytes + ' 字节；没有覆盖来源 WIF。\n');
  return report;
}

async function runSequencePackageVerification(options, stdout) {
  if (options.output && pathKey(options.input) === pathKey(options.output)) {
    fail('--output 须与序列交接 ZIP 使用不同路径。');
  }
  if (options.output) await ensureVacant(options.output, '--output');
  const bytes = await readFile(options.input);
  if (bytes.byteLength > MAX_HANDOFF_BYTES) fail('序列交接 ZIP 超过 32 MiB 上限。');
  const handoff = await readSequenceHandoffPackage(new Uint8Array(bytes));
  if (options.output) await writeFile(options.output, handoff.candidateWif, {encoding: 'utf8', flag: 'wx'});
  const record = handoff.replay.record;
  const report = {format: 'everone-floatkeeper-sequence-handoff-verification', version: 1,
    verified: true, containsWifText: false, package: path.basename(options.input), packageBytes: bytes.byteLength,
    columns: record.scope.columns, picks: record.scope.rows, floatLimit: record.scope.floatLimit,
    strictTwoAxisBound: record.scope.feasibility?.requireZeroPenalty === true,
    minimumPenalty: record.result.minimumPenalty, minimumChangedCrossings: record.result.minimumChangedCrossings,
    inputSha256: record.input.sha256, candidateSha256: record.candidate.sha256,
    candidateOutputWritten: options.output ? path.basename(options.output) : null,
    claims: ['Every stored archive payload matched manifest size and SHA-256.',
      'The complete sequence record was independently replayed and the exact candidate WIF was reproduced.',
      'Verification does not authenticate authorship or establish CAD, loom, yarn or physical compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('序列交接 ZIP 验证通过：manifest、来源指纹、动作域求解和候选 WIF 全部重放一致；'
    + (options.output ? '候选已另存为 ' + path.basename(options.output) + '。\n' : '未写出候选。\n'));
  return report;
}

async function runThreeWayMergePackageVerification(options, stdout) {
  const bytes = await readFile(options.input);
  if (bytes.byteLength > 32 * 1024 * 1024) fail('三方合并 ZIP 超过 32 MiB 上限。');
  const bundle = await readThreeWayMergePackage(new Uint8Array(bytes));
  const record = bundle.record;
  const sourceSectionChanges = record.sourceSectionChanges
    ?? {localOnly: [], returnedOnly: [], converged: [], divergent: []};
  const report = {format: 'everone-floatkeeper-three-way-merge-package-verification', formatVersion: 1,
    status: 'verified', verified: true, containsWifText: false,
    package: path.basename(options.input), packageBytes: bytes.byteLength,
    columns: record.columns, picks: record.picks, floatLimit: record.floatLimit,
    baseSha256: record.base.sha256, localSha256: record.local.sha256,
    returnedSha256: record.returned.sha256, candidateSha256: record.candidate.sha256,
    automaticallyComposedRows: record.automaticallyComposedRows ?? [],
    sourceSectionChanges,
    selectedReturnedSections: record.selectedReturnedSections ?? [],
    selectedReturnedRows: record.selectedReturnedRows,
    keptLocalConflictRows: record.keptLocalConflictRows,
    ...(record.returnedTreadleMap ? {returnedTreadleMap: record.returnedTreadleMap} : {}),
    metrics: record.metrics,
    files: Object.fromEntries(Object.entries(bundle.manifest.files).map(([name, metadata]) =>
      [name, {bytes: metadata.bytes, sha256: metadata.sha256}])),
    claims: ['Every ZIP payload hash matched its manifest entry.',
      'The three WIF inputs and bundled candidate were replayed against the bundled record.',
      'Verification does not authenticate authorship or prove target CAD/loom compatibility.']};
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else stdout.write('三方合并 ZIP 核验通过：' + report.columns + ' 经×' + report.picks
    + ' 梭；重放确认自动汇合 ' + report.automaticallyComposedRows.length
    + ' 梭，显式采用 CAD 节 ' + (report.selectedReturnedSections.length
      ? report.selectedReturnedSections.map(name => '[' + name + ']').join('、') : '无')
    + returnedTreadleMapSummary(report.returnedTreadleMap)
    + '；文件哈希与记录一致，未写出候选。\n');
  return report;
}

async function runWifComparison(options, stdout) {
  if (options.report) {
    const reportKey = pathKey(options.report);
    if ([options.input, options.returned].some(file => pathKey(file) === reportKey)) {
      fail('--report 须与两份输入 WIF 使用不同路径。');
    }
    await ensureVacant(options.report, '--report');
  }
  const source = await readComparisonWif(options.input, '来源 WIF');
  const returned = await readComparisonWif(options.returned, '回导 WIF');
  const review = createWifHandoffReview(source.text, returned.text, options.floatLimit);
  const firstRow = review.changedRows[0];
  const report = {format: 'everday-floatkeeper-wif-comparison-cli-result', formatVersion: 1,
    command: options.command, status: 'compared', containsWifText: false, adopted: false,
    input: path.basename(options.input), returned: path.basename(options.returned),
    sourceWifSha256: source.sha256, returnedWifSha256: returned.sha256,
    sourceDraft: review.before, returnedDraft: review.after,
    sameText: review.sameText, sameDimensions: review.sameDimensions, sameCrossings: review.sameCrossings,
    changedCellCount: review.changedCells, changedPickCount: review.sameDimensions ? review.changedRows.length : null,
    firstChangedCrossing: firstRow ? {pick: firstRow.row + 1, end: firstRow.ranges[0].start + 1} : null,
    structure: review.structure, threadSettings: review.physicalSettings, colorComparison: review.colorComparison,
    shaftCorrespondence: review.shaftCorrespondence,
    orientationHypotheses: review.orientationHypotheses, floatComparison: review.floatComparison,
    crossingGatePassed: options.requireSameCrossings ? review.sameCrossings === true : null};
  if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
  if (options.json) stdout.write(JSON.stringify(report) + '\n');
  else {
    const conclusion = !report.sameDimensions ? '尺寸不同，未作同坐标逐格比较。'
      : report.sameCrossings ? '同坐标组织逐格相同。'
        : '同坐标组织有 ' + report.changedCellCount + ' 格差异（' + report.changedPickCount + ' 梭）。';
    const differences = report.structure.filter(field => !field.same).map(field => field.label);
    const structure = differences.length ? '报告的结构／颜色差异：' + differences.join('、') + '。' : '';
    const gate = report.crossingGatePassed === false ? '未通过指定的逐格门槛。' : '';
    stdout.write(conclusion + structure + (report.threadSettings.status === 'same' ? '' : report.threadSettings.detail)
      + gate + '两稿均未改写；结果不是 CAD 或机台兼容认证。\n');
  }
  return report;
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
    format: 'everday-floatkeeper-cli-result', formatVersion: 1, command: options.command,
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

function reportForShaftOrder(options, source, model, converted) {
  return {
    format: 'everday-floatkeeper-cli-result', formatVersion: 1, command: options.command,
    input: path.basename(options.input), output: path.basename(options.output),
    sourceWifSha256: hash(source), generatedWifSha256: hash(converted.source), status: 'feasible',
    columns: model.columns, rows: model.rows, shafts: model.shafts, treadles: model.treadles,
    risingShed: model.risingShed, sourceShaftOrder: converted.sourceShaftOrder
  };
}

function reportForThreadingImpact(options, source, model, result) {
  return {format: 'everday-floatkeeper-threading-impact-cli-result', formatVersion: 1,
    command: options.command, input: path.basename(options.input), output: path.basename(options.output), containsWifText: false,
    sourceWifSha256: hash(source), columns: model.columns, rows: model.rows, shafts: model.shafts,
    risingShed: model.risingShed, column: result.column, expectedShafts: result.expectedShafts,
    observedShafts: result.observedShafts, changedPicks: result.changedPicks,
    changedCrossings: result.changedCrossings, totalPicks: result.totalPicks};
}

function reportForProgressReview(options, packageData, packageBytes, progress, identity) {
  return {format: 'everday-floatkeeper-reading-progress-cli-result', formatVersion: 1,
    command: options.command, input: path.basename(options.input), status: 'valid', adopted: false,
    containsWifText: false, packageSha256: hashBytes(packageBytes), sourceWifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, shafts: identity.shafts, risingShed: identity.risingShed,
    shaftOrder: identity.shaftOrder, mode: packageData.mode, completedThrough: progress.completedThrough,
    nextPick: progress.nextPick};
}

function reportForCandidateReview(options, packageData, result, packageBytes) {
  const currentModel = result.model; const candidate = result.candidate;
  return {format: 'everday-floatkeeper-candidate-review-cli-result', formatVersion: 1,
    command: options.command, input: path.basename(options.input), status: 'valid', adopted: false,
    containsWifText: false, packageSha256: hashBytes(packageBytes),
    reviewVersion: JSON.parse(packageData.reviewText).version,
    currentWifSha256: hash(packageData.currentWif), candidateWifSha256: hash(packageData.candidateWif),
    columns: currentModel.columns, rows: currentModel.rows, shafts: currentModel.shafts,
    treadles: currentModel.treadles, mode: currentModel.mode, risingShed: currentModel.risingShed,
    changedPicks: candidate.changes.length, changedCells: candidate.comparison.changedCellCount,
    beforePenalty: candidate.beforePenalty, afterPenalty: candidate.afterPenalty,
    tieupChanges: candidate.tieupChanges?.map(change => ({treadle: change.treadle,
      before: [...change.before], after: [...change.after]})) ?? []};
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
    stdout.write(THREADING_IMPACT_USAGE);
    stdout.write(PROGRESS_REVIEW_USAGE);
    stdout.write(COMPARE_USAGE);
    return {help: true};
  }
  const options = parseArgs(argv);
  if (options.command === 'repair-palette-entries') return runPaletteEntriesRepair(options, stdout);
  if (options.command === 'export-liftplan') return runLiftplanExport(options, stdout);
  if (options.command === 'export-adacad-wif') return runAdaCadStructureExport(options, stdout);
  if (options.command === 'merge-wif') return runThreeWayMerge(options, stdout);
  if (options.command === 'verify-merge-wif') return runThreeWayMergeVerification(options, stdout);
  if (options.command === 'repair-sequence') return runSequenceRepair(options, stdout);
  if (options.command === 'verify-sequence-record') return runSequenceRecordVerification(options, stdout);
  if (options.command === 'verify-period-diagnostic') return runPeriodDiagnosticVerification(options, stdout);
  if (options.command === 'verify-shaft-order-trials') return runShaftOrderTrialVerification(options, stdout);
  if (options.command === 'package-sequence-record') return runSequencePackageCreation(options, stdout);
  if (options.command === 'verify-sequence-package') return runSequencePackageVerification(options, stdout);
  if (options.command === 'verify-merge-package') return runThreeWayMergePackageVerification(options, stdout);
  if (options.command === 'compare-wif') return runWifComparison(options, stdout);
  if (options.command === 'review-progress') {
    const inputKey = pathKey(options.input); const reportKey = options.report ? pathKey(options.report) : null;
    if (reportKey === inputKey) fail('--report 必须与现场续织 ZIP 使用不同路径。');
    if (options.report) await ensureVacant(options.report, '--report');
    const bytes = await readFile(options.input);
    if (bytes.byteLength > 32 * 1024 * 1024) fail('现场续织 ZIP 超过 32 MiB 上限。');
    const packageData = await readReadingProgressPackage(new Uint8Array(bytes));
    const sheet = createPickSheet(packageData.currentWif, 3,
      packageData.shaftOrder === null ? {} : {shaftOrder: packageData.shaftOrder});
    const identity = await createReadingIdentity(packageData.currentWif, sheet);
    const progressIdentity = {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
      risingShed: identity.risingShed, shaftOrder: identity.shaftOrder};
    const progress = parseReadingProgress(packageData.progressText, progressIdentity);
    const report = reportForProgressReview(options, packageData, bytes, progress, identity);
    if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + String.fromCharCode(10), {encoding: 'utf8', flag: 'wx'});
    if (options.json) stdout.write(JSON.stringify(report) + String.fromCharCode(10));
    else stdout.write('有效：现场续织包；' + report.columns + '×' + report.rows + '；已登记 ' + report.completedThrough + ' 梭；下一梭 ' + (report.nextPick + 1) + '。' + String.fromCharCode(10));
    return report;
  }
  if (options.command === 'review-candidate') {
    const inputKey = pathKey(options.input); const reportKey = options.report ? pathKey(options.report) : null;
    if (reportKey === inputKey) fail('--report 必须与候选审阅 ZIP 使用不同路径。');
    if (options.report) await ensureVacant(options.report, '--report');
    const bytes = await readFile(options.input);
    if (bytes.byteLength > 32 * 1024 * 1024) fail('候选审阅 ZIP 超过 32 MiB 上限。');
    const packageData = await readCandidatePackage(new Uint8Array(bytes));
    const result = inspectCandidateReview({currentWif: packageData.currentWif,
      candidateWif: packageData.candidateWif, reviewText: packageData.reviewText,
      currentSha256: hash(packageData.currentWif), candidateSha256: hash(packageData.candidateWif)});
    const report = reportForCandidateReview(options, packageData, result, bytes);
    if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
    if (options.json) stdout.write(JSON.stringify(report) + '\n');
    else stdout.write('有效：候选审阅 v' + report.reviewVersion + '；' + report.columns + '×' + report.rows
      + '；改动 ' + report.changedPicks + ' 梭／' + report.changedCells + ' 格；未采用。\n');
    return report;
  }
  if (options.command === 'threading-impact') {
    const inputKey = pathKey(options.input);
    const outputKey = pathKey(options.output);
    const reportKey = options.report ? pathKey(options.report) : null;
    if (reportKey && (reportKey === inputKey || reportKey === outputKey)) fail('--report 必须与输入和输出文件使用不同路径。');
    if (inputKey === outputKey) fail('--output 必须与输入路径不同。');
    await ensureVacant(options.output, '--output');
    if (options.report) await ensureVacant(options.report, '--report');
    const bytes = await readFile(options.input);
    if (bytes.byteLength > MAX_WIF_BYTES) fail('输入 WIF 超过 8 MiB 上限。');
    const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    const model = parseWholeWif(source);
    const result = compareThreadingImpact({threading: model.threading, effectiveLiftplan: model.effectiveLiftplan,
      risingShed: model.risingShed, column: options.column - 1, observedShafts: options.observedShafts,
      shaftCount: model.shafts});
    const html = createThreadingImpactHtml({sourceSha256: hash(source), columns: model.columns, rows: model.rows, result});
    await writeFile(options.output, html, {encoding: 'utf8', flag: 'wx'});
    const report = reportForThreadingImpact(options, source, model, result);
    if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + String.fromCharCode(10), {encoding: 'utf8', flag: 'wx'});
    if (options.json) stdout.write(JSON.stringify(report) + String.fromCharCode(10));
    else stdout.write('已生成单根经线影响卡：第 ' + result.column + ' 根；影响 ' + result.changedPicks + ' / ' + result.totalPicks + ' 梭；未改写 WIF。' + String.fromCharCode(10));
    return report;
  }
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
  if (bytes.byteLength > MAX_WIF_BYTES) fail('输入 WIF 超过 8 MiB 上限。');
  const source = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const model = parseWholeWif(source);
  if (options.command === 'order-shafts') {
    const converted = exportOrderedShaftWif(source, options.shaftOrder);
    const checked = parseWholeWif(converted.source);
    const sourceToTarget = new Map(options.shaftOrder.map((shaft, position) => [shaft, position + 1]));
    const expected = model.effectiveLiftplan.map(pick => pick.map(shaft => sourceToTarget.get(shaft))
      .sort((left, right) => left - right));
    if (checked.columns !== model.columns || checked.rows !== model.rows || checked.shafts !== model.shafts
      || checked.risingShed !== model.risingShed || checked.treadles !== model.treadles
      || checked.cells.some((value, index) => value !== model.cells[index])
      || checked.effectiveLiftplan.some((pick, row) => !sameArray(pick, expected[row]))) {
      throw new Error('综位重排未通过独立命令层的逐格复核；未写出输出。');
    }
    await writeFile(options.output, converted.source, {encoding: 'utf8', flag: 'wx'});
    const report = reportForShaftOrder(options, source, model, converted);
    if (options.report) await writeFile(options.report, JSON.stringify(report, null, 2) + '\n', {encoding: 'utf8', flag: 'wx'});
    if (options.json) stdout.write(JSON.stringify(report) + '\n');
    else stdout.write('可行：综号按声明顺序重排；' + model.columns + '×' + model.rows + '；已核对 '
      + checked.cells.length + ' 个交点，源 WIF 与踏序保持不变。\n');
    return report;
  }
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
  run(process.argv.slice(2)).then(report => {
    if (report.crossingGatePassed === false) process.exitCode = 2;
  }).catch(error => {
    process.stderr.write('Floatkeeper CLI 失败：' + error.message + '\n');
    process.exitCode = 1;
  });
}
