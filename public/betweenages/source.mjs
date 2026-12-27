const CORE = 'GeoB7138-2';

const AGE_HEADERS = [
  'Event',
  'Depth sed [m]',
  'Depth top [m]',
  'Depth bot [m]',
  'Age [ka BP] (Age, 14C calibrated, CALIB 7....)',
  'Age e [±]',
  'Age dated min [ka] (lower, 61 % (1s), Age, calibr...)',
  'Age dated max [ka] (upper, 61 % (1s), Age, calibr...)',
  'Age dated min [ka] (lower, 95.4 % (2s), Age, cali...)',
  'Age dated max [ka] (upper, 95.4 % (2s), Age, cali...)',
  'Med Prob age [ka BP]',
  'Comm (relative area under distribution)',
  'Comm (dated by)',
  'Dated material',
];

const EVENT_HEADERS = ['Event', 'Depth sed [m]', 'Comment', 'Occur'];

const CALIBRATION = {
  curve: 'Marine13',
  software: 'CALIB 7.0',
  reservoirCorrection: {
    deltaR: 61,
    uncertainty: 50,
    unit: 'years',
    source: 'Ingram and Southon (1996)',
    doi: '10.1017/S0033822200030101',
  },
};

function sourceText(source, label) {
  if (typeof source === 'string') {
    if (!source) throw new TypeError(`${label} TSV is empty.`);
    return source;
  }

  let bytes;
  if (source instanceof ArrayBuffer) bytes = new Uint8Array(source);
  else if (ArrayBuffer.isView(source)) bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  else throw new TypeError(`${label} source must be UTF-8 text or bytes.`);

  if (!bytes.length) throw new TypeError(`${label} TSV is empty.`);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TypeError(`${label} TSV is not valid UTF-8.`);
  }
}

function parseNumber(value, label, sourceRow) {
  if (value === '') throw new RangeError(`${label} is missing at physical source line ${sourceRow}.`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new RangeError(`${label} is invalid at physical source line ${sourceRow}.`);
  return number;
}

function parseTable(source, label, expectedHeaders) {
  const text = sourceText(source, label);
  if (text.includes('\0')) throw new TypeError(`${label} TSV contains a NUL byte.`);
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '/* DATA DESCRIPTION:') throw new TypeError(`${label} TSV has no PANGAEA metadata block.`);
  const metadataEnd = lines.indexOf('*/');
  if (metadataEnd < 1) throw new TypeError(`${label} TSV metadata block is unfinished.`);

  let headerIndex = metadataEnd + 1;
  while (headerIndex < lines.length && lines[headerIndex] === '') headerIndex += 1;
  const headers = (lines[headerIndex] ?? '').split('\t');
  if (headers.length !== expectedHeaders.length || headers.some((header, index) => header !== expectedHeaders[index])) {
    throw new TypeError(`${label} TSV columns differ from the archived PANGAEA schema.`);
  }

  const rows = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === '') {
      if (lines.slice(index + 1).some((laterLine) => laterLine !== '')) {
        throw new TypeError(`${label} TSV contains an empty line inside its data table at physical source line ${index + 1}.`);
      }
      break;
    }
    const cells = line.split('\t');
    if (cells.length !== headers.length) {
      throw new TypeError(`${label} TSV row width differs from its header at physical source line ${index + 1}.`);
    }
    rows.push({ cells, sourceRow: index + 1 });
  }

  if (!rows.length) {
    throw new TypeError(`${label} TSV has no complete data rows.`);
  }
  return { headers, rows, metadata: lines.slice(0, metadataEnd + 1).join('\n') };
}

function extractControls(table, core = CORE, expectedCount = 10) {
  const columns = {
    event: table.headers.indexOf('Event'),
    depth: table.headers.indexOf('Depth sed [m]'),
    lower: table.headers.indexOf('Age dated min [ka] (lower, 95.4 % (2s), Age, cali...)'),
    upper: table.headers.indexOf('Age dated max [ka] (upper, 95.4 % (2s), Age, cali...)'),
    reference: table.headers.indexOf('Med Prob age [ka BP]'),
  };
  if (Object.values(columns).some((index) => index < 0)) throw new TypeError('A required calibrated-age source column is missing.');

  const controls = table.rows
    .filter(({ cells }) => cells[columns.event] === core)
    .map(({ cells, sourceRow }) => ({
      id: `ages.tsv:${sourceRow}`,
      depth: parseNumber(cells[columns.depth], 'Age-control depth', sourceRow),
      lower: parseNumber(cells[columns.lower], 'Lower 95.4% calibrated-age bound', sourceRow),
      upper: parseNumber(cells[columns.upper], 'Upper 95.4% calibrated-age bound', sourceRow),
      reference: parseNumber(cells[columns.reference], 'Median probability calibrated age', sourceRow),
      sourceRow,
    }));

  if (controls.length !== expectedCount) throw new RangeError(`Expected ${expectedCount} published age-control rows for ${core}; found ${controls.length}.`);
  for (let index = 0; index < controls.length; index += 1) {
    const control = controls[index];
    if (control.lower > control.upper || control.reference < control.lower || control.reference > control.upper) {
      throw new RangeError(`Published age bounds are inconsistent at physical source line ${control.sourceRow}.`);
    }
    if (index > 0 && control.depth <= controls[index - 1].depth) {
      throw new RangeError(`Published age-control depths are not strictly increasing at physical source line ${control.sourceRow}.`);
    }
  }
  return controls;
}

