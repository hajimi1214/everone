import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createField, matchChargeContinuations, measureField, relaxationCertificate, splitPeriodicSegment,
  stepField, unwrapPeriodicStep
} from '../public/phaseknots/engine.mjs';

function independentWinding(field) {
  const { columns, rows, phases } = field;
  assert.ok(Number.isInteger(columns) && columns > 0);
  assert.ok(Number.isInteger(rows) && rows > 0);
  assert.ok(phases instanceof Float64Array);
  assert.equal(phases.length, columns * rows);
  assert.ok(Array.from(phases).every(Number.isFinite));
  const charges = new Int8Array(columns * rows);
  const angleDifference = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const right = (x + 1) % columns;
      const down = (y + 1) % rows;
      const p00 = phases[y * columns + x];
      const p10 = phases[y * columns + right];
      const p11 = phases[down * columns + right];
      const p01 = phases[down * columns + x];
      const loop = angleDifference(p00, p10) + angleDifference(p10, p11)
        + angleDifference(p11, p01) + angleDifference(p01, p00);
      const winding = Math.round(loop / (2 * Math.PI));
      assert.ok(Math.abs(loop - winding * 2 * Math.PI) < 1e-9, `plaquette (${x}, ${y}) is not an integer winding`);
      assert.ok(winding >= -1 && winding <= 1);
      charges[y * columns + x] = winding;
    }
  }
  return charges;
}

function independentEdgeTension(field) {
  let tension = 0;
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const index = y * field.columns + x;
      const right = y * field.columns + (x + 1) % field.columns;
      const down = ((y + 1) % field.rows) * field.columns + x;
      tension += 1 - Math.cos(field.phases[right] - field.phases[index]);
      tension += 1 - Math.cos(field.phases[down] - field.phases[index]);
    }
  }
  return tension / (2 * field.phases.length);
}

function independentGradientNormSquared(field) {
  let normSquared = 0;
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const index = y * field.columns + x;
      const phase = field.phases[index];
      const left = y * field.columns + (x + field.columns - 1) % field.columns;
      const right = y * field.columns + (x + 1) % field.columns;
      const top = ((y + field.rows - 1) % field.rows) * field.columns + x;
      const bottom = ((y + 1) % field.rows) * field.columns + x;
      const gradient = Math.sin(phase - field.phases[left]) + Math.sin(phase - field.phases[right])
        + Math.sin(phase - field.phases[top]) + Math.sin(phase - field.phases[bottom]);
      normSquared += gradient * gradient;
    }
  }
  return normSquared;
}

function independentStepReference(field) {
  const gradients = new Float64Array(field.phases.length);
  const displacements = new Float64Array(field.phases.length);
  let gradientNormSquared = 0;
  let gradientDotDisplacement = 0;
  let stepDisplacementNormSquared = 0;
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const index = y * field.columns + x;
      const phase = field.phases[index];
      const left = y * field.columns + (x + field.columns - 1) % field.columns;
      const right = y * field.columns + (x + 1) % field.columns;
      const top = ((y + field.rows - 1) % field.rows) * field.columns + x;
      const bottom = ((y + 1) % field.rows) * field.columns + x;
      const gradient = Math.sin(phase - field.phases[left]) + Math.sin(phase - field.phases[right])
        + Math.sin(phase - field.phases[top]) + Math.sin(phase - field.phases[bottom]);
      const displacement = 0.025 * (field.frequencies[index] - field.coupling * gradient / 4);
      gradients[index] = gradient;
      displacements[index] = displacement;
      gradientNormSquared += gradient * gradient;
      gradientDotDisplacement += gradient * displacement;
      stepDisplacementNormSquared += displacement * displacement;
    }
  }
  const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  let minimumBranchSafety = Infinity;
  let windingStableForNextStep = true;
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const index = y * field.columns + x;
      const right = y * field.columns + (x + 1) % field.columns;
      const down = ((y + 1) % field.rows) * field.columns + x;
      for (const neighbour of [right, down]) {
        const phaseDifference = wrap(field.phases[neighbour] - field.phases[index]);
        const relativeStep = displacements[neighbour] - displacements[index];
        const margin = Math.PI - Math.abs(phaseDifference) - Math.abs(relativeStep);
        const tolerance = 64 * Number.EPSILON
          * (Math.PI + Math.abs(phaseDifference) + Math.abs(relativeStep));
        minimumBranchSafety = Math.min(minimumBranchSafety, margin);
        if (!(margin > tolerance)) windingStableForNextStep = false;
      }
    }
  }
  return {
    gradients, displacements, gradientNormSquared, gradientDotDisplacement, stepDisplacementNormSquared,
    guaranteedEdgeTensionDecrease: -(gradientDotDisplacement + 4 * stepDisplacementNormSquared)
      / (2 * field.phases.length),
    minimumBranchSafety, windingStableForNextStep
  };
}

