import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {parseWholeWifForSequenceRecord} from '../public/floatkeeper/whole-wif.mjs';
import {readCandidatePackage} from '../public/floatkeeper/candidate-package.mjs';
import {readShaftOrderTrialPackage, createShaftOrderTrialPackage, verifyShaftOrderTrialPackage} from '../public/floatkeeper/shaft-order-trial-package.mjs';

const source = await readFile(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

test('direct-tie shaft-order trial package carries two reparsed WIF hypotheses without the original or auto-choice', async () => {
  const archive = await createShaftOrderTrialPackage({sourceWif: source});
  const trial = await readShaftOrderTrialPackage(archive);
  await assert.rejects(readCandidatePackage(archive), /候选审阅 ZIP/u);
  const original = parseWholeWifForSequenceRecord(source);
  const near = parseWholeWifForSequenceRecord(trial.nearWif);
  const far = parseWholeWifForSequenceRecord(trial.farWif);
  assert.equal(trial.verifiedPackage, true);
  assert.deepEqual(trial.report.assumptions.map(entry => entry.archiveEntry), ['shaft-1-near.wif', 'shaft-1-far.wif']);
  assert.deepEqual(trial.report.assumptions.map(entry => entry.sourceShaftOrder), [[1, 2, 3, 4], [4, 3, 2, 1]]);
  assert.deepEqual(near.cells, original.cells);
  assert.deepEqual(far.cells, original.cells);
  assert.equal(trial.reviewHtml.includes(trial.report.source.sha256), true);
  assert.equal(trial.nearWif === source, false);
  assert.equal(JSON.stringify(trial.report).includes(source), false);
  assert.match(trial.reviewHtml, /目标 CAD/);
  assert.match(trial.reviewHtml, /NOTES.*自由文本综号/u);
  assert.equal((await verifyShaftOrderTrialPackage({sourceWif: source, packageInput: archive})).verified, true);
  const edited = source.replace('Source Program=EVERDAY Lab parameter transcription', 'Source Program=Another WIF');
  await assert.rejects(verifyShaftOrderTrialPackage({sourceWif: edited, packageInput: archive}), /hash|different|SHA|different|不一致|不同|相同/u);
});

test('shaft-order trial ZIP rejects tampered bytes and a one-shaft source', async () => {
  const archive = await createShaftOrderTrialPackage({sourceWif: source});
  const tampered = new Uint8Array(archive);
  tampered[40] ^= 1;
  await assert.rejects(readShaftOrderTrialPackage(tampered));
  const oneShaft = source.replace('Shafts=4', 'Shafts=1').replace(/^(?:[2-4]=.*\n)/gmu, '').replace(/^(?:[2-4]=.*\r?\n)/gmu, '');
  await assert.rejects(createShaftOrderTrialPackage({sourceWif: oneShaft}));
});
