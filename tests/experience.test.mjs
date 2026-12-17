import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveTwoShadeMoments } from '../public/experience.mjs';
import { comparePlans, optimizePlan } from '../public/engine/analysis.mjs';
import { analyzeTimeline } from '../public/engine/timeline.mjs';
import { cloneScene } from '../public/presets.mjs';

const site = { latitude: 31.23, longitude: 121.47, utcOffset: 8, date: '2026-06-21' };

function scene(zoneValues) {
  return {
    schemaVersion: 1,
    id: 'experience-test',
    title: '体验测试',
    site: { ...site },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: zoneValues.map((value) => ({
      id: value.id,
      label: value.label ?? value.id,
      color: '#6688aa',
      x: 10,
      z: 10,
      width: 4,
      depth: 4,
      people: value.people ?? 2,
      start: value.start ?? 6,
      end: value.end ?? 20,
      ...value
    }))
  };
}

function metric(id, shadeFraction, scheduledHours = 4, people = 2) {
  const exposureHours = scheduledHours * (1 - shadeFraction);
  return { id, exposureHours, shadeFraction, personHours: exposureHours * people, scheduledHours };
}

function comparison(zoneValues, fractions) {
  return {
    baseline: { zones: zoneValues.map((zone) => metric(zone.id, fractions[zone.id].baseline, 4, zone.people)) },
    proposal: { zones: zoneValues.map((zone) => metric(zone.id, fractions[zone.id].proposal, 4, zone.people)) }
  };
}

function timelineFor(input, stepMinutes = 30) {
  const intervalCount = Math.ceil((14 * 60) / stepMinutes);
  const slots = Array.from({ length: intervalCount }, (_, index) => {
    const start = 6 + index * stepMinutes / 60;
    return { start, end: Math.min(20, start + stepMinutes / 60), altitude: 20 };
  });
  const zones = input.zones.map((zone) => ({
    id: zone.id,
    slots: slots.map(({ start, end }) => {
      const occupied = Math.min(end, zone.end) > Math.max(start, zone.start);
      return {
        occupied,
        daylight: false,
        scheduledHours: 0,
        baselineExposureHours: occupied ? 0 : null,
        proposalExposureHours: occupied ? 0 : null,
        baselinePersonHours: 0,
        proposalPersonHours: 0,
        shadeFraction: null
      };
    })
  }));
  return { start: 6, end: 20, stepMinutes, slots, zones };
}

function setDaylight(timeline, zoneId, start, { baselineShade, proposalShade, scheduledHours, people = 2 } = {}) {
  const index = timeline.slots.findIndex((slot) => Math.abs(slot.start - start) < 1e-9);
  assert.notEqual(index, -1, `slot at ${start} exists`);
  const slot = timeline.zones.find((zone) => zone.id === zoneId).slots[index];
  const duration = scheduledHours ?? timeline.slots[index].end - timeline.slots[index].start;
  slot.daylight = true;
  slot.scheduledHours = duration;
  slot.baselineExposureHours = duration * (1 - baselineShade);
  slot.proposalExposureHours = duration * (1 - proposalShade);
  slot.baselinePersonHours = slot.baselineExposureHours * people;
  slot.proposalPersonHours = slot.proposalExposureHours * people;
  slot.shadeFraction = proposalShade;
}

