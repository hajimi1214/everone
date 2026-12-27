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
