import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import manifest from '../public/twolights/data.json' with { type: 'json' };
import { createSpectralPassport, renderPassportSvg } from '../public/twolights/passport.mjs';
import { evaluatePair, parseSpectralSources, solveSpectra } from '../public/twolights/spectra.mjs';

const texts = Object.fromEntries(await Promise.all(manifest.sources.map(async source => (
  [source.id, await readFile(new URL(`../public/twolights/${source.file}`, import.meta.url), 'utf8')]
))));
const model = parseSpectralSources(texts);
const solution = solveSpectra(model);
const tiles = Array.from({ length: 256 }, (_unused, index) => index % 3 === 0);

function decodeXml(value) {
  const entities = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
  return value.replace(/&(quot|apos|lt|gt|amp);/g, (_match, name) => entities[name]);
}

function attributes(markup) {
  return Object.fromEntries([...markup.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
}

test('passport preserves complete JSON evidence, detaches all inputs and rejects invalid tiles', () => {
  const localManifest = structuredClone(manifest);
  const localModel = structuredClone(model);
  const localSolution = structuredClone(solution);
  const localTiles = [...tiles];
  localManifest.sources[0].extra = { retained: true };
  localManifest.grid.integration = { method: 'trapezoid' };
  localModel.extra = { retained: ['model'] };
  localSolution.extra = { retained: ['solution'] };
  const passport = createSpectralPassport(localManifest, localModel, localSolution, localTiles);
  assert.equal(passport.schemaVersion, 2);
  assert.equal(passport.work, 'Two Lights / 异照');
  assert.deepEqual(passport.source, localManifest.sources);
  assert.deepEqual(passport.grid, { ...localManifest.grid, weights: model.weights, wavelengths: model.wavelengths });
  assert.deepEqual(passport.model, localModel);
  assert.deepEqual(passport.solution, localSolution);
  for (const name of ['d65', 'a', 'e']) {
    assert.equal(passport.model.matrices[name].length, 3);
    assert.ok(passport.model.matrices[name].every(row => row.length === 81));
  }
  assert.deepEqual(passport.pattern, { rows: 16, columns: 16, bCells: tiles.flatMap((value, index) => value ? [index] : []) });
  assert.equal(passport.license.name, 'CC BY-SA 4.0');
  assert.match(passport.license.attribution, /^CIE/);
  assert.equal(typeof passport.boundary, 'string');
  assert.deepEqual(JSON.parse(JSON.stringify(passport)), passport);
  const snapshot = JSON.stringify(passport);
  localManifest.sources[0].extra.retained = false;
  localManifest.grid.integration.method = 'changed';
  localModel.weights[0] = 100;
  localModel.wavelengths[0] = 100;
  localModel.matrices.e[0][0] = 100;
  localModel.extra.retained.push('changed');
  localSolution.reflectanceA[0] = 0.5;
  localSolution.optimization.dual.upper[0] = 100;
  localSolution.extra.retained.push('changed');
  localTiles[0] = !localTiles[0];
  assert.equal(JSON.stringify(passport), snapshot);
  const inputSnapshot = JSON.stringify([localManifest, localModel, localSolution, localTiles]);
  passport.source[0].extra.retained = 'changed';
  passport.grid.integration.method = 'changed again';
  passport.grid.weights[0] = -1;
  passport.grid.wavelengths[0] = -1;
  passport.model.matrices.d65[0][0] = -1;
  passport.model.extra.retained.push('passport');
  passport.solution.optimization.dual.equalityBasis[0][0] = -1;
  passport.solution.extra.retained.push('passport');
  passport.pattern.bCells.push(1);
  assert.equal(JSON.stringify([localManifest, localModel, localSolution, localTiles]), inputSnapshot);
  const sparse = [...tiles];
  delete sparse[12];
  for (const invalid of [tiles.slice(1), [...tiles, false], tiles.map(Number), sparse]) {
    assert.throws(() => createSpectralPassport(manifest, model, solution, invalid), /256.*布尔/);
  }
  const invalidModel = structuredClone(model);
  invalidModel.matrices.e[0].pop();
  assert.throws(() => createSpectralPassport(manifest, invalidModel, solution, tiles), /3×81/);
  assert.throws(() => createSpectralPassport(manifest, model, { ...solution, reflectanceB: [0.5] }, tiles), /81/);
});

test('SVG draws 512 bounded pixel tiles from separately recomputed D65 and A endpoints', () => {
  const passport = createSpectralPassport(manifest, model, solution, tiles);
  const inputSnapshot = JSON.stringify(passport);
  const svg = renderPassportSvg(passport);
  assert.equal(JSON.stringify(passport), inputSnapshot);
  assert.match(svg, /viewBox="0 0 1200 1160"/);
  assert.doesNotMatch(svg, /\btransform=/);
  const panels = [...svg.matchAll(/<g data-illuminant="(d65|a)" data-blend="([01])">([\s\S]*?)<\/g>/g)];
  assert.equal(panels.length, 2);
  let count = 0;
  const fills = [];
  for (const [panelIndex, panel] of panels.entries()) {
    assert.equal(panel[1], panelIndex === 0 ? 'd65' : 'a');
    assert.equal(Number(panel[2]), panelIndex);
    const expected = evaluatePair(model, solution, panelIndex);
    const cells = [...panel[3].matchAll(/<rect\b[^>]*\/>/g)].map(match => attributes(match[0]));
    assert.equal(cells.length, 256);
    assert.equal(new Set(cells.map(cell => `${cell.x},${cell.y}`)).size, 256);
    for (const [index, cell] of cells.entries()) {
      assert.equal(Number(cell['data-tile']), index);
      assert.equal(Number(cell.width), 32);
      assert.equal(Number(cell.height), 32);
      assert.equal(Number(cell.x), (panelIndex === 0 ? 40 : 648) + index % 16 * 32);
      assert.equal(Number(cell.y), 156 + Math.floor(index / 16) * 32);
      assert.ok(Number(cell.x) >= 0 && Number(cell.x) + 32 <= 1200);
      assert.ok(Number(cell.y) >= 0 && Number(cell.y) + 32 <= 1160);
      const spectrum = tiles[index] ? 'b' : 'a';
      assert.equal(cell['data-spectrum'], spectrum);
      assert.equal(cell.fill, `rgb(${expected[spectrum].rgb.join(', ')})`);
    }
    const clipping = `sRGB 裁切：谱 A ${expected.a.outOfGamut ? '是' : '否'} · 谱 B ${expected.b.outOfGamut ? '是' : '否'}`;
    assert.ok(decodeXml(panel[3]).includes(clipping));
    fills.push(cells.map(cell => cell.fill));
    count += cells.length;
  }
  assert.equal(count, 512);
  assert.notDeepEqual(fills[0], fills[1]);
  assert.ok(new Set(fills[1]).size > 1, 'A must visibly distinguish the two spectra');
  const curves = [...svg.matchAll(/<polyline\b[^>]*\/>/g)].map(match => attributes(match[0]));
  assert.equal(curves.length, 2);
  for (const curve of curves) {
    assert.equal(Number(curve['stroke-width']), 1.8);
    const points = curve.points.split(' ').map(point => point.split(',').map(Number));
    assert.equal(points.length, 81);
    assert.ok(points.every(([horizontal, vertical]) => horizontal >= 80 && horizontal <= 1160 && vertical >= 790 && vertical <= 906));
  }
});

test('SVG embeds the full escaped envelope and visibly discloses license, sources and model limits', () => {
  const matchedSolution = solveSpectra(model, { matchEqualEnergy: true });
  const passport = createSpectralPassport(manifest, model, matchedSolution, tiles);
  passport.source[0].annotation = '<script>"&\' </metadata>]]> &lt;\u0000';
  passport.extra = { unknown: ['保留未知字段', { nested: true }] };
  const svg = renderPassportSvg(passport);
  const metadata = svg.match(/<metadata\b[^>]*>([\s\S]*?)<\/metadata>/);
  assert.ok(metadata);
  assert.doesNotMatch(metadata[1], /[<>]/);
  assert.match(metadata[1], /&lt;/);
  assert.match(metadata[1], /&amp;/);
  assert.match(metadata[1], /&quot;/);
  assert.match(metadata[1], /&apos;/);
  assert.deepEqual(JSON.parse(decodeXml(metadata[1])), passport);
  const visible = decodeXml(svg.replace(/<metadata\b[^>]*>[\s\S]*?<\/metadata>/, '')
    .replace(/<(title|desc)\b[^>]*>[\s\S]*?<\/\1>/g, ''));
  assert.ok(visible.includes(passport.license.name));
  assert.ok(visible.includes(passport.license.url));
  assert.ok(visible.includes(passport.license.attribution));
  assert.ok(visible.includes(passport.license.modifications));
  for (const source of manifest.sources) {
    assert.ok(visible.includes(`DOI ${source.doi}`));
    assert.ok(visible.includes(`href="https://doi.org/${source.doi}"`));
    assert.ok(metadata[1].includes(source.url));
    assert.ok(metadata[1].includes(source.sha256));
    assert.ok(metadata[1].includes(source.metadataSha256));
  }
  for (const line of passport.boundary.split('\n')) assert.ok(visible.includes(line));
  assert.match(visible, /有限格点模型/);
  assert.match(visible, /不是实测颜料/);
  assert.match(visible, /显示器、相机/);
  assert.match(visible, /屏幕预览/);
  assert.match(visible, /未做色适应/);
  assert.match(visible, /已加入 XYZ 等式/);
  assert.match(visible, /XYZ 最大匹配残差/);
  assert.match(visible, /Y 差（谱 A − 谱 B）/);
  assert.ok(visible.includes(`dual gap：${matchedSolution.optimization.gap.toExponential(5)}`));
  assert.doesNotMatch(svg, /<(script|image|foreignObject)\b|@import|<link\b/);
});
