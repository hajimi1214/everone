import assert from 'node:assert/strict';
import test from 'node:test';
import { renderNoiseRegion } from '../public/probeledger/noise-view.mjs';

class Element {
  constructor(document, tagName) {
    this.ownerDocument = document;
    this.tagName = tagName;
    this.attributes = {};
    this.children = [];
    this.textContent = '';
  }

  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
}

function svgElement() {
  const document = { createElementNS(_namespace, name) { return new Element(document, name); } };
  return document.createElementNS('', 'svg');
}

function scalar(numerator, denominator = 1n) {
  return { value: Number(numerator) / Number(denominator), exact: { numerator: String(numerator), denominator: String(denominator) } };
}

function fixture() {
  const coordinate = value => scalar(BigInt(value), 4n);
  return {
    status: 'ready',
    firstCandidate: { exactError: coordinate(1).exact },
    secondCandidate: { exactError: coordinate(1).exact },
    noiseRegion: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([first, second]) => ({ first: coordinate(first), second: coordinate(second) })),
    worldMin: { readingNoises: [coordinate(-1), coordinate(-1)] },
    worldMax: { readingNoises: [coordinate(1), coordinate(1)] }
  };
}

function descendants(element) {
  return [element, ...element.children.flatMap(descendants)];
}

function domain(svg) {
  return descendants(svg).find(element => element.attributes['data-noise-domain']);
}

test('noise view distinguishes single-world N, marginal bounds and two witness markers', () => {
  const svg = svgElement();
  renderNoiseRegion(svg, fixture());
  assert.equal(svg.attributes.viewBox, '0 0 480 360');
  assert.match(svg.attributes['aria-label'], /单世界联合噪声域 N/);
  assert.match(descendants(svg).find(element => element.tagName === 'title').textContent, /不是两世界差分域 2N/);
  assert.equal(domain(svg).tagName, 'polygon');
  assert.equal(domain(svg).attributes.points, '86,284 336,284 336,34 86,34');
  assert.equal(descendants(svg).filter(element => element.attributes['data-marginal-box']).length, 1);
  assert.deepEqual(descendants(svg).filter(element => element.attributes['data-world']).map(element => element.attributes['data-world']), ['min', 'max']);
});

test('noise view preserves hexagon, line and point shapes and clears previous data', () => {
  const svg = svgElement();
  const pair = fixture();
  pair.noiseRegion = [[-2, 0], [0, -2], [2, -2], [2, 0], [0, 2], [-2, 2]]
    .map(([first, second]) => ({ first: scalar(BigInt(first), 8n), second: scalar(BigInt(second), 8n) }));
  renderNoiseRegion(svg, pair);
  assert.equal(domain(svg).attributes.points.split(' ').length, 6);
  pair.noiseRegion = [{ first: scalar(-1n, 4n), second: scalar(1n, 4n) }, { first: scalar(1n, 4n), second: scalar(-1n, 4n) }];
  renderNoiseRegion(svg, pair);
  assert.equal(domain(svg).tagName, 'polyline');
  assert.equal(domain(svg).attributes.points, '86,34 336,284');
  const zero = scalar(0n);
  pair.noiseRegion = [{ first: zero, second: zero }];
  pair.firstCandidate.exactError = zero.exact;
  pair.secondCandidate.exactError = zero.exact;
  pair.worldMin.readingNoises = [zero, zero];
  pair.worldMax.readingNoises = [zero, zero];
  renderNoiseRegion(svg, pair);
  assert.equal(descendants(svg).filter(element => element.attributes['data-degenerate-point']).length, 1);
  assert.match(descendants(svg).map(element => element.textContent).join(' '), /零半宽/);
  renderNoiseRegion(svg, null);
  assert.equal(domain(svg), undefined);
  assert.equal(descendants(svg).filter(element => element.attributes['data-world']).length, 0);
});

test('axis normalization uses exact ratios even when numeric values underflow', () => {
  const regular = fixture();
  const tiny = fixture();
  const denominator = 10n ** 400n;
  const scaled = numerator => ({ value: 0, exact: { numerator: String(numerator), denominator: String(4n * denominator) } });
  tiny.firstCandidate.exactError = scaled(1n).exact;
  tiny.secondCandidate.exactError = scaled(1n).exact;
  tiny.noiseRegion = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([first, second]) => ({ first: scaled(BigInt(first)), second: scaled(BigInt(second)) }));
  tiny.worldMin.readingNoises = [scaled(-1n), scaled(-1n)];
  tiny.worldMax.readingNoises = [scaled(1n), scaled(1n)];
  const regularSvg = svgElement();
  const tinySvg = svgElement();
  renderNoiseRegion(regularSvg, regular);
  renderNoiseRegion(tinySvg, tiny);
  assert.equal(domain(tinySvg).attributes.points, domain(regularSvg).attributes.points);
  assert.doesNotMatch(JSON.stringify(descendants(tinySvg).map(element => element.attributes)), /NaN|Infinity/);
});
