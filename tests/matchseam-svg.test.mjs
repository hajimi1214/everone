import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test, {after, before} from 'node:test';
import {analyzeProject, SAMPLE} from '../public/matchseam/engine.mjs';
import {MAX_SVG_BYTES, parseSvgPieces} from '../public/matchseam/svg-import.mjs';

const svgNamespace = 'http://www.w3.org/2000/svg';
const originalParser = globalThis.DOMParser;

function decodeXml(value) {
  return value.replace(/&([^;]*);/g, (_, entity) => {
    const named = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
    if (Object.hasOwn(named, entity)) return named[entity];
    if (/^#x[0-9a-f]+$/i.test(entity)) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (/^#[0-9]+$/.test(entity)) return String.fromCodePoint(Number(entity.slice(1)));
    throw new Error('Unsupported XML entity in test fixture');
  });
}

class TestDomParser {
  parseFromString(source, type) {
    assert.equal(type, 'image/svg+xml');
    const document = {nodeType: 9, childNodes: [], documentElement: null};
    const stack = [document];
    const elements = [];
    try {
      const fragments = source.match(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:(?:"[^"]*"|'[^']*'|[^'"<>])*)>|[^<]+/g) ?? [];
      if (fragments.join('') !== source) throw new Error('Malformed XML');
      for (const fragment of fragments) {
        const parent = stack.at(-1);
        if (fragment.startsWith('<!--')) {
          parent.childNodes.push({nodeType: 8, nodeValue: fragment.slice(4, -3)});
        } else if (fragment.startsWith('<![CDATA[')) {
          parent.childNodes.push({nodeType: 4, nodeValue: fragment.slice(9, -3)});
        } else if (fragment.startsWith('<?')) {
          if (!/^<\?xml[ \t\r\n]/.test(fragment)) parent.childNodes.push({nodeType: 7, nodeValue: fragment});
        } else if (fragment.startsWith('</')) {
          const name = /^<\/([^ \t\r\n>]+)[ \t\r\n]*>$/.exec(fragment)?.[1];
          if (stack.length === 1 || name !== parent.nodeName) throw new Error('Mismatched closing tag');
          stack.pop();
        } else if (fragment.startsWith('<')) {
          const match = /^<([a-zA-Z_][a-zA-Z0-9_.:-]*)([\s\S]*?)(\/?)>$/.exec(fragment);
          if (!match) throw new Error('Malformed opening tag');
          const [, name, rawAttributes, selfClosing] = match;
          const attributes = [];
          let cursor = 0;
          for (const attribute of rawAttributes.matchAll(/([a-zA-Z_][a-zA-Z0-9_.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/g)) {
            if (!/^[ \t\r\n]+$/.test(rawAttributes.slice(cursor, attribute.index))) throw new Error('Malformed attribute gap');
            if (attributes.some(item => item.name === attribute[1])) throw new Error('Duplicate XML attribute');
            attributes.push({name: attribute[1], value: decodeXml(attribute[2] ?? attribute[3]),
              prefix: attribute[1].includes(':') ? attribute[1].split(':')[0] : null, namespaceURI: null});
            cursor = attribute.index + attribute[0].length;
          }
          if (!/^[ \t\r\n]*$/.test(rawAttributes.slice(cursor))) throw new Error('Malformed attribute');
          const namespace = attributes.find(attribute => attribute.name === 'xmlns')?.value ?? parent.namespaceURI ?? null;
          const node = {nodeType: 1, nodeName: name, localName: name.split(':').at(-1),
            prefix: name.includes(':') ? name.split(':')[0] : null, namespaceURI: namespace,
            attributes, childNodes: [],
            hasAttribute(attributeName) { return attributes.some(attribute => attribute.name === attributeName); },
            getAttribute(attributeName) { return attributes.find(attribute => attribute.name === attributeName)?.value ?? null; }};
          parent.childNodes.push(node);
          elements.push(node);
          if (parent === document) {
            if (document.documentElement) throw new Error('Multiple roots');
            document.documentElement = node;
          }
          if (!selfClosing) stack.push(node);
        } else {
          parent.childNodes.push({nodeType: 3, nodeValue: decodeXml(fragment)});
        }
      }
      if (stack.length !== 1 || !document.documentElement) throw new Error('Incomplete document');
      document.getElementsByTagName = name => elements.filter(node => node.nodeName === name);
      return document;
    } catch {
      return {documentElement: null, childNodes: [], getElementsByTagName: name => name === 'parsererror' ? [{}] : []};
    }
  }
}

