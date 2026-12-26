import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const [mergeSource, adapterSource, appSource] = await Promise.all(
  ['merge', 'adapter', 'app'].map(name => readFile(new URL('../public/notefork/' + name + '.mjs', import.meta.url), 'utf8'))
);
const scriptSource = source => source.split(String.fromCharCode(10))
  .filter(line => !line.startsWith('import ')).join(String.fromCharCode(10))
  .replace(/^export (?=function )/gm, '');
const source = `
const { prepareMerge, finishMerge } = (() => {
  const { compareFields, resolveFields } = (() => {
    ${scriptSource(mergeSource)}
    return { compareFields, resolveFields };
  })();
  ${scriptSource(adapterSource)}
  return { prepareMerge, finishMerge };
})();
${scriptSource(appSource)}
`;

function fixture(title) {
  const namespace = 'https://tropy.org/v1/tropy#';
  return JSON.stringify({
    '@context': {
      '@version': 1.1, '@vocab': namespace, template: { '@type': '@id' },
      photo: { '@id': namespace + 'photo', '@container': '@list' },
      note: { '@id': namespace + 'note', '@container': '@list' },
      selection: { '@id': namespace + 'selection', '@container': '@list' },
      title: 'http://purl.org/dc/elements/1.1/title'
    },
    '@graph': [{ '@type': 'Item', template: 'https://tropy.org/v1/templates/generic', title,
      photo: [{ '@type': 'Photo', template: 'https://tropy.org/v1/templates/photo',
        checksum: '0123456789abcdef', protocol: 'file', path: './example.jpg',
        width: 506, height: 625 }] }],
    version: '1.17.3'
  });
}

function element() {
  const listeners = new Map();
  return {
    children: [], attributes: {}, textContent: '', value: '', files: [],
    checked: false, disabled: false, hidden: false,
    addEventListener(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    dispatch(type) {
      for (const listener of listeners.get(type) ?? []) listener({ currentTarget: this, target: this });
    },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    removeAttribute(name) { delete this.attributes[name]; },
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; }
  };
}

function setup() {
  const elements = new Map();
  const find = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const choices = ['left', 'right', 'base'].map(value => Object.assign(element(), { value }));
  const document = {
    getElementById: find,
    createElement: element,
    createElementNS: element,
    querySelectorAll: () => choices
  };
  vm.runInNewContext(source, { document, window: { addEventListener() {} } }, { filename: 'notefork-ui' });
  return {
    find,
    change(id, checked) { find(id).checked = checked; find(id).dispatch('change'); },
    click(id) { assert.equal(find(id).disabled, false, id + ' must be enabled'); find(id).dispatch('click'); },
    choose(value) {
      const input = choices.find(choice => choice.value === value);
      input.checked = true;
      input.dispatch('change');
    },
    read(side, name) {
      let complete;
      let fail;
      const pending = new Promise((resolve, reject) => { complete = resolve; fail = reject; });
      const input = find(side + '-file');
      input.files = [{ name, size: 1024, text: () => pending }];
      input.value = name;
      input.dispatch('change');
      assert.equal(input.value, '');
      return {
        async complete(text) { complete(text); await new Promise(resolve => setImmediate(resolve)); },
        async fail(error) { fail(error); await new Promise(resolve => setImmediate(resolve)); }
      };
    }
  };
}

test('three slots retain out-of-order concurrent reads across unrelated UI changes', async () => {
  const view = setup();
  const base = view.read('base', 'base.json');
  const left = view.read('left', 'left.json');
  const right = view.read('right', 'right.json');
  view.change('origin-confirm', true);

  await right.complete(fixture('right content'));
  assert.equal(view.find('right-name').textContent, 'right.json');
  assert.equal(view.find('compare').disabled, true);
  await left.complete(fixture('left content'));
  assert.equal(view.find('left-name').textContent, 'left.json');
  assert.equal(view.find('compare').disabled, true);
  view.change('origin-confirm', false);
  view.change('origin-confirm', true);
  await base.complete(fixture('base content'));

  assert.equal(view.find('base-name').textContent, 'base.json');
  view.click('compare');
  for (const side of ['base', 'left', 'right']) {
    assert.equal(view.find(side + '-value').textContent, JSON.stringify(side + ' content', null, 2));
    assert.ok(view.find('active-files').textContent.includes(side + '.json'));
  }
  assert.equal(view.find('detail-status').textContent, '双边冲突');
});

test('an older slow read cannot replace the newer file from the same slot', async () => {
  const view = setup();
  await view.read('base', 'base.json').complete(fixture('base content'));
  await view.read('right', 'right.json').complete(fixture('base content'));
  const slow = view.read('left', 'old-left.json');
  const latest = view.read('left', 'new-left.json');
  await latest.complete(fixture('new left content'));
  view.change('origin-confirm', true);
  view.click('compare');
  const completeStatus = view.find('status').textContent;
  await slow.complete(fixture('old left content'));

  assert.equal(view.find('left-name').textContent, 'new-left.json');
  assert.equal(view.find('status').textContent, completeStatus);
  assert.equal(view.find('export-document').disabled, false);
  view.click('compare');
  assert.equal(view.find('left-value').textContent, JSON.stringify('new left content', null, 2));
  assert.equal(view.find('result-value').textContent, JSON.stringify('new left content', null, 2));
  assert.ok(view.find('active-files').textContent.includes('new-left.json'));
  assert.ok(!view.find('active-files').textContent.includes('old-left.json'));
});

test('malformed, invalid and unreadable files preserve the accepted slot and resolved comparison', async () => {
  const view = setup();
  for (const side of ['base', 'left', 'right']) {
    await view.read(side, side + '.json').complete(fixture(side + ' content'));
  }
  view.change('origin-confirm', true);
  view.click('compare');
  view.choose('left');
  const before = ['active-files', 'summary', 'left-name', 'left-value', 'result-value', 'export-state']
    .map(id => [id, view.find(id).textContent]);
  assert.equal(view.find('export-report').disabled, false);

  for (const invalid of ['{', '{}', new Error('file read failed')]) {
    const pending = view.read('left', 'bad-left.json');
    if (invalid instanceof Error) await pending.fail(invalid);
    else await pending.complete(invalid);
    assert.match(view.find('left-state').textContent, /未替换已有文件/);
    assert.match(view.find('status').textContent, /读取失败/);
    for (const [id, text] of before) assert.equal(view.find(id).textContent, text, id);
    assert.equal(view.find('export-report').disabled, false);
    assert.equal(view.find('export-document').disabled, false);
  }

  view.click('compare');
  assert.equal(view.find('left-value').textContent, JSON.stringify('left content', null, 2));
  assert.equal(view.find('detail-status').textContent, '双边冲突');
});
