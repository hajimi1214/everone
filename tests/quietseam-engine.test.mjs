import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSchedule, createExample, reserveQuiet, validateScene } from '../public/quietseam/engine.mjs';

function chineseError(error) {
  assert.ok(error instanceof Error);
  assert.match(error.message, /[㐀-鿿]/);
  return true;
}

function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

function assertWitness(original, result) {
  assert.equal(result.status, 'feasible');
  assert.deepEqual(result.blockingIds, []);
  assert.deepEqual(result.scene.events.map(({ id }) => id), original.events.map(({ id }) => id));
  for (const [index, event] of result.scene.events.entries()) {
    assert.deepEqual({ ...event, start: original.events[index].start }, original.events[index]);
    const end = event.start + event.duration;
    assert.ok(event.start >= event.release && end <= event.deadline);
    assert.ok(end <= result.quiet.start || event.start >= result.quiet.end);
    for (const other of result.scene.events.slice(index + 1)) {
      assert.ok(end <= other.start || other.start + other.duration <= event.start);
    }
  }
}

function integerFits(events, quiet, index = 0, placed = []) {
  if (index === events.length) return true;
  const event = events[index];
  for (let start = event.release; start + event.duration <= event.deadline; start += 1) {
    const end = start + event.duration;
    if (start < quiet.end && end > quiet.start) continue;
    if (placed.some((other) => start < other.end && end > other.start)) continue;
    placed.push({ start, end });
    if (integerFits(events, quiet, index + 1, placed)) return true;
    placed.pop();
  }
  return false;
}

test('the open example reserves eight quiet minutes without changing task durations', () => {
  const scene = createExample();
  assert.deepEqual(scene, createExample('open'));
  assert.deepEqual(scene.events.map(({ duration, release, deadline, start }) => ({ duration, release, deadline, start })),
    [0, 3, 6, 9].map((start) => ({ duration: 1, release: 0, deadline: 12, start })));
  assert.deepEqual(analyzeSchedule(scene), {
    busyMinutes: 4, quietMinutes: 8, longestQuietMinutes: 2,
    quietIntervals: [{ start: 1, end: 3 }, { start: 4, end: 6 }, { start: 7, end: 9 }, { start: 10, end: 12 }]
  });
  const result = reserveQuiet(scene, { start: 4, end: 12 });
  assertWitness(scene, result);
  assert.deepEqual(analyzeSchedule(result.scene), {
    busyMinutes: 4, quietMinutes: 8, longestQuietMinutes: 8, quietIntervals: [{ start: 4, end: 12 }]
  });
  assert.deepEqual(result, reserveQuiet(scene, { start: 4, end: 12 }));
});

test('constrained tasks expose a minimum joint blocker with ties resolved by input order', () => {
  const scene = createExample('constrained');
  assert.deepEqual(scene.events.map(({ duration, release, deadline, start }) => ({ duration, release, deadline, start })), [
    { duration: 2, release: 0, deadline: 6, start: 0 },
    { duration: 2, release: 0, deadline: 6, start: 3 },
    { duration: 2, release: 6, deadline: 12, start: 6 },
    { duration: 2, release: 6, deadline: 12, start: 9 }
  ]);
  const quiet = { start: 2, end: 5 };
  assert.deepEqual(reserveQuiet(scene, quiet), {
    status: 'infeasible', quiet, scene: null, blockingIds: ['A', 'B']
  });
  for (const event of scene.events) {
    const singleton = { ...scene, events: [event] };
    assertWitness(singleton, reserveQuiet(singleton, quiet));
  }
  const reordered = { ...scene, events: [scene.events[0], scene.events[2], scene.events[3], scene.events[1]] };
  assert.deepEqual(reserveQuiet(reordered, { start: 2, end: 10 }).blockingIds, ['A', 'B']);
  assert.deepEqual(reserveQuiet(reordered, { start: 0, end: 12 }).blockingIds, ['A']);
});

