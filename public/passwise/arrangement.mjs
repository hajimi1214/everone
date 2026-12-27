import { validateDesign } from './engine.mjs';

function fraction(numerator, denominator = 1n) {
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  let first = numerator < 0n ? -numerator : numerator;
  let second = denominator;
  while (second) { const remainder = first % second; first = second; second = remainder; }
  return [numerator / first, denominator / first];
}

function compare(first, second) {
  const difference = first[0] * second[1] - second[0] * first[1];
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function midpoint(first, second) {
  return fraction(first[0] * second[1] + second[0] * first[1], 2n * first[1] * second[1]);
}

function key(value) { return value[0] + '/' + value[1]; }
function serialized(value) { return value.map(part => part.toString()); }

export function convexCells(raw) {
  const { shapes } = validateDesign(raw);
  const edges = [];
  const events = new Map();
  for (const [shapeIndex, shape] of shapes.entries()) {
    for (const [pointIndex, start] of shape.points.entries()) {
      const end = shape.points[(pointIndex + 1) % shape.points.length];
      const coordinate = fraction(BigInt(start.x));
      events.set(key(coordinate), coordinate);
      edges.push({ start, end, deltaX: end.x - start.x, deltaY: end.y - start.y, shapeIndex });
    }
  }
  for (let firstIndex = 0; firstIndex < edges.length; firstIndex += 1) {
    const first = edges[firstIndex];
    for (let secondIndex = firstIndex + 1; secondIndex < edges.length; secondIndex += 1) {
      const second = edges[secondIndex];
      if (first.shapeIndex === second.shapeIndex) continue;
      let denominator = first.deltaX * second.deltaY - first.deltaY * second.deltaX;
      if (!denominator) continue;
      const offsetX = second.start.x - first.start.x;
      const offsetY = second.start.y - first.start.y;
      let firstParameter = offsetX * second.deltaY - offsetY * second.deltaX;
      let secondParameter = offsetX * first.deltaY - offsetY * first.deltaX;
      if (denominator < 0) {
        denominator = -denominator; firstParameter = -firstParameter; secondParameter = -secondParameter;
      }
      if (firstParameter < 0 || firstParameter > denominator || secondParameter < 0 || secondParameter > denominator) continue;
      const coordinate = fraction(BigInt(first.start.x * denominator + first.deltaX * firstParameter), BigInt(denominator));
      events.set(key(coordinate), coordinate);
    }
  }
  const horizontal = [...events.values()].sort(compare);
  const regions = new Map();
  let cellCount = 0;
  for (let slab = 0; slab + 1 < horizontal.length; slab += 1) {
    const horizontalMidpoint = midpoint(horizontal[slab], horizontal[slab + 1]);
    const crossings = new Map();
    for (const edge of edges) {
      if (edge.deltaX === 0 || horizontalMidpoint[0] <= BigInt(Math.min(edge.start.x, edge.end.x)) * horizontalMidpoint[1]
        || horizontalMidpoint[0] >= BigInt(Math.max(edge.start.x, edge.end.x)) * horizontalMidpoint[1]) continue;
      const vertical = fraction(BigInt(edge.deltaY) * horizontalMidpoint[0]
        + BigInt(edge.start.y * edge.deltaX - edge.start.x * edge.deltaY) * horizontalMidpoint[1],
      BigInt(edge.deltaX) * horizontalMidpoint[1]);
      const identifier = key(vertical);
      const crossing = crossings.get(identifier) ?? { vertical, toggleMask: 0 };
      crossing.toggleMask ^= 1 << edge.shapeIndex;
      crossings.set(identifier, crossing);
    }
    const ordered = [...crossings.values()].sort((first, second) => compare(first.vertical, second.vertical));
    let coveringMask = 0;
    for (let row = 0; row + 1 < ordered.length; row += 1) {
      coveringMask ^= ordered[row].toggleMask;
      if (!coveringMask) continue;
      cellCount += 1;
      if (regions.has(coveringMask)) continue;
      const targetColor = shapes[31 - Math.clz32(coveringMask)].color;
      let targetMask = 0;
      for (let index = 0; index < shapes.length; index += 1) {
        if ((coveringMask & 1 << index) && shapes[index].color === targetColor) targetMask |= 1 << index;
      }
      regions.set(coveringMask, { coveringMask, targetColor, targetMask, witness: {
        x: serialized(horizontalMidpoint), y: serialized(midpoint(ordered[row].vertical, ordered[row + 1].vertical))
      } });
    }
  }
  return { shapes, regions: [...regions.values()], cellCount, slabCount: horizontal.length - 1 };
}
