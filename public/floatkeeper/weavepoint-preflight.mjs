export const WEAVEPOINT_HANDOFF_PROFILE = Object.freeze({
  version: '9',
  manual: 'https://www.weavepoint.com/wpoman/WeavePoint%209%20Manual.pdf#page=30',
  saveBothLabel: 'Save in both Tie-up and Liftplan format'
});

function invalid(message) { throw new TypeError(message); }

export function evaluateWeavePointReturn({declaredMode, preservation, returnedMode}) {
  if (!['tieup', 'liftplan'].includes(declaredMode) || !['current', 'both'].includes(preservation)
    || !['tieup', 'liftplan', 'both'].includes(returnedMode)) {
    invalid('WeavePoint 回导检查需要明确模式、保存方式和完整解析后的回导 WIF。');
  }
  const expectedMode = preservation === 'both' ? 'both' : declaredMode;
  const labels = {tieup: 'TIEUP + TREADLING', liftplan: 'LIFTPLAN', both: '两种表示'};
  const matches = returnedMode === expectedMode;
  return {status: matches ? 'match' : 'mismatch', expectedMode, returnedMode, matches,
    text: '预期回导表示：' + labels[expectedMode] + '；实际回导 WIF 含：' + labels[returnedMode] + '。'
      + (matches ? '两者相符。' : '两者不符，请核对目标软件的保存模式或导出选项。')
      + '这只检查导出文件包含的表示，不能证明 WeavePoint 实际载入了哪一种。'};
}

export function inspectWeavePointHandoff(model, {declaredMode = null, preservation = null, returnedMode = null} = {}) {
  if (!model || typeof model !== 'object' || !['tieup', 'liftplan', 'both'].includes(model.mode)
    || typeof model.risingShed !== 'boolean') invalid('WeavePoint 9 交接检查需要完整 WIF 解析结果。');
  const dual = model.mode === 'both';
  if (dual && declaredMode !== null && !['tieup', 'liftplan'].includes(declaredMode)) invalid('目标模式须明确为 Tie-up/Treadling 或 Liftplan。');
  if (dual && preservation !== null && !['current', 'both'].includes(preservation)) invalid('保存方式须为仅当前模式或同时保留两种表示。');
  const returnCheck = dual && declaredMode && preservation && returnedMode
    ? evaluateWeavePointReturn({declaredMode, preservation, returnedMode}) : null;
  return {
    profile: WEAVEPOINT_HANDOFF_PROFILE,
    status: dual ? 'dual' : 'single',
    declaredMode,
    preservation,
    returnCheck,
    modes: dual ? [
      {id: 'tieup', label: 'Tie-up / Treadling', text: '当前模式若为 Tie-up，将按 TIEUP + TREADLING 读取。'},
      {id: 'liftplan', label: 'Liftplan', text: '当前模式若为 Liftplan，将按 LIFTPLAN 读取。'}
    ] : [],
    summary: dual
      ? '当前 WIF 同时含一致的 TIEUP/TREADLING 与 LIFTPLAN；两份表示的逐梭受动综片已在本机解析时一致。'
      : model.mode === 'tieup'
        ? '当前 WIF 只有 TIEUP/TREADLING 表示；本文件不含独立 LIFTPLAN。'
        : '当前 WIF 只有 LIFTPLAN 表示；本文件不含 TIEUP/TREADLING。',
    saveInstruction: dual
      ? !declaredMode ? '先查看 WeavePoint 9 当前工作模式，再在这里如实选择 Tie-up/Treadling 或 Liftplan。'
        : !preservation ? '再声明本次要只保存当前模式，还是同时保留两种表示；不要靠默认值推断目标软件设置。'
          : preservation === 'both'
            ? '本次声明要保留两种表示：保存时需选择 “Save in both Tie-up and Liftplan format”。'
            : '本次声明只保留所选模式的表示；另一份表示不会列为预期回导内容。'
      : '本文件只有一种表示；本预检不推断目标软件会替你生成另一种表示。',
    claims: [
      '这是依据公开 WeavePoint 9 手册的事前提示，不会打开、上传或模拟 WeavePoint。',
      '它不判断综片物理方向、机台编号、组织审美、织机可织性或 CAD 往返兼容。'
    ]
  };
}
