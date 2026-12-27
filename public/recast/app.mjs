import { SCORE } from './score.mjs';
import { createState, advance, rewind, switchPass, castForRole, chooseMark } from './engine.mjs';
import { makeHandoff, renderHandoff } from './handoff.mjs';

const element = (id) => document.getElementById(id);
const passNames = ['第一轮', '第二轮'];
const downloadUrls = new Map();
const stage = SCORE.stage;
const markKinds = ['stop', 'yield'];
const markNames = { stop: '停点', yield: '让路点' };
const markRoles = { stop: 'arrive', yield: 'hold' };
const roles = Object.fromEntries(SCORE.roles.map((role) => [role.id, role]));
let state = createState();

element('title').textContent = SCORE.title;
element('english-title').textContent = SCORE.englishTitle;
element('subtitle').textContent = SCORE.subtitle;
element('premise').textContent = SCORE.premise;
document.title = `${SCORE.title} / ${SCORE.englishTitle} — EVERONE`;

for (const role of SCORE.roles) {
  const paragraph = document.createElement('p');
  const name = document.createElement('strong');
  name.textContent = role.name;
  paragraph.append(name, document.createTextNode(role.note));
  element('role-notes').append(paragraph);
}

const cueMarks = SCORE.cues.map((cue, index) => {
  const mark = document.createElement('li');
  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = `动作 ${index + 1}：${cue.title}`;
  mark.append(label);
  element('cue-marks').append(mark);
  return mark;
});

function assignPosition(node, { x, y }) {
  node.setAttribute('transform', `translate(${x} ${y})`);
}

assignPosition(element('chair'), stage.chair);
for (const [role, origin] of Object.entries(stage.origins)) {
  const label = element(`origin-${role}-label`);
  label.textContent = origin.label;
  label.setAttribute('x', origin.x + 50);
  label.setAttribute('y', origin.y + 5);
}

function firstMarkAuthor(kind) {
  return castForRole({ ...state, pass: 0 }, markRoles[kind]);
}

function selectedPoint(kind) {
  return stage[kind].find(({ id }) => id === state.marks[kind]);
}

const markOptions = Object.fromEntries(markKinds.map((kind) => {
  const group = document.createElement('div');
  group.className = 'mark-buttons';
  element('mark-options').append(group);
  const options = stage[kind].map((point) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = point.label;
    button.addEventListener('click', () => {
      const selected = chooseMark(state, kind, point.id);
      if (selected === state) return;
      state = selected;
      element('export-status').textContent = '文件只在本机生成。';
      render(`${firstMarkAuthor(kind)} 选定${markNames[kind]}：${point.label}。可以前往下一步。`);
    });
    group.append(button);

    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.classList.add('stage-mark');
    dot.setAttribute('cx', point.x);
    dot.setAttribute('cy', point.y);
    element('stage-marks').append(dot);
    return { point, button, dot };
  });
  return [kind, { group, options }];
}));

function renderStage() {
  const cueIndex = state.phase === 'intro' ? -1 : state.cueIndex;
  const stop = selectedPoint('stop');
  const yieldPoint = selectedPoint('yield');
  const positions = {
    arrive: cueIndex >= 0 && cueIndex < 4 && stop ? stop : stage.origins.arrive,
    hold: cueIndex >= 3 && cueIndex < 5 ? stage.beside : cueIndex >= 1 && cueIndex < 3 && yieldPoint ? yieldPoint : stage.origins.hold
  };
  const currentActor = state.phase === 'playing' ? castForRole(state, SCORE.cues[state.cueIndex].actor) : null;
  for (const role of Object.keys(positions)) {
    const cast = castForRole(state, role);
    const suffix = cast.toLowerCase();
    const performer = element(`performer-${suffix}`);
    assignPosition(performer, positions[role]);
    performer.dataset.active = String(currentActor === cast);
    const facing = role === 'arrive' && cueIndex >= 2 && cueIndex < 4 ? 180 : 0;
    element(`facing-${suffix}`).setAttribute('transform', `rotate(${facing})`);
    element(`cast-${suffix}`).textContent = `${cast} · ${roles[role].name} · 起点：${stage.origins[role].label}`;
  }
}

