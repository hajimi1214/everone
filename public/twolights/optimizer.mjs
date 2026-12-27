function dot(first, second) {
  return first.reduce((sum, value, index) => sum + value * second[index], 0);
}

function independentRows(rows, size) {
  const basis = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== size || row.some(value => !Number.isFinite(value))) throw new Error('匹配矩阵无效。');
    const scale = Math.hypot(...row);
    if (scale === 0) continue;
    const residual = row.map(value => value / scale);
    for (let pass = 0; pass < 2; pass += 1) {
      for (const vector of basis) {
        const projection = dot(residual, vector);
        for (let index = 0; index < size; index += 1) residual[index] -= projection * vector[index];
      }
    }
    const norm = Math.hypot(...residual);
    if (norm > 1e-10) basis.push(residual.map(value => value / norm));
  }
  return basis;
}

function solveDense(matrix, right) {
  const size = right.length;
  const values = matrix.map((row, index) => [...row, right[index]]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(values[row][column]) > Math.abs(values[pivot][column])) pivot = row;
    if (!(Math.abs(values[pivot][column]) > 1e-24)) throw new Error('约束矩阵数值退化；未返回最优见证。');
    [values[column], values[pivot]] = [values[pivot], values[column]];
    const divisor = values[column][column];
    for (let entry = column; entry <= size; entry += 1) values[column][entry] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = values[row][column];
      for (let entry = column; entry <= size; entry += 1) values[row][entry] -= factor * values[column][entry];
    }
  }
  return values.map(row => row[size]);
}

function tridiagonalSolver(diagonal, offDiagonal) {
  const size = diagonal.length;
  const pivots = [...diagonal];
  const multipliers = new Array(size - 1);
  for (let index = 0; index < size - 1; index += 1) {
    if (!(pivots[index] > 0)) throw new Error('光谱优化的牛顿矩阵非正定。');
    multipliers[index] = offDiagonal[index] / pivots[index];
    pivots[index + 1] -= multipliers[index] * offDiagonal[index];
  }
  if (!(pivots[size - 1] > 0)) throw new Error('光谱优化的牛顿矩阵非正定。');
  return right => {
    const answer = [...right];
    for (let index = 1; index < size; index += 1) answer[index] -= multipliers[index - 1] * answer[index - 1];
    answer[size - 1] /= pivots[size - 1];
    for (let index = size - 2; index >= 0; index -= 1) answer[index] = answer[index] / pivots[index] - multipliers[index] * answer[index + 1];
    return answer;
  };
}

function barrier(point, objective, amplitude, slopeLimit, weight, derivatives = false) {
  let value = -dot(point, objective);
  const gradient = objective.map(component => -component);
  const diagonal = new Array(point.length).fill(0);
  const offDiagonal = new Array(point.length - 1).fill(0);
  for (let index = 0; index < point.length; index += 1) {
    const upper = amplitude - point[index];
    const lower = amplitude + point[index];
    if (!(upper > 0 && lower > 0)) return null;
    value -= weight * (Math.log(upper) + Math.log(lower));
    if (derivatives) {
      gradient[index] += weight * (1 / upper - 1 / lower);
      diagonal[index] += weight * (1 / upper ** 2 + 1 / lower ** 2);
    }
    if (index + 1 === point.length) continue;
    const difference = point[index + 1] - point[index];
    const rise = slopeLimit - difference;
    const fall = slopeLimit + difference;
    if (!(rise > 0 && fall > 0)) return null;
    value -= weight * (Math.log(rise) + Math.log(fall));
    if (derivatives) {
      const edgeGradient = weight * (1 / rise - 1 / fall);
      const edgeCurvature = weight * (1 / rise ** 2 + 1 / fall ** 2);
      gradient[index] -= edgeGradient;
      gradient[index + 1] += edgeGradient;
      diagonal[index] += edgeCurvature;
      diagonal[index + 1] += edgeCurvature;
      offDiagonal[index] = -edgeCurvature;
    }
  }
  return { value, gradient, diagonal, offDiagonal };
}

function newtonDirection(point, objective, basis, amplitude, slopeLimit, weight) {
  const state = barrier(point, objective, amplitude, slopeLimit, weight, true);
  const solve = tridiagonalSolver(state.diagonal, state.offDiagonal);
  const normalGradient = basis.map(row => dot(row, state.gradient));
  const projectedGradient = state.gradient.map((value, index) => value - basis.reduce((sum, row, rowIndex) => sum + row[index] * normalGradient[rowIndex], 0));
  const unconstrained = solve(projectedGradient.map(value => -value));
  const columns = basis.map(solve);
  const schur = basis.map(row => columns.map(column => dot(row, column)));
  const correction = solveDense(schur, basis.map(row => dot(row, unconstrained)));
  const multipliers = correction.map((value, index) => value - normalGradient[index]);
  const direction = unconstrained.map((value, index) => value - columns.reduce((sum, column, row) => sum + column[index] * correction[row], 0));
  for (let pass = 0; pass < 2; pass += 1) {
    for (const row of basis) {
      const projection = dot(direction, row);
      for (let index = 0; index < point.length; index += 1) direction[index] -= projection * row[index];
    }
  }
  return { ...state, direction, multipliers, descent: dot(state.gradient, direction) };
}

