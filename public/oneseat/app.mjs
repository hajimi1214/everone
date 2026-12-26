import {
  SCENARIO,
  chooseFinal,
  chooseInitial,
  createRound,
  inviteNewcomer,
  readView,
  revealPrivateCard
} from './engine.mjs';

let round = createRound();
const pageStatus = document.getElementById('page-status');
const earlyCards = document.getElementById('early-cards');
const privateCard = document.getElementById('private-card');
const initialChoices = document.getElementById('initial-choices');
const finalChoices = document.getElementById('final-choices');
const outcome = document.getElementById('outcome');
const invitation = document.getElementById('invitation');
const printCards = document.getElementById('print-cards');
const phaseIds = ['initial', 'arrival', 'invitation', 'review', 'debrief'];
const stepIds = ['step-shared', 'step-arrive', 'step-reveal', 'step-final'];

function makeCard(card) {
  const element = document.createElement('article');
  element.className = 'role-card';
  const title = document.createElement('strong');
  title.textContent = card.reader + ' · ' + card.title;
  const body = document.createElement('span');
  body.textContent = card.body;
  element.append(title, body);
  return element;
}

function renderEarlyCards(cards) {
  earlyCards.replaceChildren(...cards.map(makeCard));
}

function renderChoices(container, options, value, handler, disabled = false) {
  container.replaceChildren(...options.map(option => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = option.label;
    button.disabled = disabled;
    button.setAttribute('aria-pressed', String(option.id === value));
    button.addEventListener('click', () => handler(option.id));
    return button;
  }));
}

function renderOutcome(view) {
  if (!view.debrief) {
    outcome.hidden = true;
    outcome.replaceChildren();
    return;
  }
  outcome.hidden = false;
  const heading = document.createElement('strong');
  const selected = view.options.find(option => option.id === view.finalChoice);
  heading.textContent = '最终决定：' + selected.label;
  const detail = document.createElement('p');
  detail.textContent = view.finalChoice === view.initialChoice
    ? '小组保留了暂定选择。下面只核对这轮虚构条件，不给组员打分。'
    : '小组调整了暂定选择。下面只核对这轮虚构条件，不评价是“服从”还是“团结”。';
  const table = document.createElement('table');
  const header = document.createElement('tr');
  for (const label of ['房间', '来宾 ≥ 8', '布置 ≤ 10 分', '光线刻度 ≤ 4']) {
    const cell = document.createElement('th');
    cell.textContent = label;
    header.append(cell);
  }
  table.append(header);
  const rows = view.options.map(option => {
    const evaluation = view.debrief.find(result => result.optionId === option.id);
    const row = document.createElement('tr');
    const labels = [option.label, (evaluation.visitorPass ? '满足' : '不满足') + ' · ' + option.visitors,
      (evaluation.setupPass ? '满足' : '不满足') + ' · ' + option.setupMinutes + ' 分',
      (evaluation.lightPass ? '满足' : '不满足') + ' · ' + evaluation.ambientLightIndex];
    for (let index = 0; index < labels.length; index += 1) {
      const cell = document.createElement('td');
      cell.textContent = labels[index];
      if (index > 0) cell.className = [evaluation.visitorPass, evaluation.setupPass, evaluation.lightPass][index - 1]
        ? 'pass' : 'fail';
      row.append(cell);
    }
    return row;
  });
  table.append(...rows);
  const note = document.createElement('p');
  note.textContent = '这里的“达标”只由这组三条虚构卡牌规则定义，不是现实中的场地标准、光学建议或公共意见调查。';
  outcome.replaceChildren(heading, detail, table, note);
}

function render() {
  const view = readView(round);
  const phaseIndex = phaseIds.indexOf(view.phase);
  const activeStep = Math.min(phaseIndex, stepIds.length - 1);
  stepIds.forEach((id, index) => {
    const step = document.getElementById(id);
    step.hidden = index > phaseIndex;
    step.classList.toggle('step-active', index === activeStep);
    step.classList.toggle('step-complete', index < activeStep);
    step.classList.toggle('step-locked', index > phaseIndex);
  });
  renderEarlyCards(view.earlyCards);
  invitation.hidden = view.invitationPrompt === null;
  if (view.invitationPrompt) invitation.textContent = view.invitationPrompt;
  privateCard.hidden = view.privateCard === null;
  privateCard.replaceChildren(...(view.privateCard ? [makeCard(view.privateCard)] : []));
  const cardButton = document.getElementById('reveal-button');
  cardButton.disabled = view.phase !== 'invitation';
  cardButton.textContent = view.phase === 'review' || view.phase === 'debrief'
    ? '这张角色卡已经加入共同讨论' : '让后来者查看并讲出卡片';
  document.getElementById('seat-button').disabled = view.phase !== 'arrival';
  renderChoices(initialChoices, view.options, view.initialChoice, optionId => {
    round = chooseInitial(round, optionId);
    render();
    pageStatus.textContent = '先到两位已形成暂定选择；他们的理由目前只来自公开事实。';
    focusStep();
  }, view.phase !== 'initial');
  renderChoices(finalChoices, view.options, view.finalChoice, optionId => {
    round = chooseFinal(round, optionId);
    render();
    pageStatus.textContent = '三人记录了最终虚构场地选择。规则只核对条件，不评价任何玩家。';
    outcome.focus();
  }, view.phase !== 'review');
  renderOutcome(view);
  document.getElementById('late-seat').classList.toggle('is-arrived', phaseIndex >= 2);
  if (view.phase === 'arrival') pageStatus.textContent = '暂定选择固定；还没有显示后来者的观察卡。';
  else if (view.phase === 'invitation') pageStatus.textContent = '先发出一个具体邀请，给后来者真正的发言入口。';
  else if (view.phase === 'review') pageStatus.textContent = '第三张虚构卡已显示；把新事实和同一份公开要求合在一起讨论。';
}

function focusStep() {
  const heading = document.querySelector('.step-active h3');
  heading.tabIndex = -1;
  heading.focus();
}

document.getElementById('seat-button').addEventListener('click', () => {
  round = inviteNewcomer(round);
  render();
  focusStep();
});

document.getElementById('reveal-button').addEventListener('click', () => {
  if (round.phase !== 'invitation') return;
  round = revealPrivateCard(round);
  render();
  focusStep();
});

document.getElementById('reset').addEventListener('click', () => {
  round = createRound();
  render();
  pageStatus.textContent = '剧场重置。本轮所有角色和选择都只存在于当前页面内存。';
  focusStep();
});

document.getElementById('print-button').addEventListener('click', () => window.print());
for (const card of [...SCENARIO.earlyCards, SCENARIO.newcomerCard]) printCards.append(makeCard(card));
render();
