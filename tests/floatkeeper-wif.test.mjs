import assert from 'node:assert/strict';
import test from 'node:test';
import { renderWeavingWif } from '../public/floatkeeper/loom.mjs';
import { parseWeavingWif } from '../public/floatkeeper/wif.mjs';

const threading = '1=2\n2=4\n3=1\n4=3\n5=2\n6=4';
const tieup = '1=1,3\n2=2\n3=4';
const treadling = '1=2\n2=1,3\n3=0\n4=1,2,3\n5=3';
const liftplan = '1=2\n2=1,3,4\n3=0\n4=1,2,3,4\n5=4';
const risingRows = [
  [1, 0, 0, 0, 1, 0],
  [0, 1, 1, 1, 0, 1],
  [0, 0, 0, 0, 0, 0],
  [1, 1, 1, 1, 1, 1],
  [0, 1, 0, 0, 0, 1]
];
const sinkingRows = [
  [0, 1, 1, 1, 0, 1],
  [1, 0, 0, 0, 1, 0],
  [1, 1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0, 0],
  [1, 0, 1, 1, 1, 0]
];

function makeWif({ representation = 'tieup', risingShed = true, sections = {} } = {}) {
  const bodies = {
    WEAVING: `Shafts=4\nTreadles=${representation === 'liftplan' ? 0 : 3}\nRising Shed=${risingShed}`,
    WARP: 'Threads=6',
    WEFT: 'Threads=5',
    THREADING: threading,
    ...(representation !== 'liftplan' ? { TIEUP: tieup, TREADLING: treadling } : {}),
    ...(representation !== 'tieup' ? { LIFTPLAN: liftplan } : {}),
    ...sections
  };
  return [
    '[WIF]', 'Version=1.1', '', '[CONTENTS]',
    ...Object.keys(bodies).map(name => `${name}=true`), '',
    ...Object.entries(bodies).flatMap(([name, body]) => [`[${name}]`, body, ''])
  ].join('\n');
}

function makeDraft(pattern) {
  return {
    schemaVersion: 1, columns: pattern[0].length, rows: pattern.length, maxFloat: 2,
    cells: pattern.flat(), locked: Array(pattern.length * pattern[0].length).fill(false)
  };
}

for (const representation of ['tieup', 'liftplan', 'both']) {
  for (const risingShed of [true, false]) {
    test(`AC1 ${representation} with explicit ${risingShed ? 'rising' : 'sinking'} shed preserves asymmetric crossings and source metadata`, () => {
      const { draft, source } = parseWeavingWif(makeWif({ representation, risingShed }));
      assert.deepEqual({ draft, source }, {
        draft: makeDraft(risingShed ? risingRows : sinkingRows),
        source: { format: 'WIF 1.1', shafts: 4, treadles: representation === 'liftplan' ? 0 : 3,
          risingShed, representation }
      });
    });
  }
}

const roundtrips = [
  ['asymmetric non-square draft', risingRows],
  ['all-down draft', Array.from({ length: 4 }, () => [0, 0, 0, 0])],
  ['all-up draft', Array.from({ length: 4 }, () => [1, 1, 1, 1])],
  ['maximum 16 by 16 draft', Array.from({ length: 16 }, (_unused, row) =>
    Array.from({ length: 16 }, (_unused, column) => (row + column) % 2))],
  ['minimum-width tall draft', Array.from({ length: 16 }, (_unused, row) =>
    [row % 2, 1, 0, (row + 1) % 2])],
  ['minimum-height wide draft', Array.from({ length: 4 }, (_unused, row) =>
    Array.from({ length: 16 }, (_unused, column) => Number((column + row) % 3 === 0)))]
];

for (const [name, pattern] of roundtrips) {
  test(`AC2 exporter roundtrip preserves every crossing and declared dimension of ${name}`, () => {
    const draft = makeDraft(pattern);
    assert.deepEqual(parseWeavingWif(renderWeavingWif(draft)).draft, draft);
  });
}

