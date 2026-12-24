import { applyOperations, analyzePairing, solvePairing, validateModel } from './engine.mjs';

const $ = id => document.getElementById(id);
function clone(value) { return structuredClone(value); }
function option(label, value, selected) { const item = document.createElement('option'); item.textContent = label; item.value = String(value); item.selected = value === selected; return item; }
function matchingText(matching, model) { return matching.leftToRight.map((right, left) => model.left[left].label + '—' + model.right[right].label).join(' · '); }
function setStatus(message, kind = '') { $('status').textContent = message; $('status').className = 'status ' + kind; }
function baseModel() {
  return { size: 4, left: [{ id: 0, label: '甲', preferences: [0, 1, 2, 3] }, { id: 1, label: '乙', preferences: [1, 0, 3, 2] }, { id: 2, label: '丙', preferences: [0, 1, 2, 3] }, { id: 3, label: '丁', preferences: [1, 0, 3, 2] }], right: [{ id: 0, label: '一', preferences: [1, 0, 2, 3] }, { id: 1, label: '二', preferences: [0, 1, 3, 2] }, { id: 2, label: '三', preferences: [2, 3, 0, 1] }, { id: 3, label: '四', preferences: [3, 2, 1, 0] }], target: { left: 0, right: 0 } };
}
const presets = {
  split: baseModel(),
  unique: { ...baseModel(), right: baseModel().right.map((entry, index) => ({ ...entry, preferences: index === 0 ? [0, 1, 2, 3] : entry.preferences })) },
  impossible: { ...baseModel(), target: { left: 0, right: 2 } }
};
let model = clone(presets.split);
let result = null;
let dirty = true;
let revision = 0;
let worker = null;
let candidateIndex = 0;
let undoModel = null;

