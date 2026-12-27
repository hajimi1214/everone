const EARTH_RADIUS = 6378137;
const GRID_COLUMNS = 64;
const GRID_ROWS = 32;

function coordinatePair(value, label) {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isFinite)) throw new TypeError(label + ' must be a finite coordinate pair.');
  return [...value];
}

function validateSource(source) {
  if (!source || !Number.isFinite(source.width) || !Number.isFinite(source.height) || source.width <= 0 || source.height <= 0 || source.width > 100000 || source.height > 100000) throw new RangeError('Image dimensions must be positive and bounded.');
  if (!Array.isArray(source.points) || source.points.length < 3 || source.points.length > 40) throw new RangeError('This instrument accepts 3–40 landmark pairs.');
  const points = source.points.map((point, index) => {
    const image = coordinatePair(point.source, 'Source landmark ' + index);
    const target = coordinatePair(point.target, 'Target landmark ' + index);
    if (image[0] < 0 || image[0] > source.width || image[1] < 0 || image[1] > source.height) throw new RangeError('Source landmark is outside the image.');
    if (Math.abs(target[0]) > 180 || Math.abs(target[1]) > 85.05112878) throw new RangeError('Target must be within the EPSG:3857 longitude/latitude domain.');
    return { source: image, target };
  });
  const keys = points.map(point => point.source.join(','));
  if (new Set(keys).size !== points.length) throw new RangeError('Source landmark positions must be distinct.');
  if (!Array.isArray(source.mask) || source.mask.length < 3 || source.mask.length > 100) throw new RangeError('A bounded polygon mask is required.');
  const mask = source.mask.map(point => coordinatePair(point, 'Mask vertex'));
  if (mask.some(point => point[0] < 0 || point[0] > source.width || point[1] < 0 || point[1] > source.height)) throw new RangeError('Mask vertex is outside the image.');
  return { width: source.width, height: source.height, points, mask };
}

export function extractSource(annotation) {
  const features = annotation?.body?.features;
  if (annotation?.type !== 'Annotation' || !Array.isArray(features) || features.some(feature => feature?.geometry?.type !== 'Point')) throw new TypeError('Expected the pinned point georeference annotation.');
  const selector = annotation.target?.selector?.value;
  const match = typeof selector === 'string' ? selector.match(/<polygon\b[^>]*\bpoints="([^"]+)"/) : null;
  if (!match) throw new TypeError('A polygon image mask is required.');
  return validateSource({
    width: annotation.target.source.width,
    height: annotation.target.source.height,
    points: features.map(feature => ({ source: feature.properties?.resourceCoords, target: feature.geometry.coordinates })),
    mask: match[1].trim().split(/\s+/).map(pair => pair.split(',').map(Number))
  });
}

export function projectTarget(point) {
  const longitude = point[0] * Math.PI / 180;
  const latitude = point[1] * Math.PI / 180;
  return [EARTH_RADIUS * longitude, EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + latitude / 2))];
}

function inverseMatrix(matrix) {
  const size = matrix.length;
  const augmented = matrix.map((row, rowIndex) => [...row, ...Array.from({ length: size }, (unused, columnIndex) => rowIndex === columnIndex ? 1 : 0)]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    if (Math.abs(augmented[pivot][column]) < 1e-14) throw new RangeError('Landmark fit is singular or numerically unresolved.');
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = augmented[column][column];
    for (let entry = 0; entry < size * 2; entry += 1) augmented[column][entry] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let entry = 0; entry < size * 2; entry += 1) augmented[row][entry] -= factor * augmented[column][entry];
    }
  }
  return augmented.map(row => row.slice(size));
}

function squaredDistance(first, second) { return (first[0] - second[0]) ** 2 + (first[1] - second[1]) ** 2; }
function kernel(first, second) { const squared = squaredDistance(first, second); return squared === 0 ? 0 : squared * Math.log(squared); }

function tpsWeights(points) {
  const size = points.length;
  const matrix = Array.from({ length: size + 3 }, () => Array(size + 3).fill(0));
  points.forEach((point, index) => {
    points.forEach((other, otherIndex) => { matrix[index][otherIndex] = kernel(point, other); });
    [1, point[0], point[1]].forEach((value, offset) => { matrix[index][size + offset] = value; matrix[size + offset][index] = value; });
  });
  const inverse = inverseMatrix(matrix);
  return query => {
    const basis = [...points.map(point => kernel(query, point)), 1, query[0], query[1]];
    return points.map((unused, index) => basis.reduce((sum, value, basisIndex) => sum + value * inverse[basisIndex][index], 0));
  };
}

