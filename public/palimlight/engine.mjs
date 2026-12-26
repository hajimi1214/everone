export const BACKGROUND = 0.005;
export const SIZE = 64;

function finite(value, label, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${label}必须在 ${minimum}–${maximum} 之间。`);
  }
  return value;
}

function array(input, length, label, minimum, maximum) {
  if (!Array.isArray(input) || input.length !== length) throw new Error(`${label}尺寸不符。`);
  const result = [];
  for (let index = 0; index < length; index += 1) {
    if (!Object.hasOwn(input, index)) throw new Error(`${label}有缺失值。`);
    result.push(finite(input[index], label, minimum, maximum));
  }
  return result;
}

export function validateProject(input) {
  if (!input || input.kind !== 'everone-palimlight' || input.schemaVersion !== 1 || input.size !== SIZE) {
    throw new Error('不是受支持的叠照工程（version 1，64×64）。');
  }
  if (!Number.isInteger(input.seed) || input.seed < 1 || input.seed > 4294967295) throw new Error('种子无效。');
  if (!Number.isInteger(input.iterations) || input.iterations < 1 || input.iterations > 500) throw new Error('迭代预算须为 1–500。');
  if (!Array.isArray(input.targets) || input.targets.length !== 2) throw new Error('须有两幅目标。');
  return {
    schemaVersion: 1,
    kind: 'everone-palimlight',
    size: SIZE,
    seed: input.seed,
    iterations: input.iterations,
    distances: array(input.distances, 2, '传播参数', 8, 200),
    targets: [array(input.targets[0], SIZE * SIZE, '第一幅目标', 0, 1),
      array(input.targets[1], SIZE * SIZE, '第二幅目标', 0, 1)],
    phase: input.phase === null ? null : array(input.phase, SIZE * SIZE, '相位', -Math.PI, Math.PI)
  };
}

function validateSize(size) {
  if (!Number.isInteger(size) || size < 4 || size > 128 || (size & (size - 1)) !== 0) {
    throw new Error('网格须为 4–128 内的 2 次幂。');
  }
}

function validateVector(values, count, label) {
  if (!values || values.length !== count) throw new Error(`${label}尺寸不符。`);
  for (let index = 0; index < count; index += 1) if (!Number.isFinite(values[index])) throw new Error(`${label}含非有限值。`);
}

function fft(real, imaginary, inverse = false) {
  const size = real.length;
  for (let index = 1, reversed = 0; index < size; index += 1) {
    let bit = size >> 1;
    while (reversed & bit) { reversed ^= bit; bit >>= 1; }
    reversed ^= bit;
    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
    }
  }
  for (let span = 2; span <= size; span *= 2) {
    const angle = (inverse ? 2 : -2) * Math.PI / span;
    const turnReal = Math.cos(angle);
    const turnImaginary = Math.sin(angle);
    for (let start = 0; start < size; start += span) {
      let factorReal = 1;
      let factorImaginary = 0;
      for (let offset = 0; offset < span / 2; offset += 1) {
        const left = start + offset;
        const right = left + span / 2;
        const productReal = factorReal * real[right] - factorImaginary * imaginary[right];
        const productImaginary = factorReal * imaginary[right] + factorImaginary * real[right];
        const savedReal = real[left];
        const savedImaginary = imaginary[left];
        real[left] = savedReal + productReal;
        imaginary[left] = savedImaginary + productImaginary;
        real[right] = savedReal - productReal;
        imaginary[right] = savedImaginary - productImaginary;
        const nextReal = factorReal * turnReal - factorImaginary * turnImaginary;
        factorImaginary = factorReal * turnImaginary + factorImaginary * turnReal;
        factorReal = nextReal;
      }
    }
  }
  if (inverse) for (let index = 0; index < size; index += 1) {
    real[index] /= size;
    imaginary[index] /= size;
  }
}

function transform(field, size, inverse = false) {
  const real = Float64Array.from(field.real);
  const imaginary = Float64Array.from(field.imaginary);
  const rowReal = new Float64Array(size);
  const rowImaginary = new Float64Array(size);
  for (let axis = 0; axis < 2; axis += 1) for (let line = 0; line < size; line += 1) {
    for (let offset = 0; offset < size; offset += 1) {
      const index = axis === 0 ? line * size + offset : offset * size + line;
      rowReal[offset] = real[index];
      rowImaginary[offset] = imaginary[index];
    }
    fft(rowReal, rowImaginary, inverse);
    for (let offset = 0; offset < size; offset += 1) {
      const index = axis === 0 ? line * size + offset : offset * size + line;
      real[index] = rowReal[offset];
      imaginary[index] = rowImaginary[offset];
    }
  }
  return { real, imaginary };
}

export function fft2(field, size, inverse = false) {
  validateSize(size);
  validateVector(field.real, size * size, '实部');
  validateVector(field.imaginary, size * size, '虚部');
  return transform(field, size, inverse);
}

function propagator(size, distance) {
  const transferReal = new Float64Array(size * size);
  const transferImaginary = new Float64Array(size * size);
  for (let row = 0; row < size; row += 1) for (let column = 0; column < size; column += 1) {
    const frequencyX = (column < size / 2 ? column : column - size) / size;
    const frequencyY = (row < size / 2 ? row : row - size) / size;
    const angle = -Math.PI * distance * (frequencyX ** 2 + frequencyY ** 2);
    const index = row * size + column;
    transferReal[index] = Math.cos(angle);
    transferImaginary[index] = Math.sin(angle);
  }
  return field => {
    const spectrum = transform(field, size);
    for (let index = 0; index < spectrum.real.length; index += 1) {
      const savedReal = spectrum.real[index];
      const savedImaginary = spectrum.imaginary[index];
      spectrum.real[index] = savedReal * transferReal[index] - savedImaginary * transferImaginary[index];
      spectrum.imaginary[index] = savedReal * transferImaginary[index] + savedImaginary * transferReal[index];
    }
    return transform(spectrum, size, true);
  };
}

export function propagate(field, size, distance) {
  validateSize(size);
  validateVector(field.real, size * size, '实部');
  validateVector(field.imaginary, size * size, '虚部');
  finite(distance, '传播参数', -400, 400);
  return propagator(size, distance)(field);
}

export function phaseField(phase) {
  return { real: Float64Array.from(phase, Math.cos), imaginary: Float64Array.from(phase, Math.sin) };
}

export function targetAmplitude(pixels) {
  let total = 0;
  for (let index = 0; index < pixels.length; index += 1) total += finite(pixels[index], '目标像素', 0, 1) + BACKGROUND;
  return Float64Array.from(pixels, value => Math.sqrt((value + BACKGROUND) * pixels.length / total));
}

function residuals(phase, planes) {
  const input = phaseField(phase);
  return planes.map(plane => {
    const field = plane.forward(input);
    let error = 0;
    for (let index = 0; index < phase.length; index += 1) {
      error += (Math.hypot(field.real[index], field.imaginary[index]) - plane.amplitude[index]) ** 2;
    }
    return error / phase.length;
  });
}

export function reconstruct(phase, size, distance) {
  validateSize(size);
  validateVector(phase, size * size, '相位');
  const field = propagate(phaseField(phase), size, distance);
  return Float64Array.from(field.real, (value, index) => value * value + field.imaginary[index] ** 2);
}

export function errors(phase, size, targets, distances) {
  validateSize(size);
  validateVector(phase, size * size, '相位');
  if (targets.length !== 2 || distances.length !== 2) throw new Error('须有两幅目标及其传播参数。');
  const planes = targets.map((pixels, index) => {
    validateVector(pixels, size * size, '目标');
    finite(distances[index], '传播参数', 8, 200);
    return { amplitude: targetAmplitude(pixels), forward: propagator(size, distances[index]) };
  });
  return residuals(phase, planes);
}

export function initialPhase(size = SIZE, seed = 137) {
  validateSize(size);
  if (!Number.isInteger(seed) || seed < 1 || seed > 4294967295) throw new Error('种子无效。');
  let state = seed >>> 0;
  return Float64Array.from({ length: size * size }, () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 4294967296 * 2 * Math.PI - Math.PI;
  });
}

function iterate(phase, planes) {
  const input = phaseField(phase);
  const sumReal = new Float64Array(phase.length);
  const sumImaginary = new Float64Array(phase.length);
  for (const plane of planes) {
    const field = plane.forward(input);
    for (let index = 0; index < phase.length; index += 1) {
      const length = Math.hypot(field.real[index], field.imaginary[index]);
      if (length > 1e-14) {
        field.real[index] *= plane.amplitude[index] / length;
        field.imaginary[index] *= plane.amplitude[index] / length;
      } else {
        field.real[index] = plane.amplitude[index];
        field.imaginary[index] = 0;
      }
    }
    const returned = plane.backward(field);
    for (let index = 0; index < phase.length; index += 1) {
      sumReal[index] += returned.real[index];
      sumImaginary[index] += returned.imaginary[index];
    }
  }
  return Float64Array.from(sumReal, (value, index) => Math.atan2(sumImaginary[index], value));
}

export function createSolver(input) {
  const project = validateProject(input);
  const planes = project.targets.map((pixels, index) => ({
    amplitude: targetAmplitude(pixels),
    forward: propagator(project.size, project.distances[index]),
    backward: propagator(project.size, -project.distances[index])
  }));
  let phase = project.phase === null ? initialPhase(project.size, project.seed) : Float64Array.from(project.phase);
  const initialErrors = residuals(phase, planes);
  let bestErrors = [...initialErrors];
  let bestPhase = Float64Array.from(phase);
  let iteration = 0;
  let bestIteration = 0;
  return {
    advance(count = 1) {
      if (!Number.isInteger(count) || count < 1 || count > 500) throw new Error('迭代步数无效。');
      for (let step = 0; step < count && iteration < project.iterations; step += 1) {
        phase = iterate(phase, planes);
        iteration += 1;
        const nextErrors = residuals(phase, planes);
        if (nextErrors[0] + nextErrors[1] < bestErrors[0] + bestErrors[1]) {
          bestPhase = Float64Array.from(phase);
          bestErrors = nextErrors;
          bestIteration = iteration;
        }
      }
    },
    snapshot() {
      return { phase: Float64Array.from(bestPhase), iteration, bestIteration,
        errors: [...bestErrors], initialErrors: [...initialErrors] };
    }
  };
}

export function starterProject() {
  const size = SIZE;
  const ring = new Float64Array(size * size);
  const cross = new Float64Array(size * size);
  for (let row = 0; row < size; row += 1) for (let column = 0; column < size; column += 1) {
    const horizontal = (column + 0.5) / size - 0.5;
    const vertical = (row + 0.5) / size - 0.5;
    const radius = Math.hypot(horizontal, vertical);
    ring[row * size + column] = Math.abs(radius - 0.24) < 0.035 ? 1 : 0;
    cross[row * size + column] = ((Math.abs(horizontal) < 0.035 && Math.abs(vertical) < 0.28)
      || (Math.abs(vertical) < 0.035 && Math.abs(horizontal) < 0.28)) ? 1 : 0;
  }
  return { schemaVersion: 1, kind: 'everone-palimlight', size, seed: 137, iterations: 100,
    distances: [45, 125], targets: [Array.from(ring), Array.from(cross)], phase: null };
}
