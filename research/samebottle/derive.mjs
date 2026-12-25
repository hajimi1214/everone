import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const inputDirectory = process.argv[2];
const archivePath = process.argv[3];
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outputPath = path.join(projectRoot, 'public/samebottle/data.json');
const markerByTarget = new Map([
  ['12S rRNA (SSU mitochondria)', '12S'],
  ['18S rRNA (SSU eukaryote)', '18S'],
  ['COI', 'COI']
]);
const markerInfo = {
  '12S': { title: '12S', subtitle: '线粒体标记 · V5–V6' },
  '18S': { title: '18S', subtitle: '真核生物标记 · V9' },
  COI: { title: 'COI', subtitle: '细胞色素氧化酶 I' }
};
const markerOrder = ['12S', '18S', 'COI'];

if (!inputDirectory) {
  throw new Error('Usage: node research/samebottle/derive.mjs <extracted-dwca-directory> [archive.zip]');
}

function splitTsv(line) {
  return line.split('\t');
}

async function eachTsvRow(filePath, callback) {
  const input = readline.createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity
  });
  let columns;
  for await (const line of input) {
    const fields = splitTsv(line);
    if (!columns) {
      columns = fields;
      continue;
    }
    callback(Object.fromEntries(columns.map((column, index) => [column, fields[index] ?? ''])));
  }
}

async function sha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

const dnaPath = path.join(inputDirectory, 'dnaderiveddata.txt');
const occurrencePath = path.join(inputDirectory, 'occurrence.txt');
const emlPath = path.join(inputDirectory, 'eml.xml');
const eml = await readFile(emlPath, 'utf8');
if (!/<citation>[\s\S]*?Version 1\.4[\s\S]*?v=1\.4[\s\S]*?<\/citation>/i.test(eml)) {
  throw new Error('The archive EML does not identify the pinned v1.4 citation.');
}
const dnaByOccurrence = new Map();
await eachTsvRow(dnaPath, row => {
  const marker = markerByTarget.get(row.target_gene);
  if (!marker || !row.occurrenceID) return;
  const metadata = dnaByOccurrence.get(row.occurrenceID) ?? new Set();
  metadata.add(JSON.stringify({
    marker,
    targetGene: row.target_gene,
    targetSubfragment: row.target_subfragment,
    classifier: row.otu_class_appr,
    referenceDatabase: row.otu_db,
    comparisonMethod: row.otu_seq_comp_appr,
    sampleCollectionDevice: row.samp_collec_device,
    extractedWaterVolume: row.samp_vol_we_dna_ext
  }));
  dnaByOccurrence.set(row.occurrenceID, metadata);
});

