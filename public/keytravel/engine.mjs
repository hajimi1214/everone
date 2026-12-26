export const DATA_SHA256 = '755bf1d28fe1b12699fa4d53fa246353520fc09a9a6f7138d481b284346dec69';
export const SOURCE_COMMIT = '279e3dd3a6f428a273b00b3203e36f3ed965cac9';
export const GF_MM_TO_MJ = 0.00980665;
export const BOUNDS = Object.freeze({ minDisplacementMm: 0, maxDisplacementMm: 4.085, minForceCapGf: 0, maxForceCapGf: 130 });

const LIMITATIONS = Object.freeze([
  '仅有一个轴体的一条已发布、位移控制的校正下压路径；818 点不是总体样本。',
  '阈值只检查 x ≤ d 的已记录测点，严格大于 C 才算超阈；未超阈不证明未采样位置也在阈值内。',
  '点间终点、折线前缀核对和梯形功采用分段线性假设；首次超阈的记录括点不是精确越线位置。',
  '没有时间轴、采样周期或按压速度；不推断人体可达性、舒适度、疲劳、人体工学或安全性。',
  '保留源起点 0 mm / 0.28 gf；不归零、不平滑、不裁剪源曲线，末端不另称触底位置。',
  'JavaScript 数值计算及显示位数不代表测量精度；源提交不是已确认的采集日期。'
]);

function decimalInteger(value, places) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    throw new TypeError('测点必须保留非负、有限的源十进制文本。');
  }
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > places) throw new RangeError('测点精度与固定切片不符。');
  const integer = Number(whole) * 10 ** places + Number(fraction.padEnd(places, '0'));
  if (!Number.isSafeInteger(integer)) throw new RangeError('测点超出数值范围。');
  return integer;
}

export function validateDataset(raw) {
  if (!raw || raw.schemaVersion !== 1 || raw.id !== 'bluepylons-zealios-v2-65g-remeasured-downstroke'
    || raw.license !== 'CC-BY-4.0' || raw.licenseUrl !== 'https://creativecommons.org/licenses/by/4.0/'
    || raw.source?.creator !== 'bluepylons' || raw.source.commit !== SOURCE_COMMIT
    || raw.source.file !== 'Zealios-V2-65g-remeasured.ods' || raw.source.bytes !== 119161
    || raw.source.license !== raw.license || raw.source.licenseUrl !== raw.licenseUrl
    || typeof raw.source.attribution !== 'string' || !raw.source.attribution.includes(SOURCE_COMMIT)
    || raw.source.sha256 !== '9c41f59a38a1b3e8ff209a2f546a657ea4a61f5172c2736fd2a97e7bea85ce1e'
    || raw.source.licenseEvidence?.line !== 11
    || raw.selection?.worksheet !== 'Sheet1' || raw.selection.range !== 'F3:G820'
    || raw.selection.sectionHeading !== 'Corrected Downstroke'
    || raw.selection.axis !== 'displacement, not time' || raw.selection.pointCount !== 818
    || raw.selection.headerCells?.F2 !== 'X (mm)' || raw.selection.headerCells?.G2 !== 'Force (gf)'
    || JSON.stringify(raw.selection.columns) !== JSON.stringify(['sourceRow', 'displacementMm', 'forceGf'])
    || !Array.isArray(raw.points) || raw.points.length !== 818) {
    throw new TypeError('数据必须是署名完整、818 点的固定校正下压切片。');
  }
  const points = raw.points.map((entry, index) => {
    if (!Array.isArray(entry) || entry.length !== 3 || entry[0] !== index + 3) {
      throw new RangeError('测点原表格行必须从 3 连续到 820，不得缺失或重排。');
    }
    const displacementMilliMm = decimalInteger(entry[1], 3);
    const forceCentiGf = decimalInteger(entry[2], 2);
    if (displacementMilliMm !== index * 5 || forceCentiGf > 13000
      || (index === 0 && forceCentiGf !== 28) || (index === 817 && forceCentiGf !== 12321)) {
      throw new RangeError('测点位移、力或端点与固定切片范围不符。');
    }
    return {
      sourceRow: entry[0],
      displacementMm: displacementMilliMm / 1000,
      forceGf: forceCentiGf / 100,
      rawDisplacementMm: entry[1],
      rawForceGf: entry[2]
    };
  });
  return {
    schemaVersion: raw.schemaVersion, id: raw.id, license: raw.license, licenseUrl: raw.licenseUrl,
    source: structuredClone(raw.source), selection: structuredClone(raw.selection), points,
    domain: { minimumMm: points[0].displacementMm, maximumMm: points.at(-1).displacementMm },
    maximumForceGf: Math.max(...points.map(point => point.forceGf))
  };
}

