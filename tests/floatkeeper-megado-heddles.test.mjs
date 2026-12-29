import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {analyzeMegadoHeddleStock} from '../public/floatkeeper/megado-heddles.mjs';

const pankratz = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

function makeLiftplan(shafts, threading) {
  return [
    '[WIF]\nVersion=1.1',
    '[CONTENTS]\nWEAVING=yes\nWARP=yes\nWEFT=yes\nTHREADING=yes\nLIFTPLAN=yes',
    '[WEAVING]\nShafts=' + shafts + '\nTreadles=0\nRising Shed=yes',
    '[WARP]\nThreads=' + threading.length,
    '[WEFT]\nThreads=2',
    '[THREADING]\n' + threading.map((entry, index) => (index + 1) + '=' + entry).join('\n'),
    '[LIFTPLAN]\n1=1\n2=' + shafts,
    ''
  ].join('\n\n');
}

const multi = makeLiftplan(4, [[1, 3], 1, [1, 2], 2, 1]);
const shaftPositions = Object.freeze([3, 1, 4, null]);

function inventory(capacity, ...front) {
  return Array.from({length: capacity}, (_unused, index) => front[index] ?? null);
}

test('Pankratz: reports shaft shortages without offsetting them with surplus stock', () => {
  const installedCounts = inventory(16, null, 14, null, 12, null, null, null, 19);
  installedCounts[15] = 13;
  const {records, ...summary} = analyzeMegadoHeddleStock(pankratz, {
    capacity: 16, shaftPositions: [2, 4, 8, 16], installedCounts, reservePerShaft: 2
  });
  assert.deepEqual(summary, {columns: 48, rows: 24, sourceMode: 'tieup', sourceShafts: 4, capacity: 16,
    requiredTotal: 48, installedTotal: 58, totalShortfall: 3, status: 'shortage'});
  assert.equal(records.length, 16);
  assert.deepEqual([records[1], records[3], records[7], records[15]], [
    {position: 2, sourceShaft: 1, required: 12, installed: 14, reserve: 2, minimum: 14, shortfall: 0},
    {position: 4, sourceShaft: 2, required: 12, installed: 12, reserve: 2, minimum: 14, shortfall: 2},
    {position: 8, sourceShaft: 3, required: 12, installed: 19, reserve: 2, minimum: 14, shortfall: 0},
    {position: 16, sourceShaft: 4, required: 12, installed: 13, reserve: 2, minimum: 14, shortfall: 1}
  ]);
});

test('counts each shaft on a multi-heddle end with explicit sparse physical positions', () => {
  const result = analyzeMegadoHeddleStock(multi, {
    capacity: 16, shaftPositions: [2, 4, 8, null], installedCounts: inventory(16, null, 5, null, 3, null, null, null, 2), reservePerShaft: 1
  });
  assert.equal(result.sourceMode, 'liftplan');
  assert.equal(result.columns, 5);
  assert.equal(result.rows, 2);
  assert.equal(result.requiredTotal, 7);
  assert.equal(result.status, 'sufficient');
  assert.equal(result.installedTotal, 10);
  assert.equal(result.totalShortfall, 0);
  assert.deepEqual([result.records[1], result.records[3], result.records[7]], [
    {position: 2, sourceShaft: 1, required: 4, installed: 5, reserve: 1, minimum: 5, shortfall: 0},
    {position: 4, sourceShaft: 2, required: 2, installed: 3, reserve: 1, minimum: 3, shortfall: 0},
    {position: 8, sourceShaft: 3, required: 1, installed: 2, reserve: 1, minimum: 2, shortfall: 0}
  ]);
  assert.equal(result.records[0].sourceShaft, null);
});

test('permits an unmapped WIF shaft only when the threading table has no ends assigned to it', () => {
  const result = analyzeMegadoHeddleStock(multi, {capacity: 16, shaftPositions: [2, 4, 8, null],
    installedCounts: inventory(16, null, 4, null, 2, null, null, null, 1)});
  assert.equal(result.status, 'sufficient');
  assert.equal(result.records.some(record => record.sourceShaft === 4), false);
  assert.equal(result.records[3].sourceShaft, 2);
  assert.equal(result.records[7].sourceShaft, 3);
});

test('without a physical order, inventory cannot be assigned to WIF IDs', () => {
  const result = analyzeMegadoHeddleStock(multi, {capacity: 16, installedCounts: inventory(16, 0, 100)});
  assert.equal(result.status, 'needs-physical-order');
  assert.equal(result.requiredTotal, 7);
  assert.equal(result.installedTotal, null);
  assert.equal(result.totalShortfall, null);
  assert.deepEqual(result.records, [
    {position: null, sourceShaft: 1, required: 4, installed: null, reserve: 0, minimum: 4, shortfall: null},
    {position: null, sourceShaft: 2, required: 2, installed: null, reserve: 0, minimum: 2, shortfall: null},
    {position: null, sourceShaft: 3, required: 1, installed: null, reserve: 0, minimum: 1, shortfall: null},
  ]);
});

