import { validateTable } from './csv.mjs';

export const MAX_CANDIDATES = 8;
export const MAX_OUTPUT_ROWS = 50000;

function checkPair(pair, left, right) {
  if (!pair || !Number.isInteger(pair.left) || !Number.isInteger(pair.right)
    || pair.left < 0 || pair.left >= left.headers.length
    || pair.right < 0 || pair.right >= right.headers.length) {
    throw new TypeError('连接字段必须指向两张表中存在的列。');
  }
  return { left: pair.left, right: pair.right };
}

function checkPairs(pairs, left, right) {
  const checked = pairs.map(pair => checkPair(pair, left, right));
  if (new Set(checked.map(pair => pair.left)).size !== checked.length
    || new Set(checked.map(pair => pair.right)).size !== checked.length) {
    throw new TypeError('同一侧的连接列不能重复使用。');
  }
  return checked;
}

function prepare(leftSource, rightSource, settings) {
  const left = validateTable(leftSource);
  const right = validateTable(rightSource);
  if (!settings || !['exact', 'trim-nfc'].includes(settings.normalization)
    || !Array.isArray(settings.extra) || settings.extra.length > MAX_CANDIDATES) {
    throw new TypeError('请选择逐字比较或去首尾空白后 NFC，附加字段最多八对。');
  }
  const pairs = checkPairs([settings.base, ...settings.extra], left, right);
  return { left, right, settings: { base: pairs[0], extra: pairs.slice(1), normalization: settings.normalization } };
}

function normalize(value, mode) {
  return mode === 'trim-nfc' ? value.trim().normalize('NFC') : value;
}

function tuples(table, pairs, side, mode) {
  return table.rows.map(row => pairs.map(pair => normalize(row[pair[side]], mode)));
}

function keyFor(tuple, indices) {
  const values = indices.map(index => tuple[index]);
  return values.includes('') ? null : JSON.stringify(values);
}

function summarize(leftTuples, rightTuples, indices) {
  const rightCounts = new Map();
  let missingRight = 0;
  for (const tuple of rightTuples) {
    const key = keyFor(tuple, indices);
    if (key === null) missingRight += 1;
    else rightCounts.set(key, (rightCounts.get(key) ?? 0) + 1);
  }
  const usedKeys = new Set();
  const matches = [];
  let matchedLeft = 0;
  let ambiguousLeft = 0;
  let missingLeft = 0;
  let innerRows = 0;
  for (const tuple of leftTuples) {
    const key = keyFor(tuple, indices);
    const count = key === null ? 0 : rightCounts.get(key) ?? 0;
    if (key === null) missingLeft += 1;
    if (count > 0) {
      matchedLeft += 1;
      usedKeys.add(key);
    }
    if (count > 1) ambiguousLeft += 1;
    matches.push(count);
    innerRows += count;
  }
  const unmatchedLeft = leftTuples.length - matchedLeft;
  let usedRight = 0;
  for (const key of usedKeys) usedRight += rightCounts.get(key);
  return {
    summary: {
      leftRecords: leftTuples.length, rightRecords: rightTuples.length,
      matchedLeft, unmatchedLeft, ambiguousLeft, innerRows,
      leftRows: innerRows + unmatchedLeft, unusedRight: rightTuples.length - usedRight,
      missingLeft, missingRight
    },
    matches
  };
}

function analyzePrepared(input) {
  const { left, right, settings } = input;
  const pairs = [settings.base, ...settings.extra];
  const indices = pairs.map((pair, index) => index);
  const leftTuples = tuples(left, pairs, 'left', settings.normalization);
  const rightTuples = tuples(right, pairs, 'right', settings.normalization);
  const { summary, matches } = summarize(leftTuples, rightTuples, indices);
  const groups = new Map();
  for (const side of ['left', 'right']) {
    const table = side === 'left' ? left : right;
    const sideTuples = side === 'left' ? leftTuples : rightTuples;
    sideTuples.forEach((tuple, index) => {
      const key = keyFor(tuple, indices);
      if (key === null) return;
      if (!groups.has(key)) groups.set(key, {
        key: JSON.parse(key), leftRecords: [], rightRecords: [], pairRows: 0,
        rawLeftKeys: new Map(), rawRightKeys: new Map()
      });
      const group = groups.get(key);
      group[side + 'Records'].push(index + 1);
      const rawKey = pairs.map(pair => table.rows[index][pair[side]]);
      group[side === 'left' ? 'rawLeftKeys' : 'rawRightKeys'].set(JSON.stringify(rawKey), rawKey);
    });
  }
  const groupList = [...groups.values()].map(group => ({
    ...group, pairRows: group.leftRecords.length * group.rightRecords.length,
    rawLeftKeys: [...group.rawLeftKeys.values()], rawRightKeys: [...group.rawRightKeys.values()]
  })).sort((first, second) => second.pairRows - first.pairRows
    || JSON.stringify(first.key).localeCompare(JSON.stringify(second.key), 'en'));
  return {
    settings, summary, groups: groupList,
    unmatchedLeftRecords: matches.flatMap((count, index) => count === 0 ? [index + 1] : []),
    ambiguousLeftRecords: matches.flatMap((count, index) => count > 1 ? [index + 1] : [])
  };
}

