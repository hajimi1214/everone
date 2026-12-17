import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRouteAtTime } from '../public/engine/route.mjs';
import { transmissionAt } from '../public/engine/geometry.mjs';
import { sunPosition } from '../public/engine/solar.mjs';
import { cloneScene } from '../public/presets.mjs';

function scene(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'route-test',
    title: '瞬时地面线段测试',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' },
    bounds: { width: 20, depth: 20 },
    objects: [],
    zones: [],
    ...overrides
  };
}

function route() {
  return { start: { x: 6, z: 10 }, end: { x: 14, z: 10 } };
}

function canopy(overrides = {}) {
  return {
    id: 'canopy', kind: 'sail', x: 10, z: 10,
    width: 18, depth: 18, height: 1, transmission: 0, added: true,
    ...overrides
  };
}

function building(overrides = {}) {
  return canopy({ kind: 'building', width: 2, depth: 2, added: false, ...overrides });
}

function closeTo(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

function throwsIssue(callback, code, path, raw) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, code);
    const found = error.issues.find((item) => item.path === path);
    assert.ok(found, `missing ${path} in ${error.message}`);
    assert.equal(typeof found.raw, 'string');
    assert.ok(error.message.includes(path));
    assert.ok(error.message.includes(found.raw));
    if (raw !== undefined) assert.equal(found.raw, raw);
    return true;
  });
}

function freezeInput(value) {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freezeInput);
    Object.freeze(value);
  }
  return value;
}

test('an unshaded line returns its full length and exactly the contracted fields', () => {
  const input = scene();
  const line = route();
  assert.deepEqual(compareRouteAtTime(input, line, 12), {
    status: 'ready',
    route: line,
    context: { site: input.site, hour: 12 },
    lengthMetres: 8,
    sampling: { method: 'midpoint', maxStepMetres: 0.5, stepMetres: 0.5, sampleCount: 16 },
    baseline: { equivalentSunlitMetres: 8, meanTransmission: 1, sunlitSegments: [{ fromMetres: 0, toMetres: 8, lengthMetres: 8 }], longestSunlitSegmentMetres: 8 },
    proposal: { equivalentSunlitMetres: 8, meanTransmission: 1, sunlitSegments: [{ fromMetres: 0, toMetres: 8, lengthMetres: 8 }], longestSunlitSegmentMetres: 8 },
    avoidedEquivalentSunlitMetres: 0,
    samples: Array.from({ length: 16 }, (_unused, index) => ({
      fromMetres: index / 2,
      toMetres: (index + 1) / 2,
      baselineTransmission: 1,
      proposalTransmission: 1
    }))
  });
});

test('an opaque canopy yields zero exposure, with fixed canopies included in both layouts', () => {
  for (const added of [false, true]) {
    const result = compareRouteAtTime(scene({ objects: [canopy({ added })] }), route(), 12);
    assert.deepEqual(result.proposal, { equivalentSunlitMetres: 0, meanTransmission: 0, sunlitSegments: [], longestSunlitSegmentMetres: 0 });
    assert.equal(result.baseline.equivalentSunlitMetres, added ? 8 : 0);
    assert.equal(result.avoidedEquivalentSunlitMetres, added ? 8 : 0);
    assert.ok(result.samples.every((sample) => sample.proposalTransmission === 0));
  }
});

test('25 percent canopy transmission produces equivalent metres rather than a binary sunlit length', () => {
  const result = compareRouteAtTime(scene({ objects: [canopy({ transmission: 0.25 })] }), route(), 12);
  assert.equal(result.baseline.equivalentSunlitMetres, 8);
  assert.deepEqual(result.proposal, { equivalentSunlitMetres: 2, meanTransmission: 0.25, sunlitSegments: [{ fromMetres: 0, toMetres: 8, lengthMetres: 8 }], longestSunlitSegmentMetres: 8 });
  assert.equal(result.avoidedEquivalentSunlitMetres, 6);
  assert.ok(result.samples.every((sample) => sample.proposalTransmission === 0.25));
});