const seventeenShaftDraft = makeDraft([
  Array(16).fill(0),
  ...Array.from({ length: 4 }, (_unused, bit) =>
    Array.from({ length: 16 }, (_unused, column) => (column >> bit) & 1))
]);

test('AC2 exporter no-op seventeenth shaft preserves the blank pick and all sixteen column histories', () => {
  const result = parseWeavingWif(renderWeavingWif(seventeenShaftDraft));
  assert.deepEqual({ draft: result.draft, shafts: result.source.shafts },
    { draft: seventeenShaftDraft, shafts: 17 });
});

for (const representation of ['tieup', 'liftplan']) {
  const section = representation === 'tieup' ? 'TREADLING' : 'LIFTPLAN';
  const picks = representation === 'tieup' ? treadling : liftplan;
  for (const risingShed of [true, false]) {
    test(`AC3 sparse ${section} keeps the omitted middle pick as zero actuation for ${risingShed ? 'rising' : 'sinking'} shed`, () => {
      const sparsePicks = picks.split('\n').filter(line => !line.startsWith('2=')).join('\n');
      const expected = (risingShed ? risingRows : sinkingRows).map(row => [...row]);
      expected[1].fill(risingShed ? 0 : 1);
      const result = parseWeavingWif(makeWif({ representation, risingShed, sections: { [section]: sparsePicks } }));
      assert.deepEqual(result.draft, makeDraft(expected));
    });
  }
  test(`AC3 sparse ${section} warns that missing picks used zero defaults`, () => {
    const result = parseWeavingWif(makeWif({ representation, sections: { [section]: '2=0' } }));
    assert.ok(result.warnings.some(warning => warning.includes(section)));
  });
  test(`AC3 empty ${section} preserves all declared picks`, () => {
    const result = parseWeavingWif(makeWif({ representation, sections: { [section]: '' } }));
    assert.deepEqual(result.draft, makeDraft(Array.from({ length: 5 }, () => Array(6).fill(0))));
  });
}

test('AC3 zero tie-up is an empty action without dropping its pick', () => {
  const result = parseWeavingWif(makeWif({ sections: { TIEUP: '1=1,3\n2=0\n3=4' } }));
  assert.deepEqual(result.draft.cells.slice(0, 6), [0, 0, 0, 0, 0, 0]);
});

test('AC4 named sections and keys are case insensitive', () => {
  const source = makeWif({ representation: 'both' }).toLowerCase();
  assert.deepEqual(parseWeavingWif(source).draft, makeDraft(risingRows));
});

test('AC4 trailing semicolon comments ignore comma suffixes without leaking source metadata', () => {
  const fixture = makeWif({ representation: 'both', risingShed: false })
    .replace('Version=1.1', 'Version=1.1\nSource Program=Independent fixture; metadata, 999');
  const commented = fixture.split('\n').map(line =>
    line.includes('=') ? `${line} ; ignored comment, 999` : line).join('\n');
  const { draft, source } = parseWeavingWif(commented);
  assert.deepEqual({ draft, source }, {
    draft: makeDraft(sinkingRows),
    source: { format: 'WIF 1.1', shafts: 4, treadles: 3, risingShed: false, representation: 'both' }
  });
});

test('AC4 unknown sections do not alter reconstructed crossings', () => {
  const source = makeWif() + '\n[UNRECOGNIZED METADATA]\nopaque text without an equals sign\nThreads=999';
  assert.deepEqual(parseWeavingWif(source).draft, makeDraft(risingRows));
});

test('AC4 disabled liftplan cannot override enabled tie-up and treadling', () => {
  const source = makeWif({ representation: 'both', sections: { LIFTPLAN: '1=1' } })
    .replace('LIFTPLAN=true', 'LIFTPLAN=false');
  const result = parseWeavingWif(source);
  assert.deepEqual({ cells: result.draft.cells, representation: result.source.representation },
    { cells: risingRows.flat(), representation: 'tieup' });
});

