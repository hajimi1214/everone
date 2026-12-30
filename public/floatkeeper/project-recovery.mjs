import {MAX_PROJECT_BYTES} from './full-project.mjs';

const DATABASE = 'everday.floatkeeper.project-recovery';
const STORE = 'recovery';
const SLOT = 'project';
const encoder = new TextEncoder();

function openDatabase(indexedDB) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB?.open !== 'function') {
      reject(new Error('当前浏览器无法使用 IndexedDB，不能保留本机恢复副本。'));
      return;
    }
    let request;
    try { request = indexedDB.open(DATABASE, 1); }
    catch (cause) { reject(new Error('无法打开本机恢复数据库。', {cause})); return; }

    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('本机恢复数据库被其他页面占用，请关闭其他工作台页面后重试。'));
    };
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(new Error('无法打开本机恢复数据库。', {cause: request.error}));
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

function requireVersion(current, expectedVersion) {
  if ((current?.version ?? null) !== expectedVersion) {
    throw Object.assign(new Error('本机恢复副本已变更，请重新读取后再操作。'), {code: 'RECOVERY_CONFLICT'});
  }
}

export function createProjectRecoveryStore(indexedDB) {
  async function transact(mode, apply) {
    const database = await openDatabase(indexedDB);
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        let result;
        let failure;
        transaction.oncomplete = () => failure ? reject(failure) : resolve(result);
        transaction.onabort = () => reject(failure ?? transaction.error);
        transaction.onerror = () => {
          failure ??= new Error('本机恢复副本的存储事务发生错误。', {cause: transaction.error});
        };

        const store = transaction.objectStore(STORE);
        const request = store.get(SLOT);
        request.onsuccess = () => {
          try { result = apply(request.result ?? null, store); }
          catch (error) { failure = error; }
        };
      });
    } catch (cause) {
      if (cause?.code === 'RECOVERY_CONFLICT') throw cause;
      throw new Error(cause?.name === 'QuotaExceededError' ? '本机存储空间不足，未能保存恢复副本。'
        : '本机恢复副本的存储事务未能完成。', {cause});
    } finally {
      database.close();
    }
  }

  return {
    read: () => transact('readonly', current => current),
    async write(expectedVersion, {name, projectText} = {}) {
      if (typeof name !== 'string' || typeof projectText !== 'string' || !projectText.length) {
        throw new TypeError('恢复副本需要工程名称及非空的工程 JSON 文本。');
      }
      if (projectText.length > MAX_PROJECT_BYTES || encoder.encode(projectText).byteLength > MAX_PROJECT_BYTES) {
        throw new RangeError('恢复副本的工程 JSON 超过 32 MiB。');
      }
      const label = name.trim().slice(0, 160).trimEnd();
      if (!label) throw new TypeError('恢复副本名称不能为空。');
      return transact('readwrite', (current, store) => {
        requireVersion(current, expectedVersion);
        const version = Array.from(crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0')).join('');
        const record = {version, name: label, projectText, savedAt: Date.now()};
        store.put(record, SLOT);
        return record;
      });
    },
    remove: expectedVersion => transact('readwrite', (current, store) => {
      requireVersion(current, expectedVersion);
      if (current) store.delete(SLOT);
    })
  };
}
