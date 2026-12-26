import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createDefaultDraft, moveVoice, presentations, validateDraft, VOICE_IDS } from '../public/sameorder/engine.mjs';

function allPermutations(values) {
  if (values.length === 0) return [[]];
  return values.flatMap((value, index) => allPermutations(values.filter((_item, itemIndex) => itemIndex !== index))
    .map(permutation => [value, ...permutation]));
}

test('voice IDs and independently created drafts match the complete initial contract', () => {
  assert.deepEqual(VOICE_IDS, ['甲', '乙', '丙']);
  assert.equal(Object.isFrozen(VOICE_IDS), true);
  const first = createDefaultDraft();
  const second = createDefaultDraft();
  assert.deepEqual(first, {
    schemaVersion: 1, subject: '一件普通物品',
    statements: [{ voice: '甲', text: '' }, { voice: '乙', text: '' }, { voice: '丙', text: '' }],
    orderA: ['甲', '乙', '丙'], orderB: ['乙', '甲', '丙']
  });
  assert.notStrictEqual(first, second);
  assert.notStrictEqual(first.statements, second.statements);
  assert.notStrictEqual(first.statements[0], second.statements[0]);
  assert.notStrictEqual(first.orderA, second.orderA);
  assert.notStrictEqual(first.orderB, second.orderB);
});

test('all six independently enumerated voice permutations validate as presentation orders', () => {
  const defaultDraft = createDefaultDraft();
  const permutations = allPermutations(['甲', '乙', '丙']);
  assert.equal(permutations.length, 6);
  assert.equal(new Set(permutations.map(order => order.join(''))).size, 6);
  for (const order of permutations) {
    assert.deepEqual(validateDraft({ ...defaultDraft, orderA: order }).orderA, order);
    assert.deepEqual(validateDraft({ ...defaultDraft, orderB: order }).orderB, order);
    assert.deepEqual(moveVoice(order, order[1], -1), [order[1], order[0], order[2]]);
    assert.deepEqual(moveVoice(order, order[1], 1), [order[0], order[2], order[1]]);
  }
});

test('a valid order can be shared between both sides and voice moves preserve both edge boundaries', () => {
  const draft = { ...createDefaultDraft(), orderB: ['甲', '乙', '丙'] };
  assert.deepEqual(validateDraft(draft).orderB, ['甲', '乙', '丙']);
  const original = ['甲', '乙', '丙'];
  assert.deepEqual(moveVoice(original, '甲', -1), original);
  assert.deepEqual(moveVoice(original, '丙', 1), original);
  assert.notStrictEqual(moveVoice(original, '甲', -1), original);
  assert.notStrictEqual(moveVoice(original, '丙', 1), original);
  assert.deepEqual(original, ['甲', '乙', '丙']);
  assert.deepEqual(moveVoice(original, '丙', -1), ['甲', '丙', '乙']);
  assert.deepEqual(moveVoice(original, '甲', 1), ['乙', '甲', '丙']);
});

test('empty in-progress statements and all Unicode codepoint boundaries validate without normalization', () => {
  const draft = createDefaultDraft();
  const subjectLimit = '😀'.repeat(60);
  const statementLimit = '𠮷'.repeat(160);
  const source = {
    ...draft, subject: subjectLimit,
    statements: [
      { voice: '甲', text: '' },
      { voice: '乙', text: statementLimit },
      { voice: '丙', text: ' 前后空白不折叠\r\n第二行 😀 ' }
    ]
  };
  const checked = validateDraft(source);
  assert.equal(checked.subject, subjectLimit);
  assert.deepEqual(checked.statements, source.statements);
  assert.equal(checked.statements[0].text, '');
});

test('subject must be a single string within its 60-codepoint limit', () => {
  const draft = createDefaultDraft();
  for (const subject of [null, undefined, 1, {}, ['杯子'], '😀'.repeat(61)]) {
    assert.throws(() => validateDraft({ ...draft, subject }));
  }
  for (const separator of ['\r', '\n', '\r\n', '\u000b', '\u000c', '\u0085', '\u2028', '\u2029']) {
    assert.throws(() => validateDraft({ ...draft, subject: '前' + separator + '后' }));
  }
  assert.equal(validateDraft({ ...draft, subject: '' }).subject, '');
});

