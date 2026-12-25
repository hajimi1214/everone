const maximumBlobBytes = 32 * 1024 * 1024;
const minimumInt64 = -(1n << 63n);
const maximumInt64 = (1n << 63n) - 1n;
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function fail(code, description) {
  const error = new RangeError(`PBF ${description}`);
  error.code = code;
  throw error;
}

function createReader(bytes, description) {
  let offset = 0;
  return {
    bytes,
    get offset() { return offset; },
    get remaining() { return bytes.length - offset; },
    take(length) {
      if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - offset) {
        fail('PBF_TRUNCATED', `${description}: truncated bytes at ${offset}.`);
      }
      const value = bytes.subarray(offset, offset + length);
      offset += length;
      return value;
    },
    varint() {
      let value = 0n;
      for (let byteIndex = 0; byteIndex < 10; byteIndex += 1) {
        if (offset === bytes.length) fail('PBF_TRUNCATED', `${description}: truncated varint.`);
        const byte = bytes[offset++];
        if (byteIndex === 9 && byte > 1) {
          fail('PBF_INVALID_VARINT', `${description}: varint exceeds uint64.`);
        }
        value |= BigInt(byte & 127) << BigInt(byteIndex * 7);
        if (byte < 128) return value;
      }
      fail('PBF_INVALID_VARINT', `${description}: varint exceeds ten bytes.`);
    },
    delimited() {
      const length = this.varint();
      if (length > BigInt(this.remaining)) fail('PBF_TRUNCATED', `${description}: truncated length-delimited field.`);
      return this.take(Number(length));
    },
    field() {
      const tag = this.varint();
      if (tag > 0xffffffffn || tag < 8n) fail('PBF_INVALID_FIELD', `${description}: invalid field tag.`);
      const wireType = Number(tag & 7n);
      if (![0, 1, 2, 5].includes(wireType)) {
        fail('PBF_UNKNOWN_WIRE_TYPE', `${description}: unknown wire type ${wireType}.`);
      }
      return { number: Number(tag >> 3n), wireType };
    },
    skip(wireType) {
      if (wireType === 0) this.varint();
      else if (wireType === 1) this.take(8);
      else if (wireType === 2) this.delimited();
      else if (wireType === 5) this.take(4);
      else fail('PBF_UNKNOWN_WIRE_TYPE', `${description}: unknown wire type ${wireType}.`);
    }
  };
}

function requireWire(field, wireType, description) {
  if (field.wireType !== wireType) fail('PBF_INVALID_FIELD', `${description}: expected wire type ${wireType}.`);
}

function unsignedInt32(value, description) {
  if (value > 0xffffffffn) fail('PBF_INVALID_FIELD', `${description}: exceeds uint32.`);
  return Number(value);
}

function positiveInt32(value, description, allowZero = false) {
  if (value > 0x7fffffffn || value < (allowZero ? 0n : 1n)) {
    fail('PBF_INVALID_FIELD', `${description}: invalid int32.`);
  }
  return Number(value);
}

function zigzag(value) {
  return (value >> 1n) ^ -(value & 1n);
}

function addInt64(previous, delta, description) {
  const value = previous + delta;
  if (value < minimumInt64 || value > maximumInt64) fail('PBF_INTEGER_OVERFLOW', `${description}: cumulative int64 overflow.`);
  return value;
}

function readRepeated(reader, field, convert, output, spans) {
  const packed = field.wireType === 2;
  if (!packed && field.wireType !== 0) fail('PBF_INVALID_FIELD', `field ${field.number}: expected packed or scalar varint.`);
  const values = packed ? createReader(reader.delimited(), `packed field ${field.number}`) : reader;
  do {
    if (packed && values.remaining === 0) break;
    const start = values.offset;
    output.push(convert(values.varint()));
    if (spans) spans.push({ bytes: values.bytes.subarray(start, values.offset), packed });
  } while (packed && values.remaining > 0);
}

function parseBlobHeader(bytes) {
  const reader = createReader(bytes, 'BlobHeader');
  let type;
  let dataSize;
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 1) {
      requireWire(field, 2, 'BlobHeader.type');
      type = textDecoder.decode(reader.delimited());
    } else if (field.number === 3) {
      requireWire(field, 0, 'BlobHeader.datasize');
      dataSize = positiveInt32(reader.varint(), 'BlobHeader.datasize');
    } else reader.skip(field.wireType);
  }
  if (!type || dataSize === undefined) fail('PBF_INVALID_FIELD', 'BlobHeader requires type and datasize.');
  if (dataSize > maximumBlobBytes) fail('PBF_INVALID_LENGTH', 'Blob exceeds 32 MiB.');
  return { type, dataSize };
}