before(() => { globalThis.DOMParser = TestDomParser; });
after(() => {
  if (originalParser === undefined) delete globalThis.DOMParser;
  else globalThis.DOMParser = originalParser;
});

const rectangle = '<polygon points="10,10 90.5,10 90.5,40 10,40" />';
const otherRectangle = '<polygon points="110,10 190.5,10 190.5,40 110,40" />';
const fixture = readFileSync(new URL('../public/matchseam/two-pieces.svg', import.meta.url), 'utf8');
const svg = (body = rectangle + otherRectangle, root = '') => '<svg xmlns="' + svgNamespace
  + '" width="200mm" height="100mm" viewBox="0 0 200 100" ' + root + '>' + body + '</svg>';
const polygon = points => '<polygon points="' + points + '" />';
const path = data => '<path d="' + data + '" />';

test('the decimal-mm sample preserves both 80.5 mm seams and yields a ready paired layout', () => {
  const parsed = parseSvgPieces(fixture);
  assert.deepEqual(parsed.pieces, [
    {edge: 0, points: [[0, 0], [80.5, 0], [80.5, 32.5], [58.5, 32.5], [58.5, 6.5], [49, 6.5], [49, 32.5], [0, 32.5]]},
    {edge: 0, points: [[80.5, 0], [0, 0], [0, 28.5], [19.25, 28.5], [19.25, 6.5], [28.75, 6.5], [28.75, 28.5], [80.5, 28.5]]},
  ]);
  assert.deepEqual(parsed.mapping, {physicalScale: 1, viewBoxOrigin: [0, 0],
    translation: [[-9.25, -12.5], [-108.75, -16.25]], centerlineOnly: true});
  const result = analyzeProject({...SAMPLE, pieces: parsed.pieces});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.lengths, [80.5, 80.5]);
  for (const mark of result.marks) for (const check of mark.checks) assert.equal(check.reason, null);
});

test('physical viewBox conversion handles a nonzero origin without letterboxing or resizing pieces', () => {
  const source = '<svg width="200mm" height="100mm" viewBox="10 -5 100 50">'
    + polygon('10,-5 50.25,-5 50.25,10 10,10') + polygon('60,0 100.25,0 100.25,15 60,15') + '</svg>';
  const parsed = parseSvgPieces(source);
  assert.deepEqual(parsed.pieces.map(piece => piece.points), [
    [[0, 0], [80.5, 0], [80.5, 30], [0, 30]], [[0, 0], [80.5, 0], [80.5, 30], [0, 30]],
  ]);
  assert.deepEqual(parsed.mapping, {physicalScale: 2, viewBoxOrigin: [10, -5],
    translation: [[0, 0], [-100, -10]], centerlineOnly: true});
});

test('nested transforms use SVG list order and preserve shear, reflection and physical decimals', () => {
  const triangle = polygon('0,0 10,0 0,12');
  const source = svg('<g transform="translate(7.25,11.125) scale(2 .5)"><g transform="matrix(1 .25 .5 1 3 4)">'
    + triangle + '</g></g><g transform="translate(80 10) scale(-1 1)">' + triangle + '</g>');
  const parsed = parseSvgPieces(source);
  assert.deepEqual(parsed.pieces, [
    {edge: 0, points: [[0, 0], [20, 1.25], [12, 6]]},
    {edge: 0, points: [[10, 0], [0, 0], [10, 12]]},
  ]);
  assert.deepEqual(parsed.mapping.translation, [[-13.25, -13.125], [-70, -10]]);
});

