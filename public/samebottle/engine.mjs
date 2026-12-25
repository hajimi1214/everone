export const MARKER_IDS = ['12S', '18S', 'COI'];
export const TAXON_RANKS = ['Species', 'Genus', 'Family', 'Order', 'Class'];

function require(condition, message) {
  if (!condition) throw new TypeError(message);
}

export function validateCorpus(corpus) {
  require(corpus && typeof corpus === 'object' && corpus.schemaVersion === 1, 'Unsupported corpus format');
  require(corpus.source?.license === 'CC0-1.0' && corpus.source?.version === '1.4', 'Unexpected source identity');
  require(Array.isArray(corpus.samples) && corpus.samples.length === 39, 'Expected the fixed 39-sample subset');
  const sampleIds = new Set();
  for (const sample of corpus.samples) {
    require(typeof sample.sampleId === 'string' && /^EX2301_D\d{2}_\d{2}W$/.test(sample.sampleId), 'Invalid selected sample ID');
    require(!sampleIds.has(sample.sampleId), 'Duplicate sample ID');
    sampleIds.add(sample.sampleId);
    require(Number.isFinite(sample.depthMeters) && Number.isFinite(sample.latitude) && Number.isFinite(sample.longitude), 'Invalid sample coordinates or depth');
    require(Array.isArray(sample.markers) && sample.markers.length === MARKER_IDS.length, 'Each sample must contain exactly three markers');
    require(sample.markers.map(marker => marker.markerId).join('|') === MARKER_IDS.join('|'), 'Unexpected marker order or identity');
    for (const marker of sample.markers) {
      require(Number.isInteger(marker.recordCount) && marker.recordCount >= 0, 'Invalid archived record count');
      require(Number.isInteger(marker.unrankedRecordCount) && marker.unrankedRecordCount >= 0 && marker.unrankedRecordCount <= marker.recordCount, 'Invalid unranked record count');
      require(Array.isArray(marker.taxa), 'Missing taxon labels');
      for (const taxon of marker.taxa) {
        require(typeof taxon.rank === 'string' && typeof taxon.name === 'string' && taxon.name.length > 0, 'Invalid taxon label');
        require(typeof taxon.higherClassification === 'string' && Number.isInteger(taxon.recordCount) && taxon.recordCount > 0, 'Invalid taxon lineage or source-row count');
      }
    }
  }
  return corpus;
}

function taxonKey(rank, name) {
  return `${rank}\u001f${name}`;
}

