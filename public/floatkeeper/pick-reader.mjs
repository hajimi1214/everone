import {createReadingIdentity, createReadingBookmark, readReadingBookmark, MAX_READING_BOOKMARK_BYTES} from './reading-bookmark.mjs';
import {createReadingProgress, parseReadingProgress, registerNextPick, returnPreviousPick, serializeReadingProgress,
  verifyReadingProgressContinuation, verifyReadingProgressThreadingRepair} from './reading-progress.mjs';
import {createReadingProgressSheet} from './reading-progress-sheet.mjs';
import {createReadingProgressPackage, createThreadingRepairPackage} from './handoff-package.mjs';
import {parseWholeWif, MAX_WIF_BYTES, replaceThreading} from './whole-wif.mjs';

const storageKey = 'everday.floatkeeper.reading-bookmark.v1';
const storagePrefix = 'everday.floatkeeper.reading-bookmark.v2:';
const progressStoragePrefix = 'everday.floatkeeper.reading-progress.v1:';
const maxRecentProgress = 8;
const maxWifBytes = MAX_WIF_BYTES;
const encoder = new TextEncoder();

function bookmarkStorageKey(identity) {
  const mapping = identity.shaftOrder?.join(',') ?? 'source';
  return storagePrefix + identity.wifSha256 + ':' + identity.columns + ':' + identity.rows + ':'
    + identity.shafts + ':' + (identity.risingShed ? 'rising' : 'sinking') + ':' + mapping;
}

function progressStorageKey(identity) {
  return progressStoragePrefix + bookmarkStorageKey(identity).slice(storagePrefix.length);
}

