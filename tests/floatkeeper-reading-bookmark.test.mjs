import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {createReadingIdentity, createReadingBookmark, readReadingBookmark, MAX_READING_BOOKMARK_BYTES}
  from '../public/floatkeeper/reading-bookmark.mjs';
import {MAX_WIF_BYTES} from '../public/floatkeeper/whole-wif.mjs';

const source = `[WIF]
Version=1.1
Source Program=Fixture
[CONTENTS]
WEAVING=yes
WARP=yes
WEFT=yes
THREADING=yes
TIEUP=yes
TREADLING=yes
TEXT=yes
NOTES=yes
[WEAVING]
Shafts=4
Treadles=3
Rising Shed=yes
[WARP]
Threads=6
[WEFT]
Threads=5
[THREADING]
1=1
2=2
3=3
4=4
5=1
6=2
[TIEUP]
1=1,3
2=2,4
3=0
[TREADLING]
1=1
2=2
3=1,2
4=0
5=3
[TEXT]
Title=私稿-é.wif
Author=仅留本地的作者
[NOTES]
1=不进入书签的注释
`;

test('existing WIF fixtures create and restore a minimal reading cursor without source metadata', async () => {
  const local = ['bronson-original.wif', 'bronson-revised.wif']
    .map(name => new URL('../artifacts/local/' + name, import.meta.url))
    .filter(path => existsSync(path)).map(path => readFileSync(path, 'utf8'));
  for (const text of [source, ...local]) {
    const sheet = createPickSheet(text);
    const identity = await createReadingIdentity(text, sheet);
    assert.deepEqual(identity, {wifSha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      columns: sheet.columns, rows: sheet.rows, shafts: sheet.shafts, risingShed: sheet.risingShed, shaftOrder: null});
    for (const pick of [1, sheet.rows]) {
      const record = createReadingBookmark(identity, pick);
      assert.deepEqual(record, {schema: 'everone-floatkeeper-reading-bookmark', version: 1, identity, pick});
      assert.equal(readReadingBookmark(record, identity), pick);
      const payload = JSON.stringify(record);
      assert.equal(readReadingBookmark(payload, identity), pick);
      assert.ok(Buffer.byteLength(payload) < MAX_READING_BOOKMARK_BYTES);
      assert.ok(!payload.includes(text));
      assert.ok(!payload.includes('[WIF]'));
      assert.doesNotMatch(payload, /私稿|仅留本地|不进入书签|filename|author|notes|timestamp|completed/iu);
    }
  }
});

test('identity hashes the exact original UTF-8 including BOM, line endings, comments and normalization form', async () => {
  const identity = await createReadingIdentity(source, createPickSheet(source));
  const record = createReadingBookmark(identity, 2);
  const variants = ['\uFEFF' + source, source.replaceAll('\n', '\r\n'), source + '; 原始注释\n',
    source.replace('é', 'e\u0301'), source.replace('仅留本地的作者', '另一位作者')];
  const hashes = new Set([identity.wifSha256]);
  for (const text of variants) {
    const changed = await createReadingIdentity(text, createPickSheet(text));
    assert.equal(changed.wifSha256, createHash('sha256').update(text, 'utf8').digest('hex'));
    assert.ok(!hashes.has(changed.wifSha256));
    hashes.add(changed.wifSha256);
    assert.throws(() => readReadingBookmark(record, changed), /不一致/u);
  }
});

test('complete machine-order permutations remain distinct from each other and from no declaration', async () => {
  const orders = [null, [1, 2, 3, 4], [4, 2, 1, 3]];
  const identities = [];
  for (const order of orders) {
    const sheet = createPickSheet(source, 3, order === null ? {} : {shaftOrder: order});
    const identity = await createReadingIdentity(source, sheet);
    assert.deepEqual(identity.shaftOrder, order);
    identities.push(identity);
  }
  for (const [index, identity] of identities.entries()) {
    const record = createReadingBookmark(identity, 3);
    assert.equal(readReadingBookmark(record, identity), 3);
    for (const [otherIndex, other] of identities.entries()) {
      assert.equal(identity.wifSha256, other.wifSha256);
      if (index !== otherIndex) assert.throws(() => readReadingBookmark(record, other), /不一致/u);
    }
  }
});

