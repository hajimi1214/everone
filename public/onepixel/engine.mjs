function requireRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('标准清单格必须是对象。');
  }
}

export function evaluateStandardizedCell(source, visits) {
  requireRecord(source);
  const { checklistOccurrence, conditionalExpectedCount } = source;
  if (!Number.isFinite(checklistOccurrence) || checklistOccurrence < 0 || checklistOccurrence > 1) {
    throw new RangeError('标准清单出现概率必须在 0 到 1 之间。');
  }
  if (!Number.isFinite(conditionalExpectedCount) || conditionalExpectedCount < 0) {
    throw new RangeError('出现时的条件期望计数必须是非负有限数。');
  }
  if (!Number.isInteger(visits) || visits < 1 || visits > 20) {
    throw new RangeError('清单数必须是 1 到 20 的整数。');
  }
  const expectedRelativeAbundance = checklistOccurrence * conditionalExpectedCount;
  const probabilityNoOccurrence = (1 - checklistOccurrence) ** visits;
  return {
    checklistOccurrence,
    conditionalExpectedCount,
    visits,
    expectedRelativeAbundance,
    probabilityNoOccurrence,
    probabilityAtLeastOne: 1 - probabilityNoOccurrence,
    expectedCountAcrossVisits: visits * expectedRelativeAbundance
  };
}
