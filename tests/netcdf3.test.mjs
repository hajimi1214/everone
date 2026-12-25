import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseNetCDF3 } from '../public/driftline/netcdf3.mjs';

const profileFiles = [
  { cycle: 10, name: 'D3901907_010.nc', pressure: 3.4, rawSalinity: 37.57, salinity: 37.5695, qc: '1' },
  { cycle: 50, name: 'D3901907_050.nc', pressure: 3.5, rawSalinity: 37.777, salinity: 37.773731, qc: '1' },
  { cycle: 120, name: 'D3901907_120.nc', pressure: 3.5, rawSalinity: 37.392, salinity: null, qc: '4' }
];

async function readProfile(name) {
  return new Uint8Array(await readFile(new URL(`../public/driftline/data/${name}`, import.meta.url)));
}

test('parses each supplied Argo CDF1 profile and its core variables', async (context) => {
  for (const profile of profileFiles) {
    await context.test(`cycle ${profile.cycle}`, async () => {
      const bytes = await readProfile(profile.name);
      assert.deepEqual([...bytes.subarray(0, 4)], [0x43, 0x44, 0x46, 0x01]);
      const parsed = parseNetCDF3(bytes);
      const { variables, dimensions } = parsed;
      assert.equal(parsed.recordCount, 4);
      assert.equal(dimensions.N_HISTORY, 4);
      assert.equal(dimensions.N_PROF, 2);
      assert.ok(Number.isInteger(dimensions.N_LEVELS) && dimensions.N_LEVELS > 0);
      assert.deepEqual(variables.CYCLE_NUMBER.values, [profile.cycle, profile.cycle]);
      assert.deepEqual(variables.CYCLE_NUMBER.shape, [2]);
      assert.equal(variables.DATA_MODE.values, 'DR');
      assert.deepEqual(variables.DATA_MODE.shape, [2]);
      assert.equal(variables.HISTORY_DATE.shape[0], parsed.recordCount);
      assert.equal(variables.HISTORY_DATE.values.length, parsed.recordCount * dimensions.N_PROF * dimensions.DATE_TIME);

      for (const name of ['PRES', 'PRES_ADJUSTED', 'PRES_ADJUSTED_QC', 'PSAL', 'PSAL_ADJUSTED', 'PSAL_ADJUSTED_QC', 'PSAL_ADJUSTED_ERROR']) {
        assert.ok(variables[name], `${name} is present`);
        assert.deepEqual(variables[name].shape, [2, dimensions.N_LEVELS]);
      }

      for (const name of ['PRES_ADJUSTED', 'PSAL_ADJUSTED', 'PSAL_ADJUSTED_ERROR']) {
        const variable = variables[name];
        assert.equal(variable.attributes._FillValue, 99999);
        assert.ok(variable.values.includes(variable.attributes._FillValue));
      }
      assert.equal(variables.PSAL_ADJUSTED_QC.values[0], profile.qc);
      assert.equal(variables.PRES_ADJUSTED_QC.values[0], '1');
      assert.equal(variables.PSAL_ADJUSTED_QC.attributes._FillValue, ' ');
      assert.ok([...variables.PSAL_ADJUSTED_QC.values.slice(dimensions.N_LEVELS)].every((flag) => flag === ' '));
      assert.ok([...variables.PRES_ADJUSTED_QC.values.slice(dimensions.N_LEVELS)].every((flag) => flag === ' '));
      assert.equal(variables.PRES_ADJUSTED.values[0], Math.fround(profile.pressure));
      assert.equal(variables.PRES.values[0], Math.fround(profile.pressure));
      assert.notEqual(variables.PRES_ADJUSTED.values[0], variables.PRES_ADJUSTED.attributes._FillValue);
      assert.equal(variables.PRES_ADJUSTED.values[dimensions.N_LEVELS], variables.PRES_ADJUSTED.attributes._FillValue);
      assert.notEqual(variables.PSAL.values[0], variables.PSAL.attributes._FillValue);
      assert.ok(Math.abs(variables.PSAL.values[0] - profile.rawSalinity) < 0.00001);
      assert.equal(variables.PSAL_ADJUSTED.values[dimensions.N_LEVELS], variables.PSAL_ADJUSTED.attributes._FillValue);
      if (profile.salinity === null) {
        assert.equal(variables.PSAL_ADJUSTED.values[0], variables.PSAL_ADJUSTED.attributes._FillValue);
        assert.equal(variables.PSAL_ADJUSTED_ERROR.values[0], variables.PSAL_ADJUSTED_ERROR.attributes._FillValue);
      } else {
        assert.ok(Math.abs(variables.PSAL_ADJUSTED.values[0] - profile.salinity) < 0.00001);
        assert.ok(Math.abs(variables.PSAL_ADJUSTED_ERROR.values[0] - 0.01) < 0.000001);
      }
    });
  }
});

