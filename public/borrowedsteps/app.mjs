import { LEVELS } from './levels.mjs';
import { createState, isSolved, legalMoves, makeReplay, step, validateReplay } from './engine.mjs';

const ids = [
  'rules-toggle', 'rules', 'level-list', 'level-number', 'level-title', 'level-line', 'board', 'board-title', 'board-description',
  'actor-0', 'actor-1', 'actor-0-state', 'actor-1-state', 'turn-note', 'move-up', 'move-right', 'move-down', 'move-left',
  'undo', 'reset', 'status', 'arrival', 'arrival-kicker', 'arrival-title', 'arrival-text', 'ending-note', 'next-level',
  'hint', 'hint-text', 'apply-hint', 'export-replay', 'import-replay', 'file-status',
];
const elements = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const svgNamespace = 'http://www.w3.org/2000/svg';
const directionLabels = { up: '向上', right: '向右', down: '向下', left: '向左' };
const directionKeys = { ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left', w: 'up', d: 'right', s: 'down', a: 'left' };

const state = {
  level: null,
  levelIndex: 0,
  current: null,
  actor: 0,
  moves: [],
  history: [],
  revision: 0,
  hint: null,
  solverPending: false,
  importGeneration: 0,
};

let solver = null;
try {
  solver = new Worker(new URL('./solver-worker.mjs', import.meta.url), { type: 'module' });
} catch {
  elements.hint.disabled = true;
  elements['hint-text'].textContent = '这台浏览器无法开启本地提示；花园仍可以照常探索。';
}

function svg(tag, attributes = {}, text) {
  const element = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = String(text);
  return element;
}

function describeActor(actor) { return actor === 0 ? '赭圆' : '青菱'; }

function invalidateSolver() {
  state.revision += 1;
  state.hint = null;
  state.solverPending = false;
  elements['hint-text'].textContent = '需要时，只看接下来的一步。\n你仍可以按自己的想法走。';
  elements['apply-hint'].hidden = true;
  if (solver) elements.hint.disabled = isSolved(state.level, state.current);
}

function buildLevelList() {
  const fragment = document.createDocumentFragment();
  LEVELS.forEach((level, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'level-button';
    button.textContent = String(index + 1).padStart(2, '0');
    button.setAttribute('aria-label', '第 ' + (index + 1) + ' 庭：' + level.title);
    button.setAttribute('aria-current', index === state.levelIndex ? 'step' : 'false');
    button.setAttribute('aria-pressed', String(index === state.levelIndex));
    button.addEventListener('click', () => loadLevel(index));
    fragment.append(button);
  });
  elements['level-list'].replaceChildren(fragment);
}

function loadLevel(index) {
  if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return;
  state.importGeneration += 1;
  state.levelIndex = index;
  state.level = LEVELS[index];
  state.current = createState(state.level);
  state.actor = 0;
  state.moves = [];
  state.history = [{ state: structuredClone(state.current), moves: [], actor: state.actor }];
  invalidateSolver();
  elements['file-status'].textContent = '不上传，不自动存储；关掉页面前，需要的话请自己带走。';
  elements['file-status'].classList.remove('is-error');
  elements.arrival.hidden = true;
  buildLevelList();
  render();
}

function gridGeometry() {
  const columns = Math.max(1, state.level.width);
  const rows = Math.max(1, state.level.height);
  const cell = Math.min(72, 464 / columns, 370 / rows);
  const gap = Math.max(5, cell * 0.105);
  const stepSize = cell + gap;
  return {
    cell,
    step: stepSize,
    x: (600 - (columns - 1) * stepSize) / 2,
    y: (500 - (rows - 1) * stepSize) / 2,
  };
}

function positionFor(index, geometry = gridGeometry()) {
  const position = state.level.cells[index];
  return { x: geometry.x + position.x * geometry.step, y: geometry.y + position.y * geometry.step };
}

function legalToSet(actor) {
  return new Set(legalMoves(state.level, state.current, actor).map(move => move.to));
}

function cellName(index) {
  const position = state.level.cells[index];
  return '第 ' + (position.x + 1) + ' 列、第 ' + (position.y + 1) + ' 行';
}

function drawGarden() {
  const board = elements.board;
  const geometry = gridGeometry();
  const legal = legalToSet(state.actor);
  const actorPositions = new Map([[state.current.positions[0], 0], [state.current.positions[1], 1]]);
  const goalMap = new Map([[state.level.goals[0], 0], [state.level.goals[1], 1]]);
  const pad = Math.max(38, geometry.cell * 0.68);
  const defs = svg('defs');
  const filter = svg('filter', { id: 'stone-shadow', x: '-25%', y: '-25%', width: '150%', height: '150%' });
  filter.append(svg('feDropShadow', { dx: '0', dy: '2.5', stdDeviation: '2.4', 'flood-color': '#4b574d', 'flood-opacity': '.15' }));
  defs.append(filter);
  const garden = svg('g', { class: 'garden-reed', 'aria-hidden': 'true' });
  garden.append(
    svg('path', { d: 'M' + pad + ' 74 Q103 55 146 86 M' + (600 - pad) + ' 105 Q500 64 468 90 M80 414 Q128 449 181 420 M' + (600 - 73) + ' 425 Q499 454 465 416', class: 'garden-reed' }),
    svg('circle', { cx: '58', cy: '72', r: '3', fill: '#acb99c' }),
    svg('circle', { cx: '542', cy: '432', r: '3', fill: '#acb99c' }),
  );
  const children = [defs, garden];

  state.level.cells.forEach((position, index) => {
    const floor = state.current.floors[index];
    const center = positionFor(index, geometry);
    const half = geometry.cell / 2;
    const corner = Math.min(geometry.cell * 0.21, 14);
    const d = 'M' + (center.x - half + corner) + ' ' + (center.y - half)
      + ' H' + (center.x + half - corner) + ' Q' + (center.x + half) + ' ' + (center.y - half) + ' ' + (center.x + half) + ' ' + (center.y - half + corner)
      + ' V' + (center.y + half - corner) + ' Q' + (center.x + half) + ' ' + (center.y + half) + ' ' + (center.x + half - corner) + ' ' + (center.y + half)
      + ' H' + (center.x - half + corner) + ' Q' + (center.x - half) + ' ' + (center.y + half) + ' ' + (center.x - half) + ' ' + (center.y + half - corner)
      + ' V' + (center.y - half + corner) + ' Q' + (center.x - half) + ' ' + (center.y - half) + ' ' + (center.x - half + corner) + ' ' + (center.y - half) + ' Z';
    const occupiedBy = actorPositions.has(index) ? actorPositions.get(index) : null;
    const roleLabel = '石格 ' + cellName(index) + (floor === 0 ? '，白格，两人可走' : floor === 1 ? '，赭圆格，仅赭圆可走' : '，青菱格，仅青菱可走');
    const stateLabel = occupiedBy === null ? '' : '，' + describeActor(occupiedBy) + '正在这里';
    const goalLabel = goalMap.has(index) ? '，' + describeActor(goalMap.get(index)) + '的花印目的地' : '';
    const group = svg('g', {
      class: 'stone floor-' + floor,
      role: 'button',
      tabindex: '0',
      'data-cell': index,
      'aria-label': roleLabel + goalLabel + stateLabel + (legal.has(index) ? '，选中角色可走到这里' : ''),
      'aria-disabled': String(!legal.has(index) && (occupiedBy === null || occupiedBy === state.actor)),
    });
    group.append(svg('path', { d, class: 'stone-shadow' }), svg('path', { d, class: 'stone-base', filter: 'url(#stone-shadow)' }));
    const textureSize = Math.max(7, geometry.cell * 0.17);
    if (floor === 0) {
      group.append(svg('circle', { cx: center.x - textureSize * 0.55, cy: center.y - textureSize * 0.2, r: '1.25', class: 'stone-grain' }));
      group.append(svg('circle', { cx: center.x + textureSize * 0.48, cy: center.y + textureSize * 0.35, r: '1.25', class: 'stone-grain' }));
    } else if (floor === 1) {
      group.append(svg('text', { x: center.x, y: center.y + textureSize * 0.46, class: 'stone-etch', 'text-anchor': 'middle', 'font-size': textureSize * 1.1 }, '○'));
    } else {
      group.append(svg('path', { d: 'M' + center.x + ' ' + (center.y - textureSize * .56) + ' L' + (center.x + textureSize * .56) + ' ' + center.y + ' L' + center.x + ' ' + (center.y + textureSize * .56) + ' L' + (center.x - textureSize * .56) + ' ' + center.y + ' Z', class: 'stone-etch' }));
    }
    if (goalMap.has(index)) {
      const actor = goalMap.get(index);
      if (actor === 0) group.append(svg('circle', { cx: center.x, cy: center.y, r: geometry.cell * .34, class: 'goal-mark goal-0' }));
      else {
        const radius = geometry.cell * .34;
        group.append(svg('path', { d: 'M' + center.x + ' ' + (center.y - radius) + ' L' + (center.x + radius) + ' ' + center.y + ' L' + center.x + ' ' + (center.y + radius) + ' L' + (center.x - radius) + ' ' + center.y + ' Z', class: 'goal-mark goal-1' }));
      }
    }
    if (legal.has(index) && occupiedBy === null) {
      group.append(svg('circle', { cx: center.x, cy: center.y, r: Math.max(4, geometry.cell * .075), class: 'legal-dot' }));
    }
    if (occupiedBy !== null) {
      const actor = occupiedBy;
      const radius = geometry.cell * .22;
      const token = svg('g', { class: 'traveler traveler-' + actor + (actor === state.actor ? ' traveler-selected' : ''), 'aria-hidden': 'true' });
      token.append(svg('circle', { cx: center.x, cy: center.y, r: radius * 1.55, class: 'traveler-selection' }));
      if (actor === 0) {
        token.append(svg('circle', { cx: center.x, cy: center.y, r: radius, class: 'traveler-body' }));
      } else {
        token.append(svg('path', { d: 'M' + center.x + ' ' + (center.y - radius) + ' L' + (center.x + radius) + ' ' + center.y + ' L' + center.x + ' ' + (center.y + radius) + ' L' + (center.x - radius) + ' ' + center.y + ' Z', class: 'traveler-body' }));
      }
      token.append(svg('circle', { cx: center.x - radius * .25, cy: center.y - radius * .08, r: Math.max(1.5, radius * .13), class: 'traveler-eye' }));
      group.append(token);
    }
    if (state.hint && state.hint.to === index && !state.solverPending) {
      group.append(svg('circle', { cx: center.x, cy: center.y, r: geometry.cell * .42, class: 'hint-ring' }));
    }
    const title = svg('title', {}, roleLabel + goalLabel + stateLabel);
    group.append(title);
    group.addEventListener('click', () => chooseCell(index));
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        chooseCell(index);
      }
    });
    children.push(group);
  });

  board.replaceChildren(...children);
  board.dataset.actor = String(state.actor);
  const desc = '第 ' + (state.levelIndex + 1) + ' 庭“' + state.level.title + '”。' + state.level.cells.length + ' 块花园石面。赭圆位于' + cellName(state.current.positions[0]) + '，青菱位于' + cellName(state.current.positions[1]) + '。两者必须分别站在指定花印格上。';
  elements['board-title'].textContent = '第 ' + (state.levelIndex + 1) + ' 庭：' + state.level.title;
  elements['board-description'].textContent = desc;
}

