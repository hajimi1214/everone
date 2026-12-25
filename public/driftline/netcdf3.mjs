const listTags = Object.freeze({
  dimensions: 10,
  attributes: 12,
  variables: 11
});

const primitiveTypes = new Map([
  [1, { name: 'BYTE', byteLength: 1, read: (view, offset) => view.getInt8(offset) }],
  [2, { name: 'CHAR', byteLength: 1 }],
  [3, { name: 'SHORT', byteLength: 2, read: (view, offset) => view.getInt16(offset, false) }],
  [4, { name: 'INT', byteLength: 4, read: (view, offset) => view.getInt32(offset, false) }],
  [5, { name: 'FLOAT', byteLength: 4, read: (view, offset) => view.getFloat32(offset, false) }],
  [6, { name: 'DOUBLE', byteLength: 8, read: (view, offset) => view.getFloat64(offset, false) }]
]);

function alignToFour(byteLength) {
  return byteLength + ((4 - byteLength % 4) % 4);
}

function checkedProduct(values, description) {
  let product = 1;
  for (const value of values) {
    product *= value;
    if (!Number.isSafeInteger(product)) {
      throw new RangeError(`${description} is too large.`);
    }
  }
  return product;
}

function decodeText(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

function createReader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  function ensure(byteLength, description) {
    if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > bytes.byteLength - offset) {
      throw new RangeError(`NetCDF3 ${description} exceeds the input length.`);
    }
  }

  return {
    get offset() {
      return offset;
    },
    get remaining() {
      return bytes.byteLength - offset;
    },
    readUint32(description) {
      ensure(4, description);
      const value = view.getUint32(offset, false);
      offset += 4;
      return value;
    },
    readBytes(byteLength, description) {
      ensure(byteLength, description);
      const value = bytes.subarray(offset, offset + byteLength);
      offset += byteLength;
      return value;
    },
    readBytesAt(byteOffset, byteLength, description) {
      if (!Number.isSafeInteger(byteOffset) || byteOffset < 0 || !Number.isSafeInteger(byteLength) || byteLength < 0
        || byteOffset > bytes.byteLength || byteLength > bytes.byteLength - byteOffset) {
        throw new RangeError(`NetCDF3 ${description} exceeds the input length.`);
      }
      return bytes.subarray(byteOffset, byteOffset + byteLength);
    },
    skip(byteLength, description) {
      ensure(byteLength, description);
      offset += byteLength;
    },
    decodeValues(type, data, count, description) {
      if (type.name === 'CHAR') return decodeText(data);
      const dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const values = new Array(count);
      for (let valueIndex = 0; valueIndex < count; valueIndex += 1) {
        values[valueIndex] = type.read(dataView, valueIndex * type.byteLength);
      }
      return values;
    },
    readName(description) {
      const byteLength = this.readUint32(`${description} name length`);
      if (byteLength === 0) throw new RangeError(`NetCDF3 ${description} name is empty.`);
      const encodedName = this.readBytes(byteLength, `${description} name`);
      this.skip(alignToFour(byteLength) - byteLength, `${description} name padding`);
      const name = decodeText(encodedName);
      if (name.includes('\0')) throw new RangeError(`NetCDF3 ${description} name contains a null byte.`);
      return name;
    },
    readListCount(expectedTag, description) {
      const tag = this.readUint32(`${description} list tag`);
      const count = this.readUint32(`${description} list count`);
      if (count === 0) {
        if (tag !== 0) throw new RangeError(`NetCDF3 empty ${description} list has an invalid tag.`);
        return 0;
      }
      if (tag !== expectedTag) throw new RangeError(`NetCDF3 ${description} list has an invalid tag.`);
      return count;
    }
  };
}

function getPrimitiveType(typeCode, description) {
  const type = primitiveTypes.get(typeCode);
  if (!type) throw new RangeError(`NetCDF3 ${description} uses unsupported primitive type ${typeCode}.`);
  return type;
}

function readAttributes(reader, description) {
  const attributeCount = reader.readListCount(listTags.attributes, `${description} attribute`);
  const entries = [];
  const names = new Set();

  for (let attributeIndex = 0; attributeIndex < attributeCount; attributeIndex += 1) {
    const name = reader.readName(`${description} attribute`);
    if (names.has(name)) throw new RangeError(`NetCDF3 ${description} repeats attribute ${name}.`);
    names.add(name);

    const type = getPrimitiveType(reader.readUint32(`${name} type`), `attribute ${name}`);
    const valueCount = reader.readUint32(`${name} value count`);
    const dataLength = checkedProduct([type.byteLength, valueCount], `NetCDF3 attribute ${name}`);
    const data = reader.readBytes(dataLength, `attribute ${name} data`);
    reader.skip(alignToFour(dataLength) - dataLength, `attribute ${name} padding`);
    const decoded = reader.decodeValues(type, data, valueCount, `attribute ${name}`);
    entries.push([name, type.name === 'CHAR' || valueCount !== 1 ? decoded : decoded[0]]);
  }

  return Object.fromEntries(entries);
}

