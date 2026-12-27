const EARTH_KM = 6371;

function number(value, label) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TypeError(label + ' must be finite.');
  return parsed;
}

function integer(value, label) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new TypeError(label + ' must be an integer.');
  return parsed;
}

function parseTime(value) {
  const digits = String(value).trim().padStart(4, '0');
  if (!/^\d{4}$/.test(digits)) throw new TypeError('acq_time must be HHMM.');
  const hour = Number(digits.slice(0, 2));
  const minute = Number(digits.slice(2));
  if (hour > 23 || minute > 59) throw new RangeError('acq_time is outside UTC day.');
  return hour * 60 + minute;
}

function parseDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new RangeError('acq_date must be a real UTC calendar date.');
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) throw new RangeError('acq_date must be a real UTC calendar date.');
  return timestamp / 60000;
}

export function distanceKm(first, second) {
  const latitude1 = first.latitude * Math.PI / 180;
  const latitude2 = second.latitude * Math.PI / 180;
  const dLatitude = latitude2 - latitude1;
  const dLongitude = (second.longitude - first.longitude) * Math.PI / 180;
  const a = Math.sin(dLatitude / 2) ** 2 + Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(dLongitude / 2) ** 2;
  const clamped = Math.max(0, Math.min(1, a));
  return EARTH_KM * 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

function csvFields(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && line[index + 1] === '"' && quoted) { field += '"'; index += 1; }
    else if (character === '"') quoted = !quoted;
    else if (character === ',' && !quoted) { fields.push(field); field = ''; }
    else field += character;
  }
  fields.push(field);
  return fields;
}

export function parseCsv(text, manifest) {
  if (typeof text !== 'string' || text.length < 100) throw new TypeError('FIRMS CSV is empty.');
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.length > 0);
  const header = csvFields(lines[0]);
  const required = ['latitude', 'longitude', 'acq_date', 'acq_time', 'satellite', 'confidence', 'frp', 'daynight'];
  if (required.some(column => !header.includes(column))) throw new TypeError('FIRMS CSV is missing a required column.');
  const positions = Object.fromEntries(required.map(column => [column, header.indexOf(column)]));
  if (manifest && lines.length - 1 !== manifest.rowCount) throw new RangeError('FIRMS row count does not match the frozen manifest.');
  const rows = lines.slice(1).map((line, index) => {
    const fields = csvFields(line);
    const row = {
      id: index,
      latitude: number(fields[positions.latitude], 'latitude'),
      longitude: number(fields[positions.longitude], 'longitude'),
      date: fields[positions.acq_date],
      time: parseTime(fields[positions.acq_time]),
      timeLabel: String(fields[positions.acq_time]).padStart(4, '0'),
      satellite: fields[positions.satellite],
      confidence: fields[positions.confidence],
      frp: number(fields[positions.frp], 'frp'),
      daynight: fields[positions.daynight]
    };
    parseDate(row.date);
    if (Math.abs(row.latitude) > 90 || Math.abs(row.longitude) > 180) throw new RangeError('FIRMS row ' + index + ' has invalid coordinates.');
    return row;
  });
  return rows;
}

function createUnionFind(size) {
  const parent = new Int32Array(size);
  const rank = new Uint8Array(size);
  for (let index = 0; index < size; index += 1) parent[index] = index;
  function find(value) {
    let root = value;
    while (parent[root] !== root) root = parent[root];
    while (parent[value] !== value) { const next = parent[value]; parent[value] = root; value = next; }
    return root;
  }
  function union(first, second) {
    let left = find(first); let right = find(second);
    if (left === right) return false;
    if (rank[left] < rank[right]) [left, right] = [right, left];
    parent[right] = left;
    if (rank[left] === rank[right]) rank[left] += 1;
    return true;
  }
  return { find, union };
}

