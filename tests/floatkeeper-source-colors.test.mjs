import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';
import {parseWholeWif, WHOLE_WIF_LIMITS} from '../public/floatkeeper/whole-wif.mjs';

const firstColor = [12, 34, 56];
const secondColor = [210, 180, 90];
const thirdColor = [0, 0, 0];

function makeWif({warp = 4, weft = 3, palette = 'Entries=3\nRange=0,255',
  table = '1=12,34,56\n2=210,180,90\n3=0,0,0', warpColor = '1', weftColor = '2',
  warpColors = null, weftColors = null, contents = {}} = {}) {
  const sections = [
    ['WIF', 'Version=1.1'],
    ['WEAVING', 'Shafts=2\nTreadles=0\nRising Shed=yes'],
    ['WARP', 'Threads=' + warp + (warpColor === null ? '' : '\nColor=' + warpColor)],
    ['WEFT', 'Threads=' + weft + (weftColor === null ? '' : '\nColor=' + weftColor)],
    ['THREADING', Array.from({length: warp}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1)).join('\n')],
    ['LIFTPLAN', Array.from({length: weft}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1)).join('\n')],
    ['COLOR PALETTE', palette],
    ['COLOR TABLE', table],
    ['WARP COLORS', warpColors],
    ['WEFT COLORS', weftColors]
  ].filter(([_name, body]) => body !== null);
  const declarations = new Map(sections.filter(([name]) => name !== 'WIF').map(([name]) => [name, 'yes']));
  for (const [name, enabled] of Object.entries(contents)) {
    if (enabled === null) declarations.delete(name);
    else declarations.set(name, enabled);
  }
  sections.splice(1, 0, ['CONTENTS', [...declarations].map(([name, enabled]) => name + '=' + enabled).join('\n')]);
  return sections.map(([name, body]) => '[' + name + ']\n' + body).join('\n') + '\n';
}

function assertWarnings(result) {
  assert.ok(result.warnings.length > 0);
  assert.ok(result.warnings.every(warning => typeof warning === 'string' && /[\u3400-\u9fff]/u.test(warning)));
}

function assertNoColors(result, warp = 4, weft = 3) {
  assert.equal(result.available, false);
  assert.equal(result.complete, false);
  assert.deepEqual(result.warp, Array(warp).fill(null));
  assert.deepEqual(result.weft, Array(weft).fill(null));
  assertWarnings(result);
}

test('reads group palette colors with omitted Form interpreted as RGB', () => {
  assert.deepEqual(readWifColors(makeWif()), {
    available: true, complete: true,
    warp: Array.from({length: 4}, () => firstColor),
    weft: Array.from({length: 3}, () => secondColor), warnings: []
  });
});

test('linearly maps explicit non-255 ranges and nonzero minima with rounding', () => {
  for (const [range, channels] of [['0,65535', '0,32768,65535'], ['10,110', '10,60,110'], ['0,1000', '0,500,1000']]) {
    const result = readWifColors(makeWif({palette: 'Entries=1\nRange=' + range,
      table: '1=' + channels, weftColor: '1'}));
    assert.deepEqual(result.warp, Array.from({length: 4}, () => [0, 128, 255]), range);
    assert.deepEqual(result.weft, Array.from({length: 3}, () => [0, 128, 255]), range);
    assert.equal(result.complete, true);
    assert.deepEqual(result.warnings, []);
  }
});

test('handles case, BOM, semicolon comments, whitespace and all native line endings', () => {
  const source = makeWif({palette: 'Entries=3\nRange=0,255\nForm=rGb', warpColors: '02=2'}).toLowerCase()
    .replaceAll('=', ' \t= ');
  for (const ending of ['\n', '\r\n', '\r']) {
    const result = readWifColors('\uFEFF' + source.replaceAll('\n', ' ; 原注释' + ending));
    assert.deepEqual(result.warp, [firstColor, secondColor, firstColor, firstColor]);
    assert.deepEqual(result.weft, [secondColor, secondColor, secondColor]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.warnings, []);
  }
});