test('fractional times and half-open endpoint contact remain legal', () => {
  const scene = {
    schemaVersion: 1, title: '分数分钟庭院', horizon: 2.5, events: [
      { id: 'late', label: '收拢用品', duration: 1, release: 1.5, deadline: 2.5, start: 1.5 },
      { id: 'early', label: '搬摆桌椅', duration: 0.5, release: 0, deadline: 0.5, start: 0 },
      { id: 'middle', label: '整理工具', duration: 0.5, release: 0.5, deadline: 1, start: 0.5 }
    ]
  };
  const result = reserveQuiet(scene, { start: 1, end: 1.5 });
  assertWitness(scene, result);
  assert.deepEqual(result.scene, scene);
  assert.deepEqual(analyzeSchedule(result.scene), {
    busyMinutes: 2, quietMinutes: 0.5, longestQuietMinutes: 0.5, quietIntervals: [{ start: 1, end: 1.5 }]
  });
  const open = createExample();
  const shifted = reserveQuiet(open, { start: 0, end: 8 });
  assertWitness(open, shifted);
  assert.deepEqual(shifted.scene.events.map(({ start }) => start).sort((first, second) => first - second), [8, 9, 10, 11]);
  assert.deepEqual(analyzeSchedule({
    schemaVersion: 1, title: '相接任务', horizon: 1, events: [
      { id: 'first', label: '', duration: 0.5, release: 0, deadline: 1, start: 0 },
      { id: 'second', label: '', duration: 0.5, release: 0, deadline: 1, start: 0.5 }
    ]
  }), { busyMinutes: 1, quietMinutes: 0, longestQuietMinutes: 0, quietIntervals: [] });
});

test('frozen inputs are preserved and scene, gap, analysis, and example results are detached', () => {
  const example = createExample();
  const source = freezeDeep({
    ...example, metadata: { private: true },
    events: example.events.map((event) => ({ ...event, metadata: { private: true } }))
  });
  const original = structuredClone(source);
  const quiet = freezeDeep({ start: 4, end: 12, metadata: { private: true } });
  const validated = validateScene(source);
  assert.deepEqual(Object.keys(validated), ['schemaVersion', 'title', 'horizon', 'events']);
  for (const [index, event] of validated.events.entries()) {
    assert.deepEqual(Object.keys(event), ['id', 'label', 'duration', 'release', 'deadline', 'start']);
    assert.notStrictEqual(event, source.events[index]);
  }
  const result = reserveQuiet(source, quiet);
  assert.deepEqual(result.quiet, { start: 4, end: 12 });
  assert.notStrictEqual(result.quiet, quiet);
  assert.deepEqual(Object.keys(result.scene.events[0]), Object.keys(validated.events[0]));
  validated.events[0].label = 'changed';
  result.scene.events[0].start = 99;
  result.quiet.start = 99;
  const analysis = analyzeSchedule(source);
  analysis.quietIntervals[0].start = 99;
  assert.deepEqual(source, original);
  assert.equal(analyzeSchedule(source).quietIntervals[0].start, 1);
  assert.equal(reserveQuiet(source, quiet).quiet.start, 4);
  example.events[0].duration = 99;
  assert.equal(createExample().events[0].duration, 1);
});

test('invalid quiet requests throw Chinese errors without replacing the source scene', () => {
  const scene = freezeDeep(createExample());
  for (const quiet of [
    undefined, null, [], 0, {}, { start: 0 }, { end: 1 },
    { start: 0, end: 0 }, { start: 3, end: 2 }, { start: -1, end: 2 },
    { start: 0, end: 13 }, { start: NaN, end: 2 }, { start: 0, end: Infinity },
    { start: '0', end: 2 }, { start: 0, end: '2' }
  ]) assert.throws(() => reserveQuiet(scene, quiet), chineseError);
  assert.deepEqual(scene, createExample());
});

test('an empty scene keeps its entire horizon quiet and can reserve all of it', () => {
  const scene = { schemaVersion: 1, title: '', horizon: 2.75, events: [] };
  assert.deepEqual(analyzeSchedule(scene), {
    busyMinutes: 0, quietMinutes: 2.75, longestQuietMinutes: 2.75, quietIntervals: [{ start: 0, end: 2.75 }]
  });
  const result = reserveQuiet(scene, { start: 0, end: 2.75 });
  assert.deepEqual(result, {
    status: 'feasible', quiet: { start: 0, end: 2.75 }, scene, blockingIds: []
  });
  assert.notStrictEqual(result.scene, scene);
  assert.notStrictEqual(result.scene.events, scene.events);
});

