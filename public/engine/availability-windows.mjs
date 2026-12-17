import { compareOccupancyWindows } from './windows.mjs';

const dayStart = 6;
const dayEnd = 20;
const slotHours = 0.5;
const epsilon = 1e-9;

export function compareAvailableOccupancyWindows(scene, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  const allowedOptions = new Set(['zoneId', 'maxShiftHours', 'availabilityStart', 'availabilityEnd']);
  for (const key of Object.keys(options)) {
    if (!allowedOptions.has(key)) throw new TypeError(`Unsupported option: ${key}`);
  }
  const {
    zoneId,
    maxShiftHours = 1.5,
    availabilityStart = dayStart,
    availabilityEnd = dayEnd
  } = options;
  if (typeof availabilityStart !== 'number' || !Number.isFinite(availabilityStart)
    || typeof availabilityEnd !== 'number' || !Number.isFinite(availabilityEnd)
    || availabilityStart < dayStart || availabilityEnd > dayEnd || availabilityStart >= availabilityEnd
    || Math.abs(availabilityStart / slotHours - Math.round(availabilityStart / slotHours)) > epsilon
    || Math.abs(availabilityEnd / slotHours - Math.round(availabilityEnd / slotHours)) > epsilon) {
    throw new RangeError('availabilityStart and availabilityEnd must be half-hour boundaries within 06:00–20:00');
  }
  const result = compareOccupancyWindows(scene, { zoneId, maxShiftHours });
  if (result.status !== 'ready') {
    return { ...result, availabilityStart, availabilityEnd };
  }
  const choices = result.choices.filter(choice => Math.abs(choice.shiftHours) <= epsilon
    || (choice.start >= availabilityStart - epsilon && choice.end <= availabilityEnd + epsilon));
  const hasAvailableAlternative = choices.some(choice => Math.abs(choice.shiftHours) > epsilon);
  return {
    ...result,
    availabilityStart,
    availabilityEnd,
    status: hasAvailableAlternative ? 'ready' : 'no-equivalent-window',
    choices
  };
}