test('sparse per-thread overrides inherit group colors and ignore obsolete RGB values', () => {
  const result = readWifColors(makeWif({warpColor: '1,255,0,0', weftColor: '2,0,0,0',
    warpColors: '02=2,0,0,0\n4=3', weftColors: '03=1,65535,65535,65535'}));
  assert.deepEqual(result.warp, [firstColor, secondColor, firstColor, thirdColor]);
  assert.deepEqual(result.weft, [secondColor, secondColor, firstColor]);
  assert.equal(result.available, true);
  assert.equal(result.complete, true);
  assert.deepEqual(result.warnings, []);
});

test('missing group colors leave only explicitly assigned threads colored', () => {
  const result = readWifColors(makeWif({warpColor: null, weftColor: null,
    warpColors: '2=2', weftColors: '3=1'}));
  assert.deepEqual(result.warp, [null, secondColor, null, null]);
  assert.deepEqual(result.weft, [null, null, firstColor]);
  assert.equal(result.available, true);
  assert.equal(result.complete, false);
  assertWarnings(result);
});

test('disabled or undeclared per-thread sections cannot override group colors', () => {
  for (const disabled of ['no', 'false', 'off', '0', null]) {
    const result = readWifColors(makeWif({warpColors: '1=bad', weftColors: '1=missing',
      contents: {'WARP COLORS': disabled, 'WEFT COLORS': disabled}}));
    assert.deepEqual(result.warp, [firstColor, firstColor, firstColor, firstColor]);
    assert.deepEqual(result.weft, [secondColor, secondColor, secondColor]);
    assert.equal(result.complete, true);
    assert.deepEqual(result.warnings, []);
  }
});

test('accepts every core-supported true spelling in CONTENTS', () => {
  for (const enabled of ['yes', 'true', 'on', '1', 'TrUe']) {
    const result = readWifColors(makeWif({warpColors: '1=2', weftColors: '1=1', contents: {
      'COLOR PALETTE': enabled, 'COLOR TABLE': enabled, 'WARP COLORS': enabled, 'WEFT COLORS': enabled
    }}));
    assert.equal(result.complete, true);
    assert.deepEqual(result.warp[0], secondColor);
    assert.deepEqual(result.weft[0], firstColor);
    assert.deepEqual(result.warnings, []);
  }
});

test('disabled or undeclared palettes and tables never supply colors', () => {
  for (const name of ['COLOR PALETTE', 'COLOR TABLE']) {
    for (const disabled of ['no', 'false', 'off', '0', null]) {
      assertNoColors(readWifColors(makeWif({contents: {[name]: disabled}})));
    }
  }
});

test('missing color sections do not reject a valid weave or invent defaults', () => {
  for (const options of [{palette: null}, {table: null},
    {palette: null, table: null, warpColor: null, weftColor: null}]) {
    const source = makeWif(options);
    assert.doesNotThrow(() => parseWholeWif(source));
    assertNoColors(readWifColors(source));
  }
});

test('invalid or missing ranges and explicit non-RGB forms yield null colors', () => {
  const invalidPalettes = ['', 'Range=255', 'Range=255,0', 'Range=1,1', 'Range=-1,255',
    'Range=0,NaN', 'Range=0,255,256', 'Range=0,9007199254740992',
    'Range=0,255\nForm=HSV', 'Range=0,255\nForm=CMYK', 'Range=0,255\nForm='];
  for (const palette of invalidPalettes) {
    const source = makeWif({palette: 'Entries=3\n' + palette});
    assert.doesNotThrow(() => parseWholeWif(source), palette);
    assertNoColors(readWifColors(source));
  }
});

