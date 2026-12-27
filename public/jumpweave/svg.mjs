import { parseManualPath, physicalPoints, svgDimensions } from './path.mjs';

const SVG = 'http://www.w3.org/2000/svg';
export const INKSTITCH = 'http://inkstitch.org/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';

function requireAttributes(element, allowed, label) {
  for (const attribute of element.attributes) {
    if (attribute.namespaceURI === XMLNS && [SVG, INKSTITCH].includes(attribute.value)) continue;
    const key = attribute.namespaceURI ? attribute.namespaceURI + '|' + attribute.localName : attribute.name;
    if (!allowed.includes(key)) throw new TypeError(label + ' 含未支持属性：' + attribute.name + '。未改写当前工程。');
  }
}

export function parseStitchSvg(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 1048576 || /<!DOCTYPE|<!ENTITY|<\?/i.test(text.replace(/^\s*<\?xml[^?]*\?>/, ''))) throw new TypeError('仅接受 1 MiB 内、不含 DTD/实体/处理指令的静态 SVG。');
  const document = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (document.querySelector('parsererror')) throw new TypeError('SVG XML 无法完整解析；当前作品不变。');
  const root = document.documentElement;
  if (root.namespaceURI !== SVG || root.localName !== 'svg') throw new TypeError('需要标准 SVG 根元素。');
  requireAttributes(root, ['width', 'height', 'viewBox', 'version'], '根元素');
  const dimensions = svgDimensions(Object.fromEntries([...root.attributes].map(attribute => [attribute.name, attribute.value])));
  const blocks = [];
  const ids = new Set();
  let color = null;
  let commonStrokeWidth = null;
  let metadataFound = false;
  for (const child of root.children) {
    if (child.namespaceURI !== SVG) throw new TypeError('不接受扩展元素。');
    if (['title', 'desc'].includes(child.localName)) {
      requireAttributes(child, [], '说明');
      if (child.children.length) throw new TypeError('说明只接受文本。');
      continue;
    }
    if (child.localName === 'metadata' && !metadataFound) {
      requireAttributes(child, [], '全局针迹元数据');
      const values = new Map();
      for (const setting of child.children) {
        if (setting.namespaceURI !== INKSTITCH || setting.children.length || setting.attributes.length
          || !['collapse_len_mm', 'min_stitch_len_mm'].includes(setting.localName) || values.has(setting.localName)) {
          throw new TypeError('仅接受唯一的 Ink/Stitch 零合并与零短针全局设置。');
        }
        values.set(setting.localName, setting.textContent.trim());
      }
      if (values.size !== 2 || values.get('collapse_len_mm') !== '0' || values.get('min_stitch_len_mm') !== '0') throw new TypeError('导入的全局针迹设置必须明确禁用短空移合并与短针过滤。');
      metadataFound = true;
      continue;
    }
    if (child.localName !== 'path' || child.children.length) throw new TypeError('仅接受根元素直属、无子元素的 path；不自动展开组、变换、样式、链接或资源。');
    requireAttributes(child, ['id', 'd', 'fill', 'stroke', 'stroke-width', INKSTITCH + '|stroke_method', INKSTITCH + '|ties', INKSTITCH + '|force_lock_stitches'], '路径');
    const id = child.id;
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(id) || ids.has(id)) throw new TypeError('每块必须有唯一、简单的 XML ID。');
    ids.add(id);
    if (child.getAttribute('fill') !== 'none' || child.getAttributeNS(INKSTITCH, 'stroke_method') !== 'manual_stitch') throw new TypeError('每块必须明确 fill=none 且 inkstitch:stroke_method=manual_stitch。');
    if ((child.hasAttributeNS(INKSTITCH, 'ties') && child.getAttributeNS(INKSTITCH, 'ties') !== '3') || (child.hasAttributeNS(INKSTITCH, 'force_lock_stitches') && child.getAttributeNS(INKSTITCH, 'force_lock_stitches') !== 'false')) throw new TypeError('手工针迹块只接受 ties=3 与 force_lock_stitches=false。');
    const stroke = (child.getAttribute('stroke') ?? '').toLowerCase();
    if (!/^#[a-f0-9]{6}$/.test(stroke) || (color && stroke !== color)) throw new TypeError('只接受同一 #RRGGBB 颜色批次，不跨色优化。');
    color = stroke;
    const strokeWidth = Number(child.getAttribute('stroke-width'));
    if (!child.hasAttribute('stroke-width') || !Number.isFinite(strokeWidth) || strokeWidth <= 0 || strokeWidth > 100) throw new TypeError('需要明确、正的数值 stroke-width。');
    if (commonStrokeWidth !== null && strokeWidth !== commonStrokeWidth) throw new TypeError('每块必须有相同的针迹线宽，重排不能改变 SVG 覆盖效果。');
    commonStrokeWidth = strokeWidth;
    const sourceD = child.getAttribute('d');
    const points = physicalPoints(parseManualPath(sourceD), dimensions);
    blocks.push({ id, points, entry: [...points[0]], exit: [...points.at(-1)], sourceD, attributes: [...child.attributes].map(attribute => ({ namespace: attribute.namespaceURI, name: attribute.name, value: attribute.value })) });
  }
  if (!blocks.length || blocks.length > 16) throw new RangeError('本作每次处理 1–16 个固定针迹块。');
  return { format: 'everone-jumpweave', version: 1, svgText: text, ...dimensions, color, strokeWidth: commonStrokeWidth, blocks };
}

