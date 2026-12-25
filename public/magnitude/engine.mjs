const LOG10_E = Math.LOG10E;

function finite(value, label) { if (!Number.isFinite(value)) throw new TypeError(label + ' must be finite.'); return value; }
function positiveInteger(value, label) { if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(label + ' must be a positive integer.'); return value; }

export function validateCatalog(source, manifest) {
  if (!source || source.type !== 'FeatureCollection' || !Array.isArray(source.features)) throw new TypeError('USGS catalog must be a GeoJSON FeatureCollection.');
  if (!manifest || manifest.schemaVersion !== 1 || source.features.length !== manifest.eventCount) throw new RangeError('Catalog count does not match the frozen source manifest.');
  const ids = new Set();
  const events = source.features.map((feature, index) => {
    if (!feature || feature.type !== 'Feature' || typeof feature.id !== 'string' || ids.has(feature.id) || !feature.properties || !Array.isArray(feature.geometry?.coordinates) || feature.geometry.coordinates.length < 3) throw new TypeError('Catalog event ' + index + ' has an invalid identity or geometry.');
    ids.add(feature.id);
    const magnitude = finite(Number(feature.properties.mag), 'magnitude');
    const time = positiveInteger(Number(feature.properties.time), 'event time');
    const longitude = finite(Number(feature.geometry.coordinates[0]), 'longitude');
    const latitude = finite(Number(feature.geometry.coordinates[1]), 'latitude');
    const depth = finite(Number(feature.geometry.coordinates[2]), 'depth');
    return { id: feature.id, magnitude, time, longitude, latitude, depth, place: typeof feature.properties.place === 'string' ? feature.properties.place : '', status: feature.properties.status ?? null, magType: feature.properties.magType ?? null };
  });
  return events.sort((first, second) => first.time - second.time || first.id.localeCompare(second.id));
}

export function summarizeThreshold(events, threshold, binWidth = 0.1) {
  finite(threshold, 'threshold'); finite(binWidth, 'bin width');
  if (binWidth <= 0 || threshold < -2 || threshold > 10) throw new RangeError('threshold options are outside the finite experiment.');
  const selected = events.filter(event => event.magnitude >= threshold);
  if (!selected.length) return { threshold, binWidth, count: 0, min: null, max: null, mean: null, bValue: null, selectedIds: [] };
  const mean = selected.reduce((sum, event) => sum + event.magnitude, 0) / selected.length;
  const denominator = mean - (threshold - binWidth / 2);
  const bValue = denominator > 0 ? LOG10_E / denominator : null;
  return { threshold, binWidth, count: selected.length, min: Math.min(...selected.map(event => event.magnitude)), max: Math.max(...selected.map(event => event.magnitude)), mean, bValue, selectedIds: selected.map(event => event.id) };
}

export function compareThresholds(events, thresholds = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]) {
  if (!Array.isArray(thresholds) || thresholds.length < 2 || thresholds.some(value => !Number.isFinite(value))) throw new TypeError('thresholds must be finite.');
  return thresholds.map(threshold => summarizeThreshold(events, threshold));
}

export function validateAndAnalyze(source, manifest) {
  const events = validateCatalog(source, manifest);
  return { events, summaries: compareThresholds(events) };
}