const samplesById = new Map();
let occurrenceRows = 0;
await eachTsvRow(occurrencePath, row => {
  occurrenceRows += 1;
  if (!row.materialSampleID?.startsWith('EX2301_D')) return;
  const rowSources = dnaByOccurrence.get(row.occurrenceID);
  if (!rowSources) return;
  const sourceMetadata = [...rowSources].map(value => JSON.parse(value));
  const matchingSources = sourceMetadata.filter(source => markerOrder.includes(source.marker));
  if (matchingSources.length !== 1) {
    throw new Error(`Expected one marker for ${row.occurrenceID}, found ${matchingSources.length}`);
  }
  const source = matchingSources[0];
  const sample = samplesById.get(row.materialSampleID) ?? {
    sampleId: row.materialSampleID,
    date: row.eventDate,
    depthMeters: Number(row.minimumDepthInMeters),
    latitude: Number(row.decimalLatitude),
    longitude: Number(row.decimalLongitude),
    waterBody: row.waterBody,
    locality: row.locality,
    sampleCollectionDevice: source.sampleCollectionDevice,
    extractedWaterVolume: source.extractedWaterVolume,
    markers: new Map()
  };
  const previous = samplesById.get(row.materialSampleID);
  if (previous && (previous.date !== row.eventDate || previous.depthMeters !== Number(row.minimumDepthInMeters) || previous.latitude !== Number(row.decimalLatitude) || previous.longitude !== Number(row.decimalLongitude) || previous.sampleCollectionDevice !== source.sampleCollectionDevice || previous.extractedWaterVolume !== source.extractedWaterVolume)) {
    throw new Error(`Sample metadata disagrees across marker rows: ${row.materialSampleID}`);
  }
  const marker = sample.markers.get(source.marker) ?? {
    ...markerInfo[source.marker],
    markerId: source.marker,
    eventId: row.eventID,
    targetGene: source.targetGene,
    targetSubfragment: source.targetSubfragment,
    classifier: source.classifier,
    referenceDatabase: source.referenceDatabase,
    comparisonMethod: source.comparisonMethod,
    recordCount: 0,
    unrankedRecordCount: 0,
    taxa: new Map()
  };
  if (marker.targetGene !== source.targetGene || marker.targetSubfragment !== source.targetSubfragment || marker.classifier !== source.classifier || marker.referenceDatabase !== source.referenceDatabase || marker.comparisonMethod !== source.comparisonMethod) {
    throw new Error(`Marker method metadata disagrees within ${row.materialSampleID} / ${source.marker}`);
  }
  if (marker.eventId !== row.eventID) throw new Error(`Marker event ID changes within ${row.materialSampleID} / ${source.marker}`);
  marker.recordCount += 1;
  if (!row.taxonRank || !row.scientificName) {
    marker.unrankedRecordCount += 1;
  } else {
    const taxonKey = JSON.stringify([row.taxonRank, row.scientificName, row.higherClassification, row.scientificNameID]);
    const taxon = marker.taxa.get(taxonKey) ?? {
      rank: row.taxonRank,
      name: row.scientificName,
      higherClassification: row.higherClassification,
      scientificNameId: row.scientificNameID,
      recordCount: 0
    };
    taxon.recordCount += 1;
    marker.taxa.set(taxonKey, taxon);
  }
  sample.markers.set(source.marker, marker);
  samplesById.set(row.materialSampleID, sample);
});

const samples = [...samplesById.values()]
  .filter(sample => markerOrder.every(marker => sample.markers.has(marker)))
  .sort((left, right) => left.sampleId.localeCompare(right.sampleId, 'en'))
  .map(sample => ({
    ...sample,
    markers: markerOrder.map(markerId => {
      const marker = sample.markers.get(markerId);
      return {
        ...marker,
        taxa: [...marker.taxa.values()].sort((left, right) => left.rank.localeCompare(right.rank, 'en') || left.name.localeCompare(right.name, 'en') || left.higherClassification.localeCompare(right.higherClassification, 'en'))
      };
    })
  }));

if (samples.length !== 39) {
  throw new Error(`Expected 39 three-marker ROV samples; found ${samples.length}`);
}

const sourceFiles = {
  emlSha256: await sha256(emlPath),
  occurrenceSha256: await sha256(occurrencePath),
  dnaDerivedDataSha256: await sha256(dnaPath)
};
if (archivePath) sourceFiles.archiveSha256 = await sha256(archivePath);
const samplePayload = JSON.stringify(samples);
const document = {
  schemaVersion: 1,
  source: {
    title: 'NOAA Ocean Exploration seawater eDNA metabarcoding (EX2301)',
    publisher: 'NOAA Ocean Exploration',
    version: '1.4',
    doi: '10.15468/a6r5cr',
    datasetUuid: '9806a672-b859-4175-8432-f805b5ce8f30',
    license: 'CC0-1.0',
    archiveUrl: 'https://ipt-obis.gbif.us/archive.do?r=noaa-oer-okeanos-ex2301&v=1.4',
    datasetUrl: 'https://ipt-obis.gbif.us/resource?r=noaa-oer-okeanos-ex2301&v=1.4',
    sourceFiles,
    occurrenceRows
  },
  selection: {
    rule: 'Keep EX2301_D* materialSampleID groups with 12S, 18S and COI rows sharing the same sample ID, date and depth; preserve each marker-specific eventID.',
    sampleCount: samples.length,
    markers: markerOrder
  },
  samples,
  samplesSha256: createHash('sha256').update(samplePayload).digest('hex')
};
await writeFile(outputPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ outputPath, sampleCount: samples.length, occurrenceRows, sourceFiles, samplesSha256: document.samplesSha256 }, null, 2));
