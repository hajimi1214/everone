import { validateModel } from './engine.mjs';

export function circlePositions(nodeCount) {
  return Array.from({ length: nodeCount }, (_, index) => {
    const angle = index * 2 * Math.PI / nodeCount - Math.PI / 2;
    return { x: 320 + 210 * Math.cos(angle), y: 210 + 155 * Math.sin(angle) };
  });
}

export function validateProject(source) {
  const keys = ['format', 'schemaVersion', 'model', 'positions'];
  if (!source || typeof source !== 'object' || Array.isArray(source)
    || Object.keys(source).length !== keys.length || keys.some(key => !Object.hasOwn(source, key))
    || source.format !== 'everone-orbit' || source.schemaVersion !== 1) throw new TypeError('不是支持的无名场景 JSON。');
  const model = validateModel(source.model);
  if (!Array.isArray(source.positions) || source.positions.length !== model.nodeCount) throw new TypeError('每个点必须有且仅有一个布局坐标。');
  const rawPositions = Array.from({ length: source.positions.length }, (_, index) => source.positions[index]);
  if (rawPositions.some(position => !position || typeof position !== 'object' || Array.isArray(position))) throw new TypeError('每个点必须有且仅有一个布局坐标。');
  const positions = rawPositions.map(position => {
    if (!position || typeof position !== 'object' || Array.isArray(position)
      || Object.keys(position).length !== 2 || !Object.hasOwn(position, 'x') || !Object.hasOwn(position, 'y')
      || !Number.isFinite(position.x) || !Number.isFinite(position.y)
      || position.x < 35 || position.x > 605 || position.y < 35 || position.y > 385) throw new RangeError('布局坐标必须在 640 × 420 画布的点心范围内。');
    return { x: position.x, y: position.y };
  });
  return { format: 'everone-orbit', schemaVersion: 1, model, positions };
}
