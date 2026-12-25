import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeInterleave, applyOrderConstraint } from '../public/interleave/engine.mjs';

const eventIds = ['A.read', 'A.check', 'A.write', 'B.read', 'B.check', 'B.write'];

function permutations(items) {
  let orders = [[]];
  for (const item of items) {
    orders = orders.flatMap(order => Array.from({ length: order.length + 1 }, (_, position) =>
      [...order.slice(0, position), item, ...order.slice(position)]
    ));
  }
  return orders;
}

const legalOrders = permutations(eventIds).filter(order => ['A', 'B'].every(thread =>
  order.indexOf(thread + '.read') < order.indexOf(thread + '.check')
  && order.indexOf(thread + '.check') < order.indexOf(thread + '.write')
));
const crossEdges = eventIds.flatMap(before => eventIds.filter(after => before[0] !== after[0]).map(after => ({ before, after })));

function referenceReplay(order) {
  let balance = 1;
  const withdrawals = [];
  const reads = { A: null, B: null };
  const checks = { A: null, B: null };
  const state = () => ({
    balance,
    successCount: withdrawals.length,
    threads: Object.fromEntries(['A', 'B'].map(thread => [thread, { readValue: reads[thread], passed: checks[thread] }]))
  });
  const events = [];
  for (const id of order) {
    const [thread, op] = id.split('.');
    const before = state();
    switch (op) {
      case 'read':
        reads[thread] = balance;
        break;
      case 'check':
        checks[thread] = reads[thread] > 0;
        break;
      case 'write':
        if (checks[thread]) {
          withdrawals.push(thread);
          balance = reads[thread] - 1;
        }
        break;
      case 'atomic': {
        const exchanged = balance === 1;
        reads[thread] = balance;
        checks[thread] = exchanged;
        if (exchanged) {
          balance = 0;
          withdrawals.push(thread);
        }
        break;
      }
      default:
        assert.fail('Unknown reference operation: ' + op);
    }
    events.push({
      id, thread, op,
      beforeBalance: before.balance, afterBalance: balance,
      readValue: reads[thread], passed: checks[thread], successCount: withdrawals.length,
      before, after: state(),
      invariantHolds: balance + withdrawals.length === 1
    });
  }
  return { events, finalBalance: balance, successCount: withdrawals.length, invariantHolds: events.every(event => event.invariantHolds) };
}

function referenceSummary(orders) {
  const safeCount = orders.map(referenceReplay).filter(schedule => schedule.invariantHolds).length;
  return { scheduleCount: orders.length, safeCount, unsafeCount: orders.length - safeCount };
}

function referenceRepair(orders) {
  if (!orders.length) return { minimumEdgeCount: null, witnesses: [] };
  if (!referenceSummary(orders).unsafeCount) return { minimumEdgeCount: 0, witnesses: [] };
  const witnesses = crossEdges.flatMap(edge => {
    const retained = orders.filter(order => order.indexOf(edge.before) < order.indexOf(edge.after));
    const summary = referenceSummary(retained);
    return summary.scheduleCount > 0 && summary.unsafeCount === 0 ? [{ ...edge, ...summary }] : [];
  });
  return { minimumEdgeCount: witnesses.length ? 1 : null, witnesses };
}

function scheduleKey(schedule) {
  return schedule.events.map(event => event.id).join(',');
}

function verifyAnalysis(analysis, orders) {
  assert.equal(new Set(analysis.schedules.map(scheduleKey)).size, orders.length);
  assert.deepEqual(analysis.schedules.map(scheduleKey).sort(), orders.map(order => order.join(',')).sort());
  assert.deepEqual(analysis.summary, referenceSummary(orders));
  assert.equal(analysis.witness, analysis.schedules.find(schedule => !schedule.invariantHolds) ?? null);
  for (const schedule of analysis.schedules) {
    const expected = referenceReplay(schedule.events.map(event => event.id));
    assert.equal(schedule.finalBalance, expected.finalBalance);
    assert.equal(schedule.successCount, expected.successCount);
    assert.equal(schedule.invariantHolds, expected.invariantHolds);
    for (const [index, event] of schedule.events.entries()) {
      assert.match(event.label, /线程 [AB]/);
      const { label, ...trace } = event;
      assert.deepEqual(trace, expected.events[index]);
      if (index > 0) assert.deepEqual(event.before, schedule.events[index - 1].after);
      assert.equal(event.afterBalance + event.successCount === 1, event.invariantHolds);
    }
  }
}