test('every identity field participates in stale-bookmark rejection', async () => {
  const identity = await createReadingIdentity(source, createPickSheet(source));
  const record = createReadingBookmark(identity, 1);
  for (const change of [{wifSha256: 'f'.repeat(64)}, {columns: 7}, {rows: 6}, {shafts: 5},
    {risingShed: false}, {shaftOrder: [4, 3, 2, 1]}]) {
    const changed = {...identity, ...change};
    assert.throws(() => readReadingBookmark(record, changed), /不一致/u);
    assert.throws(() => readReadingBookmark({...record, identity: changed}, identity), /不一致/u);
  }
});

test('strict schemas reject unknown or missing fields, invalid identities and non-1-based picks', async () => {
  const identity = await createReadingIdentity(source, createPickSheet(source));
  const record = createReadingBookmark(identity, 1);
  for (const change of [{schema: 'other'}, {version: 2}, {version: '1'}, {filename: 'private.wif'},
    {[Symbol('extra')]: true}]) {
    assert.throws(() => readReadingBookmark({...record, ...change}, identity), /书签/u);
  }
  for (const key of Object.keys(record)) {
    const incomplete = {...record};
    delete incomplete[key];
    assert.throws(() => readReadingBookmark(incomplete, identity), /书签/u);
  }
  for (const pick of [0, -1, identity.rows + 1, 1.5, '1', NaN, Infinity, null, undefined, true]) {
    assert.throws(() => createReadingBookmark(identity, pick), /阅读梭号/u);
    assert.throws(() => readReadingBookmark({...record, pick}, identity), /阅读梭号/u);
  }
  const invalid = [{extra: true}, {wifSha256: 'a'.repeat(63)}, {wifSha256: 'A'.repeat(64)},
    {wifSha256: 'g'.repeat(64)}, {wifSha256: 'a'.repeat(64) + '\n'}, {wifSha256: null}, {columns: 0}, {columns: 1025}, {rows: 0},
    {rows: 1025}, {shafts: 0}, {shafts: 513}, {rows: '5'}, {columns: 1.5}, {shafts: Infinity}, {risingShed: 1}];
  for (const change of invalid) {
    const badIdentity = {...identity, ...change};
    assert.throws(() => createReadingBookmark(badIdentity, 1));
    assert.throws(() => readReadingBookmark({...record, identity: badIdentity}, identity));
    assert.throws(() => readReadingBookmark(record, badIdentity));
  }
  for (const key of Object.keys(identity)) {
    const incomplete = {...identity};
    delete incomplete[key];
    assert.throws(() => createReadingBookmark(incomplete, 1), /阅读身份/u);
  }
});

test('accessors, sparse or decorated arrays and non-plain records fail without invoking getters', async () => {
  const sheet = createPickSheet(source);
  const identity = await createReadingIdentity(source, sheet);
  const record = createReadingBookmark(identity, 1);
  let reads = 0;
  const accessor = {enumerable: true, get() { reads += 1; return 1; }};
  const sparse = [1, 2, 3, 4];
  delete sparse[1];
  const orders = [undefined, [], [1, 2, 3], [1, 2, 3, 4, 5], [1, 1, 3, 4], [0, 2, 3, 4],
    [1, 2, 3, 5], [1, 2, 3, '4'], [1, 2, 3, 4.5], sparse, new Uint8Array([1, 2, 3, 4]),
    Object.assign([1, 2, 3, 4], {extra: true}), Object.assign([1, 2, 3, 4], {[Symbol('extra')]: true}),
    Object.defineProperty([1, 2, 3, 4], '0', accessor),
    Object.defineProperty([1, 2, 3, 4], '0', {enumerable: false}),
    Object.setPrototypeOf([1, 2, 3, 4], null)];
  for (const order of orders) {
    await assert.rejects(createReadingIdentity(source, {...sheet, machineOrder: order}));
    assert.throws(() => createReadingBookmark({...identity, shaftOrder: order}, 1));
    assert.throws(() => readReadingBookmark({...record, identity: {...identity, shaftOrder: order}}, identity));
  }
  await assert.rejects(createReadingIdentity(source, Object.defineProperty({...sheet}, 'columns', accessor)), /数据字段/u);
  const identityAccessor = Object.defineProperty({...identity}, 'wifSha256', accessor);
  assert.throws(() => createReadingBookmark(identityAccessor, 1), /数据字段/u);
  assert.throws(() => readReadingBookmark({...record, identity: identityAccessor}, identity), /数据字段/u);
  for (const key of ['identity', 'pick']) {
    assert.throws(() => readReadingBookmark(Object.defineProperty({...record}, key, accessor), identity), /数据字段/u);
  }
  for (const value of [null, [], new Date(), Object.create(record), Object.assign(Object.create(null), record)]) {
    assert.throws(() => readReadingBookmark(value, identity), /普通对象/u);
    assert.throws(() => createReadingBookmark(value, 1), /普通对象/u);
    await assert.rejects(createReadingIdentity(source, value), /普通对象/u);
  }
  assert.equal(reads, 0);
});

