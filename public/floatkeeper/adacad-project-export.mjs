import {ADACAD_RECOVERY_LIMITS, readAdaCadDraftRecovery} from './adacad-recovery.mjs';
import {readAdaCadSavedColors} from './adacad-saved-colors.mjs';
import {recoverAdaCadSavedLoom} from './adacad-saved-loom.mjs';
import {parseWholeWifForSequenceRecord, readRawWifSections, WHOLE_WIF_LIMITS} from './whole-wif.mjs';

const saveVersion = '5.1.9';
const draftId = 10000001;
const draftName = 'Floatkeeper WIF';
const colorNames = ['COLOR PALETTE', 'COLOR TABLE', 'WARP COLORS', 'WEFT COLORS'];
const enabledFlag = /^(?:true|yes|on|1)$/iu;

function entries(raw) {
  return new Map((raw ?? '').split(/\r\n|\r|\n/u).slice(1).flatMap(line => {
    const text = line.split(';', 1)[0].trim();
    if (!text) return [];
    const divider = text.indexOf('=');
    const key = text.slice(0, divider).trim().toUpperCase();
    return [[/^\d+$/u.test(key) ? String(Number(key)) : key, text.slice(divider + 1).trim()]];
  }));
}

function colorError(reason) {
  throw new TypeError('AdaCAD .ada 颜色不能无损保存：' + reason + '。');
}

function colorIntegers(literal, arities, label) {
  if (typeof literal !== 'string') colorError(label + ' 缺失');
  const parts = literal.split(',', Math.max(...arities) + 1).map(value => value.trim());
  const values = parts.map(Number);
  if (!arities.includes(parts.length) || parts.some(part => !/^\d+$/u.test(part)) || !values.every(Number.isSafeInteger)) {
    colorError(label + ' 须为有效整数');
  }
  return values;
}

function material(id, name, [red, green, blue]) {
  const color = '#' + [red, green, blue].map(value => value.toString(16).padStart(2, '0')).join('');
  return {id, name, color, rgb: {r: red, g: green, b: blue}, insert: true, visible: true,
    stretch: 1, thickness: 100, diameter: 1, type: 0, notes: ''};
}

function readColors(source, {columns, rows}) {
  const sections = readRawWifSections(source);
  const contents = entries(sections.get('CONTENTS'));
  const enabled = name => enabledFlag.test(contents.get(name) ?? '');
  const section = name => entries(sections.get(name));
  const defaults = [section('WARP').get('COLOR'), section('WEFT').get('COLOR')];
  if (!colorNames.some(enabled) && defaults.every(value => value === undefined)) {
    return {preserved: false, warp: Array(columns).fill(0), weft: Array(rows).fill(1)};
  }
  if (!enabled('COLOR PALETTE') || !enabled('COLOR TABLE')) colorError('缺少已启用的调色板或颜色表');
  const metadata = section('COLOR PALETTE');
  const table = section('COLOR TABLE');
  if ((metadata.get('FORM') ?? 'RGB').toUpperCase() !== 'RGB') colorError('仅支持 RGB 调色板');
  const [count] = colorIntegers(metadata.get('ENTRIES'), [1], '[COLOR PALETTE].Entries');
  if (count < 1 || count > WHOLE_WIF_LIMITS.lines || table.size !== count) colorError('调色板槽数不完整或超限');
  const [minimum, maximum] = colorIntegers(metadata.get('RANGE'), [2], '[COLOR PALETTE].Range');
  if (minimum >= maximum) colorError('RGB 数值范围必须递增');
  const span = BigInt(maximum - minimum);
  const toRgb = (channels, label) => channels.map(channel => {
    if (channel < minimum || channel > maximum) colorError(label + ' 的通道超出 RGB 范围');
    const scaled = BigInt(channel - minimum) * 255n;
    if (scaled % span !== 0n) colorError(label + ' 的通道不能精确转换为八位 RGB');
    return Number(scaled / span);
  });
  const palette = Array.from({length: count}, (_, index) => {
    const label = '[COLOR TABLE] 槽 ' + (index + 1);
    return toRgb(colorIntegers(table.get(String(index + 1)), [3], label), label);
  });
  const assignment = (literal, label) => {
    const [slot, ...inline] = colorIntegers(literal, [1, 4], label);
    if (slot < 1 || slot > count) colorError(label + ' 引用无效调色板槽');
    if (inline.length && !sameList(toRgb(inline, label), palette[slot - 1])) {
      colorError(label + ' 的附带 RGB 与所引用的调色板槽不一致');
    }
    return slot - 1;
  };
  const mapping = (name, length, fallback) => {
    const ids = Array(length).fill(fallback === undefined ? null : assignment(fallback, '[' + name + '].Color'));
    const overrides = name + ' COLORS';
    if (enabled(overrides)) {
      for (const [key, value] of section(overrides)) {
        const label = '[' + overrides + '] ' + key;
        const [thread] = colorIntegers(key, [1], label);
        if (thread < 1 || thread > length) colorError(label + ' 超出线序');
        ids[thread - 1] = assignment(value, label);
      }
    }
    if (ids.includes(null)) colorError('有经线或纬梭未声明有效颜色');
    return ids;
  };
  return {preserved: true, materials: palette.map((rgb, index) => material(index, 'WIF color ' + (index + 1), rgb)),
    warp: mapping('WARP', columns, defaults[0]), weft: mapping('WEFT', rows, defaults[1])};
}

