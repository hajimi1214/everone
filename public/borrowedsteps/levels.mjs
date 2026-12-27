function level(id, title, line, after, rows, starts, goals) {
  const cells = [];
  const floors = [];
  for (const [rowIndex, row] of rows.entries()) {
    for (const [columnIndex, symbol] of [...row].entries()) {
      if (symbol === '#') continue;
      cells.push({ x: columnIndex, y: rowIndex });
      floors.push(Number(symbol));
    }
  }
  const indexOf = (coordinates) => cells.findIndex((cell) => cell.x === coordinates[0] && cell.y === coordinates[1]);
  return Object.freeze({ id, title, line, after, width: rows[0].length, height: rows.length,
    cells: Object.freeze(cells.map(Object.freeze)), floors: Object.freeze(floors),
    starts: Object.freeze(starts.map(indexOf)), goals: Object.freeze(goals.map(indexOf)) });
}

export const LEVELS = Object.freeze([
  level('porch', '先让一步', '两个终点，都只隔一格。', '先到的人，也没有什么可占为己有。',
    ['000', '000'], [[0, 0], [2, 1]], [[1, 0], [1, 1]]),
  level('one-mark', '各自一笔', '最短的路，不能由同一个人走完。', '替对方打开的那格，仍然留在原地。',
    ['020', '121'], [[0, 1], [1, 1]], [[1, 0], [2, 1]]),
  level('two-promises', '交换地色', '这片窄地没有一格属于两个人。', '先借出一步，才有下一步。',
    ['112', '222'], [[1, 0], [1, 1]], [[0, 1], [2, 1]]),
  level('late-arrival', '迟到的门', '看起来已经到达的那一侧，还要让开。', '终点不是封口；有时必须离开它。',
    ['112', '122'], [[1, 0], [2, 0]], [[0, 0], [0, 1]]),
  level('under-arch', '桥下', '弯曲的旧路，不全认得新的脚步。', '出口的颜色，也许要先从里面铺起。',
    ['122', '120', '100'], [[0, 2], [2, 0]], [[1, 2], [0, 1]]),
  level('one-opening', '唯一的空处', '只有一格没有偏向任何人。', '空白不会替你保存走过的样子。',
    ['122', '110', '110'], [[1, 1], [2, 0]], [[2, 1], [0, 0]]),
  level('return-water', '回到水边', '两条路在角落相遇，不在中心相遇。', '对方留下的地面，成了你自己的桥。',
    ['212', '111', '101'], [[0, 2], [2, 0]], [[0, 0], [0, 1]]),
  level('courtyard', '四角没有路', '花园四周并不相通。', '穿过去的不是边界，是彼此借出的脚步。',
    ['#01#', '0101', '1212', '#12#'], [[3, 1], [1, 2]], [[0, 1], [0, 2]]),
  level('quiet-gate', '静门', '抵达之后，最后的一步也许还没发生。', '先经过对方，再从对方的痕迹中回来。',
    ['1122', '0#20', '22#2', '0021'], [[0, 0], [2, 0]], [[3, 1], [1, 0]]),
  level('two-lanterns', '两盏灯', '两盏灯之间，没有一条永远属于谁的路。', '来时改写的旧地，可能还是归途。',
    ['2110', '2#02', '22#1', '0210'], [[3, 2], [0, 0]], [[3, 1], [3, 0]]),
  level('long-river', '留下回身处', '这条河，要两个人分别走到终点。', '最终留下来的路，不属于任何一个人。',
    ['1221', '1#22', '01#1', '1021'], [[0, 0], [2, 3]], [[3, 1], [3, 0]])
]);