async function inflateZlib(bytes, expectedSize) {
  if (typeof DecompressionStream !== 'function') {
    fail('PBF_ZLIB_UNAVAILABLE', 'zlib requires native DecompressionStream.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > expectedSize) {
        await reader.cancel();
        fail('PBF_INVALID_LENGTH', 'zlib output exceeds raw_size.');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error.code?.startsWith('PBF_')) throw error;
    fail('PBF_INVALID_ZLIB', `zlib decompression failed: ${error.message}`);
  } finally {
    reader.releaseLock();
  }
  if (length !== expectedSize) fail('PBF_INVALID_LENGTH', 'zlib output does not match raw_size.');
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

async function parseBlob(bytes) {
  const reader = createReader(bytes, 'Blob');
  let raw;
  let compressed;
  let rawSize;
  let payloadCount = 0;
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 2) {
      requireWire(field, 0, 'Blob.raw_size');
      rawSize = positiveInt32(reader.varint(), 'Blob.raw_size', true);
    } else if (field.number === 1 || field.number === 3) {
      requireWire(field, 2, 'Blob payload');
      const payload = reader.delimited();
      if (field.number === 1) raw = payload;
      else compressed = payload;
      payloadCount += 1;
    } else if (field.number >= 4 && field.number <= 7) {
      fail('PBF_UNKNOWN_COMPRESSION', `unsupported Blob compression field ${field.number}.`);
    } else reader.skip(field.wireType);
  }
  if (payloadCount === 0) fail('PBF_UNKNOWN_COMPRESSION', 'Blob has no raw or zlib payload.');
  if (payloadCount !== 1) fail('PBF_INVALID_FIELD', 'Blob has multiple payloads.');
  if (rawSize > maximumBlobBytes || raw?.length > maximumBlobBytes) fail('PBF_INVALID_LENGTH', 'raw Blob exceeds 32 MiB.');
  if (raw !== undefined) {
    if (rawSize !== undefined && raw.length !== rawSize) fail('PBF_INVALID_LENGTH', 'raw payload does not match raw_size.');
    return raw;
  }
  if (rawSize === undefined) fail('PBF_INVALID_FIELD', 'zlib Blob requires raw_size.');
  return inflateZlib(compressed, rawSize);
}

function parsePrimitiveBlock(bytes) {
  const reader = createReader(bytes, 'PrimitiveBlock');
  const groups = [];
  let stringTable;
  let granularity = 100n;
  let latOffset = 0n;
  let lonOffset = 0n;
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 1 || field.number === 2) {
      requireWire(field, 2, 'PrimitiveBlock message');
      const message = reader.delimited();
      if (field.number === 1) stringTable = message;
      else groups.push(message);
    } else if (field.number === 17) {
      requireWire(field, 0, 'PrimitiveBlock.granularity');
      granularity = BigInt(positiveInt32(reader.varint(), 'PrimitiveBlock.granularity'));
    } else if (field.number === 19 || field.number === 20) {
      requireWire(field, 0, 'PrimitiveBlock offset');
      const value = BigInt.asIntN(64, reader.varint());
      if (field.number === 19) latOffset = value;
      else lonOffset = value;
    } else reader.skip(field.wireType);
  }
  if (stringTable === undefined) fail('PBF_INVALID_FIELD', 'PrimitiveBlock requires stringtable.');
  return { bytes, groups, stringTable, granularity, latOffset, lonOffset };
}

function visitGroup(bytes, visitors = {}) {
  const reader = createReader(bytes, 'PrimitiveGroup');
  let containsNodes = false;
  while (reader.remaining) {
    const field = reader.field();
    if (field.number >= 1 && field.number <= 3) {
      requireWire(field, 2, 'PrimitiveGroup entity');
      const entity = reader.delimited();
      if (field.number === 1) { containsNodes = true; visitors.node?.(entity); }
      else if (field.number === 2) { containsNodes = true; visitors.dense?.(entity); }
      else visitors.way?.(entity);
    } else reader.skip(field.wireType);
  }
  return containsNodes;
}

function parseStringTable(bytes) {
  const reader = createReader(bytes, 'StringTable');
  const strings = [];
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 1) {
      requireWire(field, 2, 'StringTable.s');
      strings.push(textDecoder.decode(reader.delimited()));
    } else reader.skip(field.wireType);
  }
  return strings;
}