test('bad RGB entries invalidate only threads that reference them', () => {
  for (const literal of ['', '0,0', '0,0,0,0', '0,0,256', '-1,0,0', '0.5,0,0',
    'NaN,0,0', 'Infinity,0,0', '0,,0', '0,0,9007199254740992']) {
    const source = makeWif({table: '1=12,34,56\n2=' + literal, warpColors: '2=2'});
    assert.doesNotThrow(() => parseWholeWif(source), literal);
    const result = readWifColors(source);
    assert.deepEqual(result.warp, [firstColor, null, firstColor, firstColor], literal);
    assert.deepEqual(result.weft, [null, null, null], literal);
    assert.equal(result.available, true);
    assert.equal(result.complete, false);
    assertWarnings(result);
  }
});

test('missing palette entries and malformed overrides do not fall back to group or obsolete colors', () => {
  for (const literal of ['999', '999,12,34,56', '0', '-1', '1,2', '1,2,3', '1,2,3,4,5',
    '1,bad,0,0', 'NaN', '1.5', '', '9007199254740992']) {
    const result = readWifColors(makeWif({warpColors: '2=' + literal}));
    assert.deepEqual(result.warp, [firstColor, null, firstColor, firstColor], literal);
    assert.deepEqual(result.weft, [secondColor, secondColor, secondColor], literal);
    assert.equal(result.available, true);
    assert.equal(result.complete, false);
    assertWarnings(result);
  }
});

test('explicit valid overrides can replace missing or invalid group colors', () => {
  const result = readWifColors(makeWif({warpColor: 'missing', weftColor: '999',
    warpColors: '1=1\n2=2\n3=1\n4=2', weftColors: '1=2\n2=1\n3=2'}));
  assert.deepEqual(result.warp, [firstColor, secondColor, firstColor, secondColor]);
  assert.deepEqual(result.weft, [secondColor, firstColor, secondColor]);
  assert.equal(result.available, true);
  assert.equal(result.complete, true);
  assertWarnings(result);
});

test('unused invalid table entries warn without changing thread completeness', () => {
  const result = readWifColors(makeWif({table: '1=12,34,56\n2=210,180,90\n3=bad\n0=0,0,0\nwrong=0,0,0'}));
  assert.equal(result.complete, true);
  assert.deepEqual(result.warp[0], firstColor);
  assert.deepEqual(result.weft[0], secondColor);
  assertWarnings(result);
});

test('available requires a valid assigned thread color rather than an unused palette entry', () => {
  assertNoColors(readWifColors(makeWif({warpColor: null, weftColor: null})));
  const result = readWifColors(makeWif({warpColor: null, weftColor: null, weftColors: '3=3'}));
  assert.equal(result.available, true);
  assert.equal(result.complete, false);
  assert.deepEqual(result.weft, [null, null, thirdColor]);
});

test('requires positive safe Entries and ignores table indices above the declared limit', () => {
  for (const declaration of ['', 'Entries=', 'Entries=0', 'Entries=-1', 'Entries=1.5',
    'Entries=1,2', 'Entries=9007199254740992']) {
    const source = makeWif({palette: 'Range=0,255\n' + declaration});
    assert.doesNotThrow(() => parseWholeWif(source), declaration);
    const result = readWifColors(source);
    assertNoColors(result);
    assert.ok(result.warnings.some(warning => warning.includes('[COLOR PALETTE].Entries')), declaration);
  }
  const result = readWifColors(makeWif({palette: 'Entries=2\nRange=0,255', warpColors: '2=3'}));
  assert.deepEqual(result.warp, [firstColor, null, firstColor, firstColor]);
  assert.deepEqual(result.weft, [secondColor, secondColor, secondColor]);
  assert.equal(result.available, true);
  assert.equal(result.complete, false);
  assert.ok(result.warnings.some(warning => /\[COLOR TABLE\] 3 .*Entries/u.test(warning)));
});

