import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import test from 'node:test';
import { parseWaytrace } from '../public/waytrace/pbf.mjs';

const textEncoder = new TextEncoder();

function concatenate(...chunks) {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function encodeVarint(value) {
  let remaining = value < 0n ? BigInt.asUintN(64, value) : value;
  const bytes = [];
  do {
    const byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    bytes.push(byte | (remaining === 0n ? 0 : 0x80));
  } while (remaining !== 0n);
  return Uint8Array.from(bytes);
}

function encodeTag(fieldNumber, wireType) {
  return encodeVarint(BigInt(fieldNumber * 8 + wireType));
}

function encodeVarintField(fieldNumber, value) {
  return concatenate(encodeTag(fieldNumber, 0), encodeVarint(value));
}

function encodeBytesField(fieldNumber, value) {
  return concatenate(encodeTag(fieldNumber, 2), encodeVarint(BigInt(value.length)), value);
}

function encodePackedSint64(fieldNumber, values) {
  const encoded = values.map((value) => encodeVarint((value << 1n) ^ (value >> 63n)));
  return encodeBytesField(fieldNumber, concatenate(...encoded));
}

function encodePackedUint32(fieldNumber, values) {
  return encodeBytesField(fieldNumber, concatenate(...values.map(encodeVarint)));
}

function message(...fields) {
  return concatenate(...fields);
}

function frame(type, primitiveBlock, compression = 'zlib') {
  const blobPayload = compression === 'raw'
    ? message(encodeBytesField(1, primitiveBlock), encodeVarintField(2, BigInt(primitiveBlock.length)))
    : message(encodeVarintField(2, BigInt(primitiveBlock.length)), encodeBytesField(3, deflateSync(primitiveBlock)));
  const header = message(
    encodeBytesField(1, textEncoder.encode(type)),
    encodeVarintField(3, BigInt(blobPayload.length))
  );
  const prefix = new Uint8Array(4);
  new DataView(prefix.buffer).setUint32(0, header.length, false);
  return {
    bytes: concatenate(prefix, header, blobPayload),
    blobDataOffset: prefix.length + header.length,
    headerLength: header.length
  };
}

function createFixture() {
  const stringTable = message(
    encodeBytesField(1, textEncoder.encode('highway')),
    encodeBytesField(1, textEncoder.encode('residential'))
  );
  const dense = message(
    encodePackedSint64(1, [100n, 5n, -2n]),
    encodePackedSint64(8, [530000000n, 10n, -5n]),
    encodePackedSint64(9, [88000000n, 2n, -1n])
  );
  const wayRefPayload = Uint8Array.from([0xc8, 0x01, 0x0a, 0x03]);
  const way = message(
    encodeVarintField(1, 42n),
    encodePackedUint32(2, [0n]),
    encodePackedUint32(3, [1n]),
    encodeBytesField(8, wayRefPayload)
  );
  const group = message(encodeBytesField(2, dense), encodeBytesField(3, way));
  const primitiveBlock = message(
    encodeBytesField(1, stringTable),
    encodeBytesField(2, group),
    encodeVarintField(17, 100n),
    encodeVarintField(19, 1000000n),
    encodeVarintField(20, -2000000n)
  );
  return {
    primitiveBlock,
    wayRefPayload,
    zlib: frame('OSMData', primitiveBlock),
    raw: frame('OSMData', primitiveBlock, 'raw')
  };
}

function indexOfBytes(haystack, needle) {
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    if (needle.every((byte, index) => haystack[start + index] === byte)) return start;
  }
  return -1;
}

function lastIndexOfBytes(haystack, needle) {
  for (let start = haystack.length - needle.length; start >= 0; start -= 1) {
    if (needle.every((byte, index) => haystack[start + index] === byte)) return start;
  }
  return -1;
}

test('parses zlib DenseNodes and Way deltas with raw-byte evidence', async () => {
  const fixture = createFixture();
  const refPayloadOffset = lastIndexOfBytes(fixture.primitiveBlock, fixture.wayRefPayload);
  assert.ok(refPayloadOffset >= 0);
  const parsed = await parseWaytrace(fixture.zlib.bytes, 42n);

  assert.deepEqual(parsed.way, {
    id: '42',
    tags: { highway: 'residential' },
    refDeltas: ['100', '5', '-2'],
    refs: ['100', '105', '103'],
    points: [
      { id: '100', lat: 53.001, lon: 8.798 },
      { id: '105', lat: 53.001001, lon: 8.7980002 },
      { id: '103', lat: 53.0010005, lon: 8.7980001 }
    ],
    absolutePoints: [{ id: '100', lat: 53.001, lon: 8.798 }, null, null],
    refVarints: [
      { hex: 'c801', primitiveBlockOffset: refPayloadOffset, packed: true },
      { hex: '0a', primitiveBlockOffset: refPayloadOffset + 2, packed: true },
      { hex: '03', primitiveBlockOffset: refPayloadOffset + 3, packed: true }
    ],
    source: { blobIndex: 0, blobOffset: 0, blobDataOffset: fixture.zlib.blobDataOffset }
  });
  assert.deepEqual(parsed.denseExample, {
    granularity: 100,
    latOffset: '1000000',
    lonOffset: '-2000000',
    rows: [
      { idDelta: '100', id: '100', latDelta: '530000000', latValue: '530000000', lonDelta: '88000000', lonValue: '88000000', id: '100', lat: 53.001, lon: 8.798 },
      { idDelta: '5', id: '105', latDelta: '10', latValue: '530000010', lonDelta: '2', lonValue: '88000002', id: '105', lat: 53.001001, lon: 8.7980002 }
    ]
  });
  assert.deepEqual(parsed.counts, { blobs: 1, primitiveGroups: 1, ways: 1, nodes: 3, correctHits: 3, absoluteHits: 1 });
});

