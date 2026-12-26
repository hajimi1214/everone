function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const SCENARIO = deepFreeze({
  schemaVersion: 1,
  id: 'paper-shadow',
  title: '纸影小型展示选址',
  brief: '选择一间房间开展纸影演示。至少八位预计来宾；布置时间不超过十分钟；投影影像必须清楚。',
  options: [
    { id: 'window', label: '窗边廊', visitors: 20, setupMinutes: 8 },
    { id: 'inner', label: '内墙室', visitors: 10, setupMinutes: 9 }
  ],
  constraints: { minimumVisitors: 8, maximumSetupMinutes: 10, maximumLightIndex: 4 },
  earlyCards: [
    {
      id: 'arrival-甲',
      reader: '先到角色 甲',
      title: '约访观察卡',
      body: '窗边廊预计有 20 位来宾；内墙室预计有 10 位。'
    },
    {
      id: 'arrival-乙',
      reader: '先到角色 乙',
      title: '布置观察卡',
      body: '窗边廊布置需 8 分钟；内墙室布置需 9 分钟。'
    }
  ],
  newcomerCard: {
    reader: '后来角色 丙',
    title: '17:00 幕上光线观察',
    body: '这轮虚构纸影游戏定义：光线刻度 ≤ 4 才清楚。窗边廊是 9；内墙室是 2。两项是本轮合成的游戏数字。'
  },
  invitationPrompt: '我们目前暂定“{choice}”，但还没有掌握全部条件。后来者，哪条你独有的信息会改变我们对这三条条件的判断？'
});

export const ROLES = Object.freeze({
  early: Object.freeze(SCENARIO.earlyCards.map(card => card.reader)),
  newcomer: SCENARIO.newcomerCard.reader
});

const PHASES = new Set(['initial', 'arrival', 'invitation', 'review', 'debrief']);
const OPTION_IDS = new Set(SCENARIO.options.map(option => option.id));

function requireRecord(input, label) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TypeError(label + '必须是普通对象。');
  }
}

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map(key => [key, clone(value[key])]));
  }
  return value;
}

function validChoice(choice, allowNull = false) {
  if (allowNull && choice === null) return null;
  if (typeof choice !== 'string' || !OPTION_IDS.has(choice)) {
    throw new TypeError('选项必须是本轮场景中的房间。');
  }
  return choice;
}

export function createRound() {
  return { schemaVersion: 1, phase: 'initial', initialChoice: null, finalChoice: null };
}

export function validateRound(input) {
  requireRecord(input, '角色剧场状态');
  const keys = ['schemaVersion', 'phase', 'initialChoice', 'finalChoice'];
  if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) {
    throw new TypeError('角色剧场状态必须恰含已定义的完整字段。');
  }
  if (input.schemaVersion !== 1 || !PHASES.has(input.phase)) {
    throw new TypeError('角色剧场状态版本或阶段无效。');
  }
  const initialChoice = validChoice(input.initialChoice, true);
  const finalChoice = validChoice(input.finalChoice, true);
  const earlyPhase = input.phase === 'initial';
  const lateNotRevealed = input.phase === 'arrival' || input.phase === 'invitation';
  const reviewPhase = input.phase === 'review';
  const debriefPhase = input.phase === 'debrief';
  if ((earlyPhase && (initialChoice !== null || finalChoice !== null))
    || (lateNotRevealed && (initialChoice === null || finalChoice !== null))
    || (reviewPhase && (initialChoice === null || finalChoice !== null))
    || (debriefPhase && (initialChoice === null || finalChoice === null))) {
    throw new TypeError('所选房间与角色剧场的当前阶段不相符。');
  }
  return { schemaVersion: 1, phase: input.phase, initialChoice, finalChoice };
}

function advance(round, expectedPhase, nextPhase, fields = {}) {
  const valid = validateRound(round);
  if (valid.phase !== expectedPhase) throw new TypeError('请按桌面剧场顺序完成角色步骤。');
  return validateRound({ ...valid, phase: nextPhase, ...fields });
}

export function chooseInitial(round, optionId) {
  validChoice(optionId);
  return advance(round, 'initial', 'arrival', { initialChoice: optionId });
}

export function inviteNewcomer(round) {
  return advance(round, 'arrival', 'invitation');
}

export function revealPrivateCard(round) {
  return advance(round, 'invitation', 'review');
}

export function chooseFinal(round, optionId) {
  validChoice(optionId);
  return advance(round, 'review', 'debrief', { finalChoice: optionId });
}

function evaluateOption(option, includePrivateFacts) {
  const visitorPass = option.visitors >= SCENARIO.constraints.minimumVisitors;
  const setupPass = option.setupMinutes <= SCENARIO.constraints.maximumSetupMinutes;
  const ambientLightIndex = includePrivateFacts
    ? (option.id === 'window' ? 9 : 2)
    : null;
  const lightPass = includePrivateFacts
    ? ambientLightIndex <= SCENARIO.constraints.maximumLightIndex
    : null;
  return {
    optionId: option.id,
    visitors: option.visitors,
    visitorPass,
    setupMinutes: option.setupMinutes,
    setupPass,
    ambientLightIndex,
    lightPass,
    allRequirementsPass: includePrivateFacts && visitorPass && setupPass && lightPass
  };
}

export function readView(input) {
  const round = validateRound(input);
  const hiddenRevealed = round.phase === 'review' || round.phase === 'debrief';
  const privateCard = hiddenRevealed ? clone(SCENARIO.newcomerCard) : null;
  const chosenInitial = SCENARIO.options.find(option => option.id === round.initialChoice);
  const invitationPrompt = round.phase === 'invitation' && chosenInitial
    ? SCENARIO.invitationPrompt.replace('{choice}', chosenInitial.label)
    : null;
  const debrief = round.phase === 'debrief'
    ? SCENARIO.options.map(option => evaluateOption(option, true)) : null;
  return {
    phase: round.phase,
    initialChoice: round.initialChoice,
    finalChoice: round.finalChoice,
    brief: SCENARIO.brief,
    options: clone(SCENARIO.options),
    constraints: clone(SCENARIO.constraints),
    earlyCards: clone(SCENARIO.earlyCards),
    invitationPrompt,
    privateCard,
    debrief
  };
}