test('huge declared Entries and sparse palette indices never determine allocation sizes', () => {
  const result = readWifColors(makeWif({palette: 'Entries=9007199254740991\nRange=0,255',
    table: '1=12,34,56\n9007199254740991=210,180,90', weftColor: '9007199254740991',
    warpColors: '2=9007199254740991'}));
  assert.deepEqual(result.warp, [firstColor, secondColor, firstColor, firstColor]);
  assert.deepEqual(result.weft, [secondColor, secondColor, secondColor]);
  assert.equal(result.complete, true);
  assert.deepEqual(result.warnings, []);
});

test('out-of-bounds thread keys and unsafe palette indices warn without extending arrays', () => {
  const result = readWifColors(makeWif({table: '1=12,34,56\n2=210,180,90\n9007199254740992=0,0,0',
    warpColors: '0=1\n5=2\n9007199254740991=1\nwrong=2', weftColors: '4=1'}));
  assert.deepEqual(result.warp, [firstColor, firstColor, firstColor, firstColor]);
  assert.deepEqual(result.weft, [secondColor, secondColor, secondColor]);
  assert.equal(result.complete, true);
  assertWarnings(result);
});

test('allocates dense color arrays exactly at the core dimension limit', () => {
  const result = readWifColors(makeWif({warp: WHOLE_WIF_LIMITS.dimension, weft: WHOLE_WIF_LIMITS.dimension}));
  assert.equal(result.warp.length, WHOLE_WIF_LIMITS.dimension);
  assert.equal(result.weft.length, WHOLE_WIF_LIMITS.dimension);
  assert.equal(Object.keys(result.warp).length, result.warp.length);
  assert.equal(Object.keys(result.weft).length, result.weft.length);
  assert.equal(result.complete, true);
});

test('fully validates weave structure, dimensions and resource limits before reading colors', () => {
  for (const source of [null, {}, makeWif().replace('Version=1.1', 'Version=1.2'),
    makeWif().replace('[THREADING]\n1=1', '[THREADING]\n1=3'),
    makeWif({warp: WHOLE_WIF_LIMITS.dimension + 1}), makeWif({weft: WHOLE_WIF_LIMITS.dimension + 1}),
    ';'.repeat(WHOLE_WIF_LIMITS.bytes + 1), makeWif() + '\n'.repeat(WHOLE_WIF_LIMITS.lines)]) {
    assert.throws(() => readWifColors(source));
  }
});

test('returns detached colors and preserves the whole-WIF model contract', () => {
  const source = makeWif({weftColor: '1'});
  const model = parseWholeWif(source);
  const before = structuredClone(model);
  const result = readWifColors(source);
  result.warp[0][0] = 255;
  result.weft[0][1] = 0;
  result.warnings.push('调用者的备注');
  assert.deepEqual(result.warp[1], firstColor);
  assert.deepEqual(result.weft[1], firstColor);
  assert.deepEqual(model, before);
  assert.deepEqual(parseWholeWif(source), before);
  assert.deepEqual(readWifColors(source).warp[0], firstColor);
  assert.deepEqual(readWifColors(source).warnings, []);
});

for (const name of ['bronson-original.wif', 'bronson-revised.wif']) {
  test('optionally reads original thread colors from local ' + name, context => {
    const path = new URL('../artifacts/local/' + name, import.meta.url);
    if (!existsSync(path)) {
      context.skip('真实第三方 WIF 仅在本机可用时检查，不随测试捆绑。');
      return;
    }
    const source = readFileSync(path, 'utf8');
    const model = parseWholeWif(source);
    const result = readWifColors(source);
    assert.equal(result.warp.length, model.columns);
    assert.equal(result.weft.length, model.rows);
    assert.equal(result.available, true);
    assert.equal(result.complete, true);
    assert.deepEqual(result.warnings, []);
    const colors = [...result.warp, ...result.weft];
    assert.ok(colors.every(color => Array.isArray(color) && color.length === 3
      && color.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255)));
    assert.ok(new Set(colors.map(color => color.join(','))).size > 1);
  });
}
