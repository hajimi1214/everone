import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { maximizeContrast } from '../public/twolights/optimizer.mjs';
import manifest from '../public/twolights/data.json' with { type: 'json' };
import { evaluatePair, parseSpectralSources, solveSpectra } from '../public/twolights/spectra.mjs';

const MAX_GAP = 2e-5;
const PRIMAL_TOLERANCE = 1e-8;
const ORACLE_ROUNDOFF = 1e-10;

function dot(first, second) {
  return first.reduce((sum, value, index) => sum + value * second[index], 0);
}

function close(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    label + ': actual=' + actual + ', expected=' + expected + ', tolerance=' + tolerance);
}

function determinant(matrix) {
  if (matrix.length === 1) return matrix[0][0];
  return matrix[0].reduce((sum, value, column) => {
    const minor = matrix.slice(1).map(row => row.filter((_entry, index) => index !== column));
    return sum + (column % 2 === 0 ? 1 : -1) * value * determinant(minor);
  }, 0);
}

function vertexMaximum({ equalities, objective, options = {} }) {
  const { amplitude = 0.9, slopeLimit = 0.2 } = options;
  const size = objective.length;
  const inequalities = [];
  for (let index = 0; index < size; index += 1) {
    const row = Array.from({ length: size }, (_entry, column) => Number(column === index));
    inequalities.push({ row, bound: amplitude }, { row: row.map(value => -value), bound: amplitude });
  }
  for (let edge = 0; edge < size - 1; edge += 1) {
    const row = Array.from({ length: size }, (_entry, column) => Number(column === edge + 1) - Number(column === edge));
    inequalities.push({ row, bound: slopeLimit }, { row: row.map(value => -value), bound: slopeLimit });
  }
  const boundaries = [...equalities.map(row => ({ row, bound: 0 })), ...inequalities];
  let maximum = -Infinity;
  function visit(selected, start) {
    if (selected.length < size) {
      for (let index = start; index <= boundaries.length - (size - selected.length); index += 1) {
        visit([...selected, boundaries[index]], index + 1);
      }
      return;
    }
    const matrix = selected.map(boundary => boundary.row);
    const denominator = determinant(matrix);
    if (Math.abs(denominator) < 1e-12) return;
    const point = objective.map((_entry, column) => determinant(matrix.map((row, rowIndex) =>
      row.map((value, index) => index === column ? selected[rowIndex].bound : value))) / denominator);
    if (equalities.some(row => Math.abs(dot(row, point)) > ORACLE_ROUNDOFF)) return;
    if (inequalities.some(({ row, bound }) => dot(row, point) > bound + ORACLE_ROUNDOFF)) return;
    maximum = Math.max(maximum, dot(objective, point));
  }
  visit([], 0);
  assert.ok(Number.isFinite(maximum), 'vertex oracle must find a feasible vertex');
  return maximum;
}

function checkSolution(result, { equalities, objective, options = {} }, trueMaximum) {
  const { amplitude = 0.9, slopeLimit = 0.2 } = options;
  assert.equal(result.difference.length, objective.length, 'primal dimension');
  assert.ok(result.difference.every(Number.isFinite), 'primal coordinates must be finite');
  const residuals = equalities.map(row => dot(row, result.difference));
  const violation = Math.max(0, ...residuals.map(Math.abs),
    ...result.difference.map(value => Math.abs(value) - amplitude),
    ...result.difference.slice(1).map((value, index) => Math.abs(value - result.difference[index]) - slopeLimit));
  assert.ok(violation <= PRIMAL_TOLERANCE,
    'primal violation=' + violation + ', limit=' + PRIMAL_TOLERANCE);
  assert.equal(result.equalityResiduals.length, residuals.length, 'reported equality residual count');
  residuals.forEach((value, index) => close(result.equalityResiduals[index], value, 1e-12,
    'equality residual ' + index));
  close(result.achieved, dot(objective, result.difference), 1e-12, 'achieved must use returned primal');
  assert.ok(result.achieved <= trueMaximum + PRIMAL_TOLERANCE,
    'achieved=' + result.achieved + ' exceeds true=' + trueMaximum);
  assert.ok(trueMaximum <= result.dualBound + PRIMAL_TOLERANCE,
    'true=' + trueMaximum + ' exceeds dualBound=' + result.dualBound);
  assert.ok(trueMaximum - result.achieved <= MAX_GAP,
    'true=' + trueMaximum + ', achieved=' + result.achieved + ', limit=' + MAX_GAP);
  close(result.gap, result.dualBound - result.achieved, 1e-12, 'reported gap');
  assert.ok(result.gap >= -ORACLE_ROUNDOFF && result.gap <= MAX_GAP,
    'gap=' + result.gap + ', limit=' + MAX_GAP);
}

