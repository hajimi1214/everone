import {SAMPLE, validateProject} from './engine.mjs';

export const MAX_SVG_BYTES = 200000;

const svgNamespace = 'http://www.w3.org/2000/svg';
const whitespace = /^[ \t\r\n]*$/;
const numericPattern = '[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?';
const numberStart = new RegExp(numericPattern, 'y');
const paintAttributes = ['fill', 'stroke', 'stroke-width'];
const attributes = {
  svg: new Set(['xmlns', 'id', 'width', 'height', 'viewBox', 'preserveAspectRatio', ...paintAttributes]),
  g: new Set(['id', 'transform', ...paintAttributes]),
  polygon: new Set(['id', 'points', ...paintAttributes]),
  path: new Set(['id', 'd', ...paintAttributes]),
  title: new Set(['id']),
  desc: new Set(['id']),
};
const namedColors = new Set(('black white red green blue gray grey yellow cyan magenta orange purple brown pink '
  + 'lime navy teal olive maroon silver aqua fuchsia rebeccapurple').split(' '));

function invalid(message) {
  throw new TypeError(message + ' 整份 SVG 未导入。');
}

function greatestCommonDivisor(first, second) {
  first = first < 0n ? -first : first;
  second = second < 0n ? -second : second;
  while (second) [first, second] = [second, first % second];
  return first;
}

function fraction(numerator, denominator = 1n) {
  if (!denominator) invalid('SVG 数值不能除以零。');
  if (!numerator) return [0n, 1n];
  const divisor = greatestCommonDivisor(numerator, denominator) * (denominator < 0n ? -1n : 1n);
  const result = [numerator / divisor, denominator / divisor];
  if (result.some(value => value.toString().length > 192)) invalid('SVG 精确换算超出数值预算。');
  return result;
}

const zero = fraction(0n);
const one = fraction(1n);
const add = (first, second) => fraction(first[0] * second[1] + second[0] * first[1], first[1] * second[1]);
const negate = value => fraction(-value[0], value[1]);
const subtract = (first, second) => add(first, negate(second));
const multiply = (first, second) => fraction(first[0] * second[0], first[1] * second[1]);
const divide = (first, second) => fraction(first[0] * second[1], first[1] * second[0]);
const compare = (first, second) => {
  const difference = first[0] * second[1] - second[0] * first[1];
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};
const samePoint = (first, second) => first.every((value, axis) => compare(value, second[axis]) === 0);
const asNumber = value => value[0] === 0n ? 0 : Number(value[0]) / Number(value[1]);
const identity = [one, zero, zero, one, zero, zero];

function decimal(token, budget) {
  budget.numbers += 1;
  if (budget.numbers > 1024 || token.length > 48) invalid('SVG 数值过多或单个数值超过 48 字符。');
  const [mantissa, exponentText = '0'] = token.toLowerCase().split('e');
  const exponent = Number(exponentText);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 24) invalid('SVG 指数须在 −24 至 24 内。');
  const sign = mantissa.startsWith('-') ? -1n : 1n;
  const unsigned = mantissa.replace(/^[+-]/, '');
  const [integer = '', decimals = ''] = unsigned.split('.');
  const power = decimals.length - exponent;
  const numerator = BigInt(integer + decimals) * sign;
  return power >= 0 ? fraction(numerator, 10n ** BigInt(power)) : fraction(numerator * 10n ** BigInt(-power));
}

function tokens(value, label, budget, path = false) {
  if (typeof value !== 'string' || !value.trim()) invalid(label + ' 缺少数值。');
  const result = [];
  let position = 0;
  let previousNumber = false;
  while (position < value.length) {
    const gap = /^[ \t\r\n]*/.exec(value.slice(position))[0];
    position += gap.length;
    if (position === value.length) break;
    let comma = false;
    if (value[position] === ',') {
      if (!previousNumber) invalid(label + ' 逗号位置无效。');
      comma = true;
      position += 1;
      position += /^[ \t\r\n]*/.exec(value.slice(position))[0].length;
      if (position === value.length) invalid(label + ' 不能以逗号结束。');
    }
    const character = value[position];
    if (path && /^[a-zA-Z]$/.test(character)) {
      if (comma || !/^[MmLlHhVvZz]$/.test(character)) invalid('path 仅支持单个闭合 M/L/H/V/Z 子路径。');
      result.push(character);
      previousNumber = false;
      position += 1;
    } else {
      if (previousNumber && !comma && !gap && (!path || !/^[+.\-]$/.test(character))) {
        invalid(label + ' 数值之间缺少分隔符。');
      }
      numberStart.lastIndex = position;
      const match = numberStart.exec(value);
      if (!match) invalid(label + ' 含不支持的数值或字符。');
      result.push(decimal(match[0], budget));
      position = numberStart.lastIndex;
      previousNumber = true;
    }
    if (result.length > 256) invalid(label + ' 超过 256 个 token。');
  }
  return result;
}