test('overlapping tree and sail transmissions multiply in the proposal', () => {
  const result = compareRouteAtTime(scene({ objects: [
    canopy({ id: 'tree', kind: 'tree', transmission: 0.5, added: false }),
    canopy({ id: 'sail', transmission: 0.25 })
  ] }), route(), 12);
  assert.deepEqual(result.baseline, { equivalentSunlitMetres: 4, meanTransmission: 0.5, sunlitSegments: [{ fromMetres: 0, toMetres: 8, lengthMetres: 8 }], longestSunlitSegmentMetres: 8 });
  assert.deepEqual(result.proposal, { equivalentSunlitMetres: 1, meanTransmission: 0.125, sunlitSegments: [{ fromMetres: 0, toMetres: 8, lengthMetres: 8 }], longestSunlitSegmentMetres: 8 });
  assert.equal(result.avoidedEquivalentSunlitMetres, 3);
  assert.ok(result.samples.every((sample) => sample.baselineTransmission === 0.5
    && sample.proposalTransmission === 0.125));
});

test('strictly positive transmission preserves a segment while opaque samples split it', () => {
  const partial = compareRouteAtTime(scene({ objects: [canopy({ transmission: 1e-12 })] }), route(), 12);
  assert.equal(partial.proposal.longestSunlitSegmentMetres, 8);

  const broken = compareRouteAtTime(scene({ objects: [canopy({ width: 2 })] }), route(), 12);
  assert.deepEqual(broken.proposal.sunlitSegments, [
    { fromMetres: 0, toMetres: 3, lengthMetres: 3 },
    { fromMetres: 5, toMetres: 8, lengthMetres: 3 }
  ]);
  assert.equal(broken.baseline.longestSunlitSegmentMetres, 8);
  assert.equal(broken.proposal.longestSunlitSegmentMetres, 3);
});

test('reversing an asymmetric diagonal line preserves integrals and reverses its profile', () => {
  const input = scene({ objects: [
    canopy({ id: 'tree', kind: 'tree', x: 8, width: 6, depth: 8, transmission: 0.16, added: false }),
    canopy({ id: 'sail', x: 12, width: 5, depth: 6, transmission: 0.25 })
  ] });
  const line = { start: { x: 3, z: 7 }, end: { x: 17, z: 12.2 } };
  const forward = compareRouteAtTime(input, line, 12);
  const reverse = compareRouteAtTime(input, { start: line.end, end: line.start }, 12);
  assert.deepEqual(reverse.sampling, forward.sampling);
  assert.ok(forward.avoidedEquivalentSunlitMetres > 0);
  assert.ok(forward.proposal.equivalentSunlitMetres > 0);
  for (const layout of ['baseline', 'proposal']) {
    closeTo(reverse[layout].equivalentSunlitMetres, forward[layout].equivalentSunlitMetres);
    closeTo(reverse[layout].meanTransmission, forward[layout].meanTransmission);
  }
  closeTo(reverse.avoidedEquivalentSunlitMetres, forward.avoidedEquivalentSunlitMetres);
  assert.deepEqual(reverse.samples.map(({ baselineTransmission, proposalTransmission }) => (
    [baselineTransmission, proposalTransmission]
  )), forward.samples.toReversed().map(({ baselineTransmission, proposalTransmission }) => (
    [baselineTransmission, proposalTransmission]
  )));
});

test('the default courtyard with a standard sail matches transmissionAt at shared solar midpoints', () => {
  const input = cloneScene();
  input.objects.push({
    id: 'default-sail', kind: 'sail', x: 13, z: 17,
    width: 6, depth: 6, height: 3.5, transmission: 0, added: true
  });
  const line = { start: { x: 7, z: 17 }, end: { x: 36, z: 17 } };
  const result = compareRouteAtTime(input, line, 12);
  const sun = sunPosition(input.site, 12);
  const fixed = input.objects.filter((object) => !object.added);
  const expected = Array.from({ length: 58 }, (_unused, index) => {
    const x = line.start.x + (line.end.x - line.start.x) * (index + 0.5) / 58;
    return {
      fromMetres: index * 0.5,
      toMetres: (index + 1) * 0.5,
      baselineTransmission: transmissionAt(x, 17, fixed, sun),
      proposalTransmission: transmissionAt(x, 17, input.objects, sun)
    };
  });
  assert.deepEqual(result.samples, expected);
  closeTo(result.baseline.equivalentSunlitMetres,
    expected.reduce((sum, sample) => sum + sample.baselineTransmission, 0) * 0.5);
  closeTo(result.proposal.equivalentSunlitMetres,
    expected.reduce((sum, sample) => sum + sample.proposalTransmission, 0) * 0.5);
  assert.ok(result.avoidedEquivalentSunlitMetres > 0);
});

