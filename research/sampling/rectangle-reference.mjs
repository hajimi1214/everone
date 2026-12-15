import { sunPosition } from '../../public/engine/solar.mjs';

function bounds(rectangle, withTransmission = false) {
  if (!['x', 'z', 'width', 'depth'].every((key) => Number.isFinite(rectangle?.[key]))
    || rectangle.width <= 0 || rectangle.depth <= 0) {
    throw new RangeError('rectangle coordinates must be finite and dimensions positive');
  }
  if (withTransmission && (!Number.isFinite(rectangle.transmission)
    || rectangle.transmission < 0 || rectangle.transmission > 1)) {
    throw new RangeError('rectangle.transmission must be between 0 and 1');
  }
  return {
    left: rectangle.x - rectangle.width / 2,
    right: rectangle.x + rectangle.width / 2,
    top: rectangle.z - rectangle.depth / 2,
    bottom: rectangle.z + rectangle.depth / 2,
    transmission: rectangle.transmission
  };
}

// Exact spatial integral (up to floating-point roundoff), with no sampling grid.
export function rectangleTransmission(zone, rectangles) {
  const area = bounds(zone);
  if (!Array.isArray(rectangles)) throw new TypeError('rectangles must be an array');
  const clipped = rectangles.map((rectangle) => {
    const box = bounds(rectangle, true);
    return {
      left: Math.max(area.left, box.left), right: Math.min(area.right, box.right),
      top: Math.max(area.top, box.top), bottom: Math.min(area.bottom, box.bottom),
      transmission: box.transmission
    };
  }).filter((box) => box.left < box.right && box.top < box.bottom && box.transmission < 1);
  if (!clipped.length) return 1;
  const xs = [...new Set([area.left, area.right, ...clipped.flatMap((box) => [box.left, box.right])])].sort((a, b) => a - b);
  const zs = [...new Set([area.top, area.bottom, ...clipped.flatMap((box) => [box.top, box.bottom])])].sort((a, b) => a - b);
  let transmission = 0;
  for (let i = 1; i < xs.length; i += 1) {
    for (let j = 1; j < zs.length; j += 1) {
      let product = 1;
      // Every partition has constant transmission; boundary containment is sufficient.
      for (const box of clipped) {
        if (box.left <= xs[i - 1] && box.right >= xs[i]
          && box.top <= zs[j - 1] && box.bottom >= zs[j]) product *= box.transmission;
      }
      transmission += (xs[i] - xs[i - 1]) / zone.width * (zs[j] - zs[j - 1]) / zone.depth * product;
    }
  }
  return Math.max(0, Math.min(1, transmission));
}

// Spatially exact for horizontal rectangular sails; time remains a midpoint
// approximation of occupied daylight in 06:00–20:00, not ground truth.
export function analyzeRectangles(scene, { stepMinutes = 5 } = {}) {
  if (!scene?.site || !Array.isArray(scene.objects) || !Array.isArray(scene.zones)) {
    throw new TypeError('scene must contain site, objects, and zones');
  }
  if (!Number.isFinite(stepMinutes) || stepMinutes <= 0 || 360 + stepMinutes === 360) {
    throw new RangeError('stepMinutes must be positive, finite, and advance time');
  }
  sunPosition(scene.site, 12);
  for (const object of scene.objects) {
    if (object?.kind !== 'sail') throw new RangeError(`only kind: sail is supported; received ${object?.kind}`);
    bounds(object, true);
    if (!Number.isFinite(object.height) || object.height < 0) throw new RangeError('sail.height must be finite and nonnegative');
  }
  for (const zone of scene.zones) {
    bounds(zone);
    if (!['people', 'start', 'end'].every((key) => Number.isFinite(zone[key]))
      || zone.people < 0 || zone.start < 0 || zone.end > 24 || zone.end < zone.start) {
      throw new RangeError('zone people or schedule are outside supported bounds');
    }
  }
  let totalPersonHours = 0;
  let totalOccupiedPersonHours = 0;
  const zones = scene.zones.map((zone) => {
    const start = Math.max(360, zone.start * 60);
    const end = Math.min(1200, zone.end * 60);
    let exposureHours = 0;
    let scheduledHours = 0;
    for (let i = Math.floor((start - 360) / stepMinutes); 360 + i * stepMinutes < end; i += 1) {
      const from = Math.max(start, 360 + i * stepMinutes);
      const to = Math.min(end, 360 + (i + 1) * stepMinutes);
      if (to <= from) continue;
      const sun = sunPosition(scene.site, (from + to) / 120);
      if (sun.up <= 0) continue;
      const duration = (to - from) / 60;
      const rectangles = scene.objects.map((object) => ({
        ...object,
        x: object.x - sun.east * object.height / sun.up,
        z: object.z + sun.north * object.height / sun.up
      }));
      scheduledHours += duration;
      exposureHours += rectangleTransmission(zone, rectangles) * duration;
    }
    exposureHours = Math.max(0, Math.min(scheduledHours, exposureHours));
    const personHours = exposureHours * zone.people;
    totalPersonHours += personHours;
    totalOccupiedPersonHours += scheduledHours * zone.people;
    return {
      id: zone.id, exposureHours,
      shadeFraction: scheduledHours > 0 ? Math.max(0, Math.min(1, 1 - exposureHours / scheduledHours)) : 0,
      scheduledHours, personHours
    };
  });
  return { zones, totalPersonHours, totalOccupiedPersonHours };
}
