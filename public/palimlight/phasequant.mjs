import { errors } from './engine.mjs';

export function quantizePhase(phase, bits) {
  if (!phase || typeof phase.length !== 'number') throw new TypeError('相位必须是数组或数组视图。');
  if (!Number.isInteger(bits) || bits < 1 || bits > 12) throw new RangeError('相位级数须为 1–12 bit。');
  const levels = 2 ** bits;
  const interval = Math.PI * 2 / levels;
  const quantized = new Float64Array(phase.length);
  for (let index = 0; index < phase.length; index += 1) {
    const angle = phase[index];
    if (typeof angle !== 'number' || !Number.isFinite(angle)) throw new TypeError('相位含非有限值。');
    const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
    const level = Math.round((wrapped + Math.PI) / interval) % levels;
    quantized[index] = -Math.PI + level * interval;
  }
  return quantized;
}

export function phaseQuantizationCurve(phase, size, targets, distances) {
  const continuous = errors(phase, size, targets, distances);
  const levels = [];
  for (let bits = 1; bits <= 8; bits += 1) {
    const quantized = quantizePhase(phase, bits);
    levels.push({ bits, levels: 2 ** bits, errors: errors(quantized, size, targets, distances) });
  }
  return { continuous, levels };
}
