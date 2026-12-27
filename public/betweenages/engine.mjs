export const BOUNDARY = '这是发表的逐点校准年龄闭区间与深度顺序组成的条件域，不是联合 95.4% 年龄模型、概率、重新校准、真实沉积速率或地震重建。完整见证在控制点与事件深度处取结点，之间线性连接，允许平台，不限制斜率。参考曲线只连接发表中位年龄，不是作者的 Bayesian 年龄模型。窗口为 [起点, 终点)，单位 cal ka BP；BP 以 1950 年为基准。';

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e7) throw new TypeError(name + '必须是绝对值不超过一千万的有限数。');
  return value;
}

function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new RangeError('分母不能为零。');
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  const divisor = left || 1n;
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
  const places = coefficient.includes('.') ? coefficient.length - coefficient.indexOf('.') - 1 : 0;
  const power = Number(exponent) - places;
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? fraction(numerator * 10n ** BigInt(power)) : fraction(numerator, 10n ** BigInt(-power));
}

function add(first, second) { return fraction(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
function subtract(first, second) { return fraction(first.numerator * second.denominator - second.numerator * first.denominator, first.denominator * second.denominator); }
function multiply(first, second) { return fraction(first.numerator * second.numerator, first.denominator * second.denominator); }
function divide(first, second) { return fraction(first.numerator * second.denominator, first.denominator * second.numerator); }
function compare(first, second) { const delta = first.numerator * second.denominator - second.numerator * first.denominator; return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
function exact(value) { return `${value.numerator}/${value.denominator}`; }
function approximate(value) { return Number(value.numerator) / Number(value.denominator); }

function checkedRows(rows, kind, minimum, maximum) {
  if (!Array.isArray(rows) || rows.length < minimum || rows.length > maximum) throw new RangeError(kind + '数量超出此有限模型范围。');
  const ids = new Set();
  return Array.from(rows, row => {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id)) throw new TypeError(kind + ' ID 必须非空且唯一。');
    ids.add(row.id);
    const depth = finite(row.depth, '深度');
    if (depth < 0) throw new RangeError('深度不能为负。');
    return { ...structuredClone(row), depth };
  }).sort((first, second) => first.depth - second.depth || first.id.localeCompare(second.id));
}

function prepare(source) {
  if (!source || typeof source !== 'object') throw new TypeError('需要控制点与事件档案。');
  const controls = checkedRows(source.controls, '控制点', 2, 64).map(row => {
    const lower = finite(row.lower, '年龄下界');
    const upper = finite(row.upper, '年龄上界');
    const reference = finite(row.reference, '参考中位年龄');
    if (lower > upper || reference < lower || reference > upper) throw new RangeError('控制点年龄区间或中位年龄不合法。');
    return { ...row, lower, upper, reference };
  });
  const events = checkedRows(source.events, '事件', 1, 64);
  const firstDepth = controls[0].depth;
  const lastDepth = controls.at(-1).depth;
  if (firstDepth === lastDepth) throw new RangeError('控制点必须覆盖非零深度范围。');
  if (events.some(event => event.depth < firstDepth || event.depth > lastDepth)) throw new RangeError('事件必须落在控制点覆盖的深度内；不外推。');
  const lowest = Math.min(...controls.map(row => row.lower));
  const highest = Math.max(...controls.map(row => row.upper));
  const byDepth = new Map();
  for (const row of [...controls, ...events]) {
    if (!byDepth.has(row.depth)) byDepth.set(row.depth, { depth: row.depth, lower: lowest, upper: highest, controls: [], events: [] });
  }
  for (const row of controls) {
    const node = byDepth.get(row.depth);
    node.lower = Math.max(node.lower, row.lower);
    node.upper = Math.min(node.upper, row.upper);
    node.controls.push(row);
  }
  for (const row of events) byDepth.get(row.depth).events.push(row);
  const nodes = [...byDepth.values()].sort((first, second) => first.depth - second.depth);
  let lower = lowest;
  for (const node of nodes) { lower = Math.max(lower, node.lower); node.lower = lower; }
  let upper = highest;
  for (const node of [...nodes].reverse()) { upper = Math.min(upper, node.upper); node.upper = upper; }
  if (nodes.some(node => node.lower > node.upper)) throw new RangeError('控制点区间与深度单调顺序没有共同合法曲线。');
  const referenceControls = [];
  for (const control of controls) {
    const previous = referenceControls.at(-1);
    if (previous && (previous.reference > control.reference || previous.depth === control.depth && previous.reference !== control.reference)) throw new RangeError('发表中位控制点不形成共同的非递减参考线。');
    if (!previous || previous.depth !== control.depth) referenceControls.push(control);
  }
  return { controls, events, nodes, referenceControls };
}

function referenceAge(controls, depth) {
  const next = controls.findIndex(control => control.depth >= depth);
  const right = controls[next];
  if (right.depth === depth) return decimal(right.reference);
  const left = controls[next - 1];
  const proportion = divide(subtract(decimal(depth), decimal(left.depth)), subtract(decimal(right.depth), decimal(left.depth)));
  return add(decimal(left.reference), multiply(proportion, subtract(decimal(right.reference), decimal(left.reference))));
}

function makeWitness(nodes, ages, window) {
  const start = decimal(window.start);
  const end = decimal(window.end);
  const members = [];
  const knots = nodes.map((node, index) => {
    const age = ages[index];
    if (compare(age, start) >= 0 && compare(age, end) < 0) members.push(...node.events.map(event => event.id));
    return { depth: node.depth, age: approximate(age), ageExact: exact(age), controlIds: node.controls.map(control => control.id), eventIds: node.events.map(event => event.id) };
  });
  return { knots, count: members.length, members };
}

function blockWitness(nodes, eventIndices, first, last, window) {
  const ages = [];
  let previous = -Infinity;
  for (const node of nodes) {
    let lower = node.lower;
    let upper = node.upper;
    let upperOpen = false;
    const restrictUpper = value => {
      if (value < upper) { upper = value; upperOpen = true; }
      else if (value === upper) upperOpen = true;
    };
    for (const event of node.events) {
      const index = eventIndices.get(event.id);
      if (index < first) restrictUpper(window.start);
      else if (index < last) { lower = Math.max(lower, window.start); restrictUpper(window.end); }
      else lower = Math.max(lower, window.end);
    }
    const age = Math.max(previous, lower);
    if (age > upper || age === upper && upperOpen) return null;
    ages.push(decimal(age));
    previous = age;
  }
  return makeWitness(nodes, ages, window);
}

export function analyzeChronology(source, options = { start: 20, end: 25 }) {
  const window = { start: finite(options.start, '年龄窗起点'), end: finite(options.end, '年龄窗终点') };
  if (window.start >= window.end) throw new RangeError('年龄窗起点必须小于终点。');
  const { controls, events, nodes, referenceControls } = prepare(source);
  const referenceAges = nodes.map(node => referenceAge(referenceControls, node.depth));
  const reference = makeWitness(nodes, referenceAges, window);
  const eventIndices = new Map(events.map((event, index) => [event.id, index]));
  const blocks = [];
  for (let first = 0; first <= events.length; first += 1) {
    for (let last = first; last <= events.length; last += 1) {
      const witness = blockWitness(nodes, eventIndices, first, last, window);
      if (!witness) continue;
      blocks.push({ firstEvent: first < last ? events[first].id : null, lastEvent: first < last ? events[last - 1].id : null, beforeCount: first, afterCount: events.length - last, ...witness });
    }
  }
  if (!blocks.length) throw new Error('未找到合法曲线；请检查输入域。');
  const minimum = blocks.reduce((best, block) => block.count < best.count ? block : best);
  const maximum = blocks.reduce((best, block) => block.count > best.count ? block : best);
  const nodeIndices = new Map(nodes.map((node, index) => [node.depth, index]));
  return {
    core: source.core ?? '未命名岩芯',
    window, controls,
    envelope: nodes.map(node => ({ depth: node.depth, lower: node.lower, upper: node.upper })),
    events: events.map(event => {
      const index = nodeIndices.get(event.depth);
      const node = nodes[index];
      const status = node.upper < window.start || node.lower >= window.end ? 'never' : node.lower >= window.start && node.upper < window.end ? 'always' : 'possible';
      return { ...event, lower: node.lower, upper: node.upper, reference: approximate(referenceAges[index]), referenceExact: exact(referenceAges[index]), status };
    }),
    reference, minimum: structuredClone(minimum), maximum: structuredClone(maximum),
    feasibleCounts: [...new Set(blocks.map(block => block.count))].sort((first, second) => first - second),
    blocks, boundary: BOUNDARY,
    numberSemantics: '输入 number 按其 String(number) 十进制解释；顺序与严格窗边界不用容差。极值见证年龄直接选自输入端点或窗边界。参考线用有理数插值并按精确分数计数；绘图 Number 只是近似，ageExact / referenceExact 为准。'
  };
}