function sameList(left, right) {
  return left?.length === right.length && left.every((value, index) => value === right[index]);
}

function sameActions(left, right) {
  return left?.length === right.length && left.every((ids, index) => sameList(ids, right[index]));
}

function adaOrder(cells, columns) {
  return cells.map((_, index) => cells[index + columns - 1 - 2 * (index % columns)]);
}

function preflight(source, wif, colors, loomKind) {
  const save = JSON.parse(source);
  const [node] = save.nodes;
  const [tree] = save.tree;
  const [seed] = save.draft_nodes;
  const {compressed_draft: record, loom, loom_settings: settings} = seed;
  const invariant = (condition, label) => {
    if (!condition) throw new Error('AdaCAD .ada 回读核验失败：' + label + '。');
  };
  const {columns, rows, shafts, treadles} = wif;
  invariant(save.version === saveVersion && save.type === 'mixer' && save.nodes.length === 1
    && save.tree.length === 1 && save.draft_nodes.length === 1 && node.type === 'draft' && node.node_id === draftId
    && Number.isFinite(node.topleft?.x) && Number.isFinite(node.topleft?.y)
    && tree.node === draftId && tree.parent === -1 && tree.inputs.length === 0 && tree.outputs.length === 0
    && seed.node_id === draftId && seed.draft_id === draftId && record.id === draftId
    && seed.gen_name === draftName && record.gen_name === draftName && seed.ud_name === '' && record.ud_name === ''
    && seed.draft_visible === true && seed.draft_editing_source === 'loom' && seed.notes === '' && seed.scale === 1
    && [save.ops, save.notes, save.indexed_image_data].every(list => Array.isArray(list) && list.length === 0), '根节点结构');
  invariant(record.colSystemMapping.length === columns && record.colSystemMapping.every(id => id === 0)
    && record.rowSystemMapping.length === rows && record.rowSystemMapping.every(id => id === 0), '默认系统编号');
  const {recoverable, skipped} = readAdaCadDraftRecovery(source);
  const [saved] = recoverable;
  invariant(recoverable.length === 1 && skipped.length === 0 && saved.draftId === draftId && saved.nodeId === draftId
    && saved.columns === columns && saved.rows === rows && sameList(adaOrder(saved.cells, columns), wif.cells), '有序交点');
  const recovered = recoverAdaCadSavedLoom(loom, settings, saved);
  invariant(recovered.status === 'available', recovered.reason ?? '综踏动作');
  invariant(settings.type === loomKind && settings.frames === shafts && settings.treadles === (loomKind === 'frame' ? treadles : -1)
    && settings.epi === 12 && settings.ppi === 12 && settings.units === 'in'
    && recovered.kind === loomKind && recovered.shafts === shafts && recovered.treadles === treadles, '综踏尺寸与设置');
  const replay = parseWholeWifForSequenceRecord(recovered.source);
  invariant(replay.mode === wif.mode && replay.risingShed && sameList(replay.threading, wif.threading)
    && sameList(replay.cells, wif.cells) && (loomKind === 'frame'
      ? sameActions(replay.tieup, wif.tieup.map(ids => [...ids].sort((left, right) => left - right)))
        && sameActions(replay.treadling, wif.treadling)
      : sameActions(replay.liftplan, wif.liftplan)), '逐经穿综与逐梭动作');
  const restored = readAdaCadSavedColors(record, save.materials, columns, rows);
  invariant(seed.render_colors === colors.preserved, '颜色显示设置');
  if (!colors.preserved) {
    invariant(!Object.hasOwn(save, 'materials') && restored.status === 'missing'
      && record.colShuttleMapping.length === columns && record.colShuttleMapping.every(id => id === 0)
      && record.rowShuttleMapping.length === rows && record.rowShuttleMapping.every(id => id === 1), '无原稿颜色时的默认材料编号');
    return saved.cells.length;
  }
  const resolved = slots => slots.map(slot => restored.palette[slot - 1].materialId);
  invariant(restored.status === 'available', restored.reason ?? '逐线材料编号');
  invariant(sameList(resolved(restored.warp).reverse(), colors.warp)
    && sameList(resolved(restored.weft), colors.weft) && save.materials.length === colors.materials.length
    && save.materials.every((item, index) => item.id === index && item.color === colors.materials[index].color
      && ['r', 'g', 'b'].every(channel => item.rgb[channel] === colors.materials[index].rgb[channel]))
    && restored.palette.every(({materialId, rgb}) => sameList(rgb, Object.values(colors.materials[materialId].rgb))), '逐线材料编号与 RGB');
  return saved.cells.length;
}

