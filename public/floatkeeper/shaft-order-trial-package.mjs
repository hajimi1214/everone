import {readHandoffBytes, readStoredEntries, zipStored, MAX_HANDOFF_BYTES} from './handoff-package.mjs';
import {exportOrderedShaftWif} from './shaft-reduction-export.mjs';
import {parseWholeWifForSequenceRecord} from './whole-wif.mjs';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const payloadNames = ['shaft-1-near.wif', 'shaft-1-far.wif', 'review.json', 'review.html'];
const packageNames = [...payloadNames, 'manifest.json'];

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function sourceIdentity(source) {
  if (typeof source !== 'string' || !source.length) throw new TypeError('方向试包需要非空来源 WIF。');
  const bytes = encoder.encode(source);
  if (bytes.byteLength > 8 * 1024 * 1024) throw new RangeError('来源 WIF 超过 8 MiB。');
  return {bytes, sha256: await digest(bytes)};
}

function sameArray(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

function expectedOrderModel(sourceModel, shaftOrder, converted) {
  const effectiveLiftplan = sourceModel.effectiveLiftplan.map(pick => pick.map(shaft => shaftOrder.indexOf(shaft) + 1)
    .sort((left, right) => left - right));
  if (!converted || converted.shafts !== sourceModel.shafts || converted.rows !== sourceModel.rows
    || converted.columns !== sourceModel.columns || converted.risingShed !== sourceModel.risingShed
    || !sameArray(converted.cells, sourceModel.cells)
    || !Array.isArray(converted.effectiveLiftplan)
    || converted.effectiveLiftplan.some((pick, row) => !sameArray(pick, effectiveLiftplan[row]))) {
    throw new RangeError('方向试包的 WIF 重编号没有通过完整组织和综片重映射复核。');
  }
}

async function expectedTrial(sourceWif) {
  const source = await sourceIdentity(sourceWif);
  const model = parseWholeWifForSequenceRecord(sourceWif);
  if (model.shafts < 2) throw new RangeError('至少需要 2 片综才能比较综 1 近侧／远侧假设。');
  const nearOrder = Array.from({length: model.shafts}, (_unused, index) => index + 1);
  const farOrder = [...nearOrder].reverse();
  const near = exportOrderedShaftWif(sourceWif, nearOrder);
  const far = exportOrderedShaftWif(sourceWif, farOrder);
  expectedOrderModel(model, nearOrder, near);
  expectedOrderModel(model, farOrder, far);
  const nearBytes = encoder.encode(near.source);
  const farBytes = encoder.encode(far.source);
  const report = {format: 'everone-floatkeeper-shaft-order-trial', version: 1,
    source: {sha256: source.sha256, columns: model.columns, picks: model.rows, shafts: model.shafts},
    assumptions: [
      {archiveEntry: 'shaft-1-near.wif', title: '已确认源 WIF 综 1 在织者侧最近位置', sourceShaftOrder: nearOrder},
      {archiveEntry: 'shaft-1-far.wif', title: '已确认源 WIF 综 1 在最远位置', sourceShaftOrder: farOrder}],
    claims: ['Both WIF variants were independently reparsed and retain every modeled source drawdown crossing.',
      'WIF Notes and other untouched text are preserved; free-text shaft references may still use the original source numbering.',
      'The two orderings are explicit physical hypotheses, not detected machine or CAD behavior.',
      'The original WIF is not embedded. The receiver must supply the exact source WIF matching source.sha256.',
      'This is not a loom instruction, physical compatibility certificate or automatic choice of the correct variant.']};
  const reviewText = JSON.stringify(report, null, 2) + '\n';
  const reviewHtml = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>综 1 近侧／远侧 WIF 假设对照</title><style>body{max-width:48rem;margin:3rem auto;padding:0 1rem;font:1rem/1.7 system-ui,sans-serif;color:#19251d}code{overflow-wrap:anywhere}.warning{padding:1rem;background:#f2eee4;border-left:4px solid #b87537}li{margin:.6rem 0}</style>'
    + '<h1>综 1 近侧／远侧假设对照</h1><p>来源 WIF SHA-256：<code>' + source.sha256 + '</code></p>'
    + '<p>' + model.columns + ' 经 × ' + model.rows + ' 梭 × ' + model.shafts + ' 综。两份 WIF 只重新映射综号；本机复核确认其交点格网均与来源完全相同。</p>'
    + '<ol><li><strong>已确认综 1 在织者侧最近：</strong>打开 <code>shaft-1-near.wif</code>。</li>'
    + '<li><strong>已确认综 1 在最远位置：</strong>打开 <code>shaft-1-far.wif</code>。</li></ol>'
    + '<p>源 WIF 的 NOTES 和其它未改文本会保留；其中的自由文本综号可能仍引用原编号，交接前请检查。</p>'
    + '<p class="warning">分别导入目标 CAD 并核对组织／实体综位置。工单只是一个工作流报告；本包不探测织机或 CAD，也不会替你选哪种顺序。方向无把握时不要直接上机。原来源 WIF 未打包。</p></html>\n';
  return {source, model, nearWif: near.source, farWif: far.source, report, reviewHtml,
    payloads: [['shaft-1-near.wif', nearBytes], ['shaft-1-far.wif', farBytes],
      ['review.json', encoder.encode(reviewText)], ['review.html', encoder.encode(reviewHtml)]]};
}

export async function createShaftOrderTrialPackage({sourceWif}) {
  const expected = await expectedTrial(sourceWif);
  const files = {};
  for (const [name, bytes] of expected.payloads) files[name] = {bytes: bytes.length, sha256: await digest(bytes)};
  const manifest = {format: 'everone-floatkeeper-shaft-order-trial-package', version: 1,
    files, semantics: 'Two separately named shaft-renumbering hypotheses. Neither is selected or certified for a physical loom.'};
  const manifestBytes = encoder.encode(JSON.stringify(manifest, null, 2) + '\n');
  const archive = zipStored([...expected.payloads, ['manifest.json', manifestBytes]]);
  if (archive.byteLength > MAX_HANDOFF_BYTES) throw new RangeError('方向假设 ZIP 超过 32 MiB。');
  return archive;
}

export async function readShaftOrderTrialPackage(input) {
  const bytes = await readHandoffBytes(input);
  const entries = readStoredEntries(bytes, packageNames, null, packageNames.length);
  let manifest;
  let report;
  try {
    manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
    report = JSON.parse(decoder.decode(entries.get('review.json')));
  } catch { throw new TypeError('方向假设 ZIP 的 manifest 或复核报告无法解析。'); }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)
    || manifest.format !== 'everone-floatkeeper-shaft-order-trial-package' || manifest.version !== 1
    || !manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)
    || Object.keys(manifest.files).length !== payloadNames.length
    || payloadNames.some(name => !Object.hasOwn(manifest.files, name))
    || !report || typeof report !== 'object' || Array.isArray(report)
    || report.format !== 'everone-floatkeeper-shaft-order-trial' || report.version !== 1
    || !report.source || !/^[0-9a-f]{64}$/u.test(report.source.sha256)
    || !Number.isSafeInteger(report.source.columns) || report.source.columns < 1 || report.source.columns > 1024
    || !Number.isSafeInteger(report.source.picks) || report.source.picks < 1 || report.source.picks > 1024
    || !Number.isSafeInteger(report.source.shafts) || report.source.shafts < 2
    || !Array.isArray(report.assumptions) || report.assumptions.length !== 2) {
    throw new TypeError('方向假设 ZIP 的版本、尺寸或来源假设无效。');
  }
  for (const name of payloadNames) {
    const content = entries.get(name);
    const metadata = manifest.files[name];
    if (!metadata || metadata.bytes !== content.length || !/^[0-9a-f]{64}$/u.test(metadata.sha256)
      || await digest(content) !== metadata.sha256) throw new RangeError('方向假设 ZIP 的 ' + name + ' 文件清单不匹配。');
  }
  if (report.assumptions[0].archiveEntry !== 'shaft-1-near.wif'
    || report.assumptions[1].archiveEntry !== 'shaft-1-far.wif'
    || !sameArray(report.assumptions[0].sourceShaftOrder, Array.from({length: report.source.shafts}, (_unused, index) => index + 1))
    || !sameArray(report.assumptions[1].sourceShaftOrder, [...report.assumptions[0].sourceShaftOrder].reverse())) {
    throw new RangeError('方向假设 ZIP 中的正序／倒序声明不一致。');
  }
  const nearWif = decoder.decode(entries.get('shaft-1-near.wif'));
  const farWif = decoder.decode(entries.get('shaft-1-far.wif'));
  const near = parseWholeWifForSequenceRecord(nearWif);
  const far = parseWholeWifForSequenceRecord(farWif);
  if (near.shafts !== report.source.shafts || far.shafts !== report.source.shafts
    || near.columns !== report.source.columns || far.columns !== report.source.columns
    || near.rows !== report.source.picks || far.rows !== report.source.picks
    || near.cells.some((value, index) => value !== far.cells[index])) {
    throw new RangeError('两份方向假设 WIF 的已解析格网或尺寸不一致。');
  }
  return {verifiedPackage: true, report, nearWif, farWif, reviewHtml: decoder.decode(entries.get('review.html')),
    manifest};
}

export async function verifyShaftOrderTrialPackage({sourceWif, packageInput}) {
  const supplied = await readShaftOrderTrialPackage(packageInput);
  const expected = await readShaftOrderTrialPackage(await createShaftOrderTrialPackage({sourceWif}));
  if (expected.report.source.sha256 !== supplied.report.source.sha256
    || JSON.stringify(expected.report) !== JSON.stringify(supplied.report)
    || expected.nearWif !== supplied.nearWif || expected.farWif !== supplied.farWif
    || expected.reviewHtml !== supplied.reviewHtml
    || JSON.stringify(expected.manifest) !== JSON.stringify(supplied.manifest)) {
    throw new RangeError('方向假设 ZIP 与原 WIF 的精确近／远侧重映射重算不同。');
  }
  return {...supplied, verified: true};
}
