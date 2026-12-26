const MAX_POINTS = 2049;
const INITIAL_SEGMENTS = 16;
const MAX_DEPTH = 10;
const DEFAULT_TOLERANCE = 0.001;
const PALETTES = {
  warm: ['#533c35', '#92503b', '#b26b46', '#714437'],
  blue: ['#293e52', '#3f6376', '#66838a', '#354e65'],
  moss: ['#364638', '#596845', '#85916a', '#455541']
};

function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function exactKeys(record, keys, label) {
  const actual = Reflect.ownKeys(record);
  if (actual.length !== keys.length || actual.some(key => !keys.includes(key))) {
    throw new TypeError(label + '含未知字段或缺少必要字段。');
  }
}

function ownData(record, key, label) {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
    throw new TypeError(`${label}必须是自身的数据字段。`);
  }
  return descriptor.value;
}

function finiteRange(value, minimum, maximum, label) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label}必须是 ${minimum} 到 ${maximum} 之间的有限数值。`);
  }
  return value;
}

function integerRange(value, minimum, maximum, label) {
  finiteRange(value, minimum, maximum, label);
  if (!Number.isInteger(value)) throw new RangeError(`${label}必须是整数。`);
  return value;
}

function validatePalette(palette) {
  if (typeof palette !== 'string' || !Object.hasOwn(PALETTES, palette)) {
    throw new RangeError('配色必须是 warm、blue 或 moss。');
  }
  return palette;
}

function validateOperations(operations) {
  if (!Array.isArray(operations) || Object.getPrototypeOf(operations) !== Array.prototype
    || Reflect.ownKeys(operations).length !== operations.length + 1) throw new TypeError('剪切操作必须是普通稠密数组。');
  if (operations.length > 24) throw new RangeError('剪切操作最多 24 步。');
  const detached = [];
  for (let index = 0; index < operations.length; index += 1) {
    const operation = ownData(operations, index, `操作 ${index + 1}`);
    requireRecord(operation, '操作');
    exactKeys(operation, ['axis', 'center', 'width', 'amount'], '操作');
    const axis = ownData(operation, 'axis', '方向');
    if (axis !== 'x' && axis !== 'y') throw new RangeError('操作方向必须是 x 或 y。');
    detached.push({
      axis,
      center: finiteRange(ownData(operation, 'center', '中心'), -1.2, 1.2, '中心'),
      width: finiteRange(ownData(operation, 'width', '宽度'), 0.06, 0.8, '宽度'),
      amount: finiteRange(ownData(operation, 'amount', '位移'), -0.65, 0.65, '位移')
    });
  }
  return detached;
}

export function validateScene(input) {
  requireRecord(input, '作品');
  exactKeys(input, ['schemaVersion', 'title', 'seed', 'lineCount', 'palette', 'operations'], '作品');
  if (ownData(input, 'schemaVersion', '格式版本') !== 1) throw new RangeError('作品格式版本必须是 1。');
  const title = ownData(input, 'title', '标题');
  if (typeof title !== 'string' || title.length > 80) throw new RangeError('标题必须是不超过 80 个字符的字符串。');
  return {
    schemaVersion: 1, title,
    seed: integerRange(ownData(input, 'seed', '种子'), 0, 0xffffffff, '种子'),
    lineCount: integerRange(ownData(input, 'lineCount', '线条数'), 12, 64, '线条数'),
    palette: validatePalette(ownData(input, 'palette', '配色')),
    operations: validateOperations(ownData(input, 'operations', '剪切操作'))
  };
}

export function defaultScene() {
  return {
    schemaVersion: 1, title: '回墨 · 潮汐之间', seed: 0x494e4b42, lineCount: 48, palette: 'warm',
    operations: [
      { axis: 'x', center: -0.42, width: 0.3, amount: 0.5 },
      { axis: 'y', center: 0.24, width: 0.34, amount: -0.43 },
      { axis: 'x', center: 0.46, width: 0.25, amount: -0.56 },
      { axis: 'y', center: -0.36, width: 0.28, amount: 0.46 },
      { axis: 'x', center: -0.08, width: 0.18, amount: 0.25 },
      { axis: 'y', center: 0.53, width: 0.22, amount: 0.23 }
    ]
  };
}

function progressOperations(operations, progress) {
  const resolved = progress === undefined ? operations.length : progress;
  finiteRange(resolved, 0, operations.length, '进度');
  const whole = Math.floor(resolved);
  const active = operations.slice(0, whole);
  if (resolved > whole) active.push({ ...operations[whole], amount: operations[whole].amount * (resolved - whole) });
  return active;
}

function applyOperations(point, operations) {
  let horizontal = point.x;
  let vertical = point.y;
  for (const operation of operations) {
    const coordinate = operation.axis === 'x' ? vertical : horizontal;
    const normalized = (coordinate - operation.center) / operation.width;
    const displacement = operation.amount * Math.exp(-0.5 * normalized * normalized);
    if (operation.axis === 'x') horizontal += displacement;
    else vertical += displacement;
  }
  return { x: horizontal, y: vertical };
}

export function transformPoint(point, operations, progress) {
  requireRecord(point, '点');
  const horizontal = ownData(point, 'x', '横坐标');
  const vertical = ownData(point, 'y', '纵坐标');
  if (!Number.isFinite(horizontal) || !Number.isFinite(vertical)) throw new RangeError('点坐标必须是有限数值。');
  const detached = validateOperations(operations);
  return applyOperations({ x: horizontal, y: vertical }, progressOperations(detached, progress));
}

export function invertOperations(operations) {
  return validateOperations(operations).reverse().map(operation => ({ ...operation, amount: -operation.amount }));
}

function validateLineIndex(lineIndex, lineCount) {
  integerRange(lineIndex, 0, lineCount - 1, '线条索引');
}

function samplingOptions(scene, options) {
  requireRecord(options, '采样选项');
  const { progress = scene.operations.length, tolerance = DEFAULT_TOLERANCE, maxPoints = MAX_POINTS } = options;
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new RangeError('采样容差必须是正的有限数值。');
  integerRange(maxPoints, INITIAL_SEGMENTS + 1, MAX_POINTS, '每条线的点数上限');
  return { operations: progressOperations(scene.operations, progress), tolerance, maxPoints };
}

function higherPriority(first, second) {
  return first.error > second.error || (first.error === second.error && first.from < second.from);
}

function enqueue(queue, segment) {
  queue.push(segment);
  let position = queue.length - 1;
  while (position > 0) {
    const parent = Math.floor((position - 1) / 2);
    if (!higherPriority(queue[position], queue[parent])) break;
    [queue[position], queue[parent]] = [queue[parent], queue[position]];
    position = parent;
  }
}

function dequeue(queue) {
  const first = queue[0];
  const last = queue.pop();
  if (queue.length === 0) return first;
  queue[0] = last;
  let position = 0;
  while (2 * position + 1 < queue.length) {
    const left = 2 * position + 1;
    const right = left + 1;
    const child = right < queue.length && higherPriority(queue[right], queue[left]) ? right : left;
    if (!higherPriority(queue[child], queue[position])) break;
    [queue[position], queue[child]] = [queue[child], queue[position]];
    position = child;
  }
  return first;
}

function chordError(start, end, sample, fraction) {
  return Math.hypot(sample.x - (start.x + (end.x - start.x) * fraction), sample.y - (start.y + (end.y - start.y) * fraction));
}

function traceValidated(scene, lineIndex, options) {
  const horizontal = -0.92 + 1.84 * lineIndex / (scene.lineCount - 1);
  const sample = parameter => applyOperations({ x: horizontal, y: -1.15 + 2.3 * parameter }, options.operations);
  const queue = [];
  let depthLimited = false;
  function segment(from, to, depth, start, end, middle = sample((from + to) / 2)) {
    const quarter = sample(from + (to - from) / 4);
    const threeQuarter = sample(from + 3 * (to - from) / 4);
    const error = Math.max(chordError(start, end, quarter, 0.25), chordError(start, end, middle, 0.5), chordError(start, end, threeQuarter, 0.75));
    const entry = { from, to, depth, start, end, quarter, middle, threeQuarter, error, children: null };
    if (error > options.tolerance) {
      if (depth < MAX_DEPTH) enqueue(queue, entry);
      else depthLimited = true;
    }
    return entry;
  }
  const roots = [];
  let start = sample(0);
  for (let index = 0; index < INITIAL_SEGMENTS; index += 1) {
    const end = sample((index + 1) / INITIAL_SEGMENTS);
    roots.push(segment(index / INITIAL_SEGMENTS, (index + 1) / INITIAL_SEGMENTS, 0, start, end));
    start = end;
  }
  let pointCount = INITIAL_SEGMENTS + 1;
  while (queue.length > 0 && pointCount < options.maxPoints) {
    const current = dequeue(queue);
    const middleParameter = (current.from + current.to) / 2;
    current.children = [
      segment(current.from, middleParameter, current.depth + 1, current.start, current.middle, current.quarter),
      segment(middleParameter, current.to, current.depth + 1, current.middle, current.end, current.threeQuarter)
    ];
    pointCount += 1;
  }
  const points = [roots[0].start];
  function appendLeaves(entry) {
    if (entry.children) {
      appendLeaves(entry.children[0]);
      appendLeaves(entry.children[1]);
    } else points.push(entry.end);
  }
  for (const root of roots) appendLeaves(root);
  return { points, limited: depthLimited || queue.length > 0 };
}

export function traceLine(scene, lineIndex, options = {}) {
  const detached = validateScene(scene);
  validateLineIndex(lineIndex, detached.lineCount);
  return traceValidated(detached, lineIndex, samplingOptions(detached, options));
}

export function buildLines(scene, options = {}) {
  const detached = validateScene(scene);
  const sampling = samplingOptions(detached, options);
  const lines = [];
  let limited = false;
  let pointCount = 0;
  for (let lineIndex = 0; lineIndex < detached.lineCount; lineIndex += 1) {
    const traced = traceValidated(detached, lineIndex, sampling);
    lines.push(traced.points);
    limited ||= traced.limited;
    pointCount += traced.points.length;
  }
  return { lines, limited, pointCount };
}

export function inkColor(palette, lineIndex, lineCount) {
  validatePalette(palette);
  integerRange(lineCount, 12, 64, '线条数');
  validateLineIndex(lineIndex, lineCount);
  const position = lineIndex / (lineCount - 1);
  const band = position < 0.24 ? 0 : position < 0.51 ? 1 : position < 0.76 ? 2 : 3;
  return PALETTES[palette][band];
}

function escapeXml(value) {
  let valid = '';
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    const allowed = codePoint === 9 || codePoint === 10 || codePoint === 13
      || (codePoint >= 0x20 && codePoint <= 0xd7ff) || (codePoint >= 0xe000 && codePoint <= 0xfffd)
      || (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    valid += allowed ? character : String.fromCodePoint(0xfffd);
  }
  return valid.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function svgCoordinate(value) {
  return Number((500 + 445 * value).toFixed(4)).toString();
}

export function renderInkSvg(scene, options = {}) {
  const detached = validateScene(scene);
  requireRecord(options, '导出选项');
  const { progress = detached.operations.length } = options;
  const sampled = buildLines(detached, { progress });
  const description = '回墨 / Inkback：高斯水平与垂直剪切依次作用于平行线。每步解析映射的雅可比行列式为 1；有限采样折线不保证离散面积。非物理流体模型。'
    + (sampled.limited ? '采样已达上限，部分线段未满足指定容差。' : '');
  const provenance = {
    artwork: '回墨 / Inkback', scene: detached, progress,
    sampling: { tolerance: DEFAULT_TOLERANCE, maxPoints: MAX_POINTS, limited: sampled.limited, pointCount: sampled.pointCount }
  };
  const paths = sampled.lines.map((points, lineIndex) => {
    const path = points.map((point, pointIndex) => `${pointIndex === 0 ? 'M' : 'L'}${svgCoordinate(point.x)} ${svgCoordinate(point.y)}`).join(' ');
    return `<path d="${path}" stroke="${inkColor(detached.palette, lineIndex, detached.lineCount)}"/>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000" role="img" aria-labelledby="inkback-title inkback-description"><title id="inkback-title">${escapeXml(detached.title)}</title><desc id="inkback-description">${escapeXml(description)}</desc><metadata id="inkback-provenance">${escapeXml(JSON.stringify(provenance))}</metadata><defs><clipPath id="inkback-paper-clip"><rect x="55" y="55" width="890" height="890"/></clipPath></defs><rect width="1000" height="1000" fill="#f5efe1"/><g clip-path="url(#inkback-paper-clip)" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}
