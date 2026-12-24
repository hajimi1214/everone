const presets = {
  parallel: {
    durationMinutes: 12,
    source: 'entry',
    target: 'exit',
    nodes: [
      { id: 'entry', label: '入口', x: 9, y: 50 },
      { id: 'a', label: '甲', x: 50, y: 22 },
      { id: 'b', label: '乙', x: 50, y: 78 },
      { id: 'exit', label: '终点', x: 91, y: 50 }
    ],
    edges: [
      { id: 'entry-a', from: 'entry', to: 'a', upMinutes: 6 },
      { id: 'a-exit', from: 'a', to: 'exit', upMinutes: 6 },
      { id: 'entry-b', from: 'entry', to: 'b', upMinutes: 6 },
      { id: 'b-exit', from: 'b', to: 'exit', upMinutes: 6 }
    ]
  },
  series: {
    durationMinutes: 12,
    source: 'entry',
    target: 'exit',
    nodes: [
      { id: 'entry', label: '入口', x: 9, y: 50 },
      { id: 'middle', label: '中段', x: 50, y: 50 },
      { id: 'exit', label: '终点', x: 91, y: 50 }
    ],
    edges: [
      { id: 'entry-middle', from: 'entry', to: 'middle', upMinutes: 9 },
      { id: 'middle-exit', from: 'middle', to: 'exit', upMinutes: 9 }
    ]
  },
  shared: {
    durationMinutes: 12,
    source: 'entry',
    target: 'exit',
    nodes: [
      { id: 'entry', label: '入口', x: 5, y: 50 },
      { id: 'hub', label: '中段', x: 32, y: 50 },
      { id: 'a', label: '甲', x: 63, y: 20 },
      { id: 'b', label: '乙', x: 63, y: 80 },
      { id: 'exit', label: '终点', x: 95, y: 50 }
    ],
    edges: [
      { id: 'entry-hub', from: 'entry', to: 'hub', upMinutes: 6 },
      { id: 'hub-a', from: 'hub', to: 'a', upMinutes: 9 },
      { id: 'a-exit', from: 'a', to: 'exit', upMinutes: 9 },
      { id: 'hub-b', from: 'hub', to: 'b', upMinutes: 9 },
      { id: 'b-exit', from: 'b', to: 'exit', upMinutes: 9 }
    ]
  }
};

export function createPreset(name = 'parallel') {
  if (!Object.hasOwn(presets, name)) throw new Error('未知的合成网络预设。');
  return structuredClone(presets[name]);
}
