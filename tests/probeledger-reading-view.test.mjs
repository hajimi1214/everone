import assert from 'node:assert/strict';
import test from 'node:test';
import { renderReadingRegion } from '../public/probeledger/reading-view.mjs';

class Element {
  constructor(document, name) { this.ownerDocument = document; this.name = name; this.attributes = {}; this.children = []; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
}

function svg() {
  const document = { createElementNS(_namespace, name) { return new Element(document, name); } };
  return document.createElementNS('', 'svg');
}

function scalar(value) { return { value, exact: { numerator: String(value), denominator: '1' } }; }
function point(first, second) { return { first: scalar(first), second: scalar(second) }; }
function all(element) { return [element, ...element.children.flatMap(all)]; }

test('reading view draws a future-readout hull independently from the noise domain', () => {
  const element = svg();
  renderReadingRegion(element, { readingRegion: [point(0, 1), point(1, 0), point(2, 1), point(1, 2)], commonReadings: [scalar(1), scalar(1)] });
  assert.equal(element.attributes.viewBox, '0 0 480 360');
  assert.match(element.attributes['aria-label'], /二维联合读数空间/);
  assert.equal(all(element).find(child => child.attributes['data-reading-domain']).name, 'polygon');
  assert.equal(all(element).filter(child => child.attributes['data-selected-reading']).length, 1);
});

test('reading view preserves line, point and impossible readings without implying compatibility', () => {
  const element = svg();
  renderReadingRegion(element, { readingRegion: [point(-1, -1), point(1, 1)] }, [scalar(3), scalar(3)]);
  assert.equal(all(element).find(child => child.attributes['data-reading-domain']).name, 'polyline');
  const marker = all(element).find(child => child.attributes['data-selected-reading']);
  assert.equal(marker.attributes.cx, '352');
  assert.equal(marker.attributes.cy, '56');
  renderReadingRegion(element, { readingRegion: [point(4, -2)] }, [scalar(4), scalar(-2)]);
  assert.equal(all(element).find(child => child.attributes['data-reading-domain']).name, 'polyline');
  assert.equal(all(element).filter(child => child.name === 'circle').length, 3);
});

test('reading view clears prior hulls and selected markers for an empty model', () => {
  const element = svg();
  renderReadingRegion(element, { readingRegion: [point(0, 0)], commonReadings: [scalar(0), scalar(0)] });
  renderReadingRegion(element, { readingRegion: [] });
  assert.equal(all(element).some(child => child.attributes['data-reading-domain']), false);
  assert.equal(all(element).some(child => child.attributes['data-selected-reading']), false);
});
