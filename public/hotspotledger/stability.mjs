import { analyzeRows, distanceKm } from './engine.mjs';

const MAX_INTERNAL_PAIRS = 2000000;
const EARTH_KM = 6371;
const BUCKET_KM = 20;

function prepareRows(rows) {
  const dates = new Map();
  return rows.map(row => {
    if (!dates.has(row.date)) dates.set(row.date, Date.parse(row.date + 'T00:00:00.000Z') / 60000);
    const latitude = row.latitude * Math.PI / 180;
    const longitude = row.longitude * Math.PI / 180;
    const latitudeRadius = EARTH_KM * Math.cos(latitude);
    return {
      row,
      utcMinutes: dates.get(row.date) + Number(row.time),
      bucketX: Math.floor(latitudeRadius * Math.cos(longitude) / BUCKET_KM),
      bucketY: Math.floor(latitudeRadius * Math.sin(longitude) / BUCKET_KM),
      bucketZ: Math.floor(EARTH_KM * Math.sin(latitude) / BUCKET_KM)
    };
  });
}

function minimumSpanningTree(members, timeWindowMinutes) {
  const included = new Uint8Array(members.length);
  const costs = new Float64Array(members.length).fill(Infinity);
  const parents = new Int32Array(members.length).fill(-1);
  const edges = [];
  costs[0] = 0;
  for (let step = 0; step < members.length; step += 1) {
    let selected = -1;
    for (let index = 0; index < members.length; index += 1) {
      if (!included[index] && (selected < 0 || costs[index] < costs[selected])) selected = index;
    }
    if (selected < 0 || !Number.isFinite(costs[selected])) throw new Error('Current group is disconnected in its UTC-qualified graph.');
    included[selected] = 1;
    const entry = members[selected];
    if (parents[selected] >= 0) {
      const previous = members[parents[selected]];
      edges.push({ from: previous.row.id, to: entry.row.id, distanceKm: costs[selected], minutesApart: Math.abs(entry.utcMinutes - previous.utcMinutes) });
    }
    for (let index = 0; index < members.length; index += 1) {
      if (included[index] || Math.abs(entry.utcMinutes - members[index].utcMinutes) > timeWindowMinutes) continue;
      const distance = distanceKm(entry.row, members[index].row);
      if (distance < costs[index]) { costs[index] = distance; parents[index] = selected; }
    }
  }
  return edges;
}

function lowerComponents(members, edges, minimumRadiusKm) {
  if (minimumRadiusKm === 0) return [];
  const neighbors = new Map(members.map(entry => [entry.row.id, []]));
  for (const edge of edges) if (edge.distanceKm < minimumRadiusKm) {
    neighbors.get(edge.from).push(edge.to); neighbors.get(edge.to).push(edge.from);
  }
  const unseen = new Set(neighbors.keys());
  const components = [];
  while (unseen.size) {
    const first = unseen.values().next().value;
    const pending = [first]; const component = [];
    unseen.delete(first);
    while (pending.length) {
      const current = pending.pop(); component.push(current);
      for (const neighbor of neighbors.get(current)) if (unseen.delete(neighbor)) pending.push(neighbor);
    }
    component.sort((firstId, secondId) => firstId - secondId); components.push(component);
  }
  return components.sort((first, second) => first[0] - second[0]);
}

function bucketKey(bucketX, bucketY, bucketZ) {
  return bucketX + ':' + bucketY + ':' + bucketZ;
}

function nextBridge(entries, members, memberIds, timeWindowMinutes, searchCapKm) {
  const buckets = new Map();
  for (const entry of entries) if (!memberIds.has(entry.row.id)) {
    const key = bucketKey(entry.bucketX, entry.bucketY, entry.bucketZ);
    const bucket = buckets.get(key) || []; bucket.push(entry); buckets.set(key, bucket);
  }
  let bridge = null;
  for (const member of members) {
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) for (let offsetY = -1; offsetY <= 1; offsetY += 1) for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
      const candidates = buckets.get(bucketKey(member.bucketX + offsetX, member.bucketY + offsetY, member.bucketZ + offsetZ));
      if (!candidates) continue;
      for (const candidate of candidates) {
        const minutesApart = Math.abs(member.utcMinutes - candidate.utcMinutes);
        if (minutesApart > timeWindowMinutes) continue;
        const distance = distanceKm(member.row, candidate.row);
        if (distance <= searchCapKm && (!bridge || distance < bridge.distanceKm || (distance === bridge.distanceKm && (member.row.id < bridge.from || (member.row.id === bridge.from && candidate.row.id < bridge.to))))) {
          bridge = { from: member.row.id, to: candidate.row.id, distanceKm: distance, minutesApart };
        }
      }
    }
  }
  return bridge;
}

export function prepareStabilityQuery(rows, sourceRowId, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Radius stability options must be an object.');
  if (!Number.isInteger(sourceRowId) || sourceRowId < 0) throw new RangeError('sourceRowId must be a nonnegative integer.');
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 150000) throw new RangeError('FIRMS row count is outside the bounded experiment.');
  const settings = { timeWindowMinutes: Number(options.timeWindowMinutes ?? 30), radiusKm: Number(options.radiusKm ?? 2), searchCapKm: Number(options.searchCapKm ?? 20) };
  if (!Number.isFinite(settings.searchCapKm) || settings.searchCapKm < settings.radiusKm || settings.searchCapKm > BUCKET_KM) throw new RangeError('searchCapKm must be finite, at least radiusKm, and at most 20 km.');
  const ids = new Set();
  for (const row of rows) {
    if (!row || !Number.isInteger(row.id) || row.id < 0 || ids.has(row.id)) throw new RangeError('Source row IDs must be unique nonnegative integers.');
    if (!Number.isFinite(row.latitude) || !Number.isFinite(row.longitude) || Math.abs(row.latitude) > 90 || Math.abs(row.longitude) > 180) throw new RangeError('Source row coordinates must be finite and within latitude/longitude bounds.');
    ids.add(row.id);
  }
  if (!ids.has(sourceRowId)) throw new RangeError('sourceRowId is not present in the input.');
  const current = analyzeRows(rows, settings).events.find(event => event.sourceRows.includes(sourceRowId));
  const sourceRows = [...current.sourceRows].sort((first, second) => first - second);
  return { settings, sourceRows };
}

export function analyzeRadiusStability(rows, sourceRowId, options = {}) {
  const { settings, sourceRows } = prepareStabilityQuery(rows, sourceRowId, options);
  const result = { status: 'work-limit', settings, sourceRowId, sourceRows, minimumRadiusKm: null, nextMergeRadiusKm: null, searchCapKm: settings.searchCapKm, cohesionEdges: [], lowerComponents: [], bridge: null };
  if (sourceRows.length * (sourceRows.length - 1) / 2 > MAX_INTERNAL_PAIRS) return result;
  const entries = prepareRows(rows);
  const byId = new Map(entries.map(entry => [entry.row.id, entry]));
  const members = sourceRows.map(id => byId.get(id));
  const cohesionEdges = minimumSpanningTree(members, settings.timeWindowMinutes);
  let minimumRadiusKm = 0;
  for (const edge of cohesionEdges) minimumRadiusKm = Math.max(minimumRadiusKm, edge.distanceKm);
  const bridge = nextBridge(entries, members, new Set(sourceRows), settings.timeWindowMinutes, settings.searchCapKm);
  return { ...result, status: 'ready', minimumRadiusKm, nextMergeRadiusKm: bridge?.distanceKm ?? null, cohesionEdges, lowerComponents: lowerComponents(members, cohesionEdges, minimumRadiusKm), bridge };
}