function parseWay(bytes, wayId, block, source) {
  const reader = createReader(bytes, 'Way');
  let id;
  const keys = [];
  const values = [];
  const refDeltas = [];
  const spans = [];
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 1) {
      requireWire(field, 0, 'Way.id');
      id = BigInt.asIntN(64, reader.varint());
    } else if (field.number === 2 || field.number === 3) {
      readRepeated(reader, field, (value) => unsignedInt32(value, 'Way tag index'), field.number === 2 ? keys : values);
    } else if (field.number === 8) {
      readRepeated(reader, field, zigzag, refDeltas, id === undefined || id === wayId ? spans : null);
    } else reader.skip(field.wireType);
  }
  if (id === undefined) fail('PBF_INVALID_FIELD', 'Way requires id.');
  if (keys.length !== values.length) fail('PBF_INVALID_FIELD', 'Way keys/vals lengths differ.');
  if (id !== wayId) return null;
  const strings = parseStringTable(block.stringTable);
  const tags = Object.fromEntries(keys.map((key, index) => {
    if (key >= strings.length || values[index] >= strings.length) fail('PBF_INVALID_FIELD', 'Way tag index exceeds StringTable.');
    return [strings[key], strings[values[index]]];
  }));
  let current = 0n;
  const refs = refDeltas.map((delta) => { current = addInt64(current, delta, 'Way.refs'); return current; });
  const refVarints = spans.map((span) => ({
    hex: Array.from(span.bytes, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    primitiveBlockOffset: span.bytes.byteOffset - block.bytes.byteOffset,
    packed: span.packed
  }));
  return { id, tags, refDeltas, refs, refVarints, source };
}

function coordinates(id, latValue, lonValue, block) {
  return {
    id: id.toString(),
    lat: Number(block.latOffset + block.granularity * latValue) / 1e9,
    lon: Number(block.lonOffset + block.granularity * lonValue) / 1e9
  };
}

function parseDenseNodes(bytes, block, state) {
  const reader = createReader(bytes, 'DenseNodes');
  const idDeltas = [];
  const latDeltas = [];
  const lonDeltas = [];
  while (reader.remaining) {
    const field = reader.field();
    if ([1, 8, 9].includes(field.number)) {
      const output = field.number === 1 ? idDeltas : field.number === 8 ? latDeltas : lonDeltas;
      readRepeated(reader, field, zigzag, output);
    } else reader.skip(field.wireType);
  }
  if (idDeltas.length !== latDeltas.length || idDeltas.length !== lonDeltas.length) {
    fail('PBF_INVALID_DENSE_NODES', 'DenseNodes id/lat/lon lengths differ.');
  }
  const exampleRows = state.denseExample === null ? [] : null;
  if (exampleRows) {
    state.denseExample = { granularity: Number(block.granularity), latOffset: block.latOffset.toString(), lonOffset: block.lonOffset.toString(), rows: exampleRows };
  }
  let id = 0n;
  let latValue = 0n;
  let lonValue = 0n;
  for (let index = 0; index < idDeltas.length; index += 1) {
    id = addInt64(id, idDeltas[index], 'DenseNodes.id');
    latValue = addInt64(latValue, latDeltas[index], 'DenseNodes.lat');
    lonValue = addInt64(lonValue, lonDeltas[index], 'DenseNodes.lon');
    if (state.wanted.has(id)) state.points.set(id, coordinates(id, latValue, lonValue, block));
    if (exampleRows && index < 2) {
      exampleRows.push({
        idDelta: idDeltas[index].toString(), id: id.toString(),
        latDelta: latDeltas[index].toString(), latValue: latValue.toString(),
        lonDelta: lonDeltas[index].toString(), lonValue: lonValue.toString(),
        ...coordinates(id, latValue, lonValue, block)
      });
    }
  }
  state.counts.nodes += idDeltas.length;
}

function parseNode(bytes, block, state) {
  const reader = createReader(bytes, 'Node');
  const values = new Map();
  while (reader.remaining) {
    const field = reader.field();
    if (field.number === 1) {
      requireWire(field, 0, 'Node.id');
      values.set(field.number, zigzag(reader.varint()));
    } else if (field.number === 8 || field.number === 9) {
      requireWire(field, 0, 'Node coordinate');
      values.set(field.number, zigzag(reader.varint()));
    } else reader.skip(field.wireType);
  }
  if (![1, 8, 9].every((field) => values.has(field))) fail('PBF_INVALID_FIELD', 'Node requires id, lat and lon.');
  const id = values.get(1);
  if (state.wanted.has(id)) state.points.set(id, coordinates(id, values.get(8), values.get(9), block));
  state.counts.nodes += 1;
}