test('AC4 disabled tie-up and treadling cannot override enabled liftplan', () => {
  const source = makeWif({ representation: 'both', sections: { TREADLING: '1=1' } })
    .replace('TIEUP=true', 'TIEUP=false').replace('TREADLING=true', 'TREADLING=false');
  const result = parseWeavingWif(source);
  assert.deepEqual({ cells: result.draft.cells, representation: result.source.representation },
    { cells: risingRows.flat(), representation: 'liftplan' });
});

test('AC4 an undeclared liftplan is ignored even when its section exists', () => {
  const source = makeWif({ representation: 'both', sections: { LIFTPLAN: '1=1' } })
    .replace('LIFTPLAN=true\n', '');
  assert.deepEqual(parseWeavingWif(source).draft, makeDraft(risingRows));
});

test('AC5 source shaft 256 remains a valid reference for a small drawdown', () => {
  const source = makeWif({ representation: 'liftplan', sections: {
    WEAVING: 'Shafts=256\nTreadles=0\nRising Shed=true',
    THREADING: threading.replaceAll('=4', '=256'),
    LIFTPLAN: liftplan.replaceAll(',4', ',256').replace('5=4', '5=256')
  } });
  const result = parseWeavingWif(source);
  assert.deepEqual({ cells: result.draft.cells, shafts: result.source.shafts },
    { cells: risingRows.flat(), shafts: 256 });
});

const invalidSources = [
  ['empty input', ''],
  ['unsupported version', makeWif().replace('Version=1.1', 'Version=1.0')],
  ['missing contents', makeWif().replace('[CONTENTS]', '[IGNORED CONTENTS]')],
  ['missing explicit shed direction', makeWif().replace('Rising Shed=true\n', '')],
  ['invalid shed direction', makeWif().replace('Rising Shed=true', 'Rising Shed=maybe')],
  ['disabled required section', makeWif().replace('THREADING=true', 'THREADING=false')],
  ['undeclared required section', makeWif().replace('WEFT=true\n', '')],
  ['declared section absent', makeWif().replace('[WEFT]', '[IGNORED WEFT]')],
  ['invalid contents flag', makeWif().replace('WARP=true', 'WARP=maybe')],
  ['no enabled representation', makeWif().replace('TREADLING=true', 'TREADLING=false')],
  ['treadling without enabled tie-up', makeWif().replace('TIEUP=true', 'TIEUP=false')],
  ['contradictory representations', makeWif({ representation: 'both', sections: { LIFTPLAN: '1=1' } })],
  ['multi-shaft threading', makeWif({ sections: { THREADING: threading.replace('1=2', '1=1,2') } })],
  ['missing threading entry', makeWif({ sections: { THREADING: threading.replace('1=2\n', '') } })],
  ['unthreaded warp end', makeWif({ sections: { THREADING: threading.replace('1=2', '1=0') } })],
  ['threading shaft beyond count', makeWif({ sections: { THREADING: threading.replace('1=2', '1=5') } })],
  ['threading end beyond count', makeWif({ sections: { THREADING: threading + '\n7=1' } })],
  ['threading end zero', makeWif({ sections: { THREADING: threading + '\n0=1' } })],
  ['tie-up shaft beyond count', makeWif({ sections: { TIEUP: '1=5' } })],
  ['tie-up treadle beyond count', makeWif({ sections: { TIEUP: '4=1' } })],
  ['treadling treadle beyond count', makeWif({ sections: { TREADLING: '1=4' } })],
  ['treadling pick beyond count', makeWif({ sections: { TREADLING: treadling + '\n6=1' } })],
  ['liftplan shaft beyond count', makeWif({ representation: 'liftplan', sections: { LIFTPLAN: '1=5' } })],
  ['liftplan pick beyond count', makeWif({ representation: 'liftplan', sections: { LIFTPLAN: liftplan + '\n6=1' } })],
  ['duplicate section ignoring case', makeWif() + '\n[threading]\n1=2'],
  ['duplicate named key ignoring case', makeWif().replace('Shafts=4', 'Shafts=4\nshafts=4')],
  ['duplicate contents name ignoring case', makeWif().replace('WEFT=true', 'WEFT=true\nweft=true')],
  ['duplicate numbered entry', makeWif({ sections: { TREADLING: treadling + '\n1=2' } })],
  ['numerically duplicate numbered entry', makeWif({ sections: { TREADLING: treadling + '\n01=2' } })],
  ['zero shafts', makeWif().replace('Shafts=4', 'Shafts=0')],
  ['source shafts above 256', makeWif().replace('Shafts=4', 'Shafts=257')],
  ['zero treadles with treadling', makeWif().replace('Treadles=3', 'Treadles=0')],
  ['fractional count', makeWif().replace('Treadles=3', 'Treadles=3.5')],
  ['missing shaft count', makeWif().replace('Shafts=4\n', '')]
];

