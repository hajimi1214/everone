import assert from 'node:assert/strict';
import test from 'node:test';
import {createTextWeaveDraft, parseTextWeaveStructure} from '../public/floatkeeper/text-to-weave.mjs';

function fakeCanvasFactory() {
  const canvas = {width: 0, height: 0};
  const context = {font: '8px sans-serif', fillStyle: '#000000'};
  const fontSize = () => Number(context.font.match(/^(\d+)px/u)?.[1] ?? 8);
  function pixel(image, x, y, value) {
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
    const offset = (y * canvas.width + x) * 4;
    image[offset] = value; image[offset + 1] = value; image[offset + 2] = value; image[offset + 3] = 255;
  }
  context.measureText = text => ({width: Array.from(text).length * fontSize() / 2});
  context.fillRect = (left, top, width, height) => {
    context.image ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
    const value = context.fillStyle === '#ffffff' ? 255 : 0;
    for (let row = Math.floor(top); row < Math.ceil(top + height); row += 1) {
      for (let column = Math.floor(left); column < Math.ceil(left + width); column += 1) pixel(context.image, column, row, value);
    }
  };
  context.fillText = (text, left, baseline) => {
    context.image ??= new Uint8ClampedArray(canvas.width * canvas.height * 4);
    const size = fontSize();
    const top = Math.floor(baseline - size / 2);
    for (let index = 0; index < Array.from(text).length; index += 1) {
      const start = Math.floor(left + index * size / 2);
      for (let row = top; row < top + size; row += 1) {
        for (let column = start; column < start + Math.ceil(size / 2); column += 1) pixel(context.image, column, row, 0);
      }
    }
  };
  context.getImageData = () => ({data: new Uint8ClampedArray(context.image ?? new Uint8ClampedArray(canvas.width * canvas.height * 4))});
  canvas.getContext = type => { assert.equal(type, '2d'); return context; };
  return () => canvas;
}

test('text layout wraps to the declared end count and overlays separate periodic draft structures', () => {
  const sourceStructure = {columns: 2, rows: 2, cells: Uint8Array.from([0, 1, 1, 0])};
  const draft = createTextWeaveDraft({text: 'AB CD', columns: 8, fontFamily: 'monospace', fontSize: 8,
    threshold: 128, fillStructure: sourceStructure, backgroundStructure: '0 0\n0 0'},
  {canvasFactory: fakeCanvasFactory()});
  assert.deepEqual(draft.lines, ['AB', 'CD']);
  assert.equal(draft.columns, 8);
  assert.equal(draft.rows, 20);
  assert.equal(draft.textMask.length, draft.columns * draft.rows);
  assert.equal(draft.textMask.some(value => value === 1), true);
  assert.equal(draft.cells.some(value => value === 1), true);
  assert.ok(draft.cells.every(value => value === 0 || value === 1));
  assert.notEqual(draft.cells, sourceStructure.cells);
  assert.equal(draft.renderedFontSize, 8);
});

test('long words wrap at grapheme boundaries, explicit newlines remain, and text does not exceed the draft cap', () => {
  const draft = createTextWeaveDraft({text: 'A界B\nCD', columns: 8, fontFamily: 'monospace', fontSize: 8,
    threshold: 128, fillStructure: '1', backgroundStructure: '0'}, {canvasFactory: fakeCanvasFactory()});
  assert.deepEqual(draft.lines, ['A界', 'B', 'CD']);
  assert.equal(draft.rows, 30);
  assert.equal(draft.columns, 8);
  assert.throws(() => createTextWeaveDraft({text: 'A'.repeat(1025), columns: 4, fontFamily: 'monospace', fontSize: 96,
    threshold: 128, fillStructure: '1', backgroundStructure: '0'}, {canvasFactory: fakeCanvasFactory()}), /1024 梭上限/u);
});

test('periodic structure text is a strict rectangular binary matrix', () => {
  const matrix = parseTextWeaveStructure('1, 0\n0 | 1');
  assert.deepEqual({columns: matrix.columns, rows: matrix.rows, cells: [...matrix.cells]},
    {columns: 2, rows: 2, cells: [1, 0, 0, 1]});
  assert.throws(() => parseTextWeaveStructure('1 0\n1'), /相同宽度/u);
  assert.throws(() => parseTextWeaveStructure('1 2'), /0\/1/u);
});

test('invalid inputs and font scopes fail before constructing a generated draft', () => {
  const create = options => createTextWeaveDraft(options, {canvasFactory: fakeCanvasFactory()});
  const base = {text: 'WEAVE', columns: 24, fontFamily: 'sans-serif', fontSize: 20, threshold: 128,
    fillStructure: '1 1\n0 1', backgroundStructure: '1 0\n0 1'};
  assert.throws(() => create({...base, columns: 3}), /4–1024/u);
  assert.throws(() => create({...base, fontFamily: 'remote-font'}), /本机/u);
  assert.throws(() => create({...base, text: '\u0000'}), /空白或控制符/u);
  assert.throws(() => create({...base, backgroundStructure: '1 0\n0'}), /相同宽度/u);
});
