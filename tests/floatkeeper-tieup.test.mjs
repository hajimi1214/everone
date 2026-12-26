import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveTreadleChoices, renderWeavingWif } from '../public/floatkeeper/loom.mjs';
import { parseWeavingWif } from '../public/floatkeeper/wif.mjs';

function makeTieup(overrides = {}) {
  return { shafts: 8, risingShed: true, threading: [4, 2, 7, 4, 2, 7],
    ties: [[8, 4], [], [2], [8, 4], [], [7], [1], []], ...overrides };
}

function makeWif({ fixedTieup = makeTieup(), selections = [[1, 3], [6], [3, 6], [1]],
  representation = 'tieup' } = {}) {
  const { shafts, risingShed, threading, ties } = fixedTieup;
  const sections = {
    WEAVING: `Shafts=${shafts}\nTreadles=${ties.length}\nRising Shed=${risingShed}`,
    WARP: `Threads=${threading.length}`,
    WEFT: `Threads=${selections.length}`,
    THREADING: threading.map((shaft, index) => `${index + 1}=${shaft}`).join('\n'),
    ...(representation === 'liftplan' ? {} : {
      TIEUP: ties.flatMap((tie, index) => tie.length || index === 4
        ? [`${index + 1}=${tie.length ? tie.join(',') : 0}`] : []).join('\n'),
      TREADLING: selections.map((selection, index) =>
        `${index + 1}=${selection.length ? selection.join(',') : 0}`).join('\n')
    }),
    ...(representation === 'tieup' ? {} : {
      LIFTPLAN: selections.map((selection, index) => {
        const affected = [...new Set(selection.flatMap(treadle => ties[treadle - 1]))];
        return `${index + 1}=${affected.length ? affected.join(',') : 0}`;
      }).join('\n')
    })
  };
  return ['[WIF]', 'Version=1.1', '', '[CONTENTS]',
    ...Object.keys(sections).map(name => `${name}=true`),
    ...Object.entries(sections).flatMap(([name, body]) => ['', `[${name}]`, body]), ''].join('\n');
}

function makeDraft(pattern) {
  return { schemaVersion: 1, columns: pattern[0].length, rows: pattern.length, maxFloat: 2,
    cells: pattern.flat(), locked: Array(pattern.length * pattern[0].length).fill(false) };
}

function sectionLines(text, section) {
  return text.split(`[${section}]\r\n`)[1].split('\r\n\r\n')[0].trim().split('\r\n');
}

for (const representation of ['tieup', 'both']) {
  for (const risingShed of [true, false]) {
    test(`${representation} import preserves raw labels, missing ties, unused shafts and ${risingShed ? 'rising' : 'sinking'} direction`, () => {
      const fixedTieup = makeTieup({ risingShed });
      const result = parseWeavingWif(makeWif({ fixedTieup, representation }));
      assert.deepEqual(result.fixedTieup, fixedTieup);
      assert.deepEqual(result.threading, [1, 2, 3, 1, 2, 3]);
      assert.deepEqual(result.source, { format: 'WIF 1.1', shafts: 8, treadles: 8,
        risingShed, representation });
      assert.deepEqual(result.draft.cells.slice(0, 6), risingShed
        ? [1, 1, 0, 1, 1, 0] : [0, 0, 1, 0, 0, 1]);
    });
  }
}

test('liftplan-only and disabled treadling paths return no fixed source tie-up', () => {
  assert.equal(parseWeavingWif(makeWif({ representation: 'liftplan' })).fixedTieup, null);
  const disabled = makeWif({ representation: 'both' })
    .replace('TREADLING=true', 'TREADLING=false');
  assert.equal(parseWeavingWif(disabled).fixedTieup, null);
  const undeclared = makeWif({ representation: 'both' }).replace('TREADLING=true\n', '');
  assert.equal(parseWeavingWif(undeclared).fixedTieup, null);
});

for (const risingShed of [true, false]) {
  test(`${risingShed ? 'rising' : 'sinking'} choices union shaft actions before projecting and complementing`, () => {
    const fixedTieup = makeTieup({ shafts: 4, risingShed, threading: [1, 2, 3, 4], ties: [[1], [2]] });
    const expected = [
      { cells: [1, 0, 0, 0], treadles: [1] },
      { cells: [0, 1, 0, 0], treadles: [2] },
      { cells: [1, 1, 0, 0], treadles: [1, 2] }
    ].map(choice => ({ ...choice, cells: choice.cells.map(value => risingShed ? value : 1 - value) }));
    assert.deepEqual(deriveTreadleChoices(fixedTieup), expected);
    assert.deepEqual(deriveTreadleChoices(fixedTieup, 1), expected.slice(0, 2));
    if (!risingShed) assert.deepEqual(expected[2].cells, [0, 0, 1, 1]);
  });
}