test('selects tied daily stories by ID and gives each an earliest half-hour witness', () => {
  const input = scene([{ id: 'east' }, { id: 'west' }, { id: 'queue' }, { id: 'garden' }]);
  const values = comparison(input.zones, {
    east: { baseline: 0.1, proposal: 0.6 },
    west: { baseline: 0.2, proposal: 0.7 },
    queue: { baseline: 0.7, proposal: 0.4 },
    garden: { baseline: 0.5, proposal: 0.4 }
  });
  values.baseline.zones.reverse();
  values.proposal.zones.reverse();
  const timeline = timelineFor(input);
  setDaylight(timeline, 'east', 8, { baselineShade: 0.1, proposalShade: 0.8 });
  setDaylight(timeline, 'east', 9, { baselineShade: 0.1, proposalShade: 0.8 });
  setDaylight(timeline, 'west', 7.5, { baselineShade: 0.2, proposalShade: 0.8 });
  setDaylight(timeline, 'queue', 10, { baselineShade: 0.7, proposalShade: 0.2 });
  setDaylight(timeline, 'queue', 10.5, { baselineShade: 0.7, proposalShade: 0.2 });
  setDaylight(timeline, 'garden', 11, { baselineShade: 0.5, proposalShade: 0.4 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  const gain = result.stories.greatestGain;
  const least = result.stories.leastProtected;

  assert.equal(result.status, 'ready');
  assert.equal(result.utcOffset, 8);
  assert.deepEqual(gain.candidateZoneIds, ['east', 'west']);
  assert.deepEqual(gain.groups.map((group) => group.id), ['east', 'west']);
  assert.deepEqual(least.groups.map((group) => group.id), ['queue', 'garden']);
  assert.deepEqual(result.sharedZoneIds, []);
  assert.equal(gain.groups[0].cameraMoment.start, 8);
  assert.equal(gain.groups[0].cameraMoment.end, 8.5);
  assert.equal(gain.groups[0].cameraMoment.midpoint, 8.25);
  assert.deepEqual([
    gain.groups[0].cameraMoment.startLabel,
    gain.groups[0].cameraMoment.endLabel,
    gain.groups[0].cameraMoment.midpointLabel
  ], ['08:00', '08:30', '08:15']);
  assert.equal(gain.groups[1].cameraMoment.start, 7.5);
  assert.equal(least.groups[0].cameraMoment.start, 10);
  assert.equal(least.groups[1].cameraMoment.start, 11);
  assert.equal(least.groups[0].cameraMoment.shadeFractionChange, -0.5);
  assert.equal(least.allFullyShaded, false);
});

test('allows one group to occupy both roles without hiding the overlap', () => {
  const input = scene([{ id: 'rest' }, { id: 'play' }]);
  const values = comparison(input.zones, {
    rest: { baseline: 0.1, proposal: 0.3 },
    play: { baseline: 0.9, proposal: 0.8 }
  });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'rest', 9, { baselineShade: 0.1, proposalShade: 0.3 });
  setDaylight(timeline, 'play', 9, { baselineShade: 0.9, proposalShade: 0.8 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  assert.deepEqual(result.stories.greatestGain.groups.map((group) => group.id), ['rest']);
  assert.deepEqual(result.stories.leastProtected.groups.map((group) => group.id), ['rest']);
  assert.deepEqual(result.sharedZoneIds, ['rest']);
});

test('reports no improvement while retaining the least-protected story', () => {
  const input = scene([{ id: 'unchanged' }, { id: 'regressed' }]);
  const values = comparison(input.zones, {
    unchanged: { baseline: 0.3, proposal: 0.3 },
    regressed: { baseline: 0.6, proposal: 0.2 }
  });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'unchanged', 9, { baselineShade: 0.3, proposalShade: 0.3 });
  setDaylight(timeline, 'regressed', 9, { baselineShade: 0.6, proposalShade: 0.2 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  assert.equal(result.stories.greatestGain.status, 'no-story');
  assert.equal(result.stories.greatestGain.reason, 'no-improvement');
  assert.equal(result.stories.greatestGain.bestShadeFractionChange, 0);
  assert.deepEqual(result.stories.greatestGain.candidateZoneIds, ['unchanged']);
  assert.deepEqual(result.stories.greatestGain.groups, []);
  assert.deepEqual(result.stories.leastProtected.groups.map((group) => group.id), ['regressed']);
});

test('returns explicit no-story states when no zone is active', () => {
  const input = scene([{ id: 'no-people', people: 0 }, { id: 'no-daylight' }]);
  const values = comparison(input.zones, {
    'no-people': { baseline: 0, proposal: 0 },
    'no-daylight': { baseline: 0, proposal: 0 }
  });
  for (const layout of ['baseline', 'proposal']) {
    values[layout].zones[1] = metric('no-daylight', 0, 0);
  }
  const timeline = timelineFor(input);

  const result = deriveTwoShadeMoments(input, values, timeline);
  assert.equal(result.status, 'no-story');
  assert.equal(result.reason, 'no-active-zones');
  assert.equal(result.stories.greatestGain.reason, 'no-active-zones');
  assert.equal(result.stories.leastProtected.reason, 'no-active-zones');
  assert.deepEqual(result.sharedZoneIds, []);
});

test('ignores daylight-less bins and returns the earliest fully shaded camera slot', () => {
  const input = scene([{ id: 'full-shade' }]);
  const values = comparison(input.zones, { 'full-shade': { baseline: 0.6, proposal: 1 } });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'full-shade', 8, { baselineShade: 1, proposalShade: 1 });
  setDaylight(timeline, 'full-shade', 8.5, { baselineShade: 1, proposalShade: 1 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  const moment = result.stories.leastProtected.groups[0].cameraMoment;
  assert.equal(moment.status, 'ready');
  assert.equal(moment.start, 8);
  assert.equal(moment.proposalShadeFraction, 1);
  assert.equal(moment.shadeFractionChange, 0);
  assert.equal(result.stories.leastProtected.allFullyShaded, true);
});

test('combines aligned quarter-hour timeline bins into a half-hour moment', () => {
  const input = scene([{ id: 'play' }]);
  const values = comparison(input.zones, { play: { baseline: 0.2, proposal: 0.8 } });
  const timeline = timelineFor(input, 15);
  setDaylight(timeline, 'play', 7, { baselineShade: 0.2, proposalShade: 0.8 });
  setDaylight(timeline, 'play', 7.25, { baselineShade: 0.2, proposalShade: 0.8 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  const moment = result.stories.greatestGain.groups[0].cameraMoment;
  assert.equal(moment.start, 7);
  assert.equal(moment.end, 7.5);
  assert.equal(moment.scheduledHours, 0.5);
  assert.ok(Math.abs(moment.shadeFractionChange - 0.6) < 1e-12);
});

test('keeps all fully shaded groups and does not invent improvement in unchanged shade', () => {
  const input = scene([{ id: 'rest' }, { id: 'play' }]);
  const values = comparison(input.zones, {
    rest: { baseline: 1, proposal: 1 },
    play: { baseline: 1, proposal: 1 }
  });
  const timeline = timelineFor(input);
  for (const zone of input.zones) setDaylight(timeline, zone.id, 9, { baselineShade: 1, proposalShade: 1 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  assert.equal(result.stories.greatestGain.reason, 'no-improvement');
  assert.equal(result.stories.leastProtected.allFullyShaded, true);
  assert.deepEqual(result.stories.leastProtected.groups.map((zone) => zone.id), ['rest', 'play']);
  assert.ok(result.stories.leastProtected.groups.every((zone) => zone.proposalExposureHours === 0));
});

test('uses an occupied daylight camera hour for a partially occupied half-hour', () => {
  const input = scene([{ id: 'partial', start: 12.4, end: 12.5 }]);
  const values = comparison(input.zones, { partial: { baseline: 0, proposal: 0.5 } });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'partial', 12, { baselineShade: 0, proposalShade: 0.5, scheduledHours: 0.1 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  const moment = result.stories.greatestGain.groups[0].cameraMoment;
  assert.equal(moment.start, 12);
  assert.equal(moment.end, 12.5);
  assert.equal(moment.midpoint, 12.25);
  assert.ok(moment.hour > 12.4 && moment.hour < 12.5);
  assert.equal(moment.hourLabel, '12:27');
  assert.equal(moment.occupiedStart, 12.4);
  assert.equal(moment.occupiedEnd, 12.5);
});

test('keeps the camera hour inside a daylight subslot and handles the final half-hour', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0, proposal: 0.4 } });
  const timeline = timelineFor(input, 15);
  setDaylight(timeline, 'rest', 7, { baselineShade: 0, proposalShade: 0.4 });
  let moment = deriveTwoShadeMoments(input, values, timeline).stories.greatestGain.groups[0].cameraMoment;
  assert.equal(moment.midpoint, 7.25);
  assert.equal(moment.hour, 7.125);
  assert.equal(moment.scheduledHours, 0.25);

  setDaylight(timeline, 'rest', 19.75, { baselineShade: 0, proposalShade: 0.8 });
  moment = deriveTwoShadeMoments(input, values, timeline).stories.greatestGain.groups[0].cameraMoment;
  assert.equal(moment.startLabel, '19:30');
  assert.equal(moment.endLabel, '20:00');
  assert.ok(moment.hour >= 19.75 && moment.hour < 20);
});

test('handles an empty scene and excludes zero-person and no-daylight groups from both roles', () => {
  const empty = scene([]);
  const result = deriveTwoShadeMoments(empty, comparison([], {}), timelineFor(empty));
  assert.equal(result.status, 'no-story');
  assert.equal(result.activeZoneCount, 0);

  const input = scene([{ id: 'active' }, { id: 'zero', people: 0 }, { id: 'night' }]);
  const values = comparison(input.zones, {
    active: { baseline: 0.2, proposal: 0.4 },
    zero: { baseline: 0, proposal: 1 },
    night: { baseline: 0, proposal: 0 }
  });
  for (const layout of ['baseline', 'proposal']) values[layout].zones[2] = metric('night', 0, 0);
  const timeline = timelineFor(input);
  setDaylight(timeline, 'active', 9, { baselineShade: 0.2, proposalShade: 0.4 });
  const activeResult = deriveTwoShadeMoments(input, values, timeline);
  assert.equal(activeResult.activeZoneCount, 1);
  assert.deepEqual(activeResult.sharedZoneIds, ['active']);
});

test('keeps the earliest slot within tolerance of the global extremum', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0, proposal: 0.4 } });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'rest', 8, { baselineShade: 0, proposalShade: 0.4 });
  setDaylight(timeline, 'rest', 8.5, { baselineShade: 0, proposalShade: 0.4 + 8e-10 });
  setDaylight(timeline, 'rest', 9, { baselineShade: 0, proposalShade: 0.4 + 16e-10 });

  const moment = deriveTwoShadeMoments(input, values, timeline).stories.greatestGain.groups[0].cameraMoment;
  assert.equal(moment.start, 8.5);
});

test('keeps a daily story while explicitly declining an unsupported camera witness', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0.2, proposal: 0.4 } });
  const timeline = timelineFor(input);
  const noDaylight = deriveTwoShadeMoments(input, values, timeline);
  assert.equal(noDaylight.stories.greatestGain.status, 'ready');
  assert.deepEqual(noDaylight.stories.greatestGain.groups[0].cameraMoment, {
    status: 'no-camera', reason: 'no-daylight-half-hour'
  });
  setDaylight(timeline, 'rest', 9, { baselineShade: 0.2, proposalShade: 0.1 });
  const noGain = deriveTwoShadeMoments(input, values, timeline);
  assert.deepEqual(noGain.stories.greatestGain.groups[0].cameraMoment, {
    status: 'no-camera', reason: 'no-positive-gain-half-hour'
  });
});

