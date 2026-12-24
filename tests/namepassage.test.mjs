import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { analyzePassage, validatePassageInput } from '../public/namepassage/engine.mjs';

const page = await readFile(new URL('../public/namepassage/index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../public/namepassage/app.mjs', import.meta.url), 'utf8');

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function input(overrides = {}) {
  return { a: 'first', b: 'second', profile: 'mark-strip', repairMode: 'widen', ...overrides };
}

test('mark-strip exposes NFD and removes marks to a collision', () => {
  const result = analyzePassage(input({ a: 'gödel', b: 'godél' }));
  assert.equal(result.profile, 'mark-strip');
  assert.deepEqual(Object.keys(result), ['profile', 'original', 'codePoints', 'stages', 'collision', 'repair']);
  assert.deepEqual(result.original, { a: 'gödel', b: 'godél' });
  assert.deepEqual(result.stages.map(({ id }) => id), ['nfd', 'strip-marks']);
  assert.deepEqual(Object.keys(result.stages[0]), ['id', 'label', 'value', 'codePoints', 'removedCodePoints']);
  assert.deepEqual(result.stages[1].removedCodePoints.a.map(({ codePoint }) => codePoint), ['U+0308']);
  assert.deepEqual(result.stages[1].value, { a: 'godel', b: 'godel' });
  assert.deepEqual(result.collision, { sameAtStage: 'strip-marks', sameValue: 'godel' });
  result.repair.downstreamValue.a = 'changed';
  assert.equal(result.stages.at(-1).value.a, 'godel');
});

test('identical source values are not misreported as an intermediate collision', () => {
  const result = analyzePassage(input({ a: 'same', b: 'same', profile: 'punctuation-fold' }));
  assert.deepEqual(result.collision, { sameAtStage: 'source', sameValue: 'same' });
  assert.deepEqual(result.stages.map(({ value }) => value), [
    { a: 'same', b: 'same' },
    { a: 'same', b: 'same' },
    { a: 'same', b: 'same' },
    { a: 'SAME', b: 'SAME' }
  ]);
  assert.equal(result.repair.recovered, false);
});

test('NFC collision keeps canonical equivalence separate from mark removal', () => {
  const result = analyzePassage(input({ a: 'José', b: 'Jose\u0301', profile: 'nfc-control' }));
  assert.deepEqual(result.stages[0].value, { a: 'José', b: 'José' });
  assert.deepEqual(result.collision, { sameAtStage: 'nfc', sameValue: 'José' });
  assert.deepEqual(result.stages[0].removedCodePoints, { a: [], b: [] });
  assert.deepEqual(result.repair.downstreamValue, { a: 'José', b: 'José' });
  assert.match(result.repair.explanation, /规范等价不代表语义信息损失/);
});

test('punctuation-fold removes Unicode punctuation before uppercasing', () => {
  const result = analyzePassage(input({
    a: 'O’Connor', b: 'OCONNOR', profile: 'punctuation-fold'
  }));
  assert.deepEqual(result.stages.map(({ id }) => id), ['nfd', 'strip-marks', 'strip-punctuation', 'uppercase']);
  assert.deepEqual(result.stages[2].removedCodePoints.a.map(({ codePoint }) => codePoint), ['U+2019']);
  assert.deepEqual(result.stages[3].value, { a: 'OCONNOR', b: 'OCONNOR' });
  assert.deepEqual(result.collision, { sameAtStage: 'uppercase', sameValue: 'OCONNOR' });
});

test('widen carries only downstream values and cannot recover the source', () => {
  const result = analyzePassage(input({ a: 'gödel', b: 'godél' }));
  assert.deepEqual(result.repair.downstreamValue, { a: 'godel', b: 'godel' });
  assert.equal(result.repair.mode, 'widen');
  assert.equal(result.repair.recovered, false);
  assert.equal('sourceCopies' in result.repair, false);
  assert.equal('searchKey' in result.repair, false);
});

test('carry-original copies sources and builds search keys from transformed values', () => {
  const result = analyzePassage(input({
    a: 'O’Connor', b: 'OCONNOR', profile: 'punctuation-fold', repairMode: 'carry-original'
  }));
  assert.deepEqual(result.repair.downstreamValue, { a: 'OCONNOR', b: 'OCONNOR' });
  assert.deepEqual(result.repair.sourceCopies, { a: 'O’Connor', b: 'OCONNOR' });
  assert.deepEqual(result.repair.searchKey, { a: 'OCONNOR', b: 'OCONNOR' });
  assert.equal(result.repair.recovered, true);
  assert.match(result.repair.explanation, /复制/);
  assert.match(result.repair.explanation, /不推断/);
});

