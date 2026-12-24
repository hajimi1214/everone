const COLUMN_NAMES = ['test_time_millisecond', 'voltage_volt', 'current_ampere', 'cycle_dimensionless'];

function insist(condition, message) {
  if (!condition) throw new Error(message);
}

export function parseMeasurement(text) {
  insist(typeof text === 'string' && text.length > 0 && text.length <= 2_000_000, '实测文件为空或超过 2 MB。');
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  insist(lines.length >= 3 && lines.length <= 10_001, '实测点数必须为 2–10,000。');
  insist(lines[0].split('\t').every((column, index) => column === COLUMN_NAMES[index]) && lines[0].split('\t').length === COLUMN_NAMES.length, '数据列与公开原始文件格式不符。');
  const rows = lines.slice(1).map((line, index) => {
    const cells = line.split('\t').map(Number);
    insist(cells.length === COLUMN_NAMES.length && cells.every(Number.isFinite), '第 ' + (index + 2) + ' 行数据格式错误。');
    const [timeMilliseconds, voltageVolts, currentAmperes, cycle] = cells;
    insist(timeMilliseconds >= 0 && voltageVolts > 0 && cycle === 1, '仅接受非负时戳、正电压及来源中的第一个循环。');
    if (index > 0) insist(timeMilliseconds > Number(lines[index].split('\t')[0]), '原始毫秒时间戳须严格递增。');
    return { timeMilliseconds, voltageVolts, currentAmperes };
  });
  const gaps = rows.slice(1).map((row, index) => row.timeMilliseconds - rows[index].timeMilliseconds);
  const minimumVoltage = Math.min(...rows.map((row) => row.voltageVolts));
  const maximumVoltage = Math.max(...rows.map((row) => row.voltageVolts));
  return {
    rows,
    coverage: {
      pointCount: rows.length,
      startMilliseconds: rows[0].timeMilliseconds,
      endMilliseconds: rows.at(-1).timeMilliseconds,
      minimumVoltage,
      maximumVoltage,
      minimumGapMilliseconds: Math.min(...gaps),
      maximumGapMilliseconds: Math.max(...gaps),
      uniformOneSecondSamples: gaps.every((gap) => gap === 1000),
      irregularGapCount: gaps.filter((gap) => gap !== 1000).length
    }
  };
}

function segmentIntegral(before, after, terminalTime, terminalCurrent) {
  return -(before.currentAmperes + terminalCurrent) * (terminalTime - before.timeMilliseconds) / 2 / 3_600_000 * 1000;
}

function crossing(rows, cutoffVolts) {
  for (let index = 1; index < rows.length; index += 1) {
    const before = rows[index - 1];
    const after = rows[index];
    if (before.voltageVolts > cutoffVolts && after.voltageVolts <= cutoffVolts) {
        if (after.voltageVolts === cutoffVolts) {
          let sampledCharge = 0;
          for (let point = 1; point <= index; point += 1) sampledCharge += segmentIntegral(rows[point - 1], rows[point], rows[point].timeMilliseconds, rows[point].currentAmperes);
          return { status: 'exact-recorded-point', cutoffVolts, elapsedHours: after.timeMilliseconds / 3_600_000, chargeMilliampHours: sampledCharge, pointIndex: index };
        }
      const fraction = (cutoffVolts - before.voltageVolts) / (after.voltageVolts - before.voltageVolts);
      const timeMilliseconds = before.timeMilliseconds + fraction * (after.timeMilliseconds - before.timeMilliseconds);
      const currentAmperes = before.currentAmperes + fraction * (after.currentAmperes - before.currentAmperes);
      let chargeMilliampHours = 0;
      for (let point = 1; point < index; point += 1) chargeMilliampHours += segmentIntegral(rows[point - 1], rows[point], rows[point].timeMilliseconds, rows[point].currentAmperes);
      chargeMilliampHours += segmentIntegral(before, after, timeMilliseconds, currentAmperes);
      return {
        status: 'interpolated-crossing',
        cutoffVolts,
        elapsedHours: timeMilliseconds / 3_600_000,
        chargeMilliampHours,
        bracket: {
          previousPointIndex: index - 1,
          nextPointIndex: index,
          previousTimeMilliseconds: before.timeMilliseconds,
          nextTimeMilliseconds: after.timeMilliseconds,
          previousVoltageVolts: before.voltageVolts,
          nextVoltageVolts: after.voltageVolts,
          interpolationFraction: fraction
        }
      };
    }
    if (before.voltageVolts === cutoffVolts) return {
      status: 'exact-recorded-point',
      cutoffVolts,
      elapsedHours: before.timeMilliseconds / 3_600_000,
      chargeMilliampHours: null,
      pointIndex: index - 1
    };
  }
  return { status: 'outside-observed-crossing', cutoffVolts, elapsedHours: null, chargeMilliampHours: null };
}

