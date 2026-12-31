import {parseWholeWif, MAX_SHAFTS_AND_TREADLES} from './whole-wif.mjs';

export const ADACAD_IMPORT_PROFILE = Object.freeze({
  version: '5.1.9',
  commit: '7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9',
  source: 'https://github.com/UnstableDesign/AdaCAD/blob/7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9/projects/ui/src/app/core/model/wif.ts',
  fileService: 'https://github.com/UnstableDesign/AdaCAD/blob/7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9/projects/ui/src/app/core/provider/file.service.ts',
  workspaceService: 'https://github.com/UnstableDesign/AdaCAD/blob/7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9/projects/ui/src/app/app.component.ts',
  uploadService: 'https://github.com/UnstableDesign/AdaCAD/blob/7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9/projects/ui/src/app/core/provider/upload.service.ts'
});

function add(findings, code, severity, text) {
  findings.push({code, severity, text});
}

function hasMulti(items) {
  return Array.isArray(items) && items.some(selection => Array.isArray(selection) && selection.length > 1);
}

function hasWideTieup(action) {
  return action.length > 1 && action.some(shaft => shaft > 9);
}

export function inspectAdaCadHandoff(model) {
  if (!model || typeof model !== 'object' || !['tieup', 'liftplan', 'both'].includes(model.mode)
    || typeof model.risingShed !== 'boolean' || !Array.isArray(model.threading)) {
    throw new TypeError('AdaCAD 交接检查需要完整解析过的单层 WIF。');
  }
  const findings = [];
  add(findings, 'FILE_UPLOAD', 'privacy',
    'WIF 导入会先上传所选文件到 Firebase Storage，再由服务读取；不要把没有上传授权的织稿交给此工具。登录状态还会尝试保存工作区到账户。');
  add(findings, 'SOURCE_REBUILD', 'warning',
    '该版本从提取后的织造结构重建 WIF，不保留原文件逐字节内容、注释或全部来源章节；不要把导出件当作原稿备份。');
  if (model.threading.some(end => Array.isArray(end) && end.length > 1)) {
    add(findings, 'MULTISHAFT_THREADING', 'loss',
      '穿入多片综的经线超出该版本所见解析器：每根经线只读取一个综号，组织可能改变。');
  }
  if (model.mode !== 'liftplan' && hasMulti(model.treadling)) {
    add(findings, 'MULTIPLE_TREADLES', 'loss',
      '一梭踩多个踏板超出该版本所见解析器：每个踏法条目只提取第一个编号，组织可能改变。');
  }
  if (model.mode !== 'liftplan' && model.tieup?.some(hasWideTieup)) {
    add(findings, 'MULTIDIGIT_TIEUP', 'loss',
      '系综同时含多片综与两位以上综号；该版本只从第 2 个逗号分隔编号起读取一位数，回存排序后也可能改错组织。');
  }
  const missingTieupRows = model.actionRowDiagnostics?.TIEUP?.missingRows;
  if (missingTieupRows && model.tieup.some((action, index) => !action.length && !missingTieupRows.includes(index + 1))) {
    add(findings, 'EMPTY_TIEUP_ROW', 'loss',
      '显式空系综条目可使该版本尝试访问不存在的第 0 综；用独立交换副本绕开，不要改原稿。');
  }
  if (model.mode !== 'tieup' && hasMulti(model.liftplan)) {
    add(findings, 'MULTIPLE_LIFTPLAN_SHAFTS', 'loss',
      '一梭选择多片受动综超出该版本所见解析器：每个提综条目只提取第一个编号，组织可能改变。');
  }
  if (!model.risingShed) {
    add(findings, 'SINKING_SHED', 'loss',
      '沉综方向在该版本所见导入路径中未进入 Loom 数据；其 WIF 导出固定写 Rising Shed=yes，方向往返未经验证。');
  }
  if (model.mode === 'both') {
    add(findings, 'DUAL_REPRESENTATION', 'warning',
      '该版本导入分支优先读取 TREADLING；第二份 LIFTPLAN 不作为独立一致性检查。');
  }
  return {profile: ADACAD_IMPORT_PROFILE, findings};
}

export function exportAdaCadStructure(source) {
  const original = parseWholeWif(source);
  if (original.threading.some(Array.isArray)) {
    throw new TypeError('AdaCAD 组织交换要求每根经线只穿一片综；此稿含多综穿经，不生成副本。');
  }
  const threadedShafts = [...new Set(original.threading)].sort((left, right) => left - right);
  let shafts = original.shafts;
  let emptyPicks = 0;
  const actions = new Map();
  const tieup = [];
  const treadling = original.effectiveLiftplan.map((selection, row) => {
    const active = new Set(selection);
    const rising = threadedShafts.filter(shaft => active.has(shaft) === original.risingShed);
    if (hasWideTieup(rising)) {
      throw new RangeError('第 ' + (row + 1) + ' 梭需同时升起 ' + rising.join('、')
        + ' 综。AdaCAD 5.1.9 回存可能截断多综系综中的两位及以上编号；不重编号，不生成副本。');
    }
    if (!rising.length) {
      emptyPicks += 1;
      return 0;
    }
    const key = rising.join(',');
    if (!actions.has(key)) {
      if (tieup.length === MAX_SHAFTS_AND_TREADLES) throw new RangeError('不同组织动作超过 512 个；不生成副本。');
      tieup.push(key);
      actions.set(key, tieup.length);
    }
    return actions.get(key);
  });
  if (!tieup.length) {
    if (!threadedShafts.length) throw new TypeError('来源稿没有可用的穿综；不生成空组织交换稿。');
    tieup.push(String(threadedShafts[0]));
  }
  const indexed = values => values.map((value, index) => (index + 1) + '=' + value).join('\n');
  const output = [
    '[WIF]\nVersion=1.1\nSource Program=EVERDAY Floatkeeper (AdaCAD 5.1.9 structure exchange)',
    '[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\nTIEUP=yes\nTREADLING=yes',
    '[WEAVING]\nShafts=' + shafts + '\nTreadles=' + tieup.length + '\nRising Shed=yes',
    '[WARP]\nThreads=' + original.columns, '[WEFT]\nThreads=' + original.rows,
    '[THREADING]\n' + indexed(original.threading), '[TIEUP]\n' + indexed(tieup), '[TREADLING]\n' + indexed(treadling)
  ].join('\n') + '\n';
  const confirmed = parseWholeWif(output);
  if (confirmed.mode !== 'tieup' || !confirmed.risingShed || confirmed.rows !== original.rows
    || confirmed.columns !== original.columns || confirmed.treadling.some(action => action.length > 1)
    || confirmed.threading.some((shaft, end) => shaft !== original.threading[end])
    || confirmed.cells.some((crossing, index) => crossing !== original.cells[index])) {
    throw new Error('组织交换副本未通过穿综与全部交点重读核验；不生成副本。');
  }
  return {source: output, rows: confirmed.rows, columns: confirmed.columns, shafts, treadles: tieup.length,
    shedConverted: !original.risingShed, emptyPicks};
}
