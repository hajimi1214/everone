const THREADS = ['A', 'B'];
const OPERATIONS = ['read', 'check', 'write'];
const MODES = ['race', 'mutex', 'atomic'];

function validateMode(mode) {
  if (!MODES.includes(mode)) throw new TypeError('模式必须是 race、mutex 或 atomic。');
}

function snapshot(state) {
  return {
    balance: state.balance,
    successCount: state.successCount,
    threads: { A: { ...state.threads.A }, B: { ...state.threads.B } }
  };
}

function raceOrders() {
  const orders = [];
  const next = { A: 0, B: 0 };
  function visit(order) {
    if (order.length === 6) {
      orders.push(order);
      return;
    }
    for (const thread of THREADS) {
      if (next[thread] === OPERATIONS.length) continue;
      const id = thread + '.' + OPERATIONS[next[thread]];
      next[thread] += 1;
      visit([...order, id]);
      next[thread] -= 1;
    }
  }
  visit([]);
  return orders;
}

function replay(order) {
  const state = {
    balance: 1,
    successCount: 0,
    threads: { A: { readValue: null, passed: null }, B: { readValue: null, passed: null } }
  };
  const events = order.map(id => {
    const [thread, op] = id.split('.');
    const before = snapshot(state);
    const local = state.threads[thread];
    let description;
    if (op === 'read') {
      local.readValue = state.balance;
      description = '读取余额 ' + local.readValue + '，存入私有值';
    } else if (op === 'check') {
      local.passed = local.readValue > 0;
      description = '检查私有值 ' + local.readValue + ' > 0：' + (local.passed ? '通过' : '未通过');
    } else if (op === 'write') {
      if (local.passed) {
        state.balance = local.readValue - 1;
        state.successCount += 1;
      }
      description = local.passed
        ? '按私有值 ' + local.readValue + ' 写入余额 ' + state.balance + '，记一次成功'
        : '检查未通过，跳过写入';
    } else if (op === 'atomic') {
      local.readValue = state.balance;
      local.passed = state.balance === 1;
      if (local.passed) {
        state.balance = 0;
        state.successCount += 1;
      }
      description = '原子 CAS(1 → 0)：' + (local.passed ? '成功，记一次成功' : '失败，余额保持 ' + state.balance);
    }
    const after = snapshot(state);
    return {
      id, thread, op,
      label: '线程 ' + thread + ' · ' + description,
      beforeBalance: before.balance,
      afterBalance: after.balance,
      readValue: local.readValue,
      passed: local.passed,
      successCount: state.successCount,
      before, after,
      invariantHolds: after.balance + after.successCount === 1
    };
  });
  return {
    events,
    finalBalance: state.balance,
    successCount: state.successCount,
    invariantHolds: events.every(event => event.invariantHolds)
  };
}

function summaryOf(schedules) {
  const safeCount = schedules.filter(schedule => schedule.invariantHolds).length;
  return { scheduleCount: schedules.length, safeCount, unsafeCount: schedules.length - safeCount };
}

function precedes(schedule, before, after) {
  const beforeIndex = schedule.events.findIndex(event => event.id === before);
  const afterIndex = schedule.events.findIndex(event => event.id === after);
  if (beforeIndex < 0 || afterIndex < 0) throw new TypeError('轨迹缺少约束事件。');
  return beforeIndex < afterIndex;
}

function minimumRepair(schedules) {
  if (!schedules.length) return { minimumEdgeCount: null, witnesses: [] };
  if (schedules.every(schedule => schedule.invariantHolds)) return { minimumEdgeCount: 0, witnesses: [] };
  const witnesses = [];
  for (const thread of THREADS) {
    const other = thread === 'A' ? 'B' : 'A';
    for (const beforeOp of OPERATIONS) {
      for (const afterOp of OPERATIONS) {
        const before = thread + '.' + beforeOp;
        const after = other + '.' + afterOp;
        const retained = schedules.filter(schedule => precedes(schedule, before, after));
        if (!retained.length || retained.some(schedule => !schedule.invariantHolds)) continue;
        witnesses.push({ before, after, ...summaryOf(retained) });
      }
    }
  }
  return { minimumEdgeCount: witnesses.length ? 1 : null, witnesses };
}

function analysisOf(mode, schedules) {
  return {
    mode, schedules,
    summary: summaryOf(schedules),
    witness: schedules.find(schedule => !schedule.invariantHolds) ?? null,
    repair: mode === 'race' ? minimumRepair(schedules) : null
  };
}

export function analyzeInterleave(mode = 'race') {
  validateMode(mode);
  const orders = mode === 'race' ? raceOrders() : [THREADS, [...THREADS].reverse()].map(order =>
    order.flatMap(thread => (mode === 'atomic' ? ['atomic'] : OPERATIONS).map(op => thread + '.' + op))
  );
  return analysisOf(mode, orders.map(replay));
}

export function applyOrderConstraint(analysis, before, after) {
  if (!analysis || !Array.isArray(analysis.schedules)) throw new TypeError('需要交错分析结果。');
  validateMode(analysis.mode);
  const operations = analysis.mode === 'atomic' ? ['atomic'] : OPERATIONS;
  const ids = THREADS.flatMap(thread => operations.map(op => thread + '.' + op));
  if (!ids.includes(before) || !ids.includes(after) || before === after) {
    throw new TypeError('约束必须连接当前模式中两个不同的事件 ID。');
  }
  const schedules = analysis.schedules.filter(schedule => precedes(schedule, before, after));
  return analysisOf(analysis.mode, structuredClone(schedules));
}