test('subset DP agrees with independent integer placement brute force on toy scenes', () => {
  for (let caseIndex = 0; caseIndex < 16; caseIndex += 1) {
    const events = Array.from({ length: 3 }, (_unused, eventIndex) => {
      const start = eventIndex * 2;
      const duration = 1 + ((caseIndex >> eventIndex) & 1);
      return {
        id: `task-${eventIndex}`, label: `庭院任务 ${eventIndex + 1}`, duration, start,
        release: Math.max(0, start - ((caseIndex + eventIndex) % 3)),
        deadline: Math.min(6, start + duration + ((caseIndex + eventIndex * 2) % 4))
      };
    });
    if (caseIndex % 2 === 1) events.reverse();
    const scene = { schemaVersion: 1, title: '整数对照庭院', horizon: 6, events };
    for (let start = 0; start < scene.horizon; start += 1) {
      for (let end = start + 1; end <= scene.horizon; end += 1) {
        const quiet = { start, end };
        const result = reserveQuiet(scene, quiet);
        assert.equal(result.status === 'feasible', integerFits(events, quiet), `case ${caseIndex}, gap ${start}..${end}`);
        if (result.status === 'feasible') {
          assertWitness(scene, result);
          continue;
        }
        assert.equal(result.scene, null);
        const blockers = events.filter(({ id }) => result.blockingIds.includes(id));
        assert.equal(integerFits(blockers, quiet), false);
        for (let subsetMask = 1; subsetMask < (1 << events.length); subsetMask += 1) {
          const subset = events.filter((_event, index) => (subsetMask & (1 << index)) !== 0);
          if (subset.length < blockers.length) assert.equal(integerFits(subset, quiet), true);
        }
      }
    }
  }
});

test('schema validation enforces finite bounds, valid initial schedules, and twelve-task capacity', () => {
  const example = createExample();
  const invalidScenes = [
    undefined, null, [], {},
    ...[0, 2, '1'].map((schemaVersion) => ({ ...example, schemaVersion })),
    ...[null, 1].map((title) => ({ ...example, title })),
    ...[0, 0.5, 121, NaN, Infinity, '12'].map((horizon) => ({ ...example, horizon })),
    ...[null, {}, new Array(1), Array(13).fill(example.events[0])].map((events) => ({ ...example, events })),
    { ...example, events: [example.events[0], { ...example.events[1], id: 'A' }] },
    { ...example, events: [example.events[0], { ...example.events[1], start: 0.5 }] },
    ...[
      ...['', '   ', 'long'.repeat(17), 1].map((id) => ({ id })),
      { label: null },
      ...[0, -1, 13, NaN, Infinity, '1'].map((duration) => ({ duration })),
      ...[-1, 13, NaN, '0'].map((release) => ({ release })),
      ...[-1, 0, 13, NaN, '12'].map((deadline) => ({ deadline })),
      ...[-1, 12, NaN, Infinity, '0'].map((start) => ({ start })),
      { release: 1, start: 0 }, { release: 4, deadline: 3 }
    ].map((change) => ({ ...example, events: [{ ...example.events[0], ...change }] }))
  ];
  for (const scene of invalidScenes) {
    assert.throws(() => validateScene(scene), chineseError);
    assert.throws(() => analyzeSchedule(scene), chineseError);
    assert.throws(() => reserveQuiet(scene, { start: 4, end: 12 }), chineseError);
  }
  const maximum = {
    schemaVersion: 1, title: '十二项虚构任务', horizon: 120,
    events: Array.from({ length: 12 }, (_unused, index) => ({
      id: `task-${index}`, label: '', duration: 1, release: 0, deadline: 120, start: index
    }))
  };
  assert.deepEqual(validateScene(maximum), maximum);
  assertWitness(maximum, reserveQuiet(maximum, { start: 12, end: 120 }));
  assert.deepEqual(validateScene({ ...maximum, horizon: 1, events: [] }).horizon, 1);
  for (const kind of [null, '', 'unknown', 1]) assert.throws(() => createExample(kind), chineseError);
});