test('statements require three unique voices in their declared order and bounded string text', () => {
  const draft = createDefaultDraft();
  const invalidStatements = [
    null, undefined, '甲乙丙', [], [{ voice: '甲', text: '' }],
    [draft.statements[0], draft.statements[1]], [...draft.statements, { voice: '甲', text: '' }],
    [{ voice: '乙', text: '' }, draft.statements[1], draft.statements[2]],
    [draft.statements[0], { voice: '乙', text: '' }, draft.statements[1]],
    [draft.statements[0], { voice: 'other', text: '' }, draft.statements[2]],
    [draft.statements[0], { voice: '乙', text: null }, draft.statements[2]],
    [draft.statements[0], { voice: '乙', text: 4 }, draft.statements[2]],
    [draft.statements[0], { voice: '乙', text: '😀'.repeat(161) }, draft.statements[2]],
    [draft.statements[0], { voice: '乙', text: 'x'.repeat(159) + '😀😀' }, draft.statements[2]],
    [draft.statements[0], null, draft.statements[2]],
    [draft.statements[0], [], draft.statements[2]]
  ];
  for (const statements of invalidStatements) assert.throws(() => validateDraft({ ...draft, statements }));
  const overlong = 'x'.repeat(160) + '😀';
  assert.throws(() => validateDraft({
    ...draft, statements: [draft.statements[0], draft.statements[1], { voice: '丙', text: overlong }]
  }));
});

test('schema version and whole draft shape are mandatory', () => {
  const draft = createDefaultDraft();
  for (const input of [null, undefined, 'draft', [], 1, { ...draft, schemaVersion: 0 },
    { ...draft, schemaVersion: '1' }, { ...draft, schemaVersion: null }]) {
    assert.throws(() => validateDraft(input));
  }
});

test('sparse statement and order arrays cannot bypass complete draft validation', () => {
  for (const field of ['statements', 'orderA', 'orderB']) {
    const draft = createDefaultDraft();
    const sparseValues = [Array(3)];
    for (let index = 0; index < 3; index += 1) {
      const sparse = [...draft[field]];
      delete sparse[index];
      sparseValues.push(sparse);
    }
    for (const value of sparseValues) {
      const source = { ...draft, [field]: Object.freeze(value) };
      assert.throws(() => validateDraft(source));
      assert.throws(() => presentations(source));
    }
  }
});

test('both orders reject malformed arrays, wrong IDs and duplicate or missing voices', () => {
  const draft = createDefaultDraft();
  const invalidOrders = [
    null, undefined, '甲乙丙', [], ['甲', '乙'], ['甲', '乙', '丙', '甲'],
    ['甲', '甲', '丙'], ['甲', '乙', '丁'], ['甲', '乙', null], [1, '乙', '丙']
  ];
  for (const field of ['orderA', 'orderB']) {
    for (const order of invalidOrders) assert.throws(() => validateDraft({ ...draft, [field]: order }));
  }
});

test('moveVoice rejects invalid voice IDs, permutations and unsupported directions', () => {
  for (const voice of ['丁', '', 1, null, undefined, ['甲']]) {
    assert.throws(() => moveVoice(['甲', '乙', '丙'], voice, 1));
  }
  for (const order of [null, undefined, {}, '甲乙丙', ['甲', '乙'], ['甲', '乙', '丙', '丁'],
    ['甲', '甲', '丙'], ['甲', '乙', '丁'], ['甲', '乙', null]]) {
    assert.throws(() => moveVoice(order, '甲', 1));
  }
  for (const direction of [0, 2, -2, 1.5, '1', null, undefined, NaN]) {
    assert.throws(() => moveVoice(['甲', '乙', '丙'], '甲', direction));
  }
});