function renderMarks(kind) {
  const editing = Boolean(kind && state.pass === 0);
  element('mark-picker').hidden = !editing;
  element('inherited-mark').hidden = !kind || state.pass === 0;
  for (const markKind of markKinds) {
    const point = selectedPoint(markKind);
    const author = firstMarkAuthor(markKind);
    element(`${markKind}-memory`).textContent = point ? `${point.label} · 第一轮由 ${author} 选定` : '待选';
    const { group, options } = markOptions[markKind];
    group.hidden = !editing || kind !== markKind;
    for (const option of options) {
      const selected = option.point === point;
      option.button.setAttribute('aria-pressed', String(selected));
      option.dot.dataset.selected = String(selected);
      option.dot.dataset.available = String(!group.hidden);
      option.dot.setAttribute('r', selected ? 22 : 5);
    }
    if (kind !== markKind) continue;
    if (editing) {
      element('mark-title').textContent = `由 ${author} 选${markNames[kind]}`;
      element('mark-note').textContent = point ? `已选：${point.label}。第二轮沿用这个位置。` : `请先选一个${markNames[kind]}，再进入下一个动作。`;
    } else if (point) {
      element('inherited-mark').textContent = `沿用${markNames[kind]}：${point.label}。这是 ${author} 第一轮选定的位置。`;
    }
  }
  return editing && !selectedPoint(kind);
}

function render(announcement) {
  const isPlaying = state.phase === 'playing';
  const isIntro = state.phase === 'intro';
  const isSwap = state.phase === 'swap';
  const isEnding = state.phase === 'ending';
  const arriveCast = castForRole(state, 'arrive');
  const holdCast = castForRole(state, 'hold');
  const otherFirstCast = state.firstCast === 'A' ? 'B' : 'A';
  const passName = passNames[state.pass];
  const markKind = isPlaying ? markKinds[state.cueIndex] : undefined;
  const waitingForMark = renderMarks(markKind);
  element('pass-label').textContent = `${passName} / ${state.pass === 0 ? '原分角' : '角色已互换'}`;
  element('casting').hidden = !(isIntro && state.pass === 0);
  element('choose-a').setAttribute('aria-pressed', String(state.firstCast === 'A'));
  element('choose-b').setAttribute('aria-pressed', String(state.firstCast === 'B'));
  element('scene-intro').hidden = isPlaying;
  element('reading-note').hidden = !isIntro;
  element('role-notes').hidden = !isIntro;
  element('cue-text').hidden = !isPlaying;
  element('swap-casting').hidden = !isSwap;
  element('back').disabled = isIntro && state.pass === 0;
  element('next').hidden = isEnding;
  element('next').disabled = waitingForMark;
  element('next-arrow').hidden = isSwap;
  element('pace-note').textContent = isEnding
    ? '停在这里，或用「重新开始」回到开场并清空标记。'
    : '不计时。两人准备好后，再往下走。';

  for (const [index, mark] of cueMarks.entries()) {
    mark.dataset.visited = String(!isIntro && index <= state.cueIndex);
    if (isPlaying && index === state.cueIndex) mark.setAttribute('aria-current', 'step');
    else mark.removeAttribute('aria-current');
  }

  if (isPlaying) {
    const cue = SCORE.cues[state.cueIndex];
    const actorRole = roles[cue.actor];
    const stillRole = roles[cue.actor === 'arrive' ? 'hold' : 'arrive'];
    const actorCast = castForRole(state, actorRole.id);
    const stillCast = castForRole(state, stillRole.id);
    element('cue-label').textContent = `动作 ${String(state.cueIndex + 1).padStart(2, '0')} / ${String(SCORE.cues.length).padStart(2, '0')}`;
    element('cue-title').textContent = cue.title;
    element('actor-label').textContent = `${actorCast} · ${actorRole.name} / 动作`;
    element('action').textContent = cue.action;
    element('still-label').textContent = `${stillCast} · ${stillRole.name} / 留在场上`;
    element('still').textContent = cue.still;
    element('thought-copy').textContent = cue.thought;
    element('next-label').textContent = state.cueIndex < SCORE.cues.length - 1 ? '下一步' : `${passName}落幕`;
    const markPrompt = waitingForMark ? `请由 ${actorCast} 选${markNames[markKind]}。`
      : markKind && state.pass === 1 ? element('inherited-mark').textContent : '';
    element('status').textContent = announcement ?? `${passName}，动作 ${state.cueIndex + 1}：${cue.title}。${actorCast} 演${actorRole.name}：${cue.action}${stillCast} 演${stillRole.name}：${cue.still}${markPrompt}`;
  } else if (isIntro) {
    element('cue-label').textContent = state.pass === 0 ? '开场 / BEFORE THE FIRST STEP' : '再开场 / THE SAME SIX CUES';
    element('cue-title').textContent = state.pass === 0 ? '从入口与椅前开始。' : '人换起点，标记留下。';
    element('scene-copy').textContent = state.pass === 0
      ? SCORE.setting
      : `${arriveCast} 现在是来者，从入口开始；${holdCast} 现在是守位，从椅前开始。沿用第一轮的停点和让路点，把同一组动作再走一遍。也可以默读或桌面代演。`;
    element('next-label').textContent = `开始${passName}`;
    element('status').textContent = announcement ?? `${passName}开场。${arriveCast} 演来者，从入口开始；${holdCast} 演守位，从椅前开始。`;
  } else if (isSwap) {
    element('cue-label').textContent = '幕间 / EXCHANGE THE ROLES';
    element('cue-title').textContent = '把角色，交给另一位。';
    element('scene-copy').textContent = '交换来者与守位，也交换起点。保留第一轮选定的停点和让路点；动作、次序与文字保持不变。';
    element('swap-casting').textContent = `第二轮：${holdCast} 从入口开始，${arriveCast} 从椅前开始。`;
    element('next-label').textContent = '换角色，再演一次';
    element('status').textContent = `第一轮动作谱结束。等待你们换角色。${element('swap-casting').textContent}两枚标记保留。`;
  } else {
    element('cue-label').textContent = '终场 / LEAVE A PLACE';
    element('cue-title').textContent = '把这个位置，留在这里。';
    element('scene-copy').textContent = '两轮动作谱到这里结束。A 和 B 停在第二轮各自的起点。椅子仍然空着。';
    element('status').textContent = '已到第二轮终场。这里不记录演出，也不判断动作是否实际完成。';
  }

  element('handoff-casting').textContent = `第一轮 ${state.firstCast} 演来者，${otherFirstCast} 演守位；第二轮 ${otherFirstCast} 演来者，${state.firstCast} 演守位。`;
  renderStage();
}

