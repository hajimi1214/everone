import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { recallNotice } from '../public/readscope/data.mjs';
import { evaluateNotice, validateEvaluation } from '../public/readscope/engine.mjs';

const page = await readFile(new URL('../public/readscope/index.html', import.meta.url), 'utf8');
const app = await readFile(new URL('../public/readscope/app.mjs', import.meta.url), 'utf8');

test('an exact P100S with a 2023 date code at the stated boundary is scoped, not declared safe', () => {
  const result = evaluateNotice(recallNotice, { model: 'cpsc-p100s', dateCode: '2308' });

  assert.equal(result.status, 'matches-date-code-fragment');
  assert.match(result.title, /达到|符合/);
  assert.match(result.detail, /不是唯一序列号核验/);
  assert.deepEqual(result.conditions, {
    model: 'matches',
    manufactureYear: 'matches-2023',
    dateCode: 'threshold-or-higher'
  });
  assert.equal(validateEvaluation(result), true);
});

test('boundary examples distinguish the immediately preceding and following weeks', () => {
  assert.equal(evaluateNotice(recallNotice, { model: 'cpsc-p100s', dateCode: '2307' }).status, 'does-not-match-this-notice');
  assert.equal(evaluateNotice(recallNotice, { model: 'cpsc-p100s', dateCode: '2311' }).status, 'matches-date-code-fragment');
});

test('a later encoded year does not bypass the notice’s separate 2023 condition', () => {
  const result = evaluateNotice(recallNotice, { model: 'cpsc-p100s', dateCode: '2401' });

  assert.equal(result.status, 'cannot-determine');
  assert.match(result.title, /年份条件并不一致/);
  assert.equal(result.conditions.manufactureYear, 'does-not-match-2023-year');
  assert.equal(result.conditions.dateCode, 'threshold-or-higher');
});

test('does not silently merge P100S with the manufacturer’s distinct P100 SU wording', () => {
  const result = evaluateNotice(recallNotice, { model: 'manufacturer-p100-su', dateCode: '2308' });

  assert.equal(result.status, 'cannot-determine');
  assert.match(result.detail, /不替你判断/);
});

test('a different known model excludes this notice without implying safety', () => {
  const result = evaluateNotice(recallNotice, { model: 'other', dateCode: '2308' });

  assert.equal(result.status, 'does-not-match-this-notice');
  assert.match(result.detail, /不表示产品安全/);
});

test('missing and malformed four-digit excerpts remain indeterminate without correction', () => {
  for (const dateCode of ['', '230', '02308', '23O8', '23 8', '2354', '2300']) {
    assert.equal(
      evaluateNotice(recallNotice, { model: 'cpsc-p100s', dateCode }).status,
      'cannot-determine',
      dateCode
    );
  }
});

test('requires an explicitly identified model and never infers it from the date code', () => {
  assert.equal(evaluateNotice(recallNotice, { model: 'unknown', dateCode: '2308' }).status, 'cannot-determine');
});

test('evaluation preserves the source rule and user input', () => {
  const noticeBefore = structuredClone(recallNotice);
  const input = { model: 'cpsc-p100s', dateCode: '2308' };
  const inputBefore = structuredClone(input);

  evaluateNotice(recallNotice, input);

  assert.deepEqual(recallNotice, noticeBefore);
  assert.deepEqual(input, inputBefore);
});

test('rejects unknown UI model states and invalid notice rules', () => {
  assert.throws(() => evaluateNotice(recallNotice, { model: 'auto-guess', dateCode: '2308' }));
  assert.throws(() => evaluateNotice({ ...recallNotice, dateCodeThreshold: '23X8' }, { model: 'cpsc-p100s', dateCode: '2308' }));
  assert.throws(() => validateEvaluation({ status: 'safe', title: '无风险', detail: '', conditions: {} }));
});

test('the interface cannot submit a serial number or introduce a runtime network/storage channel', () => {
  assert.doesNotMatch(page, /<form\b/i);
  assert.doesNotMatch(page, /type=["'](?:file|password)["']/i);
  assert.doesNotMatch(app, /(?:fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB)\s*(?:\(|\.)/);
  assert.doesNotMatch(page, /name=["'](?:serial|serialNumber)["']/i);
});