function scalar(value, label, budget, millimetres = false) {
  if (typeof value !== 'string') invalid(label + ' 缺失。');
  const text = value.trim();
  if (millimetres && !text.endsWith('mm')) invalid(label + ' 必须明确使用 mm 单位。');
  const values = tokens(millimetres ? text.slice(0, -2) : text, label, budget);
  if (values.length !== 1) invalid(label + ' 须是一个数值。');
  return values[0];
}

function compose(left, right) {
  return [
    add(multiply(left[0], right[0]), multiply(left[2], right[1])),
    add(multiply(left[1], right[0]), multiply(left[3], right[1])),
    add(multiply(left[0], right[2]), multiply(left[2], right[3])),
    add(multiply(left[1], right[2]), multiply(left[3], right[3])),
    add(add(multiply(left[0], right[4]), multiply(left[2], right[5])), left[4]),
    add(add(multiply(left[1], right[4]), multiply(left[3], right[5])), left[5]),
  ];
}

function transform(value, budget) {
  let result = identity;
  let position = 0;
  let count = 0;
  while (position < value.length) {
    const separator = /^[ \t\r\n]*(?:,[ \t\r\n]*)?/.exec(value.slice(position))[0];
    if (separator.includes(',') && (!count || position + separator.length === value.length)) invalid('transform 逗号位置无效。');
    if (count && !separator) invalid('transform 指令之间须有空白或逗号分隔。');
    position += separator.length;
    if (position === value.length) break;
    const match = /^([a-zA-Z]+)[ \t\r\n]*\(([^()]*)\)/.exec(value.slice(position));
    if (!match || !['translate', 'scale', 'matrix'].includes(match[1])) invalid('仅支持 g 上的 translate、scale、matrix 变换。');
    budget.transforms += 1;
    if (budget.transforms > 64) invalid('SVG 变换超过 64 次。');
    const values = tokens(match[2], 'transform', budget);
    let matrix;
    if (match[1] === 'matrix') {
      if (values.length !== 6) invalid('matrix 须含六个数值。');
      matrix = values;
    } else {
      if (values.length < 1 || values.length > 2) invalid(match[1] + ' 须含一或两个数值。');
      matrix = match[1] === 'translate' ? [one, zero, zero, one, values[0], values[1] ?? zero]
        : [values[0], zero, zero, values[1] ?? values[0], zero, zero];
    }
    if (compare(multiply(matrix[0], matrix[3]), multiply(matrix[1], matrix[2])) === 0) {
      invalid('SVG 变换必须可逆，不能含零缩放或奇异矩阵。');
    }
    result = compose(result, matrix);
    position += match[0].length;
    count += 1;
  }
  if (!count) invalid('transform 不能为空。');
  return result;
}

function contour(node, budget) {
  let points = [];
  if (node.localName === 'polygon') {
    const values = tokens(node.getAttribute('points'), 'polygon points', budget);
    if (values.length % 2) invalid('polygon points 须是完整的坐标对。');
    points = Array.from({length: values.length / 2}, (_, index) => values.slice(index * 2, index * 2 + 2));
  } else {
    const values = tokens(node.getAttribute('d'), 'path d', budget, true);
    let position = 0;
    let command = null;
    let current = [zero, zero];
    let closed = false;
    while (position < values.length) {
      if (typeof values[position] === 'string') {
        command = values[position];
        position += 1;
        if (command.toUpperCase() === 'Z') {
          if (!points.length || position !== values.length) invalid('path 只能包含一个以 Z 结束的子路径。');
          closed = true;
          break;
        }
        if ((command.toUpperCase() === 'M') !== (points.length === 0)) {
          invalid('path 必须以唯一的 M 开始，不接受多个子路径。');
        }
      }
      if (!command) invalid('path 必须以 M 开始。');
      const kind = command.toUpperCase();
      const count = ['M', 'L'].includes(kind) ? 2 : 1;
      const operands = values.slice(position, position + count);
      if (operands.length !== count || operands.some(value => typeof value === 'string')) invalid('path 指令缺少完整坐标。');
      const relative = command === command.toLowerCase();
      const next = [...current];
      if (kind === 'H') next[0] = relative ? add(current[0], operands[0]) : operands[0];
      else if (kind === 'V') next[1] = relative ? add(current[1], operands[0]) : operands[0];
      else for (const axis of [0, 1]) next[axis] = relative ? add(current[axis], operands[axis]) : operands[axis];
      points.push(next);
      current = next;
      position += count;
      if (kind === 'M') command = relative ? 'l' : 'L';
      if (points.length > 21) invalid('单片轮廓最多 20 个顶点。');
    }
    if (!closed) invalid('path 必须使用 Z 明确闭合。');
  }
  if (points.length > 1 && samePoint(points[0], points.at(-1))) points.pop();
  if (points.length < 3 || points.length > 20) invalid('单片轮廓须有 3–20 个顶点。');
  return points;
}

