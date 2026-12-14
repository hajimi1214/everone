export const sampleScene = Object.freeze({
  schemaVersion: 1,
  id: 'courtyard-01',
  title: '一方小院',
  site: {
    latitude: 31.23,
    longitude: 121.47,
    utcOffset: 8,
    date: '2026-06-21'
  },
  bounds: { width: 48, depth: 34 },
  objects: [
    { id: 'west-building', kind: 'building', x: 9, z: 29, width: 14, depth: 7, height: 8.5, transmission: 0, added: false },
    { id: 'east-building', kind: 'building', x: 42, z: 7, width: 10, depth: 8, height: 6.5, transmission: 0, added: false },
    { id: 'old-tree', kind: 'tree', x: 26, z: 18, width: 6, depth: 6, height: 5.5, transmission: 0.16, added: false },
    { id: 'edge-tree', kind: 'tree', x: 44, z: 24, width: 5, depth: 5, height: 5, transmission: 0.18, added: false }
  ],
  zones: [
    { id: 'older-rest', label: '老人休憩', color: '#d5815a', x: 13, z: 17, width: 12, depth: 6, people: 9, start: 11, end: 15 },
    { id: 'child-play', label: '儿童游戏', color: '#d5ae67', x: 33, z: 25, width: 13, depth: 7, people: 18, start: 12, end: 16 },
    { id: 'bus-queue', label: '公交候车', color: '#819d9c', x: 31, z: 14, width: 8, depth: 5, people: 6, start: 11, end: 17 }
  ]
});

export function cloneScene(scene = sampleScene) {
  return structuredClone(scene);
}