function updateInterface() {
  const solved = isSolved(state.level, state.current);
  const legal = legalMoves(state.level, state.current, state.actor);
  elements['level-number'].textContent = String(state.levelIndex + 1).padStart(2, '0') + ' / ' + String(LEVELS.length).padStart(2, '0');
  elements['level-title'].textContent = state.level.title;
  elements['level-line'].textContent = state.level.line;
  elements['actor-0'].setAttribute('aria-pressed', String(state.actor === 0));
  elements['actor-1'].setAttribute('aria-pressed', String(state.actor === 1));
  elements['actor-0-state'].textContent = state.current.positions[0] === state.level.goals[0] ? '已到花印' : state.current.positions[0] === state.level.goals[1] ? '在另一枚花印' : '第 ' + (state.current.positions[0] + 1) + ' 块石面';
  elements['actor-1-state'].textContent = state.current.positions[1] === state.level.goals[1] ? '已到花印' : state.current.positions[1] === state.level.goals[0] ? '在另一枚花印' : '第 ' + (state.current.positions[1] + 1) + ' 块石面';
  elements['turn-note'].textContent = solved ? '两人已经同行抵达。你仍可以换人、再走，或退回先前一步。' : state.actor === 0
    ? '轮到赭圆。它离开时，石面会变成青菱之路。'
    : '轮到青菱。它离开时，石面会变成赭圆之路。';
  for (const [direction, elementId] of [['up', 'move-up'], ['right', 'move-right'], ['down', 'move-down'], ['left', 'move-left']]) {
    elements[elementId].disabled = !legal.some(move => move.direction === direction);
  }
  elements.undo.disabled = state.moves.length === 0;
  elements.reset.disabled = false;
  elements.hint.disabled = !solver || solved || state.solverPending;
  elements['export-replay'].disabled = false;
  if (solved) {
    elements['arrival-kicker'].textContent = state.levelIndex === LEVELS.length - 1 ? '这一庭，暂时到这里' : '两人一起抵达';
    elements['arrival-title'].textContent = state.levelIndex === LEVELS.length - 1 ? '花园把脚步收好。' : '这一次，路接上了。';
    elements['arrival-text'].textContent = state.level.after;
    elements['ending-note'].hidden = state.levelIndex !== LEVELS.length - 1;
    elements['next-level'].textContent = state.levelIndex === LEVELS.length - 1 ? '回到第一庭，再走一次' : '走进下一庭';
    elements.arrival.hidden = false;
  } else {
    elements.arrival.hidden = true;
  }
  drawGarden();
  buildLevelList();
  if (!solved && !state.solverPending) {
    const actorName = describeActor(state.actor);
    elements.status.textContent = legal.length
      ? actorName + '在第 ' + (state.levelIndex + 1) + ' 庭；' + legal.length + ' 个方向可以走。'
      : actorName + '暂时没有可走的相邻石面。可以换另一位旅人，或退一步。';
  } else if (solved) {
    elements.status.textContent = state.levelIndex === LEVELS.length - 1
      ? '这一庭是花园的最后一庭；两人都已站在自己的花印上。'
      : '两位旅人都站在各自的花印上。可以看看留下的花园，再决定要不要继续。';
  }
}