function analyzeValidated(dataset, { distanceMm = 2, capGf = 50 } = {}) {
  if (!Number.isFinite(distanceMm) || distanceMm < dataset.domain.minimumMm || distanceMm > dataset.domain.maximumMm) {
    throw new RangeError('终点 d 必须是 0–4.085 mm 之间的有限数值。');
  }
  if (!Number.isFinite(capGf) || capGf < 0 || capGf > BOUNDS.maxForceCapGf) {
    throw new RangeError('阈值 C 必须是 0–130 gf 之间的有限数值。');
  }
  const { points } = dataset;
  const upperIndex = points.findIndex(point => point.displacementMm >= distanceMm);
  const upper = points[upperIndex];
  const measured = upper.displacementMm === distanceMm;
  const lastIndex = measured ? upperIndex : upperIndex - 1;
  const last = points[lastIndex];
  const forceGf = measured ? upper.forceGf : last.forceGf
    + (upper.forceGf - last.forceGf) * (distanceMm - last.displacementMm) / (upper.displacementMm - last.displacementMm);
  const endpoint = {
    displacementMm: distanceMm, forceGf, measured, sourceRow: measured ? upper.sourceRow : null,
    bracket: measured ? [upper, upper] : [last, upper]
  };
  let measuredPeak = points[0];
  let firstAboveCap = null;
  let twiceAreaUnits = 0;
  for (let index = 0; index <= lastIndex; index += 1) {
    const point = points[index];
    if (point.forceGf > measuredPeak.forceGf) measuredPeak = point;
    if (firstAboveCap === null && point.forceGf > capGf) {
      firstAboveCap = { before: index === 0 ? null : points[index - 1], after: point };
    }
    if (index > 0) {
      twiceAreaUnits += 5 * (decimalInteger(points[index - 1].rawForceGf, 2) + decimalInteger(point.rawForceGf, 2));
    }
  }
  const prefixPeak = !measured && forceGf > measuredPeak.forceGf
    ? { displacementMm: distanceMm, forceGf, measured: false, sourceRow: null }
    : { ...measuredPeak, measured: true };
  const partialGfMm = measured ? 0 : (distanceMm - last.displacementMm) * (last.forceGf + forceGf) / 2;
  const gfMm = twiceAreaUnits / 200000 + partialGfMm;
  return {
    distanceMm, capGf, endpoint, measuredPeak, prefixPeak, measuredPrefixCount: lastIndex + 1,
    endpointWithinCap: forceGf <= capGf,
    sampledPrefixWithinCap: firstAboveCap === null,
    polylinePrefixWithinCap: prefixPeak.forceGf <= capGf,
    firstAboveCap,
    work: {
      gfMm, millijoules: gfMm * GF_MM_TO_MJ,
      method: 'Trapezoid sum on the piecewise-linear force/displacement path, including any partial final interval; JavaScript floating-point output.',
      includesInterpolatedEndpoint: !measured, startMm: dataset.domain.minimumMm, endMm: distanceMm
    }
  };
}

export function analyzePath(raw, options) {
  return analyzeValidated(validateDataset(raw), options);
}

export function createPathReport(raw, options) {
  const dataset = validateDataset(raw);
  return {
    format: 'everone-keytravel-readout', schemaVersion: 1, datasetId: dataset.id,
    license: dataset.license, licenseUrl: dataset.licenseUrl,
    source: dataset.source, selection: dataset.selection,
    dataFile: 'data.json', dataSha256: DATA_SHA256,
    timeAxis: { available: false, policy: 'No timestamps or sampling rate inferred.' },
    derivation: 'EVERONE 行程账 / Load path: selected endpoint, recorded-prefix witnesses and trapezoid work; no endorsement by the measurement author is implied.',
    readout: analyzeValidated(dataset, options), limitations: [...LIMITATIONS]
  };
}