function concatenate(chunks) {
  const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function encodeUint32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, false);
  return bytes;
}

function encodeName(name) {
  const encoded = new TextEncoder().encode(name);
  const padding = new Uint8Array((4 - encoded.length % 4) % 4);
  return concatenate([encodeUint32(encoded.length), encoded, padding]);
}

const fixtureTypes = { BYTE: 1, CHAR: 2, SHORT: 3, INT: 4, FLOAT: 5, DOUBLE: 6 };
const fixtureTypeSizes = { BYTE: 1, CHAR: 1, SHORT: 2, INT: 4, FLOAT: 4, DOUBLE: 8 };

function encodePrimitive(type, values) {
  if (type === 'CHAR') return new TextEncoder().encode(values);
  const normalizedValues = Array.isArray(values) ? values : [values];
  const bytes = new Uint8Array(normalizedValues.length * fixtureTypeSizes[type]);
  const view = new DataView(bytes.buffer);
  normalizedValues.forEach((value, index) => {
    const offset = index * fixtureTypeSizes[type];
    if (type === 'BYTE') view.setInt8(offset, value);
    else if (type === 'SHORT') view.setInt16(offset, value, false);
    else if (type === 'INT') view.setInt32(offset, value, false);
    else if (type === 'FLOAT') view.setFloat32(offset, value, false);
    else view.setFloat64(offset, value, false);
  });
  return bytes;
}

function encodeAttributeList(attributes = []) {
  if (attributes.length === 0) return concatenate([encodeUint32(0), encodeUint32(0)]);
  const encodedAttributes = attributes.map((attribute) => {
    const data = encodePrimitive(attribute.type, attribute.values);
    const valueCount = attribute.type === 'CHAR' ? data.length : attribute.values.length;
    const padding = new Uint8Array((4 - data.length % 4) % 4);
    return concatenate([
      encodeName(attribute.name),
      encodeUint32(fixtureTypes[attribute.type]),
      encodeUint32(valueCount),
      data,
      padding
    ]);
  });
  return concatenate([encodeUint32(12), encodeUint32(attributes.length), ...encodedAttributes]);
}

