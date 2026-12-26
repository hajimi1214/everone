const maximumDepth = 20;
const maximumNodes = 100000;
const reservedKeys = new Set(['__proto__', 'prototype', 'constructor']);

function safeKey(key) {
  if (typeof key !== 'string' || reservedKeys.has(key)) {
    throw new TypeError('Field and object keys must be strings without reserved prototype keys.');
  }
}

function fields(input, label, required) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TypeError(`${label} must be a plain record.`);
  }
  const keys = Reflect.ownKeys(input);
  if (keys.length > maximumNodes) throw new RangeError('Aggregate JSON node limit is 100000.');
  if (required && (keys.length !== required.length || required.some(key => !Object.hasOwn(input, key)))) {
    throw new TypeError(`${label} has missing or unexpected fields.`);
  }
  const output = {};
  for (const key of keys) {
    safeKey(key);
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} must contain only enumerable own data fields.`);
    }
    output[key] = descriptor.value;
  }
  return output;
}

function denseItems(input, label) {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) {
    throw new TypeError(`${label} must be an ordinary dense array.`);
  }
  if (input.length > maximumNodes) throw new RangeError('Aggregate JSON node limit is 100000.');
  if (Reflect.ownKeys(input).length !== input.length + 1) {
    throw new TypeError(`${label} must not contain sparse slots or extra properties.`);
  }
  return Array.from({ length: input.length }, (_, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} must not contain sparse slots or accessors.`);
    }
    return descriptor.value;
  });
}

function copyJSON(input, budget, depth = 0, ancestors = new WeakSet()) {
  if (depth > maximumDepth) throw new RangeError('Maximum JSON depth is 20 from the source record root.');
  budget.nodes += 1;
  if (budget.nodes > maximumNodes) throw new RangeError('Aggregate JSON node limit is 100000.');
  if (input === null || typeof input === 'string' || typeof input === 'boolean') return input;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new TypeError('JSON numbers must be finite.');
    return input;
  }
  if (typeof input !== 'object') throw new TypeError('Only complete JSON values are accepted.');
  if (ancestors.has(input)) throw new TypeError('JSON values must not contain cycles.');
  ancestors.add(input);
  let output;
  if (Array.isArray(input)) {
    output = denseItems(input, 'JSON array')
      .map(value => copyJSON(value, budget, depth + 1, ancestors));
  } else {
    output = {};
    for (const [key, value] of Object.entries(fields(input, 'JSON object'))) {
      output[key] = copyJSON(value, budget, depth + 1, ancestors);
    }
  }
  ancestors.delete(input);
  return output;
}

function copyValue(input) {
  if (input === null || typeof input !== 'object') return input;
  if (Array.isArray(input)) return input.map(copyValue);
  return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, copyValue(value)]));
}

function equalValues(first, second) {
  if (first === second) return true;
  if (first === null || second === null || typeof first !== 'object' || typeof second !== 'object') return false;
  if (Array.isArray(first) || Array.isArray(second)) {
    return Array.isArray(first) && Array.isArray(second) && first.length === second.length
      && first.every((value, index) => equalValues(value, second[index]));
  }
  const keys = Object.keys(first);
  return keys.length === Object.keys(second).length
    && keys.every(key => Object.hasOwn(second, key) && equalValues(first[key], second[key]));
}

function copyState(state) {
  return state.present ? { present: true, value: copyValue(state.value) } : { present: false };
}

function equalStates(first, second) {
  return first.present === second.present && (!first.present || equalValues(first.value, second.value));
}

function entryFor(key, base, left, right) {
  let status = 'conflict';
  let result = null;
  if (equalStates(left, right)) {
    status = 'same';
    result = copyState(left);
  } else if (equalStates(left, base)) {
    status = 'right';
    result = copyState(right);
  } else if (equalStates(right, base)) {
    status = 'left';
    result = copyState(left);
  }
  return { key, status, base, left, right, result };
}

export function compareFields(base, left, right) {
  const budget = { nodes: 0 };
  const records = [base, left, right].map(input => {
    fields(input, 'Source');
    return copyJSON(input, budget);
  });
  const keys = [...new Set(records.flatMap(record => Object.keys(record)))].sort();
  const entries = keys.map(key => {
    const states = records.map(record => Object.hasOwn(record, key)
      ? { present: true, value: record[key] } : { present: false });
    return entryFor(key, ...states);
  });
  return { entries, conflictCount: entries.filter(entry => entry.status === 'conflict').length };
}

function stateFields(input) {
  const state = fields(input, 'Presence snapshot');
  if (typeof state.present !== 'boolean' || Object.keys(state).length !== (state.present ? 2 : 1)
    || (state.present && !Object.hasOwn(state, 'value'))) {
    throw new TypeError('Presence snapshots require present:boolean and exactly one value when present.');
  }
  return state;
}

