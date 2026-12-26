import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCENARIO, ROLES, createRound, validateRound, readView, chooseInitial,
  inviteNewcomer, revealPrivateCard, chooseFinal
} from '../public/oneseat/engine.mjs';

const expectedOptions = [
  { id: 'window', label: '窗边廊', visitors: 20, setupMinutes: 8 },
  { id: 'inner', label: '内墙室', visitors: 10, setupMinutes: 9 }
];
const expectedChecks = [
  { optionId: 'window', visitors: 20, visitorPass: true, setupMinutes: 8, setupPass: true, ambientLightIndex: 9, lightPass: false, allRequirementsPass: false },
  { optionId: 'inner', visitors: 10, visitorPass: true, setupMinutes: 9, setupPass: true, ambientLightIndex: 2, lightPass: true, allRequirementsPass: true }
];

function stages(initialChoice = 'window', finalChoice = 'inner') {
  const initial = createRound();
  const arrival = chooseInitial(initial, initialChoice);
  const invitation = inviteNewcomer(arrival);
  const review = revealPrivateCard(invitation);
  return [initial, arrival, invitation, review, chooseFinal(review, finalChoice)];
}

function assertDeepFrozen(value) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  for (const child of Object.values(value)) assertDeepFrozen(child);
}

test('fixed scenario facts and scripted role identities remain deeply frozen', () => {
  assert.deepEqual(SCENARIO.options, expectedOptions);
  assert.deepEqual(SCENARIO.constraints, { minimumVisitors: 8, maximumSetupMinutes: 10, maximumLightIndex: 4 });
  assert.equal(SCENARIO.earlyCards.length, 2);
  assert.equal(new Set(SCENARIO.earlyCards.map(card => card.id)).size, 2);
  const readers = [...SCENARIO.earlyCards.map(card => card.reader), SCENARIO.newcomerCard.reader];
  assert.equal(new Set(readers).size, 3);
  assert.deepEqual(ROLES.early, readers.slice(0, 2));
  assert.equal(ROLES.newcomer, readers[2]);
  assertDeepFrozen(SCENARIO);
  assertDeepFrozen(ROLES);
  assert.throws(() => { SCENARIO.options[0].visitors = 1; }, TypeError);
  assert.throws(() => { SCENARIO.newcomerCard.body = 'changed'; }, TypeError);
});

test('all four choice paths follow the five stages and round-trip without extra state', () => {
  assert.deepEqual(createRound(), { schemaVersion: 1, phase: 'initial', initialChoice: null, finalChoice: null });
  for (const initialChoice of ['window', 'inner']) {
    for (const finalChoice of ['window', 'inner']) {
      const rounds = stages(initialChoice, finalChoice);
      assert.deepEqual(rounds.map(round => round.phase), ['initial', 'arrival', 'invitation', 'review', 'debrief']);
      rounds.forEach((round, index) => {
        assert.deepEqual(round, {
          schemaVersion: 1, phase: round.phase,
          initialChoice: index === 0 ? null : initialChoice,
          finalChoice: index === 4 ? finalChoice : null
        });
        assert.deepEqual(validateRound(JSON.parse(JSON.stringify(round))), round);
        assert.equal(readView(round).initialChoice, round.initialChoice);
        assert.equal(readView(round).finalChoice, round.finalChoice);
      });
    }
  }
});

test('views omit the late card and full evaluation until their respective reveal stages', () => {
  const rounds = stages();
  for (const round of rounds.slice(0, 3)) {
    const view = readView(round);
    assert.equal(view.privateCard, null);
    assert.equal(view.debrief, null);
    assert.deepEqual(view.earlyCards, SCENARIO.earlyCards);
    assert.deepEqual(view.options, expectedOptions);
    const serialized = JSON.stringify(view);
    assert.ok(!serialized.includes(SCENARIO.newcomerCard.body));
    assert.ok(!serialized.includes(SCENARIO.newcomerCard.title));
    assert.ok(!serialized.includes('ambientLightIndex'));
  }
  const review = readView(rounds[3]);
  assert.deepEqual(review.privateCard, SCENARIO.newcomerCard);
  assert.equal(review.debrief, null);
  const debrief = readView(rounds[4]);
  assert.deepEqual(debrief.privateCard, SCENARIO.newcomerCard);
  assert.deepEqual(debrief.debrief, expectedChecks);
  for (const round of rounds) {
    const prompt = readView(round).invitationPrompt;
    if (round.phase === 'invitation') {
      assert.equal(typeof prompt, 'string');
      assert.ok(prompt.includes('窗边廊'));
      assert.ok(!prompt.includes('{choice}'));
    } else {
      assert.equal(prompt, null);
    }
  }
});