function assertMatchesIndependentMeasurement(field) {
  const expectedCharges = independentWinding(field);
  const result = measureField(field);
  assert.ok(result.charges instanceof Int8Array);
  assert.deepEqual(Array.from(result.charges), Array.from(expectedCharges));
  assert.equal(result.totalCharge, expectedCharges.reduce((sum, charge) => sum + charge, 0));
  assert.equal(result.totalCharge, 0);
  assert.equal(result.positive, expectedCharges.filter(charge => charge > 0).length);
  assert.equal(result.negative, expectedCharges.filter(charge => charge < 0).length);
  let localCoherence = 0;
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const left = y * field.columns + (x + field.columns - 1) % field.columns;
      const right = y * field.columns + (x + 1) % field.columns;
      const top = ((y + field.rows - 1) % field.rows) * field.columns + x;
      const bottom = ((y + 1) % field.rows) * field.columns + x;
      const neighbours = [left, right, top, bottom];
      const real = neighbours.reduce((sum, index) => sum + Math.cos(field.phases[index]), 0);
      const imaginary = neighbours.reduce((sum, index) => sum + Math.sin(field.phases[index]), 0);
      localCoherence += Math.hypot(real, imaginary) / 4;
    }
  }
  const expectedCoherence = localCoherence / field.phases.length;
  assert.ok(Number.isFinite(result.coherence));
  assert.ok(result.coherence >= 0 && result.coherence <= 1);
  assert.ok(Math.abs(result.coherence - expectedCoherence) < 1e-12);
  const expectedEdgeTension = independentEdgeTension(field);
  assert.ok(Number.isFinite(result.edgeTension));
  assert.ok(result.edgeTension >= 0 && result.edgeTension <= 2);
  assert.ok(Math.abs(result.edgeTension - expectedEdgeTension) < 1e-12);
  const expectedGradientNormSquared = independentGradientNormSquared(field);
  assert.ok(Number.isFinite(result.gradientNormSquared));
  assert.ok(result.gradientNormSquared >= 0);
  assert.ok(Math.abs(result.gradientNormSquared - expectedGradientNormSquared) < 1e-12);
  return result;
}

test('independently recomputed plaquette windings sum to exactly zero before and after parameterized evolution', () => {
  const configurations = [
    { columns: 18, rows: 14, coupling: 0, disorder: 0, seed: 17 },
    { columns: 18, rows: 14, coupling: 0.8, disorder: 0.18, seed: 137 },
    { columns: 18, rows: 14, coupling: 1.6, disorder: 0.4, seed: 29 }
  ];
  for (const configuration of configurations) {
    const field = createField(configuration);
    assert.equal(assertMatchesIndependentMeasurement(field).totalCharge, 0);
    assert.strictEqual(stepField(field, 90), field);
    assert.equal(assertMatchesIndependentMeasurement(field).totalCharge, 0);
  }
  const parameterChanged = createField(configurations[1]);
  parameterChanged.coupling = 1.3;
  assert.equal(assertMatchesIndependentMeasurement(parameterChanged).totalCharge, 0);
  stepField(parameterChanged, 25);
  assert.equal(assertMatchesIndependentMeasurement(parameterChanged).totalCharge, 0);
});

test('the deterministic default has both charge signs and each reported winding matches its phase loop', () => {
  const field = createField();
  const result = assertMatchesIndependentMeasurement(field);
  assert.ok(result.positive >= 1);
  assert.ok(result.negative >= 1);
});

test('hundreds of updates leave every phase finite and the torus charge conserved', () => {
  const field = createField({ columns: 36, rows: 24, coupling: 0.8, disorder: 0.18, seed: 137 });
  for (let chunk = 0; chunk < 3; chunk += 1) stepField(field, 200);
  assert.ok(Array.from(field.phases).every(Number.isFinite));
  assert.equal(assertMatchesIndependentMeasurement(field).totalCharge, 0);
});