function readState(input, budget) {
  const state = stateFields(input);
  return state.present ? { present: true, value: copyJSON(state.value, budget, 1) } : { present: false };
}

function matchesValue(actual, expected) {
  if (expected === null || typeof expected !== 'object') return actual === expected;
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    const items = denseItems(actual, 'Comparison result array');
    return items.length === expected.length && items.every((value, index) => matchesValue(value, expected[index]));
  }
  if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false;
  const actualFields = fields(actual, 'Comparison result object');
  const keys = Object.keys(expected);
  return Object.keys(actualFields).length === keys.length
    && keys.every(key => Object.hasOwn(actualFields, key) && matchesValue(actualFields[key], expected[key]));
}

function readComparison(input, budget) {
  const comparison = fields(input, 'Comparison', ['entries', 'conflictCount']);
  const entries = [];
  for (const rawEntry of denseItems(comparison.entries, 'Comparison entries')) {
    const source = fields(rawEntry, 'Comparison entry', ['key', 'status', 'base', 'left', 'right', 'result']);
    safeKey(source.key);
    if (entries.length && entries[entries.length - 1].key >= source.key) {
      throw new TypeError('Comparison entries must have unique, lexically sorted keys.');
    }
    const base = readState(source.base, budget);
    const left = readState(source.left, budget);
    const right = readState(source.right, budget);
    if (!base.present && !left.present && !right.present) {
      throw new TypeError('Comparison entries must occur in the union of source fields.');
    }
    const entry = entryFor(source.key, base, left, right);
    if (source.status !== entry.status) throw new TypeError('Comparison status does not match its source snapshots.');
    if (entry.result === null) {
      if (source.result !== null) throw new TypeError('Conflicts must have a null comparison result.');
    } else {
      const result = stateFields(source.result);
      if (result.present !== entry.result.present
        || (result.present && !matchesValue(result.value, entry.result.value))) {
        throw new TypeError('Comparison result does not match its source snapshots.');
      }
    }
    entries.push(entry);
  }
  const conflictCount = entries.filter(entry => entry.status === 'conflict').length;
  if (comparison.conflictCount !== conflictCount) throw new TypeError('Comparison conflictCount is inconsistent.');
  return entries;
}

function resolveChoice(input, entry, budget) {
  const resolution = fields(input, 'Resolution');
  const rule = resolution.choice;
  if (['left', 'right', 'base'].includes(rule)) {
    if (Object.keys(resolution).length !== 1) throw new TypeError('Side choices accept only the choice field.');
    return { rule, chosen: entry[rule] };
  }
  if (rule !== 'manual' || Object.keys(resolution).some(key => !['choice', 'present', 'value'].includes(key))) {
    throw new TypeError('Resolution choice must be left, right, base or manual.');
  }
  if (Object.hasOwn(resolution, 'present') && typeof resolution.present !== 'boolean') {
    throw new TypeError('Manual presence must be a boolean.');
  }
  if (resolution.present === false) {
    if (Object.hasOwn(resolution, 'value')) throw new TypeError('An absent manual choice must not carry a value.');
    return { rule, chosen: { present: false } };
  }
  if (!Object.hasOwn(resolution, 'value')) throw new TypeError('A present manual choice requires a JSON value.');
  return { rule, chosen: { present: true, value: copyJSON(resolution.value, budget, 1) } };
}

export function resolveFields(comparison, resolutions = {}) {
  const budget = { nodes: 3 };
  const entries = readComparison(comparison, budget);
  const supplied = fields(resolutions, 'Resolutions');
  const conflicts = new Map(entries.filter(entry => entry.status === 'conflict').map(entry => [entry.key, entry]));
  const choices = new Map();
  for (const [key, resolution] of Object.entries(supplied)) {
    if (!conflicts.has(key)) throw new TypeError('Resolutions are allowed only for conflicting fields.');
    choices.set(key, resolveChoice(resolution, conflicts.get(key), budget));
  }
  if (choices.size !== conflicts.size) throw new TypeError('Every conflicting field requires a resolution.');
  const values = {};
  const decisions = entries.map(entry => {
    const { rule, chosen } = entry.status === 'conflict' ? choices.get(entry.key)
      : { rule: entry.status, chosen: entry.result };
    if (chosen.present) values[entry.key] = copyValue(chosen.value);
    return { key: entry.key, rule, chosen: copyState(chosen),
      base: copyState(entry.base), left: copyState(entry.left), right: copyState(entry.right) };
  });
  return { values, decisions };
}