test('absolute and relative M/L/H/V/Z support implicit lines, repeated operands and compact numbers', () => {
  const data = [
    'M.125 .25 10.625 .25 H15.125 V20.25 h-15 v-20z',
    'm.125 .25 10.5 0 l4.5 0 v20 h-15z',
    'M.125.25L10.625.25 15.125.25V20.25H.125Z',
    'M 1.25e-1 2.5e-1 L 10.625 .25 15.125 .25 15.125 20.25 .125 20.25 Z',
  ];
  for (const drawing of data) {
    const parsed = parseSvgPieces(svg(path(drawing) + otherRectangle));
    assert.deepEqual(parsed.pieces[0].points, [[0, 0], [10.5, 0], [15, 0], [15, 20], [0, 20]], drawing);
  }
});

test('explicit duplicate closure is removed once without discarding other duplicate vertices', () => {
  for (const shape of [polygon('10,10 90.5,10 90.5,40 10,40 10,10'), path('M10 10H90.5V40H10V10Z')]) {
    assert.deepEqual(parseSvgPieces(svg(shape + otherRectangle)).pieces[0].points, [[0, 0], [80.5, 0], [80.5, 30], [0, 30]]);
  }
  for (const points of ['0,0 10,0 10,0 10,10 0,10', '0,0 10,0 10,10 0,10 0,0 0,0']) {
    assert.throws(() => parseSvgPieces(svg(polygon(points) + otherRectangle)));
  }
});

