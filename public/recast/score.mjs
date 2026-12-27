export const SCORE = Object.freeze({
  id: 'everone-recast',
  title: '留个位',
  englishTitle: 'A Place Held',
  subtitle: '一把空椅。六个动作。换过角色，再演一次。',
  premise: '两个陌生人来到一把空椅旁。动作不替他们解释彼此，也不需要他们交代自己的故事。',
  setting: '来者从通道入口开始，守位站在入口与空椅之间的椅前起点。第一遍留下一个停点和一个让路点；第二遍两人交换角色对应的起点，沿用这两个点，不重新选择。图上的位置只是排演约定，不是实际空间的测量。',
  stage: Object.freeze({
    origins: Object.freeze({
      arrive: Object.freeze({ x: 300, y: 350, label: '入口' }),
      hold: Object.freeze({ x: 300, y: 250, label: '椅前' })
    }),
    chair: Object.freeze({ x: 300, y: 150 }),
    beside: Object.freeze({ x: 300, y: 200, label: '空椅旁' }),
    stop: Object.freeze([
      Object.freeze({ id: 'near', label: '靠近椅前', x: 300, y: 290 }),
      Object.freeze({ id: 'middle', label: '通道中段', x: 300, y: 310 }),
      Object.freeze({ id: 'far', label: '靠近入口', x: 300, y: 330 })
    ]),
    yield: Object.freeze([
      Object.freeze({ id: 'left', label: '通道左侧', x: 195, y: 250 }),
      Object.freeze({ id: 'right', label: '通道右侧', x: 405, y: 250 })
    ])
  }),
  roles: Object.freeze([
    Object.freeze({ id: 'arrive', name: '来者', note: '走到空椅附近，不需要坐下。' }),
    Object.freeze({ id: 'hold', name: '守位', note: '在场，但不替来者决定。' })
  ]),
  cues: Object.freeze([
    Object.freeze({
      title: '留一段路',
      actor: 'arrive',
      action: '从入口走向空椅，在约定的停点停下。这一个位置，留给第二遍的来者。',
      still: '留在原处。不要靠近，也不必说话。',
      thought: '第一遍选停点；第二遍不重新选择。'
    }),
    Object.freeze({
      title: '让开一点',
      actor: 'hold',
      action: '从椅前让到约定的侧点，把通道留空。这个位置也留给下一遍。',
      still: '来者不动。不补台词，停留片刻。',
      thought: '第一遍选让路点；第二遍承接它。'
    }),
    Object.freeze({
      title: '看向别处',
      actor: 'arrive',
      action: '转身，看向空椅以外的一处。',
      still: '守位不动。让这次转身保持未说明。',
      thought: '没有一句台词替动作收尾。'
    }),
    Object.freeze({
      title: '把路走过',
      actor: 'hold',
      action: '从侧点折回椅前，再沿通道走到空椅旁边。',
      still: '来者留在原处。',
      thought: '同一条通道，换一个人走。'
    }),
    Object.freeze({
      title: '保留空处',
      actor: 'arrive',
      action: '沿原路回到入口。',
      still: '守位仍在椅旁。',
      thought: '到这里，椅子仍然空着。'
    }),
    Object.freeze({
      title: '重新站定',
      actor: 'hold',
      action: '从空椅旁回到椅前的守位起点。',
      still: '来者停在自己的起点。',
      thought: '两人回到各自角色开始的位置。'
    })
  ])
});
