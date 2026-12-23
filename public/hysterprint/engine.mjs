function requireRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label}必须是对象。`);
  }
}

function validateResolution(resolution) {
  if (!Number.isInteger(resolution) || resolution < 4 || resolution > 64) {
    throw new RangeError('印面分辨率必须是 4 到 64 的整数。');
  }
}

function validateDrive(drive) {
  if (!Number.isFinite(drive) || drive < -1 || drive > 1) {
    throw new RangeError('驱动必须是 −1 到 1 之间的有限数值。');
  }
}

function createCells(resolution) {
  return Array.from({ length: resolution * resolution }, (_unused, index) => {
    const column = index % resolution;
    const row = Math.floor(index / resolution);
    return row > column ? null : {
      alpha: -1 + 2 * (column + 1) / resolution,
      beta: -1 + 2 * row / resolution,
      state: 0
    };
  });
}

function advanceCells(cells, from, to) {
  let switchedOn = 0;
  let switchedOff = 0;
  let onCount = 0;
  for (const cell of cells) {
    if (cell === null) continue;
    if (to > from && cell.state === 0 && to >= cell.alpha) {
      cell.state = 1;
      switchedOn += 1;
    } else if (to < from && cell.state === 1 && to <= cell.beta) {
      cell.state = 0;
      switchedOff += 1;
    }
    onCount += cell.state;
  }
  return { switchedOn, switchedOff, onCount };
}

function appendDrive(imprint, drive) {
  const transition = {
    sequence: imprint.history.length + 1,
    from: imprint.drive,
    to: drive,
    ...advanceCells(imprint.cells, imprint.drive, drive)
  };
  imprint.drive = drive;
  imprint.onCount = transition.onCount;
  imprint.history.push(transition);
  return transition;
}

function replayValidatedDrives(drives, resolution) {
  const imprint = createImprint({ resolution });
  for (const drive of drives) appendDrive(imprint, drive);
  return imprint;
}

function validatedCopy(source) {
  requireRecord(source, '印面');
  if (source.schemaVersion !== 1) throw new RangeError('印面格式版本必须是 1。');
  validateResolution(source.resolution);
  validateDrive(source.drive);
  if (!Array.isArray(source.cells) || source.cells.length !== source.resolution * source.resolution) {
    throw new RangeError('印面必须完整覆盖分辨率平方个格子。');
  }
  if (!Array.isArray(source.history)) throw new TypeError('印面历史必须是数组。');

  let drive = -1;
  const drives = [];
  for (let index = 0; index < source.history.length; index += 1) {
    const event = source.history[index];
    requireRecord(event, '驱动记录');
    validateDrive(event.from);
    validateDrive(event.to);
    if (event.sequence !== index + 1 || event.from !== drive) {
      throw new RangeError('驱动历史必须从 −1 开始且序号与前后驱动连续。');
    }
    drives.push(event.to);
    drive = event.to;
  }
  const replayed = replayValidatedDrives(drives, source.resolution);
  for (let index = 0; index < source.history.length; index += 1) {
    const event = source.history[index];
    const expected = replayed.history[index];
    if (event.switchedOn !== expected.switchedOn || event.switchedOff !== expected.switchedOff
      || event.onCount !== expected.onCount) {
      throw new RangeError('驱动记录的开关数量与数学继电器规则不一致。');
    }
  }
  for (let index = 0; index < replayed.cells.length; index += 1) {
    const expected = replayed.cells[index];
    const cell = source.cells[index];
    if (expected === null) {
      if (cell !== null) throw new RangeError('三角区域外必须使用 null 掩模。');
      continue;
    }
    requireRecord(cell, '继电器单元');
    if (cell.alpha !== expected.alpha || cell.beta !== expected.beta
      || (cell.state !== 0 && cell.state !== 1)) {
      throw new RangeError('继电器阈值必须符合固定网格，状态只能是 0 或 1。');
    }
    if (cell.state !== expected.state) throw new RangeError('单元状态必须与完整驱动历史一致。');
  }
  if (source.drive !== replayed.drive || source.onCount !== replayed.onCount) {
    throw new RangeError('当前印面必须与完整驱动历史一致。');
  }
  return replayed;
}

export function createImprint(options = {}) {
  requireRecord(options, '印面选项');
  const { resolution = 32 } = options;
  validateResolution(resolution);
  return { schemaVersion: 1, resolution, drive: -1, cells: createCells(resolution), history: [], onCount: 0 };
}

export function moveDrive(imprint, drive) {
  validateDrive(drive);
  const next = validatedCopy(imprint);
  const transition = appendDrive(next, drive);
  return { imprint: next, transition: { ...transition } };
}

export function replayImprint(drives, options = {}) {
  requireRecord(options, '印面选项');
  const { resolution = 32 } = options;
  validateResolution(resolution);
  if (!Array.isArray(drives)) throw new TypeError('重放驱动必须是数组。');
  if (drives.length > 1024) throw new RangeError('一次批量重放最多接受 1024 笔驱动。');
  for (const drive of drives) validateDrive(drive);
  return replayValidatedDrives(drives, resolution);
}