function ready() { return Boolean(result && !dirty && !worker); }
function renderTargets() {
  $('target-left').replaceChildren(...model.left.map(entry => option(entry.label, entry.id, model.target.left)));
  $('target-right').replaceChildren(...model.right.map(entry => option(entry.label, entry.id, model.target.right)));
}
function oppositeLabel(side, index) { return model[side === 'left' ? 'right' : 'left'][index].label; }
function renderSide(side) {
  const host = $(side + '-editor'); host.replaceChildren();
  model[side].forEach(entry => {
    const row = document.createElement('div'); row.className = 'preference-row'; row.append(Object.assign(document.createElement('span'), { className: 'person-label', textContent: entry.label }));
    const list = document.createElement('div'); list.className = 'rank-list';
    entry.preferences.forEach((choice, rank) => {
      const chip = document.createElement('span'); chip.className = 'rank-chip'; chip.append(document.createTextNode((rank + 1) + ' ' + oppositeLabel(side, choice)));
      if (rank < entry.preferences.length - 1) { const swap = document.createElement('button'); swap.type = 'button'; swap.textContent = '↔'; swap.title = '与下一顺位交换'; swap.setAttribute('aria-label', entry.label + '：将第 ' + (rank + 1) + ' 顺位与下一顺位交换'); swap.addEventListener('click', () => { const next = entry.preferences[rank + 1]; entry.preferences[rank + 1] = entry.preferences[rank]; entry.preferences[rank] = next; markDirty('偏好顺序已改变。'); }); chip.append(swap); }
      list.append(chip);
    });
    row.append(list); host.append(row);
  });
}
function renderEditors() { renderSide('left'); renderSide('right'); renderTargets(); }
function updateActions() {
  const active = ready();
  $('solve').disabled = Boolean(worker);
  $('export-model').disabled = !active; $('export-evidence').disabled = !active;
  $('edit-candidate').disabled = !active || result.breaking.status !== 'found'; $('adopt').disabled = !active || result.breaking.status !== 'found'; $('undo').disabled = !undoModel || Boolean(worker);
  $('results').classList.toggle('stale', dirty);
}
function markDirty(message) { revision += 1; if (worker) worker.terminate(); worker = null; dirty = true; renderEditors(); updateActions(); setStatus(message + ' 请重新计算；旧结果不可回放或导出。', 'warn'); }
function targetPair(resultValue = result) { return resultValue.model.target; }
function renderEvidence() {
  const analysis = result; const target = targetPair(analysis); const state = analysis.target;
  $('results').hidden = false; $('stable-count').textContent = analysis.matchings.length; $('target-state').textContent = state.forced ? '锁定' : state.possible ? '可变' : '不可能'; $('forced-count').textContent = analysis.pairStates.flat().filter(entry => entry.forced).length;
  $('target-summary').textContent = state.forced ? '目标配对 ' + analysis.model.left[target.left].label + '—' + analysis.model.right[target.right].label + ' 出现在全部稳定结果中；这是偏好集合的共同结论。' : state.possible ? '目标配对 ' + analysis.model.left[target.left].label + '—' + analysis.model.right[target.right].label + ' 只出现在部分稳定结果中；选择某一个算法，不能把它说成唯一答案。' : '目标配对 ' + analysis.model.left[target.left].label + '—' + analysis.model.right[target.right].label + ' 不出现在任何稳定结果中；它不是本模型下的稳定选择。';
  $('left-proposing').textContent = matchingText(analysis.leftProposing, analysis.model); $('right-proposing').textContent = matchingText(analysis.rightProposing, analysis.model);
  $('matching-list').replaceChildren(); analysis.matchings.forEach((matching, index) => { const item = document.createElement('div'); item.className = 'matching-item' + (matching.leftToRight[target.left] === target.right ? ' highlight' : ''); item.textContent = (index + 1) + ' / ' + analysis.matchings.length + '　' + matchingText(matching, analysis.model); $('matching-list').append(item); });
  const grid = $('pair-grid'); grid.style.setProperty('--size', String(analysis.model.size)); grid.replaceChildren(); analysis.pairStates.forEach((row, left) => row.forEach((pair, right) => { const cell = document.createElement('div'); cell.className = 'pair-cell ' + pair.status; cell.setAttribute('role', 'cell'); cell.append(Object.assign(document.createElement('span'), { className: 'pair-head', textContent: analysis.model.left[left].label + ' × ' + analysis.model.right[right].label })); cell.append(Object.assign(document.createElement('strong'), { textContent: pair.forced ? '锁定' : pair.possible ? '可变' : '不可能' })); grid.append(cell); }));
  $('edit-summary').textContent = analysis.breaking.status === 'already-forced' ? '不用交换。目标配对已经被所有稳定结果锁定。' : analysis.breaking.status === 'found' ? '至少交换 ' + analysis.breaking.minimumEdits + ' 个相邻顺位。完整检查更少的交换均未锁定目标；共有 ' + analysis.breaking.count + ' 组并列最小方案。' : '两步相邻交换以内没有锁定方案；这不是任意修改都无解的结论。';
  $('edit-levels').replaceChildren(); analysis.breaking.levels.forEach(level => { const row = document.createElement('tr'); if (level.forcedCount) row.className = 'success-row'; [level.edits, level.candidates, level.stableRange[0] + '–' + level.stableRange[1], level.forcedCount].forEach(value => { const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell); }); $('edit-levels').append(row); });
  $('edit-panel').hidden = analysis.breaking.status !== 'found'; candidateIndex = 0; const candidates = analysis.breaking.status === 'found' ? analysis.breaking.witnesses : []; $('edit-candidate').replaceChildren(...candidates.map((entry, index) => option((index + 1) + ' / ' + candidates.length + ' · ' + entry.labels.join('；'), index, 0))); renderEditCandidate();
}
function renderEditCandidate() { if (!result || result.breaking.status !== 'found') return; const witness = result.breaking.witnesses[candidateIndex]; $('edit-description').textContent = witness.labels.join('\n'); $('edit-witness').textContent = '交换后仍有 ' + witness.stableCount + ' 个稳定结果，但目标配对在其中全部出现。'; }
function solve(nextModel = null) {
  const token = ++revision; if (worker) worker.terminate(); worker = new Worker('./worker.mjs', { type: 'module' }); updateActions(); setStatus(nextModel ? '模型已校验；正在独立复算…' : '正在枚举全部稳定完美匹配…');
  worker.onmessage = ({ data }) => { if (token !== revision) return; worker.terminate(); worker = null; if (data.error) { updateActions(); setStatus('计算失败，当前模型未被替换：' + data.error, 'error'); return; } if (nextModel) { model = clone(nextModel); renderEditors(); undoModel = null; } result = data.result; dirty = false; renderEvidence(); updateActions(); setStatus('已完成。枚举到 ' + result.matchings.length + ' 个稳定结果；不把单次算法输出当作唯一答案。'); };
  worker.onerror = event => { if (token !== revision) return; worker.terminate(); worker = null; updateActions(); setStatus('计算中断，当前模型未被替换：' + event.message, 'error'); };
  worker.postMessage({ id: token, model: nextModel || model });
}
function loadPreset(name) { model = clone(presets[name]); result = null; dirty = true; undoModel = null; renderEditors(); solve(); }
function download(name, content, type) { const url = URL.createObjectURL(new Blob([content], { type })); const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500); }
$('target-left').addEventListener('change', event => { model.target.left = Number(event.target.value); markDirty('目标左侧已改变。'); });
$('target-right').addEventListener('change', event => { model.target.right = Number(event.target.value); markDirty('目标右侧已改变。'); });
$('solve').addEventListener('click', () => solve());
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => loadPreset(button.dataset.preset)));
$('edit-candidate').addEventListener('change', event => { candidateIndex = Number(event.target.value); renderEditCandidate(); });
$('adopt').addEventListener('click', () => { if (!ready() || result.breaking.status !== 'found') return; undoModel = clone(model); model = applyOperations(model, result.breaking.witnesses[candidateIndex].operations); renderEditors(); solve(); });
$('undo').addEventListener('click', () => { if (!undoModel || worker) return; const previous = undoModel; undoModel = null; model = previous; renderEditors(); solve(); });
$('export-model').addEventListener('click', () => { if (ready()) download('everone-pairing.json', JSON.stringify({ format: 'everone-pairing', schemaVersion: 1, model }, null, 2), 'application/json'); });
$('export-evidence').addEventListener('click', () => { if (ready()) download('everone-pairing-evidence.json', JSON.stringify({ format: 'everone-pairing-evidence', schemaVersion: 1, model, result, boundary: 'strict one-to-one complete preferences; target locking only; adjacent swaps limited to two' }, null, 2), 'application/json'); });
$('import-file').addEventListener('change', async event => { const file = event.target.files?.[0]; if (!file) return; try { if (file.size > 65536) throw new RangeError('文件不能超过 64 KiB。'); const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())); if (!value || value.format !== 'everone-pairing' || value.schemaVersion !== 1) throw new TypeError('不是支持的定配模型 JSON。'); solve(validateModel(value.model)); } catch (error) { setStatus('导入失败：' + error.message + ' 当前模型与结果未被覆盖。', 'error'); } finally { event.target.value = ''; } });

renderEditors(); solve();
