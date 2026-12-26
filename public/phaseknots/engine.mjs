const TAU = Math.PI * 2;
const LIMITS = Object.freeze({ minColumns: 8, maxColumns: 240, minRows: 8, maxRows: 160, maxSteps: 200, maxCoupling: 2.4, maxDisorder: 1.2, maxTrackDistance: 8, timeStep: 0.025 });

function requireFinite(value, name, minimum, maximum) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) throw new TypeError(name + ' 超出可计算范围。');
}

function phaseChange(value) {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function standardNormal(random) {
  return Math.sqrt(-2 * Math.log(Math.max(random(), Number.MIN_VALUE))) * Math.cos(TAU * random());
}

function torusDistance(value, period) {
  return value - Math.round(value / period) * period;
}

export function unwrapPeriodicStep(unwrapped, previous, current, period) {
  if (!Number.isFinite(unwrapped) || !Number.isInteger(period) || period < 2 || period > LIMITS.maxColumns
    || !Number.isInteger(previous) || previous < 0 || previous >= period
    || !Number.isInteger(current) || current < 0 || current >= period) {
    throw new TypeError('周期接续坐标必须是有限的整数网格点。');
  }
  return unwrapped + torusDistance(current - previous, period);
}

function addCrossingTimes(times, first, last, period) {
  const direction = last - first;
  if (direction === 0) return;
  const low = Math.min(first, last);
  const high = Math.max(first, last);
  const firstBoundary = Math.floor(low / period) + 1;
  const lastBoundary = Math.floor(high / period);
  for (let boundary = firstBoundary; boundary <= lastBoundary; boundary += 1) {
    const time = (boundary * period - first) / direction;
    if (time > 0 && time < 1) times.push(time);
  }
}

export function splitPeriodicSegment(first, last, columns, rows) {
  if (first === null || last === null || typeof first !== 'object' || typeof last !== 'object'
    || !Number.isFinite(first.x) || !Number.isFinite(first.y) || !Number.isFinite(last.x) || !Number.isFinite(last.y)
    || !Number.isInteger(columns) || columns < 2 || columns > LIMITS.maxColumns
    || !Number.isInteger(rows) || rows < 2 || rows > LIMITS.maxRows) {
    throw new TypeError('周期线段必须使用有限坐标与有效矩形尺寸。');
  }
  const deltaX = last.x - first.x;
  const deltaY = last.y - first.y;
  if (Math.abs(deltaX) > LIMITS.maxTrackDistance || Math.abs(deltaY) > LIMITS.maxTrackDistance) {
    throw new TypeError('单段轨迹超出最大允许位移。');
  }
  const times = [0, 1];
  addCrossingTimes(times, first.x, last.x, columns);
  addCrossingTimes(times, first.y, last.y, rows);
  times.sort((left, right) => left - right);
  const uniqueTimes = times.filter((time, index) => index === 0 || time - times[index - 1] > 1e-10);
  const segments = [];
  for (let index = 1; index < uniqueTimes.length; index += 1) {
    const startTime = uniqueTimes[index - 1];
    const endTime = uniqueTimes[index];
    const middleTime = (startTime + endTime) * 0.5;
    const xShift = Math.floor((first.x + deltaX * middleTime) / columns) * columns;
    const yShift = Math.floor((first.y + deltaY * middleTime) / rows) * rows;
    segments.push({
      from: { x: first.x + deltaX * startTime - xShift, y: first.y + deltaY * startTime - yShift },
      to: { x: first.x + deltaX * endTime - xShift, y: first.y + deltaY * endTime - yShift }
    });
  }
  return segments;
}

function validateField(field) {
  if (field === null || typeof field !== 'object' || !Number.isInteger(field.columns) || !Number.isInteger(field.rows)
    || !(field.phases instanceof Float64Array) || !(field.scratch instanceof Float64Array)
    || !(field.frequencies instanceof Float64Array) || !(field.baseFrequencies instanceof Float64Array)) {
    throw new TypeError('振子场结构无效。');
  }
  const size = field.columns * field.rows;
  if (size !== field.phases.length || size !== field.scratch.length || size !== field.frequencies.length
    || size !== field.baseFrequencies.length) throw new TypeError('振子场网格与数据长度不一致。');
  requireFinite(field.coupling, '耦合强度', 0, LIMITS.maxCoupling);
  requireFinite(field.disorder, '频率分散度', 0, LIMITS.maxDisorder);
  return field;
}

export function createField({ columns = 80, rows = 48, coupling = 0.8, disorder = 0.18, seed = 137 } = {}) {
  if (!Number.isInteger(columns) || columns < LIMITS.minColumns || columns > LIMITS.maxColumns
    || !Number.isInteger(rows) || rows < LIMITS.minRows || rows > LIMITS.maxRows) {
    throw new TypeError('网格必须在 8×8 至 240×160 之间。');
  }
  requireFinite(coupling, '耦合强度', 0, LIMITS.maxCoupling);
  requireFinite(disorder, '频率分散度', 0, LIMITS.maxDisorder);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new TypeError('随机种子必须是无符号 32 位整数。');

  const size = columns * rows;
  const random = randomGenerator(seed);
  const phases = new Float64Array(size);
  const baseFrequencies = new Float64Array(size);
  let averageFrequency = 0;
  const positive = { x: columns * 0.31, y: rows * 0.5 };
  const negative = { x: columns * 0.69, y: rows * 0.5 };
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const index = y * columns + x;
      const positivePhase = Math.atan2(torusDistance(y - positive.y, rows), torusDistance(x - positive.x, columns));
      const negativePhase = Math.atan2(torusDistance(y - negative.y, rows), torusDistance(x - negative.x, columns));
      phases[index] = phaseChange(positivePhase - negativePhase + (random() - 0.5) * 0.28);
      baseFrequencies[index] = standardNormal(random);
      averageFrequency += baseFrequencies[index];
    }
  }
  averageFrequency /= size;
  for (let index = 0; index < size; index += 1) baseFrequencies[index] -= averageFrequency;
  const frequencies = Float64Array.from(baseFrequencies, value => value * disorder);
  return { columns, rows, phases, scratch: new Float64Array(size), frequencies, baseFrequencies, coupling, disorder, time: 0 };
}

