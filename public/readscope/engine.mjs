const validModelSelections = new Set(['unknown', 'cpsc-p100s', 'manufacturer-p100-su', 'other']);
const validStatuses = new Set(['matches-date-code-fragment', 'does-not-match-this-notice', 'cannot-determine']);

function output(status, title, detail, modelState, yearState, dateCodeState) {
  return { status, title, detail, conditions: { model: modelState, manufactureYear: yearState, dateCode: dateCodeState } };
}

export function evaluateNotice(recallNotice, input) {
  if (recallNotice === null || typeof recallNotice !== 'object' || Array.isArray(recallNotice)) {
    throw new TypeError('召回规则必须是对象。');
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('检查输入必须是对象。');
  }
  if (typeof recallNotice.officialModel !== 'string' || !/^\d{4}$/.test(recallNotice.dateCodeThreshold)
    || !Number.isInteger(recallNotice.manufactureYear) || !Number.isInteger(recallNotice.dateCodeDigits?.first)
    || !Number.isInteger(recallNotice.dateCodeDigits?.last)
    || recallNotice.dateCodeDigits.first < 1 || recallNotice.dateCodeDigits.last < recallNotice.dateCodeDigits.first) {
    throw new TypeError('公告规则的型号、年份、门槛或序列号位数无效。');
  }
  if (!validModelSelections.has(input.model)) throw new RangeError('请选择支持的型号状态。');
  if (typeof input.dateCode !== 'string') throw new TypeError('日期码必须是文本。');

  const dateCode = input.dateCode.trim();
  const modelState = input.model === 'cpsc-p100s' ? 'matches'
    : input.model === 'other' ? 'does-not-match' : 'cannot-determine';
  const dateCodeState = /^\d{4}$/.test(dateCode) ? 'parsed' : 'cannot-determine';
  if (input.model === 'unknown') {
    return output('cannot-determine', '先核对铭牌上的准确型号。', 'CPSC 公告限定 P100S。当前没有足够的型号信息；厂商页面使用的 “P100 SU” 写法也不能在本工具中自动等同。', modelState, 'cannot-determine', dateCodeState);
  }
  if (input.model === 'manufacturer-p100-su') {
    return output('cannot-determine', '两份公告的型号写法不完全一致。', 'CPSC 写作 P100S，Segway 页面写作 P100 SU。本工具不替你判断它们是否指同一变体，请将这一点交由官方核实。', modelState, 'cannot-determine', dateCodeState);
  }
  if (input.model === 'other') {
    return output('does-not-match-this-notice', '不符合这份公告的型号条件。', '这只说明你选的型号文字不是 CPSC 25-052 列出的 P100S；不表示产品安全，也不排除其它召回或其它型号写法。', modelState, 'not-applicable', dateCodeState);
  }

  if (dateCodeState !== 'parsed') {
    return output('cannot-determine', '仅凭当前输入无法核对。', '这里需要序列号中的四位年月／周码，且只使用你手动抄写的第 6–9 位。留空、夹杂字符或长度不是四位时，不作猜测。', modelState, 'cannot-determine', dateCodeState);
  }

  const encodedYear = 2000 + Number(dateCode.slice(0, 2));
  const encodedWeek = Number(dateCode.slice(2));
  if (encodedWeek < 1 || encodedWeek > 53) {
    return output('cannot-determine', '这四位码无法按公告说明判读。', '前两位被公告描述为年份，后两位为周；当前周码超出 01–53。本工具不会纠正或改写序列号。', modelState, 'cannot-determine', 'invalid-week');
  }
  if (encodedYear !== recallNotice.manufactureYear) {
    if (Number(dateCode) >= Number(recallNotice.dateCodeThreshold)) {
      return output('cannot-determine', '数字达到门槛，但公告的年份条件并不一致。', '公告同时写明产品生产年份为 ' + recallNotice.manufactureYear + '，而四位码前两位表示 ' + encodedYear + '。虽然 ' + dateCode + ' 不小于 ' + recallNotice.dateCodeThreshold + '，此工具不把“或以上”延伸到公告限定年份之外。', modelState, 'does-not-match-2023-year', 'threshold-or-higher');
    }
    return output('does-not-match-this-notice', '不符合这份公告列出的生产年份／日期码条件。', '该码表示 ' + encodedYear + ' 年，CPSC 25-052 指定生产年份 ' + recallNotice.manufactureYear + '；这不是对其它召回或产品安全的判断。', modelState, 'does-not-match-2023-year', 'below-stated-threshold');
  }
  if (Number(dateCode) < Number(recallNotice.dateCodeThreshold)) {
    return output('does-not-match-this-notice', '没有达到这份公告写明的日期码门槛。', '日期码 ' + dateCode + ' 小于 ' + recallNotice.dateCodeThreshold + '，不符合这份公告的日期码条件。它不是“安全证明”；不同型号、别的召回或误读序列号仍不在此检查范围内。', modelState, 'matches-2023', 'below-stated-threshold');
  }
  return output('matches-date-code-fragment', '达到 CPSC 公告所列的型号／年份／日期码条件。', 'P100S + ' + encodedYear + ' 年 + 日期码 ' + dateCode + '（不小于 ' + recallNotice.dateCodeThreshold + '）符合这份 CPSC 公告的明示条件。CPSC 与厂商对型号写法和批次范围的文字并不完全一致；这不是唯一序列号核验，也不能替代厂商确认或维修。', modelState, 'matches-2023', 'threshold-or-higher');
}

export function validateEvaluation(result) {
  if (result === null || typeof result !== 'object' || Array.isArray(result)
    || !validStatuses.has(result.status) || typeof result.title !== 'string'
    || typeof result.detail !== 'string' || result.conditions === null
    || typeof result.conditions !== 'object' || Array.isArray(result.conditions)) {
    throw new TypeError('检查结果结构无效。');
  }
  return true;
}