function mlsWeights(points, alpha) {
  return query => {
    const squared = points.map(point => squaredDistance(point, query));
    const nearest = Math.min(...squared);
    if (nearest < 1e-28) return squared.map(value => value === nearest ? 1 : 0);
    const weights = squared.map(value => (nearest / value) ** alpha);
    const sum = weights.reduce((total, value) => total + value, 0);
    const center = [0, 0];
    points.forEach((point, index) => { center[0] += weights[index] * point[0] / sum; center[1] += weights[index] * point[1] / sum; });
    let covarianceHorizontal = 0; let covarianceMixed = 0; let covarianceVertical = 0;
    points.forEach((point, index) => {
      const horizontal = point[0] - center[0]; const vertical = point[1] - center[1];
      covarianceHorizontal += weights[index] * horizontal * horizontal;
      covarianceMixed += weights[index] * horizontal * vertical;
      covarianceVertical += weights[index] * vertical * vertical;
    });
    const determinant = covarianceHorizontal * covarianceVertical - covarianceMixed ** 2;
    if (!(determinant > 1e-14 * (covarianceHorizontal + covarianceVertical) ** 2)) throw new RangeError('Affine MLS is singular or numerically unresolved.');
    const horizontal = query[0] - center[0]; const vertical = query[1] - center[1];
    const leverageHorizontal = (horizontal * covarianceVertical - vertical * covarianceMixed) / determinant;
    const leverageVertical = (vertical * covarianceHorizontal - horizontal * covarianceMixed) / determinant;
    return points.map((point, index) => weights[index] / sum + weights[index] * (leverageHorizontal * (point[0] - center[0]) + leverageVertical * (point[1] - center[1])));
  };
}

export function fitTransform(input, method = 'tps') {
  const source = validateSource(input);
  if (!['tps', 'mls1', 'mls2'].includes(method)) throw new RangeError('Unknown transform method.');
  const scale = Math.max(source.width, source.height);
  const origin = [source.width / 2, source.height / 2];
  const normalize = point => [(point[0] - origin[0]) / scale, (point[1] - origin[1]) / scale];
  const points = source.points.map(point => normalize(point.source));
  const weights = method === 'tps' ? tpsWeights(points) : mlsWeights(points, method === 'mls1' ? 1 : 2);
  const targets = source.points.map(point => projectTarget(point.target));
  const targetOrigin = targets[0];
  function coefficients(query) { return weights(normalize(coordinatePair(query, 'Query'))); }
  function evaluate(query) {
    const coefficientsAtQuery = coefficients(query);
    const output = [...targetOrigin];
    targets.forEach((point, index) => { output[0] += coefficientsAtQuery[index] * (point[0] - targetOrigin[0]); output[1] += coefficientsAtQuery[index] * (point[1] - targetOrigin[1]); });
    return output;
  }
  return { coefficients, evaluate };
}

function insideMask(point, mask) {
  let inside = false;
  for (let index = 0, previous = mask.length - 1; index < mask.length; previous = index++) {
    const first = mask[previous]; const second = mask[index];
    const cross = (point[0] - first[0]) * (second[1] - first[1]) - (point[1] - first[1]) * (second[0] - first[0]);
    if (Math.abs(cross) < 1e-7 && point[0] >= Math.min(first[0], second[0]) && point[0] <= Math.max(first[0], second[0]) && point[1] >= Math.min(first[1], second[1]) && point[1] <= Math.max(first[1], second[1])) return true;
    if ((first[1] > point[1]) !== (second[1] > point[1]) && point[0] < (second[0] - first[0]) * (point[1] - first[1]) / (second[1] - first[1]) + first[0]) inside = !inside;
  }
  return inside;
}

function buildGrid(source, options) {
  const points = []; const triangles = []; const protectedIndices = [];
  const landmark = source.points[options.pointIndex].source;
  for (let row = 0; row <= GRID_ROWS; row += 1) for (let column = 0; column <= GRID_COLUMNS; column += 1) {
    const point = [source.width * column / GRID_COLUMNS, source.height * row / GRID_ROWS];
    if (insideMask(point, source.mask) && Math.hypot(point[0] - landmark[0], point[1] - landmark[1]) >= options.protectionRadius) protectedIndices.push(points.length);
    points.push(point);
  }
  for (let row = 0; row < GRID_ROWS; row += 1) for (let column = 0; column < GRID_COLUMNS; column += 1) {
    const first = row * (GRID_COLUMNS + 1) + column;
    for (const triangle of [[first, first + 1, first + GRID_COLUMNS + 2], [first, first + GRID_COLUMNS + 2, first + GRID_COLUMNS + 1]]) {
      if (triangle.every(index => insideMask(points[index], source.mask))) triangles.push(triangle);
    }
  }
  if (!protectedIndices.length) throw new RangeError('保护距离过大，没有掩膜内受保护格点；未作空集合预算保证。');
  return { columns: GRID_COLUMNS, rows: GRID_ROWS, points, triangles, protectedIndices, mask: source.mask.map(point => [...point]), maskRule: 'Protected vertices are inside/on the mask and at least the protection radius from the edited source landmark. Triangles are included only when all three source vertices are inside/on the mask.' };
}

function cross(first, second) { return first[0] * second[1] - first[1] * second[0]; }
function difference(first, second) { return [first[0] - second[0], first[1] - second[1]]; }

