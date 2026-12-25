const DEFAULT_STARTS = Array.from({ length: 17 }, (_, index) => index + 7);
const HOUR_MILLISECONDS = 3_600_000;
const COUNT_BASIS = 'available hours only, not a regulatory compliance determination';

function calendarTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    throw new TypeError('日期必须是有效的 YYYY-MM-DD 日历日。');
  }
  const timestamp = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new TypeError('日期必须是有效的 YYYY-MM-DD 日历日。');
  }
  return timestamp;
}

function hourNumber(value) {
  if (!Number.isInteger(value) || value < 0 || value > 23) throw new TypeError('小时必须是 0–23 的整数。');
  return value;
}

function fraction(numerator, denominator) {
  let dividend = numerator < 0n ? -numerator : numerator;
  let divisor = denominator;
  while (divisor !== 0n) {
    const remainder = dividend % divisor;
    dividend = divisor;
    divisor = remainder;
  }
  return { numerator: numerator / dividend, denominator: denominator / dividend };
}

function decimal(value) {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) {
    throw new TypeError('浓度必须是有限的十进制字符串，允许负值，不接受指数或空白。');
  }
  const [whole, places = ''] = value.split('.');
  return fraction(BigInt(whole + places), 10n ** BigInt(places.length));
}

function add(first, second) {
  return fraction(first.numerator * second.denominator + second.numerator * first.denominator,
    first.denominator * second.denominator);
}

function compare(first, second) {
  const difference = first.numerator * second.denominator - second.numerator * first.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function asNumber(value) {
  if (value.numerator === 0n) return 0;
  const magnitude = value.numerator < 0n ? -value.numerator : value.numerator;
  const scale = 24 + value.denominator.toString().length - magnitude.toString().length;
  const digits = scale >= 0
    ? magnitude * 10n ** BigInt(scale) / value.denominator
    : magnitude / (value.denominator * 10n ** BigInt(-scale));
  return Number((value.numerator < 0n ? '-' : '') + digits.toString() + 'e' + (-scale));
}

function truncatePpm(value) {
  const thousandths = value.numerator * 1000n / value.denominator;
  const magnitude = thousandths < 0n ? -thousandths : thousandths;
  return (thousandths < 0n ? '-' : '') + (magnitude / 1000n) + '.'
    + (magnitude % 1000n).toString().padStart(3, '0');
}

function prepare(hourRows, date, starts) {
  const dayTime = calendarTime(date);
  if (!Array.isArray(hourRows) || hourRows.length > 48) throw new RangeError('小时记录必须是最多 48 项的数组。');
  if (!Array.isArray(starts) || starts.length < 1 || starts.length > 24) throw new RangeError('开始小时必须有 1–24 项。');
  const startHours = Array.from(starts, hourNumber);
  if (new Set(startHours).size !== startHours.length) throw new TypeError('开始小时不能重复。');
  const rowsByTime = new Map();
  const ids = new Set();
  for (const row of hourRows) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) {
      throw new TypeError('每条小时记录必须有非空且唯一的字符串 ID。');
    }
    const timestamp = calendarTime(row.date) + hourNumber(row.hour) * HOUR_MILLISECONDS;
    if (rowsByTime.has(timestamp)) throw new TypeError('同一日期与小时不能有重复记录。');
    if (typeof row.qualifier !== 'string') throw new TypeError('qualifier 必须是字符串。');
    const exact = decimal(row.value);
    ids.add(row.id);
    rowsByTime.set(timestamp, { id: row.id, value: row.value, qualifier: row.qualifier, exact });
  }
  const candidatesByTime = new Map();
  const windows = startHours.map(start => ({
    start,
    slots: Array.from({ length: 8 }, (_, offset) => {
      const timestamp = dayTime + (start + offset) * HOUR_MILLISECONDS;
      const instant = new Date(timestamp);
      const iso = instant.toISOString();
      if (iso.length !== 24) throw new RangeError('窗口跨出了四位年份的日历范围。');
      const row = rowsByTime.get(timestamp) ?? null;
      if (row) candidatesByTime.set(timestamp, row.id);
      return { date: iso.slice(0, 10), hour: instant.getUTCHours(), row };
    })
  }));
  if (candidatesByTime.size > 31) throw new RangeError('窗口并集最多允许 31 个实际小时候选。');
  const candidateIds = [...candidatesByTime.entries()].sort((first, second) => first[0] - second[0]).map(entry => entry[1]);
  return { date, ids, windows, candidateIds };
}

function omissionSet(omitted, ids) {
  if (!Array.isArray(omitted)) throw new TypeError('omitted 必须是实际小时 ID 数组。');
  const selected = new Set();
  for (const id of omitted) {
    if (!ids.has(id) || selected.has(id)) throw new TypeError('遗漏 ID 必须真实存在且不能重复。');
    selected.add(id);
  }
  return selected;
}