function inspectAttributes(node, ids, budget) {
  for (const attribute of node.attributes) {
    if (node.localName === 'svg' && attribute.name === 'xmlns' && attribute.value === svgNamespace) continue;
    if (attribute.prefix || attribute.namespaceURI || !attributes[node.localName].has(attribute.name) || attribute.name === 'xmlns') {
      invalid('不支持 <' + node.localName + '> 的属性 ' + attribute.name + '。');
    }
    if (attribute.name === 'id') {
      if (!/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/.test(attribute.value) || ids.has(attribute.value)) invalid('SVG ID 须唯一，且至多 64 个字母、数字、_、. 或 -。');
      ids.add(attribute.value);
    }
    if (attribute.name === 'fill' || attribute.name === 'stroke') {
      const color = attribute.value.trim().toLowerCase();
      if (color !== 'none' && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(color) && !namedColors.has(color)) {
        invalid('fill / stroke 只接受 none、不透明十六进制颜色或支持的纯色名，不接受引用或透明色。');
      }
    }
    if (attribute.name === 'stroke-width') {
      const width = scalar(attribute.value, 'stroke-width', budget, attribute.value.trim().endsWith('mm'));
      if (compare(width, zero) < 0) invalid('stroke-width 不能为负。');
    }
  }
}

function viewport(root, budget) {
  const width = scalar(root.getAttribute('width'), '根 width', budget, true);
  const height = scalar(root.getAttribute('height'), '根 height', budget, true);
  const box = tokens(root.getAttribute('viewBox'), 'viewBox', budget);
  if (box.length !== 4 || [width, height, box[2], box[3]].some(value => compare(value, zero) <= 0)) {
    invalid('根尺寸须为正，viewBox 须含四数且宽高为正。');
  }
  const scale = divide(width, box[2]);
  if (compare(scale, divide(height, box[3])) !== 0) invalid('根尺寸与 viewBox 须严格等比例，不接受拉伸、裁切或留白映射。');
  if (root.hasAttribute('preserveAspectRatio')
    && !/^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:[ \t\r\n]+meet)?)$/.test(root.getAttribute('preserveAspectRatio').trim())) {
    invalid('preserveAspectRatio 只接受 none 或对齐位置与 meet，不接受 slice。');
  }
  return {box, scale};
}

function normalize(points, matrix, frame) {
  const physical = points.map(([horizontal, vertical]) => {
    const transformed = [
      add(add(multiply(matrix[0], horizontal), multiply(matrix[2], vertical)), matrix[4]),
      add(add(multiply(matrix[1], horizontal), multiply(matrix[3], vertical)), matrix[5]),
    ];
    return transformed.map((coordinate, axis) => {
      const relative = subtract(coordinate, frame.box[axis]);
      if (compare(relative, zero) < 0 || compare(relative, frame.box[axis + 2]) > 0) {
        invalid('变换后的原始顶点超出根 viewBox，不能导入已裁切轮廓。');
      }
      return multiply(relative, frame.scale);
    });
  });
  const minimum = [0, 1].map(axis => physical.reduce((lowest, point) => compare(point[axis], lowest) < 0 ? point[axis] : lowest, physical[0][axis]));
  return {
    translation: minimum.map(value => asNumber(negate(value))),
    piece: {edge: 0, points: physical.map(point => point.map((coordinate, axis) => {
      const scaled = multiply(subtract(coordinate, minimum[axis]), fraction(1000n));
      if (scaled[0] % scaled[1] !== 0n) invalid('归一化后的物理坐标须精确落在 0.001 mm 格点，不会取整。');
      const integer = scaled[0] / scaled[1];
      if (integer < 0n || integer > 190000n) invalid('每片归一化尺寸须在 0–190 mm 内，不会缩放。');
      return Number(integer) / 1000;
    }))},
  };
}