function clusterRows(rows, { timeWindowMinutes, radiusKm }) {
  const window = integer(timeWindowMinutes, 'time window');
  const radius = number(radiusKm, 'radius');
  if (window < 0 || window > 180 || radius <= 0 || radius > 20) throw new RangeError('finite clustering limits are exceeded.');
  const unionFind = createUnionFind(rows.length);
  const dates = new Map();
  const prepared = rows.map((row, index) => {
    if (!dates.has(row.date)) dates.set(row.date, parseDate(row.date));
    const time = integer(row.time, 'UTC minute');
    if (time < 0 || time >= 1440) throw new RangeError('UTC minute is outside UTC day.');
    const latitudeRadians = row.latitude * Math.PI / 180;
    const longitudeRadians = row.longitude * Math.PI / 180;
    const latitudeRadius = EARTH_KM * Math.cos(latitudeRadians);
    const bucketX = Math.floor(latitudeRadius * Math.cos(longitudeRadians) / radius);
    const bucketY = Math.floor(latitudeRadius * Math.sin(longitudeRadians) / radius);
    const bucketZ = Math.floor(EARTH_KM * Math.sin(latitudeRadians) / radius);
    return { row, index, time, utcMinutes: dates.get(row.date) + time, bucketX, bucketY, bucketZ, bucket: bucketX + ':' + bucketY + ':' + bucketZ };
  });
  const ordered = prepared.slice().sort((first, second) => first.utcMinutes - second.utcMinutes || first.row.id - second.row.id);
  const active = new Map();
  const edges = [];
  let queueHead = 0;
  for (const entry of ordered) {
    while (queueHead < ordered.length && entry.utcMinutes - ordered[queueHead].utcMinutes > window) {
      const expired = ordered[queueHead];
      const list = active.get(expired.bucket);
      if (list) { list.delete(expired); if (!list.size) active.delete(expired.bucket); }
      queueHead += 1;
    }
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) for (let offsetY = -1; offsetY <= 1; offsetY += 1) for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
      const candidates = active.get((entry.bucketX + offsetX) + ':' + (entry.bucketY + offsetY) + ':' + (entry.bucketZ + offsetZ));
      if (!candidates) continue;
      for (const candidate of candidates) {
        const minutesApart = entry.utcMinutes - candidate.utcMinutes;
        const distance = distanceKm(entry.row, candidate.row);
        if (minutesApart <= window && distance <= radius && unionFind.union(entry.index, candidate.index)) edges.push({ from: candidate.index, to: entry.index, distanceKm: distance, minutesApart });
      }
    }
    const list = active.get(entry.bucket) || new Set();
    list.add(entry); active.set(entry.bucket, list);
  }

  const groups = new Map();
  for (const entry of prepared) {
    const root = unionFind.find(entry.index);
    const group = groups.get(root) || { members: [], witnessEdges: [] };
    group.members.push(entry); groups.set(root, group);
  }
  for (const edge of edges) groups.get(unionFind.find(edge.from)).witnessEdges.push({ ...edge, from: prepared[edge.from].row.id, to: prepared[edge.to].row.id });
  return [...groups.values()].map(({ members, witnessEdges }, index) => {
    let latitudeSum = 0; let longitudeSineSum = 0; let longitudeCosineSum = 0; let maxFrp = -Infinity; let sumFrp = 0;
    let start = members[0]; let end = members[0];
    for (const entry of members) {
      latitudeSum += entry.row.latitude;
      const longitudeRadians = entry.row.longitude * Math.PI / 180;
      longitudeSineSum += Math.sin(longitudeRadians); longitudeCosineSum += Math.cos(longitudeRadians);
      maxFrp = Math.max(maxFrp, entry.row.frp); sumFrp += entry.row.frp;
      if (entry.utcMinutes < start.utcMinutes) start = entry;
      if (entry.utcMinutes > end.utcMinutes) end = entry;
    }
    return {
      id: 'event-' + String(index + 1).padStart(5, '0'),
      rows: members.length,
      latitude: latitudeSum / members.length,
      longitude: Math.hypot(longitudeSineSum, longitudeCosineSum) <= Number.EPSILON * members.length ? members[0].row.longitude : Math.atan2(longitudeSineSum, longitudeCosineSum) * 180 / Math.PI,
      start: start.time,
      end: end.time,
      startUtc: new Date(start.utcMinutes * 60000).toISOString(),
      endUtc: new Date(end.utcMinutes * 60000).toISOString(),
      maxFrp,
      sumFrp,
      confidence: [...new Set(members.map(entry => entry.row.confidence))].sort(),
      daynight: [...new Set(members.map(entry => entry.row.daynight))].sort(),
      sourceRows: members.map(entry => entry.row.id),
      witnessEdges
    };
  }).sort((first, second) => second.rows - first.rows || first.id.localeCompare(second.id));
}

export function analyzeRows(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 150000) throw new RangeError('FIRMS row count is outside the bounded experiment.');
  const timeWindowMinutes = options.timeWindowMinutes ?? 30;
  const radiusKm = options.radiusKm ?? 2;
  const slices = new Map();
  for (const row of rows) { const key = row.date + '|' + row.timeLabel + '|' + row.satellite; slices.set(key, (slices.get(key) || 0) + 1); }
  const events = clusterRows(rows, { timeWindowMinutes, radiusKm });
  return {
    rowCount: rows.length,
    sliceCount: slices.size,
    slices: [...slices.entries()].map(([key, count]) => { const [date, timeLabel, satellite] = key.split('|'); return { date, timeLabel, satellite, rows: count }; }).sort((a, b) => a.date.localeCompare(b.date) || a.timeLabel.localeCompare(b.timeLabel)),
    events,
    settings: { timeWindowMinutes, radiusKm },
    largestEvent: events[0] || null
  };
}
