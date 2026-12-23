import assert from 'node:assert/strict';
import test from 'node:test';
import { createImprint } from '../public/hysterprint/engine.mjs';
import { capturePrint, decodeSession, encodePrint, encodeSession, printMarkup, replayDrives } from '../public/hysterprint/session.mjs';

test('a saved path reproduces the exact imprint and visual settings', () => {
  const imprint = replayDrives([0.88, -0.5, 0.56, -0.2, 0.3, -0.2]);
  const source = { imprint, palette: 'indigo', layout: 'scatter' };
  const encoded = encodeSession(source);
  const restored = decodeSession(encoded);
  assert.deepEqual(restored, source);
  restored.imprint.cells[0].state = 1 - imprint.cells[0].state;
  assert.notEqual(restored.imprint.cells[0].state, imprint.cells[0].state);
  assert.equal(imprint.history.length, 6);
  assert.equal(restored.imprint.history.length, 6);
});

test('the fixed scatter has one unique slot per relay and no hidden state change', () => {
  for (const resolution of [4, 17, 32, 64]) {
    const imprint = createImprint({ resolution });
    const copy = structuredClone(imprint);
    const marks = printMarkup(imprint).match(/<rect x="[^"]+" y="[^"]+"/g);
    assert.equal(marks.length, resolution * (resolution + 1) / 2);
    assert.equal(new Set(marks).size, marks.length);
    assert.deepEqual(imprint, copy);
  }
});

test('a pinned print preserves both its state and its original ink and layout', () => {
  const source = { imprint: replayDrives([0.75, -0.5]), palette: 'indigo', layout: 'threshold' };
  const pinned = capturePrint(source);
  const before = printMarkup(pinned.imprint, pinned);
  source.palette = 'copper'; source.layout = 'scatter';
  source.imprint.cells[0].state = 1 - source.imprint.cells[0].state;
  assert.equal(pinned.palette, 'indigo');
  assert.equal(pinned.layout, 'threshold');
  assert.equal(printMarkup(pinned.imprint, pinned), before);
  assert.notEqual(printMarkup(source.imprint, source), before);
});

test('standalone SVG contains fixed vectors and a replayable, inert metadata session', () => {
  const imprint = replayDrives([0.8, -0.4, 0.4]);
  const svg = encodePrint(imprint, { palette: 'copper', layout: 'threshold' });
  assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.match(svg, /<metadata>.*everone-hysterprint/s);
  assert.doesNotMatch(svg, /<script|<image|href=|<foreignObject|onload=/);
  const metadata = svg.split('<metadata>')[1].split('</metadata>')[0]
    .replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
  assert.deepEqual(decodeSession(metadata).imprint, imprint);
});

test('invalid sessions, impossible current cells and exhausted path budgets do not silently become a new work', () => {
  const initial = createImprint();
  const before = JSON.stringify(initial);
  const altered = structuredClone(initial); altered.cells[0].state = 1;
  assert.throws(() => encodeSession({ imprint: altered }));
  for (const source of ['{', '{}', JSON.stringify({ kind: 'everone-hysterprint', version: 2 }),
    JSON.stringify({ kind: 'everone-hysterprint', version: 1, drives: [3], palette: 'carbon', layout: 'scatter' }),
    JSON.stringify({ kind: 'everone-hysterprint', version: 1, drives: [], palette: '<script>', layout: 'scatter' })]) {
    assert.throws(() => decodeSession(source));
  }
  assert.throws(() => replayDrives(Array(1025).fill(0)));
  assert.equal(JSON.stringify(initial), before);
});
