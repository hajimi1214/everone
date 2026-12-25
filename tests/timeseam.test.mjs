import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { compareScales, formatLeapRows, offsetAt, parseLeapSeconds } from '../public/timeseam/engine.mjs';

const sourceBytes = await readFile(new URL('../public/timeseam/leap-seconds.list', import.meta.url));
const sourceText = sourceBytes.toString('utf8');
const manifest = JSON.parse(await readFile(new URL('../public/timeseam/data.json', import.meta.url), 'utf8'));
const entries = parseLeapSeconds(sourceText);
const dataLines = sourceText.split(/\r?\n/).filter((line) => /^\s*\d+\s+\d+\s+#/.test(line));
const appSource = await readFile(new URL('../public/timeseam/app.mjs', import.meta.url), 'utf8');
const validUntilMs = (4023129600 - 2208988800) * 1000;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

test('packaged leap-second source matches its manifest byte length and SHA-256', () => {
  assert.deepEqual(
    { bytesUtf8: sourceBytes.byteLength, sha256: sha256(sourceBytes) },
    { bytesUtf8: manifest.bytesUtf8, sha256: manifest.sha256 }
  );
});

test('2016 leap-second window reports POSIX 3, leap 1 and TAI 4 seconds', () => {
  const result = compareScales(entries, '2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z');

  assert.deepEqual(
    { posixSeconds: result.posixSeconds, leapSeconds: result.leapSeconds, taiSeconds: result.taiSeconds },
    { posixSeconds: 3, leapSeconds: 1, taiSeconds: 4 }
  );
});

test('ordinary UTC day reports POSIX 86400, leap 0 and TAI 86400 seconds', () => {
  const result = compareScales(entries, '2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z');

  assert.deepEqual(
    { posixSeconds: result.posixSeconds, leapSeconds: result.leapSeconds, taiSeconds: result.taiSeconds },
    { posixSeconds: 86400, leapSeconds: 0, taiSeconds: 86400 }
  );
});

test('a truncated table with only its initial record is rejected', () => {
  assert.throws(() => parseLeapSeconds(dataLines[0]), /#@ expiry/);
});

test('a reversed UTC interval is rejected before scale comparison', () => {
  assert.throws(
    () => compareScales(entries, '2020-01-02T00:00:00Z', '2020-01-01T00:00:00Z'),
    /increasing/
  );
});

test('a malformed leap-second table fails closed', () => {
  const malformed = sourceText.replace('3644697600      36', '3644697600      38');

  assert.throws(() => parseLeapSeconds(malformed), /strictly increasing/);
});

test('NTP timestamps must agree with every date label, including the baseline', () => {
  for (const ntpSeconds of [2272060800, 3644697600]) {
    const mismatched = sourceText.replace(String(ntpSeconds), String(ntpSeconds + 1));
    assert.throws(() => parseLeapSeconds(mismatched), RangeError);
  }
  assert.throws(() => parseLeapSeconds(sourceText.replace('1 Jul 2015', '31 Jun 2015')), RangeError);
});

test('the array API carries a required exclusive file expiry', () => {
  assert.ok(Array.isArray(entries));
  assert.equal(entries.length, 28);
  assert.equal(entries.validUntilMs, validUntilMs);
  assert.equal(new Date(entries.validUntilMs).toISOString(), '2027-06-28T00:00:00.000Z');
  const expiryLine = /^#@.*$/m;
  for (const replacement of ['', '#@ invalid', '#@ 9007199254740993', '#@ 3692217600', '#@ 4023129600\n#@ 4023129600']) {
    assert.throws(() => parseLeapSeconds(sourceText.replace(expiryLine, replacement)), RangeError);
  }
});

test('offset lookup and comparison reject dates outside the snapshot validity', () => {
  const firstMs = Date.parse('1972-01-01T00:00:00Z');
  assert.equal(offsetAt(entries, firstMs), 10);
  assert.equal(offsetAt(entries, validUntilMs - 1), 37);
  for (const epochMs of [firstMs - 1, validUntilMs, validUntilMs + 1]) {
    assert.throws(() => offsetAt(entries, epochMs), RangeError);
  }
  assert.throws(() => compareScales(entries, '1971-12-31T23:59:59.999Z', '1972-01-01T00:00:00Z'), RangeError);
  assert.throws(() => compareScales(entries, '2027-06-27T23:59:59Z', '2027-06-28T00:00:00Z'), RangeError);
  assert.equal(compareScales(entries, '2027-06-27T23:59:59.998Z', '2027-06-27T23:59:59.999Z').taiSeconds, 0.001);
});

test('UTC inputs require strict Z syntax, valid calendar fields and at most milliseconds', () => {
  const invalid = [
    '2020-01-01T00:00:00', '2020-01-01T00:00:00+00:00', '2020-01-01',
    '2020-01-01 00:00:00Z', '2020-02-30T00:00:00Z', '2019-02-29T00:00:00Z',
    '2020-01-01T24:00:00Z', '2016-12-31T23:59:60Z', '2020-01-01T00:00:00.0001Z',
    '2020-01-01T00:00:00z', ' 2020-01-01T00:00:00Z', null
  ];
  for (const value of invalid) {
    assert.throws(() => compareScales(entries, value, '2021-01-01T00:00:00Z'), RangeError, String(value));
    assert.throws(() => compareScales(entries, '1972-01-01T00:00:00Z', value), RangeError, String(value));
  }
  const result = compareScales(entries, '2020-02-29T00:00:00.1Z', '2020-02-29T00:00:00.12Z');
  assert.equal(result.startIso, '2020-02-29T00:00:00.100Z');
  assert.equal(result.endIso, '2020-02-29T00:00:00.120Z');
  assert.equal(result.taiSeconds, 0.02);
});

test('leap boundaries retain start-exclusive, end-inclusive counting and millisecond durations', () => {
  const before = compareScales(entries, '2016-12-31T23:59:59.750Z', '2017-01-01T00:00:00Z');
  assert.equal(before.posixSeconds, 0.25);
  assert.equal(before.taiSeconds, 1.25);
  assert.equal(before.crossed.length, 1);
  const after = compareScales(entries, '2017-01-01T00:00:00Z', '2017-01-01T00:00:00.250Z');
  assert.equal(after.taiSeconds, 0.25);
  assert.equal(after.crossed.length, 0);
  const era = compareScales(entries, '1972-01-01T00:00:00Z', '2017-01-01T00:00:00Z');
  assert.equal(era.leapSeconds, 27);
  assert.equal(era.taiSeconds, 1420156827);
});

class ViewElement {
  constructor(tagName = 'div') {
    this.tagName = tagName;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.listeners = new Map();
    this.value = '';
    this.textContent = '';
    this.disabled = true;
  }

  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  emit(type) { this.listeners.get(type)?.(); }
}

async function createView() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, new ViewElement());
    return elements.get(id);
  };
  element('start').value = '2016-12-31T23:59:58Z';
  element('end').value = '2017-01-01T00:00:01Z';
  await vm.runInNewContext(appSource.replace(/^import .*;\r?$/gm, ''), {
    document: { getElementById: element, querySelectorAll: () => [], createElement: tag => new ViewElement(tag) },
    manifest, compareScales, formatLeapRows, parseLeapSeconds, crypto: webcrypto, TextDecoder,
    fetch: async () => ({ arrayBuffer: async () => Uint8Array.from(sourceBytes).buffer })
  });
  assert.equal(element('source-state').dataset.state, 'ok');
  assert.equal(element('compare').disabled, false);
  return element;
}