test('independent decision table distinguishes an attractive incomplete option from full feasibility', () => {
  const early = readView(createRound());
  const window = early.options.find(option => option.id === 'window');
  const inner = early.options.find(option => option.id === 'inner');
  assert.ok(window.visitors > inner.visitors);
  assert.ok(window.setupMinutes < inner.setupMinutes);
  assert.ok(early.options.every(option => option.visitors >= 8 && option.setupMinutes <= 10));
  assert.equal(early.privateCard, null);
  assert.equal(early.debrief, null);
  for (const initialChoice of ['window', 'inner']) {
    for (const finalChoice of ['window', 'inner']) {
      const view = readView(stages(initialChoice, finalChoice).at(-1));
      assert.deepEqual(view.debrief, expectedChecks);
      assert.deepEqual(view.debrief.filter(check => check.allRequirementsPass).map(check => check.optionId), ['inner']);
      const chosen = view.debrief.find(check => check.optionId === view.finalChoice);
      assert.equal(chosen.allRequirementsPass, finalChoice === 'inner');
    }
  }
});

test('each transition accepts only its predecessor and preserves frozen input states', () => {
  const actions = [
    ['initial', round => chooseInitial(round, 'window')],
    ['arrival', inviteNewcomer],
    ['invitation', revealPrivateCard],
    ['review', round => chooseFinal(round, 'inner')]
  ];
  for (const round of stages()) {
    const input = Object.freeze({ ...round });
    const before = JSON.stringify(input);
    for (const [phase, action] of actions) {
      if (phase === input.phase) {
        const next = action(input);
        assert.notStrictEqual(next, input);
        assert.deepEqual(validateRound(next), next);
      } else {
        assert.throws(() => action(input), TypeError);
      }
      assert.equal(JSON.stringify(input), before);
    }
  }
});

test('finite phase-choice combinations reject impossible stages and incomplete decisions', () => {
  const allowed = new Set([
    'initial:null:null',
    'arrival:window:null', 'arrival:inner:null',
    'invitation:window:null', 'invitation:inner:null',
    'review:window:null', 'review:inner:null',
    'debrief:window:window', 'debrief:window:inner',
    'debrief:inner:window', 'debrief:inner:inner'
  ]);
  for (const phase of ['initial', 'arrival', 'invitation', 'review', 'debrief']) {
    for (const initialChoice of [null, 'window', 'inner']) {
      for (const finalChoice of [null, 'window', 'inner']) {
        const round = { schemaVersion: 1, phase, initialChoice, finalChoice };
        if (allowed.has([phase, initialChoice, finalChoice].map(String).join(':'))) {
          assert.deepEqual(validateRound(round), round);
        } else {
          assert.throws(() => validateRound(round), TypeError);
          assert.throws(() => readView(round), TypeError);
        }
      }
    }
  }
});

test('malformed schemas, unknown choices and participant fields fail without mutating inputs', () => {
  const initial = createRound();
  const missing = { ...initial };
  delete missing.finalChoice;
  const invalidRounds = [
    null, undefined, [], new Date(0), {}, missing,
    { ...initial, schemaVersion: 2 }, { ...initial, schemaVersion: '1' },
    { ...initial, phase: 'complete' }, { ...initial, phase: null },
    { ...initial, initialChoice: 'A' }, { ...initial, finalChoice: 'B' },
    { ...initial, participant: 'unaccepted' }, { ...initial, reason: 'unaccepted' },
    { ...initial, options: expectedOptions }
  ];
  for (const round of invalidRounds) {
    const before = JSON.stringify(round);
    for (const action of [validateRound, readView, inviteNewcomer, revealPrivateCard,
      input => chooseInitial(input, 'window'), input => chooseFinal(input, 'inner')]) {
      assert.throws(() => action(round), TypeError);
      assert.equal(JSON.stringify(round), before);
    }
  }
  const review = Object.freeze({ ...stages()[3] });
  for (const choice of [null, undefined, '', 'A', 'B', 'Window', 'window ', 0, {}, ['inner']]) {
    assert.throws(() => chooseInitial(initial, choice), TypeError);
    assert.throws(() => chooseFinal(review, choice), TypeError);
  }
  assert.deepEqual(initial, createRound());
});

test('views and validated rounds detach nested facts from sources and subsequent reads', () => {
  const sourceBefore = JSON.stringify({ scenario: SCENARIO, roles: ROLES });
  const rounds = stages().map(round => Object.freeze({ ...round }));
  for (const round of rounds) {
    const before = JSON.stringify(round);
    const expected = readView(round);
    const changed = readView(round);
    assert.deepEqual(JSON.parse(JSON.stringify(changed)), changed);
    changed.options[0].visitors = -1;
    changed.options.push({ id: 'unsupported' });
    changed.constraints.maximumLightIndex = 99;
    if (changed.earlyCards.length) changed.earlyCards[0].reader = 'changed';
    if (changed.privateCard) changed.privateCard.body = 'changed';
    if (changed.debrief) changed.debrief[0].allRequirementsPass = true;
    assert.deepEqual(readView(round), expected);
    assert.equal(JSON.stringify(round), before);
    const validated = validateRound(round);
    assert.notStrictEqual(validated, round);
    assert.deepEqual(validated, round);
  }
  const fresh = createRound();
  fresh.initialChoice = 'changed';
  assert.equal(createRound().initialChoice, null);
  assert.equal(JSON.stringify({ scenario: SCENARIO, roles: ROLES }), sourceBefore);
});
