const button = document.querySelector('#offline-prepare');
const status = document.querySelector('#offline-status');
const panel = document.querySelector('#offline-panel');

if (button && status && panel) {
  const unavailable = !('serviceWorker' in navigator) || !('caches' in window) || !window.isSecureContext;
  let registration = null;
  let busy = false;
  let lastReady = false;
  let statusRevision = 0;
  const serviceWorkerUrl = new URL('./sw.js', import.meta.url);

  function describeController(worker) {
    if (unavailable) {
      status.textContent = '当前浏览器或连接不支持离线缓存；联网使用仍可继续。';
      button.disabled = true;
      return;
    }
    if (!worker) {
      status.textContent = registration?.waiting || registration?.installing
        ? '新版正在等待本页结束后启用；你可以继续工作，页面不会自动刷新。'
        : '尚未准备离线文件；联网时可选择准备。';
      return;
    }
    button.disabled = busy;
    const revision = ++statusRevision;
    request(worker, 'COMMONSHADE_OFFLINE_STATUS').then((reply) => {
      if (revision !== statusRevision) return;
      if (reply.type !== 'COMMONSHADE_OFFLINE_STATUS') throw new Error('应用状态无效。');
      lastReady = reply.ready;
      panel.dataset.ready = String(reply.ready);
      status.textContent = reply.ready
        ? `离线文件已就绪 · ${reply.assetCount} 个程序文件 · ${reply.version}`
        : '离线文件缺失；联网后可尝试修复。未完整核对前不能离线重开。';
      if (registration?.waiting) status.textContent += ' 新版等待现有页面关闭后启用；不会自动刷新。';
    }).catch(() => {
      if (revision !== statusRevision) return;
      lastReady = false;
      panel.dataset.ready = 'false';
      status.textContent = '无法检查离线缓存。场地仍留在本机；联网后可重试。';
    });
  }

  function request(worker, type) {
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timeout = window.setTimeout(() => {
        channel.port1.close();
        reject(new Error('离线服务没有回应。'));
      }, 15000);
      channel.port1.onmessage = ({ data }) => {
        window.clearTimeout(timeout);
        channel.port1.close();
        if (!data || typeof data !== 'object') reject(new Error('离线服务返回无效状态。'));
        else resolve(data);
      };
      worker.postMessage({ type }, [channel.port2]);
    });
  }

  async function checkActive() {
    registration = registration ?? await navigator.serviceWorker.getRegistration(new URL('./', import.meta.url));
    const worker = registration?.active;
    if (!worker) {
      describeController(null);
      return;
    }
    describeController(worker);
  }

  function onlineSignal() {
    if (navigator.onLine) return '浏览器报告可能已联网；若无法准备，请确认可访问共荫站点。';
    return '浏览器报告当前离线，请先联网，再准备或修复缓存。';
  }

  function registrationFailure(error) {
    const reason = error instanceof Error ? error.message : '未知错误';
    status.textContent = `离线准备失败：${reason} 本机场地与撤销状态未被离线功能改动。`;
    busy = false;
    lastReady = false;
    panel.dataset.ready = 'false';
    button.disabled = false;
  }

  button.addEventListener('click', async () => {
    if (busy || unavailable) return;
    busy = true;
    const revision = ++statusRevision;
    button.disabled = true;
    status.textContent = `正在验证并准备程序文件。${onlineSignal()}`;
    try {
      registration = await navigator.serviceWorker.register(serviceWorkerUrl, {
        scope: new URL('./', import.meta.url).href,
        type: 'classic',
        updateViaCache: 'none'
      });
      await navigator.serviceWorker.ready;
      const worker = registration.active;
      if (!worker) throw new Error('新版本尚待现有页面结束后启用；当前场地和页面状态不受影响。');
      const reply = await request(worker, 'COMMONSHADE_OFFLINE_REPAIR');
      if (reply.type !== 'COMMONSHADE_OFFLINE_REPAIR') throw new Error('离线服务返回无效状态。');
      lastReady = reply.status === 'ready';
      panel.dataset.ready = String(lastReady);
      if (revision !== statusRevision) return;
      if (lastReady) status.textContent = `离线文件已核对并就绪 · ${reply.assetCount} 个程序文件 · ${reply.version}`;
      else if (reply.status === 'VERSION_UNAVAILABLE') status.textContent = '线上程序已更新，无法为当前页面修复旧版。当前场地仍保留；完成编辑并导出后，关闭所有共荫标签，再重新准备新版。';
      else if (reply.status === 'NETWORK_ERROR') status.textContent = '离线文件缺失或尚未下载完整；请联网后再试。当前场地仍留在本机。';
      else status.textContent = '浏览器未能完整写入离线缓存；请检查可用存储空间后再试。当前场地仍留在本机。';
    } catch (error) {
      registrationFailure(error);
    } finally {
      busy = false;
      button.disabled = false;
    }
  });

  navigator.serviceWorker?.addEventListener('controllerchange', () => checkActive());
  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'COMMONSHADE_OFFLINE_ACTIVATED') checkActive();
  });
  if (!unavailable) checkActive().catch(registrationFailure);
  panel.dataset.ready = String(lastReady);
}