function validateDataRanges(variables, recordCount, headerEnd, byteLength) {
  const recordVariables = variables.filter((variable) => variable.isRecord).sort((left, right) => left.begin - right.begin);
  const fixedVariables = variables.filter((variable) => !variable.isRecord);
  const ranges = [];
  let recordStride = 0;
  let recordBase = null;

  if (recordVariables.length > 0) {
    recordBase = recordVariables[0].begin;
    let expectedBegin = recordBase;
    for (const variable of recordVariables) {
      if (variable.begin !== expectedBegin) {
        throw new RangeError(`NetCDF3 record variable ${variable.name} has a non-contiguous first-record offset.`);
      }
      expectedBegin += variable.vsize;
    }
    recordStride = expectedBegin - recordBase;
    if (recordBase < headerEnd) throw new RangeError('NetCDF3 record data overlaps its header.');
    const recordEnd = recordBase + recordCount * recordStride;
    if (!Number.isSafeInteger(recordEnd) || recordEnd > byteLength) {
      throw new RangeError('NetCDF3 record data exceeds the input length.');
    }
    if (recordCount > 0 && recordStride > 0) ranges.push({ start: recordBase, end: recordEnd, name: 'record data' });
  } else if (recordCount !== 0) {
    throw new RangeError('NetCDF3 declares records without a record variable.');
  }

  for (const variable of fixedVariables) {
    const end = variable.begin + variable.vsize;
    if (!Number.isSafeInteger(end) || variable.begin < headerEnd || end > byteLength) {
      throw new RangeError(`NetCDF3 variable ${variable.name} exceeds the input length or overlaps its header.`);
    }
    if (variable.vsize > 0) ranges.push({ start: variable.begin, end, name: variable.name });
  }

  ranges.sort((left, right) => left.start - right.start);
  for (let rangeIndex = 1; rangeIndex < ranges.length; rangeIndex += 1) {
    if (ranges[rangeIndex].start < ranges[rangeIndex - 1].end) {
      throw new RangeError(`NetCDF3 data regions ${ranges[rangeIndex - 1].name} and ${ranges[rangeIndex].name} overlap.`);
    }
  }

  return { recordVariables, recordStride };
}

function readVariableValues(reader, variable, recordStride, recordCount) {
  if (!variable.isRecord) {
    const dataLength = variable.elementCount * variable.type.byteLength;
    const data = reader.readBytesAt(variable.begin, dataLength, `variable ${variable.name}`);
    return reader.decodeValues(variable.type, data, variable.elementCount, `variable ${variable.name}`);
  }

  const valuesPerRecord = checkedProduct(variable.shape.slice(1), `NetCDF3 variable ${variable.name} record`);
  const bytesPerRecord = valuesPerRecord * variable.type.byteLength;
  const values = variable.type.name === 'CHAR' ? new Uint8Array(bytesPerRecord * recordCount) : [];
  for (let recordIndex = 0; recordIndex < recordCount; recordIndex += 1) {
    const offset = variable.begin + recordIndex * recordStride;
    const data = reader.readBytesAt(offset, bytesPerRecord, `variable ${variable.name} record ${recordIndex}`);
    if (variable.type.name === 'CHAR') {
      values.set(data, recordIndex * bytesPerRecord);
    } else {
      const recordValues = reader.decodeValues(variable.type, data, valuesPerRecord, `variable ${variable.name}`);
      for (const value of recordValues) values.push(value);
    }
  }
  return variable.type.name === 'CHAR' ? decodeText(values) : values;
}