export function maximizeContrast(equalities, objective, { amplitude = 0.9, slopeLimit = 0.2, tolerance = 1e-6 } = {}) {
  if (!Array.isArray(objective) || objective.length < 2 || objective.length > 121 || objective.some(value => !Number.isFinite(value))) throw new Error('目标光谱须为 2–121 个有限数。');
  if (!Array.isArray(equalities) || equalities.length > 9) throw new Error('最多支持 9 条匹配等式。');
  if (!(Number.isFinite(amplitude) && amplitude > 0 && amplitude <= 1 && Number.isFinite(slopeLimit) && slopeLimit >= 0.001 && slopeLimit <= 2 && Number.isFinite(tolerance) && tolerance >= 1e-9 && tolerance <= 1e-4)) throw new Error('反射率、相邻变化或数值容差超出范围。');
  const basis = independentRows(equalities, objective.length);
  let point = new Array(objective.length).fill(0);
  let weight = 0.1;
  const finalWeight = tolerance / (4 * objective.length - 2);
  let iterations = 0;
  let stages = 0;
  let state;
  while (true) {
    stages += 1;
    for (let step = 0; step < 100; step += 1) {
      state = newtonDirection(point, objective, basis, amplitude, slopeLimit, weight);
      const stationarity = state.gradient.map((value, index) => value + basis.reduce((sum, row, rowIndex) => sum + row[index] * state.multipliers[rowIndex], 0));
      if (stationarity.reduce((sum, value) => sum + Math.abs(value), 0) < Math.max(2e-7, weight * 0.01) || -state.descent / 2 < weight * 1e-10) break;
      if (!(state.descent < 0)) throw new Error('数值搜索未取得下降方向；未返回最优见证。');
      let fraction = 1;
      let candidate;
      let next;
      for (let backtrack = 0; backtrack < 70; backtrack += 1) {
        candidate = point.map((value, index) => value + fraction * state.direction[index]);
        next = barrier(candidate, objective, amplitude, slopeLimit, weight);
        if (next && next.value <= state.value + 0.01 * fraction * state.descent) break;
        fraction *= 0.5;
        next = null;
      }
      if (!next) throw new Error('光谱优化步长耗尽；未返回最优见证。');
      point = candidate;
      iterations += 1;
      if (step === 99 || iterations > 1000) throw new Error('光谱优化达到计算预算；未返回最优见证。');
    }
    if (weight === finalWeight) break;
    weight = Math.max(finalWeight, weight * 0.15);
  }
  const upper = point.map(value => weight / (amplitude - value));
  const lower = point.map(value => weight / (amplitude + value));
  const rise = point.slice(1).map((value, index) => weight / (slopeLimit - value + point[index]));
  const fall = point.slice(1).map((value, index) => weight / (slopeLimit + value - point[index]));
  const stationarityResidual = objective.map((value, index) => value - upper[index] + lower[index]
    - (index > 0 ? rise[index - 1] - fall[index - 1] : 0)
    + (index + 1 < point.length ? rise[index] - fall[index] : 0)
    - basis.reduce((sum, row, rowIndex) => sum + row[index] * state.multipliers[rowIndex], 0));
  const residualAllowance = amplitude * stationarityResidual.reduce((sum, value) => sum + Math.abs(value), 0);
  const dualBound = amplitude * [...upper, ...lower].reduce((sum, value) => sum + value, 0) + slopeLimit * [...rise, ...fall].reduce((sum, value) => sum + value, 0) + residualAllowance;
  const achieved = dot(point, objective);
  const equalityResiduals = equalities.map(row => dot(row, point));
  const gap = dualBound - achieved;
  if (!Number.isFinite(gap) || gap < -1e-9 || gap > Math.max(2e-5, tolerance * 100) || Math.max(0, ...equalityResiduals.map(Math.abs)) > 1e-8) throw new Error('原/对偶残差未达到本页精度；未将结果标为最优见证。');
  return { difference: point, achieved, dualBound, gap, equalityResiduals, amplitude, slopeLimit, tolerance, iterations, stages, dual: { upper, lower, rise, fall, equalityBasis: basis, equalityMultipliers: state.multipliers, stationarityResidual, residualAllowance }, boundary: '有限波长格点上的双精度凸优化；原/对偶残差可复算，不是区间算术证明、连续光谱最优或可制造材料配方。' };
}