export function analyzeCutoffs(measurementData, input) {
  insist(measurementData && Array.isArray(measurementData.rows) && measurementData.rows.length > 1, '需要完整校验的实测点。');
  insist(input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).length === 2 && Object.hasOwn(input, 'firstVolts') && Object.hasOwn(input, 'secondVolts'), '请输入两个截止电压。');
  for (const value of [input.firstVolts, input.secondVolts]) {
    insist(Number.isFinite(value) && value >= measurementData.coverage.minimumVoltage && value <= measurementData.coverage.maximumVoltage, '截止电压只能位于这次记录的实际覆盖范围 ' + measurementData.coverage.minimumVoltage.toFixed(4) + '–' + measurementData.coverage.maximumVoltage.toFixed(4) + ' V；不外推。');
  }
  const thresholds = [...new Set([input.firstVolts, input.secondVolts])].sort((a, b) => b - a).map((volts) => crossing(measurementData.rows, volts));
  const difference = thresholds.length === 2 && thresholds.every((item) => item.status === 'interpolated-crossing' || item.status === 'exact-recorded-point')
    ? { elapsedHours: thresholds[1].elapsedHours - thresholds[0].elapsedHours, chargeMilliampHours: thresholds[1].chargeMilliampHours - thresholds[0].chargeMilliampHours, comparison: 'lower cutoff minus higher cutoff' }
    : null;
  return { thresholds, difference, integration: 'recorded-millisecond timestamps; trapezoidal current integral; linear interpolation only between the adjacent measured samples that bracket a downward voltage crossing', sourcePointCount: measurementData.rows.length };
}

