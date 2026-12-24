import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_SEARCH_SCHEDULES, analyzeTariffs } from '../public/rateflip/engine.mjs';

function rates() {
  return [
    { id: 'A', label: '固定全天', dailyFeeCents: 0, centsPerKwh: Array(48).fill(30) },
    { id: 'B', label: '分时高低', dailyFeeCents: 60, centsPerKwh: Array.from({ length: 48 }, (_, slot) => slot >= 12 && slot < 44 ? 42 : 10) }
  ];
}

const fixture = {
  slots: 48,
  powerCapW: 4000,
  rates: rates(),
  tasks: [
    { id: 'ev', label: '电动车', powerW: 3000, durationSlots: 4, startSlots: [0, 2, 4, 32, 34, 36, 38, 40, 44], currentStartSlot: 36 },
    { id: 'washer', label: '洗衣', powerW: 2000, durationSlots: 2, startSlots: [34, 36, 38, 40, 42, 44], currentStartSlot: 34 },
    { id: 'dishwasher', label: '洗碗', powerW: 2000, durationSlots: 2, startSlots: [34, 36, 38, 40, 42, 44], currentStartSlot: 40 },
    { id: 'heater', label: '热水', powerW: 2000, durationSlots: 2, startSlots: Array.from({ length: 17 }, (_, index) => 12 + 2 * index), currentStartSlot: 42 }
  ]
};

function replayAndValidate(model, schedule) {
  assert.equal(schedule.starts.length, model.tasks.length);
  const load = Array(model.slots).fill(0);
  for (let index = 0; index < model.tasks.length; index += 1) {
    const task = model.tasks[index]; const start = schedule.starts[index];
    assert.ok(task.startSlots.includes(start));
    for (let slot = start; slot < start + task.durationSlots; slot += 1) load[slot] += task.powerW;
  }
  assert.ok(load.every(value => value <= model.powerCapW));
  assert.deepEqual(load, schedule.loadW);
}

test('enumerates all legal synthetic schedules and finds the exact two-task winner reversal', () => {
  const result = analyzeTariffs(fixture);
  assert.equal(result.summary.feasibleSchedules, 3527);
  assert.equal(result.summary.baselineWinner, 'A');
  assert.equal(result.baseline.aCost, 3.6);
  assert.equal(result.baseline.bCost, 5.64);
  assert.equal(result.summary.minimumMoves, 2);
  assert.equal(result.summary.minimumWitnessCount, 9);
  assert.equal(result.summary.witnessesComplete, true);
  assert.equal(result.summary.oneMoveContrasts, 0);
  assert.equal(result.closestOneMove.bCost, 3.72);
  assert.equal(result.closestOneMove.aCost, 3.6);
  assert.equal(result.closestOneMove.aMinusBUnits, '-24000');
  const witness = result.witnesses.find(entry => entry.starts[0] === 0 && entry.starts[3] === 44);
  assert.ok(witness);
  assert.equal(witness.aCost, 3.6);
  assert.equal(witness.bCost, 3.08);
  assert.deepEqual(witness.movedTaskIds.sort(), ['ev', 'heater']);
  for (const schedule of [result.baseline, result.closestOneMove, ...result.witnesses]) replayAndValidate(result.model, schedule);
});

test('feasibility and strict reversal agree under independent seeded schedule enumeration', () => {
  let seed = 20261224;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed >>> 0; };
  for (let trial = 0; trial < 25; trial += 1) {
    const model = structuredClone(fixture);
    model.tasks = fixture.tasks.slice(0, 2 + random() % 3).map(task => ({ ...task, startSlots: [...task.startSlots] }));
    const expected = [];
    const starts = [];
    function brute(index) {
      if (index === model.tasks.length) {
        const load = Array(model.slots).fill(0);
        starts.forEach((start, taskIndex) => { const task = model.tasks[taskIndex]; for (let slot = start; slot < start + task.durationSlots; slot += 1) load[slot] += task.powerW; });
        if (load.some(value => value > model.powerCapW)) return;
        expected.push([...starts]); return;
      }
      for (const start of model.tasks[index].startSlots) { starts.push(start); brute(index + 1); starts.pop(); }
    }
    brute(0);
    const current = expected[random() % expected.length];
    model.tasks.forEach((task, index) => { task.currentStartSlot = current[index]; });
    const result = analyzeTariffs(model);
    assert.equal(result.summary.feasibleSchedules, expected.length);
    for (const witness of [result.baseline, ...result.witnesses]) assert.ok(expected.some(starts => starts.every((value, index) => value === witness.starts[index])));
  }
});

test('no contrasting schedule, current tie, and all invalid model paths stay explicit', () => {
  const restricted = structuredClone(fixture);
  restricted.tasks.forEach(task => { task.startSlots = [task.currentStartSlot]; });
  const noContrast = analyzeTariffs(restricted);
  assert.equal(noContrast.summary.minimumMoves, null);
  assert.deepEqual(noContrast.witnesses, []);
  assert.equal(noContrast.closestOneMove, null);
  const tie = structuredClone(fixture);
  tie.rates[1].dailyFeeCents = 0;
  tie.tasks.forEach(task => { task.startSlots = [task.currentStartSlot]; });
  tie.rates[1].centsPerKwh = [...tie.rates[0].centsPerKwh];
  assert.equal(analyzeTariffs(tie).summary.baselineWinner, 'equal');
  const invalid = [
    { ...fixture, slots: 49 }, { ...fixture, powerCapW: 1000 }, { ...fixture, tasks: Array.from({ length: 9 }, (_, index) => ({ ...fixture.tasks[0], id: 'task-' + index })) },
    { ...fixture, rates: [fixture.rates[0]] }, { ...fixture, tasks: fixture.tasks.map((task, index) => index ? task : { ...task, currentStartSlot: 1 }) },
    { ...fixture, rates: [fixture.rates[0], { ...fixture.rates[1], centsPerKwh: fixture.rates[1].centsPerKwh.slice(1) }] }
  ];
  for (const model of invalid) assert.throws(() => analyzeTariffs(model));
  assert.ok(MAX_SEARCH_SCHEDULES >= 3527);
});
