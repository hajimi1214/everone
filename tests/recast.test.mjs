import assert from 'node:assert/strict';
import test from 'node:test';
import { SCORE } from '../public/recast/score.mjs';
import { advance, castForRole, chooseMark, createState, rewind, switchPass } from '../public/recast/engine.mjs';
import { makeHandoff, renderHandoff } from '../public/recast/handoff.mjs';

function finishPass(state) {
  let current = advance(state);
  for (let index = 0; index < SCORE.cues.length; index += 1) {
    if (current.cueIndex === 0) current = chooseMark(current, 'stop', 'middle');
    if (current.cueIndex === 1) current = chooseMark(current, 'yield', 'left');
    current = advance(current);
  }
  return current;
}

test('the six-cue reading sequence has an explicit pause and a second pass ending', () => {
  const firstPassEnd = finishPass(createState('A'));
  assert.equal(firstPassEnd.phase, 'swap');
  assert.equal(firstPassEnd.cueIndex, SCORE.cues.length - 1);
  assert.equal(SCORE.cues.length, 6);
  const secondPassStart = switchPass(firstPassEnd);
  assert.equal(secondPassStart.pass, 1);
  assert.equal(finishPass(secondPassStart).phase, 'ending');
});

test('casting changes people, not the performer roles or cue sequence', () => {
  const firstPass = createState('B');
  const secondPass = switchPass(finishPass(firstPass));
  assert.equal(castForRole(firstPass, 'arrive'), 'B');
  assert.equal(castForRole(firstPass, 'hold'), 'A');
  assert.equal(castForRole(secondPass, 'arrive'), 'A');
  assert.equal(castForRole(secondPass, 'hold'), 'B');
  assert.throws(() => createState('C'), /A 或 B/);
});

test('backward movement crosses both pass boundaries without losing the casting', () => {
  const firstPassEnd = finishPass(createState('A'));
  const firstPassFinalCue = rewind(firstPassEnd);
  assert.equal(firstPassFinalCue.phase, 'playing');
  assert.equal(firstPassFinalCue.cueIndex, SCORE.cues.length - 1);
  const secondPassStart = switchPass(firstPassEnd);
  const backToSwap = rewind(secondPassStart);
  assert.equal(backToSwap.phase, 'swap');
  assert.equal(backToSwap.firstCast, 'A');
});

test('advance at the final cue presents an explicit swap rather than auto-playing', () => {
  const firstPassEnd = finishPass(createState('A'));
  assert.equal(firstPassEnd.phase, 'swap');
  assert.equal(advance(firstPassEnd), firstPassEnd);
  assert.equal(switchPass(firstPassEnd).phase, 'intro');
});

test('the first pass chooses two spatial witnesses that the second pass inherits', () => {
  const firstCast = createState('A');
  const firstCue = advance(firstCast);
  assert.equal(advance(firstCue), firstCue, 'the first pass waits for an actual stop point selection');
  const withStop = chooseMark(firstCue, 'stop', 'near');
  const cueOne = advance(withStop);
  assert.equal(cueOne.cueIndex, 1);
  assert.equal(advance(cueOne), cueOne, 'the second cue needs its independent give-way point');
  const withYield = chooseMark(cueOne, 'yield', 'right');
  const startedAtCueThree = advance(withYield);
  assert.deepEqual(startedAtCueThree.marks, { stop: 'near', yield: 'right' });
  let beforeSwitch = startedAtCueThree;
  while (beforeSwitch.phase === 'playing') beforeSwitch = advance(beforeSwitch);
  const secondPass = switchPass(beforeSwitch);
  assert.deepEqual(secondPass.marks, { stop: 'near', yield: 'right' });
  const secondCue = advance(secondPass);
  assert.equal(chooseMark(secondCue, 'stop', 'far'), secondCue);
  assert.deepEqual(rewind(secondCue).marks, secondPass.marks);
});

test('the detached double score keeps every cue identical while exchanging both people', () => {
  for (const firstCast of ['A', 'B']) {
    const handoff = makeHandoff(firstCast, { stop: 'near', yield: 'right' });
    const [first, second] = handoff.passes;
    assert.deepEqual(handoff.markChoosers, { stop: first.cast.arrive, yield: first.cast.hold });
    assert.equal(handoff.stations.stop.id, 'near');
    assert.equal(handoff.stations.yield.id, 'right');
    assert.equal(first.cues.length, 6);
    assert.equal(second.cues.length, 6);
    for (const [index, cue] of first.cues.entries()) {
      const repeated = second.cues[index];
      for (const field of ['title', 'actingRole', 'stillRole', 'action', 'still', 'thought']) {
        assert.equal(cue[field], repeated[field]);
      }
      assert.notEqual(cue.actingPerson, repeated.actingPerson);
      assert.notEqual(cue.stillPerson, repeated.stillPerson);
      assert.notEqual(cue.actingPerson, cue.stillPerson);
      assert.equal(cue.action, SCORE.cues[index].action);
    }
    first.cues[0].action = 'external edit';
    assert.notEqual(second.cues[0].action, 'external edit');
    assert.notEqual(SCORE.cues[0].action, 'external edit');
    const html = renderHandoff(firstCast, { stop: 'near', yield: 'right' });
    assert.equal((html.match(/<article class="cue">/g) ?? []).length, 12);
    assert.ok(!/<script\b|<link\b|<iframe\b/.test(html));
    assert.ok(html.includes('不是任何人实际演出'));
    assert.ok(html.includes('@media print'));
  }
  assert.deepEqual(makeHandoff().stations, { stop: null, yield: null });
  assert.equal(makeHandoff().stage.stop.length, 3);
  assert.equal(makeHandoff().stage.yield.length, 2);
  assert.ok(renderHandoff().includes('靠近椅前 / 通道中段 / 靠近入口'));
});