export function parseNetCDF3(input) {
  let bytes;
  if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (input instanceof Uint8Array) {
    bytes = input;
  } else {
    throw new TypeError('NetCDF3 输入必须是 ArrayBuffer 或 Uint8Array。');
  }
  if (bytes.byteLength < 4) throw new RangeError('NetCDF3 文件头不完整。');
  if (bytes[0] !== 0x43 || bytes[1] !== 0x44 || bytes[2] !== 0x46) {
    throw new RangeError('输入不是 NetCDF CDF 文件。');
  }
  if (bytes[3] !== 0x01) throw new RangeError(`不支持 NetCDF CDF 版本 ${bytes[3]}；仅支持 CDF1。`);

  const reader = createReader(bytes);
  reader.skip(4, 'magic');
  const recordCount = reader.readUint32('record count');
  if (recordCount === 0xffffffff) throw new RangeError('不支持 record count 未定的流式 NetCDF 文件。');

  const dimensionCount = reader.readListCount(listTags.dimensions, 'dimension');
  const dimensionDefinitions = [];
  const dimensionNames = new Set();
  for (let dimensionIndex = 0; dimensionIndex < dimensionCount; dimensionIndex += 1) {
    const name = reader.readName('dimension');
    if (dimensionNames.has(name)) throw new RangeError(`NetCDF3 repeats dimension ${name}.`);
    dimensionNames.add(name);
    dimensionDefinitions.push({ name, length: reader.readUint32(`${name} length`) });
  }

  const unlimitedIndices = dimensionDefinitions
    .map((dimension, dimensionIndex) => dimension.length === 0 ? dimensionIndex : -1)
    .filter((dimensionIndex) => dimensionIndex !== -1);
  if (unlimitedIndices.length > 1) {
    throw new RangeError('NetCDF3 must have at most one unlimited dimension.');
  }
  if (unlimitedIndices.length === 0 && recordCount !== 0) {
    throw new RangeError('NetCDF3 record count is nonzero without an unlimited dimension.');
  }

  const unlimitedDimensionIndex = unlimitedIndices[0] ?? -1;
  const dimensions = Object.fromEntries(dimensionDefinitions.map((dimension, dimensionIndex) => [
    dimension.name, dimensionIndex === unlimitedDimensionIndex ? recordCount : dimension.length
  ]));
  const globalAttributes = readAttributes(reader, 'global');
  const variableCount = reader.readListCount(listTags.variables, 'variable');
  const variableDefinitions = [];
  const variableNames = new Set();

  for (let variableIndex = 0; variableIndex < variableCount; variableIndex += 1) {
    const name = reader.readName('variable');
    if (variableNames.has(name)) throw new RangeError(`NetCDF3 repeats variable ${name}.`);
    variableNames.add(name);
    const dimensionIdCount = reader.readUint32(`${name} dimension count`);
    if (dimensionIdCount > dimensionDefinitions.length) {
      throw new RangeError(`NetCDF3 variable ${name} has too many dimensions.`);
    }
    const dimensionIds = [];
    for (let dimensionIndex = 0; dimensionIndex < dimensionIdCount; dimensionIndex += 1) {
      const dimensionId = reader.readUint32(`${name} dimension id`);
      if (dimensionId >= dimensionDefinitions.length) {
        throw new RangeError(`NetCDF3 variable ${name} references an unknown dimension.`);
      }
      dimensionIds.push(dimensionId);
    }
    const attributes = readAttributes(reader, `variable ${name}`);
    const type = getPrimitiveType(reader.readUint32(`${name} type`), `variable ${name}`);
    const vsize = reader.readUint32(`${name} size`);
    if (vsize === 0xffffffff) throw new RangeError(`NetCDF3 variable ${name} exceeds CDF1 size limits.`);
    const begin = reader.readUint32(`${name} offset`);
    const shape = dimensionIds.map((dimensionId) => dimensions[dimensionDefinitions[dimensionId].name]);
    const isRecord = dimensionIds.includes(unlimitedDimensionIndex) && unlimitedDimensionIndex !== -1;
    if (isRecord && dimensionIds[0] !== unlimitedDimensionIndex) {
      throw new RangeError(`NetCDF3 variable ${name} places its unlimited dimension after the first dimension.`);
    }
    const elementCount = checkedProduct(shape, `NetCDF3 variable ${name}`);
    const perRecordElementCount = isRecord ? checkedProduct(shape.slice(1), `NetCDF3 variable ${name} record`) : elementCount;
    const expectedSize = perRecordElementCount * type.byteLength;
    const paddedSize = alignToFour(expectedSize);
    const unpaddedSingleByteRecord = isRecord
      && ['BYTE', 'CHAR'].includes(type.name)
      && variableCount === 1
      && vsize === expectedSize;
    if (vsize !== paddedSize && !unpaddedSingleByteRecord) {
      throw new RangeError(`NetCDF3 variable ${name} has an invalid padded size.`);
    }
    variableDefinitions.push({
      name,
      type,
      dimensionIds,
      dimensions: dimensionIds.map((dimensionId) => dimensionDefinitions[dimensionId].name),
      shape,
      elementCount,
      isRecord,
      attributes,
      vsize,
      begin
    });
  }

  const headerEnd = reader.offset;
  const { recordStride } = validateDataRanges(variableDefinitions, recordCount, headerEnd, bytes.byteLength);
  const variables = Object.fromEntries(variableDefinitions.map((variable) => [variable.name, {
    type: variable.type.name,
    dimensions: variable.dimensions,
    shape: variable.shape,
    values: readVariableValues(reader, variable, recordStride, recordCount),
    attributes: variable.attributes
  }]));

  return { recordCount, dimensions, globalAttributes, variables };
}