test('accepts real engine output, pairs reordered timeline zones, and never reads solar geometry', () => {
  const input = scene([{ id: 'rest', start: 12.17, end: 12.92 }, { id: 'empty', people: 0 }]);
  const values = comparePlans(input, { grid: false });
  const timeline = analyzeTimeline(input);
  timeline.zones.reverse();
  Object.defineProperty(input.site, 'latitude', {
    get() { throw new Error('the helper must not recompute the sun'); },
    configurable: true
  });
  try {
    const result = deriveTwoShadeMoments(input, values, timeline);
    assert.equal(result.activeZoneCount, 1);
    assert.equal(result.stories.greatestGain.reason, 'no-improvement');
    const group = result.stories.leastProtected.groups[0];
    assert.equal(group.id, 'rest');
    assert.equal(group.baselinePersonHours, values.baseline.zones[0].personHours);
    assert.ok(group.cameraMoment.hour >= input.zones[0].start);
    assert.ok(group.cameraMoment.hour < input.zones[0].end);
  } finally {
    Object.defineProperty(input.site, 'latitude', { value: 31.23, writable: true, configurable: true });
  }
});

test('returns no-camera when timeline bins cannot form exact half-hours', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0.2, proposal: 0.4 } });
  const timeline = timelineFor(input, 20);
  setDaylight(timeline, 'rest', 6, { baselineShade: 0.2, proposalShade: 0.4 });

  const result = deriveTwoShadeMoments(input, values, timeline);
  assert.deepEqual(result.stories.greatestGain.groups[0].cameraMoment, {
    status: 'no-camera', reason: 'timeline-does-not-align-to-half-hour'
  });
});

