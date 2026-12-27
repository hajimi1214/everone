import { prepareStabilityQuery } from './stability.mjs';
import { distanceKm } from './engine.mjs';

const MAX_INTERNAL_PAIRS = 200000;
const MAX_EXTERNAL_CHECKS = 2000000;
const MAX_TIME = 180;
const CAP_KM = 20;
const EARTH_KM = 6371;

function disjointSets(size) {
  const parent = Int32Array.from({ length: size }, (unused, index) => index);
  const sizes = new Uint32Array(size).fill(1);
  function find(index) {
    while (parent[index] !== index) { parent[index] = parent[parent[index]]; index = parent[index]; }
    return index;
  }
  function join(first, second) {
    let firstRoot = find(first); let secondRoot = find(second);
    if (firstRoot === secondRoot) return false;
    if (sizes[firstRoot] < sizes[secondRoot]) [firstRoot, secondRoot] = [secondRoot, firstRoot];
    parent[secondRoot] = firstRoot; sizes[firstRoot] += sizes[secondRoot];
    return true;
  }
  return { find, join };
}

function partition(sourceRows, sets) {
  const groups = new Map();
  sourceRows.forEach((id, index) => {
    const root = sets.find(index);
    const group = groups.get(root) || []; group.push(id); groups.set(root, group);
  });
  return [...groups.values()].sort((first, second) => first[0] - second[0]);
}

function prepare(row) {
  const latitude = row.latitude * Math.PI / 180;
  const longitude = row.longitude * Math.PI / 180;
  return {
    row,
    minute: Date.parse(row.date + 'T00:00:00.000Z') / 60000 + Number(row.time),
    horizontal: Math.floor(EARTH_KM * Math.cos(latitude) * Math.cos(longitude) / CAP_KM),
    depth: Math.floor(EARTH_KM * Math.cos(latitude) * Math.sin(longitude) / CAP_KM),
    vertical: Math.floor(EARTH_KM * Math.sin(latitude) / CAP_KM)
  };
}

function key(horizontal, depth, vertical) { return horizontal + ':' + depth + ':' + vertical; }
function compareEdges(first, second) { return first.distanceKm - second.distanceKm || first.from - second.from || first.to - second.to; }
function witness(edge) { return { from: edge.from, to: edge.to, distanceKm: edge.distanceKm, minutesApart: edge.minutesApart }; }

function collectInternal(members) {
  const edges = [];
  for (let first = 0; first < members.length; first += 1) for (let second = first + 1; second < members.length; second += 1) {
    const minutesApart = Math.abs(members[first].minute - members[second].minute);
    if (minutesApart > MAX_TIME) continue;
    const distance = distanceKm(members[first].row, members[second].row);
    if (distance <= CAP_KM) edges.push({ from: members[first].row.id, to: members[second].row.id, distanceKm: distance, minutesApart, first, second });
  }
  return edges.sort(compareEdges);
}

function collectExternal(entries, members, memberIds) {
  const buckets = new Map();
  for (const entry of entries) if (!memberIds.has(entry.row.id)) {
    const bucketKey = key(entry.horizontal, entry.depth, entry.vertical);
    const bucket = buckets.get(bucketKey) || []; bucket.push(entry); buckets.set(bucketKey, bucket);
  }
  const bestByMinute = Array(MAX_TIME + 1).fill(null);
  let checks = 0;
  for (const member of members) {
    for (let offsetHorizontal = -1; offsetHorizontal <= 1; offsetHorizontal += 1) for (let offsetDepth = -1; offsetDepth <= 1; offsetDepth += 1) for (let offsetVertical = -1; offsetVertical <= 1; offsetVertical += 1) {
      const candidates = buckets.get(key(member.horizontal + offsetHorizontal, member.depth + offsetDepth, member.vertical + offsetVertical));
      if (!candidates) continue;
      for (const candidate of candidates) {
        checks += 1;
        if (checks > MAX_EXTERNAL_CHECKS) return null;
        const minutesApart = Math.abs(member.minute - candidate.minute);
        if (minutesApart > MAX_TIME) continue;
        const distance = distanceKm(member.row, candidate.row);
        if (distance > CAP_KM) continue;
        const edge = { from: member.row.id, to: candidate.row.id, distanceKm: distance, minutesApart };
        if (!bestByMinute[minutesApart] || compareEdges(edge, bestByMinute[minutesApart]) < 0) bestByMinute[minutesApart] = edge;
      }
    }
  }
  return { bestByMinute, checks };
}

