export const WEAVEPOINT_HANDOFF_PROFILE = Object.freeze({
  version: '9',
  manual: 'https://www.weavepoint.com/wpoman/WeavePoint%209%20Manual.pdf#page=30',
  saveBothLabel: 'Save in both Tie-up and Liftplan format'
});

function invalid(message) { throw new TypeError(message); }

export function inspectWeavePointHandoff(model) {
  if (!model || typeof model !== 'object' || !['tieup', 'liftplan', 'both'].includes(model.mode)
    || typeof model.risingShed !== 'boolean') invalid('WeavePoint 9 交接检查需要完整 WIF 解析结果。');
  const dual = model.mode === 'both';
  const mode = dual ? 'tieup' : model.mode;
  return {
    profile: WEAVEPOINT_HANDOFF_PROFILE,
    status: dual ? 'dual' : 'single',
    mode,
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
      ? '若要让 WIF 继续同时保留两份表示，保存时需在 WeavePoint 9 选择 “Save in both Tie-up and Liftplan format”。只保存当前模式可能丢失另一份表示。'
      : '本文件只有一种表示；本预检不推断目标软件会替你生成另一种表示。',
    claims: [
      '这是依据公开 WeavePoint 9 手册的事前提示，不会打开、上传或模拟 WeavePoint。',
      '它不判断综片物理方向、机台编号、组织审美、织机可织性或 CAD 往返兼容。'
    ]
  };
}