test('accepts raw Blob and ArrayBuffer input', async () => {
  const fixture = createFixture();
  const exactBuffer = fixture.raw.bytes.buffer.slice(
    fixture.raw.bytes.byteOffset, fixture.raw.bytes.byteOffset + fixture.raw.bytes.byteLength
  );
  const parsed = await parseWaytrace(exactBuffer, 42n);
  assert.deepEqual(parsed.way.refs, ['100', '105', '103']);
  assert.equal(parsed.way.refVarints[0].hex, 'c801');
});

test('decodes ordinary Node.id as sint64 while Way.id remains int64', async () => {
  const node = message(
    encodeVarintField(1, 200n),
    encodeVarintField(8, 1060000000n),
    encodeVarintField(9, 176000000n)
  );
  const way = message(encodeVarintField(1, 42n), encodePackedSint64(8, [100n]));
  const primitiveBlock = message(
    encodeBytesField(1, new Uint8Array()),
    encodeBytesField(2, message(encodeBytesField(1, node), encodeBytesField(3, way)))
  );
  const parsed = await parseWaytrace(frame('OSMData', primitiveBlock, 'raw').bytes, 42n);

  assert.equal(parsed.way.id, '42');
  assert.deepEqual(parsed.way.refs, ['100']);
  assert.deepEqual(parsed.way.points, [{ id: '100', lat: 53, lon: 8.8 }]);
  assert.deepEqual(parsed.way.absolutePoints, parsed.way.points);
  assert.equal(parsed.denseExample, null);
  assert.deepEqual(parsed.counts, { blobs: 1, primitiveGroups: 1, ways: 1, nodes: 1, correctHits: 1, absoluteHits: 1 });
});

test('parses the archived Bremen counterexample end to end', async () => {
  const bytes = new Uint8Array(await readFile(new URL('../public/waytrace/data/bremen-latest.osm.pbf', import.meta.url)));
  const parsed = await parseWaytrace(bytes);

  assert.equal(parsed.way.id, '3999478');
  assert.equal(parsed.way.tags.name, 'Lilienthaler Heerstraße');
  assert.deepEqual(parsed.way.refDeltas, ['20958823', '12090238926', '-12090223847']);
  assert.deepEqual(parsed.way.refs, ['20958823', '12111197749', '20973902']);
  assert.deepEqual(parsed.way.points.map((point) => point?.id ?? null), ['20958823', '12111197749', '20973902']);
  assert.deepEqual(parsed.way.absolutePoints.map((point) => point?.id ?? null), ['20958823', null, null]);
  assert.deepEqual(parsed.way.refVarints.map((entry) => entry.hex), ['ceb9fe13', '9c9f938a5a', 'cdb3918a5a']);
  assert.deepEqual(parsed.denseExample.rows.slice(0, 2).map((row) => [row.id, row.latValue, row.lonValue]), [
    ['125799', '530749415', '87868047'],
    ['125800', '530719320', '87840591']
  ]);
  assert.deepEqual(parsed.counts, { blobs: 253, primitiveGroups: 252, ways: 330195, nodes: 1670714, correctHits: 3, absoluteHits: 1 });
});

test('rejects truncation, unknown wire types and unknown compression', async () => {
  const fixture = createFixture();
  await assert.rejects(
    parseWaytrace(fixture.zlib.bytes.subarray(0, fixture.zlib.bytes.length - 1), 42n),
    (error) => error.code === 'PBF_TRUNCATED'
  );

  const unknownWireHeader = Uint8Array.from([0x0b]);
  const unknownWirePrefix = new Uint8Array(4);
  new DataView(unknownWirePrefix.buffer).setUint32(0, unknownWireHeader.length, false);
  await assert.rejects(
    parseWaytrace(concatenate(unknownWirePrefix, unknownWireHeader), 42n),
    (error) => error.code === 'PBF_UNKNOWN_WIRE_TYPE'
  );

  const unknownCompressionBlob = message(encodeBytesField(4, Uint8Array.of(1)));
  const unknownCompressionHeader = message(
    encodeBytesField(1, textEncoder.encode('OSMData')),
    encodeVarintField(3, BigInt(unknownCompressionBlob.length))
  );
  const prefix = new Uint8Array(4);
  new DataView(prefix.buffer).setUint32(0, unknownCompressionHeader.length, false);
  await assert.rejects(
    parseWaytrace(concatenate(prefix, unknownCompressionHeader, unknownCompressionBlob), 42n),
    (error) => error.code === 'PBF_UNKNOWN_COMPRESSION'
  );
});