export function reorderStitchSvg(model, order) {
  const verified = parseStitchSvg(model.svgText);
  if (!Array.isArray(order) || order.length !== verified.blocks.length || new Set(order).size !== order.length || order.some(id => !verified.blocks.some(block => block.id === id))) throw new TypeError('导出顺序必须恰好包含全部针迹块。');
  const document = new DOMParser().parseFromString(model.svgText, 'image/svg+xml');
  const root = document.documentElement;
  const elements = new Map([...root.children].filter(child => child.localName === 'path').map(child => [child.id, child]));
  for (const path of elements.values()) {
    path.setAttributeNS(INKSTITCH, 'inkstitch:ties', '3');
    path.setAttributeNS(INKSTITCH, 'inkstitch:force_lock_stitches', 'false');
  }
  let metadata = [...root.children].find(child => child.localName === 'metadata');
  if (!metadata) {
    metadata = document.createElementNS(SVG, 'metadata');
    const firstPath = [...root.children].find(child => child.localName === 'path');
    root.insertBefore(metadata, firstPath);
  }
  metadata.replaceChildren();
  metadata.append(document.createElementNS(INKSTITCH, 'inkstitch:collapse_len_mm'));
  metadata.lastElementChild.textContent = '0';
  metadata.append(document.createElementNS(INKSTITCH, 'inkstitch:min_stitch_len_mm'));
  metadata.lastElementChild.textContent = '0';
  for (const id of order) root.append(elements.get(id));
  return new XMLSerializer().serializeToString(document) + '\n';
}

export function makeDemoSvg() {
  const centres = [[16, 14], [78, 50], [18, 49], [76, 13], [47, 32], [18, 31], [76, 32], [47, 13], [47, 50], [32, 22], [62, 42], [62, 22]];
  const paths = centres.map(([east, south], index) => '<path id="cross-' + String(index + 1).padStart(2, '0') + '" fill="none" stroke="#214b61" stroke-width="0.3" inkstitch:stroke_method="manual_stitch" d="M' + (east - 2) + ' ' + (south - 2) + ' L' + (east + 2) + ' ' + (south + 2) + ' L' + east + ' ' + south + ' L' + (east - 2) + ' ' + (south + 2) + ' L' + (east + 2) + ' ' + (south - 2) + '"/>');
  const fixed = paths.map(path => path.replace('/>', ' inkstitch:ties="3" inkstitch:force_lock_stitches="false"/>'));
  return '<svg xmlns="' + SVG + '" xmlns:inkstitch="' + INKSTITCH + '" width="94mm" height="64mm" viewBox="0 0 94 64"><title>Jumpweave — original manual-stitch demonstration</title><desc>Twelve fixed, same-colour open stitch paths. No machine-file or material validation.</desc><metadata><inkstitch:collapse_len_mm>0</inkstitch:collapse_len_mm><inkstitch:min_stitch_len_mm>0</inkstitch:min_stitch_len_mm></metadata>\n' + fixed.join('\n') + '\n</svg>\n';
}