export function cutoffSvg(measurementData, analysis, width = 960, height = 430) {
  insist(Number.isInteger(width) && width >= 400 && width <= 1800 && Number.isInteger(height) && height >= 260 && height <= 1000, '图形宽高超出 400–1800 × 260–1000。');
  insist(analysis && Array.isArray(analysis.thresholds), '缺少经计算的阈值。');
  const rows = measurementData.rows;
  const firstTime = rows[0].timeMilliseconds;
  const lastTime = rows.at(-1).timeMilliseconds;
  const minimumVoltage = measurementData.coverage.minimumVoltage;
  const maximumVoltage = measurementData.coverage.maximumVoltage;
  const margin = { left: 69, right: 23, top: 29, bottom: 46 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const x = (time) => margin.left + (time - firstTime) * plotWidth / (lastTime - firstTime);
  const y = (voltage) => margin.top + (maximumVoltage - voltage) * plotHeight / (maximumVoltage - minimumVoltage);
  const stride = Math.max(1, Math.ceil(rows.length / 1100));
  const points = rows.filter((_, index) => index % stride === 0 || index === rows.length - 1).map((row) => x(row.timeMilliseconds).toFixed(2) + ',' + y(row.voltageVolts).toFixed(2)).join(' ');
  let guides = '';
  for (let index = 0; index <= 4; index += 1) {
    const voltage = maximumVoltage - (maximumVoltage - minimumVoltage) * index / 4;
    guides += '<line x1="' + margin.left + '" y1="' + y(voltage) + '" x2="' + (width - margin.right) + '" y2="' + y(voltage) + '" stroke="#dce1d8"/><text x="' + (margin.left - 9) + '" y="' + (y(voltage) + 4) + '" text-anchor="end" fill="#54645a" font-size="11">' + voltage.toFixed(2) + ' V</text>';
  }
  let markers = '';
  for (const [index, result] of analysis.thresholds.entries()) {
    if (result.status !== 'interpolated-crossing' && result.status !== 'exact-recorded-point') continue;
    const exact = result.status === 'exact-recorded-point';
    const coordinateX = exact ? x(rows[result.pointIndex].timeMilliseconds) : x(result.elapsedHours * 3_600_000);
    const coordinateY = exact ? y(rows[result.pointIndex].voltageVolts) : y(result.cutoffVolts);
    const color = index ? '#9a694b' : '#315f52';
    const target = exact ? rows[result.pointIndex] : rows[result.bracket.nextPointIndex];
    const note = exact ? '精确实测点 #' + result.pointIndex : '实测点 ' + result.bracket.previousPointIndex + ' 与 ' + result.bracket.nextPointIndex + ' 之间';
    const label = result.cutoffVolts.toFixed(2) + ' V · ' + note;
    const labelX = Math.min(width - margin.right - label.length * 6.2, Math.max(margin.left, coordinateX + 7));
    const labelY = index === 0 ? Math.max(margin.top + 14, coordinateY - 12) : Math.min(height - margin.bottom - 5, coordinateY + 19);
    markers += '<line x1="' + coordinateX.toFixed(2) + '" y1="' + margin.top + '" x2="' + coordinateX.toFixed(2) + '" y2="' + (height - margin.bottom) + '" stroke="' + color + '" stroke-dasharray="4 4"/><circle cx="' + coordinateX.toFixed(2) + '" cy="' + coordinateY.toFixed(2) + '" r="4.5" fill="' + color + '"/><circle cx="' + x(target.timeMilliseconds).toFixed(2) + '" cy="' + y(target.voltageVolts).toFixed(2) + '" r="2.5" fill="#243830"><title>实测点 ' + (exact ? result.pointIndex : result.bracket.nextPointIndex) + ' · ' + target.voltageVolts.toFixed(7) + ' V</title></circle><text x="' + labelX.toFixed(2) + '" y="' + labelY.toFixed(2) + '" fill="' + color + '" font-size="12">' + label + '</text>';
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="以实测毫秒时戳绘制的单次电池放电曲线；截止点仅标在相邻实测数据之间"><rect width="100%" height="100%" fill="#f7f8f3"/>' + guides + '<polyline points="' + points + '" fill="none" stroke="#557263" stroke-width="2" stroke-linejoin="round"/>' + markers + '<text x="' + margin.left + '" y="' + (height - 13) + '" fill="#54645a" font-size="11">0 h</text><text x="' + (width - margin.right) + '" y="' + (height - 13) + '" text-anchor="end" fill="#54645a" font-size="11">' + (lastTime / 3_600_000).toFixed(2) + ' h · 本次记录终点</text></svg>';
}

export function createCutoffReport(attribution, measured, analysis, cutoffs, svg) {
  insist(attribution && typeof attribution.doi === 'string' && typeof attribution.license === 'string' && typeof attribution.sha256 === 'string', '完整来源标识与许可证不可缺失。');
  insist(measured && measured.coverage && Number.isInteger(measured.coverage.pointCount), '完整测量覆盖不可缺失。');
  insist(analysis && Array.isArray(analysis.thresholds) && analysis.thresholds.length >= 1 && typeof analysis.integration === 'string', '先完成对阈值的实测积分。');
  insist(cutoffs && typeof cutoffs === 'object' && Object.keys(cutoffs).length === 2 && Object.hasOwn(cutoffs, 'firstVolts') && Object.hasOwn(cutoffs, 'secondVolts') && Number.isFinite(cutoffs.firstVolts) && Number.isFinite(cutoffs.secondVolts), '请提供有效的两个截止电压。');
  insist(typeof svg === 'string' && svg.startsWith('<svg xmlns='), '可回放的 SVG 曲线证书不可缺失。');
  return {
    work: '截点 / Cutoff',
    evidence: 'one measured VARTA CR2032 discharge capture; not a population or product-life forecast',
    source: { ...attribution },
    cutoffVolts: { ...cutoffs },
    traceCoverage: { ...measured.coverage },
    analysis: { ...analysis },
    curveSvg: svg
  };
}