/**
 * 解析 Uint8Array/ArrayBuffer；wayId 必须是 bigint。结果可以直接 JSON.stringify：
 * ID、差分、累计整数均为十进制字符串；points/absolutePoints 中未命中为 null。
 * absolutePoints 直接把有符号差分当 ID 查找，不对负数取绝对值。counts.nodes 计记录数。
 * refVarints.hex 来自解压后原字节；primitiveBlockOffset 相对此 PrimitiveBlock 起点。
 * source.blobOffset 指文件的四字节帧长度前缀；blobDataOffset 指序列化 Blob 起点。
 * 畸形文件抛带 PBF_* code 的 RangeError；未找到目标为 PBF_WAY_NOT_FOUND。
 */
export async function parseWaytrace(input, wayId = 3999478n) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  if (!(bytes instanceof Uint8Array)) throw new TypeError('PBF input must be Uint8Array or ArrayBuffer.');
  if (typeof wayId !== 'bigint') throw new TypeError('PBF wayId must be bigint.');
  if (wayId < minimumInt64 || wayId > maximumInt64) fail('PBF_INVALID_FIELD', 'wayId exceeds int64.');
  if (bytes.length === 0) fail('PBF_TRUNCATED', 'empty input.');
  const file = createReader(bytes, 'file');
  const counts = { blobs: 0, primitiveGroups: 0, ways: 0, nodes: 0, correctHits: 0, absoluteHits: 0 };
  const nodeBlobs = [];
  let selectedWay = null;
  while (file.remaining) {
    const blobOffset = file.offset;
    const prefix = file.take(4);
    const headerLength = new DataView(prefix.buffer, prefix.byteOffset, 4).getUint32(0, false);
    if (headerLength === 0 || headerLength >= 65536) fail('PBF_INVALID_LENGTH', 'BlobHeader must be between 1 and 65535 bytes.');
    const header = parseBlobHeader(file.take(headerLength));
    const blobDataOffset = file.offset;
    const blobBytes = file.take(header.dataSize);
    const payload = await parseBlob(blobBytes);
    const source = { blobIndex: counts.blobs, blobOffset, blobDataOffset };
    counts.blobs += 1;
    if (header.type !== 'OSMData') continue;
    const block = parsePrimitiveBlock(payload);
    let containsNodes = false;
    for (const group of block.groups) {
      counts.primitiveGroups += 1;
      const hasNodes = visitGroup(group, { way(wayBytes) {
        counts.ways += 1;
        const way = parseWay(wayBytes, wayId, block, source);
        if (way) {
          if (selectedWay) fail('PBF_DUPLICATE_WAY', `multiple ways have id ${wayId}.`);
          selectedWay = way;
        }
      } });
      containsNodes ||= hasNodes;
    }
    if (containsNodes) nodeBlobs.push(blobBytes);
  }
  const state = {
    wanted: new Set(selectedWay ? [...selectedWay.refs, ...selectedWay.refDeltas] : []),
    points: new Map(), denseExample: null, counts
  };
  for (const blobBytes of nodeBlobs) {
    const block = parsePrimitiveBlock(await parseBlob(blobBytes));
    for (const group of block.groups) {
      visitGroup(group, {
        dense: (denseBytes) => parseDenseNodes(denseBytes, block, state),
        node: (nodeBytes) => parseNode(nodeBytes, block, state)
      });
    }
  }
  if (!selectedWay) fail('PBF_WAY_NOT_FOUND', `way ${wayId} was not found.`);
  const points = selectedWay.refs.map((ref) => state.points.get(ref) ?? null);
  const absolutePoints = selectedWay.refDeltas.map((ref) => state.points.get(ref) ?? null);
  counts.correctHits = points.filter((point) => point !== null).length;
  counts.absoluteHits = absolutePoints.filter((point) => point !== null).length;
  return {
    way: {
      id: selectedWay.id.toString(), tags: selectedWay.tags,
      refDeltas: selectedWay.refDeltas.map(String), refs: selectedWay.refs.map(String),
      points, absolutePoints, refVarints: selectedWay.refVarints, source: selectedWay.source
    },
    denseExample: state.denseExample, counts
  };
}