export function createAdaCadProjectExport(currentWif, {includeDrawdown = false} = {}) {
  if (typeof includeDrawdown !== 'boolean') throw new TypeError('AdaCAD drawdown 缓存选项必须是布尔值。');
  const wif = parseWholeWifForSequenceRecord(currentWif);
  const {columns, rows, shafts, treadles} = wif;
  if (!wif.risingShed || wif.threading.some(Array.isArray)) {
    throw new TypeError('AdaCAD .ada 导出只支持升口且每根经线仅穿一片综的 WIF。');
  }
  const frame = wif.mode === 'tieup';
  if (!frame && (wif.mode !== 'liftplan' || wif.tieup !== null || treadles !== 0)) {
    throw new TypeError('AdaCAD .ada 导出只支持单一系综＋踏法，或不带踏板及系综的直提表；不能同时保存两套动作表示。');
  }
  const loomKind = frame ? 'frame' : 'direct';
  const colors = readColors(currentWif, wif);
  const links = frame ? wif.tieup.map(ids => new Set(ids)) : null;
  const loom = {
    threading: wif.threading.map(shaft => shaft - 1).reverse(),
    tieup: Array.from({length: shafts}, (_, shaft) => Array.from({length: frame ? treadles : shafts},
      (_, slot) => frame ? links[slot].has(shaft + 1) : shaft === slot)),
    treadling: (frame ? wif.treadling : wif.liftplan).map(ids => ids.length ? ids.map(id => id - 1) : [-1])
  };
  const save = {
    version: saveVersion, type: 'mixer',
    nodes: [{node_id: draftId, type: 'draft', topleft: {x: 0, y: 0}}],
    tree: [{node: draftId, parent: -1, inputs: [], outputs: []}],
    draft_nodes: [{node_id: draftId, draft_id: draftId, ud_name: '', gen_name: draftName, notes: '',
      draft_visible: true, draft_editing_source: 'loom', render_colors: colors.preserved, scale: 1, loom,
      loom_settings: {type: loomKind, frames: shafts, treadles: frame ? treadles : -1, epi: 12, ppi: 12, units: 'in'},
      compressed_draft: {id: draftId, ud_name: '', gen_name: draftName, warps: columns, wefts: rows,
        ...(includeDrawdown ? {compressed_drawdown: adaOrder(wif.cells, columns)} : {}),
        colShuttleMapping: [...colors.warp].reverse(),
        rowShuttleMapping: colors.weft, colSystemMapping: Array(columns).fill(0), rowSystemMapping: Array(rows).fill(0)}}],
    ops: [], notes: [], ...(colors.preserved ? {materials: colors.materials} : {}), indexed_image_data: []
  };
  const source = JSON.stringify(save);
  const verifiedCrossings = preflight(source, wif, colors, loomKind);
  return {source, byteLength: new TextEncoder().encode(source).byteLength, draftId, columns, rows, shafts, loomKind,
    verifiedCrossings, colorsPreserved: colors.preserved,
    storage: includeDrawdown ? 'loom-and-drawdown' : 'loom-only'};
}