test('presentations preserves exact author and text for both orders as detached records', () => {
  const draft = createDefaultDraft();
  draft.subject = '一只旧杯子';
  draft.statements = [
    { voice: '甲', text: ' 杯沿有一处缺口 😀 ' },
    { voice: '乙', text: '它被放在教室最后一排\n不作说明。' },
    { voice: '丙', text: '也可以用来养一片叶子。' }
  ];
  const result = presentations(draft);
  assert.deepEqual(result, {
    left: [draft.statements[0], draft.statements[1], draft.statements[2]],
    right: [draft.statements[1], draft.statements[0], draft.statements[2]]
  });
  assert.notStrictEqual(result.left, result.right);
  for (const voice of VOICE_IDS) {
    const left = result.left.find(statement => statement.voice === voice);
    const right = result.right.find(statement => statement.voice === voice);
    const original = draft.statements.find(statement => statement.voice === voice);
    assert.notStrictEqual(left, right);
    assert.notStrictEqual(left, original);
    assert.notStrictEqual(right, original);
    assert.equal(left.voice, right.voice);
    assert.equal(left.text, right.text);
    assert.equal(left.text, original.text);
  }
  result.left[0].text = '改过';
  result.right[0].voice = '丙';
  result.left.push({ voice: '甲', text: '用户字段' });
  assert.equal(draft.statements[0].text, ' 杯沿有一处缺口 😀 ');
  assert.equal(draft.statements[1].voice, '乙');
  assert.equal(draft.statements.length, 3);
});

test('validation and presentation preserve frozen inputs and return complete detached whitelists', () => {
  const statementSource = Object.freeze([
    Object.freeze({ voice: '甲', text: '' }),
    Object.freeze({ voice: '乙', text: '词' }),
    Object.freeze({ voice: '丙', text: '𠮷' })
  ]);
  const orderA = Object.freeze(['甲', '乙', '丙']);
  const orderB = Object.freeze(['丙', '乙', '甲']);
  const frozen = Object.freeze({
    schemaVersion: 1, subject: '物品', statements: statementSource, orderA, orderB, secret: '丢弃'
  });
  const checked = validateDraft(frozen);
  const shown = presentations(frozen);
  assert.deepEqual(checked, {
    schemaVersion: 1, subject: '物品', statements: statementSource, orderA, orderB
  });
  assert.equal('secret' in checked, false);
  assert.notStrictEqual(checked, frozen);
  assert.notStrictEqual(checked.statements, statementSource);
  assert.notStrictEqual(checked.statements[0], statementSource[0]);
  assert.notStrictEqual(checked.orderA, orderA);
  assert.notStrictEqual(checked.orderB, orderB);
  for (const side of [shown.left, shown.right]) {
    assert.notStrictEqual(side, statementSource);
    for (const statement of side) assert.ok(!statementSource.includes(statement));
  }
  assert.deepEqual(validateDraft(checked), checked);
});

test('presentation validates the complete draft and never returns partial results', () => {
  const draft = createDefaultDraft();
  for (const invalid of [
    null, undefined, { ...draft, schemaVersion: 2 }, { ...draft, subject: 'A\nB' },
    { ...draft, statements: [{ voice: '甲', text: '' }] },
    { ...draft, orderA: ['甲', '甲', '丙'] }, { ...draft, orderB: ['甲', '乙', '丁'] }
  ]) assert.throws(() => presentations(invalid));
});

test('the page keeps contributions on-device and renders text without treating it as markup', async () => {
  const page = await readFile(new URL('../public/sameorder/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../public/sameorder/app.mjs', import.meta.url), 'utf8');
  assert.match(page, /id="save-button"/);
  assert.match(page, /id="load-button"/);
  assert.match(page, /本机展签草稿/);
  assert.match(app, /textContent/);
  assert.match(app, /validateDraft/);
  assert.doesNotMatch(app, /fetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage/);
  assert.doesNotMatch(app, /innerHTML/);
});