test('rejects malformed zone identities, dimensions, and timeline records', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0.2, proposal: 0.4 } });
  const timeline = timelineFor(input);

  assert.throws(() => deriveTwoShadeMoments(scene([{ id: 'rest' }, { id: 'rest' }]), values, timeline), /duplicates/);
  const badWidth = scene([{ id: 'rest' }]);
  badWidth.zones[0].width = 0;
  assert.throws(() => deriveTwoShadeMoments(badWidth, values, timeline), /width/);
  const missingZone = structuredClone(timeline);
  missingZone.zones[0].id = 'unknown';
  assert.throws(() => deriveTwoShadeMoments(input, values, missingZone), /unknown scene zone/);
  const shortSlots = structuredClone(timeline);
  shortSlots.zones[0].slots.pop();
  assert.throws(() => deriveTwoShadeMoments(input, values, shortSlots), /dimensions/);
  const badInterval = structuredClone(timeline);
  badInterval.slots[0].end = 6.25;
  assert.throws(() => deriveTwoShadeMoments(input, values, badInterval), /interval dimensions/);
  const duplicateComparison = structuredClone(values);
  duplicateComparison.proposal.zones.push(duplicateComparison.proposal.zones[0]);
  assert.throws(() => deriveTwoShadeMoments(input, duplicateComparison, timeline), /duplicates/);
  const sparseIntervals = structuredClone(timeline);
  delete sparseIntervals.slots[0];
  assert.throws(() => deriveTwoShadeMoments(input, values, sparseIntervals), /timeline\.slots\[0\]/);
  const sparseRecords = structuredClone(timeline);
  delete sparseRecords.zones[0].slots[0];
  assert.throws(() => deriveTwoShadeMoments(input, values, sparseRecords), /slots\[0\]/);
  const emptyId = scene([{ id: ' \t' }]);
  assert.throws(() => deriveTwoShadeMoments(emptyId, values, timeline), /id must be a non-empty string/);
  const duplicateTimeline = timelineFor(scene([{ id: 'rest' }, { id: 'other' }]));
  duplicateTimeline.zones[1].id = 'rest';
  assert.throws(() => deriveTwoShadeMoments(scene([{ id: 'rest' }, { id: 'other' }]), comparison([
    { id: 'rest', people: 2 }, { id: 'other', people: 2 }
  ], { rest: { baseline: 0.2, proposal: 0.4 }, other: { baseline: 0.2, proposal: 0.4 } }), duplicateTimeline), /duplicates/);
  const excessiveExposure = structuredClone(timeline);
  setDaylight(excessiveExposure, 'rest', 9, { baselineShade: 0, proposalShade: 0.5, scheduledHours: 1e-12 });
  excessiveExposure.zones[0].slots[6].baselineExposureHours = 1e-10;
  assert.throws(() => deriveTwoShadeMoments(input, values, excessiveExposure), /exceeds scheduledHours/);
});

