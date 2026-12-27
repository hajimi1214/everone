const START_UTC = Date.UTC(2023, 7, 29);
const STEP_MILLISECONDS = 6 * 60_000;
const ROW_COUNT = 720;

function sourceText(raw) {
  if (typeof raw === 'string') return raw;
  let bytes;
  if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
  else if (ArrayBuffer.isView(raw)) bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  else throw new TypeError('水位源必须是 UTF-8 字符串或字节。');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TypeError('水位源不是有效 UTF-8。');
  }
}

function requireFields(value, fields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== fields.length
    || fields.some((field) => !Object.hasOwn(value, field))) {
    throw new TypeError(`${label}的字段与固定 CO-OPS 响应结构不符。`);
  }
}

function coordinate(value, limit, label) {
  if (typeof value !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    throw new TypeError(`${label}必须是非空十进制文本。`);
  }
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) > limit) throw new RangeError(`${label}越界。`);
  return number;
}

function integerMillimetres(value, index) {
  const parts = typeof value === 'string' && /^(-?)(0|[1-9]\d*)(?:\.(\d{1,3}))?$/.exec(value);
  if (!parts) throw new TypeError(`data[${index}].v 必须是最多三位小数的米值文本，不补零值或舍入。`);
  const millimetres = Number(`${parts[1]}${parts[2]}${(parts[3] ?? '').padEnd(3, '0')}`);
  if (!Number.isSafeInteger(millimetres)) throw new RangeError(`data[${index}].v 超出安全整数毫米范围。`);
  return millimetres === 0 ? 0 : millimetres;
}

export function parseWaterLevels(raw) {
  const source = JSON.parse(sourceText(raw));
  requireFields(source, ['metadata', 'data'], '源响应');
  requireFields(source.metadata, ['id', 'name', 'lat', 'lon'], '测站元数据');
  const metadata = source.metadata;
  if (metadata.id !== '8727520' || metadata.name !== 'Cedar Key') {
    throw new TypeError('仅接受 Cedar Key 8727520 的固定切片结构。');
  }
  const station = {
    id: metadata.id,
    name: metadata.name,
    latitude: coordinate(metadata.lat, 90, '纬度'),
    longitude: coordinate(metadata.lon, 180, '经度'),
  };
  if (!Array.isArray(source.data) || source.data.length !== ROW_COUNT) {
    throw new RangeError('固定三日源必须完整包含 720 条记录。');
  }
  const rows = source.data.map((entry, index) => {
    requireFields(entry, ['t', 'v', 's', 'f', 'q'], `data[${index}]`);
    const timestamp = START_UTC + index * STEP_MILLISECONDS;
    const time = new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ');
    if (entry.t !== time) {
      throw new RangeError(`data[${index}].t 必须是 ${time} UTC；不排序、去重或填补时间缺口。`);
    }
    if (entry.q !== 'v' || entry.f !== '0,0,0,0') {
      throw new TypeError(`data[${index}] 必须明确带 q=v 和 f=0,0,0,0；不默认质量有效。`);
    }
    if (typeof entry.s !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(entry.s)
      || !Number.isFinite(Number(entry.s))) {
      throw new TypeError(`data[${index}].s 必须是非负有限十进制文本。`);
    }
    return {
      index,
      time: entry.t,
      timestamp,
      millimetres: integerMillimetres(entry.v, index),
      valueText: entry.v,
      quality: entry.q,
      flags: entry.f,
    };
  });
  return { station, rows, stepMinutes: 6, unit: 'm', datum: 'MLLW' };
}