export function setParameters(input, { coupling = input?.coupling, disorder = input?.disorder } = {}) {
  const field = validateField(input);
  requireFinite(coupling, '耦合强度', 0, LIMITS.maxCoupling);
  requireFinite(disorder, '频率分散度', 0, LIMITS.maxDisorder);
  field.coupling = coupling;
  field.disorder = disorder;
  for (let index = 0; index < field.frequencies.length; index += 1) {
    field.frequencies[index] = field.baseFrequencies[index] * disorder;
  }
  return field;
}

export function stepField(input, steps = 1) {
  const field = validateField(input);
  if (!Number.isInteger(steps) || steps < 1 || steps > LIMITS.maxSteps) {
    throw new TypeError('每步只能推进 1 至 200 个离散时间刻度。');
  }
  const { columns, rows, phases, scratch, frequencies, coupling } = field;
  for (let step = 0; step < steps; step += 1) {
    for (let y = 0; y < rows; y += 1) {
      const above = (y + rows - 1) % rows;
      const below = (y + 1) % rows;
      for (let x = 0; x < columns; x += 1) {
        const index = y * columns + x;
        const left = y * columns + (x + columns - 1) % columns;
        const right = y * columns + (x + 1) % columns;
        const top = above * columns + x;
        const bottom = below * columns + x;
        const phase = phases[index];
        const pull = Math.sin(phases[left] - phase) + Math.sin(phases[right] - phase)
          + Math.sin(phases[top] - phase) + Math.sin(phases[bottom] - phase);
        scratch[index] = phase + LIMITS.timeStep * (frequencies[index] + coupling * pull * 0.25);
      }
    }
    field.phases = scratch;
    field.scratch = phases;
  }
  field.time += steps * LIMITS.timeStep;
  return field;
}

