const views = new Map([
  ['inspect', {title: '查看织稿', help: '查看全稿与局部，定位需要处理的浮线。',
    panels: ['draft-workbench', 'detail-panel']}],
  ['protect', {title: '保护纹样', help: '查看局部，设置需要保持的纹样区域。',
    panels: ['detail-panel', 'region-panel']}],
  ['repair', {title: '修补浮线', help: '设置修补范围与限制，生成候选稿。',
    panels: ['repair-panel']}],
  ['compare', {title: '比较候选', help: '核对候选的局部变化与全稿影响，再决定是否采用。',
    panels: ['detail-panel', 'candidate-workspace']}],
  ['deliver', {title: '导出与核对', help: '复核累计修改，导出当前稿并核对 CAD 回导文件。',
    panels: ['review-panel', 'export-panel', 'handoff']}]
]);

export function createWorkspace({document, onChange = () => {}}) {
  function byId(id) {
    const element = document.getElementById(id);
    if (!element) throw new Error('工作区缺少元素：#' + id);
    return element;
  }

  const nav = byId('workspace-nav');
  nav.hidden = true;
  const content = byId('workspace-content');
  const title = byId('workspace-title');
  const help = byId('workspace-help');
  const buttons = new Map([...views.keys()].map(view => [view, byId('workspace-' + view)]));
  const panelIds = [...new Set([...views.values()].flatMap(view => view.panels))];
  const panels = new Map(panelIds.map(id => [id, byId(id)]));
  let currentView = 'inspect';
  let hasCandidate = false;

  function show(view, {focus = false} = {}) {
    if (!views.has(view) || (view === 'compare' && !hasCandidate)) return false;
    const changed = currentView !== view;
    currentView = view;
    const selected = views.get(view);
    for (const [id, panel] of panels) panel.hidden = !selected.panels.includes(id);
    for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(name === view));
    content.dataset.view = view;
    title.textContent = selected.title;
    help.textContent = selected.help;
    if (focus) title.focus();
    if (changed) onChange();
    return true;
  }

  function render({candidateAvailable = false} = {}) {
    hasCandidate = Boolean(candidateAvailable);
    buttons.get('compare').disabled = !hasCandidate;
    show(currentView === 'compare' && !hasCandidate ? 'inspect' : currentView);
  }

  for (const [view, button] of buttons) {
    button.addEventListener('click', () => show(view));
    button.addEventListener('keydown', event => {
      if (event.target !== button || button.disabled || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      const available = [...buttons.entries()].filter(([, entry]) => !entry.disabled);
      const index = available.findIndex(([, entry]) => entry === button);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : (index + (event.key === 'ArrowLeft' ? -1 : 1) + available.length) % available.length;
      const [nextView, nextButton] = available[next];
      event.preventDefault();
      show(nextView);
      nextButton.focus();
    });
  }

  title.setAttribute('tabindex', '-1');
  render();
  nav.hidden = false;

  return {show, render, get view() { return currentView; }};
}