test('equal row patterns prefer single presses and then lexicographically ordered source pedal ids', () => {
  const fixedTieup = makeTieup({ shafts: 4, threading: [1, 2, 3, 4],
    ties: [[1], [1], [], [2], [1, 2], [4], [3]] });
  const choices = deriveTreadleChoices(fixedTieup);
  const selection = cells => choices.find(choice => choice.cells.join('') === cells).treadles;
  assert.deepEqual(selection('1000'), [1]);
  assert.deepEqual(selection('1100'), [5]);
  assert.deepEqual(selection('1010'), [1, 7]);
  assert.deepEqual(selection('0000'), [3]);
  assert.equal(new Set(choices.map(choice => choice.cells.join(''))).size, choices.length);
  assert.ok(choices.every(choice => choice.treadles.length >= 1 && choice.treadles.length <= 2));
});

test('source pedal ids above nine keep numeric tuple order without relabeling', () => {
  const ties = Array.from({ length: 16 }, () => []);
  ties[0] = [1];
  ties[1] = [2];
  ties[9] = [2];
  ties[15] = [3];
  const fixedTieup = makeTieup({ shafts: 4, threading: [1, 2, 3, 4], ties });
  const choices = deriveTreadleChoices(fixedTieup);
  assert.deepEqual(choices.find(choice => choice.cells.join('') === '1100').treadles, [1, 2]);
  assert.deepEqual(choices.find(choice => choice.cells.join('') === '1010').treadles, [1, 16]);
});

test('zero presses are excluded even when they would produce a distinct row', () => {
  const fixedTieup = makeTieup({ shafts: 4, threading: [1, 2, 3, 4], ties: [[1], [2]] });
  for (const risingShed of [true, false]) {
    const source = { ...fixedTieup, risingShed };
    const emptyCells = Array(4).fill(risingShed ? 0 : 1);
    assert.ok(deriveTreadleChoices(source).every(choice => choice.cells.join('') !== emptyCells.join('')));
    assert.throws(() => renderWeavingWif(makeDraft(Array.from({ length: 4 }, () => [...emptyCells])),
      { fixedTieup: source }), /第 1 梭/);
  }
});

for (const risingShed of [true, false]) {
  test(`fixed ${risingShed ? 'rising' : 'sinking'} WIF roundtrip preserves every raw tie, source count and crossing`, () => {
    const fixedTieup = makeTieup({ risingShed });
    const imported = parseWeavingWif(makeWif({ fixedTieup }));
    const text = renderWeavingWif(imported.draft, { fixedTieup: imported.fixedTieup, threading: imported.threading });
    const roundtrip = parseWeavingWif(text);
    assert.deepEqual(roundtrip.draft, imported.draft);
    assert.deepEqual(roundtrip.fixedTieup, fixedTieup);
    assert.deepEqual(roundtrip.threading, imported.threading);
    assert.deepEqual(roundtrip.source, imported.source);
    assert.deepEqual(sectionLines(text, 'WEAVING'), ['Shafts=8', 'Treadles=8', `Rising Shed=${risingShed}`]);
    assert.deepEqual(sectionLines(text, 'THREADING'), ['1=4', '2=2', '3=7', '4=4', '5=2', '6=7']);
    assert.deepEqual(sectionLines(text, 'TIEUP'), ['1=8,4', '2=0', '3=2', '4=8,4', '5=0', '6=7', '7=1', '8=0']);
    assert.deepEqual(sectionLines(text, 'TREADLING'), ['1=1,3', '2=6', '3=3,6', '4=1']);
    assert.match(text, /Title=Floatkeeper fixed source tie-up drawdown/);
    assert.match(text, /Original shaft labels/);
    assert.match(text, new RegExp(`Abstract ${risingShed ? 'rising' : 'sinking'}-shed interlacement`));
    assert.doesNotMatch(text, /One independent treadle/);
  });
}