test('rational viewBox scales, decimal transforms and sub-grid placement normalize exactly', () => {
  const thirdScale = '<svg width="1mm" height="1mm" viewBox="0 0 3 3">'
    + polygon('0,0 3,0 3,3 0,3').repeat(2) + '</svg>';
  assert.deepEqual(parseSvgPieces(thirdScale).pieces[0].points, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const tenthScale = '<svg width=".3mm" height=".3mm" viewBox="0 0 3 3">'
    + polygon('1,1 2,1 2,2 1,2').repeat(2) + '</svg>';
  assert.deepEqual(parseSvgPieces(tenthScale).pieces[0].points, [[0, 0], [.1, 0], [.1, .1], [0, .1]]);
  const subgrid = svg('<g transform="translate(.0001 .0001)">' + rectangle + otherRectangle + '</g>');
  assert.deepEqual(parseSvgPieces(subgrid).pieces, parseSvgPieces(svg()).pieces);
  const scaled = svg('<g transform="translate(2 2) scale(.1)">' + polygon('0,0 1,0 1,1 0,1').repeat(2) + '</g>');
  assert.deepEqual(parseSvgPieces(scaled).pieces[0].points, [[0, 0], [.1, 0], [.1, .1], [0, .1]]);
});

test('off-lattice values are rejected even when a floating-point conversion would hide them', () => {
  for (const width of ['10.0001', '10.0000000000000001', '10.0009999999999999']) {
    assert.throws(() => parseSvgPieces(svg(polygon('0,0 ' + width + ',0 ' + width + ',10 0,10') + otherRectangle)), /0.001 mm/);
  }
  assert.throws(() => parseSvgPieces(svg('<g transform="scale(.0001)">' + rectangle + otherRectangle + '</g>')), /0.001 mm/);
  const exact = parseSvgPieces(svg(polygon('0,0 10.001,0 10.001,10.002 0,10.002') + otherRectangle));
  assert.deepEqual(exact.pieces[0].points, [[0, 0], [10.001, 0], [10.001, 10.002], [0, 10.002]]);
});

test('root physical size and aspect-ratio rules reject all ambiguous viewport mappings', () => {
  for (const width of ['', '200', '200px', '100%', '0mm', '-200mm', 'NaNmm', 'Infinitymm', 'calc(100mm * 2)']) {
    assert.throws(() => parseSvgPieces(svg().replace('width="200mm"', 'width="' + width + '"')), width);
  }
  for (const box of ['', '0 0 200', '0 0 0 100', '0 0 -200 100', '0 0 200 100 10']) {
    assert.throws(() => parseSvgPieces(svg().replace('viewBox="0 0 200 100"', 'viewBox="' + box + '"')), box);
  }
  assert.throws(() => parseSvgPieces(svg().replace('height="100mm"', '')), /height/);
  assert.throws(() => parseSvgPieces(svg().replace('viewBox="0 0 200 100"', '')), /viewBox/);
  for (const aspect of ['', 'preserveAspectRatio="none"', 'preserveAspectRatio="xMidYMid meet"']) {
    assert.throws(() => parseSvgPieces(svg(undefined, aspect).replace('height="100mm"', 'height="110mm"')), /等比例/);
  }
  assert.throws(() => parseSvgPieces(svg().replace('200mm', '200.0000000000000001mm')), /等比例/);
  for (const aspect of ['slice', 'xMidYMid slice', 'defer xMidYMid meet', 'inherit', 'xMiddleYMiddle']) {
    assert.throws(() => parseSvgPieces(svg(undefined, 'preserveAspectRatio="' + aspect + '"')), /preserveAspectRatio/);
  }
  for (const aspect of ['none', 'xMinYMax', 'xMidYMid meet']) {
    assert.equal(parseSvgPieces(svg(undefined, 'preserveAspectRatio="' + aspect + '"')).mapping.physicalScale, 1);
  }
});

test('all transformed source vertices must fit the original viewBox before normalization', () => {
  for (const points of ['-.001,0 10,0 10,10 0,10', '0,-.001 10,0 10,10 0,10',
    '190,0 200.001,0 200.001,10 190,10', '0,90 10,90 10,100.001 0,100.001']) {
    assert.throws(() => parseSvgPieces(svg(polygon(points) + otherRectangle)), /viewBox/);
  }
  assert.throws(() => parseSvgPieces(svg('<g transform="translate(-11)">' + rectangle + otherRectangle + '</g>')), /viewBox/);
  assert.throws(() => parseSvgPieces(svg('<g transform="scale(2)">' + rectangle + otherRectangle + '</g>')), /viewBox/);
  const touching = svg(polygon('0,0 190,0 190,100 0,100').repeat(2));
  assert.deepEqual(parseSvgPieces(touching).pieces[0].points, [[0, 0], [190, 0], [190, 100], [0, 100]]);
});

test('only one explicitly closed straight-line subpath is accepted for each path', () => {
  const malformed = ['M0 0L10 0L10 10', 'L0 0L10 0L10 10Z', 'M0 0L10Z', 'M0 0Z', 'M0 0L10 0L10 10Z M1 1L2 1L2 2Z',
    'M0 0L10 0M10 10L0 10Z', 'M0 0L10 0L10 10Z 2', 'M0 0L10 0L10 10ZZ', 'M0 0L10 0L10 10,Z',
    'M,0 0L10 0L10 10Z', 'M0,,0L10 0L10 10Z', 'M0 0L10 0L10 10,', 'M0 0L10 0L10 10R0 10Z'];
  for (const command of ['C1 1 2 2 3 3', 'c1 1 2 2 3 3', 'Q1 1 2 2', 'A1 1 0 0 1 2 2', 'S1 1 2 2', 'T1 1']) {
    malformed.push('M0 0L10 0L10 10' + command + 'Z');
  }
  for (const drawing of malformed) assert.throws(() => parseSvgPieces(svg(path(drawing) + otherRectangle)), drawing);
});

test('geometry remains exactly two simple polygons rather than a partial or silently repaired import', () => {
  for (const body of ['', rectangle, rectangle.repeat(3), path('M0 0L10 10L0 10L10 0Z') + otherRectangle,
    polygon('0,0 10,0 20,0') + otherRectangle, polygon('0,0 10,0 5,0 10,10 0,10') + otherRectangle]) {
    assert.throws(() => parseSvgPieces(svg(body)));
  }
  assert.throws(() => parseSvgPieces(svg(polygon('0,0 190.001,0 190.001,50 0,50').repeat(2))), /190 mm/);
  const manyPoints = Array.from({length: 21}, (_, index) => index + ',' + (index % 2)).join(' ');
  assert.throws(() => parseSvgPieces(svg(polygon(manyPoints) + otherRectangle)), /20 个顶点/);
});

test('unsupported transforms and singular matrices reject the entire document', () => {
  for (const value of ['', 'rotate(0)', 'skewX(1)', 'skewY(1)', 'translate(1 2 3)', 'translate()', 'translate(1,)','scale(0)',
    'scale(1 0)', 'matrix(1 2 2 4 0 0)', 'matrix(1 0 0 1 0)', 'scale(NaN)', 'scale(Infinity)', 'scale(1e309)',
    'translate(1),', ',translate(1)', 'translate(1),,scale(1)', 'translate(1)scale(1)', 'translate(1) garbage']) {
    assert.throws(() => parseSvgPieces(svg('<g transform="' + value + '">' + rectangle + otherRectangle + '</g>')), value);
  }
  assert.throws(() => parseSvgPieces(svg(rectangle + otherRectangle, 'transform="translate(0)"')), /transform/);
  assert.throws(() => parseSvgPieces(svg(rectangle.replace('<polygon', '<polygon transform="translate(0)"') + otherRectangle)), /transform/);
});

test('visibility, CSS, classes, references and unknown geometry semantics are never ignored', () => {
  for (const attribute of ['opacity="0"', 'opacity="1"', 'display="none"', 'visibility="visible"', 'class=""',
    'style="fill:#000"', 'clip-path="url(#clip)"', 'filter="none"', 'mask="none"', 'fill-opacity="1"',
    'stroke-opacity="1"', 'stroke-dasharray="1 1"', 'fill-rule="evenodd"', 'onload="alert(1)"',
    'href="https://example.com/shape.svg"', 'xlink:href="#shape"', 'xml:base="https://example.com/"']) {
    for (const source of [svg(rectangle.replace('<polygon', '<polygon ' + attribute) + otherRectangle),
      svg('<g ' + attribute + '>' + rectangle + otherRectangle + '</g>'), svg(undefined, attribute)]) {
      assert.throws(() => parseSvgPieces(source), attribute);
    }
  }
  for (const kind of ['rect', 'circle', 'ellipse', 'line', 'polyline', 'text', 'defs', 'style', 'clipPath', 'mask', 'filter',
    'use', 'script', 'image', 'foreignObject', 'animate', 'svg']) {
    assert.throws(() => parseSvgPieces(svg(rectangle + otherRectangle + '<' + kind + ' />')), kind);
  }
  for (const color of ['transparent', '#0000', '#00000000', 'url(#paint)', 'var(--paint)', 'currentColor', 'inherit', 'rgb(0 0 0 / 0)']) {
    assert.throws(() => parseSvgPieces(svg(rectangle.replace('<polygon', '<polygon fill="' + color + '"') + otherRectangle)), color);
  }
  assert.throws(() => parseSvgPieces(svg('<g fill="none">' + rectangle + otherRectangle + '</g>')), /隐藏轮廓/);
  assert.throws(() => parseSvgPieces(svg('<g fill="none" stroke="black" stroke-width="0">' + rectangle + otherRectangle + '</g>')), /隐藏轮廓/);
});

test('pure colors and stroke widths do not replace path centerlines with stroke boundaries', () => {
  const expected = parseSvgPieces(svg()).pieces;
  for (const paint of ['fill="#abc" stroke="#123456" stroke-width="12mm"', 'fill="none" stroke="black" stroke-width="100"',
    'fill="red" stroke="none"', 'fill="none" stroke="teal"']) {
    const parsed = parseSvgPieces(svg('<g ' + paint + '>' + rectangle + otherRectangle + '</g>'));
    assert.deepEqual(parsed.pieces, expected);
    assert.equal(parsed.mapping.centerlineOnly, true);
  }
  assert.throws(() => parseSvgPieces(svg(rectangle + otherRectangle, 'stroke-width="-1"')), /stroke-width/);
});

test('title and desc accept inert text but cannot conceal nested elements or active attributes', () => {
  const descriptions = '<title>纸样 &amp; 两片</title><desc><![CDATA[只取中心线 <不是孔径>]]></desc>';
  const shapes = rectangle.replace('/>', '><title>第一片</title></polygon>') + otherRectangle;
  assert.deepEqual(parseSvgPieces(svg(descriptions + shapes)).pieces, parseSvgPieces(svg()).pieces);
  for (const wrapper of ['title', 'desc']) {
    for (const nested of ['<script />', '<g />', '<title>嵌套</title>', '<path d="M0 0L1 0L1 1Z" />']) {
      assert.throws(() => parseSvgPieces(svg('<' + wrapper + '>' + nested + '</' + wrapper + '>' + rectangle + otherRectangle)));
    }
    assert.throws(() => parseSvgPieces(svg('<' + wrapper + ' onload="alert(1)">文字</' + wrapper + '>' + rectangle + otherRectangle)));
  }
});

test('malformed XML, namespace switches, declarations and processing instructions are rejected', () => {
  for (const source of ['not svg', '<svg>', svg() + svg(), svg().replace('</svg>', '</g>'),
    svg().replace('<svg ', '<svg xmlns="other" '), svg().replace(svgNamespace, 'https://example.com/svg'),
    svg().replace('width="200mm"', 'width="200mm" width="200mm"'),
    svg('<g xmlns="https://example.com/ns">' + rectangle + otherRectangle + '</g>'),
    svg().replace('<svg ', '<s:svg xmlns:s="' + svgNamespace + '" ').replace('</svg>', '</s:svg>'),
    '<?xml-stylesheet href="https://example.com/style.css"?>' + svg(),
    '<!DOCTYPE svg [<!ENTITY size "200mm">]>' + svg(),
    svg().replace('200mm', '&missing;')]) {
    assert.throws(() => parseSvgPieces(source), source.slice(0, 90));
  }
  assert.deepEqual(parseSvgPieces('<?xml version="1.0" encoding="UTF-8"?>' + svg()).pieces, parseSvgPieces(svg()).pieces);
  assert.deepEqual(parseSvgPieces(svg('<!-- inert -->' + rectangle + otherRectangle)).pieces, parseSvgPieces(svg()).pieces);
});

test('source, token, node and nesting budgets fail explicitly without truncating pieces', () => {
  assert.equal(MAX_SVG_BYTES, 200000);
  assert.throws(() => parseSvgPieces(null), /文本/);
  assert.throws(() => parseSvgPieces(svg('<!--' + '纸'.repeat(70000) + '-->' + rectangle + otherRectangle)), /200 KB/);
  assert.throws(() => parseSvgPieces(svg(polygon('0,0 ' + '1'.repeat(49) + ',0 0,1') + otherRectangle)), /48 字符/);
  assert.throws(() => parseSvgPieces(svg(polygon('0,0 1e-25,0 0,1') + otherRectangle)), /指数/);
  assert.throws(() => parseSvgPieces(svg(polygon('0,0 '.repeat(130)) + otherRectangle)), /token/);
  assert.throws(() => parseSvgPieces(svg('<g>'.repeat(17) + rectangle + otherRectangle + '</g>'.repeat(17))), /嵌套/);
  assert.throws(() => parseSvgPieces(svg('<!-- -->'.repeat(257) + rectangle + otherRectangle)), /256 个节点/);
  assert.throws(() => parseSvgPieces(svg('<g transform="' + 'translate(0) '.repeat(65) + '">' + rectangle + otherRectangle + '</g>')), /64 次/);
});

test('imported pieces and mapping are detached, and failures never mutate the sample project', () => {
  const before = JSON.stringify(SAMPLE);
  const parsed = parseSvgPieces(fixture);
  parsed.pieces[0].points[0][0] = 123;
  parsed.mapping.translation[0][0] = 456;
  assert.equal(parseSvgPieces(fixture).pieces[0].points[0][0], 0);
  assert.equal(parseSvgPieces(fixture).mapping.translation[0][0], -9.25);
  assert.throws(() => parseSvgPieces(svg(rectangle + '<path d="M0 0C0 0 1 1 2 2Z" />')));
  assert.equal(JSON.stringify(SAMPLE), before);
});