export function analyzeSample(sample, rank, activeMarkers = MARKER_IDS) {
  require(sample && typeof sample === 'object' && Array.isArray(sample.markers), 'Invalid sample');
  require(TAXON_RANKS.includes(rank), 'Unsupported rank');
  require(Array.isArray(activeMarkers), 'Active markers must be an array');
  const activeSet = new Set(activeMarkers);
  require(activeSet.size === activeMarkers.length && activeMarkers.every(marker => MARKER_IDS.includes(marker)), 'Invalid active marker selection');

  const labels = new Map();
  const perMarker = {};
  for (const marker of sample.markers) {
    const markerLabels = new Map();
    for (const taxon of marker.taxa) {
      if (taxon.rank !== rank) continue;
      const key = taxonKey(taxon.rank, taxon.name);
      const parentPaths = markerLabels.get(key) ?? new Set();
      parentPaths.add(taxon.higherClassification);
      markerLabels.set(key, parentPaths);
      const entry = labels.get(key) ?? { rank: taxon.rank, name: taxon.name, markers: new Set(), parentPaths: new Set(), parentsByMarker: new Map() };
      entry.markers.add(marker.markerId);
      entry.parentPaths.add(taxon.higherClassification);
      const markerParents = entry.parentsByMarker.get(marker.markerId) ?? new Set();
      markerParents.add(taxon.higherClassification);
      entry.parentsByMarker.set(marker.markerId, markerParents);
      labels.set(key, entry);
    }
    perMarker[marker.markerId] = {
      recordCount: marker.recordCount,
      unrankedRecordCount: marker.unrankedRecordCount,
      labelCount: markerLabels.size,
      active: activeSet.has(marker.markerId)
    };
  }

  const taxa = [...labels.values()]
    .map(entry => {
      const allMarkers = MARKER_IDS.filter(marker => entry.markers.has(marker));
      const visibleMarkers = allMarkers.filter(marker => activeSet.has(marker));
      return {
        rank: entry.rank,
        name: entry.name,
        markers: allMarkers,
        visibleMarkers,
        visible: visibleMarkers.length > 0,
        parentPaths: [...entry.parentPaths].sort((left, right) => left.localeCompare(right, 'en')),
        parentsByMarker: Object.fromEntries([...entry.parentsByMarker].map(([marker, parents]) => [marker, [...parents].sort((left, right) => left.localeCompare(right, 'en'))])),
        parentPathDiffers: entry.parentPaths.size > 1
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'en'));
  const visible = taxa.filter(taxon => taxon.visible);
  const sharedVisible = visible.filter(taxon => taxon.visibleMarkers.length > 1);
  const lost = taxa.filter(taxon => !taxon.visible);
  const sharedAcrossAll = taxa.filter(taxon => taxon.markers.length === MARKER_IDS.length);

  return {
    rank,
    activeMarkers: [...activeMarkers],
    perMarker,
    totalLabels: taxa.length,
    visibleLabels: visible.length,
    sharedLabels: sharedVisible.length,
    exclusiveVisibleLabels: visible.length - sharedVisible.length,
    sharedAcrossAll: sharedAcrossAll.length,
    lostLabels: lost.length,
    taxa
  };
}

export function summarizeRankAcrossSamples(corpus, rank) {
  validateCorpus(corpus);
  require(TAXON_RANKS.includes(rank), 'Unsupported rank');
  const summaries = corpus.samples.map(sample => analyzeSample(sample, rank));
  return {
    rank,
    sampleCount: summaries.length,
    labelSampleIncidences: summaries.reduce((total, summary) => total + summary.totalLabels, 0),
    sharedSampleLabelIncidences: summaries.reduce((total, summary) => total + summary.sharedLabels, 0),
    tripleSampleLabelIncidences: summaries.reduce((total, summary) => total + summary.sharedAcrossAll, 0),
    samples: summaries
  };
}

export function buildEvidence(corpus, sampleId, rank, activeMarkers) {
  validateCorpus(corpus);
  const sample = corpus.samples.find(candidate => candidate.sampleId === sampleId);
  require(sample, 'Unknown sample ID');
  const analysis = analyzeSample(sample, rank, activeMarkers);
  return {
    format: 'everone-samebottle-evidence',
    formatVersion: 1,
    source: { ...corpus.source },
    sample: {
      sampleId: sample.sampleId,
      date: sample.date,
      sampleCollectionDevice: sample.sampleCollectionDevice,
      extractedWaterVolume: sample.extractedWaterVolume,
      depthMeters: sample.depthMeters,
      latitude: sample.latitude,
      longitude: sample.longitude
    },
    markerEventIds: Object.fromEntries(sample.markers.map(marker => [marker.markerId, marker.eventId])),
    query: { rank, activeMarkers: [...activeMarkers] },
    result: {
      visibleLabels: analysis.visibleLabels,
      sharedLabels: analysis.sharedLabels,
      exclusiveVisibleLabels: analysis.exclusiveVisibleLabels,
      lostLabels: analysis.lostLabels,
      taxa: analysis.taxa.filter(taxon => taxon.visible).map(taxon => ({
        rank: taxon.rank,
        name: taxon.name,
        markers: [...taxon.visibleMarkers],
        parentPaths: [...taxon.parentPaths],
        parentPathDiffers: taxon.parentPathDiffers
      }))
    },
    limits: ['Exact archive labels only; not a new organism identification.', 'A missing label after marker omission is a display-counterfactual, not biological absence.', 'No read counts, abundance, confidence, contamination or ecological claims.']
  };
}
