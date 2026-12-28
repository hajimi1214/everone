import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluateWeavePointReturn, inspectWeavePointHandoff, WEAVEPOINT_HANDOFF_PROFILE} from '../public/floatkeeper/weavepoint-preflight.mjs';

const base = {mode: 'both', risingShed: true};

test('dual WIF explains WeavePoint mode selection and preserving both representations', () => {
  const result = inspectWeavePointHandoff(base, {declaredMode: 'tieup', preservation: 'both'});
  assert.equal(result.status, 'dual');
  assert.deepEqual(result.modes.map(item => item.id), ['tieup', 'liftplan']);
  assert.match(result.saveInstruction, /Save in both Tie-up and Liftplan format/u);
  assert.equal(result.profile, WEAVEPOINT_HANDOFF_PROFILE);
  assert.match(result.claims.join(' '), /不会打开、上传或模拟/u);
});

test('only explicit target-mode and save declarations produce a return comparison', () => {
  const unselected = inspectWeavePointHandoff(base);
  assert.equal(unselected.declaredMode, null);
  assert.equal(unselected.preservation, null);
  assert.equal(unselected.returnCheck, null);
  const both = evaluateWeavePointReturn({declaredMode: 'liftplan', preservation: 'both', returnedMode: 'both'});
  assert.equal(both.matches, true);
  const mismatch = evaluateWeavePointReturn({declaredMode: 'tieup', preservation: 'current', returnedMode: 'both'});
  assert.equal(mismatch.status, 'mismatch');
  assert.match(mismatch.text, /不能证明 WeavePoint 实际载入/u);
});

test('single-representation WIF is not overstated as a dual handoff', () => {
  assert.match(inspectWeavePointHandoff({...base, mode: 'tieup'}).summary, /只有 TIEUP/u);
  assert.match(inspectWeavePointHandoff({...base, mode: 'liftplan'}).summary, /只有 LIFTPLAN/u);
  assert.equal(inspectWeavePointHandoff({...base, mode: 'tieup'}).modes.length, 0);
});

test('rejects incomplete parser results', () => {
  assert.throws(() => inspectWeavePointHandoff({mode: 'both'}), /完整 WIF/u);
  assert.throws(() => inspectWeavePointHandoff({mode: 'unknown', risingShed: true}), /完整 WIF/u);
});