test('race covers exactly the legal subset of all 6! event permutations', () => {
  assert.equal(permutations(eventIds).length, 720);
  assert.equal(legalOrders.length, 20);
  const analysis = analyzeInterleave();
  assert.equal(analysis.mode, 'race');
  assert.deepEqual(analysis, analyzeInterleave('race'));
  verifyAnalysis(analysis, legalOrders);
  assert.deepEqual(analysis.summary, { scheduleCount: 20, safeCount: 2, unsafeCount: 18 });
  assert.equal(analysis.witness.invariantHolds, false);
});

test('race checks and writes use private reads even after the shared balance changes', () => {
  const analysis = analyzeInterleave();
  const ids = ['A.read', 'B.read', 'A.check', 'A.write', 'B.check', 'B.write'];
  const stale = analysis.schedules.find(schedule => scheduleKey(schedule) === ids.join(','));
  const check = stale.events[4];
  assert.equal(check.beforeBalance, 0);
  assert.equal(check.readValue, 1);
  assert.equal(check.passed, true);
  const write = stale.events[5];
  assert.equal(write.beforeBalance, 0);
  assert.equal(write.afterBalance, 0);
  assert.equal(write.successCount, 2);
  assert.equal(write.invariantHolds, false);
  assert.equal(stale.finalBalance, analysis.schedules.find(schedule => schedule.invariantHolds).finalBalance);
  assert.ok(stale.events.slice(0, -1).every(event => event.invariantHolds));
});

test('mutex admits only the two complete critical-section orders and skips a failed write', () => {
  const orders = legalOrders.filter(order => order.slice(0, 3).every(id => id[0] === order[0][0]));
  const analysis = analyzeInterleave('mutex');
  verifyAnalysis(analysis, orders);
  assert.deepEqual(analysis.summary, { scheduleCount: 2, safeCount: 2, unsafeCount: 0 });
  assert.equal(analysis.witness, null);
  assert.equal(analysis.repair, null);
  for (const schedule of analysis.schedules) {
    const rejected = schedule.events.at(-1);
    assert.equal(rejected.op, 'write');
    assert.equal(rejected.readValue, 0);
    assert.equal(rejected.passed, false);
    assert.deepEqual(rejected.before, rejected.after);
    assert.equal(schedule.successCount, 1);
  }
});

test('atomic CAS is one indivisible event per thread with one success and one failure', () => {
  const analysis = analyzeInterleave('atomic');
  verifyAnalysis(analysis, permutations(['A.atomic', 'B.atomic']));
  assert.deepEqual(analysis.summary, { scheduleCount: 2, safeCount: 2, unsafeCount: 0 });
  assert.equal(analysis.witness, null);
  assert.equal(analysis.repair, null);
  for (const schedule of analysis.schedules) {
    assert.equal(schedule.events.length, 2);
    assert.ok(schedule.events.every(event => event.op === 'atomic'));
    assert.equal(schedule.events[0].passed, true);
    assert.equal(schedule.events[1].passed, false);
    assert.equal(schedule.events[1].beforeBalance, 0);
    assert.equal(schedule.events[1].afterBalance, 0);
    assert.equal(schedule.successCount, 1);
  }
});

test('all 18 directed cross-thread edges are exhausted and exactly two minimum repairs survive', () => {
  assert.equal(crossEdges.length, 18);
  assert.equal(new Set(crossEdges.map(edge => edge.before + '<' + edge.after)).size, 18);
  const analysis = analyzeInterleave();
  assert.ok(referenceSummary(legalOrders).unsafeCount > 0);
  const expected = referenceRepair(legalOrders);
  assert.deepEqual(analysis.repair, expected);
  assert.equal(analysis.repair.minimumEdgeCount, 1);
  assert.deepEqual(analysis.repair.witnesses.map(edge => edge.before + '<' + edge.after).sort(),
    ['A.write<B.read', 'B.write<A.read']);
  for (const edge of analysis.repair.witnesses) {
    assert.equal(edge.scheduleCount, 1);
    assert.equal(edge.safeCount, 1);
    assert.equal(edge.unsafeCount, 0);
  }
});

test('the constraint helper replays every retained trace and refreshes summaries, witness and repairs for all edges', () => {
  const analysis = analyzeInterleave();
  const original = structuredClone(analysis);
  for (const edge of crossEdges) {
    const orders = legalOrders.filter(order => order.indexOf(edge.before) < order.indexOf(edge.after));
    const filtered = applyOrderConstraint(analysis, edge.before, edge.after);
    assert.equal(filtered.mode, 'race');
    verifyAnalysis(filtered, orders);
    assert.deepEqual(filtered.repair, referenceRepair(orders));
    assert.deepEqual(filtered.schedules, analysis.schedules.filter(schedule => orders.some(order => order.join(',') === scheduleKey(schedule))));
  }
  assert.deepEqual(analysis, original);
});