test('the view preserves millisecond durations instead of rounding to integer seconds', async () => {
  const element = await createView();
  element('start').value = '2016-12-31T23:59:59.750Z';
  element('end').value = '2017-01-01T00:00:00.250Z';
  element('compare').emit('click');
  assert.equal(element('posix').textContent, '0.5');
  assert.equal(element('tai').textContent, '1.5');
  assert.match(element('interpretation').textContent, /0\.5/);
  element('start').value = '2020-01-01T00:00:00.000Z';
  element('end').value = '2020-01-01T00:00:00.001Z';
  element('compare').emit('click');
  assert.equal(element('posix').textContent, '0.001');
  assert.equal(element('tai').textContent, '0.001');
});

test('the default timeline reserves TAI seconds 2 through 3 for the one-second seam', async () => {
  const element = await createView();
  const [start, seam, end] = element('timeline').children;
  assert.equal(start.style.left, '0%');
  assert.equal(seam.style.left, '50%');
  assert.equal(seam.style.width, '25%');
  assert.equal(end.style.left, '100%');
  assert.match(seam.children[0].textContent, /23:59:60/);
  element('start').value = '2016-12-31T23:59:59.750Z';
  element('end').value = '2017-01-01T00:00:00.250Z';
  element('compare').emit('click');
  const fractionalSeam = element('timeline').children[1];
  assert.ok(Math.abs(parseFloat(fractionalSeam.style.left) - 100 / 6) < 1e-9);
  assert.ok(Math.abs(parseFloat(fractionalSeam.style.width) - 200 / 3) < 1e-9);
});

test('edits and rejected comparisons clear metrics, timeline and crossed rows', async () => {
  const element = await createView();
  for (const id of ['start', 'end']) {
    element('compare').emit('click');
    assert.equal(element('tai').textContent, '4');
    element(id).emit('input');
    for (const metric of ['posix', 'leaps', 'tai', 'offset']) assert.equal(element(metric).textContent, '—');
    assert.equal(element('timeline').children.length, 0);
    assert.equal(element('crossed-list').children.length, 0);
    assert.match(element('interpretation').textContent, /尚未应用/);
  }
  element('compare').emit('click');
  element('end').value = 'invalid';
  element('compare').emit('click');
  for (const metric of ['posix', 'leaps', 'tai', 'offset']) assert.equal(element(metric).textContent, '—');
  assert.equal(element('timeline').children.length, 0);
  assert.equal(element('crossed-list').children.length, 0);
  assert.equal(element('interpretation').dataset.state, 'error');
});

test('each leap-table action is a native keyboard-operable button', async () => {
  const element = await createView();
  const table = element('leap-table').children[0];
  const body = table.children[0];
  assert.equal(body.children.length, 27);
  for (const row of body.children) {
    const button = row.children[0].children[0];
    assert.equal(button?.tagName, 'button');
    assert.equal(button.type, 'button');
  }
  body.children.at(-1).children[0].children[0].emit('click');
  assert.equal(element('start').value, '2016-12-31T23:59:58.000Z');
  assert.equal(element('end').value, '2017-01-01T00:00:02.000Z');
  assert.equal(element('tai').textContent, '5');
});
