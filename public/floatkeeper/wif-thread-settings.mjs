const axes = [
  {key: 'warp', section: 'WARP', label: '经线', count: 'columns'},
  {key: 'weft', section: 'WEFT', label: '纬梭', count: 'rows'},
];

const properties = [
  {key: 'spacing', name: '间距', unit: 'physical', section: 'SPACING', integer: false},
  {key: 'thickness', name: '厚度', unit: 'physical', section: 'THICKNESS', integer: false},
  {key: 'spacingZoom', name: '间距缩放', unit: 'integer', section: 'SPACING ZOOM', integer: true},
  {key: 'thicknessZoom', name: '厚度缩放', unit: 'integer', section: 'THICKNESS ZOOM', integer: true},
];

const unitFactors = new Map([
  ['decipoints', {numerator: 127n, denominator: 3600n}],
  ['inches', {numerator: 127n, denominator: 5n}],
  ['centimeters', {numerator: 10n, denominator: 1n}],
]);

export const WIF_THREAD_SETTINGS_EXAMPLE_LIMIT = 32;

function sections(source) {
  const result = new Map();
  let active = null;
  for (const raw of source.split(/\r\n?|\n/u)) {
    const line = raw.split(';', 1)[0].trim();
    if (!line) continue;
    const header = /^\[([^\[\]]+)\]\s*$/u.exec(line);
    if (header) {
      const name = header[1].trim().toUpperCase();
      active = new Map();
      result.set(name, active);
      continue;
    }
    const divider = line.indexOf('=');
    if (!active || divider < 1) continue;
    let key = line.slice(0, divider).trim().toUpperCase();
    if (/^\d+$/u.test(key)) key = String(Number(key));
    active.set(key, line.slice(divider + 1).trim());
  }
  return result;
}

function gcd(left, right) {
  while (right) [left, right] = [right, left % right];
  return left;
}

function rational(raw, integer) {
  if (typeof raw !== 'string' || raw.length > 128) return null;
  if (integer) return /^\d+$/u.test(raw) ? {numerator: BigInt(raw), denominator: 1n} : null;
  const match = /^(?:\+)?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/u.exec(raw);
  if (!match) return null;
  const exponent = Number(match[4] ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) return null;
  const fraction = match[3] ?? match[2] ?? '';
  let numerator = BigInt((match[1] ?? '0') + fraction);
  let scale = fraction.length - exponent;
  let denominator = 1n;
  if (scale > 0) denominator = 10n ** BigInt(scale);
  else if (scale < 0) numerator *= 10n ** BigInt(-scale);
  const divisor = gcd(numerator, denominator) || 1n;
  return {numerator: numerator / divisor, denominator: denominator / divisor};
}

function equality(left, right) {
  return left.numerator * right.denominator === right.numerator * left.denominator;
}

function multiply(value, factor) {
  const numerator = value.numerator * factor.numerator;
  const denominator = value.denominator * factor.denominator;
  const divisor = gcd(numerator, denominator) || 1n;
  return {numerator: numerator / divisor, denominator: denominator / divisor};
}

function flag(value) {
  if (value === undefined) return 'unlisted';
  if (['true', 'yes', 'on', '1'].includes(value.toLowerCase())) return 'enabled';
  if (['false', 'no', 'off', '0'].includes(value.toLowerCase())) return 'disabled';
  return 'invalid';
}

function unit(raw) {
  if (raw === undefined) return {raw: null, status: 'unlisted', normalized: null, factor: null};
  const normalized = raw.trim().toLowerCase();
  const factor = unitFactors.get(normalized) ?? null;
  return {raw, status: factor ? 'recognized' : 'unsupported', normalized, factor};
}

function scalar(raw, integer, origin) {
  if (raw === undefined) return {state: 'missing', raw: null, origin};
  const exact = rational(raw, integer);
  return exact
    ? {state: 'known', raw, origin, exact: {numerator: exact.numerator, denominator: exact.denominator}}
    : {state: 'invalid', raw, origin};
}