test('constraints compose, preserve trace order, and never advertise an empty retained set as a repair', () => {
  const analysis = analyzeInterleave();
  const first = applyOrderConstraint(analysis, 'A.read', 'B.write');
  const onlyUnsafe = applyOrderConstraint(first, 'B.read', 'A.write');
  const orders = legalOrders.filter(order => order.indexOf('A.read') < order.indexOf('B.write')
    && order.indexOf('B.read') < order.indexOf('A.write'));
  verifyAnalysis(onlyUnsafe, orders);
  assert.equal(onlyUnsafe.summary.safeCount, 0);
  assert.equal(onlyUnsafe.summary.unsafeCount, 18);
  assert.deepEqual(onlyUnsafe.repair, { minimumEdgeCount: null, witnesses: [] });
  const vacuous = applyOrderConstraint(onlyUnsafe, 'A.write', 'B.read');
  verifyAnalysis(vacuous, []);
  assert.deepEqual(vacuous.repair, { minimumEdgeCount: null, witnesses: [] });
  const safe = applyOrderConstraint(analysis, 'A.write', 'B.read');
  assert.deepEqual(safe.repair, { minimumEdgeCount: 0, witnesses: [] });
  const contradictory = applyOrderConstraint(safe, 'B.write', 'A.read');
  verifyAnalysis(contradictory, []);
  assert.deepEqual(contradictory.repair, { minimumEdgeCount: null, witnesses: [] });
  verifyAnalysis(applyOrderConstraint(contradictory, 'A.read', 'B.read'), []);
  verifyAnalysis(applyOrderConstraint(analysis, 'A.write', 'A.read'), []);
});

test('mutex and atomic constraints filter their actual event IDs and accept serialized analysis', () => {
  for (const mode of ['mutex', 'atomic']) {
    const analysis = JSON.parse(JSON.stringify(analyzeInterleave(mode)));
    const op = mode === 'atomic' ? 'atomic' : 'write';
    for (const thread of ['A', 'B']) {
      const other = thread === 'A' ? 'B' : 'A';
      const filtered = applyOrderConstraint(analysis, thread + '.' + op, other + '.' + op);
      const orders = analysis.schedules.filter(schedule => schedule.events[0].thread === thread).map(schedule => schedule.events.map(event => event.id));
      verifyAnalysis(filtered, orders);
      assert.equal(filtered.summary.scheduleCount, 1);
      assert.equal(filtered.repair, null);
    }
  }
});

test('snapshots, schedules, constrained outputs and repeated calls have independent mutable state', () => {
  const analysis = analyzeInterleave();
  const original = structuredClone(analysis);
  const filtered = applyOrderConstraint(analysis, 'A.read', 'B.read');
  filtered.schedules[0].events[0].before.threads.A.readValue = 99;
  filtered.schedules[0].events[0].after.balance = 99;
  filtered.schedules[0].events.pop();
  assert.deepEqual(analysis, original);
  analysis.schedules[0].events[0].before.threads.A.readValue = 42;
  assert.equal(analysis.schedules[0].events[0].after.threads.A.readValue, 1);
  analysis.schedules[0].events[0].after.threads.A.readValue = 43;
  assert.equal(analysis.schedules[0].events[1].before.threads.A.readValue, 1);
  assert.equal(analysis.schedules[1].events[0].before.threads.A.readValue, null);
  assert.deepEqual(analyzeInterleave(), original);
});

test('invalid modes and event constraints fail explicitly', () => {
  for (const mode of [null, '', 'Race', 'cas', 1, {}, ['race']]) {
    assert.throws(() => analyzeInterleave(mode), TypeError);
  }
  for (const invalid of [null, undefined, {}, [], { mode: 'race', schedules: null }, { mode: 'other', schedules: [] }]) {
    assert.throws(() => applyOrderConstraint(invalid, 'A.read', 'B.read'), TypeError);
  }
  const analysis = analyzeInterleave();
  for (const [before, after] of [['A.read', 'A.read'], ['C.read', 'B.read'], ['A.atomic', 'B.read'], [null, 'B.read'], ['A.read', 'B.READ']]) {
    assert.throws(() => applyOrderConstraint(analysis, before, after), TypeError);
  }
  assert.throws(() => applyOrderConstraint(analyzeInterleave('atomic'), 'A.read', 'B.atomic'), TypeError);
  const missing = structuredClone(analysis);
  missing.schedules[0].events.shift();
  assert.throws(() => applyOrderConstraint(missing, 'A.read', 'B.read'), /缺少约束事件/);
});
