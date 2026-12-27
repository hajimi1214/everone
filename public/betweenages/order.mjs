import { approximate, compare, decimal, exact, subtract } from './rational.mjs';

export function auditControlOrder(source) {
  if (!Array.isArray(source) || source.length < 2 || source.length > 64) throw new RangeError('需要 2–64 个完整控制点。');
  const ids = new Set();
  const controls = Array.from(source, control => {
    if (!control || typeof control.id !== 'string' || !control.id || ids.has(control.id)) throw new TypeError('控制点 ID 必须非空且唯一。');
    ids.add(control.id);
    if (![control.depth, control.lower, control.upper].every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7) || control.depth < 0 || control.lower > control.upper) throw new TypeError('控制点必须具有有效深度与年龄闭区间。');
    return structuredClone(control);
  }).sort((first, second) => first.depth - second.depth || first.id.localeCompare(second.id));
  let pair = null;
  let largestGap = null;
  for (const shallow of controls) {
    for (const deep of controls) {
      if (shallow.id === deep.id || shallow.depth > deep.depth || shallow.lower <= deep.upper) continue;
      const gap = subtract(decimal(shallow.lower), decimal(deep.upper));
      if (!largestGap || compare(gap, largestGap) > 0) {
        largestGap = gap;
        pair = { shallow, deep, gap: approximate(gap), gapExact: exact(gap), lowerRequirement: shallow.lower, upperLimit: deep.upper };
      }
    }
  }
  const boundary = '区间视为硬边界、年龄随深度非递减时的共同可行性；这是选定模型与已发表区间的冲突，不是测年错误、样本污染、重沉积或事件原因的诊断。没有自动剔除、更正或重校准任何记录。';
  if (pair) return { status: 'incompatible', controls, pair, witness: null, boundary };
  const grouped = new Map();
  for (const control of controls) {
    const node = grouped.get(control.depth) ?? { depth: control.depth, lower: -Infinity, upper: Infinity, ids: [] };
    node.lower = Math.max(node.lower, control.lower);
    node.upper = Math.min(node.upper, control.upper);
    node.ids.push(control.id);
    grouped.set(control.depth, node);
  }
  let age = -Infinity;
  const witness = [...grouped.values()].map(node => { age = Math.max(age, node.lower); return { depth: node.depth, age, controlIds: node.ids }; });
  return { status: 'compatible', controls, pair: null, witness, boundary };
}