function axisSettings(sourceSections, axis, count, property) {
  const base = sourceSections.get(axis.section) ?? new Map();
  const contents = sourceSections.get('CONTENTS') ?? new Map();
  const sectionName = axis.section + ' ' + property.section;
  const overrides = sourceSections.get(sectionName) ?? new Map();
  const enabled = flag(contents.get(sectionName));
  const usesOverrides = enabled !== 'disabled';
  const exactOverrides = new Map();
  let invalidOverrides = 0;
  for (const [key, raw] of overrides) {
    if (!/^\d+$/u.test(key) || Number(key) < 1 || Number(key) > count) {
      invalidOverrides += 1;
      continue;
    }
    exactOverrides.set(Number(key), scalar(raw, property.integer, 'thread'));
  }
  const defaultValue = scalar(base.get(property.key.toUpperCase()), property.integer, 'default');
  const unitValue = property.unit === 'physical' ? unit(base.get('UNITS')) : null;
  const values = Array.from({length: count}, (_unused, index) => {
    const override = usesOverrides ? exactOverrides.get(index + 1) : null;
    return override ?? defaultValue;
  });
  return {
    flag: enabled,
    sectionPresent: sourceSections.has(sectionName),
    ignoredOverrides: usesOverrides ? 0 : overrides.size,
    invalidOverrides,
    unit: unitValue ? {raw: unitValue.raw, status: unitValue.status, normalized: unitValue.normalized} : null,
    default: {state: defaultValue.state, raw: defaultValue.raw},
    values,
    comparison: {unit: unitValue, default: defaultValue},
  };
}

function compareScalar(left, right, physical) {
  if (left.state === 'invalid' || right.state === 'invalid') return {status: 'unresolved', basis: 'invalid-value'};
  if (left.state === 'missing' || right.state === 'missing') {
    return {status: left.state === right.state ? 'same' : 'changed', basis: 'specified-state'};
  }
  const leftExact = {numerator: BigInt(left.exact.numerator), denominator: BigInt(left.exact.denominator)};
  const rightExact = {numerator: BigInt(right.exact.numerator), denominator: BigInt(right.exact.denominator)};
  if (!physical) return {status: equality(leftExact, rightExact) ? 'same' : 'changed', basis: 'numeric-value'};
  if (physical.left.status !== 'recognized' || physical.right.status !== 'recognized') {
    return {status: 'unresolved', basis: 'units'};
  }
  const leftMillimeters = multiply(leftExact, physical.left.factor);
  const rightMillimeters = multiply(rightExact, physical.right.factor);
  return {status: equality(leftMillimeters, rightMillimeters) ? 'same' : 'changed', basis: 'physical-value'};
}

function publicValue(value) {
  return {state: value.state, raw: value.raw, origin: value.origin};
}

