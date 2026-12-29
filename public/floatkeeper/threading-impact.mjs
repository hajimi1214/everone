function readShafts(value, maximum, label, allowEmpty = false) {
  if (!Array.isArray(value) || (!allowEmpty && value.length < 1) || value.length > maximum
    || Reflect.ownKeys(value).length !== value.length + 1) {
    throw new TypeError(label + ' 必须是稠密的综片编号数组。');
  }
  const result = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    const shaft = descriptor?.value;
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')
      || !Number.isSafeInteger(shaft) || shaft < 1 || shaft > maximum || result.includes(shaft)) {
      throw new RangeError(label + ' 必须是 1–' + maximum + ' 的不重复综片编号。');
    }
    result.push(shaft);
  }
  return result;
}

function copyThreading(threading, maximum) {
  if (!Array.isArray(threading) || threading.length < 1) throw new TypeError('threading 必须是非空数组。');
  return threading.map((entry, index) => Array.isArray(entry)
    ? readShafts(entry, maximum, '第 ' + (index + 1) + ' 根经线')
    : readShafts([entry], maximum, '第 ' + (index + 1) + ' 根经线'));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character]));
}

export function compareThreadingImpact({threading, effectiveLiftplan, risingShed, column, observedShafts, shaftCount = null}) {
  if (typeof risingShed !== 'boolean') throw new TypeError('risingShed 必须是布尔值。');
  if (!Array.isArray(effectiveLiftplan) || effectiveLiftplan.length < 1) throw new TypeError('effectiveLiftplan 必须是非空数组。');
  const derivedMaximum = Math.max(1, ...threading.flatMap(entry => Array.isArray(entry) ? entry : [entry]),
    ...effectiveLiftplan.flatMap(entry => Array.isArray(entry) ? entry : []));
  const maximum = shaftCount === null ? derivedMaximum : shaftCount;
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum < derivedMaximum) throw new RangeError('shaftCount 不能小于稿件已使用的综片编号。');
  if (!Number.isSafeInteger(column) || column < 0 || column >= threading.length) throw new RangeError('column 超出穿综范围。');
  const normalizedThreading = copyThreading(threading, maximum);
  const expected = normalizedThreading[column];
  const observed = readShafts(observedShafts, maximum, '现场观测穿综');
  const actions = effectiveLiftplan.map((entry, index) => readShafts(entry, maximum, '第 ' + (index + 1) + ' 梭受动综片', true));
  const expectedSet = new Set(expected);
  const observedSet = new Set(observed);
  const rows = actions.map((action, index) => {
    const raisedExpected = action.some(shaft => expectedSet.has(shaft));
    const raisedObserved = action.some(shaft => observedSet.has(shaft));
    const before = Number(risingShed ? raisedExpected : !raisedExpected);
    const after = Number(risingShed ? raisedObserved : !raisedObserved);
    return {pick: index + 1, before, after, changed: before !== after, action};
  });
  return {
    column: column + 1, expectedShafts: [...expected], observedShafts: [...observed],
    risingShed, rows, changedPicks: rows.filter(row => row.changed).length,
    changedCrossings: rows.filter(row => row.changed).length,
    totalPicks: rows.length
  };
}

export function createThreadingImpactHtml({sourceSha256, columns, rows, result}) {
  if (typeof sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(sourceSha256)) throw new TypeError('sourceSha256 必须是 64 位小写 SHA-256。');
  if (!Number.isSafeInteger(columns) || columns < 1 || !Number.isSafeInteger(rows) || rows < 1) throw new RangeError('组织尺寸无效。');
  if (!result || !Array.isArray(result.rows) || result.rows.length !== rows) throw new TypeError('影响结果与梭数不一致。');
  const changed = result.rows.filter(row => row.changed);
  const direction = result.risingShed ? '升综：受动综片在经线上方' : '沉综：受动综片在经线下方';
  const rowHtml = changed.length ? changed.map(row => '<tr><td>' + row.pick + '</td><td>' + row.before + '</td><td>' + row.after
    + '</td><td>' + escapeHtml(row.action.join(' + ') || '无') + '</td></tr>').join('')
    : '<tr><td colspan="4">现场观测穿综与 WIF 预期在这根经线上没有改变二值交点。</td></tr>';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>单根经线影响核对卡</title><style>body{font:14px system-ui,sans-serif;line-height:1.6;color:#202820;max-width:900px;margin:2rem auto;padding:0 1rem}h1{font-family:Georgia,serif}table{border-collapse:collapse;width:100%;margin-top:1rem}th,td{border-bottom:1px solid #d8ded5;padding:.45rem;text-align:left}code{overflow-wrap:anywhere}.note{color:#59635b}.warn{padding:.7rem;border-left:3px solid #bc5934;background:#fff5ec}</style>'
    + '<h1>单根经线影响核对卡</h1><p class="note">只比较一个 WIF 逻辑经线在不同穿综声明下的二值交点；不识别现场真实纱线，不生成修复方案。</p>'
    + '<dl><dt>WIF SHA-256</dt><dd><code>' + sourceSha256 + '</code></dd><dt>经线</dt><dd>第 ' + result.column + ' / ' + columns + ' 根</dd>'
    + '<dt>WIF 预期综片</dt><dd>' + escapeHtml(result.expectedShafts.join(' + ')) + '</dd><dt>现场观测综片</dt><dd>' + escapeHtml(result.observedShafts.join(' + ')) + '</dd>'
    + '<dt>方向</dt><dd>' + direction + '</dd><dt>受影响梭</dt><dd>' + result.changedPicks + ' / ' + result.totalPicks + '</dd></dl>'
    + '<p class="warn">受影响梭表示：在当前 WIF 的逐梭受动综片不变时，仅替换这根经线的穿综集合，会使该经线交点从 0 变 1 或从 1 变 0。它不是现场已经修好的记录，也不是机台或安全结论。</p>'
    + '<h2>变化明细</h2><table><thead><tr><th>梭</th><th>WIF 预期</th><th>现场观测</th><th>本梭受动综片</th></tr></thead><tbody>' + rowHtml + '</tbody></table>'
    + '<p class="note">生成于本机；未嵌入 WIF 文本、文件名或用户身份。请将这张卡与实际穿综记录和目标软件核对。</p></html>';
}