export function parseSvgPieces(source) {
  if (typeof source !== 'string') invalid('SVG 必须是文本。');
  if (new TextEncoder().encode(source).byteLength > MAX_SVG_BYTES) invalid('SVG 文件不能超过 200 KB（200000 字节）。');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) invalid('SVG 不接受 DTD 或实体声明。');
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (parsed.getElementsByTagName('parsererror').length) invalid('SVG 不是格式完整的 XML。');
  const root = parsed.documentElement;
  if (!root || root.localName !== 'svg' || root.prefix || (root.namespaceURI !== null && root.namespaceURI !== svgNamespace)) {
    invalid('需要单一 svg 根元素及标准 SVG 命名空间（或省略命名空间）。');
  }
  const budget = {numbers: 0, transforms: 0, nodes: 0};
  const frame = viewport(root, budget);
  const shapes = [];
  const ids = new Set();
  const stack = [...parsed.childNodes].reverse().map(node => ({node, parent: null, matrix: identity, depth: 0, paint: {fill: 'black', stroke: 'none', width: one}}));
  while (stack.length) {
    const {node, parent, matrix, depth, paint} = stack.pop();
    budget.nodes += 1;
    if (budget.nodes > 256 || depth > 16) invalid('SVG 最多 256 个节点、16 层嵌套。');
    if (node.nodeType === 8) continue;
    if (['title', 'desc'].includes(parent) && [3, 4].includes(node.nodeType)) continue;
    if (node.nodeType === 3 && whitespace.test(node.nodeValue)) continue;
    if (node.nodeType !== 1) invalid('SVG 只接受轮廓、分组、说明、空白与注释，不接受处理指令或其他文本。');
    const kind = node.localName;
    if (node.prefix || node.namespaceURI !== root.namespaceURI || !Object.hasOwn(attributes, kind) || (kind === 'svg' && node !== root)) {
      invalid('不支持 SVG 元素 <' + node.nodeName + '>。');
    }
    if (parent && !['svg', 'g'].includes(parent) && (!['polygon', 'path'].includes(parent) || !['title', 'desc'].includes(kind))) {
      invalid('轮廓内只能有纯文本 title / desc；说明中不能嵌套元素。');
    }
    inspectAttributes(node, ids, budget);
    const nextPaint = {
      fill: node.hasAttribute('fill') ? node.getAttribute('fill').trim().toLowerCase() : paint.fill,
      stroke: node.hasAttribute('stroke') ? node.getAttribute('stroke').trim().toLowerCase() : paint.stroke,
      width: node.hasAttribute('stroke-width') ? scalar(node.getAttribute('stroke-width'), 'stroke-width', budget, node.getAttribute('stroke-width').trim().endsWith('mm')) : paint.width,
    };
    const nextMatrix = node.hasAttribute('transform') ? compose(matrix, transform(node.getAttribute('transform'), budget)) : matrix;
    if (kind === 'polygon' || kind === 'path') {
      if (nextPaint.fill === 'none' && (nextPaint.stroke === 'none' || compare(nextPaint.width, zero) === 0)) invalid('不接受没有可见填色或描边的隐藏轮廓。');
      shapes.push(normalize(contour(node, budget), nextMatrix, frame));
      if (shapes.length > 2) invalid('只接受恰好两片轮廓，不会截取前两片。');
    }
    for (const child of [...node.childNodes].reverse()) stack.push({node: child, parent: kind, matrix: nextMatrix, depth: depth + 1, paint: nextPaint});
  }
  if (shapes.length !== 2) invalid('只接受恰好两片简单闭合轮廓。');
  const {pieces} = validateProject({...SAMPLE, pieces: shapes.map(shape => shape.piece)});
  return {pieces, mapping: {
    physicalScale: asNumber(frame.scale),
    viewBoxOrigin: frame.box.slice(0, 2).map(asNumber),
    translation: shapes.map(shape => shape.translation),
    centerlineOnly: true,
  }};
}