function download(content, mime, filename) {
  const previousUrl = downloadUrls.get(filename);
  if (previousUrl) URL.revokeObjectURL(previousUrl);
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  downloadUrls.set(filename, url);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

function exportScore(format) {
  try {
    if (format === 'html') download(renderHandoff(state.firstCast, state.marks), 'text/html;charset=utf-8', 'a-place-held-score.html');
    else download(JSON.stringify(makeHandoff(state.firstCast, state.marks), null, 2) + '\n', 'application/json;charset=utf-8', 'a-place-held-score.json');
    const pending = markKinds.filter((kind) => !selectedPoint(kind)).map((kind) => markNames[kind]);
    const markStatus = pending.length ? `${pending.join('、')}仍待选。` : '保留第一轮的两枚标记。';
    element('export-status').textContent = `已生成${format === 'html' ? '独立 HTML 剧谱' : '动作谱 JSON'}：第一轮由 ${state.firstCast} 演来者。${markStatus}`;
  } catch (error) {
    element('export-status').textContent = `未能生成剧谱：${error.message}`;
  }
}

for (const cast of ['A', 'B']) {
  element(`choose-${cast.toLowerCase()}`).addEventListener('click', () => {
    if (state.phase !== 'intro' || state.pass !== 0 || state.firstCast === cast) return;
    state = createState(cast);
    element('export-status').textContent = '文件只在本机生成。';
    render();
  });
}

function turnPage(nextState) {
  if (nextState === state) return;
  const lastPhase = state.phase;
  state = nextState;
  element('thought').open = false;
  render();
  if (lastPhase !== state.phase || document.activeElement?.disabled) element('cue-title').focus();
}

element('next').addEventListener('click', () => turnPage(state.phase === 'swap' ? switchPass(state) : advance(state)));
element('back').addEventListener('click', () => turnPage(rewind(state)));
element('reset').addEventListener('click', () => {
  state = createState(state.firstCast);
  element('thought').open = false;
  element('export-status').textContent = '文件只在本机生成。';
  render('已回到第一轮开场，清空两枚标记，保留最初分角。');
  element(`choose-${state.firstCast.toLowerCase()}`).focus();
});
element('export-html').addEventListener('click', () => exportScore('html'));
element('export-json').addEventListener('click', () => exportScore('json'));
window.addEventListener('pagehide', () => {
  for (const url of downloadUrls.values()) URL.revokeObjectURL(url);
  downloadUrls.clear();
});
for (const id of ['reset', 'choose-a', 'choose-b', 'export-html', 'export-json']) element(id).disabled = false;
render();
