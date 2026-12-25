import { validateScene } from './engine.mjs';

export function exportWireOBJ(scene) {
  const valid = validateScene(scene);
  const records = [
    '# Same View wire geometry',
    '# normalized units / y up / z forward / no camera stored',
    '# not manufacture-ready; points and polylines only; no printable solid'
  ];
  const elements = [];
  let vertexIndex = 1;

  for (const stroke of valid.strokes) {
    const indices = [];
    for (const point of stroke.points) {
      records.push(`v ${point.u * point.depth} ${point.v * point.depth} ${point.depth}`);
      indices.push(vertexIndex);
      vertexIndex += 1;
    }
    elements.push(`${indices.length === 1 ? 'p' : 'l'} ${indices.join(' ')}`);
  }

  return [...records, ...elements].join('\n') + '\n';
}
