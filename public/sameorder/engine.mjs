export const VOICE_IDS = Object.freeze(['甲', '乙', '丙']);

const ORDER_STEPS = [-1, 1];
const LINE_BREAK = /[\r\n\u000b\u000c\u0085\u2028\u2029]/u;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(label + '必须是对象。');
  }
}

function requireArray(value, length, label) {
  if (!Array.isArray(value) || value.length !== length) {
    throw new TypeError(label + '必须恰有 ' + length + ' 项。');
  }
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(value, index)) throw new TypeError(label + '不能包含空位。');
  }
}

function validateCodepointLength(value, maximum, label) {
  let length = 0;
  for (const _codepoint of value) {
    length += 1;
    if (length > maximum) throw new RangeError(label + '不能超过 ' + maximum + ' 个 Unicode codepoints。');
  }
}

function validateSubject(value) {
  if (typeof value !== 'string') throw new TypeError('物品必须是字符串。');
  if (LINE_BREAK.test(value)) throw new TypeError('物品必须是单行字符串。');
  validateCodepointLength(value, 60, '物品');
  return value;
}

function validateStatementText(value) {
  if (typeof value !== 'string') throw new TypeError('每条发言必须是字符串。');
  validateCodepointLength(value, 160, '每条发言');
  return value;
}

function validateOrder(order, label = '顺序') {
  requireArray(order, VOICE_IDS.length, label);
  const remaining = new Set(VOICE_IDS);
  for (const voice of order) {
    if (!remaining.delete(voice)) throw new TypeError(label + '必须是甲、乙、丙的完整排列。');
  }
  return [...order];
}

export function createDefaultDraft() {
  return {
    schemaVersion: 1,
    subject: '一件普通物品',
    statements: VOICE_IDS.map(voice => ({ voice, text: '' })),
    orderA: [...VOICE_IDS],
    orderB: ['乙', '甲', '丙']
  };
}

export function validateDraft(input) {
  requireRecord(input, '草稿');
  if (input.schemaVersion !== 1) throw new RangeError('草稿版本必须是 1。');
  const subject = validateSubject(input.subject);
  requireArray(input.statements, VOICE_IDS.length, '发言列表');
  const statements = input.statements.map((statement, index) => {
    requireRecord(statement, '发言');
    const voice = VOICE_IDS[index];
    if (statement.voice !== voice) throw new TypeError('发言必须按甲、乙、丙顺序各出现一次。');
    return { voice, text: validateStatementText(statement.text) };
  });

  return {
    schemaVersion: 1,
    subject,
    statements,
    orderA: validateOrder(input.orderA, '顺序 A'),
    orderB: validateOrder(input.orderB, '顺序 B')
  };
}

export function moveVoice(order, voice, direction) {
  const movedOrder = validateOrder(order);
  if (!VOICE_IDS.includes(voice)) throw new TypeError('声部必须是甲、乙或丙。');
  if (!ORDER_STEPS.includes(direction)) throw new TypeError('移动方向只能是 -1 或 +1。');
  const fromIndex = movedOrder.indexOf(voice);
  const toIndex = fromIndex + direction;
  if (toIndex < 0 || toIndex >= movedOrder.length) return movedOrder;
  [movedOrder[fromIndex], movedOrder[toIndex]] = [movedOrder[toIndex], movedOrder[fromIndex]];
  return movedOrder;
}

export function presentations(draft) {
  const validated = validateDraft(draft);
  const textByVoice = new Map(validated.statements.map(({ voice, text }) => [voice, text]));
  const arrange = order => order.map(voice => ({ voice, text: textByVoice.get(voice) }));
  return { left: arrange(validated.orderA), right: arrange(validated.orderB) };
}