function checkCases(fixtures, verify) {
  const failures = [];
  for (const fixture of fixtures) {
    try {
      verify(fixture);
    } catch (error) {
      failures.push('input=' + JSON.stringify(fixture) + '\n' + error.message);
    }
  }
  assert.equal(failures.length, 0, failures.join('\n\n'));
}

const analyticCase = { equalities: [[1, 1, 1, 1]], objective: [-0.25, 0, 0.25, 0.5] };

function seededCases() {
  let state = 0x5eed2004;
  function coefficient() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 31 - 1;
  }
  const systems = [
    { equalities: [[1, -2, 1]], options: { amplitude: 0.35, slopeLimit: 0.2 } },
    { equalities: [[1, 2, -1], [0, 1, 1]], options: { amplitude: 0.75, slopeLimit: 0.18 } },
    { equalities: [[1, 1, 1, 1]] },
    { equalities: [[1, 1, 1, 1], [1, -2, 0, 1]], options: { amplitude: 0.25, slopeLimit: 0.2 } },
    { equalities: [[2, -1, 3, -2]], options: { amplitude: 0.45, slopeLimit: 0.55 } }
  ];
  return systems.flatMap(system => Array.from({ length: 2 }, () => ({
    ...system, objective: system.equalities[0].map(coefficient)
  })));
}

test('AC1: the four-point zero-sum ramp has the analytic maximum 0.25', () => {
  close(vertexMaximum(analyticCase), 0.25, 1e-12, 'independent oracle calibration');
  const result = maximizeContrast(analyticCase.equalities, analyticCase.objective);
  checkSolution(result, analyticCase, 0.25);
});

test('AC2: seeded three- and four-point problems bracket the independent vertex optimum', () => {
  checkCases(seededCases(), fixture => {
    const trueMaximum = vertexMaximum(fixture);
    const result = maximizeContrast(fixture.equalities, fixture.objective, fixture.options);
    checkSolution(result, fixture, trueMaximum);
  });
});

test('AC3: returned dual multipliers independently reconstruct stationarity, allowance and bounds', () => {
  const capped = {
    equalities: [[1, 1, 1, 1], [1, -2, 0, 1]], objective: [0.7, -0.6, 0.15, 1.1],
    options: { amplitude: 0.25, slopeLimit: 0.2 }
  };
  checkCases([analyticCase, capped, { ...capped, objective: capped.objective.map(value => -value) }], fixture => {
    const { amplitude = 0.9, slopeLimit = 0.2 } = fixture.options ?? {};
    const result = maximizeContrast(fixture.equalities, fixture.objective, fixture.options);
    const { dual } = result;
    const size = fixture.objective.length;
    for (const [name, length] of [['upper', size], ['lower', size], ['rise', size - 1], ['fall', size - 1]]) {
      assert.equal(dual[name].length, length, name + ' multiplier count');
      assert.ok(dual[name].every(value => Number.isFinite(value) && value >= 0),
        name + ' multipliers must be finite and nonnegative');
    }
    assert.equal(dual.equalityBasis.length, fixture.equalities.length, 'independent equality rank');
    assert.equal(dual.equalityMultipliers.length, dual.equalityBasis.length, 'equality multiplier count');
    assert.ok(dual.equalityMultipliers.every(Number.isFinite), 'equality multipliers must be finite');
    dual.equalityBasis.forEach((row, rowIndex) => {
      assert.equal(row.length, size, 'basis dimension');
      dual.equalityBasis.forEach((other, otherIndex) => {
        close(dot(row, other), Number(rowIndex === otherIndex), 1e-11, 'orthonormal equality basis');
      });
    });
    for (const row of fixture.equalities) {
      for (let column = 0; column < size; column += 1) {
        const reconstructed = dual.equalityBasis.reduce((sum, basisRow) => sum + dot(row, basisRow) * basisRow[column], 0);
        close(reconstructed, row[column], 1e-11, 'equality row space at column ' + column);
      }
    }
    const residual = fixture.objective.map((value, index) => value - dual.upper[index] + dual.lower[index]);
    for (let edge = 0; edge < size - 1; edge += 1) {
      const multiplier = dual.rise[edge] - dual.fall[edge];
      residual[edge] += multiplier;
      residual[edge + 1] -= multiplier;
    }
    dual.equalityBasis.forEach((row, rowIndex) => {
      row.forEach((value, column) => { residual[column] -= value * dual.equalityMultipliers[rowIndex]; });
    });
    assert.equal(dual.stationarityResidual.length, size, 'stationarity residual count');
    residual.forEach((value, index) => close(dual.stationarityResidual[index], value, 1e-12,
      'stationarity residual ' + index));
    const allowance = amplitude * residual.reduce((sum, value) => sum + Math.abs(value), 0);
    const bound = amplitude * (dual.upper.reduce((sum, value) => sum + value, 0)
      + dual.lower.reduce((sum, value) => sum + value, 0))
      + slopeLimit * (dual.rise.reduce((sum, value) => sum + value, 0)
        + dual.fall.reduce((sum, value) => sum + value, 0)) + allowance;
    close(dual.residualAllowance, allowance, 1e-12, 'amplitude times L1 stationarity residual');
    close(result.dualBound, bound, 1e-12, 'independently reconstructed dual bound');
    checkSolution(result, fixture, vertexMaximum(fixture));
  });
});