test('missing used-frame inventory prevents totals but preserves known shortages and known zero stock', () => {
  const result = analyzeMegadoHeddleStock(multi, {
    capacity: 16, shaftPositions: [3, 1, 4, null], installedCounts: inventory(16, null, null, 0, 2), reservePerShaft: 2
  });
  assert.equal(result.status, 'needs-inventory');
  assert.equal(result.installedTotal, null);
  assert.equal(result.totalShortfall, 7);
  assert.deepEqual(result.records.filter(record => record.required > 0).map(record => record.shortfall), [null, 6, 1]);
});

for (const capacity of [16, 32]) {
  test('accepts exactly ' + capacity + ' declared shafts, including the last physical position', () => {
    const shaftPositions = Array.from({length: capacity}, (_unused, index) => index + 1);
    const installedCounts = inventory(capacity, 1001);
    installedCounts[capacity - 1] = 1001;
    const result = analyzeMegadoHeddleStock(makeLiftplan(capacity, [1, capacity]), {
      capacity, shaftPositions, installedCounts, reservePerShaft: 1000
    });
    assert.equal(result.status, 'sufficient');
    assert.equal(result.installedTotal, 2002);
    assert.equal(result.records.length, capacity);
    assert.deepEqual(result.records[capacity - 1], {
      position: capacity, sourceShaft: capacity, required: 1, installed: 1001, reserve: 1000, minimum: 1001, shortfall: 0
    });
  });

  test('reports more than ' + capacity + ' declared shafts without truncating or inferring a smaller capacity', () => {
    const sourceShafts = capacity + 1;
    const source = makeLiftplan(sourceShafts, [1, 1]);
    const completePositions = Array.from({length: sourceShafts}, (_unused, index) => index + 1);
    for (const shaftPositions of [null, completePositions]) {
      assert.deepEqual(analyzeMegadoHeddleStock(source, {capacity, shaftPositions, installedCounts: inventory(capacity)}), {
        columns: 2, rows: 2, sourceMode: 'liftplan', sourceShafts, capacity, requiredTotal: 2,
        installedTotal: null, totalShortfall: null, status: 'over-capacity', records: []
      });
    }
  });
}

test('validates capacity, reserves, and every inventory and order entry before comparing', () => {
  const valid = {capacity: 16, shaftPositions, installedCounts: inventory(16, 1, 4, null, 2)};
  const analyze = options => analyzeMegadoHeddleStock(multi, options);
  for (const options of [undefined, null, [], '16']) assert.throws(() => analyze(options), TypeError);
  for (const capacity of [undefined, 0, 15, 17, 31, 33, '16', NaN]) {
    assert.throws(() => analyze({...valid, capacity}), /capacity/u);
  }
  for (const reservePerShaft of [-1, 0.5, 1001, null, '1', NaN]) {
    assert.throws(() => analyze({...valid, reservePerShaft}), /reservePerShaft/u);
  }
  const sparseOrder = [3, 1, 4, null];
  delete sparseOrder[2];
  const extraOrder = Object.assign([3, 1, 4, null], {extra: null});
  for (const shaftPositions of [[], [3, 1, 2], [3, 1, 4, null, 5], [3, 1, 3, null], [3, 1, 0, null],
    [3, 1, 17, null], [3, 1, '4', null], sparseOrder, extraOrder, '3,1,4']) {
    assert.throws(() => analyze({...valid, shaftPositions}), /shaftPositions/u);
  }
  const sparseCounts = inventory(16);
  delete sparseCounts[15];
  const getterCounts = Object.defineProperty(inventory(16), '15', {get() { throw new Error('getter ran'); }});
  for (const installedCounts of [undefined, null, inventory(15), inventory(17), sparseCounts, getterCounts]) {
    assert.throws(() => analyze({...valid, installedCounts}), /installedCounts/u);
  }
  for (const count of [undefined, -1, 1.5, Infinity, NaN, '0', Number.MAX_SAFE_INTEGER + 1]) {
    const installedCounts = inventory(16);
    installedCounts[15] = count;
    assert.throws(() => analyze({...valid, shaftPositions: null, installedCounts}), /installedCounts/u);
  }
  assert.throws(() => analyzeMegadoHeddleStock(multi.replace('1=1,3', '1=1,1'), valid), /THREADING/u);
});

test('keeps installed totals exact even when valid counts sum beyond safe integer range', () => {
  const maximum = Number.MAX_SAFE_INTEGER;
  const result = analyzeMegadoHeddleStock(multi, {
    capacity: 16, shaftPositions, installedCounts: inventory(16, maximum, null, maximum, 1), reservePerShaft: 1
  });
  assert.equal(result.installedTotal, '18014398509481983');
  assert.equal(result.totalShortfall, 1);
  assert.equal(result.status, 'shortage');
});

test('accepts frozen inputs and returns fresh records on every call', () => {
  const installedCounts = Object.freeze(inventory(16, 1, 4, null, 2));
  const options = Object.freeze({capacity: 16, shaftPositions, installedCounts});
  const first = analyzeMegadoHeddleStock(multi, options);
  const second = analyzeMegadoHeddleStock(multi, options);
  assert.deepEqual(first, second);
  first.records[0].sourceShaft = 1;
  first.records[0].installed = 100;
  first.records.pop();
  assert.equal(shaftPositions[0], 3);
  assert.equal(installedCounts[0], 1);
  assert.equal(second.records[0].sourceShaft, 2);
  assert.equal(second.records[0].installed, 1);
  assert.equal(second.records.length, 16);
});