export function analyzeJoin(left, right, settings) {
  return analyzePrepared(prepare(left, right, settings));
}

export function findRefinements(leftSource, rightSource, settings, candidates) {
  const input = prepare(leftSource, rightSource, settings);
  if (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES) {
    throw new RangeError('精确搜索限于使用者声明的零至八对候选字段。');
  }
  const pairs = checkPairs([input.settings.base, ...candidates], input.left, input.right);
  const fields = pairs.slice(1);
  const leftTuples = tuples(input.left, pairs, 'left', input.settings.normalization);
  const rightTuples = tuples(input.right, pairs, 'right', input.settings.normalization);
  const baseline = summarize(leftTuples, rightTuples, [0]);
  let minimumSize = null;
  let full;
  const solutions = [];
  const subsetCount = 2 ** fields.length;
  for (let mask = 0; mask < subsetCount; mask += 1) {
    const selected = fields.flatMap((pair, index) => mask & (1 << index) ? [index + 1] : []);
    const result = summarize(leftTuples, rightTuples, [0, ...selected]);
    if (mask === subsetCount - 1) full = result;
    if (result.summary.ambiguousLeft !== 0 || result.summary.matchedLeft !== baseline.summary.matchedLeft) continue;
    if (minimumSize === null || selected.length < minimumSize) {
      minimumSize = selected.length;
      solutions.length = 0;
    }
    if (selected.length === minimumSize) solutions.push({
      fields: selected.map(index => ({ ...fields[index - 1] })), summary: result.summary
    });
  }
  return {
    minimumSize, solutions, testedSubsets: subsetCount,
    baselineMatchedLeft: baseline.summary.matchedLeft, baseline: baseline.summary,
    unseparableRecords: full.matches.flatMap((count, index) => count > 1 ? [index + 1] : []),
    fullLostRecords: baseline.matches.flatMap((count, index) => count > 0 && full.matches[index] === 0 ? [index + 1] : [])
  };
}

export function materializeJoin(leftSource, rightSource, settings, { kind = 'left', maximumRows = MAX_OUTPUT_ROWS } = {}) {
  if (!['left', 'inner'].includes(kind) || !Number.isInteger(maximumRows)
    || maximumRows < 0 || maximumRows > MAX_OUTPUT_ROWS) {
    throw new RangeError('请选择左连接或内连接，导出最多五万条记录。');
  }
  const input = prepare(leftSource, rightSource, settings);
  const analysis = analyzePrepared(input);
  const count = analysis.summary[kind === 'left' ? 'leftRows' : 'innerRows'];
  if (count > maximumRows) throw new RangeError(`本次将产生 ${count} 条记录，超过 ${maximumRows} 条导出上限；未生成部分文件。`);
  const matches = new Map();
  for (const group of analysis.groups) {
    for (const record of group.leftRecords) matches.set(record, group.rightRecords);
  }
  const rows = [];
  input.left.rows.forEach((row, index) => {
    const leftRecord = index + 1;
    const rightRecords = matches.get(leftRecord) ?? [];
    for (const rightRecord of rightRecords) {
      rows.push([String(leftRecord), String(rightRecord), ...row, ...input.right.rows[rightRecord - 1]]);
    }
    if (kind === 'left' && rightRecords.length === 0) rows.push([
      String(leftRecord), '', ...row, ...input.right.headers.map(() => '')
    ]);
  });
  return {
    headers: ['_left_record', '_right_record',
      ...input.left.headers.map(header => 'left:' + header), ...input.right.headers.map(header => 'right:' + header)],
    rows
  };
}