function compareField(currentSource, returnedSource, axis, count, property) {
  const current = axisSettings(currentSource, axis, count, property);
  const returned = axisSettings(returnedSource, axis, count, property);
  const physical = property.unit === 'physical'
    ? {left: current.comparison.unit, right: returned.comparison.unit} : null;
  const defaults = compareScalar(current.comparison.default, returned.comparison.default, physical);
  const examples = [];
  let changedRows = 0;
  let unresolvedRows = 0;
  for (let index = 0; index < count; index += 1) {
    const first = current.values[index];
    const second = returned.values[index];
    const result = compareScalar(first, second, physical);
    if (result.status === 'same') continue;
    if (result.status === 'changed') changedRows += 1;
    else unresolvedRows += 1;
    if (examples.length < WIF_THREAD_SETTINGS_EXAMPLE_LIMIT) examples.push({index, status: result.status, basis: result.basis,
      current: publicValue(first), returned: publicValue(second)});
  }
  const hasMeasurement = property.unit === 'physical'
    && [...current.values, ...returned.values].some(value => value.state !== 'missing');
  const unitChanged = Boolean(hasMeasurement && physical
    && (current.unit?.normalized ?? null) !== (returned.unit?.normalized ?? null));
  const declarationChanged = current.flag !== returned.flag || current.sectionPresent !== returned.sectionPresent
    || current.ignoredOverrides !== returned.ignoredOverrides;
  const invalidOverrides = current.invalidOverrides + returned.invalidOverrides;
  const invalidFlags = Number(current.flag === 'invalid') + Number(returned.flag === 'invalid');
  const missingEnabledSections = Number(current.flag === 'enabled' && !current.sectionPresent)
    + Number(returned.flag === 'enabled' && !returned.sectionPresent);
  const status = defaults.status === 'unresolved' || unresolvedRows > 0 || invalidOverrides > 0
    || invalidFlags > 0 || missingEnabledSections > 0 ? 'incomplete'
    : defaults.status === 'changed' || changedRows > 0 || unitChanged || declarationChanged ? 'changed' : 'same';
  const detail = [
    defaults.status === 'changed' ? '默认值改变' : '',
    changedRows ? changedRows + ' 条有效线程值改变' : '',
    unitChanged ? '单位 ' + (current.unit?.raw ?? '未列出') + ' → ' + (returned.unit?.raw ?? '未列出') : '',
    declarationChanged ? 'WIF 节声明变化' : '',
    unresolvedRows ? unresolvedRows + ' 条无法确认' : '',
    invalidOverrides ? invalidOverrides + ' 项无效／越界' : '',
    invalidFlags ? invalidFlags + ' 个 CONTENTS 标志无效' : '',
    missingEnabledSections ? missingEnabledSections + ' 个启用节缺失' : '',
    defaults.status === 'unresolved' ? '默认值无法确认' : '',
  ].filter(Boolean).join('；') || '有效值、单位和声明均相同';
  return {
    id: axis.key + '-' + property.key,
    label: axis.label + property.name,
    status,
    default: {current: current.default, returned: returned.default, comparison: defaults},
    current: {flag: current.flag, sectionPresent: current.sectionPresent, unit: current.unit,
      ignoredOverrides: current.ignoredOverrides},
    returned: {flag: returned.flag, sectionPresent: returned.sectionPresent, unit: returned.unit,
      ignoredOverrides: returned.ignoredOverrides},
    counts: {changed: changedRows, unresolved: unresolvedRows, invalidOverrides, invalidFlags, missingEnabledSections},
    examples,
    omittedCount: Math.max(0, changedRows + unresolvedRows - examples.length),
    detail,
  };
}

export function compareWifThreadSettings(currentWif, returnedWif, before, returned) {
  if (before.columns !== returned.columns || before.rows !== returned.rows) {
    return {status: 'unavailable', fields: [], changedFields: 0, unresolvedFields: 0,
      omittedCount: 0, detail: '尺寸不同，不按原经线／梭号比较稀疏设置。'};
  }
  const current = sections(currentWif);
  const after = sections(returnedWif);
  const fields = axes.flatMap(axis => properties.map(property =>
    compareField(current, after, axis, before[axis.count], property)));
  const changedFields = fields.filter(field => field.status === 'changed').length;
  const unresolvedFields = fields.filter(field => field.status === 'incomplete').length;
  const status = unresolvedFields ? 'incomplete' : changedFields ? 'changed' : 'same';
  const omittedCount = fields.reduce((sum, field) => sum + field.omittedCount, 0);
  return {status, fields, changedFields, unresolvedFields, omittedCount,
    detail: status === 'same' ? '8 项经纬间距／厚度／缩放设置相同。'
      : changedFields + ' 项设置存在变化' + (unresolvedFields ? '，' + unresolvedFields + ' 项包含无法确认的数据。' : '。')};
}