function render() {
  updateInterface();
}

function chooseActor(actor) {
  if (actor !== 0 && actor !== 1) return;
  state.actor = actor;
  render();
}

function clearHint(text = '需要时，只看接下来的一步。\n你仍可以按自己的想法走。') {
  state.hint = null;
  state.solverPending = false;
  elements['hint-text'].textContent = text;
  elements['apply-hint'].hidden = true;
}

function moveActor(actor, direction, { announce = true } = {}) {
  if (!state.level || (actor !== 0 && actor !== 1) || !['up', 'right', 'down', 'left'].includes(direction)) return false;
  const moved = step(state.level, state.current, actor, direction);
  if (!moved) {
    if (announce) elements.status.textContent = describeActor(actor) + '不能往这边走；这一步没有写进路程。';
    return false;
  }
  state.importGeneration += 1;
  const record = { actor, direction };
  state.current = moved;
  state.moves = [...state.moves, record];
  state.history = [...state.history, { state: structuredClone(moved), moves: [...state.moves], actor }];
  state.actor = actor;
  invalidateSolver();
  render();
  if (announce && !isSolved(state.level, state.current)) {
    const destination = state.current.positions[actor];
    elements.status.textContent = describeActor(actor) + '走到' + cellName(destination) + '；刚离开的那块地，已经留给' + describeActor(1 - actor) + '。';
  }
  return true;
}

