const epsilon = 1e-10;

function requireFinite(value, label) {
  if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`);
  return value;
}

function validateObject(object) {
  requireFinite(object?.x, 'object.x');
  requireFinite(object?.z, 'object.z');
  requireFinite(object?.width, 'object.width');
  requireFinite(object?.depth, 'object.depth');
  requireFinite(object?.height, 'object.height');
  if (object.width <= 0 || object.depth <= 0 || object.height < 0) {
    throw new RangeError('object dimensions must be positive and height nonnegative');
  }
}

function sunIsAboveHorizon(sun) {
  requireFinite(sun?.east, 'sun.east');
  requireFinite(sun?.north, 'sun.north');
  requireFinite(sun?.up, 'sun.up');
  if (sun.altitude !== undefined) requireFinite(sun.altitude, 'sun.altitude');
  return sun.up > 0 && (sun.altitude === undefined || sun.altitude > 0);
}

function rectangleContainsRay(x, z, object, sun) {
  const xVelocity = sun.east / sun.up;
  const zVelocity = -sun.north / sun.up;
  const xMin = object.x - object.width / 2;
  const xMax = object.x + object.width / 2;
  const zMin = object.z - object.depth / 2;
  const zMax = object.z + object.depth / 2;

  function interval(origin, velocity, minimum, maximum) {
    if (Math.abs(velocity) < epsilon) {
      return origin >= minimum - epsilon && origin <= maximum + epsilon
        ? [-Infinity, Infinity]
        : null;
    }
    const first = (minimum - origin) / velocity;
    const second = (maximum - origin) / velocity;
    return first <= second ? [first, second] : [second, first];
  }

  const xInterval = interval(x, xVelocity, xMin, xMax);
  const zInterval = interval(z, zVelocity, zMin, zMax);
  if (!xInterval || !zInterval) return false;
  const entry = Math.max(0, xInterval[0], zInterval[0]);
  const exit = Math.min(object.height, xInterval[1], zInterval[1]);
  return entry <= exit + epsilon;
}

function planeContainsRay(x, z, object, sun) {
  const hitX = x + sun.east * object.height / sun.up;
  const hitZ = z - sun.north * object.height / sun.up;
  const normalizedX = (hitX - object.x) / (object.width / 2);
  const normalizedZ = (hitZ - object.z) / (object.depth / 2);
  if (object.kind === 'tree') {
    return normalizedX * normalizedX + normalizedZ * normalizedZ <= 1 + epsilon;
  }
  return Math.abs(normalizedX) <= 1 + epsilon && Math.abs(normalizedZ) <= 1 + epsilon;
}

function objectTransmission(object) {
  if (object.kind === 'building') return 0;
  const defaultValue = object.kind === 'tree' ? 0.15 : 0;
  const value = Number.isFinite(object.transmission) ? object.transmission : defaultValue;
  return Math.max(0, Math.min(1, value));
}

export function transmissionAt(x, z, objects, sun) {
  requireFinite(x, 'x');
  requireFinite(z, 'z');
  if (!Array.isArray(objects)) throw new TypeError('objects must be an array');
  if (!sunIsAboveHorizon(sun)) return 1;

  let transmission = 1;
  for (const object of objects) {
    if (!['building', 'tree', 'sail'].includes(object?.kind)) continue;
    validateObject(object);
    const blocksRay = object.kind === 'building'
      ? rectangleContainsRay(x, z, object, sun)
      : planeContainsRay(x, z, object, sun);
    if (blocksRay) transmission *= objectTransmission(object);
    if (transmission <= 0) return 0;
  }
  return Math.max(0, Math.min(1, transmission));
}

function rectangleCorners(centerX, centerZ, width, depth, offsetX = 0, offsetZ = 0) {
  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  return [
    { x: centerX - halfWidth + offsetX, z: centerZ - halfDepth + offsetZ },
    { x: centerX + halfWidth + offsetX, z: centerZ - halfDepth + offsetZ },
    { x: centerX + halfWidth + offsetX, z: centerZ + halfDepth + offsetZ },
    { x: centerX - halfWidth + offsetX, z: centerZ + halfDepth + offsetZ }
  ];
}

function convexHull(points) {
  const sorted = [...points].sort((left, right) => left.x - right.x || left.z - right.z);
  const unique = sorted.filter((point, index) => index === 0
    || Math.abs(point.x - sorted[index - 1].x) > epsilon
    || Math.abs(point.z - sorted[index - 1].z) > epsilon);
  if (unique.length <= 2) return unique;

  function cross(origin, first, second) {
    return (first.x - origin.x) * (second.z - origin.z)
      - (first.z - origin.z) * (second.x - origin.x);
  }

  const lower = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= epsilon) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (const point of unique.toReversed()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= epsilon) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function shadowPolygon(object, sun) {
  validateObject(object);
  if (!sunIsAboveHorizon(sun)) return [];

  const shadowX = -sun.east * object.height / sun.up;
  const shadowZ = sun.north * object.height / sun.up;
  if (object.kind === 'tree') {
    const segments = 32;
    const centerX = object.x + shadowX;
    const centerZ = object.z + shadowZ;
    return Array.from({ length: segments }, (_, index) => {
      const angle = 2 * Math.PI * index / segments;
      return {
        x: centerX + object.width / 2 * Math.cos(angle),
        z: centerZ + object.depth / 2 * Math.sin(angle)
      };
    });
  }

  if (object.kind === 'sail') {
    return rectangleCorners(object.x, object.z, object.width, object.depth, shadowX, shadowZ);
  }

  if (object.kind === 'building') {
    const ground = rectangleCorners(object.x, object.z, object.width, object.depth);
    const projectedRoof = rectangleCorners(object.x, object.z, object.width, object.depth, shadowX, shadowZ);
    return convexHull(ground.concat(projectedRoof));
  }

  throw new TypeError(`unsupported object kind: ${String(object.kind)}`);
}
