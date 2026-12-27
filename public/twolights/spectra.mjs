import { maximizeContrast } from './optimizer.mjs';

const GRID_START = 380;
const GRID_END = 780;
const GRID_STEP = 5;
const GRID_SIZE = (GRID_END - GRID_START) / GRID_STEP + 1;
const ALLOWED_REFLECTANCE_STEPS = [0.025, 0.05, 0.1, 0.2];
const AMPLITUDE = 0.9;
const REFLECTANCE_MIN = 0.05;
const REFLECTANCE_MAX = 0.95;

const XYZ_TO_SRGB = [
  [3.2409699419045226, -1.5373831775700935, -0.4986107602930034],
  [-0.9692436362808798, 1.8759675015077202, 0.04155505740717559],
  [0.05563007969699366, -0.20397695888897652, 1.0569715142428786],
];

function parseTable(text, name, valueCount) {
  if (typeof text !== 'string' || text.trim() === '') throw new TypeError(`${name} CSV 不能为空。`);
  const rows = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [lineIndex, line] of lines.entries()) {
    const content = line.trim();
    if (!content || content.startsWith('#')) continue;
    const columns = content.split(',');
    if (columns.length !== valueCount + 1) throw new Error(`${name} CSV 第 ${lineIndex + 1} 行列数无效。`);
    const values = columns.map((column) => {
      const token = column.trim();
      if (token === '') return NaN;
      return Number(token);
    });
    if (values.some((value) => !Number.isFinite(value))) throw new Error(`${name} CSV 第 ${lineIndex + 1} 行含非有限数。`);
    rows.push({ wavelength: values[0], values: values.slice(1) });
  }
  if (rows.length === 0) throw new Error(`${name} CSV 没有数据行。`);
  for (let index = 1; index < rows.length; index += 1) {
    if (!(rows[index].wavelength > rows[index - 1].wavelength)) throw new Error(`${name} CSV 波长必须严格递增且不能重复。`);
  }
  return rows;
}

function sampleGrid(rows, name) {
  const byWavelength = new Map(rows.map((row) => [row.wavelength, row.values]));
  const wavelengths = Array.from({ length: GRID_SIZE }, (_unused, index) => GRID_START + index * GRID_STEP);
  const selected = wavelengths.map((wavelength) => {
    const values = byWavelength.get(wavelength);
    if (!values) throw new Error(`${name} CSV 缺少 ${wavelength} nm 行；不做插值。`);
    return values;
  });
  return { wavelengths, selected };
}

function makeMatrix(cmf, illuminant, weights) {
  const normalization = cmf.reduce((sum, row, index) => sum + weights[index] * illuminant[index] * row[1], 0);
  if (!(normalization > 0) || !Number.isFinite(normalization)) throw new Error('光源的 Y 归一化因子无效。');
  return [0, 1, 2].map((channel) => cmf.map((row, index) => (
    weights[index] * illuminant[index] * row[channel] / normalization
  )));
}

function dot(first, second) {
  let result = 0;
  for (let index = 0; index < first.length; index += 1) result += first[index] * second[index];
  return result;
}

function validateMatrix(matrix, name) {
  if (!Array.isArray(matrix) || matrix.length !== 3 || matrix.some((row) => (
    !Array.isArray(row) || row.length !== GRID_SIZE || row.some((value) => !Number.isFinite(value))
  ))) throw new Error(`${name} 矩阵必须是 3×81 个有限数。`);
}

function validateModel(model) {
  if (!model || !Array.isArray(model.wavelengths) || model.wavelengths.length !== GRID_SIZE
    || model.wavelengths.some((value, index) => value !== GRID_START + index * GRID_STEP)) {
    throw new Error('光谱模型的波长网格必须是 380–780 nm、每 5 nm 一点。');
  }
  if (!Array.isArray(model.weights) || model.weights.length !== GRID_SIZE
    || model.weights.some((value, index) => value !== (index === 0 || index === GRID_SIZE - 1 ? 2.5 : 5))) {
    throw new Error('光谱模型的积分权重必须是端点 2.5、内部点 5。');
  }
  if (!model.matrices) throw new Error('光谱模型缺少颜色匹配矩阵。');
  for (const name of ['d65', 'a', 'e']) validateMatrix(model.matrices[name], name);
}

function xyzFor(matrix, reflectance) {
  return matrix.map((row) => dot(row, reflectance));
}

function reflectanceFromDifference(difference, sign) {
  return difference.map((value) => 0.5 + sign * 0.5 * value);
}

function summarizeMatch(matrix, reflectanceA, reflectanceB) {
  const aXYZ = xyzFor(matrix, reflectanceA);
  const bXYZ = xyzFor(matrix, reflectanceB);
  return {
    aXYZ,
    bXYZ,
    maxResidual: Math.max(...aXYZ.map((value, index) => Math.abs(value - bXYZ[index]))),
  };
}

function validateReflectance(reflectance, name) {
  if (!Array.isArray(reflectance) || reflectance.length !== GRID_SIZE
    || reflectance.some((value) => !Number.isFinite(value) || value < REFLECTANCE_MIN - 1e-9 || value > REFLECTANCE_MAX + 1e-9)) {
    throw new Error(`${name} 必须是 81 个位于 0.05–0.95 的有限反射率。`);
  }
}