test('N is ceil(length / 0.5), with equal segments covering the complete line', () => {
  for (const length of [0.2, 0.5, 0.500001, 1.2, 7 / 3]) {
    const result = compareRouteAtTime(scene(), { start: { x: 0, z: 0 }, end: { x: length, z: 0 } }, 12);
    const count = Math.ceil(length / 0.5);
    assert.equal(result.sampling.sampleCount, count);
    assert.equal(result.samples.length, count);
    assert.equal(result.sampling.stepMetres, length / count);
    assert.ok(result.sampling.stepMetres <= 0.5);
    assert.equal(result.samples[0].fromMetres, 0);
    assert.equal(result.samples.at(-1).toMetres, length);
    assert.equal(result.proposal.equivalentSunlitMetres, length);
    for (const [index, sample] of result.samples.entries()) {
      closeTo(sample.toMetres - sample.fromMetres, length / count);
      if (index > 0) assert.equal(sample.fromMetres, result.samples[index - 1].toMetres);
    }
  }
});

test('closed site boundaries are allowed, while every endpoint axis is checked', () => {
  const result = compareRouteAtTime(scene(), { start: { x: 0, z: 0 }, end: { x: 20, z: 20 } }, 12);
  closeTo(result.lengthMetres, Math.hypot(20, 20));
  for (const endpoint of ['start', 'end']) {
    for (const axis of ['x', 'z']) {
      for (const value of [-1e-9, 20 + 1e-9]) {
        const line = route();
        line[endpoint][axis] = value;
        throwsIssue(() => compareRouteAtTime(scene(), line, 12), 'INVALID_INPUT', `route.${endpoint}.${axis}`);
      }
    }
  }
});

test('analytic intersection rejects crossing or interior lines for fixed and added buildings', () => {
  const lines = [
    { start: { x: 5, z: 10 }, end: { x: 15, z: 10 } },
    { start: { x: 10, z: 5 }, end: { x: 10, z: 15 } },
    { start: { x: 5, z: 5 }, end: { x: 15, z: 15 } },
    { start: { x: 9.2, z: 9.2 }, end: { x: 10.8, z: 10.8 } }
  ];
  for (const added of [false, true]) {
    for (const line of lines) {
      throwsIssue(() => compareRouteAtTime(scene({ objects: [building({ added })] }), line, 12),
        'ROUTE_INTERSECTS_BUILDING', 'scene.objects[0]');
    }
  }
});

test('building edge, corner and endpoint tangencies are rejected in both directions', () => {
  const input = scene({ objects: [building()] });
  const lines = [
    { start: { x: 5, z: 9 }, end: { x: 15, z: 9 } },
    { start: { x: 5, z: 13 }, end: { x: 13, z: 5 } },
    { start: { x: 5, z: 10 }, end: { x: 9, z: 10 } }
  ];
  for (const line of lines) {
    for (const direction of [line, { start: line.end, end: line.start }]) {
      throwsIssue(() => compareRouteAtTime(input, direction, 12), 'ROUTE_INTERSECTS_BUILDING', 'route');
    }
  }
});

test('near misses remain valid instead of expanding the building footprint', () => {
  const input = scene({ objects: [building()] });
  const lines = [
    { start: { x: 5, z: 9 - 1e-7 }, end: { x: 15, z: 9 - 1e-7 } },
    { start: { x: 5, z: 13 - 1e-7 }, end: { x: 13 - 1e-7, z: 5 } },
    { start: { x: 5, z: 10 }, end: { x: 9 - 1e-7, z: 10 } }
  ];
  for (const line of lines) assert.equal(compareRouteAtTime(input, line, 12).status, 'ready');
});

