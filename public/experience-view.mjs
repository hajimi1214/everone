import { createWorldView } from './world.mjs';
import { cloneScene } from './presets.mjs';
import { analyzeTimeline } from './engine/timeline.mjs';
import { deriveTwoShadeMoments } from './experience.mjs';

const sampling = { stepMinutes: 30, cellSize: 2 };
const epsilon = 1e-9;

function clock(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function number(value, digits = 1) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits }).format(value);
}

function changeLabel(value) {
  const amount = Math.abs(value * 100);
  if (amount <= epsilon) return '没有增加遮蔽';
  return `遮蔽${value > 0 ? '增加' : '减少'} ${amount < 0.1 ? '<0.1' : number(amount)} 个百分点`;
}

export function createExperience({ document, compute, onAdopt, temporary = false }) {
  const find = (selector) => document.querySelector(selector);
  const dialog = find('#experience-dialog');
  let generation = 0;
  let session = null;
  let world = null;

  function renderMoment() {
    if (!session) return;
    const { scene, comparison, selectedGroup, selectedRole, baseline, objective } = session;
    const moment = selectedGroup?.cameraMoment;
    const ready = moment?.status === 'ready';
    const hour = ready ? moment.hour : 12;
    world.render({ scene, comparison, hour, baseline, layer: 'shadows', selectedId: selectedGroup?.id ?? null });
    find('#experience-hour').textContent = ready ? clock(hour) : '无可用镜头';
    find('#experience-baseline').setAttribute('aria-pressed', String(baseline));
    find('#experience-baseline').textContent = baseline ? '回到这座棚的方案' : '看没有这座棚时';
    find('#experience-moment').textContent = ready
      ? `${selectedGroup.label} · ${clock(moment.start)}–${clock(moment.end)}：活动区平均遮蔽 ${number(moment.baselineShadeFraction * 100)}% → ${number(moment.proposalShadeFraction * 100)}%。画面为${baseline ? '无新增棚的现状' : '单棚方案'}，${clock(hour)} 的日影。`
      : '当前没有可用的日间镜头；不把无人时段或无日照时段冒充遮蔽收益。';
    for (const button of find('#experience-cards').querySelectorAll('button[data-role]')) {
      button.setAttribute('aria-pressed', String(button.dataset.role === selectedRole && button.dataset.zoneId === selectedGroup?.id));
    }
    const avoided = comparison.avoidedPersonHours;
    find('#experience-policy-summary').textContent = `全体活动组一天合计 ${number(comparison.baseline.totalPersonHours)} → ${number(comparison.proposal.totalPersonHours)} 直射人时${avoided > epsilon ? `，少 ${number(avoided)} 人时` : ''}；新增 ${scene.objects.filter(object => object.added).length} 座棚。人时按场景人数假设加权。`;
    find('#experience-fair').setAttribute('aria-pressed', String(objective === 'fair'));
    find('#experience-total').setAttribute('aria-pressed', String(objective === 'total'));
  }

  function choose(role, group) {
    session.selectedRole = role;
    session.selectedGroup = group;
    renderMoment();
  }

  function renderCards() {
    const wrap = find('#experience-cards');
    wrap.replaceChildren();
    const roles = [
      ['greatestGain', '01 / 活动区遮蔽改善最多'],
      ['leastProtected', session.moments.stories.leastProtected.allFullyShaded
        ? '02 / 所有活动组已完全遮蔽' : '02 / 方案后遮蔽仍然最低']
    ];
    for (const [role, heading] of roles) {
      const story = session.moments.stories[role];
      if (!story.groups.length) {
        const empty = document.createElement('p');
        empty.className = 'experience-method';
        empty.textContent = role === 'greatestGain'
          ? '没有活动组获得正的遮蔽改善，不生成受益者镜头。' : '本日没有可比较的日间活动组。';
        wrap.append(empty);
        continue;
      }
      for (const group of story.groups) {
        const source = session.scene.zones.find(zone => zone.id === group.id);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'experience-card';
        button.dataset.role = role;
        button.dataset.zoneId = group.id;
        button.setAttribute('aria-pressed', 'false');
        button.disabled = group.cameraMoment.status !== 'ready';
        const kicker = document.createElement('span');
        kicker.textContent = `${heading}${story.groups.length > 1 ? ' · 并列' : ''}`;
        const name = document.createElement('strong');
        name.textContent = group.label;
        const metric = document.createElement('span');
        metric.className = 'experience-card-metric';
        metric.textContent = `整个活动时段 · 面积平均遮蔽 ${number(group.baselineShadeFraction * 100)}% → ${number(group.proposalShadeFraction * 100)}% · ${changeLabel(group.shadeFractionChange)}。`;
        const schedule = document.createElement('span');
        schedule.className = 'experience-card-schedule';
        schedule.textContent = `${number(group.people)} 人 · ${clock(source.start)}–${clock(source.end)} · 区域平均直射 ${number(group.baselineExposureHours)} → ${number(group.proposalExposureHours)} 小时`;
        button.append(kicker, name, metric, schedule);
        button.addEventListener('click', () => {
          choose(role, group);
          scrollMapIntoView();
        });
        wrap.append(button);
      }
    }
    const shared = session.moments.sharedZoneIds.map(id => session.scene.zones.find(zone => zone.id === id).label);
    const after = session.moments.stories.leastProtected;
    find('#experience-takeaway').textContent = session.moments.status === 'no-story'
      ? '没有有效的日间活动组；当前条件下不能判断遮蔽分配。'
      : after.allFullyShaded
        ? '所有有效活动组的模型直射都已降为零；不制造一个仍被留下的群体。'
        : shared.length
          ? `${shared.join('、')}既是改善最多的一组，也是方案后遮蔽最低的一组。改善最多，不等于已经足够。`
          : '一座棚改变了部分人的日常，却不等于所有活动区都得到同样的荫。最低遮蔽不一定没有受益；请看两组各自的变化。';
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  function requestAdoption() {
    if (!session) return;
    find('#experience-handoff-note').textContent = temporary
      ? '接手会用这座虚构小院和当前单棚方案替换本页试用草稿，不改写设备保存的场地。本页可连续撤销；刷新会重新载入试用链接中的样例。若要保留当前场景，请先导出 JSON。'
      : '接手会用这座虚构小院和当前单棚方案替换本机场景，结果立即保存到本机。可在本页连续撤销；刷新后无法撤销回原场景。若要保留当前场地，请先导出，再继续。';
    find('#experience-handoff').hidden = false;
    find('#experience-handoff-cancel').focus();
  }

  function cancelAdoption() {
    find('#experience-handoff').hidden = true;
    find('#experience-adopt').focus();
  }

  function adopt() {
    if (!session) return;
    const groupMoment = session.selectedGroup?.cameraMoment;
    const hour = groupMoment?.status === 'ready' ? groupMoment.hour : 12;
    const result = onAdopt({ scene: structuredClone(session.scene), objective: session.objective, hour });
    if (!result?.ok) {
      find('#experience-status').textContent = result?.message ?? '没有替换场地。原场景仍保留；可以重试，或回到场地。';
      return;
    }
    close();
  }

  function scrollMapIntoView() {
    if (document.defaultView.matchMedia('(max-width: 700px)').matches) {
      find('.experience-map-column').scrollIntoView({ block: 'start' });
    }
  }

  function createWorld() {
    return createWorldView(find('#experience-svg'), {
      readOnly: true,
      onSelect(id) {
        const choices = [
          ['greatestGain', session.moments.stories.greatestGain.groups],
          ['leastProtected', session.moments.stories.leastProtected.groups]
        ];
        for (const [role, groups] of choices) {
          const group = groups.find(candidate => candidate.id === id);
          if (group) { choose(role, group); return; }
        }
      }
    });
  }

  async function open() {
    if (dialog.open) return;
    const token = ++generation;
    find('#experience-handoff').hidden = true;
    dialog.showModal();
    if (session) {
      find('#experience-content').hidden = false;
      find('#experience-status').textContent = '';
      world = createWorld();
      renderCards();
      renderMoment();
      return;
    }
    find('#experience-content').hidden = true;
    find('#experience-status').textContent = '正在为虚构小院计算一座公平棚…';
    find('#experience-resource').textContent = '临时只读示例 · 不保存、不替换场地';
    try {
      const source = cloneScene();
      const results = await Promise.all(['fair', 'total'].map(objective => compute('optimize', {
        scene: source,
        options: { count: 1, kind: 'sail', objective, ...sampling }
      })));
      if (token !== generation || !dialog.open) return;
      const choices = Object.fromEntries(results.map(result => {
        const scene = { ...source, objects: result.objects };
        const timeline = analyzeTimeline(scene, sampling);
        const moments = deriveTwoShadeMoments(scene, result.comparison, timeline);
        return [result.objective, { scene, comparison: result.comparison, moments }];
      }));
      session = { ...choices.fair, choices, selectedRole: null, selectedGroup: null, baseline: false, objective: 'fair' };
      find('#experience-resource').textContent = '同一座棚 · 两种公开的优化目标 · 都是有限候选搜索，并非绝对最优';
      find('#experience-status').textContent = '';
      find('#experience-adopt').disabled = false;
      find('#experience-content').hidden = false;
      world = createWorld();
      renderCards();
      const firstRole = session.moments.stories.greatestGain.groups.some(group => group.cameraMoment.status === 'ready') ? 'greatestGain' : 'leastProtected';
      const first = session.moments.stories[firstRole].groups.find(group => group.cameraMoment.status === 'ready');
      if (first) choose(firstRole, first);
      else renderMoment();
    } catch (error) {
      if (token !== generation || !dialog.open) return;
      find('#experience-status').textContent = `演示没有生成：${error.message}。你的场地没有改动；可以关闭后重试。`;
    }
  }

  find('#experience-open').addEventListener('click', open);
  find('#experience-close').addEventListener('click', close);
  find('#experience-done').addEventListener('click', close);
  find('#experience-adopt').addEventListener('click', requestAdoption);
  find('#experience-handoff-cancel').addEventListener('click', cancelAdoption);
  find('#experience-handoff-confirm').addEventListener('click', adopt);
  ['fair', 'total'].forEach(objective => find(`#experience-${objective}`).addEventListener('click', () => {
    if (!session || session.objective === objective) return;
    Object.assign(session, session.choices[objective], { objective });
    const roles = [
      ['greatestGain', session.moments.stories.greatestGain.groups],
      ['leastProtected', session.moments.stories.leastProtected.groups]
    ];
    const firstRole = session.moments.stories.greatestGain.groups.some(group => group.cameraMoment.status === 'ready')
      ? 'greatestGain' : 'leastProtected';
    const fallbackGroup = roles.find(([role]) => role === firstRole)[1].find(group => group.cameraMoment.status === 'ready');
    renderCards();
    const next = fallbackGroup ? { role: firstRole, group: fallbackGroup } : null;
    if (next) choose(next.role, next.group);
    else renderMoment();
    scrollMapIntoView();
  }));
  find('#experience-baseline').addEventListener('click', () => {
    if (!session) return;
    session.baseline = !session.baseline;
    renderMoment();
  });
  dialog.addEventListener('close', () => {
    generation += 1;
    world?.destroy();
    world = null;
  });
}