test('AC4: duplicated, rescaled and reordered equalities preserve the optimal value', () => {
  const equalities = [[1, 1, 1, 1], [1, -2, 0, 1]];
  const fixture = { equalities, objective: [-0.65, 0.4, 0.9, -0.35], options: { amplitude: 0.65, slopeLimit: 0.24 } };
  const baseline = maximizeContrast(equalities, fixture.objective, fixture.options);
  const trueMaximum = vertexMaximum(fixture);
  checkSolution(baseline, fixture, trueMaximum);
  const variants = [
    [...equalities, [...equalities[0]], [...equalities[1]]],
    [equalities[1].map(value => -7 * value), equalities[0].map(value => 0.125 * value)],
    [equalities[1].map(value => 3 * value), equalities[0].map(value => -2 * value),
      equalities[0].map((value, index) => value + 2 * equalities[1][index]), equalities[1].map(value => -0.25 * value)]
  ];
  checkCases(variants.map(rows => ({ ...fixture, equalities: rows })), variant => {
    const result = maximizeContrast(variant.equalities, variant.objective, variant.options);
    checkSolution(result, variant, trueMaximum);
    close(result.achieved, baseline.achieved, 1e-8, 'equivalent equality systems must preserve achieved');
  });
});

test('AC5: an objective in the equality row space cannot create contrast', () => {
  const equalities = [[1, 1, 1, 1], [1, -2, 0, 1]];
  const objective = equalities[0].map((value, index) => 0.3 * value - 0.45 * equalities[1][index]);
  const fixture = { equalities, objective };
  close(vertexMaximum(fixture), 0, 1e-12, 'row-space objective has zero vertex maximum');
  const result = maximizeContrast(equalities, objective);
  checkSolution(result, fixture, 0);
  close(result.achieved, 0, 1e-12, 'matched equalities remove the entire objective');
});

test('archived CIE sources make an 81-point normalized model and a D65-matching pair', async () => {
  const texts = {};
  for (const source of manifest.sources) texts[source.id] = await readFile(`public/twolights/${source.file}`, 'utf8');
  const model = parseSpectralSources(texts);
  assert.deepEqual(model.wavelengths.slice(0, 2), [380, 385]);
  assert.equal(model.wavelengths.at(-1), 780);
  assert.equal(model.matrices.d65[1].reduce((sum, value) => sum + value, 0) > 0, true);
  const solution = solveSpectra(model);
  assert.ok(solution.underA.yDifference > 0.02);
  assert.ok(solution.matches.d65.maxResidual < 1e-10);
  assert.ok(solution.optimization.gap <= 2e-5);
  assert.ok(Math.min(...solution.reflectanceA, ...solution.reflectanceB) >= 0.05);
  assert.ok(Math.max(...solution.reflectanceA, ...solution.reflectanceB) <= 0.95);
  const d65 = evaluatePair(model, solution, 0);
  const a = evaluatePair(model, solution, 1);
  assert.ok(Math.abs(d65.yDifference) < 1e-10);
  assert.ok(a.yDifference > 0.02);
});

test('adding equal-energy matching changes the conditional witness', async () => {
  const texts = {};
  for (const source of manifest.sources) texts[source.id] = await readFile(`public/twolights/${source.file}`, 'utf8');
  const model = parseSpectralSources(texts);
  const d65Only = solveSpectra(model);
  const d65AndE = solveSpectra(model, { matchEqualEnergy: true });
  assert.ok(d65AndE.matches.e.maxResidual < 1e-10);
  assert.ok(d65AndE.underA.yDifference < d65Only.underA.yDifference);
});