function readProjectForAppend(source) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).byteLength > ADACAD_RECOVERY_LIMITS.bytes) {
    throw new RangeError('AdaCAD 工程必须是 32 MiB 内的本机 .ada 文件。');
  }
  const project = JSON.parse(source);
  if (project?.type !== 'mixer' || typeof project.version !== 'string'
    || !/^(?:4\.\d+\.\d+|5\.1\.[0-9])$/u.test(project.version) || Object.hasOwn(project, 'shuttles')) {
    throw new TypeError('追加仅支持 AdaCAD 4.x 或使用当前材料格式的 5.1.0–5.1.9 mixer 工程。');
  }
  const {nodes, tree, draft_nodes: drafts, materials} = project;
  if (![nodes, tree, drafts, project.ops].every(Array.isArray) || nodes.length !== tree.length
    || drafts.length >= ADACAD_RECOVERY_LIMITS.savedDrafts || nodes.length >= ADACAD_RECOVERY_LIMITS.savedDrafts
    || (materials !== undefined && (!Array.isArray(materials) || materials.length < 2
      || materials.some((item, index) => item?.id !== index)))) {
    throw new TypeError('原工程节点或材料列表不完整、编号不连续或超限，无法安全追加。');
  }
  const ids = new Set();
  for (const node of nodes) {
    if (!Number.isSafeInteger(node?.node_id) || node.node_id < 0 || ids.has(node.node_id)
      || !Number.isFinite(node.topleft?.x) || !Number.isFinite(node.topleft?.y)) {
      throw new TypeError('原工程节点重复、缺少编号或没有可用的坐标。');
    }
    ids.add(node.node_id);
  }
  const treeIds = new Set();
  const allDraftIds = new Set();
  for (const link of tree) {
    if (!ids.has(link?.node) || treeIds.has(link.node) || (link.parent !== -1 && !ids.has(link.parent))
      || ![link.inputs, link.outputs].every(list => Array.isArray(list) && list.every(edge => ids.has(edge?.tn)))) {
      throw new TypeError('原工程含重复或悬空连线，无法安全追加。');
    }
    treeIds.add(link.node);
  }
  for (const draft of drafts) {
    if (!ids.has(draft?.node_id) || allDraftIds.has(draft.node_id)) {
      throw new TypeError('原工程含重复或缺失的稿件节点。');
    }
    allDraftIds.add(draft.node_id);
  }
  if (project.ops.some(op => !ids.has(op?.node_id))) throw new TypeError('原工程含缺失的运算节点。');
  return {project, ids};
}

export function appendAdaCadProjectDraft(baseSource, currentWif, options = {}) {
  const {project, ids} = readProjectForAppend(baseSource);
  const exported = createAdaCadProjectExport(currentWif, options);
  const added = JSON.parse(exported.source);
  const [node] = added.nodes;
  const [link] = added.tree;
  const [draft] = added.draft_nodes;
  const saved = draft.compressed_draft;
  const reserved = new Set([...ids, ...project.draft_nodes.flatMap(item => [item.draft_id, item.draft?.id, item.compressed_draft?.id])]);
  let id = exported.draftId;
  while (reserved.has(id)) id += 1;
  node.node_id = link.node = draft.node_id = draft.draft_id = saved.id = id;
  node.topleft.x = Math.max(0, ...project.nodes.map(item => item.topleft.x)) + 600;
  node.topleft.y = Math.min(0, ...project.nodes.map(item => item.topleft.y));
  if (!Number.isFinite(node.topleft.x) || project.nodes.some(item => item.topleft.x >= node.topleft.x)) {
    throw new TypeError('原工程坐标超出可追加范围。');
  }
  const addedName = 'Floatkeeper WIF · ' + id;
  draft.ud_name = saved.ud_name = addedName;
  if (added.materials) {
    if (!project.materials && ids.size) throw new TypeError('原工程未明确保存调色板，不能追加有色稿而改变其默认材料。');
    const materials = project.materials ?? [];
    const offset = materials.length;
    for (const axis of ['colShuttleMapping', 'rowShuttleMapping']) saved[axis] = saved[axis].map(slot => slot + offset);
    project.materials = materials.concat(added.materials.map(item => ({...item, id: item.id + offset})));
  }
  const {nodes, tree, draft_nodes: drafts} = project;
  project.nodes = nodes.concat(node);
  project.tree = tree.concat(link);
  project.draft_nodes = drafts.concat(draft);
  const source = JSON.stringify(project);
  const byteLength = new TextEncoder().encode(source).byteLength;
  if (byteLength > ADACAD_RECOVERY_LIMITS.bytes) throw new RangeError('追加后的工程超过 32 MiB，不生成部分副本。');
  return {...exported, source, byteLength, draftId: id, draftName: addedName, originalNodes: nodes.length, originalOperations: project.ops.length};
}
