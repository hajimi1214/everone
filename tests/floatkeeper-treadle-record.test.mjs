import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import test from 'node:test';
import {createTreadlePlanRecord, inspectTreadlePlan, verifyTreadlePlanSource} from '../public/floatkeeper/treadle-record.mjs';
import {parseWholeWif} from '../public/floatkeeper/whole-wif.mjs';

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', {value: webcrypto, configurable: true});

const threading = [[1, 3], 2, [2, 3], 1, 3];
const tieup = [[1], [2, 3], [1, 2]];
const treadling = [[1], [2], [1, 2], []];
const liftplan = [[1], [2, 3], [1, 2, 3], []];

function makeWif({risingShed = true, warpThreading = threading, tieupRows = tieup, treadleRows = treadling, liftplanRows = liftplan} = {}) {
  const section = (name, rows) => '[' + name + ']\n' + rows.map((row, index) => {
    const values = Array.isArray(row) ? row : [row];
    return (index + 1) + '=' + (values.length ? values.join(',') : '0');
  }).join('\n');
  return [
    '[WIF]', 'Version=1.1', 'Source Program=Record test', '',
    '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'LIFTPLAN=yes', '',
    '[WEAVING]', 'Shafts=3', 'Treadles=' + tieupRows.length, 'Rising Shed=' + (risingShed ? 'yes' : 'no'), '',
    '[WARP]', 'Threads=' + warpThreading.length, '', '[WEFT]', 'Threads=' + treadleRows.length, '',
    section('THREADING', warpThreading), '', section('TIEUP', tieupRows), '',
    section('TREADLING', treadleRows), '', section('LIFTPLAN', liftplanRows), ''
  ].join('\n');
}

function digest(source) {
  return createHash('sha256').update(new TextEncoder().encode(source)).digest('hex');
}

function sourceFor({risingShed = true, warpThreading = threading} = {}) {
  return makeWif({risingShed, warpThreading});
}

function semanticallySameButDifferentThreading() {
  return makeWif({warpThreading: [1, 2, 3, 1, 2], tieupRows: [[1, 2, 3]], treadleRows: [[1], []],
    liftplanRows: [[1, 2, 3], []]});
}

test('records and inspects a complete dual WIF with exact threading and empty picks', async () => {
  for (const risingShed of [true, false]) {
    const sourceWif = sourceFor({risingShed});
    const generatedWif = sourceFor({risingShed});
    const record = await createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 3, maxPressed: 2});
    assert.deepEqual(record, {kind: 'fixed-threading-treadle-plan', version: 1,
      sourceWifSha256: digest(sourceWif), generatedWifSha256: digest(generatedWif),
      maxTreadles: 3, maxPressed: 2, actualTreadles: 3});
    const inspected = await inspectTreadlePlan({currentWif: generatedWif, record});
    assert.deepEqual(Object.keys(inspected), ['record', 'columns', 'rows', 'shafts', 'risingShed', 'tieup', 'treadling', 'picks']);
    assert.equal(inspected.columns, 5);
    assert.equal(inspected.rows, 4);
    assert.equal(inspected.risingShed, risingShed);
    assert.deepEqual(inspected.tieup, tieup);
    assert.deepEqual(inspected.treadling, treadling);
    assert.deepEqual(inspected.picks, liftplan);
    assert.deepEqual(parseWholeWif(generatedWif).cells, parseWholeWif(sourceWif).cells);
    const verified = await verifyTreadlePlanSource({currentWif: generatedWif, sourceWif, record});
    assert.deepEqual(verified, {verified: true, sourceWifSha256: digest(sourceWif),
      generatedWifSha256: digest(generatedWif), columns: 5, rows: 4, shafts: 3, crossings: 20});
    inspected.record.actualTreadles = 1;
    assert.equal(record.actualTreadles, 3);
  }
});

test('rejects changed threading even when every crossing and effective pick matches', async () => {
  const original = semanticallySameButDifferentThreading();
  const generatedWif = original;
  const sourceWif = makeWif({warpThreading: threading, tieupRows: [[1, 2, 3]], treadleRows: [[1], []],
    liftplanRows: [[1, 2, 3], []]});
  assert.deepEqual(parseWholeWif(sourceWif).effectiveLiftplan, parseWholeWif(generatedWif).effectiveLiftplan);
  assert.deepEqual(parseWholeWif(sourceWif).cells, parseWholeWif(generatedWif).cells);
  await assert.rejects(createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 1, maxPressed: 1}), /THREADING/u);
});

test('rejects hash conflicts, false treadle counts and per-pick press-limit violations', async () => {
  const sourceWif = sourceFor();
  const generatedWif = sourceFor();
  const record = await createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 3, maxPressed: 2});
  await assert.rejects(inspectTreadlePlan({currentWif: generatedWif + '; changed bytes\n', record}), /generatedWifSha256/u);
  await assert.rejects(inspectTreadlePlan({currentWif: generatedWif, record: {...record, actualTreadles: 2}}), /actualTreadles/u);
  await assert.rejects(inspectTreadlePlan({currentWif: generatedWif, record: {...record, maxPressed: 1}}), /同时踩踏上限/u);
  await assert.rejects(createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 2, maxPressed: 2}), /实际踏板数/u);
  await assert.rejects(createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 65, maxPressed: 2}), /64/u);
});

test('verifies the exact source digest and rejects a same-drawdown threading mismatch', async () => {
  const sourceWif = semanticallySameButDifferentThreading();
  const generatedWif = sourceWif;
  const record = await createTreadlePlanRecord({sourceWif, generatedWif, maxTreadles: 1, maxPressed: 1});
  const changedSource = makeWif({warpThreading: threading, tieupRows: [[1, 2, 3]], treadleRows: [[1], []],
    liftplanRows: [[1, 2, 3], []]});
  await assert.rejects(verifyTreadlePlanSource({currentWif: generatedWif, sourceWif: changedSource, record}), /sourceWifSha256/u);
  const changedSourceRecord = {...record, sourceWifSha256: digest(changedSource)};
  await assert.rejects(verifyTreadlePlanSource({currentWif: generatedWif, sourceWif: changedSource, record: changedSourceRecord}), /THREADING/u);
});
