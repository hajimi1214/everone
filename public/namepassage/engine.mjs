const inputKeys = Object.freeze(['a', 'b', 'profile', 'repairMode']);
const profiles = new Set(['mark-strip', 'punctuation-fold', 'nfc-control']);
const repairModes = new Set(['widen', 'carry-original']);

function requireRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('输入必须是普通对象。');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('输入必须是普通对象。');
  }
}

function validateInputKeys(source) {
  const keys = Reflect.ownKeys(source);
  if (keys.length !== inputKeys.length || keys.some((key) => !inputKeys.includes(key))) {
    throw new TypeError('输入必须且只能包含 a、b、profile、repairMode。');
  }
  for (const key of inputKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('输入字段必须是可枚举的数据属性。');
    }
  }
}

function validateName(value, label) {
  if (typeof value !== 'string') throw new TypeError(label + '必须是字符串。');
  const characters = Array.from(value);
  if (characters.length > 120) throw new RangeError(label + '不能超过 120 个 Unicode 字符。');
  if (characters.some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint >= 0xd800 && codePoint <= 0xdfff;
  })) {
    throw new TypeError(label + '不能包含未配对的 UTF-16 代理项。');
  }
  return value;
}

export function validatePassageInput(source) {
  requireRecord(source);
  validateInputKeys(source);
  const a = validateName(source.a, 'a');
  const b = validateName(source.b, 'b');
  if (typeof source.profile !== 'string' || !profiles.has(source.profile)) {
    throw new TypeError('profile 必须是 mark-strip、punctuation-fold 或 nfc-control。');
  }
  if (typeof source.repairMode !== 'string' || !repairModes.has(source.repairMode)) {
    throw new TypeError('repairMode 必须是 widen 或 carry-original。');
  }
  return { a, b, profile: source.profile, repairMode: source.repairMode };
}

function characterLabel(character) {
  if (character === ' ') return 'SPACE';
  if (character === '\t') return 'TAB';
  if (character === '\n') return 'LINE FEED';
  if (character === '\r') return 'CARRIAGE RETURN';
  return JSON.stringify(character);
}

function describeCodePoints(value) {
  return Array.from(value, (character) => {
    const hexadecimal = character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    return { codePoint: 'U+' + hexadecimal, character, label: characterLabel(character) };
  });
}

function createStage(id, label, value, removed = '') {
  return {
    id,
    label,
    value,
    codePoints: describeCodePoints(value),
    removedCodePoints: describeCodePoints(removed)
  };
}

function transformName(original, profile) {
  const stages = [];
  let value = original;
  if (profile === 'nfc-control') {
    value = original.normalize('NFC');
    stages.push(createStage('nfc', 'NFC 规范化', value));
  } else {
    value = original.normalize('NFD');
    stages.push(createStage('nfd', 'NFD 分解', value));
    const marks = value.match(/\p{M}/gu)?.join('') ?? '';
    const withoutMarks = value.replace(/\p{M}/gu, '');
    stages.push(createStage('strip-marks', '删除组合标记', withoutMarks, marks));
    value = withoutMarks;
    if (profile === 'punctuation-fold') {
      const punctuation = value.match(/\p{P}/gu)?.join('') ?? '';
      value = value.replace(/\p{P}/gu, '');
      stages.push(createStage('strip-punctuation', '删除标点', value, punctuation));
      value = value.toUpperCase();
      stages.push(createStage('uppercase', '转为大写', value));
    }
  }
  return stages;
}

function combineStages(firstStages, secondStages) {
  return firstStages.map((first, index) => {
    const second = secondStages[index];
    return {
      id: first.id,
      label: first.label,
      value: { a: first.value, b: second.value },
      codePoints: { a: first.codePoints, b: second.codePoints },
      removedCodePoints: { a: first.removedCodePoints, b: second.removedCodePoints }
    };
  });
}

function findCollision(stages, original) {
  if (original.a === original.b) return { sameAtStage: 'source', sameValue: original.a };
  let sameAtStage = null;
  for (const stage of stages) {
    if (stage.value.a === stage.value.b) {
      sameAtStage = stage.id;
      break;
    }
  }
  const finalStage = stages.at(-1);
  return {
    sameAtStage,
    sameValue: finalStage.value.a === finalStage.value.b ? finalStage.value.a : null
  };
}

function createRepair(mode, profile, original, downstreamValue) {
  if (mode === 'widen') {
    return {
      mode,
      downstreamValue,
      recovered: false,
      explanation: profile === 'nfc-control'
        ? '只保留下游 NFC 规范形式；规范等价不代表语义信息损失，但扩大下游搜索不能还原原始编码形式。'
        : '只保留下游变换值；扩大下游搜索不能恢复已删除的原始字符差异。'
    };
  }
  return {
    mode,
    downstreamValue,
    sourceCopies: { a: original.a, b: original.b },
    searchKey: { a: downstreamValue.a, b: downstreamValue.b },
    recovered: true,
    explanation: 'recovered 仅表示从输入复制了原始字符串；searchKey 使用下游变换值，不推断姓名对应的身份。'
  };
}

export function analyzePassage(source) {
  const input = validatePassageInput(source);
  const aStages = transformName(input.a, input.profile);
  const bStages = transformName(input.b, input.profile);
  const stages = combineStages(aStages, bStages);
  const original = { a: input.a, b: input.b };
  const downstreamValue = { ...stages.at(-1).value };
  return {
    profile: input.profile,
    original,
    codePoints: { a: describeCodePoints(input.a), b: describeCodePoints(input.b) },
    stages,
    collision: findCollision(stages, original),
    repair: createRepair(input.repairMode, input.profile, original, downstreamValue)
  };
}
