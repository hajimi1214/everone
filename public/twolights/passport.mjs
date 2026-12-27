import { evaluatePair } from './spectra.mjs';

const ROWS = 16;
const COLUMNS = 16;
const TILE_SIZE = 32;
const BOUNDARY = [
  '这是 380–780 nm、5 nm 的有限格点模型；计算反射谱不是实测颜料，不保证实际显示器、相机、印刷或人眼复现。',
  '两图仅为 D65 与 A 两端的 sRGB 屏幕预览，未做色适应；SVG 不是可在真实灯照下复现的反射谱，Y 差不是感知色差。',
].join('\n');

function escapeXml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function numberLabel(value) {
  return Number.isFinite(value) ? value.toExponential(5) : '未提供';
}

function textLine(content, x, y, size = 13, attributes = '') {
  return `<text x="${x}" y="${y}" font-size="${size}"${attributes}>${escapeXml(content)}</text>`;
}

function residual(pair) {
  return Math.max(...pair.a.xyz.map((value, index) => Math.abs(value - pair.b.xyz[index])));
}

function patternPanel(pair, bCells, x, illuminant) {
  const cells = Array.from({ length: ROWS * COLUMNS }, (_unused, index) => {
    const spectrum = bCells.has(index) ? 'b' : 'a';
    const fill = `rgb(${pair[spectrum].rgb.join(', ')})`;
    return `<rect data-tile="${index}" data-spectrum="${spectrum}" x="${x + (index % COLUMNS) * TILE_SIZE}" y="${156 + Math.floor(index / COLUMNS) * TILE_SIZE}" width="${TILE_SIZE}" height="${TILE_SIZE}" fill="${fill}"/>`;
  }).join('');
  const heading = illuminant === 'd65' ? 'D65 · blend 0' : 'A · blend 1';
  const metric = illuminant === 'd65'
    ? `XYZ 最大匹配残差：${numberLabel(residual(pair))}`
    : `Y 差（谱 A − 谱 B）：${numberLabel(pair.yDifference)}`;
  const clipping = `sRGB 裁切：谱 A ${pair.a.outOfGamut ? '是' : '否'} · 谱 B ${pair.b.outOfGamut ? '是' : '否'}（逐通道裁剪）`;
  return `<g data-illuminant="${illuminant}" data-blend="${pair.blend}">`
    + textLine(heading, x, 111, 21) + textLine(metric, x, 136)
    + cells + textLine(clipping, x, 691) + '</g>';
}

function spectrumChart(model, solution) {
  const colors = ['#9b4e21', '#285c92'];
  const curves = [solution.reflectanceA, solution.reflectanceB].map((values, curveIndex) => {
    const points = values.map((value, index) => {
      const x = 80 + (model.wavelengths[index] - 380) / 400 * 1080;
      const y = 906 - value * 116;
      return `${x.toFixed(2)},${y.toFixed(3)}`;
    }).join(' ');
    return `<polyline data-spectrum="${curveIndex === 0 ? 'a' : 'b'}" points="${points}" fill="none" stroke="${colors[curveIndex]}" stroke-width="1.8"/>`;
  }).join('');
  const horizontal = [0, 0.5, 1].map(value => {
    const y = 906 - value * 116;
    return `<path d="M80 ${y}H1160" stroke="#d7cdbb" stroke-width="0.7"/>`
      + textLine(value, 69, y + 4, 11, ' text-anchor="end"');
  }).join('');
  const wavelengths = [380, 480, 580, 680, 780].map(value => {
    const x = 80 + (value - 380) / 400 * 1080;
    const anchor = value === 380 ? 'start' : value === 780 ? 'end' : 'middle';
    return textLine(`${value} nm`, x, 924, 11, ` text-anchor="${anchor}"`);
  }).join('');
  return '<g id="passport-spectra">' + textLine('计算反射谱 / Reflectance（纵轴 0–1）', 40, 771, 15)
    + textLine('谱 A', 1000, 771, 14, ` fill="${colors[0]}"`)
    + textLine('谱 B', 1100, 771, 14, ` fill="${colors[1]}"`)
    + horizontal + curves + wavelengths + '</g>';
}