test('a narrow building between all midpoint samples is still rejected', () => {
  const input = scene({ objects: [building({ x: 0.5, width: 0.02, depth: 0.02, height: 0.01 })] });
  const line = { start: { x: 0, z: 10 }, end: { x: 2, z: 10 } };
  const sun = sunPosition(input.site, 12);
  for (const x of [0.25, 0.75, 1.25, 1.75]) {
    assert.equal(transmissionAt(x, 10, input.objects, sun), 1);
  }
  throwsIssue(() => compareRouteAtTime(input, line, 12), 'ROUTE_INTERSECTS_BUILDING', 'scene.objects[0]');
});

test('a line outside a building footprint can still receive its opaque shadow', () => {
  const input = scene({
    site: { ...scene().site, latitude: 40 },
    objects: [building({ z: 12, width: 4, height: 8 })]
  });
  const result = compareRouteAtTime(input, { start: { x: 9, z: 8 }, end: { x: 11, z: 8 } }, 12);
  assert.deepEqual(result.baseline, { equivalentSunlitMetres: 0, meanTransmission: 0, sunlitSegments: [], longestSunlitSegmentMetres: 0 });
  assert.deepEqual(result.proposal, result.baseline);
});

test('no sun yields null transmissions and step size, zero lengths, and an empty profile', () => {
  const cases = [
    { input: scene(), hour: 0 },
    { input: scene({ objects: [canopy()] }), hour: 24 },
    { input: scene({ site: { ...scene().site, latitude: 89, date: '2026-12-21' } }), hour: 12 }
  ];
  for (const { input, hour } of cases) {
    assert.deepEqual(compareRouteAtTime(input, route(), hour), {
      status: 'no-sun',
      route: route(),
      context: { site: input.site, hour },
      lengthMetres: 8,
      sampling: { method: 'midpoint', maxStepMetres: 0.5, stepMetres: null, sampleCount: 0 },
      baseline: { equivalentSunlitMetres: 0, meanTransmission: null, sunlitSegments: null, longestSunlitSegmentMetres: null },
      proposal: { equivalentSunlitMetres: 0, meanTransmission: null, sunlitSegments: null, longestSunlitSegmentMetres: null },
      avoidedEquivalentSunlitMetres: 0,
      samples: []
    });
  }
});

test('malformed routes and endpoints produce structured input errors', () => {
  for (const value of [undefined, null, [], 1, 'line']) {
    throwsIssue(() => compareRouteAtTime(scene(), value, 12), 'INVALID_INPUT', 'route');
  }
  for (const endpoint of ['start', 'end']) {
    for (const value of [undefined, null, [], 1, 'point']) {
      const line = route();
      line[endpoint] = value;
      throwsIssue(() => compareRouteAtTime(scene(), line, 12), 'INVALID_INPUT', `route.${endpoint}`);
    }
    for (const axis of ['x', 'z']) {
      for (const value of [undefined, null, NaN, Infinity, -Infinity, '10', '\u200b10']) {
        const line = route();
        line[endpoint][axis] = value;
        throwsIssue(() => compareRouteAtTime(scene(), line, 12), 'INVALID_INPUT', `route.${endpoint}.${axis}`);
      }
    }
  }
});

test('local civil hour must be a finite number in the inclusive 0 to 24 range', () => {
  for (const hour of [undefined, null, NaN, Infinity, -Infinity, -0.001, 24.001, '12', '\u200b12']) {
    throwsIssue(() => compareRouteAtTime(scene(), route(), hour), 'INVALID_INPUT', 'hour');
  }
  assert.equal(compareRouteAtTime(scene(), route(), 12.345).context.hour, 12.345);
});

