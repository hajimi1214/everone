import { validateDesign } from './engine.mjs';

export const MAX_SVG_BYTES = 200000;
const svgNamespace = 'http://www.w3.org/2000/svg';
const identifier = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;
const whitespace = /^[ \t\r\n]*$/;
const attributes = {
  svg: new Set(['xmlns', 'viewBox', 'id', 'fill']),
  g: new Set(['id', 'fill']),
  polygon: new Set(['id', 'fill', 'points']),
  rect: new Set(['id', 'fill', 'x', 'y', 'width', 'height'])
};

function trimSpace(value) {
  return value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
}

function integers(value, label) {
  if (typeof value !== 'string') throw new TypeError(label + ' 缺少数值。');
  const values = [];
  for (const section of value.split(',')) {
    const trimmed = trimSpace(section);
    if (!trimmed) throw new TypeError(label + ' 数值或分隔符无效。');
    for (const token of trimmed.split(/[ \t\r\n]+/)) {
      if (!/^[0-9]+$/.test(token)) throw new TypeError(label + ' 只接受无单位十进制整数，不接受小数、符号或指数。');
      const number = Number(token);
      if (!Number.isInteger(number) || number < 0 || number > 100) throw new RangeError(label + ' 必须在整数网格 0–100 内。');
      values.push(number);
    }
  }
  return values;
}

function integer(value, label) {
  const values = integers(value, label);
  if (values.length !== 1) throw new TypeError(label + ' 只接受一个整数。');
  return values[0];
}

function fillColor(value) {
  const color = trimSpace(value);
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(color)) return '#' + [...color.slice(1)].map(digit => digit + digit).join('').toLowerCase();
  throw new TypeError('fill 只接受不透明 #RGB 或 #RRGGBB 颜色，可从 svg / g 继承；不接受 none、颜色名或引用。');
}

function inspectAttributes(node, kind, ids) {
  for (const attribute of node.attributes) {
    const name = attribute.name;
    if (/^on/i.test(name)) throw new TypeError('SVG 不接受事件属性：' + name + '。');
    if (name === 'xmlns' && kind === 'svg' && attribute.value === svgNamespace) continue;
    if (attribute.namespaceURI || attribute.prefix) throw new TypeError('SVG 不接受命名空间属性：' + name + '。');
    if (/^(?:data|aria)-[a-z][a-z0-9_.-]*$/.test(name) || name === 'role') continue;
    if (!attributes[kind].has(name) || name === 'xmlns') {
      throw new TypeError('不支持 <' + kind + '> 的属性 ' + name + '；整份 SVG 未导入。');
    }
    if (name === 'id') {
      if (kind === 'svg' || kind === 'g') continue;
      if (!identifier.test(attribute.value) || ids.has(attribute.value)) throw new TypeError('SVG ID 须唯一，以英文字母开头，至多 32 个字母、数字、_ 或 -。');
      ids.add(attribute.value);
    }
  }
}

export function parseSvgDesign(source) {
  if (typeof source !== 'string') throw new TypeError('SVG 必须是文本。');
  if (new TextEncoder().encode(source).byteLength > MAX_SVG_BYTES) throw new RangeError('SVG 文件不能超过 200 KB（200000 字节）。');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source)) throw new TypeError('SVG 不接受 DTD 或实体声明。');
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (parsed.getElementsByTagName('parsererror').length) throw new TypeError('SVG 不是格式完整的 XML。');
  const root = parsed.documentElement;
  if (!root || root.localName !== 'svg' || root.prefix || (root.namespaceURI !== null && root.namespaceURI !== svgNamespace)) {
    throw new TypeError('需要单一 svg 根元素及标准 SVG 命名空间（或省略命名空间）。');
  }
  const shapes = [];
  const ids = new Set();
  const stack = [...parsed.childNodes].reverse().map(node => ({ node, fill: '#000000', parent: null }));
  while (stack.length) {
    const { node, fill, parent } = stack.pop();
    if (node.nodeType === 8) continue;
    if (node.nodeType === 3 && whitespace.test(node.nodeValue)) continue;
    if (node.nodeType !== 1) throw new TypeError('SVG 只接受图形、分组、空白与注释；不接受文本、处理指令或其他节点。');
    const kind = node.localName;
    if (node.prefix || node.namespaceURI !== root.namespaceURI || !Object.hasOwn(attributes, kind) || (kind === 'svg' && node !== root)) {
      throw new TypeError('不支持 SVG 元素 <' + node.nodeName + '>；整份文件未导入。');
    }
    if (parent && parent !== 'svg' && parent !== 'g') throw new TypeError('polygon / rect 不能含嵌套元素。');
    inspectAttributes(node, kind, ids);
    const color = node.hasAttribute('fill') ? fillColor(node.getAttribute('fill')) : fill;
    if (kind === 'svg') {
      const viewBox = integers(node.getAttribute('viewBox'), 'viewBox');
      if (viewBox.length !== 4 || viewBox.some((value, index) => value !== [0, 0, 100, 100][index])) {
        throw new RangeError('只接受 viewBox="0 0 100 100"，不会缩放、裁切或取整。');
      }
    } else if (kind !== 'g') {
      let points;
      if (kind === 'polygon') {
        const values = integers(node.getAttribute('points'), 'polygon points');
        if (values.length < 6 || values.length > 16 || values.length % 2 !== 0) throw new RangeError('polygon 须含 3–8 对整数顶点。');
        points = Array.from({ length: values.length / 2 }, (_, index) => ({ x: values[index * 2], y: values[index * 2 + 1] }));
      } else {
        const x = node.hasAttribute('x') ? integer(node.getAttribute('x'), 'rect x') : 0;
        const y = node.hasAttribute('y') ? integer(node.getAttribute('y'), 'rect y') : 0;
        const width = integer(node.getAttribute('width'), 'rect width');
        const height = integer(node.getAttribute('height'), 'rect height');
        if (width === 0 || height === 0 || x + width > 100 || y + height > 100) throw new RangeError('rect 须有正宽高，且完整落在 0–100 内。');
        points = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
      }
      shapes.push({ id: node.getAttribute('id'), color, points });
      if (shapes.length > 16) throw new RangeError('最多导入 16 个图形；不会截断。');
    }
    for (const child of [...node.childNodes].reverse()) stack.push({ node: child, fill: color, parent: kind });
  }
  let sequence = 1;
  for (const shape of shapes) {
    if (shape.id !== null) continue;
    let id;
    do { id = 'svg-shape-' + sequence; sequence += 1; } while (ids.has(id));
    ids.add(id);
    shape.id = id;
  }
  return validateDesign({ schemaVersion: 1, shapes });
}