export function createSpectralPassport(manifest, model, solution, tiles) {
  if (!Array.isArray(tiles) || tiles.length !== ROWS * COLUMNS
    || Array.from(tiles).some(value => typeof value !== 'boolean')) {
    throw new TypeError('图案必须恰好包含 256 个布尔值。');
  }
  if (!manifest || !Array.isArray(manifest.sources) || !manifest.grid
    || typeof manifest.grid !== 'object' || Array.isArray(manifest.grid)) {
    throw new TypeError('请提供完整的来源清单和波长网格。');
  }
  evaluatePair(model, solution, 0);
  return JSON.parse(JSON.stringify({
    schemaVersion: 2,
    work: 'Two Lights / 异照',
    source: manifest.sources,
    grid: { ...manifest.grid, weights: model.weights, wavelengths: model.wavelengths },
    model,
    pattern: { rows: ROWS, columns: COLUMNS, bCells: tiles.flatMap((value, index) => value ? [index] : []) },
    solution,
    license: {
      name: 'CC BY-SA 4.0',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      attribution: 'CIE（国际照明委员会），CIE 1931 2° 标准观察者、标准光源 D65 与 A。',
      modifications: '抽取81点、梯形积分、归一化矩阵、计算反射谱、sRGB预览。',
    },
    boundary: BOUNDARY,
  }));
}

export function renderPassportSvg(passport) {
  const pattern = passport?.pattern;
  if (passport?.schemaVersion !== 2 || pattern?.rows !== ROWS || pattern?.columns !== COLUMNS
    || !Array.isArray(pattern.bCells) || Array.from(pattern.bCells).some(index => (
      !Number.isInteger(index) || index < 0 || index >= ROWS * COLUMNS
    )) || new Set(pattern.bCells).size !== pattern.bCells.length) {
    throw new Error('请提供版本 2、16×16 且含有效 bCells 的光谱护照。');
  }
  const { model, solution, license } = passport;
  const underD65 = evaluatePair(model, solution, 0);
  const underA = evaluatePair(model, solution, 1);
  const bCells = new Set(pattern.bCells);
  const equalEnergyResidual = Math.max(...model.matrices.e.map(row => Math.abs(row.reduce(
    (sum, value, index) => sum + value * (solution.reflectanceA[index] - solution.reflectanceB[index]), 0,
  ))));
  const matching = solution.options?.matchEqualEnergy;
  const equalEnergyState = matching === true ? '已加入 XYZ 等式'
    : matching === false ? '未加入匹配约束' : '未提供约束记录';
  const boundaries = passport.boundary.split('\n').map((line, index) => textLine(line, 40, 947 + index * 19, 12)).join('');
  const sources = passport.source.map((source, index) => (
    `<a href="${escapeXml(`https://doi.org/${source.doi}`)}">`
    + textLine(`${source.id} · DOI ${source.doi}`, 40, 1020 + index * 20, 12) + '</a>'
  )).join('');
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1160" viewBox="0 0 1200 1160" role="img" aria-labelledby="passport-title passport-description">'
    + `<title id="passport-title">${escapeXml(passport.work)} — 光谱护照</title>`
    + `<desc id="passport-description">${escapeXml(passport.boundary)}</desc>`
    + `<metadata id="twolights-passport">${escapeXml(JSON.stringify(passport))}</metadata>`
    + '<path d="M0 0H1200V1160H0Z" fill="#f5efe3"/>'
    + '<g font-family="sans-serif" fill="#282c35">'
    + textLine('异照 / Two Lights — 光谱护照', 40, 47, 28)
    + textLine('CIE 1931 2° · 380–780 nm · 81 点 · 梯形积分 · 各光源理想白 Y = 1', 40, 75, 14)
    + patternPanel(underD65, bCells, 40, 'd65') + patternPanel(underA, bCells, 648, 'a')
    + textLine(`数学等能 E（非实测光源）：${equalEnergyState} · XYZ 最大残差 ${numberLabel(equalEnergyResidual)}`, 40, 718)
    + textLine(`数值对偶差距 / dual gap：${numberLabel(solution.optimization?.gap)}（双精度有限格点值，非连续光谱或实物最优保证）`, 40, 741)
    + spectrumChart(model, solution) + boundaries
    + textLine(license.attribution, 40, 985, 12)
    + `<a href="${escapeXml(license.url)}">${textLine(`${license.name} · ${license.url}`, 40, 1002, 12)}</a>`
    + sources + textLine(`修改声明：${license.modifications}`, 40, 1084, 12)
    + textLine('完整来源 URL、SHA-256、三组 3×81 矩阵、数值解与图案均保留在 metadata JSON。', 40, 1106, 12)
    + '</g></svg>';
}
