import assert from 'node:assert/strict';
import test from 'node:test';
import { finishMerge, prepareMerge } from '../public/notefork/adapter.mjs';

const namespace = 'https://tropy.org/v1/tropy#';

function note(text) {
  return [{ '@type': 'Note', text, html: '<p>' + text + '</p>' }];
}

function fixture() {
  return {
    '@context': {
      '@version': 1.1, '@vocab': namespace, template: { '@type': '@id' },
      photo: { '@id': namespace + 'photo', '@container': '@list' },
      note: { '@id': namespace + 'note', '@container': '@list' },
      selection: { '@id': namespace + 'selection', '@container': '@list' },
      title: 'http://purl.org/dc/elements/1.1/title',
      description: 'http://purl.org/dc/elements/1.1/description'
    },
    '@graph': [{ '@type': 'Item', template: 'https://tropy.org/v1/templates/generic',
      title: 'Constructed format test, not an archival transcription', tag: ['draft'],
      photo: [{ '@type': 'Photo', template: 'https://tropy.org/v1/templates/photo',
        checksum: '0123456789abcdef', protocol: 'file', path: './example.jpg', filename: 'example.jpg',
        width: 506, height: 625, angle: 0, mirror: false,
        note: note('whole-photo note'), selection: [
          { '@type': 'Selection', template: 'https://tropy.org/v1/templates/selection',
            x: 10, y: 20, width: 100, height: 50, angle: 0, mirror: false, note: note('first region') },
          { '@type': 'Selection', template: 'https://tropy.org/v1/templates/selection',
            x: 40, y: 120, width: 150, height: 90, angle: 0, mirror: false, note: note('second region') }
        ] }]
    }], version: '1.17.3'
  };
}

function item(document) { return document['@graph'][0]; }
function photo(document) { return item(document).photo[0]; }

test('fixed-location content comparison retains independent edits and source order without entity-ID claims', () => {
  const base = fixture();
  const left = structuredClone(base);
  const right = structuredClone(base);
  photo(left).selection[0].note = note('left edits the first location');
  photo(right).selection[1].note = note('right edits the second location');
  photo(right).selection.reverse();
  item(left).description = { '@type': 'http://www.w3.org/2001/XMLSchema#string', '@value': 'new description' };
  const prepared = prepareMerge(base, left, right);
  assert.equal(prepared.comparison.conflictCount, 0);
  assert.equal(prepared.regions.length, 2);
  assert.equal(prepared.photo.algorithm, '未由导出文件声明');
  const { document, report } = finishMerge(prepared);
  assert.equal(photo(document).selection[0].note[0].text, 'left edits the first location');
  assert.equal(photo(document).selection[1].note[0].text, 'right edits the second location');
  assert.equal(photo(document).selection[0].y, 20);
  assert.equal(item(document).description['@value'], 'new description');
  assert.equal(report.scope, 'fixed-location-content-comparison-not-entity-sync');
  assert.ok(report.assumptions.some(value => value.includes('不是 Tropy 记录 ID')));
  assert.equal(base['@graph'][0].description, undefined);
});

test('opposed whole-note arrays and delete/edit are blocked until explicitly resolved', () => {
  const base = fixture();
  const left = structuredClone(base);
  const right = structuredClone(base);
  delete photo(left).selection[0].note;
  photo(right).selection[0].note = note('a different reading');
  item(left).tag = ['left'];
  item(right).tag = ['right'];
  const prepared = prepareMerge(base, left, right);
  assert.equal(prepared.comparison.conflictCount, 2);
  assert.throws(() => finishMerge(prepared));
  const resolutions = {};
  for (const entry of prepared.comparison.entries) if (entry.status === 'conflict') {
    resolutions[entry.key] = { choice: entry.key === 'item/tag' ? 'right' : 'left' };
  }
  const { document, report } = finishMerge(prepared, resolutions);
  assert.equal(Object.hasOwn(photo(document).selection[0], 'note'), false);
  assert.deepEqual(item(document).tag, ['right']);
  assert.equal(report.decisions.filter(decision => ['left', 'right'].includes(decision.rule)).length, 2);
});

test('metadata disappearance, empty notes and localized HTML survive as distinct complete native values', () => {
  const base = fixture();
  const left = structuredClone(base);
  const right = structuredClone(base);
  delete item(left).title;
  photo(right).selection[1].note = [];
  photo(left).note = [{ '@type': 'Note', text: { '@value': '示范', '@language': 'zh' },
    html: { '@value': '<p>示范</p>', '@language': 'zh' } }];
  const { document } = finishMerge(prepareMerge(base, left, right));
  assert.equal(Object.hasOwn(item(document), 'title'), false);
  assert.deepEqual(photo(document).selection[1].note, []);
  assert.equal(photo(document).note[0].html['@language'], 'zh');
  assert.deepEqual(photo(document).note, photo(left).note);
});