test('the complete scene is validated, including objects and zones unrelated to the line', () => {
  const base = scene({
    objects: [canopy()],
    zones: [{
      id: 'rest', label: '休憩', color: '#dd8352', x: 2, z: 2,
      width: 2, depth: 2, people: 4, start: 12, end: 13
    }]
  });
  const cases = [
    ['scene.schemaVersion', (input) => { input.schemaVersion = 2; }],
    ['scene.id', (input) => { input.id = '\u200b'; }],
    ['scene.site.date', (input) => { input.site.date = '2026-02-30'; }],
    ['scene.site.latitude', (input) => { input.site.latitude = NaN; }],
    ['scene.site.longitude', (input) => { input.site.longitude = 181; }],
    ['scene.site.utcOffset', (input) => { input.site.utcOffset = 15; }],
    ['scene.bounds.width', (input) => { input.bounds.width = 0; }],
    ['scene.objects', (input) => { input.objects = null; }],
    ['scene.objects[0].kind', (input) => { input.objects[0].kind = 'roof'; }],
    ['scene.objects[0].height', (input) => { input.objects[0].height = 0; }],
    ['scene.objects[0].transmission', (input) => { input.objects[0].transmission = 1.1; }],
    ['scene.objects[0].added', (input) => { input.objects[0].added = 1; }],
    ['scene.objects[0]', (input) => { input.objects[0].x = 0; }],
    ['scene.zones', (input) => { input.zones = null; }],
    ['scene.zones[0].id', (input) => { input.zones[0].id = input.objects[0].id; }],
    ['scene.zones[0].people', (input) => { input.zones[0].people = -1; }],
    ['scene.zones[0].end', (input) => { input.zones[0].end = 12; }],
    ['scene.zones[0]', (input) => { input.objects[0] = building({ x: 2, z: 2 }); }]
  ];
  for (const [path, change] of cases) {
    const input = structuredClone(base);
    change(input);
    throwsIssue(() => compareRouteAtTime(input, route(), 12), 'INVALID_INPUT', path);
  }
  for (const input of [undefined, null, []]) {
    throwsIssue(() => compareRouteAtTime(input, route(), 12), 'INVALID_INPUT', 'scene');
  }
});

test('preflight aggregates scene, endpoint and hour errors with visible raw characters', () => {
  const input = scene({ site: { ...scene().site, date: '2026-03-20\u00a0' } });
  const line = { start: { x: '\u200b6', z: 10 }, end: { x: 14, z: 10 } };
  assert.throws(() => compareRouteAtTime(input, line, '\u206012'), (error) => {
    assert.equal(error.code, 'INVALID_INPUT');
    assert.deepEqual(error.issues.map(({ path, raw }) => ({ path, raw })), [
      { path: 'scene.site.date', raw: '"2026-03-20\\u00a0"' },
      { path: 'route.start.x', raw: '"\\u200b6"' },
      { path: 'hour', raw: '"\\u206012"' }
    ]);
    assert.doesNotMatch(error.message, /[\u00a0\u200b\u2060]/u);
    return true;
  });
  throwsIssue(() => compareRouteAtTime(scene(), { ...route(), end: { x: NaN, z: 10 } }, 12),
    'INVALID_INPUT', 'route.end.x', '"NaN"');
});

test('length must strictly exceed 1e-6 metres', () => {
  for (const length of [0, 1e-7, 1e-6]) {
    const line = { start: { x: 0, z: 0 }, end: { x: length, z: 0 } };
    throwsIssue(() => compareRouteAtTime(scene(), line, 12), 'ROUTE_TOO_SHORT', 'route');
  }
  const result = compareRouteAtTime(scene(), { start: { x: 0, z: 0 }, end: { x: 1.000001e-6, z: 0 } }, 12);
  assert.equal(result.sampling.sampleCount, 1);
  assert.equal(result.proposal.equivalentSunlitMetres, result.lengthMetres);
});

test('the 2048-segment budget accepts its boundary and never silently coarsens', () => {
  const input = scene({ bounds: { width: 1025, depth: 20 } });
  const line = { start: { x: 0, z: 0 }, end: { x: 1024, z: 0 } };
  const result = compareRouteAtTime(input, line, 12);
  assert.equal(result.samples.length, 2048);
  assert.equal(result.sampling.stepMetres, 0.5);
  for (const hour of [0, 12]) {
    throwsIssue(() => compareRouteAtTime(input, { ...line, end: { x: 1024.000001, z: 0 } }, hour),
      'ROUTE_BUDGET_EXCEEDED', 'route');
  }
  const huge = scene({ bounds: { width: Number.MAX_VALUE, depth: Number.MAX_VALUE } });
  throwsIssue(() => compareRouteAtTime(huge, {
    start: { x: 0, z: 0 }, end: { x: Number.MAX_VALUE, z: Number.MAX_VALUE }
  }, 12), 'ROUTE_BUDGET_EXCEEDED', 'route');
});

