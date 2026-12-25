const NTP_UNIX_OFFSET = 2208988800;
const FIRST_EFFECTIVE_MS = 63072000000;
const LAST_NTP_SECONDS = 3692217600;
const LAST_OFFSET = 37;
const UTC_INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;
const DATE_LABEL_PATTERN = /^(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})$/;
const DATA_PATTERN = /^\s*(\d+)\s+(\d+)\s+#\s+(.+?)\s*$/;
const EXPIRY_PATTERN = /^\s*#@\s+(\d+)\s*$/;
const MONTHS = new Map([
  ['Jan', 1], ['Feb', 2], ['Mar', 3], ['Apr', 4], ['May', 5], ['Jun', 6],
  ['Jul', 7], ['Aug', 8], ['Sep', 9], ['Oct', 10], ['Nov', 11], ['Dec', 12]
]);

function utcMs(year, month, day, hour, minute, second, millisecond) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, millisecond);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second ||
    date.getUTCMilliseconds() !== millisecond
  ) throw new RangeError('Invalid UTC calendar fields.');
  const epochMs = date.getTime();
  if (!Number.isSafeInteger(epochMs)) throw new RangeError('UTC instant is outside the safe range.');
  return epochMs;
}

function parseDateLabel(dateLabel) {
  const match = dateLabel.match(DATE_LABEL_PATTERN);
  if (!match || !MONTHS.has(match[2])) throw new RangeError('Invalid leap-second date label.');
  return utcMs(Number(match[3]), MONTHS.get(match[2]), Number(match[1]), 0, 0, 0, 0);
}

function ntpToMs(ntpSeconds) {
  if (!Number.isSafeInteger(ntpSeconds)) throw new RangeError('Invalid NTP timestamp.');
  const epochMs = (ntpSeconds - NTP_UNIX_OFFSET) * 1000;
  if (!Number.isSafeInteger(epochMs)) throw new RangeError('NTP timestamp is outside the safe range.');
  return epochMs;
}

function parseUtcIso(value) {
  if (typeof value !== 'string') throw new RangeError('UTC boundaries must be strict ISO Z timestamps.');
  const match = value.match(UTC_INPUT_PATTERN);
  if (!match) throw new RangeError('UTC boundaries must be strict ISO Z timestamps with millisecond precision.');
  const millisecond = Number((match[7] ?? '').padEnd(3, '0') || 0);
  return utcMs(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
    millisecond
  );
}

export function parseLeapSeconds(source) {
  if (typeof source !== 'string') throw new TypeError('Leap-second source must be text.');
  const lines = source.split(/\r?\n/);
  const expiryLines = lines.filter(line => /^\s*#@/.test(line));
  if (expiryLines.length !== 1) throw new RangeError('Leap-second source must contain one #@ expiry.');
  const expiryMatch = expiryLines[0].match(EXPIRY_PATTERN);
  if (!expiryMatch) throw new RangeError('Invalid #@ expiry.');
  const validUntilMs = ntpToMs(Number(expiryMatch[1]));
  const entries = lines.flatMap(line => {
    const match = line.match(DATA_PATTERN);
    if (!match) return [];
    const ntpSeconds = Number(match[1]);
    const offset = Number(match[2]);
    const dateLabel = match[3];
    const effectiveMs = ntpToMs(ntpSeconds);
    if (!Number.isSafeInteger(offset) || parseDateLabel(dateLabel) !== effectiveMs) throw new RangeError('NTP timestamp does not match its date label.');
    return [{ ntpSeconds, offset, effectiveMs, dateLabel }];
  });
  Object.defineProperty(entries, 'validUntilMs', { value: validUntilMs, enumerable: true });
  assertLeapEntries(entries);
  return entries;
}

function assertLeapEntries(entries) {
  if (!Array.isArray(entries) || entries.length < 2 || entries[0].offset !== 10) throw new RangeError('Unexpected initial TAI-UTC offset.');
  if (!Number.isSafeInteger(entries.validUntilMs)) throw new RangeError('Leap-second table has no valid-until boundary.');
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || !Number.isSafeInteger(entry.ntpSeconds) || !Number.isSafeInteger(entry.offset) || !Number.isSafeInteger(entry.effectiveMs) || parseDateLabel(entry.dateLabel) !== entry.effectiveMs || ntpToMs(entry.ntpSeconds) !== entry.effectiveMs) throw new RangeError('Leap-second table contains an inconsistent entry.');
    if (index > 0 && (entry.effectiveMs <= entries[index - 1].effectiveMs || entry.offset - entries[index - 1].offset !== 1)) throw new RangeError('Leap-second table is not strictly increasing.');
  }
  const last = entries.at(-1);
  if (entries[0].effectiveMs !== FIRST_EFFECTIVE_MS || last.ntpSeconds !== LAST_NTP_SECONDS || last.offset !== LAST_OFFSET || entries.validUntilMs <= last.effectiveMs) throw new RangeError('Leap-second table is truncated or not the archived IANA table.');
}

export function offsetAt(entries, epochMs) {
  if (!Array.isArray(entries) || !Number.isSafeInteger(epochMs)) throw new TypeError('Invalid leap-second lookup.');
  assertLeapEntries(entries);
  if (epochMs < entries[0].effectiveMs || epochMs >= entries.validUntilMs) throw new RangeError('UTC instant is outside the archived table validity interval.');
  let offset = entries[0].offset;
  for (const entry of entries) { if (entry.effectiveMs > epochMs) break; offset = entry.offset; }
  return offset;
}

function leapLabel(effectiveMs) {
  return new Date(effectiveMs - 1000).toISOString().slice(0, 10) + ' 23:59:60 UTC';
}

export function compareScales(entries, startIso, endIso) {
  assertLeapEntries(entries);
  const startMs = parseUtcIso(startIso);
  const endMs = parseUtcIso(endIso);
  if (endMs <= startMs) throw new RangeError('Start and end must be valid UTC instants in increasing order.');
  const startOffset = offsetAt(entries, startMs);
  const endOffset = offsetAt(entries, endMs);
  const posixSeconds = (endMs - startMs) / 1000;
  const leapSeconds = endOffset - startOffset;
  const crossed = entries.filter(entry => entry.effectiveMs > startMs && entry.effectiveMs <= endMs).map(entry => ({ ...entry, leapLabel: leapLabel(entry.effectiveMs) }));
  return { startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString(), startMs, endMs, posixSeconds, leapSeconds, taiSeconds: posixSeconds + leapSeconds, startOffset, endOffset, crossed };
}

export function formatLeapRows(entries) { assertLeapEntries(entries); return entries.slice(1).map(entry => ({ ...entry, effectiveUtc: new Date(entry.effectiveMs).toISOString(), leapLabel: leapLabel(entry.effectiveMs) })); }