export function createPickReader({document, storage, download, downloadBinary}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('pick-reader');
  const recentProgress = new Map();
  let session = null;
  let importOperation = 0;
  const draftColumn = byId('reader-threading-draft-column');
  const draftShafts = byId('reader-threading-draft-shafts');
  const draftStatus = byId('reader-threading-draft-status');

  function draftNotice(message, error = false) {
    draftStatus.textContent = message;
    draftStatus.dataset.tone = error ? 'error' : 'normal';
  }

  function renderThreadingDraft() {
    const {completedThrough} = session.progress;
    const continuationPending = Boolean(session.pendingPackage || session.continuation || session.threadingContinuation);
    const eligible = !continuationPending && completedThrough > 0 && completedThrough < session.sheet.rows;
    if (session.threadingDraft && session.threadingDraft.originalProgress !== session.progress) {
      session.threadingDraft = null;
      draftNotice('登记已改变，请重新核验。');
    }
    const draft = session.threadingDraft;
    for (const id of ['reader-threading-draft-column', 'reader-threading-draft-shafts', 'reader-threading-draft-check']) {
      byId(id).disabled = !eligible || !!session.threadingDraftBusy;
    }
    byId('reader-threading-draft-prefix').textContent = eligible
      ? '核验当前已登记的前 ' + completedThrough + ' 梭。此操作不采用新稿，也不登记梭位。'
      : continuationPending ? '请先明确处理现有修前／后登记续接，再建立另一份单经修正副本。'
        : '需先选定现场登记，且已登记至少一梭、全稿尚未登记完。';
    byId('reader-threading-draft-result').hidden = !draft;
    byId('reader-threading-draft-summary').textContent = draft
      ? '第 ' + draft.column + ' 根经线：WIF 综片 ' + draft.previousShafts.join(' + ') + ' → '
        + draft.repairedShafts.join(' + ') + '。前 ' + completedThrough + ' 梭的全部交点不变。后续 '
        + draft.changedPicks.length + ' 梭的该经线交点改变。' : '';
    byId('reader-threading-draft-picks').textContent = draft ? draft.changedPicks.join('、') || '无' : '';
    byId('reader-threading-draft-wif').disabled = !draft || !eligible || typeof downloadBinary !== 'function';
    byId('reader-threading-draft-zip').disabled = !draft || !eligible || !!session.progressSheetBusy || typeof downloadBinary !== 'function';
    byId('reader-threading-draft-open').disabled = !draft || !eligible || session.threadingDraftOpening || !session.onOpenThreadingDraft;
  }

  function say(message, error = false) {
    byId('reader-status').textContent = message;
    byId('reader-status').dataset.tone = error ? 'error' : 'normal';
  }

  function bookmarkText() {
    return JSON.stringify(createReadingBookmark(session.identity, session.pick), null, 2) + '\n';
  }

  function progressText() {
    return serializeReadingProgress(session.progress) + '\n';
  }

  function rememberProgress(persist = true) {
    const {bookmarkKey, progress} = session;
    recentProgress.delete(bookmarkKey);
    if (progress.completedThrough > 0) recentProgress.set(bookmarkKey, progress);
    if (recentProgress.size > maxRecentProgress) recentProgress.delete(recentProgress.keys().next().value);
    if (!persist || !session.persistProgress) return '';
    try {
      const local = storage();
      const key = progressStorageKey(session.identity);
      if (local.getItem(key) !== session.storedProgress) throw new Error('本机进度已在另一页面改变；本页没有覆盖它。');
      session.storedProgress = serializeReadingProgress(progress);
      local.setItem(key, session.storedProgress);
      return '';
    } catch (error) {
      session.persistProgress = false;
      byId('reader-progress-remember').checked = false;
      return ' ' + (error.message || '浏览器本机存储不可用。') + ' 当前页面仍保留这次登记，请下载 JSON 备份。';
    }
  }

  function readStoredProgress(identity) {
    let stored;
    try {
      stored = storage().getItem(progressStorageKey(identity));
    } catch {
      return {progress: null, found: false, invalid: true, text: null};
    }
    if (stored === null) return {progress: null, found: false, invalid: false, text: null};
    try {
      if (stored.length > MAX_READING_BOOKMARK_BYTES) throw new RangeError('现场进度超过 32 KiB。');
      const expected = {wifSha256: identity.wifSha256, columns: identity.columns, rows: identity.rows,
        risingShed: identity.risingShed, shaftOrder: identity.shaftOrder};
      return {progress: parseReadingProgress(stored, expected), found: true, invalid: false, text: stored};
    } catch {
      return {progress: null, found: false, invalid: true, text: stored};
    }
  }

  async function stageContinuation(current, text, operation) {
    current.resolveThreadingPackage = null;
    try {
      const continuation = await verifyReadingProgressContinuation(text, current.previousSource, current.source, current.progress.identity);
      if (session !== current || operation !== importOperation) return;
      current.continuation = continuation;
      current.threadingContinuation = null;
      render();
      say('这份进度属于上一版；已核对后续梭改动，尚未套用。');
      return;
    } catch (continuationError) {
      try {
        const previousThreadingSource = current.threadingRepairSource || current.previousSource;
        if (!previousThreadingSource) throw continuationError;
        const threadingContinuation = await verifyReadingProgressThreadingRepair(text, previousThreadingSource,
          current.source, current.progress.identity);
        if (session !== current || operation !== importOperation) return;
        current.continuation = null;
        current.threadingContinuation = threadingContinuation;
        current.threadingContinuationText = text;
        render();
        say('已核对单根经线穿综修正；已登记前缀交点相同，尚未套用进度。');
      } catch {
        throw continuationError;
      }
    }
  }

  function savePosition() {
    if (!session.remember) return '';
    try {
      const local = storage();
      if (local.getItem(session.storageKey) !== session.stored) {
        throw new Error('这份稿的本机书签已在别处更新，自动记忆已暂停，未覆盖另一份位置。');
      }
      if (session.storageKey !== session.bookmarkKey && local.getItem(session.bookmarkKey) !== null) {
        throw new Error('这份稿已生成新版本机书签，自动记忆已暂停，未覆盖另一份位置。');
      }
      const text = bookmarkText();
      local.setItem(session.bookmarkKey, text);
      if (session.storageKey !== session.bookmarkKey && local.getItem(session.storageKey) === session.stored) {
        local.removeItem(session.storageKey);
      }
      session.storageKey = session.bookmarkKey;
      session.stored = text;
      return '本机已记住此梭位。';
    } catch (error) {
      session.remember = false;
      byId('reader-remember').checked = false;
      return (error.message.includes('未覆盖另一份位置') ? error.message : '本机存储不可用，自动记忆已暂停。')
        + '当前梭位未变，可下载书签 JSON 留存。';
    }
  }

  function colorText(color) {
    return color === null ? '未知' : '#' + color.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function readingActions(row) {
    const {sheet, mode} = session;
    return mode === 'treadles' ? sheet.treadling[row]
      : sheet.machineOrder ? sheet.mappedPicks[row] : sheet.picks[row];
  }

  function pickSummary(row) {
    const selected = readingActions(row);
    if (session.mode === 'treadles') return selected.length ? (selected.length > 1 ? '同时踩 ' : '踩 ')
      + selected.join(' + ') : '不踩踏板';
    return (session.sheet.risingShed ? '抬起 ' : '沉下 ') + (selected.join(', ') || '空动作');
  }

  function render() {
    const {sheet, pick, mode} = session;
    const row = pick - 1;
    const treadles = mode === 'treadles';
    const affected = readingActions(row);
    const action = sheet.risingShed ? '抬起' : '沉下';
    byId('reader-mode-shafts').setAttribute('aria-pressed', String(!treadles));
    byId('reader-mode-treadles').setAttribute('aria-pressed', String(treadles));
    byId('reader-mode-treadles').disabled = sheet.treadling === null;
    byId('reader-mode-help').textContent = sheet.treadling === null
      ? '此稿只有提综计划，没有原踏板动作；不从综片列表猜测踏板。'
      : treadles ? '直接读取原 TREADLING；“+”表示同一梭同时选择，不是先后踩踏。编号不是踏板物理位置，综位声明不重排踏板；请先核对实际系综与机台。'
        : '当前显示受动综片。若要按原稿踏法阅读，可明确切换到“原稿踏板”；两种读法共用同一待读梭。';
    byId('reader-pick').textContent = pick;
    byId('reader-total').textContent = '/ ' + sheet.rows + ' 梭';
    byId('reader-position').value = pick;
    byId('reader-position').max = sheet.rows;
    byId('reader-action').textContent = treadles ? '踩原 WIF 踏板'
      : action + (sheet.machineOrder ? '机台综位 · 用户声明' : '原 WIF 综片');
    byId('reader-affected').textContent = affected.length ? affected.join(treadles ? ' + ' : ' · ')
      : treadles ? '不踩踏板' : '空动作 · 无综片' + action;
    byId('reader-original').hidden = !treadles && !sheet.machineOrder;
    byId('reader-original').textContent = treadles
      ? '对应受动综片 · ' + action + '原 WIF 综号：' + (sheet.picks[row].join(', ') || '无综片' + action)
        + (sheet.machineOrder ? '；用户声明机台综位：' + (sheet.mappedPicks[row].join(', ') || '空动作') : '')
      : '对应原 WIF 综号：' + (sheet.picks[row].join(', ') || '空动作');
    const grid = byId('reader-shafts');
    grid.replaceChildren();
    const count = treadles ? sheet.treadles : sheet.shafts;
    grid.hidden = count > 32;
    if (count <= 32) {
      const selected = new Set(affected);
      for (let position = 1; position <= count; position += 1) {
        const cell = document.createElement('span');
        cell.dataset.active = String(selected.has(position));
        cell.textContent = position;
        const label = document.createElement('small');
        label.textContent = treadles ? 'WIF 踏' : sheet.machineOrder ? 'WIF ' + sheet.machineOrder[position - 1] : 'WIF 综';
        cell.append(label);
        grid.append(cell);
      }
    }
    dialog.dataset.shed = sheet.risingShed ? 'rising' : 'sinking';
    dialog.dataset.actionMode = mode;
    const color = colorText(sheet.colors.weft[row]);
    byId('reader-color').textContent = '原纬线色 · ' + color;
    byId('reader-swatch').hidden = color === '未知';
    byId('reader-swatch').style.backgroundColor = color === '未知' ? '' : color;
    byId('reader-previous').disabled = pick === 1;
    byId('reader-next').disabled = pick === sheet.rows;
    const nextPick = session.progress.nextPick + 1;
    const finished = session.progress.completedThrough === sheet.rows;
    const pendingPackage = session.pendingPackage;
    byId('reader-progress-package-choice').hidden = !pendingPackage;
    byId('reader-progress-package-summary').textContent = pendingPackage
      ? '同一份 WIF 有两种登记：当前 ' + session.progress.completedThrough + ' 梭，续织包 '
        + pendingPackage.completedThrough + ' 梭。先核对织物，再选择继续使用哪份记录。' : '';
    byId('reader-progress-summary').textContent = session.progress.completedThrough === 0
      ? '尚未登记任何已织梭；下一梭为第 1 梭。'
      : session.progress.completedThrough === sheet.rows
        ? '已登记连续完成第 1–' + sheet.rows + ' 梭；这是织者主动填写的记录。'
        : '已登记连续完成 ' + session.progress.completedThrough + ' 梭；下一梭为第 ' + nextPick + ' 梭。';
    const register = byId('reader-progress-register');
    register.disabled = !!pendingPackage || finished || pick !== nextPick;
    register.textContent = pendingPackage ? '请先选择进度记录' : finished ? '全稿已登记'
      : pick !== nextPick ? '第 ' + nextPick + ' 梭才可登记'
        : '登记第 ' + pick + ' 梭已织' + (pick < sheet.rows ? '，前进 →' : '');
    byId('reader-progress-undo').disabled = !!pendingPackage || session.progress.completedThrough === 0;
    byId('reader-progress-remember').disabled = !!pendingPackage;
    byId('reader-progress-file').disabled = !!pendingPackage;
    byId('reader-progress-download-sheet').disabled = !!session.progressSheetBusy;
    byId('reader-progress-download-remaining').disabled = !!session.progressSheetBusy || finished;
    byId('reader-progress-download-package').disabled = !!session.progressSheetBusy || finished || !!pendingPackage;
    byId('reader-progress-sheet-mode').textContent = '清单沿用当前读法：' + (treadles ? '原稿踏板' : '受动综片') + '。'
      + (finished ? '已无待织梭，可下载完整清单及进度 JSON。' : '');
    byId('reader-progress-next').disabled = session.progress.completedThrough === sheet.rows || pick === nextPick;
    byId('reader-progress-protect').disabled = !!pendingPackage || session.progress.completedThrough === 0 || !session.onProtect;
    byId('reader-progress-check-previous').hidden = !session.recentPrevious || !!session.continuation
      || !!session.threadingContinuation || session.progress.completedThrough !== 0;
    byId('reader-progress-check-previous').disabled = !!pendingPackage || !!session.checkingPrevious;
    byId('reader-progress-continuation').hidden = !session.continuation;
    byId('reader-progress-apply-continuation').disabled = !session.continuation;
    byId('reader-progress-continuation-summary').textContent = session.continuation
      ? '已核对上一版 WIF：第 1–' + session.continuation.completedThrough + ' 梭未变，只有后续梭动作改动。确认后从第 '
        + (session.continuation.nextPick + 1) + ' 梭续读，并将进度绑定到当前稿。' : '';
    const threadingContinuation = session.threadingContinuation;
    byId('reader-progress-threading-repair').hidden = !threadingContinuation;
    byId('reader-progress-apply-threading-repair').disabled = !threadingContinuation;
    byId('reader-progress-download-threading-package').disabled = !threadingContinuation || !!session.progressSheetBusy;
    byId('reader-progress-threading-repair-summary').textContent = threadingContinuation
      ? '第 ' + threadingContinuation.column + ' 根经线：原 WIF 综片 '
        + threadingContinuation.previousShafts.join(' + ') + ' → 修正 WIF 综片 '
        + threadingContinuation.repairedShafts.join(' + ') + '。已登记前 ' + threadingContinuation.progress.completedThrough
        + ' 梭；此设备当前登记 ' + session.progress.completedThrough + ' 梭。已登记梭该交点逐格相同；修正后该经线交点不同的待织梭：'
        + (threadingContinuation.changedPicks.length ? threadingContinuation.changedPicks.slice(0, 12).join('、')
          + (threadingContinuation.changedPicks.length > 12 ? ' 等共 ' + threadingContinuation.changedPicks.length + ' 梭' : '') : '无')
        + '。尚未绑定或增加进度。' : '';
    renderThreadingDraft();
    byId('reader-boundary').textContent = pick === sheet.rows ? '已到文件末梭；不会自动循环。'
      : '按文件原梭号递增，不跳过空动作。';
    for (const [id, offset] of [['reader-before', -1], ['reader-after', 1]]) {
      const neighbor = row + offset;
      byId(id).textContent = neighbor < 0 ? '这是第一梭' : neighbor >= sheet.rows ? '这是最后一梭'
        : '第 ' + (neighbor + 1) + ' 梭 · ' + pickSummary(neighbor);
    }
  }

  for (const mode of ['shafts', 'treadles']) {
    byId('reader-mode-' + mode).addEventListener('click', () => {
      if (!session || (mode === 'treadles' && session.sheet.treadling === null)) return;
      session.mode = mode;
      render();
      say('已切换为' + (mode === 'treadles' ? '原稿踏板' : '受动综片') + '阅读。仍待读第 ' + session.pick
        + ' 梭；稿件与书签未改。显示方式不写入书签，重开仍从综片读起。');
    });
  }

  function move(pick) {
    if (!session) return;
    if (!Number.isSafeInteger(pick) || pick < 1 || pick > session.sheet.rows) {
      say('梭号须为 1–' + session.sheet.rows + ' 的整数；当前阅读梭位未变。', true);
      return;
    }
    session.pick = pick;
    render();
    const saved = savePosition();
    say('当前待读第 ' + pick + ' 梭。' + (saved || '仅本次会话；可勾选本机记忆或下载书签。'));
  }

  byId('reader-previous').addEventListener('click', () => { if (session) move(session.pick - 1); });
  byId('reader-next').addEventListener('click', () => { if (session) move(session.pick + 1); });
  byId('reader-go').addEventListener('click', () => move(Number(byId('reader-position').value)));
  byId('reader-stage').addEventListener('keydown', event => {
    if (!session || event.target !== byId('reader-stage') || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const offset = event.key === 'ArrowLeft' ? -1 : ['ArrowRight', ' '].includes(event.key) ? 1 : 0;
    if (!offset) return;
    event.preventDefault();
    const pick = session.pick + offset;
    if (pick >= 1 && pick <= session.sheet.rows) move(pick);
  });
  byId('reader-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { session = null; importOperation += 1; });
  byId('reader-remember').addEventListener('change', () => {
    if (!session) return;
    session.remember = byId('reader-remember').checked;
    if (!session.remember) { say('自动记忆已停用；此前书签仍保留，当前梭位仅在本次会话继续。'); return; }
    say(savePosition());
  });
  byId('reader-progress-remember').addEventListener('change', () => {
    if (!session || session.pendingPackage) return;
    const enabled = byId('reader-progress-remember').checked;
    try {
      const local = storage();
      const key = progressStorageKey(session.identity);
      if (local.getItem(key) !== session.storedProgress) {
        throw new Error('这份 WIF 的本机进度已在另一页面改变；未覆盖或删除该记录。');
      }
      if (enabled) {
        session.storedProgress = serializeReadingProgress(session.progress);
        local.setItem(key, session.storedProgress);
      } else {
        local.removeItem(key);
        session.storedProgress = null;
      }
      session.persistProgress = enabled;
      say(enabled ? '已在此浏览器保存这份 WIF 与综位声明对应的现场进度；不会同步到其他设备。'
        : '已停止本机保存，并清除了这份 WIF 与综位声明对应的现场进度；当前页面中的登记仍保留。');
    } catch (error) {
      session.persistProgress = false;
      byId('reader-progress-remember').checked = false;
      say((error.message || '浏览器本机存储不可用。') + ' 现场登记未变，可下载进度 JSON 留存。', true);
    }
  });
  byId('reader-resume').addEventListener('click', () => {
    if (!session) return;
    try {
      const stored = storage().getItem(session.storageKey);
      const pick = readReadingBookmark(JSON.parse(stored), session.identity);
      session.stored = stored;
      session.remember = true;
      byId('reader-remember').checked = true;
      byId('reader-resume').hidden = true;
      move(pick);
    } catch { say('本机书签已改变或不可读取，未恢复；当前阅读梭位未变。', true); }
  });
  byId('reader-download').addEventListener('click', () => {
    if (!session) return;
    download(bookmarkText(), '-reading-bookmark.json');
    say('已下载第 ' + session.pick + ' 梭书签；它不含 WIF，也不是工程或实际织造完成记录。');
  });
  byId('reader-progress-register').addEventListener('keydown', event => {
    if (event.repeat && ['Enter', ' '].includes(event.key)) event.preventDefault();
  });
  byId('reader-progress-register').addEventListener('click', () => {
    if (!session || session.pendingPackage) return;
    try {
      const completed = session.pick;
      session.progress = registerNextPick(session.progress, completed - 1);
      const persistenceNote = rememberProgress();
      session.continuation = null;
      importOperation += 1;
      const finished = completed === session.sheet.rows;
      session.pick = finished ? completed : completed + 1;
      render();
      if (finished) byId('reader-stage').focus();
      const saved = savePosition();
      say('已登记第 ' + completed + ' 梭。' + (finished ? '已到末梭，不循环。' : '当前待读第 ' + session.pick + ' 梭。')
        + persistenceNote + saved, !!persistenceNote);
    } catch (error) { say(error.message + ' 进度未改变。', true); }
  });
  byId('reader-progress-undo').addEventListener('click', () => {
    if (!session || session.pendingPackage) return;
    try {
      session.progress = returnPreviousPick(session.progress);
      const persistenceNote = rememberProgress();
      session.continuation = null;
      importOperation += 1;
      session.pick = session.progress.nextPick + 1;
      render();
      byId('reader-stage').focus();
      say('已撤销第 ' + session.pick + ' 梭的登记，并返回该梭。只修改本机登记，不代表拆织。'
        + persistenceNote + savePosition(), !!persistenceNote);
    } catch (error) { say(error.message + ' 进度未改变。', true); }
  });
  byId('reader-progress-download').addEventListener('click', () => {
    if (!session) return;
    download(progressText(), '-reading-progress.json');
    say('已下载现场进度 JSON；它只记录织者主动登记的连续梭前缀，不证明实际织造状态。');
  });
  async function downloadProgressSheet(scope) {
    if (!session || session.progressSheetBusy) return;
    const current = session;
    const progress = serializeReadingProgress(current.progress);
    const mode = current.mode;
    current.progressSheetBusy = true;
    render();
    try {
      const html = await createReadingProgressSheet({sheet: current.sheet, progress: current.progress, source: current.source, mode, scope});
      if (session !== current) return;
      if (serializeReadingProgress(current.progress) !== progress || current.mode !== mode) {
        say('生成期间现场进度或读法已改变；未下载过期清单，请重新生成。', true);
        return;
      }
      download(html, 'text/html;charset=utf-8', scope === 'remaining' ? '-reading-remaining.html' : '-reading-continuation.html');
      say('已下载现场续织清单 HTML；它绑定当前 WIF 指纹，不含 WIF 文本，也不会更新进度。');
    } catch (error) { if (session === current) say('未生成现场续织清单：' + error.message + ' 当前进度未变。', true); }
    finally {
      current.progressSheetBusy = false;
      if (session === current) render();
    }
  }
  byId('reader-progress-download-sheet').addEventListener('click', () => downloadProgressSheet('all'));
  byId('reader-progress-download-remaining').addEventListener('click', () => downloadProgressSheet('remaining'));
  byId('reader-progress-download-package').addEventListener('click', async () => {
    if (!session || session.pendingPackage || session.progressSheetBusy || session.progress.completedThrough === session.sheet.rows
      || typeof downloadBinary !== 'function') return;
    const current = session;
    const progressText = serializeReadingProgress(current.progress) + String.fromCharCode(10);
    const mode = current.mode;
    current.progressSheetBusy = true;
    render();
    try {
      const [remainingHtml, fullHtml] = await Promise.all([
        createReadingProgressSheet({sheet: current.sheet, progress: current.progress, source: current.source, mode, scope: 'remaining'}),
        createReadingProgressSheet({sheet: current.sheet, progress: current.progress, source: current.source, mode, scope: 'all'})
      ]);
      if (session !== current || serializeReadingProgress(current.progress) + String.fromCharCode(10) !== progressText || current.mode !== mode) {
        say('生成期间现场进度或读法已改变；未下载过期续织包，请重新生成。', true);
        return;
      }
      const archive = await createReadingProgressPackage({currentWif: current.source, progressText,
        remainingHtml, fullHtml, shaftOrder: current.sheet.machineOrder ?? null,
        risingShed: current.sheet.risingShed, mode});
      if (session !== current) return;
      if (serializeReadingProgress(current.progress) + String.fromCharCode(10) !== progressText || current.mode !== mode) {
        say('生成期间现场进度或读法已改变；未下载过期续织包，请重新生成。', true);
        return;
      }
      downloadBinary(archive, 'application/zip', '-reading-progress.zip');
      say('已打包当前 WIF、现场进度 JSON、待织梭清单和完整续织清单；不证明实际织造或设备兼容。');
    } catch (error) { if (session === current) say('未生成现场续织包：' + error.message + ' 当前进度未变。', true); }
    finally {
      current.progressSheetBusy = false;
      if (session === current) render();
    }
  });
  byId('reader-progress-next').addEventListener('click', () => {
    if (session && session.progress.completedThrough < session.sheet.rows) move(session.progress.nextPick + 1);
  });
  byId('reader-progress-protect').addEventListener('click', () => {
    if (!session?.onProtect || session.pendingPackage || !session.progress.completedThrough) return;
    try { session.onProtect(session.progress.completedThrough); }
    catch (error) { say('未设保护：' + error.message, true); }
  });
  byId('reader-progress-check-previous').addEventListener('click', async () => {
    if (!session?.recentPrevious || session.pendingPackage || session.progress.completedThrough !== 0 || session.checkingPrevious) return;
    const current = session;
    const operation = ++importOperation;
    current.checkingPrevious = true;
    render();
    try { await stageContinuation(current, serializeReadingProgress(current.recentPrevious), operation); }
    catch (error) {
      if (session === current && operation === importOperation) say(error.message + ' 当前进度未变。', true);
    } finally {
      current.checkingPrevious = false;
      if (session === current) render();
    }
  });
  byId('reader-progress-apply-continuation').addEventListener('click', () => {
    if (!session?.continuation) return;
    importOperation += 1;
    session.progress = session.continuation;
    const persistenceNote = rememberProgress();
    session.continuation = null;
    session.pick = session.progress.nextPick + 1;
    render();
    byId('reader-stage').focus();
    say('已续接到当前稿第 ' + session.pick + ' 梭；所登记的前缀未增加。请另存当前稿的进度 JSON。' + persistenceNote, !!persistenceNote);
  });
  byId('reader-progress-apply-threading-repair').addEventListener('click', () => {
    if (!session?.threadingContinuation) return;
    session.progress = session.threadingContinuation.progress;
    session.threadingContinuation = null;
    session.continuation = null;
    importOperation += 1;
    session.pick = session.progress.nextPick + 1;
    const persistenceNote = rememberProgress();
    session.resolveThreadingPackage?.();
    render();
    byId('reader-stage').focus();
    say('已明确将原 WIF 已登记前缀绑定到单根经线修正后的当前 WIF；登记梭数未增加。'
      + persistenceNote + '请以修正后的穿综记录继续核对待织梭。', !!persistenceNote);
  });
  byId('reader-progress-keep-current-threading').addEventListener('click', () => {
    if (!session?.threadingContinuation) return;
    session.threadingContinuation = null;
    session.threadingContinuationText = '';
    session.resolveThreadingPackage?.();
    render();
    say('已保留此设备当前登记；交接包前缀未套用，WIF 与现场进度均未改变。');
  });
  for (const input of [draftColumn, draftShafts]) input.addEventListener('input', () => {
    if (!session) return;
    session.threadingDraft = null;
    draftNotice('');
    renderThreadingDraft();
  });
  byId('reader-threading-draft-check').addEventListener('click', async () => {
    if (!session || byId('reader-threading-draft-check').disabled) return;
    const current = session;
    const originalProgress = current.progress;
    const columnText = draftColumn.value.trim();
    const shaftsText = draftShafts.value.trim();
    const shaftTokens = shaftsText.split(/[，,]/u).map(token => token.trim());
    const stillCurrent = () => session === current && current.progress === originalProgress
      && draftColumn.value.trim() === columnText && draftShafts.value.trim() === shaftsText;
    current.threadingDraft = null;
    current.threadingDraftBusy = true;
    renderThreadingDraft();
    draftNotice('正在核验当前登记与修正副本…');
    try {
      if (!/^[0-9]+$/u.test(columnText) || shaftTokens.some(token => !/^[0-9]+$/u.test(token))) {
        throw new TypeError('请填写 WIF 经线号与原 WIF 综号；多片综用逗号分隔。');
      }
      const currentWif = replaceThreading(current.source, Number(columnText), shaftTokens.map(Number));
      if (currentWif === current.source) throw new RangeError('该经线的综片集合与当前 WIF 相同，没有可导出的修正。');
      if (encoder.encode(currentWif).byteLength > maxWifBytes) throw new RangeError('修正副本超过 8 MiB。');
      const progressText = serializeReadingProgress(originalProgress);
      const identity = await createReadingIdentity(currentWif, current.sheet);
      const verified = await verifyReadingProgressThreadingRepair(progressText, current.source, currentWif, {
        ...originalProgress.identity, wifSha256: identity.wifSha256
      });
      if (!stillCurrent()) return;
      current.threadingDraft = {...verified, currentWif, progressText, originalProgress};
      draftNotice('核验通过；原 WIF 和当前登记均未改变。');
    } catch (error) {
      if (stillCurrent()) draftNotice(error.message + ' 未生成修正副本，原稿与登记未改变。', true);
    } finally {
      current.threadingDraftBusy = false;
      if (session === current) {
        if (!stillCurrent()) draftNotice('登记或输入已改变，请重新核验。');
        renderThreadingDraft();
      }
    }
  });
  byId('reader-threading-draft-wif').addEventListener('click', () => {
    const draft = session?.threadingDraft;
    if (!draft || draft.originalProgress !== session.progress || typeof downloadBinary !== 'function') return;
    downloadBinary(encoder.encode(draft.currentWif), 'text/plain;charset=utf-8', '-threading-revised.wif');
    draftNotice('已另存修正 WIF；登记不会随裸 WIF 保存。');
  });
  byId('reader-threading-draft-open').addEventListener('click', async () => {
    const current = session;
    const draft = current?.threadingDraft;
    if (!draft || byId('reader-threading-draft-open').disabled) return;
    const isCurrent = () => session === current && dialog.open && current.threadingDraft === draft
      && current.progress === draft.originalProgress;
    current.threadingDraftOpening = true;
    renderThreadingDraft();
    draftNotice('正在重读修正副本并核对工程保护…');
    try { await current.onOpenThreadingDraft(draft, isCurrent); }
    catch (error) { if (isCurrent()) draftNotice(error.message + ' 当前稿与登记未改变。', true); }
    finally {
      current.threadingDraftOpening = false;
      if (session === current && dialog.open) {
        if (!isCurrent()) draftNotice('登记或输入已改变，请重新核验。');
        renderThreadingDraft();
      }
    }
  });
  byId('reader-threading-draft-zip').addEventListener('click', async () => {
    const current = session;
    const draft = current?.threadingDraft;
    if (!draft || draft.originalProgress !== current.progress || current.progressSheetBusy || typeof downloadBinary !== 'function') return;
    current.progressSheetBusy = true;
    render();
    try {
      const archive = await createThreadingRepairPackage({previousWif: current.source,
        currentWif: draft.currentWif, progressText: draft.progressText});
      if (session !== current) return;
      if (draft !== current.threadingDraft || draft.originalProgress !== current.progress) {
        draftNotice('登记或输入已改变，未下载过期交接包。', true);
        return;
      }
      downloadBinary(archive, 'application/zip', '-threading-repair-handoff.zip');
      draftNotice('已下载交接 ZIP。从工作台顶部重开，即可重新核验并确认是否续接。');
    } catch (error) {
      if (session === current) draftNotice('未生成修正交接 ZIP：' + error.message, true);
    } finally {
      current.progressSheetBusy = false;
      if (session === current) render();
    }
  });
  byId('reader-progress-download-threading-package').addEventListener('click', async () => {
    if (!session?.threadingContinuation || session.progressSheetBusy || typeof downloadBinary !== 'function') return;
    const current = session;
    const previousWif = current.threadingRepairSource || current.previousSource;
    const currentWif = current.source;
    const progressText = current.threadingContinuationText;
    current.progressSheetBusy = true;
    render();
    try {
      const archive = await createThreadingRepairPackage({previousWif, currentWif, progressText});
      if (session !== current || current.source !== currentWif || current.threadingContinuationText !== progressText) {
        say('修复稿或原登记已改变；未下载过期交接包，请重新核验。', true);
        return;
      }
      downloadBinary(archive, 'application/zip', '-threading-repair-handoff.zip');
      say('已下载单经修复交接 ZIP，包含修正前／后 WIF、原现场登记和 SHA-256 清单；接收方仍须重新核验并单独确认。');
    } catch (error) {
      if (session === current) say('未生成单经修复交接 ZIP：' + error.message + ' 两份 WIF 与现场登记未改变。', true);
    } finally {
      current.progressSheetBusy = false;
      if (session === current) render();
    }
  });
  byId('reader-threading-repair-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session) return;
    try {
      if (file.size > maxWifBytes) throw new RangeError('修正前 WIF 超过 8 MiB；没有读取。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength > maxWifBytes) throw new RangeError('修正前 WIF 超过 8 MiB；没有读取。');
      const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
      parseWholeWif(source);
      session.threadingRepairSource = source;
      byId('reader-threading-repair-source-status').textContent = '已在本机读取并完整解析修正前 WIF；未改动当前稿。现在载入这份 WIF 对应的现场进度 JSON。';
      byId('reader-threading-repair-source-status').dataset.tone = 'normal';
    } catch (error) {
      session.threadingRepairSource = '';
      byId('reader-threading-repair-source-status').textContent = error.message + ' 旧登记与当前稿均未改变。';
      byId('reader-threading-repair-source-status').dataset.tone = 'error';
    }
  });
  byId('reader-progress-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session || session.pendingPackage) return;
    const current = session;
    const operation = ++importOperation;
    current.continuation = null;
    current.threadingContinuation = null;
    current.resolveThreadingPackage = null;
    render();
    try {
      if (file.size > MAX_READING_BOOKMARK_BYTES) throw new RangeError('现场进度文件超过 32 KiB。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (session !== current || operation !== importOperation) return;
      if (bytes.byteLength > MAX_READING_BOOKMARK_BYTES) throw new RangeError('现场进度文件超过 32 KiB。');
      const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
      try {
        current.progress = parseReadingProgress(text, current.progress.identity);
        const persistenceNote = rememberProgress();
        render();
        say('已载入与当前 WIF、综位声明一致的现场进度；未自动跳转待读梭。' + persistenceNote, !!persistenceNote);
      } catch (error) {
        if (!current.previousSource && !current.threadingRepairSource) throw error;
        await stageContinuation(current, text, operation);
      }
    } catch (error) {
      if (session === current && operation === importOperation) say('未载入现场进度：' + error.message + ' 当前进度未变。', true);
    }
  });

  function resolveProgressPackage(usePackage) {
    if (!session?.pendingPackage) return;
    if (usePackage) session.progress = session.pendingPackage;
    session.pendingPackage = null;
    session.pick = Math.min(session.progress.nextPick + 1, session.sheet.rows);
    const persistenceNote = usePackage ? rememberProgress() : '';
    render();
    byId('reader-stage').focus();
    say((usePackage ? '已明确采用续织包登记。' : '已保留当前登记；续织包登记未套用。')
      + persistenceNote, !!persistenceNote);
  }
  byId('reader-progress-keep-local').addEventListener('click', () => resolveProgressPackage(false));
  byId('reader-progress-use-package').addEventListener('click', () => resolveProgressPackage(true));
  byId('reader-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session) return;
    const current = session;
    const operation = ++importOperation;
    try {
      if (file.size > MAX_READING_BOOKMARK_BYTES) throw new RangeError('书签文件超过 32 KiB。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (session !== current || operation !== importOperation) return;
      if (bytes.byteLength > MAX_READING_BOOKMARK_BYTES) throw new RangeError('书签文件超过 32 KiB。');
      const data = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
      move(readReadingBookmark(data, session.identity));
    } catch (error) {
      if (session === current && operation === importOperation) say('未恢复书签：' + error.message + ' 当前阅读梭位未变。', true);
    }
  });

  return {
    async open(sheet, source, isCurrent = () => true, {previousSource = '', onProtect = null,
      progressText = null, initialMode = 'shafts', threadingRepairPackage = null,
      onOpenThreadingDraft = null, onResolveThreadingPackage = null} = {}) {
      const readingIdentity = await createReadingIdentity(source, sheet);
      const bookmarkKey = bookmarkStorageKey(readingIdentity);
      const storedCurrent = readStoredProgress(readingIdentity);
      const restored = recentProgress.get(bookmarkKey) ?? storedCurrent.progress;
      const previousIdentity = previousSource && previousSource !== source
        ? await createReadingIdentity(previousSource, sheet) : null;
      if (!isCurrent()) return;
      const progressIdentity = {wifSha256: readingIdentity.wifSha256, columns: readingIdentity.columns,
        rows: readingIdentity.rows, risingShed: readingIdentity.risingShed, shaftOrder: readingIdentity.shaftOrder};
      const importedProgress = progressText === null ? null : parseReadingProgress(progressText, progressIdentity);
      const pendingPackage = importedProgress && restored && importedProgress.completedThrough !== restored.completedThrough
        ? importedProgress : null;
      const progress = (pendingPackage ? restored : importedProgress ?? restored) ?? createReadingProgress(progressIdentity);
      const previousKey = previousIdentity ? bookmarkStorageKey(previousIdentity) : '';
      const storedPrevious = previousIdentity ? readStoredProgress(previousIdentity).progress : null;
      const recentPrevious = previousKey ? recentProgress.get(previousKey) ?? storedPrevious : null;
      session = {sheet, source, previousSource, onProtect, onOpenThreadingDraft, continuation: null, identity: readingIdentity,
      recentPrevious: recentPrevious?.completedThrough < sheet.rows ? recentPrevious : null,
        threadingContinuation: null, threadingContinuationText: '',
        threadingRepairSource: threadingRepairPackage?.previousWif ?? '',
        progress, pendingPackage, pick: Math.min(progress.nextPick + 1, sheet.rows),
        mode: initialMode === 'treadles' && sheet.treadling !== null ? 'treadles' : 'shafts',
        remember: false, persistProgress: storedCurrent.found, storedProgress: storedCurrent.text,
        stored: null, bookmarkKey, storageKey: bookmarkKey};
      if (restored || importedProgress) rememberProgress(false);
      byId('reader-remember').checked = false;
      byId('reader-progress-remember').checked = storedCurrent.found;
      byId('reader-resume').hidden = true;
      let message = '从第 1 梭开始。未启用本机记忆；阅读光标不代表实际织造进度。';
      try {
        session.stored = storage().getItem(bookmarkKey);
        if (session.stored === null) {
          const legacy = storage().getItem(storageKey);
          if (legacy !== null) {
            readReadingBookmark(JSON.parse(legacy), session.identity);
            session.storageKey = storageKey;
            session.stored = legacy;
          }
        }
        if (session.stored !== null) {
          if (session.stored.length > MAX_READING_BOOKMARK_BYTES) throw new Error('oversized');
          const pick = readReadingBookmark(JSON.parse(session.stored), session.identity);
          byId('reader-resume').textContent = '继续本机书签 · 第 ' + pick + ' 梭';
          byId('reader-resume').hidden = false;
          message = '找到此 WIF 与综位声明各自保存的第 ' + pick + ' 梭书签。尚未恢复；核对后点击继续。';
        }
      } catch {
        message = session.stored === null ? '本机存储不可用；仍可阅读并下载书签 JSON。'
          : '本机书签不匹配此稿或综位声明，未套用。从第 1 梭开始，可另存本次书签。';
      }
      if (restored) message = '已恢复同一工作台中这份 WIF 的登记进度。离开或刷新页面前，请下载进度 JSON。';
      if (storedCurrent.found) message = '已从此浏览器恢复这份 WIF 与综位声明对应的现场进度；可继续登记或关闭本机保存。';
      else if (storedCurrent.invalid) message = '本机现场进度不可读取（记录损坏或存储不可用），未套用；当前稿仍可阅读，请载入有效 JSON 或下载当前进度。';
      if (pendingPackage) message = '续织包和当前登记不同；未自动覆盖当前记录。';
      else if (importedProgress) message = '已从现场续织包载入与当前 WIF 身份一致的登记前缀；未自动改写稿件。';
      byId('reader-identity').textContent = sheet.columns + ' 经 × ' + sheet.rows + ' 梭 · '
        + sheet.shafts + ' 综 · WIF SHA-256 ' + readingIdentity.wifSha256.slice(0, 12) + '…';
      byId('reader-mapping').textContent = sheet.machineOrder
        ? '用户声明：从织者侧至后梁，' + sheet.machineOrder.map((shaft, index) => '位置 ' + (index + 1) + '＝WIF ' + shaft).join('；')
        : '未声明机台位置；按原 WIF 综号读取，不推断前后方向或杠杆位置。';
      byId('reader-warning').textContent = sheet.analysis.violationCount
        ? '当前稿仍有 ' + sheet.analysis.violationCount + ' 段超过 F=' + sheet.analysis.limit + '。阅读模式不修补组织。'
        : '当前稿在非周期 F=' + sheet.analysis.limit + ' 扫描下未见超长段；不是织造保证。';
      draftColumn.value = '1';
      draftColumn.max = sheet.columns;
      draftShafts.value = '';
      byId('reader-threading-draft').open = false;
      draftNotice('');
      render();
      say(message);
      dialog.showModal();
      byId(pendingPackage ? 'reader-progress-keep-local' : 'reader-stage').focus();
      if (threadingRepairPackage && session?.source === source) {
        const current = session;
        const operation = ++importOperation;
        try {
          const text = threadingRepairPackage.progressText;
          const verification = await verifyReadingProgressThreadingRepair(text, threadingRepairPackage.previousWif,
            source, current.progress.identity);
          if (session !== current || operation !== importOperation || !dialog.open) return;
          current.threadingContinuation = verification;
          current.threadingContinuationText = text;
          current.resolveThreadingPackage = onResolveThreadingPackage;
          render();
          say('已核对单根经线穿综修正；已登记前缀交点相同，尚未套用进度。');
        }
        catch (error) {
          if (session === current && operation === importOperation) say('单经修复登记尚未载入：'
            + error.message + ' 当前稿与进度未改变。', true);
        }
      }
    }
  };
}