test('identity snapshots before hashing and bookmark creation are detached from all input arrays', async () => {
  const order = [4, 3, 2, 1];
  const sheet = createPickSheet(source, 3, {shaftOrder: order});
  const pending = createReadingIdentity(source, sheet);
  sheet.machineOrder[0] = 1;
  sheet.rows = 512;
  const identity = await pending;
  assert.deepEqual(identity.shaftOrder, order);
  assert.equal(identity.rows, 5);
  const record = createReadingBookmark(identity, 2);
  const sibling = createReadingBookmark(identity, 2);
  assert.notEqual(record.identity, identity);
  assert.notEqual(record.identity.shaftOrder, identity.shaftOrder);
  assert.notEqual(record.identity.shaftOrder, sibling.identity.shaftOrder);
  const saved = structuredClone(record);
  Object.freeze(identity.shaftOrder);
  Object.freeze(identity);
  assert.equal(readReadingBookmark(record, identity), 2);
  assert.deepEqual(record, saved);
  record.identity.shaftOrder.reverse();
  assert.deepEqual(identity.shaftOrder, order);
  assert.deepEqual(sibling.identity.shaftOrder, order);
  assert.equal(readReadingBookmark(sibling, identity), 2);
});

test('source, dimension and JSON byte boundaries are enforced with Chinese errors', async () => {
  const sheet = createPickSheet(source);
  const remaining = MAX_WIF_BYTES - Buffer.byteLength(source + ';');
  const boundary = source + ';' + '界'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  assert.equal(Buffer.byteLength(boundary), MAX_WIF_BYTES);
  const identity = await createReadingIdentity(boundary, sheet);
  for (const invalid of [boundary + 'x', 'x'.repeat(MAX_WIF_BYTES + 1)]) {
    await assert.rejects(createReadingIdentity(invalid, sheet), /8 MiB/u);
  }
  for (const invalid of ['', null, [], 1]) {
    await assert.rejects(createReadingIdentity(invalid, sheet), /非空文本/u);
  }
  for (const change of [{columns: 0}, {columns: 1025}, {rows: 0}, {rows: 1025}, {rows: '5'},
    {shafts: 0}, {shafts: 513}, {risingShed: 'yes'}]) {
    await assert.rejects(createReadingIdentity(source, {...sheet, ...change}), /整数|布尔值/u);
  }
  for (const size of [1, 512]) {
    const bounded = {...identity, columns: size, rows: size, shafts: size, risingShed: false,
      shaftOrder: Array.from({length: size}, (_unused, index) => size - index)};
    const record = createReadingBookmark(bounded, size);
    assert.equal(readReadingBookmark(JSON.stringify(record), bounded), size);
  }
  const maximumGrid = {...identity, columns: 1024, rows: 1024};
  assert.equal(readReadingBookmark(JSON.stringify(createReadingBookmark(maximumGrid, 1024)), maximumGrid), 1024);
  const record = createReadingBookmark(identity, 1);
  const json = JSON.stringify(record);
  assert.equal(MAX_READING_BOOKMARK_BYTES, 32768);
  const padded = json + ' '.repeat(MAX_READING_BOOKMARK_BYTES - Buffer.byteLength(json));
  assert.equal(readReadingBookmark(padded, identity), 1);
  assert.throws(() => readReadingBookmark(padded + ' ', identity), /32 KiB/u);
  const unicode = JSON.stringify({...record, schema: '界'.repeat(MAX_READING_BOOKMARK_BYTES / 2)});
  assert.ok(unicode.length < MAX_READING_BOOKMARK_BYTES);
  assert.throws(() => readReadingBookmark(unicode, identity), /32 KiB/u);
  for (const invalid of ['', '{', 'null', '[]', 'true']) {
    assert.throws(() => readReadingBookmark(invalid, identity), /JSON|普通对象/u);
  }
});
