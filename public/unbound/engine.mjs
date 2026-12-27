function requireFields(value, fields, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(label + '必须是对象。');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(label + '必须是普通对象。');
  }
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(label + '必须包含数据字段 ' + field + '。');
    }
  }
}

function validateEvidence(evidence) {
  requireFields(evidence, ['earlyNumbers', 'modernLeafCount', 'correspondence'], '目录证据');
  if (!Array.isArray(evidence.earlyNumbers)) {
    throw new TypeError('目录早期号码摘要必须是数组。');
  }
  const listedNumbers = new Set();
  for (const number of evidence.earlyNumbers) {
    if (!Number.isSafeInteger(number) || number < 1 || listedNumbers.has(number)) {
      throw new RangeError('目录早期号码必须是互不重复的正安全整数。');
    }
    listedNumbers.add(number);
  }
  if (evidence.modernLeafCount !== 18) {
    throw new RangeError('此目录证据的现代叶数必须为 18。');
  }
  if (evidence.correspondence !== null) {
    throw new TypeError('旧号与现代叶的对应关系必须明确记为 null；本模型不建立逐叶对应。');
  }
  return listedNumbers;
}

function validateHypothesis(hypothesis) {
  requireFields(hypothesis, ['target', 'start', 'leafCount', 'structure'], '装订假设');
  const { target, start, leafCount, structure } = hypothesis;
  for (const number of [target, start]) {
    if (!Number.isSafeInteger(number) || number < 1 || number > 10000) {
      throw new RangeError('目标旧号和起号必须是 1 到 10000 的安全整数。');
    }
  }
  if (!Number.isSafeInteger(leafCount) || leafCount < 2 || leafCount > 24 || leafCount % 2 !== 0) {
    throw new RangeError('假设帖的叶数必须是 2 到 24 的偶数。');
  }
  if (structure !== 'regular' && structure !== 'unknown') {
    throw new TypeError('结构必须是 regular 或 unknown。');
  }
  return { target, start, leafCount, structure };
}

function analyzeValidatedHypothesis(listedNumbers, hypothesis) {
  const { target, start, leafCount, structure } = hypothesis;
  const end = start + leafCount - 1;
  const catalogStatus = (number) => listedNumbers.has(number) ? 'listed' : 'not-listed';
  const assumptions = [
    '这是条件推导，不是历史复原，也不是当前装订的复原。',
    '目录早期号码摘要中的未列出不等于实物缺失；列出也不证明双叶仍然相连，实物状态始终未知。',
    '现代叶数 18 是独立目录事实；不把旧号对应现代叶，也不以现代叶数限制原始假设帖。'
  ];
  const pairs = [];
  if (structure === 'regular') {
    assumptions.push(
      '假设该原始帖完整，由双叶规则套叠组成。',
      '假设旧号在帖内连续且有效，无单叶、插叶或补叶。'
    );
    for (let offset = 0; offset < leafCount / 2; offset += 1) {
      const left = start + offset;
      const right = end - offset;
      pairs.push({
        left,
        right,
        leftCatalogStatus: catalogStatus(left),
        rightCatalogStatus: catalogStatus(right),
        selected: left === target || right === target
      });
    }
  } else {
    assumptions.push('原始结构未知；指定起号和叶数不足以建立双叶套叠关系，不推导共叶号或配对。');
  }

  let status;
  let partner = null;
  let explanation;
  if (target < start || target > end) {
    status = 'outside';
    explanation = `目标旧号 ${target} 不在假设帖 ${start}–${end} 内，不推导共叶号。`
      + (structure === 'regular' ? '所列配对仅表示该帖在规则套叠假设下的关系。' : '原始结构未知，亦不列出配对。');
  } else if (structure === 'unknown') {
    status = 'unconstrained';
    explanation = '原始结构未知，不能由起号和叶数推出目标旧号的共叶号；目录列号不能补足这个结构条件。';
  } else {
    status = 'conditional';
    const number = start + end - target;
    partner = { number, catalogStatus: catalogStatus(number), physicalStatus: 'unknown' };
    explanation = `仅在上述假设下，共叶号为 ${start} + ${end} − ${target} = ${number}。`
      + (partner.catalogStatus === 'listed' ? '该号在目录早期号码摘要中列出，仍不证明实物共叶相连。' : '该号未在目录早期号码摘要中列出，未列出不等于实物缺失。');
  }
  return {
    hypothesis,
    end,
    target: { number: target, catalogStatus: catalogStatus(target) },
    partner,
    pairs,
    status,
    assumptions,
    explanation
  };
}

export function analyzeHypothesis(evidence, hypothesis) {
  const listedNumbers = validateEvidence(evidence);
  return analyzeValidatedHypothesis(listedNumbers, validateHypothesis(hypothesis));
}

export function compareHypotheses(evidence, hypotheses) {
  const listedNumbers = validateEvidence(evidence);
  if (!Array.isArray(hypotheses)) throw new TypeError('装订假设集合必须是数组。');
  const validatedHypotheses = Array.from(hypotheses, validateHypothesis);
  const results = validatedHypotheses.map((hypothesis) => analyzeValidatedHypothesis(listedNumbers, hypothesis));
  const partnerNumbers = [...new Set(results.flatMap((result) => result.partner === null ? [] : [result.partner.number]))]
    .sort((first, second) => first - second);
  const hasUnconstrained = results.some((result) => result.partner === null);
  const agreement = partnerNumbers.length > 1 ? 'different'
    : results.length > 0 && !hasUnconstrained ? 'same' : 'undetermined';
  return { results, partnerNumbers, hasUnconstrained, agreement };
}

export function makeWitness(data, hypotheses) {
  requireFields(data, ['source', 'evidence'], '见证数据');
  requireFields(data.source, [], '来源');
  validateEvidence(data.evidence);
  const source = structuredClone(data.source);
  const evidence = structuredClone(data.evidence);
  const analysis = compareHypotheses(evidence, hypotheses);
  return {
    schemaVersion: 1,
    work: 'Unbound',
    source,
    evidence,
    analysis,
    boundary: '这是条件推导，非历史复原，也不是当前装订复原；目录早期号码摘要未列出不等于实物缺失，列出不证明共叶相连；不把旧号对应现代叶，实物状态始终未知。'
  };
}
