const attribution = Object.freeze({
  id: 'elizabeth-pankratz-herringbone',
  author: 'Elizabeth Pankratz',
  year: 2022,
  sourceUrl: 'https://github.com/elizabethpankratz/weaving-draft-generator/blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/draftmaker.py',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  adaptation: 'EVERDAY Lab encoded the published zero-based parameters as a rising-shed WIF; no design parameters changed.',
  notice: 'Attribution notice retained for derived copies; edited drafts may differ from the published parameters.'
});

const notes = [
  'Design parameters by ' + attribution.author + ' (' + attribution.year + ').',
  'Source: ' + attribution.sourceUrl,
  'License: ' + attribution.license + ' ' + attribution.licenseUrl,
  'Adaptation: ' + attribution.adaptation,
  attribution.notice
];

export function knownDraftAttribution(source) {
  if (typeof source !== 'string') return null;
  let inNotes = false;
  let foundNotes = false;
  const found = new Set();
  for (const rawLine of source.split(/\r\n|\r|\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      const header = /^\[([^\[\]]+)\]\s*(?:;.*)?$/u.exec(line);
      if (!header) return null;
      inNotes = header[1].trim().toUpperCase() === 'NOTES';
      if (inNotes && foundNotes) return null;
      foundNotes ||= inNotes;
      continue;
    }
    if (!inNotes) continue;
    const entry = /^0*([1-5])\s*=(.*)$/u.exec(line);
    if (!entry) continue;
    const index = Number(entry[1]) - 1;
    if (found.has(index) || entry[2].trim() !== notes[index]) return null;
    found.add(index);
  }
  return found.size === notes.length ? attribution : null;
}