export function measureField(input) {
  const field = validateField(input);
  const { columns, rows, phases } = field;
  const charges = new Int8Array(columns * rows);
  let positive = 0;
  let negative = 0;
  let coherence = 0;
  let edgeTension = 0;
  let gradientNormSquared = 0;
  let stepGradientDot = 0;
  let stepDisplacementNormSquared = 0;
  const stepDisplacements = new Float64Array(phases.length);
  for (let y = 0; y < rows; y += 1) {
    const below = (y + 1) % rows;
    const above = (y + rows - 1) % rows;
    for (let x = 0; x < columns; x += 1) {
      const right = (x + 1) % columns;
      const index = y * columns + x;
      const next = y * columns + right;
      const bottomRight = below * columns + right;
      const bottom = below * columns + x;
      const circulation = phaseChange(phases[next] - phases[index]) + phaseChange(phases[bottomRight] - phases[next])
        + phaseChange(phases[bottom] - phases[bottomRight]) + phaseChange(phases[index] - phases[bottom]);
      edgeTension += 1 - Math.cos(phases[next] - phases[index]) + 1 - Math.cos(phases[bottom] - phases[index]);
      const charge = Math.round(circulation / TAU);
      charges[index] = charge;
      if (charge === 1) positive += 1;
      else if (charge === -1) negative += 1;

      const left = y * columns + (x + columns - 1) % columns;
      const top = above * columns + x;
      const localReal = Math.cos(phases[left]) + Math.cos(phases[next]) + Math.cos(phases[top]) + Math.cos(phases[bottom]);
      const localImaginary = Math.sin(phases[left]) + Math.sin(phases[next]) + Math.sin(phases[top]) + Math.sin(phases[bottom]);
      coherence += Math.hypot(localReal, localImaginary) * 0.25;
      const gradient = Math.sin(phases[index] - phases[left]) + Math.sin(phases[index] - phases[next])
        + Math.sin(phases[index] - phases[top]) + Math.sin(phases[index] - phases[bottom]);
      gradientNormSquared += gradient * gradient;
      const displacement = LIMITS.timeStep * (field.frequencies[index] - field.coupling * gradient * 0.25);
      stepDisplacements[index] = displacement;
      stepGradientDot += gradient * displacement;
      stepDisplacementNormSquared += displacement * displacement;
    }
  }
  let minimumBranchSafety = Infinity;
  let windingStableForNextStep = true;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const index = y * columns + x;
      const right = y * columns + (x + 1) % columns;
      const bottom = ((y + 1) % rows) * columns + x;
      const horizontalDifference = phaseChange(phases[right] - phases[index]);
      const verticalDifference = phaseChange(phases[bottom] - phases[index]);
      const horizontalStep = stepDisplacements[right] - stepDisplacements[index];
      const verticalStep = stepDisplacements[bottom] - stepDisplacements[index];
      const horizontalSafety = Math.PI - Math.abs(horizontalDifference) - Math.abs(horizontalStep);
      const verticalSafety = Math.PI - Math.abs(verticalDifference) - Math.abs(verticalStep);
      minimumBranchSafety = Math.min(minimumBranchSafety, horizontalSafety, verticalSafety);
      const horizontalRoundoff = 64 * Number.EPSILON * (Math.PI + Math.abs(horizontalDifference) + Math.abs(horizontalStep));
      const verticalRoundoff = 64 * Number.EPSILON * (Math.PI + Math.abs(verticalDifference) + Math.abs(verticalStep));
      if (horizontalSafety <= horizontalRoundoff || verticalSafety <= verticalRoundoff) windingStableForNextStep = false;
    }
  }
  return { charges, positive, negative, totalCharge: charges.reduce((sum, charge) => sum + charge, 0),
    coherence: coherence / charges.length, edgeTension: edgeTension / (2 * charges.length), gradientNormSquared,
    stepGradientDot, stepDisplacementNormSquared, minimumBranchSafety, windingStableForNextStep };
}

export function relaxationCertificate(input) {
  const field = validateField(input);
  if (!field.phases.every(Number.isFinite) || !field.frequencies.every(Number.isFinite)) {
    return { applicable: false, stepSize: LIMITS.timeStep * field.coupling / 4,
      gradientNormSquared: null, stepDisplacementNormSquared: null, guaranteedEdgeTensionDecrease: null,
      minimumBranchSafety: null, windingStableForNextStep: false };
  }
  const measurements = measureField(field);
  const stepSize = LIMITS.timeStep * field.coupling / 4;
  return {
    applicable: true,
    stepSize,
    gradientNormSquared: measurements.gradientNormSquared,
    stepDisplacementNormSquared: measurements.stepDisplacementNormSquared,
    guaranteedEdgeTensionDecrease: -(measurements.stepGradientDot + 4 * measurements.stepDisplacementNormSquared)
      / (2 * field.phases.length),
    minimumBranchSafety: measurements.minimumBranchSafety,
    windingStableForNextStep: measurements.windingStableForNextStep
  };
}

function validateDefectList(defects, columns, rows, label) {
  if (!Array.isArray(defects)) throw new TypeError(label + '必须是稠密位置数组。');
  const seen = new Set();
  for (let index = 0; index < defects.length; index += 1) {
    if (!Object.hasOwn(defects, index)) throw new TypeError(label + '不得含稀疏项。');
    const defect = defects[index];
    if (defect === null || typeof defect !== 'object' || !Number.isInteger(defect.x) || !Number.isInteger(defect.y)
      || defect.x < 0 || defect.x >= columns || defect.y < 0 || defect.y >= rows
      || (defect.charge !== -1 && defect.charge !== 1)) throw new TypeError(label + '含有无效格点或绕数。');
    const key = defect.x + ':' + defect.y + ':' + defect.charge;
    if (seen.has(key)) throw new TypeError(label + '不得重复同一格的同号缺陷。');
    seen.add(key);
  }
}