test('generic Unicode mark removal includes U+1AB0', () => {
  const result = analyzePassage(input({ a: 'a\u1AB0', b: 'a' }));
  assert.deepEqual(result.codePoints.a.map(({ codePoint }) => codePoint), ['U+0061', 'U+1AB0']);
  assert.deepEqual(result.stages[1].removedCodePoints.a.map(({ codePoint }) => codePoint), ['U+1AB0']);
  assert.equal(result.collision.sameValue, 'a');
});

test('analysis accepts frozen input without mutation and returns detached output', () => {
  const source = freezeDeep(input({ a: 'José', b: 'Jose\u0301', profile: 'nfc-control', repairMode: 'carry-original' }));
  const validated = validatePassageInput(source);
  const result = analyzePassage(source);
  assert.notStrictEqual(validated, source);
  assert.notStrictEqual(result.original, source);
  assert.deepEqual(validated, { a: 'José', b: 'Jose\u0301', profile: 'nfc-control', repairMode: 'carry-original' });
  result.stages[0].codePoints.a[0].label = 'changed';
  assert.equal(analyzePassage(source).stages[0].codePoints.a[0].label, '"J"');
});

test('code point labels are plain text data without generated markup', () => {
  const result = analyzePassage(input({ a: '<b>', b: '&', profile: 'nfc-control' }));
  assert.deepEqual(result.codePoints.a.map(({ codePoint, character, label }) => ({ codePoint, character, label })), [
    { codePoint: 'U+003C', character: '<', label: '"<"' },
    { codePoint: 'U+0062', character: 'b', label: '"b"' },
    { codePoint: 'U+003E', character: '>', label: '">"' }
  ]);
  assert.equal(result.stages[0].value.a, '<b>');
});

test('strict schema rejects unknown keys, invalid profiles and repair modes', () => {
  for (const source of [null, [], 'input', 2]) assert.throws(() => validatePassageInput(source));
  assert.throws(() => validatePassageInput({ ...input(), extra: true }));
  assert.throws(() => validatePassageInput({ ...input(), profile: 'unknown' }));
  assert.throws(() => validatePassageInput({ ...input(), repairMode: 'guess' }));
  assert.throws(() => validatePassageInput({ ...input(), a: new String('name') }));
  assert.throws(() => validatePassageInput({ ...input(), [Symbol('extra')]: true }));
  const accessor = input();
  Object.defineProperty(accessor, 'a', { enumerable: true, get() { return 'name'; } });
  assert.throws(() => validatePassageInput(accessor));
});

test('malformed strings and names beyond 120 Unicode characters are rejected', () => {
  for (const source of [
    input({ a: null }), input({ b: 3 }), input({ a: 'x'.repeat(121) }),
    input({ a: '\uD800' }), input({ b: '\uDC00' }), input({ a: '𐐀'.repeat(121) })
  ]) assert.throws(() => validatePassageInput(source));
  assert.equal(validatePassageInput(input({ a: '𐐀'.repeat(120) })).a.length, 240);
});

test('the native interface supplies its applied-only contract and renders untrusted values as text', () => {
  for (const id of ['handoff-form', 'record-a', 'record-b', 'profile', 'repair-mode', 'apply-button', 'export-button', 'message', 'passage-strip', 'collision-card', 'comparison-card', 'codepoint-panel']) {
    assert.match(page, new RegExp('id="' + id + '"'), 'missing local interaction target ' + id);
  }
  assert.match(page, /content="default-src 'none'; script-src 'self'; style-src 'self'/);
  assert.match(page, /src="\.\/app\.mjs"/);
  assert.doesNotMatch(page, /<script[^>]+src="https?:|href="https?:|\s+style=/);
  assert.match(app, /form\.addEventListener\('submit'/);
  assert.match(app, /exportButton\.disabled = true/);
  assert.match(app, /if \(dirty\) return/);
  assert.match(app, /textContent/);
  assert.doesNotMatch(app, /\b(?:fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage)\b|innerHTML/);
});