function chooseCell(index) {
  if (!state.level || !Number.isInteger(index)) return;
  if (index === state.current.positions[1 - state.actor]) {
    const otherActor = 1 - state.actor;
    chooseActor(otherActor);
    elements.status.textContent = describeActor(otherActor) + '正在这块石面上；已替你选中它。';
    return;
  }
  const move = legalMoves(state.level, state.current, state.actor).find(item => item.to === index);
  if (!move) {
    elements.status.textContent = '这不是' + describeActor(state.actor) + '可以走到的相邻石面；没有改变花园。';
    return;
  }
  moveActor(state.actor, move.direction);
}

function undoMove() {
  if (!state.moves.length || state.history.length < 2) return;
  state.importGeneration += 1;
  const undone = state.history.at(-1);
  state.history = state.history.slice(0, -1);
  const previous = state.history.at(-1);
  state.current = structuredClone(previous.state);
  state.moves = [...previous.moves];
  state.actor = undone.actor;
  elements.arrival.hidden = true;
  invalidateSolver();
  render();
  elements.status.textContent = '刚才那一步和它留下的颜色一起退回；现在轮到' + describeActor(state.actor) + '。';
}

function requestHint() {
  if (!solver || state.solverPending || isSolved(state.level, state.current)) return;
  state.solverPending = true;
  state.hint = null;
  const revision = state.revision;
  elements['hint-text'].textContent = '正在陪两位旅人想下一步……\n你可以继续观察花园。';
  elements['apply-hint'].hidden = true;
  render();
  try {
    solver.postMessage({ levelId: state.level.id, state: structuredClone(state.current), revision });
  } catch {
    if (revision !== state.revision) return;
    state.solverPending = false;
    elements['hint-text'].textContent = '这次提示没有发出去；花园没有变化，可以继续自己走。';
    render();
  }
}