function evaluate(prepared, omitted) {
  const windows = prepared.windows.map(template => {
    let total = { numerator: 0n, denominator: 1n };
    let validCount = 0;
    for (const slot of template.slots) {
      if (!slot.row || omitted.has(slot.row.id)) continue;
      total = add(total, slot.row.exact);
      validCount += 1;
    }
    const mean = validCount >= 6 ? fraction(total.numerator, total.denominator * BigInt(validCount)) : null;
    return { template, validCount, mean };
  });
  let maximum = null;
  let peakStarts = [];
  let truncatedMaximum = null;
  let truncatedPeakStarts = [];
  for (const window of windows) {
    if (!window.mean) continue;
    const comparison = maximum === null ? 1 : compare(window.mean, maximum);
    if (comparison > 0) {
      maximum = window.mean;
      peakStarts = [window.template.start];
    } else if (comparison === 0) {
      peakStarts.push(window.template.start);
    }
    const truncated = window.mean.numerator * 1000n / window.mean.denominator;
    if (truncatedMaximum === null || truncated > truncatedMaximum) {
      truncatedMaximum = truncated;
      truncatedPeakStarts = [window.template.start];
    } else if (truncated === truncatedMaximum) {
      truncatedPeakStarts.push(window.template.start);
    }
  }
  return { windows, peakStarts, truncatedPeakStarts };
}

function describeWindows(evaluation, omitted) {
  return evaluation.windows.map(window => ({
    start: window.template.start,
    slots: window.template.slots.map(slot => ({
      date: slot.date, hour: slot.hour, id: slot.row?.id ?? null, value: slot.row?.value ?? null,
      omitted: slot.row !== null && omitted.has(slot.row.id), qualifier: slot.row?.qualifier ?? ''
    })),
    validCount: window.validCount,
    mean: window.mean === null ? null : {
      value: asNumber(window.mean),
      exact: { numerator: window.mean.numerator.toString(), denominator: window.mean.denominator.toString() }
    },
    truncatedPpm: window.mean === null ? null : truncatePpm(window.mean)
  }));
}

export function analyzeWindows(hourRows, { date, starts = DEFAULT_STARTS, omitted = [] } = {}) {
  const prepared = prepare(hourRows, date, starts);
  const selected = omissionSet(omitted, prepared.ids);
  const evaluation = evaluate(prepared, selected);
  return {
    sampleDate: date, windows: describeWindows(evaluation, selected), peakStarts: evaluation.peakStarts,
    peakLabel: '未截断复算峰', truncatedPeakStarts: evaluation.truncatedPeakStarts,
    countBasedOn: COUNT_BASIS
  };
}

export function findPeakSwitch(hourRows, { date, starts = DEFAULT_STARTS, maxOmissions = 2 } = {}) {
  if (!Number.isInteger(maxOmissions) || maxOmissions < 0 || maxOmissions > 2) throw new RangeError('最多遗漏数必须是 0–2 的整数。');
  const prepared = prepare(hourRows, date, starts);
  const baseline = evaluate(prepared, new Set());
  const baselinePeaks = new Set(baseline.peakStarts);
  let examined = 1;
  function result(status, omitted = null, evaluation = null) {
    return {
      status, minimumOmissions: omitted === null ? null : omitted.length,
      baselinePeakStarts: [...baseline.peakStarts],
      witness: omitted === null ? null : {
        omitted: [...omitted], peakStarts: [...evaluation.peakStarts],
        windows: describeWindows(evaluation, new Set(omitted))
      },
      examined, candidateIds: [...prepared.candidateIds], maxOmissions, countBasedOn: COUNT_BASIS
    };
  }
  if (baselinePeaks.size === 0) return result('no-baseline');
  function tryOmissions(omitted) {
    examined += 1;
    const evaluation = evaluate(prepared, new Set(omitted));
    if (baseline.windows.some((window, index) => window.validCount >= 6 && evaluation.windows[index].validCount < 6)) return null;
    if (evaluation.peakStarts.some(start => baselinePeaks.has(start))) return null;
    return result('found', omitted, evaluation);
  }
  if (maxOmissions >= 1) {
    for (const id of prepared.candidateIds) {
      const found = tryOmissions([id]);
      if (found) return found;
    }
  }
  if (maxOmissions >= 2) {
    for (let firstIndex = 0; firstIndex < prepared.candidateIds.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < prepared.candidateIds.length; secondIndex += 1) {
        const found = tryOmissions([prepared.candidateIds[firstIndex], prepared.candidateIds[secondIndex]]);
        if (found) return found;
      }
    }
  }
  return result('not-found');
}