test('fixed export rejects unrepresentable rows, a third simultaneous press and an incompatible threading option', () => {
  const imported = parseWeavingWif(makeWif());
  assert.throws(() => renderWeavingWif(imported.draft, { fixedTieup: imported.fixedTieup, maxPresses: 1 }), /第 1 梭/);
  const incompatible = structuredClone(imported.draft);
  incompatible.cells[0] = 0;
  assert.throws(() => renderWeavingWif(incompatible, { fixedTieup: imported.fixedTieup }), /第 1 梭/);
  const three = structuredClone(imported.draft);
  three.cells.fill(1, 0, three.columns);
  assert.throws(() => renderWeavingWif(three, { fixedTieup: imported.fixedTieup }), /第 1 梭/);
  assert.throws(() => renderWeavingWif(imported.draft, { fixedTieup: imported.fixedTieup,
    threading: [1, 1, 2, 1, 1, 2] }), /共综关系/);
  const wrongWidth = makeTieup({ threading: [4, 2, 7, 4] });
  assert.throws(() => renderWeavingWif(imported.draft, { fixedTieup: wrongWidth }), /列数/);
});

test('fixed single-press export chooses the original no-op pedal without appending a shaft or treadle', () => {
  for (const risingShed of [true, false]) {
    const fixedTieup = makeTieup({ risingShed });
    const imported = parseWeavingWif(makeWif({ fixedTieup, selections: [[2], [6], [3], [1]] }));
    const text = renderWeavingWif(imported.draft, { fixedTieup, maxPresses: 1 });
    assert.deepEqual(parseWeavingWif(text).fixedTieup, fixedTieup);
    assert.deepEqual(parseWeavingWif(text).draft, imported.draft);
    assert.deepEqual(sectionLines(text, 'TREADLING'), ['1=2', '2=6', '3=3', '4=1']);
    assert.equal(sectionLines(text, 'TIEUP').length, 8);
    assert.match(text, /Each pick uses 1 to 1 original treadles/);
  }
});

test('ordinary import accepts more than sixteen source treadles while bounded choices and export reject them', () => {
  for (const treadles of [17, 256]) {
    const fixedTieup = makeTieup();
    fixedTieup.shafts = 256;
    fixedTieup.threading = [256, 2, 7, 256, 2, 7];
    fixedTieup.ties[0] = [8, 256];
    fixedTieup.ties[3] = [8, 256];
    fixedTieup.ties.push(...Array.from({ length: treadles - fixedTieup.ties.length }, () => []));
    fixedTieup.ties[treadles - 1] = [7];
    const imported = parseWeavingWif(makeWif({ fixedTieup, selections: [[1], [treadles], [3], [1, 3]] }));
    assert.deepEqual(imported.fixedTieup, fixedTieup);
    assert.equal(imported.source.treadles, treadles);
    assert.deepEqual(imported.threading, [1, 2, 3, 1, 2, 3]);
    assert.throws(() => deriveTreadleChoices(imported.fixedTieup), /16/);
    assert.throws(() => renderWeavingWif(imported.draft, { fixedTieup: imported.fixedTieup }), /16/);
    assert.deepEqual(parseWeavingWif(renderWeavingWif(imported.draft)).draft, imported.draft);
  }
});

test('bounded mode preserves high raw shaft labels with at most sixteen treadles', () => {
  const fixedTieup = makeTieup({ shafts: 256, threading: [256, 2, 256, 2], ties: [[256, 255], [2]] });
  assert.deepEqual(deriveTreadleChoices(fixedTieup)[0], { cells: [1, 0, 1, 0], treadles: [1] });
  const draft = makeDraft([[1, 0, 1, 0], [0, 1, 0, 1], [1, 0, 1, 0], [0, 1, 0, 1]]);
  const text = renderWeavingWif(draft, { fixedTieup });
  assert.deepEqual(parseWeavingWif(text).fixedTieup, fixedTieup);
  assert.deepEqual(parseWeavingWif(text).draft, draft);
});