function handleHintReply(event) {
  const reply = event.data;
  if (!reply || reply.revision !== state.revision) return;
  state.solverPending = false;
  if (reply.status === 'solved' && Array.isArray(reply.moves) && reply.moves.length) {
    const move = reply.moves[0];
    if ((move.actor !== 0 && move.actor !== 1) || !['up', 'right', 'down', 'left'].includes(move.direction)) {
      clearHint('这次没有收到能核对的一步；花园没有改变。');
      render();
      return;
    }
    const currentLegal = legalMoves(state.level, state.current, move.actor);
    const valid = currentLegal.find(candidate => candidate.direction === move.direction);
    if (!valid) {
      clearHint('这一步和当前花园对不上；没有代你移动。你仍可以自己走。');
      render();
      return;
    }
    state.hint = { actor: move.actor, direction: move.direction, to: valid.to, revision: reply.revision };
    elements['hint-text'].textContent = '先让' + describeActor(move.actor) + directionLabels[move.direction] + '一步。\n提示只照亮这一步，后面的路还是你们自己走。';
    elements['apply-hint'].hidden = false;
    elements['apply-hint'].disabled = false;
  } else if (reply.status === 'unsolvable') {
    clearHint('从这一刻开始，在这座固定花园里已经没有抵达方法。\n可以退一步，或从头再来；这不是失误惩罚。');
  } else if (reply.status === 'budget') {
    clearHint('这次没能在提示预算内找到路。\n这不等于无解；你可以继续探索。');
  } else {
    clearHint('这次提示没有形成可走的一步；你仍可以继续探索。');
  }
  render();
}

function applyHint() {
  const hint = state.hint;
  if (!hint || hint.revision !== state.revision) return;
  const valid = legalMoves(state.level, state.current, hint.actor).find(move => move.direction === hint.direction && move.to === hint.to);
  if (!valid) {
    clearHint('花园已经变了；旧提示不再适用。');
    render();
    return;
  }
  moveActor(hint.actor, hint.direction);
}

function exportReplay() {
  try {
    const project = makeReplay(state.level, state.moves);
    const blobUrl = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = 'borrowed-steps-' + state.level.id + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    elements['file-status'].textContent = '已导出“' + state.level.title + '”的 ' + state.moves.length + ' 步回放；文件不含账户或个人信息。';
    elements['file-status'].classList.remove('is-error');
  } catch (error) {
    elements['file-status'].textContent = error instanceof Error ? error.message : '回放没有生成；花园保持原样。';
    elements['file-status'].classList.add('is-error');
  }
}