function linearToSrgb(linear) {
  const clippedLinearRgb = linear.map((value) => Math.min(1, Math.max(0, value)));
  const encoded = clippedLinearRgb.map((value) => (
    value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055
  ));
  return {
    rgb: encoded.map((value) => Math.round(value * 255)),
    outOfGamut: linear.some((value) => value < 0 || value > 1),
    linearRgb: linear,
    clippedLinearRgb,
  };
}

function toSrgb(xyz) {
  return linearToSrgb(XYZ_TO_SRGB.map((row) => dot(row, xyz)));
}

export function parseSpectralSources(texts) {
  if (!texts || typeof texts !== 'object') throw new TypeError('请提供 cmf、d65、a 三份 CSV 文本。');
  const cmfRows = parseTable(texts.cmf, 'cmf', 3);
  const d65Rows = parseTable(texts.d65, 'd65', 1);
  const aRows = parseTable(texts.a, 'a', 1);
  const cmf = sampleGrid(cmfRows, 'cmf').selected;
  const d65 = sampleGrid(d65Rows, 'd65').selected.map((row) => row[0]);
  const a = sampleGrid(aRows, 'a').selected.map((row) => row[0]);
  const wavelengths = Array.from({ length: GRID_SIZE }, (_unused, index) => GRID_START + index * GRID_STEP);
  const weights = wavelengths.map((_wavelength, index) => (index === 0 || index === GRID_SIZE - 1 ? 2.5 : 5));
  const e = Array(GRID_SIZE).fill(1);
  const model = {
    wavelengths,
    weights,
    matrices: {
      d65: makeMatrix(cmf, d65, weights),
      a: makeMatrix(cmf, a, weights),
      e: makeMatrix(cmf, e, weights),
    },
  };
  validateModel(model);
  return model;
}

export function solveSpectra(model, { matchEqualEnergy = false, maxReflectanceStep = 0.1 } = {}) {
  validateModel(model);
  if (typeof matchEqualEnergy !== 'boolean') throw new TypeError('matchEqualEnergy 必须是布尔值。');
  if (!ALLOWED_REFLECTANCE_STEPS.includes(maxReflectanceStep)) {
    throw new RangeError('每 5 nm 的反射率步长只能是 0.025、0.05、0.1 或 0.2。');
  }
  const slopeLimit = 2 * maxReflectanceStep;
  const equalities = [...model.matrices.d65];
  if (matchEqualEnergy) equalities.push(...model.matrices.e);
  const optimization = maximizeContrast(equalities, model.matrices.a[1], {
    amplitude: AMPLITUDE,
    slopeLimit,
  });
  if (!optimization || !Array.isArray(optimization.difference) || optimization.difference.length !== GRID_SIZE) {
    throw new Error('光谱优化器未返回完整的 81 点差异谱。');
  }
  const reflectanceA = reflectanceFromDifference(optimization.difference, 1);
  const reflectanceB = reflectanceFromDifference(optimization.difference, -1);
  validateReflectance(reflectanceA, '谱 A');
  validateReflectance(reflectanceB, '谱 B');
  const matches = {
    d65: summarizeMatch(model.matrices.d65, reflectanceA, reflectanceB),
    e: summarizeMatch(model.matrices.e, reflectanceA, reflectanceB),
  };
  const underA = summarizeMatch(model.matrices.a, reflectanceA, reflectanceB);
  return {
    options: {
      matchEqualEnergy,
      maxReflectanceStep,
      amplitude: AMPLITUDE,
      slopeLimit,
      reflectanceMin: REFLECTANCE_MIN,
      reflectanceMax: REFLECTANCE_MAX,
      equalityIlluminants: matchEqualEnergy ? ['d65', 'e'] : ['d65'],
      objective: 'aY',
    },
    optimization,
    reflectanceA,
    reflectanceB,
    matches,
    underA: {
      aXYZ: underA.aXYZ,
      bXYZ: underA.bXYZ,
      yDifference: underA.aXYZ[1] - underA.bXYZ[1],
    },
  };
}

export function evaluatePair(model, solution, blend) {
  validateModel(model);
  validateReflectance(solution?.reflectanceA, '谱 A');
  validateReflectance(solution?.reflectanceB, '谱 B');
  if (!Number.isFinite(blend) || blend < 0 || blend > 1) throw new RangeError('光源混合比例必须在 0–1 之间。');
  const matrix = model.matrices.d65.map((row, rowIndex) => row.map((value, index) => (
    (1 - blend) * value + blend * model.matrices.a[rowIndex][index]
  )));
  const aXYZ = xyzFor(matrix, solution.reflectanceA);
  const bXYZ = xyzFor(matrix, solution.reflectanceB);
  return {
    a: { xyz: aXYZ, ...toSrgb(aXYZ) },
    b: { xyz: bXYZ, ...toSrgb(bXYZ) },
    yDifference: aXYZ[1] - bXYZ[1],
    blend,
  };
}