test('fixed tie-up validation rejects malformed, inherited, sparse, accessor and oversized inputs without reading getters', () => {
  const invalid = [null, [], Object.create(makeTieup()), { ...makeTieup(), extra: true },
    { ...makeTieup(), shafts: 0 }, { ...makeTieup(), shafts: 257 }, { ...makeTieup(), shafts: '8' },
    { ...makeTieup(), risingShed: 1 }, { ...makeTieup(), threading: [1, 2, 3] },
    { ...makeTieup(), threading: Array(17).fill(1) }, { ...makeTieup(), threading: [1, 2, 0, 1] },
    { ...makeTieup(), threading: [1, 2, 9, 1] }, { ...makeTieup(), threading: [1, 2, '3', 1] },
    { ...makeTieup(), threading: new Uint8Array([1, 2, 3, 1]) },
    { ...makeTieup(), ties: [] }, { ...makeTieup(), ties: Array.from({ length: 17 }, () => []) },
    { ...makeTieup(), ties: [[0]] }, { ...makeTieup(), ties: [[9]] },
    { ...makeTieup(), ties: [[1, 1]] }, { ...makeTieup(), ties: [[1.5]] },
    { ...makeTieup(), ties: [['1']] }, { ...makeTieup(), ties: [new Uint8Array([1])] }];
  let getterReads = 0;
  const accessor = { get() { getterReads += 1; return 1; }, enumerable: true };
  const inheritedArray = [1, 2, 3, 4];
  Object.setPrototypeOf(inheritedArray, Object.create(Array.prototype));
  invalid.push({ ...makeTieup(), threading: inheritedArray });
  for (const field of ['threading', 'ties', 'tie']) {
    const sparse = makeTieup();
    delete (field === 'tie' ? sparse.ties[0] : sparse[field])[0];
    invalid.push(sparse);
    const extra = makeTieup();
    (field === 'tie' ? extra.ties[0] : extra[field]).extra = true;
    invalid.push(extra);
    const accessed = makeTieup();
    Object.defineProperty(field === 'tie' ? accessed.ties[0] : accessed[field], '0', accessor);
    invalid.push(accessed);
  }
  const accessed = makeTieup();
  Object.defineProperty(accessed, 'shafts', accessor);
  invalid.push(accessed);
  const draft = parseWeavingWif(makeWif()).draft;
  for (const fixedTieup of invalid) {
    assert.throws(() => deriveTreadleChoices(fixedTieup));
    if (fixedTieup !== null) assert.throws(() => renderWeavingWif(draft, { fixedTieup }));
  }
  for (const maxPresses of [0, 3, 1.5, '2', null, NaN, Infinity, true]) {
    assert.throws(() => deriveTreadleChoices(makeTieup(), maxPresses));
    assert.throws(() => renderWeavingWif(draft, { fixedTieup: makeTieup(), maxPresses }));
  }
  assert.equal(getterReads, 0);
});

test('parse and export failures preserve accepted objects and every returned array is detached', () => {
  const text = makeWif();
  const accepted = parseWeavingWif(text);
  const before = structuredClone(accepted);
  const options = Object.freeze({ maxFloat: 2 });
  assert.throws(() => parseWeavingWif(text.replace('3=2\n', '3=9\n'), options));
  assert.throws(() => parseWeavingWif(makeWif({ representation: 'both' })
    .replace('[LIFTPLAN]\n1=8,4,2', '[LIFTPLAN]\n1=7'), options));
  const changed = structuredClone(accepted.draft);
  changed.cells[0] = 0;
  const changedBefore = structuredClone(changed);
  assert.throws(() => renderWeavingWif(changed, { fixedTieup: accepted.fixedTieup }));
  assert.deepEqual(changed, changedBefore);
  assert.deepEqual(accepted, before);
  const choices = deriveTreadleChoices(accepted.fixedTieup);
  choices[0].cells.fill(0);
  choices[0].treadles.push(99);
  assert.deepEqual(accepted, before);
  const choicesAgain = deriveTreadleChoices(accepted.fixedTieup);
  assert.notDeepEqual(choicesAgain[0], choices[0]);
  const sibling = structuredClone(choicesAgain[1]);
  choicesAgain[0].cells.fill(0);
  choicesAgain[0].treadles.push(99);
  assert.deepEqual(choicesAgain[1], sibling);
  const second = parseWeavingWif(text);
  accepted.fixedTieup.threading[0] = 99;
  accepted.fixedTieup.ties[0].push(99);
  accepted.fixedTieup.ties[1].push(99);
  accepted.fixedTieup.shafts = 99;
  assert.deepEqual(accepted.threading, before.threading);
  assert.deepEqual(accepted.draft, before.draft);
  assert.deepEqual(accepted.source, before.source);
  assert.deepEqual(accepted.fixedTieup.ties[3], [8, 4]);
  assert.deepEqual(accepted.fixedTieup.ties[7], []);
  assert.deepEqual(second, before);
});

test('frozen source inputs are accepted without mutation by choices or fixed export', () => {
  const imported = parseWeavingWif(makeWif());
  const fixedTieup = imported.fixedTieup;
  fixedTieup.ties.forEach(Object.freeze);
  Object.freeze(fixedTieup.ties);
  Object.freeze(fixedTieup.threading);
  Object.freeze(fixedTieup);
  const before = structuredClone(fixedTieup);
  deriveTreadleChoices(fixedTieup);
  renderWeavingWif(imported.draft, Object.freeze({ fixedTieup }));
  assert.deepEqual(fixedTieup, before);
});