export function matchChargeContinuations(previous, next, { columns, rows, maxDistance = 2.5 } = {}) {
  if (!Number.isInteger(columns) || columns < 2 || columns > LIMITS.maxColumns
    || !Number.isInteger(rows) || rows < 2 || rows > LIMITS.maxRows) {
    throw new TypeError('追踪网格必须至少有两行两列。');
  }
  requireFinite(maxDistance, '最大候选移动距离', 0, Math.min(LIMITS.maxTrackDistance, Math.hypot(Math.floor(columns / 2), Math.floor(rows / 2))));
  validateDefectList(previous, columns, rows, '上一帧缺陷');
  validateDefectList(next, columns, rows, '当前帧缺陷');

  const nextBuckets = new Map();
  for (let index = 0; index < next.length; index += 1) {
    const defect = next[index];
    const key = defect.charge + ':' + defect.x + ':' + defect.y;
    nextBuckets.set(key, index);
  }
  const radiusX = Math.min(Math.ceil(maxDistance), Math.floor(columns / 2));
  const radiusY = Math.min(Math.ceil(maxDistance), Math.floor(rows / 2));
  const candidatesByPrevious = Array.from({ length: previous.length }, () => []);
  const candidatesByNext = Array.from({ length: next.length }, () => []);
  for (let previousIndex = 0; previousIndex < previous.length; previousIndex += 1) {
    const source = previous[previousIndex];
    const candidateIndices = new Set();
    for (let offsetY = -radiusY; offsetY <= radiusY; offsetY += 1) {
      const y = (source.y + offsetY + rows) % rows;
      for (let offsetX = -radiusX; offsetX <= radiusX; offsetX += 1) {
        const x = (source.x + offsetX + columns) % columns;
        const candidateIndex = nextBuckets.get(source.charge + ':' + x + ':' + y);
        if (candidateIndex !== undefined) candidateIndices.add(candidateIndex);
      }
    }
    for (const currentIndex of candidateIndices) {
      const target = next[currentIndex];
      const distance = Math.hypot(torusDistance(target.x - source.x, columns), torusDistance(target.y - source.y, rows));
      if (distance > maxDistance) continue;
      candidatesByPrevious[previousIndex].push({ currentIndex, distance });
      candidatesByNext[currentIndex].push(previousIndex);
    }
  }

  const matches = [];
  const ambiguousPrevious = new Set();
  const ambiguousCurrent = new Set();
  for (let previousIndex = 0; previousIndex < candidatesByPrevious.length; previousIndex += 1) {
    const candidates = candidatesByPrevious[previousIndex];
    if (candidates.length === 0) continue;
    if (candidates.length > 1) {
      ambiguousPrevious.add(previousIndex);
      for (const candidate of candidates) ambiguousCurrent.add(candidate.currentIndex);
    }
    if (candidates.length === 1) {
      const candidate = candidates[0];
      if (candidatesByNext[candidate.currentIndex].length === 1) {
        matches.push({ previousIndex, currentIndex: candidate.currentIndex, distance: candidate.distance });
      } else {
        ambiguousPrevious.add(previousIndex);
        ambiguousCurrent.add(candidate.currentIndex);
      }
    }
  }
  const lost = [];
  for (let index = 0; index < candidatesByPrevious.length; index += 1) {
    if (candidatesByPrevious[index].length === 0) lost.push(index);
  }
  const born = [];
  for (let index = 0; index < candidatesByNext.length; index += 1) {
    if (candidatesByNext[index].length === 0) born.push(index);
  }
  return {
    matches,
    lost,
    born,
    ambiguousPrevious: [...ambiguousPrevious].sort((left, right) => left - right),
    ambiguousCurrent: [...ambiguousCurrent].sort((left, right) => left - right)
  };
}

export const MODEL = Object.freeze({
  equation: 'dθᵢ/dt = ωᵢ + K/4 · Σ sin(θⱼ − θᵢ) over four periodic neighbours',
  boundary: 'periodic rectangular lattice',
  timeStep: LIMITS.timeStep,
  limits: LIMITS
});
