const NTP_UNIX_OFFSET = 2208988800;

export function parseLeapSeconds(source) {
  if (typeof source !== 'string') throw new TypeError('Leap-second source must be text.');
  const entries = source.split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+#\s+(.+?)\s*$/);
    if (!match) return [];
    const ntpSeconds = Number(match[1]);
    const offset = Number(match[2]);
    const effectiveMs = (ntpSeconds - NTP_UNIX_OFFSET) * 1000;
    const dateLabel = match[3];
    const parsed = Date.parse(dateLabel + ' UTC');
    if (!Number.isSafeInteger(ntpSeconds) || !Number.isSafeInteger(offset) || !Number.isFinite(effectiveMs) || !Number.isFinite(parsed)) throw new RangeError('Invalid leap-second entry.');
    return [{ ntpSeconds, offset, effectiveMs: parsed, dateLabel }];
  });
  assertLeapEntries(entries);
  return entries;
}

function assertLeapEntries(entries) {
  if (!Array.isArray(entries) || entries.length < 2 || entries[0].offset !== 10) throw new RangeError('Unexpected initial TAI-UTC offset.');
  for (let index = 1; index < entries.length; index += 1) {
    if (!Number.isSafeInteger(entries[index].ntpSeconds) || !Number.isSafeInteger(entries[index].offset) || !Number.isFinite(entries[index].effectiveMs) || entries[index].effectiveMs <= entries[index - 1].effectiveMs || entries[index].offset - entries[index - 1].offset !== 1) throw new RangeError('Leap-second table is not strictly increasing.');
  }
  const last = entries.at(-1);
  if (last.ntpSeconds !== 3692217600 || last.offset !== 37) throw new RangeError('Leap-second table is truncated or not the archived IANA table.');
}

export function offsetAt(entries, epochMs) {
  if (!Array.isArray(entries) || !Number.isFinite(epochMs)) throw new TypeError('Invalid leap-second lookup.');
  assertLeapEntries(entries);
  let offset = entries[0]?.offset ?? 0;
  for (const entry of entries) { if (entry.effectiveMs > epochMs) break; offset = entry.offset; }
  return offset;
}

export function compareScales(entries, startIso, endIso) {
  assertLeapEntries(entries);
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) throw new RangeError('Start and end must be valid UTC instants in increasing order.');
  const startOffset = offsetAt(entries, startMs);
  const endOffset = offsetAt(entries, endMs);
  const posixSeconds = (endMs - startMs) / 1000;
  const leapSeconds = endOffset - startOffset;
  return { startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString(), posixSeconds, leapSeconds, taiSeconds: posixSeconds + leapSeconds, startOffset, endOffset, crossed: entries.filter(entry => entry.effectiveMs > startMs && entry.effectiveMs <= endMs).map(entry => ({ ...entry, leapLabel: new Date(entry.effectiveMs - 1000).toISOString().slice(0, 10) + ' 23:59:60 UTC' })) };
}

export function formatLeapRows(entries) { return entries.slice(1).map(entry => ({ ...entry, effectiveUtc: new Date(entry.effectiveMs).toISOString(), leapLabel: new Date(entry.effectiveMs - 1000).toISOString().slice(0, 10) + ' 23:59:60 UTC' })); }