test('does not mutate scene, comparison, or timeline inputs', () => {
  const input = scene([{ id: 'rest' }]);
  const values = comparison(input.zones, { rest: { baseline: 0.2, proposal: 0.5 } });
  const timeline = timelineFor(input);
  setDaylight(timeline, 'rest', 9, { baselineShade: 0.2, proposalShade: 0.5 });
  const original = structuredClone({ input, values, timeline });

  deriveTwoShadeMoments(input, values, timeline);
  assert.deepEqual({ input, values, timeline }, original);
});

test('one-sail fair and total priorities benefit different groups on the courtyard', () => {
  const source = cloneScene();
  const layouts = Object.fromEntries(['fair', 'total'].map(objective => {
    const result = optimizePlan(source, { count: 1, kind: 'sail', objective });
    const sceneForLayout = { ...source, objects: result.objects };
    const timeline = analyzeTimeline(sceneForLayout);
    return [objective, {
      result,
      stories: deriveTwoShadeMoments(sceneForLayout, result.comparison, timeline)
    }];
  }));

  assert.equal(layouts.fair.result.objects.filter(object => object.added).length, 1);
  assert.equal(layouts.total.result.objects.filter(object => object.added).length, 1);
  assert.deepEqual(layouts.fair.stories.stories.greatestGain.groups.map(group => group.id), ['older-rest']);
  assert.deepEqual(layouts.fair.stories.stories.leastProtected.groups.map(group => group.id), ['child-play']);
  assert.deepEqual(layouts.total.stories.stories.greatestGain.groups.map(group => group.id), ['child-play']);
  assert.deepEqual(layouts.total.stories.stories.leastProtected.groups.map(group => group.id), ['older-rest']);
  assert.ok(layouts.total.result.comparison.avoidedPersonHours > layouts.fair.result.comparison.avoidedPersonHours);
});