function internalAt(sourceRows, edges, timeWindowMinutes) {
  const sets = disjointSets(sourceRows.length);
  const tree = [];
  for (const edge of edges) {
    if (edge.minutesApart <= timeWindowMinutes && sets.join(edge.first, edge.second)) tree.push(edge);
    if (tree.length === sourceRows.length - 1) break;
  }
  if (tree.length !== sourceRows.length - 1) return { minimumRadiusKm: null, cohesionEdges: [], lowerComponents: partition(sourceRows, sets) };
  const minimumRadiusKm = tree.length ? tree[tree.length - 1].distanceKm : 0;
  const below = disjointSets(sourceRows.length);
  for (const edge of tree) if (edge.distanceKm < minimumRadiusKm) below.join(edge.first, edge.second);
  return { minimumRadiusKm, cohesionEdges: tree.map(witness), lowerComponents: minimumRadiusKm === 0 ? [] : partition(sourceRows, below) };
}

export function analyzeMembershipRegion(rows, sourceRowId, options = {}) {
  const baseline = prepareStabilityQuery(rows, sourceRowId, options);
  const sourceRows = baseline.sourceRows;
  const result = {
    status: 'work-limit',
    sourceRowId, sourceRows, settings: { timeWindowMinutes: baseline.settings.timeWindowMinutes, radiusKm: baseline.settings.radiusKm },
    domain: { minimumTimeMinutes: 0, maximumTimeMinutes: MAX_TIME, integerTimeOnly: true, minimumRadiusKm: 0, minimumRadiusInclusive: false, maximumRadiusKm: CAP_KM, maximumRadiusInclusive: true },
    limits: { internalPairs: MAX_INTERNAL_PAIRS, externalChecks: MAX_EXTERNAL_CHECKS },
    slabs: []
  };
  if (sourceRows.length * (sourceRows.length - 1) / 2 > MAX_INTERNAL_PAIRS) return { ...result, reason: 'internal-pairs' };
  const entries = rows.map(prepare);
  const memberIds = new Set(sourceRows);
  const byId = new Map(entries.map(entry => [entry.row.id, entry]));
  const members = sourceRows.map(id => byId.get(id));
  const edges = collectInternal(members);
  const external = collectExternal(entries, members, memberIds);
  if (!external) return { ...result, reason: 'external-checks' };
  const times = [...new Set([0, ...edges.map(edge => edge.minutesApart), ...external.bestByMinute.flatMap((edge, minute) => edge ? [minute] : [])])].sort((first, second) => first - second);
  const slabs = [];
  let bridge = null;
  for (let index = 0; index < times.length; index += 1) {
    const timeFromMinutes = times[index];
    const timeThroughMinutes = index + 1 < times.length ? times[index + 1] - 1 : MAX_TIME;
    const nextBridge = external.bestByMinute[timeFromMinutes];
    if (nextBridge && (!bridge || compareEdges(nextBridge, bridge) < 0)) bridge = nextBridge;
    const internal = internalAt(sourceRows, edges, timeFromMinutes);
    const nextMergeRadiusKm = bridge?.distanceKm ?? null;
    const canPersist = internal.minimumRadiusKm !== null && (nextMergeRadiusKm === null || internal.minimumRadiusKm < nextMergeRadiusKm);
    const previous = slabs[slabs.length - 1];
    if (previous && previous.minimumRadiusKm === internal.minimumRadiusKm && previous.nextMergeRadiusKm === nextMergeRadiusKm) {
      previous.timeThroughMinutes = timeThroughMinutes;
      previous.lowerComponents = internal.lowerComponents;
    } else slabs.push({ timeFromMinutes, timeThroughMinutes, ...internal, nextMergeRadiusKm, upperInclusive: nextMergeRadiusKm === null, canPersist, bridge: bridge ? { ...bridge } : null });
  }
  return { ...result, status: 'ready', internalEdgeCount: edges.length, externalChecks: external.checks, slabs };
}