test('the specified zero-disorder 100-step run lowers edge tension and preserves zero winding', () => {
  const field = createField({ coupling: 0.8, disorder: 0, seed: 137 });
  const initial = assertMatchesIndependentMeasurement(field);
  stepField(field, 100);
  const evolved = assertMatchesIndependentMeasurement(field);
  assert.equal(initial.totalCharge, 0);
  assert.equal(evolved.totalCharge, 0);
  assert.ok(evolved.edgeTension < initial.edgeTension,
    `specified run should decrease edge tension: ${initial.edgeTension} -> ${evolved.edgeTension}`);
});

test('generalized certificates match independent gradient and displacement calculations and bound each selected step', () => {
  const configurations = [
    ...[0, 0.1, 0.8, 2.4].map(coupling => ({ coupling, disorder: 0, seed: 137 })),
    { coupling: 0.8, disorder: 0.18, seed: 137 },
    { coupling: 2.4, disorder: 1.2, seed: 137 },
    { coupling: 0.8, disorder: 0, seed: 137, smooth: true },
    { coupling: 0.8, disorder: 0, seed: 137, changedFrequency: true }
  ];
  let sawNegativeBoundWithActualDecrease = false;
  let sawStableNextStep = false;
  for (const configuration of configurations) {
    const { coupling } = configuration;
    const field = createField({ columns: 18, rows: 14, ...configuration });
    if (configuration.smooth) {
      for (let y = 0; y < field.rows; y += 1) {
        for (let x = 0; x < field.columns; x += 1) {
          field.phases[y * field.columns + x] = 0.12 * Math.sin(2 * Math.PI * x / field.columns)
            + 0.08 * Math.cos(2 * Math.PI * y / field.rows);
        }
      }
    }
    if (configuration.changedFrequency) field.frequencies[37] = 0.125;
    const before = assertMatchesIndependentMeasurement(field);
    const expected = independentStepReference(field);
    const certificate = relaxationCertificate(field);
    const stepSize = 0.025 * coupling / 4;
    assert.equal(certificate.applicable, true);
    assert.equal(certificate.stepSize, stepSize);
    assert.ok(Math.abs(certificate.gradientNormSquared - expected.gradientNormSquared) < 1e-12);
    assert.ok(Math.abs(certificate.stepDisplacementNormSquared - expected.stepDisplacementNormSquared) < 1e-14);
    assert.ok(Math.abs(certificate.guaranteedEdgeTensionDecrease - expected.guaranteedEdgeTensionDecrease) < 1e-14);
    assert.ok(Math.abs(before.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
    assert.ok(Math.abs(certificate.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
    assert.equal(before.windingStableForNextStep, expected.windingStableForNextStep);
    assert.equal(certificate.windingStableForNextStep, expected.windingStableForNextStep);
    if (expected.windingStableForNextStep) sawStableNextStep = true;
    const beforePhases = Array.from(field.phases);
    stepField(field);
    const after = assertMatchesIndependentMeasurement(field);
    for (let index = 0; index < field.phases.length; index += 1) {
      assert.ok(Math.abs(field.phases[index] - beforePhases[index] - expected.displacements[index]) < 1e-12);
    }
    if (expected.windingStableForNextStep) {
      assert.deepEqual(Array.from(after.charges), Array.from(before.charges),
        `certified positive branch margin must preserve every plaquette charge (${JSON.stringify(configuration)})`);
    }
    const actualDecrease = before.edgeTension - after.edgeTension;
    if (certificate.guaranteedEdgeTensionDecrease < 0 && actualDecrease > 0) {
      sawNegativeBoundWithActualDecrease = true;
    }
    const tolerance = 1e-12 * Math.max(1, Math.abs(before.edgeTension), Math.abs(after.edgeTension));
    assert.ok(actualDecrease + tolerance >= certificate.guaranteedEdgeTensionDecrease,
      `K=${coupling}, disorder=${configuration.disorder}: actual ${actualDecrease} is below certificate ${certificate.guaranteedEdgeTensionDecrease}`);
  }
  assert.equal(sawNegativeBoundWithActualDecrease, true);
  assert.equal(sawStableNextStep, true);
});

test('generalized certificate is disabled only for a non-finite phase or frequency state', () => {
  const invalidPhases = createField({ columns: 18, rows: 14, seed: 137 });
  invalidPhases.phases[0] = NaN;
  const phaseCertificate = relaxationCertificate(invalidPhases);
  assert.equal(phaseCertificate.applicable, false);
  assert.equal(phaseCertificate.gradientNormSquared, null);
  assert.equal(phaseCertificate.stepDisplacementNormSquared, null);
  assert.equal(phaseCertificate.guaranteedEdgeTensionDecrease, null);
  assert.equal(phaseCertificate.minimumBranchSafety, null);
  assert.equal(phaseCertificate.windingStableForNextStep, false);

  const invalidFrequencies = createField({ columns: 18, rows: 14, seed: 137 });
  invalidFrequencies.frequencies[0] = NaN;
  const frequencyCertificate = relaxationCertificate(invalidFrequencies);
  assert.equal(frequencyCertificate.applicable, false);
  assert.equal(frequencyCertificate.gradientNormSquared, null);
  assert.equal(frequencyCertificate.stepDisplacementNormSquared, null);
  assert.equal(frequencyCertificate.guaranteedEdgeTensionDecrease, null);
  assert.equal(frequencyCertificate.minimumBranchSafety, null);
  assert.equal(frequencyCertificate.windingStableForNextStep, false);
});

test('an exact opposite-phase bond has zero branch margin and does not claim charge change', () => {
  const field = createField({ columns: 18, rows: 14, coupling: 0, disorder: 0, seed: 137 });
  field.phases.fill(0);
  field.phases[1] = Math.PI;
  const expected = independentStepReference(field);
  const measured = measureField(field);
  const certificate = relaxationCertificate(field);
  assert.ok(expected.minimumBranchSafety <= 0);
  assert.ok(Math.abs(measured.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
  assert.ok(Math.abs(certificate.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
  assert.equal(measured.windingStableForNextStep, false);
  assert.equal(certificate.windingStableForNextStep, false);
});

test('a positive near-cut margin below the roundoff threshold does not certify winding stability', () => {
  const field = createField({ columns: 18, rows: 14, coupling: 0, disorder: 0, seed: 137 });
  field.phases.fill(0);
  field.phases[1] = Math.PI - 1e-14;
  const initialCharges = independentWinding(field);
  assert.equal(initialCharges.reduce((sum, charge) => sum + charge, 0), 0);
  const expected = independentStepReference(field);
  const measured = measureField(field);
  const certificate = relaxationCertificate(field);
  const tolerance = 64 * Number.EPSILON
    * (Math.PI + Math.abs(Math.PI - 1e-14) + 0);
  assert.ok(expected.minimumBranchSafety > 0);
  assert.ok(expected.minimumBranchSafety < tolerance);
  assert.ok(Math.abs(measured.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
  assert.ok(Math.abs(certificate.minimumBranchSafety - expected.minimumBranchSafety) < 1e-12);
  assert.equal(measured.windingStableForNextStep, false);
  assert.equal(certificate.windingStableForNextStep, false);
});

test('zero-frequency coupling steps preserve frequencies and independent sibling fields', () => {
  const first = createField({ columns: 20, rows: 16, coupling: 0.7, disorder: 0, seed: 7 });
  const sibling = createField({ columns: 20, rows: 16, coupling: 0.7, disorder: 0, seed: 8 });
  const firstFrequencies = Array.from(first.frequencies);
  const siblingPhases = Array.from(sibling.phases);
  const siblingFrequencies = Array.from(sibling.frequencies);
  assert.ok(Array.from(first.frequencies).every(frequency => frequency === 0));
  assert.notStrictEqual(first.phases, sibling.phases);
  assert.notStrictEqual(first.frequencies, sibling.frequencies);
  assert.strictEqual(stepField(first, 80), first);
  assert.deepEqual(Array.from(first.frequencies), firstFrequencies);
  assert.deepEqual(Array.from(sibling.phases), siblingPhases);
  assert.deepEqual(Array.from(sibling.frequencies), siblingFrequencies);
});

test('malformed dimensions, parameters, seeds and evolution step counts are rejected', () => {
  for (const configuration of [
    { columns: 0 }, { rows: -1 }, { columns: 5.5 }, { rows: NaN },
    { columns: Infinity }, { rows: '48' }, { coupling: NaN },
    { coupling: '0.8' }, { disorder: Infinity }, { disorder: '0.18' },
    { seed: '137' }, { seed: NaN }, { seed: Infinity }
  ]) assert.throws(() => createField(configuration));
  const field = createField({ columns: 12, rows: 10 });
  for (const steps of [-1, 1.5, NaN, Infinity, '4', null]) {
    assert.throws(() => stepField(field, steps));
  }
});

test('same-sign vortices continue across a periodic edge using shortest torus distance', () => {
  const result = matchChargeContinuations(
    [{ x: 0, y: 4, charge: 1 }],
    [{ x: 9, y: 4, charge: 1 }],
    { columns: 10, rows: 8, maxDistance: 1 }
  );
  assert.deepEqual(result, {
    matches: [{ previousIndex: 0, currentIndex: 0, distance: 1 }],
    lost: [], born: [], ambiguousPrevious: [], ambiguousCurrent: []
  });
});

test('opposite-sign vortices at the same place are an unmatched loss and birth', () => {
  const result = matchChargeContinuations(
    [{ x: 4, y: 3, charge: 1 }],
    [{ x: 4, y: 3, charge: -1 }],
    { columns: 12, rows: 8, maxDistance: 2.5 }
  );
  assert.deepEqual(result, {
    matches: [], lost: [0], born: [0], ambiguousPrevious: [], ambiguousCurrent: []
  });
});

test('non-unique candidate edges are abstained from while mutual unique pairs still continue', () => {
  const result = matchChargeContinuations(
    [
      { x: 1, y: 3, charge: 1 },
      { x: 3, y: 3, charge: 1 },
      { x: 8, y: 6, charge: -1 }
    ],
    [
      { x: 2, y: 3, charge: 1 },
      { x: 9, y: 6, charge: -1 }
    ],
    { columns: 12, rows: 8, maxDistance: 1.1 }
  );
  assert.deepEqual(result, {
    matches: [{ previousIndex: 2, currentIndex: 1, distance: 1 }],
    lost: [], born: [], ambiguousPrevious: [0, 1], ambiguousCurrent: [0]
  });
});

test('periodic unwrap advances one step across either seam and keeps ordinary motion unchanged', () => {
  assert.equal(unwrapPeriodicStep(79, 79, 0, 80), 80);
  assert.equal(unwrapPeriodicStep(0, 0, 79, 80), -1);
  assert.equal(unwrapPeriodicStep(19, 19, 22, 80), 22);
});

test('periodic unwrap rejects invalid periods and non-finite coordinates', () => {
  for (const period of [0, -80, NaN, Infinity, -Infinity]) {
    assert.throws(() => unwrapPeriodicStep(0, 0, 1, period));
  }
  for (const [unwrapped, previous, current] of [
    [NaN, 0, 1], [Infinity, 0, 1], [0, NaN, 1], [0, 0, Infinity]
  ]) assert.throws(() => unwrapPeriodicStep(unwrapped, previous, current, 80));
});

test('periodic edge crossings are drawn as paired screen-edge fragments', () => {
  assert.deepEqual(splitPeriodicSegment({ x: 79.5, y: 4.5 }, { x: 80.5, y: 4.5 }, 80, 20), [
    { from: { x: 79.5, y: 4.5 }, to: { x: 80, y: 4.5 } },
    { from: { x: 0, y: 4.5 }, to: { x: 0.5, y: 4.5 } }
  ]);
  assert.deepEqual(splitPeriodicSegment({ x: 79.5, y: 19.5 }, { x: 80.5, y: 20.5 }, 80, 20), [
    { from: { x: 79.5, y: 19.5 }, to: { x: 80, y: 20 } },
    { from: { x: 0, y: 0 }, to: { x: 0.5, y: 0.5 } }
  ]);
});

test('periodic display segments reduce to the viewport and reject impossible jumps', () => {
  assert.deepEqual(splitPeriodicSegment({ x: 81.5, y: 3.5 }, { x: 82.5, y: 3.5 }, 80, 20), [
    { from: { x: 1.5, y: 3.5 }, to: { x: 2.5, y: 3.5 } }
  ]);
  assert.throws(() => splitPeriodicSegment({ x: 0.5, y: 2.5 }, { x: 9.5, y: 2.5 }, 10, 20));
  assert.throws(() => splitPeriodicSegment({ x: Infinity, y: 2.5 }, { x: 1.5, y: 2.5 }, 10, 20));
});