for (const section of ['WARP', 'WEFT']) {
  for (const dimension of [0, 3, 17, 4.5]) {
    invalidSources.push([`${section} dimension ${dimension}`, makeWif({ sections: { [section]: `Threads=${dimension}` } })]);
  }
}

for (const section of ['TIEUP', 'TREADLING', 'LIFTPLAN']) {
  for (const values of ['', '0,1', '1,0', '-1', '1.5', 'x', '1,', '1,1']) {
    invalidSources.push([`${section} invalid list ${JSON.stringify(values)}`,
      makeWif({ representation: section === 'LIFTPLAN' ? 'liftplan' : 'tieup', sections: { [section]: `1=${values}` } })]);
  }
}

for (const [name, source] of invalidSources) {
  test(`AC6 rejects ${name}`, () => {
    assert.throws(() => parseWeavingWif(source));
  });
}

for (const maxFloat of [1, 3, 4]) {
  test(`AC7 preserves the current valid float limit ${maxFloat}`, () => {
    assert.equal(parseWeavingWif(makeWif(), { maxFloat }).draft.maxFloat, maxFloat);
  });
}

test('AC7 clamps the current float limit to the smaller row dimension', () => {
  assert.equal(parseWeavingWif(makeWif(), { maxFloat: 15 }).draft.maxFloat, 4);
});

test('AC7 clamps the current float limit to the smaller column dimension', () => {
  const draft = makeDraft(roundtrips.find(([name]) => name === 'minimum-width tall draft')[1]);
  assert.equal(parseWeavingWif(renderWeavingWif(draft), { maxFloat: 15 }).draft.maxFloat, 3);
});

test('AC7 reports float-limit clamping with an additional warning', () => {
  const source = makeWif();
  assert.ok(parseWeavingWif(source, { maxFloat: 15 }).warnings.length > parseWeavingWif(source).warnings.length);
});

test('AC7 imported crossings do not restore original locks or float constraints', () => {
  const draft = { ...makeDraft(risingRows), maxFloat: 3, locked: Array(30).fill(true) };
  const imported = parseWeavingWif(renderWeavingWif(draft), { maxFloat: 1 }).draft;
  assert.deepEqual(imported, { ...makeDraft(risingRows), maxFloat: 1 });
});

test('AC7 warning messages are nonempty strings describing import limitations', () => {
  const { warnings } = parseWeavingWif(makeWif());
  assert.ok(Array.isArray(warnings) && warnings.length > 0
    && warnings.every(warning => typeof warning === 'string' && warning.trim().length > 0));
});

test('AC7 parsing does not mutate caller options', () => {
  const options = Object.freeze({ maxFloat: 15 });
  parseWeavingWif(makeWif(), options);
  assert.deepEqual(options, { maxFloat: 15 });
});

test('AC7 returned drafts and warnings do not share mutable state across parses', () => {
  const source = makeWif();
  const first = parseWeavingWif(source);
  const second = parseWeavingWif(source);
  const before = structuredClone(second);
  first.draft.cells.fill(0);
  first.draft.locked.fill(true);
  first.source.shafts = 99;
  first.warnings.push('changed');
  assert.deepEqual(second, before);
});

for (const maxFloat of [0, 16, 1.5, NaN, '2']) {
  test(`AC7 rejects invalid current float limit ${String(maxFloat)}`, () => {
    assert.throws(() => parseWeavingWif(makeWif(), { maxFloat }));
  });
}