export function parseControlArchive(ages, core = 'GeoB7136-2') {
  const expectedCount = { 'GeoB7136-2': 12, 'GeoB7138-2': 10 }[core];
  if (!expectedCount) throw new RangeError('This instrument selects only the two explicitly identified cores.');
  const table = parseTable(ages, 'Ages', AGE_HEADERS);
  if (!table.metadata.includes('Creative Commons Attribution 3.0 Unported (CC-BY-3.0)')) throw new TypeError('Archived licence metadata is missing.');
  return { core, controls: extractControls(table, core, expectedCount) };
}

function extractEvents(table) {
  const eventIndex = table.headers.indexOf('Event');
  const depthIndex = table.headers.indexOf('Depth sed [m]');
  const labelIndex = table.headers.indexOf('Comment');
  const occurrenceIndex = table.headers.indexOf('Occur');
  if ([eventIndex, depthIndex, labelIndex, occurrenceIndex].some((index) => index < 0)) {
    throw new TypeError('A required event-source column is missing.');
  }

  const events = table.rows
    .filter(({ cells }) => cells[eventIndex] === CORE && cells[occurrenceIndex] === 'x')
    .map(({ cells, sourceRow }) => {
      const id = cells[labelIndex];
      if (!id) throw new RangeError(`Published event label is empty at physical source line ${sourceRow}.`);
      return { id, depth: parseNumber(cells[depthIndex], 'Observed event depth', sourceRow), sourceRow };
    });

  if (events.length !== 12) throw new RangeError(`Expected 12 published event rows for ${CORE}; found ${events.length}.`);
  const ids = new Set();
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (ids.has(event.id)) throw new RangeError(`Repeated published event label ${event.id}.`);
    if (index > 0 && event.depth <= events[index - 1].depth) {
      throw new RangeError(`Published event depths are not strictly increasing at physical source line ${event.sourceRow}.`);
    }
    ids.add(event.id);
  }
  return events;
}

export function parseChronologySources({ ages, events } = {}) {
  const ageTable = parseTable(ages, 'Ages', AGE_HEADERS);
  const eventTable = parseTable(events, 'Events', EVENT_HEADERS);
  const calibrationSource = ageTable.metadata.split('\n').find((line) => line.startsWith('Comment:\tRadiocarbon ages acquired during this study.'));
  const licenseLines = [ageTable, eventTable].map(({ metadata }) =>
    metadata.split('\n').find((line) => line.startsWith('License:\t')));
  if (!calibrationSource || !licenseLines.every((line) => line?.includes('Creative Commons Attribution 3.0 Unported (CC-BY-3.0)'))) {
    throw new TypeError('Archived calibration or Creative Commons licence metadata is missing.');
  }

  return {
    core: CORE,
    controls: extractControls(ageTable),
    events: extractEvents(eventTable),
    calibration: {
      ...CALIBRATION,
      sourceStatement: calibrationSource.slice('Comment:\t'.length),
    },
    notes: [
      'Control lower/upper values come directly from the published marginal 95.4% (2s) calibrated-age columns; reference is the published median probability age. This parser does not create a joint posterior or an age-depth model.',
      'Event rows carry a sediment depth and the literal published Comment label, but no event-specific dated age.',
      'Depth is source sediment depth in metres. All parsed ages are unrounded source values in calibrated ka BP; no radiocarbon recalibration is performed.',
      'The archive states Marine13, CALIB 7.0 and Delta R 61 +/- 50 years attributed to Ingram and Southon (1996). The later Garrett et al. (2020) regional sea-level assessment reports differing Valparaiso corrections; see docs/BETWEENAGES-SOURCES.md.',
      'Control IDs are derived file-and-physical-row locators because the published age table contains no unique sample-ID field.',
    ],
  };
}
