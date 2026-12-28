export function createUpdateNotice({document, serviceWorker}) {
  const panel = document.getElementById('update-notice');
  if (!panel || typeof serviceWorker?.getRegistration !== 'function') return;

  let registration = null;

  function render() {
    if (registration?.waiting) {
      panel.textContent = '新版本已准备好。若有未导出改动，先保存工程；随后关闭旧标签并重新打开，以免混用旧缓存脚本与新页面。不会自动刷新。';
      panel.hidden = false;
      return;
    }
    if (registration?.installing) {
      panel.textContent = '发现新版本，正在准备完整离线文件；当前页面不会自动刷新，稿件与候选保持不变。';
      panel.hidden = false;
      return;
    }
    panel.hidden = true;
  }

  function watchInstallation(worker) {
    if (!worker) return;
    worker.addEventListener('statechange', () => queueMicrotask(render));
  }

  async function inspect() {
    try {
      registration = await serviceWorker.getRegistration(new URL('../', import.meta.url));
      if (!registration) return;
      watchInstallation(registration.installing);
      registration.addEventListener('updatefound', () => {
        watchInstallation(registration.installing);
        render();
      });
      render();
      await registration.update();
      render();
    } catch {
      render();
    }
  }

  watchInstallation(registration?.installing);
  void inspect();
  return {inspect};
}

if (typeof document !== 'undefined' && typeof navigator !== 'undefined') {
  createUpdateNotice({document, serviceWorker: navigator.serviceWorker});
}