function makePrimitiveFixture() {
  const dimensions = [{ name: 'width', length: 3 }, { name: 'time', length: 0 }];
  const variables = [
    { name: 'byte_values', type: 'BYTE', dimensionIds: [0], values: [-2, 0, 127] },
    { name: 'char_values', type: 'CHAR', dimensionIds: [0], values: 'abc' },
    { name: 'short_values', type: 'SHORT', dimensionIds: [0], values: [-200, 0, 201], attributes: [{ name: 'scale', type: 'FLOAT', values: [0.5] }] },
    { name: 'int_values', type: 'INT', dimensionIds: [0], values: [-2147483648, 123456, 9] },
    { name: 'float_values', type: 'FLOAT', dimensionIds: [0], values: [-1.5, 2.25, 99999], attributes: [{ name: '_FillValue', type: 'FLOAT', values: [99999] }] },
    { name: 'double_values', type: 'DOUBLE', dimensionIds: [0], values: [Math.PI, -7.25, 0] },
    { name: 'record_bytes', type: 'BYTE', dimensionIds: [1], records: [[-7], [8]] },
    { name: 'record_text', type: 'CHAR', dimensionIds: [1, 0], records: ['abc', 'xyz'] },
    { name: 'record_shorts', type: 'SHORT', dimensionIds: [1], records: [[123], [-456]] }
  ];
  const globalAttributes = [
    { name: 'title', type: 'CHAR', values: 'cdf1x' },
    { name: 'versions', type: 'INT', values: [7, 8] }
  ];

  for (const variable of variables) {
    variable.isRecord = variable.dimensionIds.includes(1);
    if (variable.isRecord) {
      variable.vsize = Math.ceil(encodePrimitive(variable.type, variable.records[0]).length / 4) * 4;
    } else {
      variable.data = encodePrimitive(variable.type, variable.values);
      variable.vsize = Math.ceil(variable.data.length / 4) * 4;
    }
  }

  function encodeHeader() {
    const dimensionEntries = dimensions.flatMap((dimension) => [encodeName(dimension.name), encodeUint32(dimension.length)]);
    const variableEntries = variables.map((variable) => concatenate([
      encodeName(variable.name),
      encodeUint32(variable.dimensionIds.length),
      ...variable.dimensionIds.map(encodeUint32),
      encodeAttributeList(variable.attributes),
      encodeUint32(fixtureTypes[variable.type]),
      encodeUint32(variable.vsize),
      encodeUint32(variable.begin)
    ]));
    return concatenate([
      new Uint8Array([0x43, 0x44, 0x46, 0x01]),
      encodeUint32(2),
      encodeUint32(10), encodeUint32(dimensions.length), ...dimensionEntries,
      encodeAttributeList(globalAttributes),
      encodeUint32(11), encodeUint32(variables.length), ...variableEntries
    ]);
  }

  let header = encodeHeader();
  let dataOffset = Math.ceil(header.length / 4) * 4;
  for (const variable of variables.filter((entry) => !entry.isRecord)) {
    variable.begin = dataOffset;
    dataOffset += variable.vsize;
  }
  let recordOffset = dataOffset;
  for (const variable of variables.filter((entry) => entry.isRecord)) {
    variable.begin = recordOffset;
    recordOffset += variable.vsize;
  }
  header = encodeHeader();
  const fixedData = variables.filter((entry) => !entry.isRecord).map((variable) => {
    const paddedData = new Uint8Array(variable.vsize);
    paddedData.set(variable.data);
    return paddedData;
  });
  const recordData = [];
  for (let recordIndex = 0; recordIndex < 2; recordIndex += 1) {
    for (const variable of variables.filter((entry) => entry.isRecord)) {
      const data = encodePrimitive(variable.type, variable.records[recordIndex]);
      const paddedData = new Uint8Array(variable.vsize);
      paddedData.set(data);
      recordData.push(paddedData);
    }
  }
  const headerPadding = new Uint8Array(dataOffset - header.length - fixedData.reduce((total, data) => total + data.length, 0));
  return concatenate([header, headerPadding, ...fixedData, ...recordData]);
}

test('supports all CDF1 primitive types, attributes, padding and multiple records', () => {
  const parsed = parseNetCDF3(makePrimitiveFixture());
  assert.equal(parsed.recordCount, 2);
  assert.deepEqual(parsed.dimensions, { width: 3, time: 2 });
  assert.equal(parsed.globalAttributes.title, 'cdf1x');
  assert.deepEqual(parsed.globalAttributes.versions, [7, 8]);
  assert.deepEqual(parsed.variables.byte_values.values, [-2, 0, 127]);
  assert.equal(parsed.variables.char_values.values, 'abc');
  assert.deepEqual(parsed.variables.short_values.values, [-200, 0, 201]);
  assert.equal(parsed.variables.short_values.attributes.scale, 0.5);
  assert.deepEqual(parsed.variables.int_values.values, [-2147483648, 123456, 9]);
  assert.deepEqual(parsed.variables.float_values.values, [-1.5, 2.25, 99999]);
  assert.deepEqual(parsed.variables.double_values.values, [Math.PI, -7.25, 0]);
  assert.deepEqual(parsed.variables.record_bytes.values, [-7, 8]);
  assert.deepEqual(parsed.variables.record_bytes.shape, [2]);
  assert.equal(parsed.variables.record_text.values, 'abcxyz');
  assert.deepEqual(parsed.variables.record_text.shape, [2, 3]);
  assert.deepEqual(parsed.variables.record_shorts.values, [123, -456]);
});

test('accepts ArrayBuffer input and rejects malformed or unsupported files', async () => {
  const source = await readProfile(profileFiles[0].name);
  const exactBuffer = source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength);
  assert.equal(parseNetCDF3(exactBuffer).variables.CYCLE_NUMBER.values[0], 10);
  assert.throws(() => parseNetCDF3(new Uint8Array([0x43, 0x44, 0x46])), /文件头不完整/);
  assert.throws(() => parseNetCDF3(new Uint8Array([0x43, 0x44, 0x46, 0x02])), /仅支持 CDF1/);
  assert.throws(() => parseNetCDF3(new Uint8Array([0x43, 0x44, 0x46, 0x01, 0, 0])), /record count/i);
  assert.throws(() => parseNetCDF3(source.subarray(0, source.length - 1)), /input length/i);
  assert.throws(() => parseNetCDF3(new Uint16Array([1, 2])), /Uint8Array/);
});
