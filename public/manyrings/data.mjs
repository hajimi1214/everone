export const dataset = {
  format: 'everone-manyrings',
  version: 1,
  site: {
    name: 'Grasshopper Recollection',
    locality: 'Arizona, United States',
    code: 'AZ523',
    species: 'Pinus ponderosa',
    latitude: 34.07,
    longitude: -110.62,
    elevationMetres: 1798,
    measurementSource: 'Graybill, D.A. (1997). NOAA/WDS Paleoclimatology, DOI 10.25921/98e4-0a86.',
    comparisonYear: 1930,
    previousYear: 1929,
    contributors: [
      { id: 'GRS341', before: 200, after: 199 },
      { id: 'GRS342', before: 168, after: 146 },
      { id: 'GRS351', before: 151, after: 195 },
      { id: 'GRS352', before: 114, after: 94 },
      { id: 'GRS361', before: 182, after: 237 },
      { id: 'GRS362', before: 169, after: 164 },
      { id: 'GRS371', before: 103, after: 133 },
      { id: 'GRS372', before: 74, after: 102 },
      { id: 'GRS391', before: 136, after: 137 },
      { id: 'GRS401', before: 63, after: 72 },
      { id: 'GRS402', before: 102, after: 76 },
      { id: 'GRS411', before: 92, after: 87 },
      { id: 'GRS412', before: 85, after: 74 },
      { id: 'GRS421', before: 75, after: 85 },
      { id: 'GRS422', before: 94, after: 80 },
      { id: 'GRS441', before: 134, after: 135 },
      { id: 'GRS442', before: 116, after: 157 },
      { id: 'GRS471', before: 107, after: 78 },
      { id: 'GRS472', before: 124, after: 87 },
      { id: 'GRS481', before: 36, after: 33 },
      { id: 'GRS491', before: 69, after: 57 },
      { id: 'GRS492', before: 69, after: 73 },
      { id: 'GRS521', before: 72, after: 56 },
      { id: 'GRS522', before: 31, after: 22 },
      { id: 'GRS601', before: 66, after: 88 },
      { id: 'GRS602', before: 113, after: 137 }
    ],
    chronology: [
      { year: 1929, index: 1.209, sampleCount: 26 },
      { year: 1930, index: 1.219, sampleCount: 26 }
    ]
  },
  note: 'The paired raw-width records are a deliberately small 1929–1930 excerpt from the NOAA NCEI AZ523 tree-ring measurement archive. The two indexed values are the matching published standardized site chronology; the quantities are distinct and are not interchangeable. Cited original investigator and DOI are given above. Do not infer tree counts from series IDs.',
  provenance: {
    accessedDate: '2026-12-24',
    archiveUnitMm: 0.01,
    originalRecordStopCode: 999,
    rawFile: { byteLength: 51250, sha256: 'c0fdfceedcadcad3a558d44f0168e486022996b1067543b247e46f57d0fbe83b' },
    chronologyFile: { byteLength: 8223, sha256: 'f19deed5e2a02216206d44f5023c935e818f084851dea8ea1f0e428497df3e6c' }
  },
  sources: [
    { label: 'NCEI study metadata and citation', href: 'https://www.ncei.noaa.gov/metadata/geoportal/rest/metadata/item/noaa-tree-3359/html' },
    { label: 'Original Tucson Decadal ring-width archive', href: 'https://www.ncei.noaa.gov/pub/data/paleo/treering/measurements/northamerica/usa/az523.rwl' },
    { label: 'Published standardized site chronology', href: 'https://www.ncei.noaa.gov/pub/data/paleo/treering/chronologies/northamerica/usa/az523-crn-noaa.txt' },
    { label: 'NCEI tree-ring measurements and file formats', href: 'https://www.ncei.noaa.gov/pub/data/paleo/treering/treeinfo.pdf' }
  ]
};