function importReplay(event) {
  const file = event.target.files?.[0];
  const generation = ++state.importGeneration;
  event.target.value = '';
  if (!file) return;
  if (file.size > 262144) {
    elements['file-status'].textContent = '这份 JSON 超过本地回放读取上限；当前花园没有变化。';
    elements['file-status'].classList.add('is-error');
    return;
  }
  elements['file-status'].textContent = '正在从关卡起点逐步核对这份走法；可以继续看当前花园。';
  elements['file-status'].classList.remove('is-error');
  file.text().then(text => {
    if (generation !== state.importGeneration) return;
    let project;
    try {
      project = JSON.parse(text);
    } catch {
      throw new TypeError('文件不是有效 JSON；当前花园没有变化。');
    }
    const verified = validateReplay(project);
    if (!verified || !verified.level || !Array.isArray(verified.moves)) throw new TypeError('走法无法按内置关卡逐步验证；当前花园没有变化。');
    const levelIndex = LEVELS.findIndex(level => level.id === verified.level.id);
    if (levelIndex < 0) throw new TypeError('文件指向的关卡不在本机内置花园中。');
    let current = createState(verified.level);
    let history = [{ state: structuredClone(current), moves: [], actor: 0 }];
    let moves = [];
    for (const move of verified.moves) {
      const next = step(verified.level, current, move.actor, move.direction);
      if (!next) throw new TypeError('逐步核对没有通过；当前花园没有变化。');
      current = next;
      moves = [...moves, { actor: move.actor, direction: move.direction }];
      history = [...history, { state: structuredClone(current), moves: [...moves], actor: move.actor }];
    }
    if (generation !== state.importGeneration) return;
    state.levelIndex = levelIndex;
    state.level = verified.level;
    state.current = structuredClone(current);
    state.moves = [...moves];
    state.history = history;
    state.actor = moves.length ? moves.at(-1).actor : 0;
    invalidateSolver();
    elements.arrival.hidden = !isSolved(state.level, state.current);
    elements['file-status'].textContent = '已在“' + state.level.title + '”打开 ' + moves.length + ' 步；可以逐步撤销。';
    elements['file-status'].classList.remove('is-error');
    buildLevelList();
    render();
    elements.status.textContent = '回放已从内置关卡起点重放并核对；每一步仍能撤回。';
  }).catch(error => {
    if (generation !== state.importGeneration) return;
    elements['file-status'].textContent = error instanceof Error ? error.message : '回放没有通过核对；当前花园没有变化。';
    elements['file-status'].classList.add('is-error');
  });
}

function handleKeyboard(event) {
  if (event.key === 'Tab' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
  const focusedControl = target?.closest('button, a, summary');
  const focusedBoard = target?.closest('#board');
  if (focusedControl && !focusedBoard) return;
  if (event.key === '1') {
    event.preventDefault();
    chooseActor(0);
    return;
  }
  if (event.key === '2') {
    event.preventDefault();
    chooseActor(1);
    return;
  }
  if (event.key.toLowerCase() === 'z') {
    event.preventDefault();
    undoMove();
    return;
  }
  const direction = directionKeys[event.key] ?? directionKeys[event.key.toLowerCase()];
  if (direction) {
    event.preventDefault();
    moveActor(state.actor, direction);
  }
}

elements['rules-toggle'].addEventListener('click', () => {
  const isOpen = elements.rules.hidden;
  elements.rules.hidden = !isOpen;
  elements['rules-toggle'].setAttribute('aria-expanded', String(isOpen));
  elements['rules-toggle'].lastElementChild.textContent = isOpen ? ' −' : ' ＋';
});
elements['actor-0'].addEventListener('click', () => chooseActor(0));
elements['actor-1'].addEventListener('click', () => chooseActor(1));
document.querySelectorAll('.direction-pad button').forEach(button => {
  button.addEventListener('click', () => moveActor(state.actor, button.dataset.direction));
});
elements.undo.addEventListener('click', undoMove);
elements.reset.addEventListener('click', () => loadLevel(state.levelIndex));
elements['next-level'].addEventListener('click', () => loadLevel((state.levelIndex + 1) % LEVELS.length));
elements.hint.addEventListener('click', requestHint);
elements['apply-hint'].addEventListener('click', applyHint);
elements['export-replay'].addEventListener('click', exportReplay);
elements['import-replay'].addEventListener('change', importReplay);
window.addEventListener('keydown', handleKeyboard);

if (solver) {
  solver.addEventListener('message', handleHintReply);
  solver.addEventListener('error', event => {
    if (!state.solverPending) return;
    state.solverPending = false;
    clearHint('本地提示引擎没有打开；游玩与撤销仍可继续。');
    render();
    elements.status.textContent = '提示引擎没有打开；花园没有改变。';
    event.preventDefault();
  });
}

if (!LEVELS.length) {
  elements['level-title'].textContent = '花园还在长叶';
  elements['level-line'].textContent = '本机没有可玩的内置关卡。';
  elements.status.textContent = '关卡清单为空；没有预填结果。';
  elements.reset.disabled = true;
  elements.hint.disabled = true;
  elements['export-replay'].disabled = true;
} else {
  loadLevel(0);
}