test('same positions are explicitly location addresses, not claimed proof that records did not swap', () => {
  const base = fixture();
  const left = structuredClone(base);
  const right = structuredClone(base);
  [photo(left).selection[0].note, photo(left).selection[1].note] =
    [photo(left).selection[1].note, photo(left).selection[0].note];
  const { document, report } = finishMerge(prepareMerge(base, left, right));
  assert.equal(photo(document).selection[0].note[0].text, 'second region');
  assert.ok(report.assumptions[0].includes('未移动或互换'));
});

test('different images, duplicate or altered geometry, transforms and native contexts reject before matching', () => {
  const base = fixture();
  const changes = [
    document => { photo(document).checksum = 'different-source-checksum'; },
    document => { photo(document).path = './different.jpg'; },
    document => { photo(document).selection[0].x += 1; },
    document => { photo(document).selection.push(structuredClone(photo(document).selection[0])); },
    document => { photo(document).selection[0].angle = 90; },
    document => { photo(document).mirror = true; },
    document => { photo(document).selection[1].width = 900; },
    document => { document['@context'].note['@container'] = '@set'; },
    document => { document['@context'] = 'https://example.test/context'; },
    document => { item(document).template = 'https://example.test/custom'; },
    document => { document.version = '1.18.0-beta.10'; },
    document => { photo(document).selection[1].width = Number.NaN; }
  ];
  for (const change of changes) {
    const invalid = structuredClone(base);
    change(invalid);
    assert.throws(() => prepareMerge(base, invalid, base));
  }
});

test('unsupported list/OCR data, missing import HTML and ambiguous metadata are not silently dropped', () => {
  const base = fixture();
  const changes = [
    document => { item(document).list = ['lost-on-import list']; },
    document => { photo(document).transcription = [{ '@type': 'Transcription', text: 'OCR' }]; },
    document => { delete photo(document).note[0].html; },
    document => { item(document).unmappedMetadata = 'not mapped'; },
    document => { document['@context'].html = 'https://example.test/rebound'; },
    document => { photo(document).note[0].unexpected = 'extra'; },
    document => { item(document).title = ['several native values not preserved by importer']; },
    document => { photo(document).selection[0]['@id'] = 'new-entity'; }
  ];
  for (const change of changes) {
    const invalid = structuredClone(base);
    change(invalid);
    assert.throws(() => prepareMerge(base, invalid, base));
  }
});

test('metadata IRI aliases and Tropy structural terms cannot masquerade as independent values', () => {
  const base = fixture();
  base['@context'].dc = 'http://purl.org/dc/elements/1.1/';
  const left = structuredClone(base);
  const right = structuredClone(base);
  delete item(left).title;
  item(left)['dc:title'] = 'same semantic term, different surface name';
  assert.throws(() => prepareMerge(base, left, right), /别名/);
  const disguised = fixture();
  item(disguised)[namespace + 'photo'] = 'not metadata';
  assert.throws(() => prepareMerge(disguised, disguised, disguised), /结构词项/);
});

test('prepared objects and final reports are detached; finish recomputes instead of trusting forged comparison results', () => {
  const base = fixture();
  const left = structuredClone(base);
  const right = structuredClone(base);
  item(left).title = 'left title';
  item(right).title = 'right title';
  const prepared = prepareMerge(base, left, right);
  prepared.comparison.conflictCount = 0;
  prepared.comparison.entries = [];
  assert.throws(() => finishMerge(prepared));
  const result = finishMerge(prepared, { 'item/title': { choice: 'right' } });
  item(result.document).title = 'external mutation';
  result.report.sources.left.photoChecksum = 'mutated report';
  assert.equal(item(left).title, 'left title');
  assert.equal(result.report.sources.left.photoChecksum, 'mutated report');
  assert.equal(item(prepared.sources[1]).title, 'left title');
  const next = finishMerge(prepared, { 'item/title': { choice: 'right' } });
  assert.equal(item(next.document).title, 'right title');
  assert.equal(next.report.sources.left.photoChecksum, '0123456789abcdef');
  assert.equal(JSON.stringify(next.report).includes('./example.jpg'), false);
});