export function firstTriangleCollapse(baseline, displacements, triangles) {
  let earliest = null;
  for (let index = 0; index < triangles.length; index += 1) {
    const triangle = triangles[index];
    const edgeFirst = difference(baseline[triangle[1]], baseline[triangle[0]]);
    const edgeSecond = difference(baseline[triangle[2]], baseline[triangle[0]]);
    const deltaFirst = difference(displacements[triangle[1]], displacements[triangle[0]]);
    const deltaSecond = difference(displacements[triangle[2]], displacements[triangle[0]]);
    const constant = cross(edgeFirst, edgeSecond);
    const linear = cross(deltaFirst, edgeSecond) + cross(edgeFirst, deltaSecond);
    const quadratic = cross(deltaFirst, deltaSecond);
    const tolerance = 1e-12 * Math.max(1, Math.hypot(...edgeFirst) * Math.hypot(...edgeSecond));
    const roots = [];
    if (Math.abs(constant) <= tolerance) roots.push(0);
    else if (Math.abs(quadratic) <= 1e-13 * Math.max(1, Math.abs(constant), Math.abs(linear))) {
      if (linear !== 0) roots.push(-constant / linear);
    } else {
      const discriminant = linear * linear - 4 * quadratic * constant;
      if (discriminant >= 0) {
        const stable = -0.5 * (linear + (linear >= 0 ? 1 : -1) * Math.sqrt(discriminant));
        if (stable === 0) roots.push(-linear / (2 * quadratic));
        else roots.push(stable / quadratic, constant / stable);
      }
    }
    for (const fraction of roots) if (Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 && (!earliest || fraction < earliest.fraction)) earliest = { fraction, triangleIndex: index, triangle: [...triangle], areaCoefficients: [constant, linear, quadratic], twiceAreaTolerance: tolerance };
  }
  return earliest;
}

function baselineSigns(baseline, triangles) {
  const counts = { positive: 0, negative: 0, degenerate: 0 };
  for (const triangle of triangles) {
    const first = difference(baseline[triangle[1]], baseline[triangle[0]]); const second = difference(baseline[triangle[2]], baseline[triangle[0]]);
    const area = cross(first, second);
    const tolerance = 1e-12 * Math.max(1, Math.hypot(...first) * Math.hypot(...second));
    counts[Math.abs(area) <= tolerance ? 'degenerate' : area > 0 ? 'positive' : 'negative'] += 1;
  }
  return counts;
}

export function analyzeEdit(input, supplied = {}) {
  const source = validateSource(input);
  if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) throw new TypeError('Edit options must be an object.');
  const options = { pointIndex: supplied.pointIndex ?? 2, east: supplied.east ?? 100, north: supplied.north ?? 0, protectionRadius: supplied.protectionRadius ?? 6000, budget: supplied.budget ?? 10 };
  if (!Number.isInteger(options.pointIndex) || options.pointIndex < 0 || options.pointIndex >= source.points.length) throw new RangeError('Landmark index is outside this source.');
  if (![options.east, options.north, options.protectionRadius, options.budget].every(Number.isFinite) || Math.abs(options.east) > 1000 || Math.abs(options.north) > 1000 || options.protectionRadius < 0 || options.protectionRadius > 40000 || options.budget < 0 || options.budget > 1000) throw new RangeError('修订须在东西/南北各 ±1000 投影米内，保护距离为 0–40000 像素，预算为 0–1000 投影米。');
  const grid = buildGrid(source, options);
  const models = ['tps', 'mls1', 'mls2'].map(id => {
    const transform = fitTransform(source, id);
    const baseline = grid.points.map(point => transform.evaluate(point));
    const displacements = grid.points.map(point => { const coefficient = transform.coefficients(point)[options.pointIndex]; return [coefficient * options.east, coefficient * options.north]; });
    let maximumProtectedDisplacement = -1; let witnessIndex = -1;
    for (const index of grid.protectedIndices) {
      const movement = Math.hypot(...displacements[index]);
      if (movement > maximumProtectedDisplacement) { maximumProtectedDisplacement = movement; witnessIndex = index; }
    }
    const budgetFraction = maximumProtectedDisplacement === 0 ? 1 : Math.min(1, options.budget / maximumProtectedDisplacement);
    const witness = { index: witnessIndex, source: [...grid.points[witnessIndex]], baseline: [...baseline[witnessIndex]], displacement: [...displacements[witnessIndex]] };
    return { id, baseline, displacements, maximumProtectedDisplacement, budgetFraction, witness, firstCollapse: firstTriangleCollapse(baseline, displacements, grid.triangles), baselineSignCounts: baselineSigns(baseline, grid.triangles) };
  });
  return { options, grid, models, projection: 'EPSG:3857, spherical radius 6378137 m; projected metres, not ground-distance metres', units: 'EPSG:3857 projected metres for displacements; image pixels for source grid/protection radius', path: 'Only one target landmark changes linearly. All other target landmarks stay fixed. Image-side interpolation weights remain fixed.' };
}
