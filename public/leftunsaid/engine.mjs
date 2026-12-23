export const cellIds = Object.freeze([
  'a_yes_x', 'a_yes_y', 'a_no_x', 'a_no_y',
  'b_yes_x', 'b_yes_y', 'b_no_x', 'b_no_y'
]);

const populationSize = 12;

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label}必须是对象。`);
  }
}

function requireText(value, label, maximumLength) {
  if (typeof value !== 'string' || value.length > maximumLength) {
    throw new Error(`${label}必须是不超过 ${maximumLength} 字符的字符串。`);
  }
}

function requireId(value) {
  requireText(value, '公告 ID', 64);
  if (value.trim().length === 0) throw new Error('公告 ID 不能为空或仅含空白。');
}

function normalizeTerms(source, label) {
  if (!Array.isArray(source)) throw new Error(`${label}的表达式必须是数组。`);
  const coefficients = new Map(cellIds.map((cell) => [cell, 0]));
  for (const sourceTerm of source) {
    requireRecord(sourceTerm, `${label}的项`);
    const { cell, coefficient } = sourceTerm;
    if (!coefficients.has(cell)) throw new Error(`${label}含有未知的格子 ID。`);
    if (!Number.isInteger(coefficient) || coefficient < -12 || coefficient > 12) {
      throw new Error(`${label}的系数必须是 -12 到 12 之间的整数。`);
    }
    coefficients.set(cell, coefficients.get(cell) + coefficient);
  }
  const terms = [];
  for (const cell of cellIds) {
    const coefficient = coefficients.get(cell);
    if (coefficient < -12 || coefficient > 12) {
      throw new Error(`${label}的同格系数求和后必须仍在 -12 到 12 之间。`);
    }
    if (coefficient !== 0) terms.push({ cell, coefficient });
  }
  if (terms.length > 8) throw new Error(`${label}最多可以包含 8 个归一化格子。`);
  if (terms.length === 0) throw new Error(`${label}的表达式合并并移除零项后不能为空。`);
  return terms;
}

export function validateCase(source) {
  requireRecord(source, '案例');
  if (source.schemaVersion !== 1) throw new Error('案例版本必须是 1。');
  requireText(source.title, '案例标题', 120);
  if (!Array.isArray(source.announcements) || source.announcements.length > 16) {
    throw new Error('公告必须是最多包含 16 项的数组，可以为空。');
  }
  const seenIds = new Set();
  const announcements = [];
  for (const announcement of source.announcements) {
    requireRecord(announcement, '公告');
    const { id, label, value } = announcement;
    requireId(id);
    if (seenIds.has(id)) throw new Error('公告 ID 不能重复。');
    requireText(label, '公告名称', 120);
    if (!Number.isInteger(value) || value < 0 || value > populationSize) {
      throw new Error('公告计数必须是 0 到 12 之间的整数。');
    }
    const terms = normalizeTerms(announcement.terms, '公告');
    seenIds.add(id);
    announcements.push({ id, label, terms, value });
  }
  requireRecord(source.target, '目标');
  requireText(source.target.label, '目标名称', 120);
  const target = { label: source.target.label, terms: normalizeTerms(source.target.terms, '目标') };
  return { schemaVersion: 1, title: source.title, announcements, target };
}

export function createExample(kind = 'seed') {
  if (kind !== 'seed' && kind !== 'leak') throw new Error('未知的虚构公告示例类型。');
  const announcements = [{
    id: 'total-support',
    label: '两点合计需支持 7 人',
    terms: ['a_yes_x', 'a_yes_y', 'b_yes_x', 'b_yes_y'].map((cell) => ({ cell, coefficient: 1 })),
    value: 7
  }];
  if (kind === 'leak') {
    announcements.push({
      id: 'b-support',
      label: 'B点需支持 5 人',
      terms: ['b_yes_x', 'b_yes_y'].map((cell) => ({ cell, coefficient: 1 })),
      value: 5
    });
  }
  return validateCase({
    schemaVersion: 1,
    title: kind === 'seed' ? '虚构计数 · 一次公告' : '虚构计数 · 两次公告',
    announcements,
    target: {
      label: 'A点需支持人数',
      terms: ['a_yes_x', 'a_yes_y'].map((cell) => ({ cell, coefficient: 1 }))
    }
  });
}

function compileTerms(terms) {
  return terms.map(({ cell, coefficient }) => ({ index: cellIds.indexOf(cell), coefficient }));
}

function evaluateTerms(terms, counts) {
  let value = 0;
  for (const { index, coefficient } of terms) value += counts[index] * coefficient;
  return value;
}

function snapshotCounts(counts) {
  return Object.fromEntries(cellIds.map((cell, index) => [cell, counts[index]]));
}

function enumerateValidated(caseData) {
  const announcements = caseData.announcements.map(({ terms, value }) => ({ terms: compileTerms(terms), value }));
  const targetTerms = compileTerms(caseData.target.terms);
  const counts = Array(cellIds.length).fill(0);
  const distribution = new Map();
  let compatibleCount = 0;
  let minTarget = null;
  let maxTarget = null;
  let minimumExample = null;
  let maximumExample = null;

  function visitComposition(index, remaining) {
    if (index === cellIds.length - 1) {
      counts[index] = remaining;
      for (const announcement of announcements) {
        if (evaluateTerms(announcement.terms, counts) !== announcement.value) return;
      }
      const targetValue = evaluateTerms(targetTerms, counts);
      compatibleCount += 1;
      distribution.set(targetValue, (distribution.get(targetValue) ?? 0) + 1);
      if (minTarget === null || targetValue < minTarget) {
        minTarget = targetValue;
        minimumExample = snapshotCounts(counts);
      }
      if (maxTarget === null || targetValue > maxTarget) {
        maxTarget = targetValue;
        maximumExample = snapshotCounts(counts);
      }
      return;
    }
    for (let count = 0; count <= remaining; count += 1) {
      counts[index] = count;
      visitComposition(index + 1, remaining - count);
    }
  }

  visitComposition(0, populationSize);
  const targetValues = [...distribution.entries()]
    .sort(([first], [second]) => first - second)
    .map(([value, count]) => ({ value, count }));
  const examples = compatibleCount === 0 ? []
    : minTarget === maxTarget ? [minimumExample] : [minimumExample, maximumExample];
  return {
    status: 'ok', populationSize, compatibleCount, targetValues, minTarget, maxTarget,
    unique: targetValues.length === 1, examples
  };
}

export function enumerateCompatible(caseData) {
  return enumerateValidated(validateCase(caseData));
}

export function analyzeCase(caseData) {
  return enumerateCompatible(caseData);
}

export function addAnnouncement(caseData, announcement) {
  const validated = validateCase(caseData);
  return validateCase({ ...validated, announcements: [...validated.announcements, announcement] });
}

export function removeAnnouncement(caseData, announcementId) {
  const validated = validateCase(caseData);
  requireId(announcementId);
  if (!validated.announcements.some(({ id }) => id === announcementId)) {
    throw new Error('找不到要移除的公告 ID。');
  }
  return validateCase({
    ...validated, announcements: validated.announcements.filter(({ id }) => id !== announcementId)
  });
}

export function findLockWitness(caseData) {
  const validated = validateCase(caseData);
  const result = enumerateValidated(validated);
  if (result.compatibleCount === 0) {
    return {
      status: 'incompatible', targetValues: result.targetValues,
      proof: {
        announcementIds: validated.announcements.map(({ id }) => id),
        description: '在固定 12 条虚构记录的八格整数模型中，没有同时满足这些公告的计数；所列为全部公告，不保证是最少冲突集。'
      }
    };
  }
  if (!result.unique) {
    return {
      status: 'unlocked', targetValues: result.targetValues,
      proof: { announcementIds: [], description: '给定公告下目标仍有多个可能值，没有目标唯一的公告证明；这仅描述当前虚构整数模型。' }
    };
  }
  let proofAnnouncements = validated.announcements;
  for (const announcement of validated.announcements) {
    const candidate = proofAnnouncements.filter(({ id }) => id !== announcement.id);
    if (enumerateValidated({ ...validated, announcements: candidate }).unique) proofAnnouncements = candidate;
  }
  const description = proofAnnouncements.length === 0
    ? `固定 12 条虚构记录及目标表达式已将目标限定为 ${result.minTarget}，无需公告；这只描述给定整数模型。`
    : `在固定 12 条虚构记录的八格整数模型中，所列公告将目标限定为 ${result.minTarget}；删去其中任意一条后目标均不再唯一。按输入顺序贪心删减，不保证公告条数最少。`;
  return {
    status: 'unique', targetValues: result.targetValues,
    proof: { announcementIds: proofAnnouncements.map(({ id }) => id), description }
  };
}
