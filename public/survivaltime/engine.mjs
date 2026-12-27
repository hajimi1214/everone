const THRESHOLD = 3250;
const WIDTHS = [1, 3, 7];
const STRIDES = [1, 2, 5, 10];

function validateModel(model) {
  if (!model || model.stepMinutes !== 6 || model.unit !== 'm' || model.datum !== 'MLLW' || !Array.isArray(model.rows) || model.rows.length < 1 || model.rows.length > 100000) throw new TypeError('需要完整、等间隔的六分钟 MLLW 米制档案。');
  for (const [index, row] of model.rows.entries()) {
    if (!row || row.index !== index || !Number.isSafeInteger(row.millimetres) || Math.abs(row.millimetres) > 1e8 || !Number.isSafeInteger(row.timestamp) || typeof row.time !== 'string') throw new TypeError('源索引、时间或毫米值无效。');
    if (index && row.timestamp - model.rows[index - 1].timestamp !== 360000) throw new TypeError('不跨过缺测点平滑或抽取。');
  }
}

function smoothRows(rows, width) {
  const radius = (width - 1) / 2;
  const points = [];
  for (let index = radius; index < rows.length - radius; index += 1) {
    const support = Array.from({ length: width }, (_, offset) => index - radius + offset);
    const sumMillimetres = support.reduce((sum, sourceIndex) => sum + rows[sourceIndex].millimetres, 0);
    points.push({ index, time: rows[index].time, timestamp: rows[index].timestamp, sumMillimetres, divisor: width, metres: sumMillimetres / (width * 1000), support });
  }
  return points;
}

function analyzeRule(points, width, stride, phase) {
  const samples = points.filter(point => point.index % stride === phase);
  const firstPosition = samples.findIndex(point => point.sumMillimetres >= THRESHOLD * width);
  const first = firstPosition < 0 ? null : samples[firstPosition];
  let maximum = null;
  let prefixMaximum = null;
  for (const [position, point] of samples.entries()) {
    if (!maximum || point.sumMillimetres > maximum.sumMillimetres) maximum = point;
    if (firstPosition >= 0 && position < firstPosition && (!prefixMaximum || point.sumMillimetres > prefixMaximum.sumMillimetres)) prefixMaximum = point;
  }
  const state = !samples.length ? 'no-supported-samples' : firstPosition === 0 ? 'already-above-at-first-supported' : first ? 'reached' : 'not-reached';
  return {
    id: `w${width}-s${stride}-p${phase}`, width, stride, phase, state, sampleCount: samples.length,
    coverage: { firstIndex: samples[0]?.index ?? null, lastIndex: samples.at(-1)?.index ?? null, firstTime: samples[0]?.time ?? null, lastTime: samples.at(-1)?.time ?? null, edgeExcluded: width - 1 },
    first, previous: firstPosition > 0 ? samples[firstPosition - 1] : null, prefixMaximum, maximum
  };
}

export function analyzeRuleFamily(model) {
  validateModel(model);
  const rules = [];
  for (const width of WIDTHS) {
    const points = smoothRows(model.rows, width);
    for (const stride of STRIDES) {
      for (let phase = 0; phase < stride; phase += 1) rules.push(analyzeRule(points, width, stride, phase));
    }
  }
  const detections = rules.filter(rule => rule.state === 'reached');
  return {
    thresholdMillimetres: THRESHOLD, thresholdMetres: THRESHOLD / 1000, rules,
    summary: { total: rules.length, detected: detections.length, notReached: rules.filter(rule => rule.state === 'not-reached').length, unsupported: rules.filter(rule => rule.state === 'no-supported-samples').length, alreadyAbove: rules.filter(rule => rule.state === 'already-above-at-first-supported').length, firstTimes: [...new Set(detections.map(rule => rule.first.time))].sort() },
    baselineId: 'w1-s1-p0',
    processingOrder: '先在原六分钟网格作完整窗口的居中算术平均，再保留原 index % stride === phase 的中心点，最后用 sumMillimetres >= 3250 × width 判定。边缘不补值，相位不重新锚定，均值不先四舍五入。',
    boundary: '54 项是明确列举的读取规则，不是随机样本；检出比例不是概率，同一幸存时间不是时间置信区间。只讨论此快照内处理后样本首次达到 3.25 m MLLW；不是连续水位的首达时刻、洪水影响、气象成因或预警。居中窗口使用未来观测，仅供离线回看。首个有效点已达标时不称交叉；无有效点与有效点均未达到分开记录。'
  };
}