test('the 250000-check budget counts fixed objects twice and added objects once', () => {
  const input = scene({
    bounds: { width: 1000, depth: 20 },
    objects: Array.from({ length: 63 }, (_unused, index) => canopy({
      id: `canopy-${index}`, x: 500, width: 1, depth: 1,
      transmission: 1, added: index === 62
    }))
  });
  const line = { start: { x: 0, z: 0 }, end: { x: 1000, z: 0 } };
  const result = compareRouteAtTime(input, line, 12);
  assert.equal(result.sampling.sampleCount, 2000);
  assert.equal(result.baseline.equivalentSunlitMetres, 1000);
  assert.equal(result.proposal.equivalentSunlitMetres, 1000);
  const tooManyFixed = structuredClone(input);
  tooManyFixed.objects.at(-1).added = false;
  const tooManyAdded = structuredClone(input);
  tooManyAdded.objects.push(canopy({ id: 'extra', x: 500, width: 1, depth: 1, transmission: 1 }));
  for (const excessive of [tooManyFixed, tooManyAdded]) {
    for (const hour of [0, 12]) {
      throwsIssue(() => compareRouteAtTime(excessive, line, hour),
        'ROUTE_BUDGET_EXCEEDED', 'scene.objects.length', String(excessive.objects.length));
    }
  }
});

test('nighttime still validates the full scene, line length and analytic building collisions', () => {
  throwsIssue(() => compareRouteAtTime(scene({ schemaVersion: 2 }), route(), 0), 'INVALID_INPUT', 'scene.schemaVersion');
  throwsIssue(() => compareRouteAtTime(scene(), { start: { x: 0, z: 0 }, end: { x: 0, z: 0 } }, 0),
    'ROUTE_TOO_SHORT', 'route');
  throwsIssue(() => compareRouteAtTime(scene({ objects: [building({ added: true })] }), route(), 0),
    'ROUTE_INTERSECTS_BUILDING', 'scene.objects[0]');
});

test('frozen inputs remain unchanged and returned snapshots share no caller or prior-result references', () => {
  const input = freezeInput(scene({ objects: [canopy({ transmission: 0.25 })] }));
  const line = freezeInput(route());
  const originalScene = structuredClone(input);
  const originalRoute = structuredClone(line);
  for (const hour of [0, 12]) {
    const result = compareRouteAtTime(input, line, hour);
    const independent = compareRouteAtTime(input, line, hour);
    const expected = structuredClone(independent);
    assert.notStrictEqual(result.route, line);
    assert.notStrictEqual(result.route.start, line.start);
    assert.notStrictEqual(result.route.end, line.end);
    assert.notStrictEqual(result.context.site, input.site);
    result.route.start.x = 0;
    result.route.end.z = 0;
    result.context.site.date = '2027-01-01';
    result.sampling.sampleCount = 123;
    result.baseline.meanTransmission = 123;
    if (result.samples.length) result.samples[0].proposalTransmission = 123;
    result.samples.push({});
    assert.deepEqual(independent, expected);
    assert.deepEqual(input, originalScene);
    assert.deepEqual(line, originalRoute);
  }
});

test('failed validation, intersection and budget checks leave caller data intact', () => {
  const cases = [
    [scene({ schemaVersion: 2 }), route(), 12],
    [scene(), { start: { x: '\u200b6', z: 10 }, end: { x: 14, z: 10 } }, 12],
    [scene(), route(), NaN],
    [scene(), { start: { x: 0, z: 0 }, end: { x: 0, z: 0 } }, 12],
    [scene({ objects: [building()] }), route(), 12],
    [scene({ bounds: { width: 1025, depth: 20 } }), { start: { x: 0, z: 0 }, end: { x: 1025, z: 0 } }, 12]
  ];
  for (const [input, line, hour] of cases) {
    const originalScene = structuredClone(input);
    const originalRoute = structuredClone(line);
    freezeInput(input);
    freezeInput(line);
    assert.throws(() => compareRouteAtTime(input, line, hour));
    assert.deepEqual(input, originalScene);
    assert.deepEqual(line, originalRoute);
  }
});
