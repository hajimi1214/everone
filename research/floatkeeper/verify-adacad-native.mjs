import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile, stat} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {exportAdaCadStructure} from '../../public/floatkeeper/adacad-preflight.mjs';
import {appendAdaCadProjectDraft, createAdaCadProjectExport} from '../../public/floatkeeper/adacad-project-export.mjs';
import {readWifColors} from '../../public/floatkeeper/source-colors.mjs';
import {MAX_WIF_BYTES, parseWholeWif} from '../../public/floatkeeper/whole-wif.mjs';

const PIN = '7ad1d2df1f9714cb3469f75d7f82a0a57e4702b9';
const WORKFLOW = fileURLToPath(new URL('../../artifacts/local/adacad-workflow/', import.meta.url));
const USAGE = [
  'Usage: node research/floatkeeper/verify-adacad-native.mjs [--exchange] <input.wif> [original.wif]',
  '   or: node research/floatkeeper/verify-adacad-native.mjs --project <current.wif> [exported.ada]',
  '   or: node research/floatkeeper/verify-adacad-native.mjs --append <current.wif> <base.ada> [exported.ada]',
  'Without --exchange, test the exact input WIF bytes decoded as UTF-8. With --exchange, run',
  'Floatkeeper exportAdaCadStructure first, then test the generated frame WIF in memory.',
  'The optional original is a Floatkeeper reference for the same threading and binary crossings.',
  '--project tests the actual AdaCAD .ada loader and loom computation, not the WIF importer.',
  'Requires Node.js 22+, Git and a local esbuild JS API (tested with 0.28.2). No install at runtime.',
  'Defaults: pinned checkout under artifacts/local/adacad-workflow/pinned and esbuild resolved',
  'from artifacts/local/adacad-workflow/node_modules (or the standard Windows global npm location).',
  'Overrides: ADACAD_CHECKOUT and ADACAD_ESBUILD (path to the esbuild package directory).',
  'Outputs JSON to stdout; exits nonzero on verification failure. No WIFs are written or uploaded.'
].join('\n');

function git(checkout, ...args) {
  const result = spawnSync('git', ['--no-optional-locks', '-C', checkout, ...args], {encoding: 'utf8'});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('AdaCAD checkout verification failed at ' + checkout + ': ' + result.stderr.trim());
  return result.stdout.trim();
}

function loadEsbuild() {
  const require = createRequire(join(WORKFLOW, 'verify-adacad-native.cjs'));
  const override = process.env.ADACAD_ESBUILD;
  const candidates = override ? [resolve(override)] : ['esbuild', ...(process.env.APPDATA ? [
    join(process.env.APPDATA, 'npm', 'node_modules', 'esbuild')
  ] : [])];
  for (const candidate of candidates) {
    let entry;
    try { entry = require.resolve(candidate); }
    catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
      continue;
    }
    return require(entry);
  }
  throw new Error('Local esbuild not found. Set ADACAD_ESBUILD to its installed package directory; no download attempted.');
}

async function loadAdaCad(checkout, esbuild) {
  assert.equal(git(checkout, 'rev-parse', 'HEAD'), PIN, 'Wrong AdaCAD revision');
  assert.equal(git(checkout, 'status', '--porcelain', '--untracked-files=all'), '', 'Use a clean AdaCAD checkout');
  const lib = 'packages/adacad-drafting-lib/src';
  const provider = 'projects/ui/src/app/core/provider';
  const shims = new Map([
    ['@angular/core', 'const instances = new Map();\nexport const Injectable = () => target => target;\nexport const inject = Type => { if (!instances.has(Type)) instances.set(Type, new Type()); return instances.get(Type); };'],
    ['rxjs', 'export class BehaviorSubject { constructor(value) { this.value = value; } next(value) { this.value = value; } }'],
    ['adacad-drafting-lib', "export {defaults} from './" + lib + "/utils/defaults';\nexport {generateId, interpolate, sameOrNewerVersion} from './" + lib + "/utils/utils';\nexport {createMaterial} from './" + lib + "/material/material';\nexport {getLoomUtilByType} from './" + lib + "/loom/index';"],
    ['jspdf', 'export function jsPDF() { throw new Error("PDF rendering is outside this verifier"); }'],
    ['./workspace.service', "import {defaults} from 'adacad-drafting-lib';\nexport class WorkspaceService { max_draft_input_area = defaults.max_area; initDefaultWorkspace() {} loadWorkspace() {} }"],
    ['./importtodraft.service', 'export class ImporttodraftService { uploadComplete(ref) { if (ref !== undefined) throw new Error("Unexpected upload reference"); } }'],
    ...['Media', 'Notes', 'Tree', 'Zoom'].map(name => ['./' + name.toLowerCase() + '.service', 'export class ' + name + 'Service { clear() {} import() {} }'])
  ]);
  const aliases = new Map(['draft', 'loom', 'material'].map(name => [
    'adacad-drafting-lib/' + name, join(checkout, lib, name, 'index.ts')
  ]));
  const result = await esbuild.build({
    absWorkingDir: checkout, bundle: true, write: false, format: 'cjs', platform: 'neutral',
    target: 'es2022', logLevel: 'silent', tsconfigRaw: {compilerOptions: {experimentalDecorators: true}},
    stdin: {contents: "export {FileService} from './" + provider + "/file.service';\nexport {getCellValue} from 'adacad-drafting-lib/draft';\nexport {getLoomUtilByType} from 'adacad-drafting-lib/loom';", resolveDir: checkout, loader: 'ts'},
    plugins: [{name: 'offline-ui-shims', setup(build) {
      build.onResolve({filter: /.*/}, ({path}) => {
        if (shims.has(path)) return {path, namespace: 'offline-shim'};
        if (aliases.has(path)) return {path: aliases.get(path)};
        if (!path.startsWith('.')) return {errors: [{text: 'Unexpected external import: ' + path}]};
      });
      build.onLoad({filter: /.*/, namespace: 'offline-shim'}, ({path}) => ({
        contents: shims.get(path), resolveDir: checkout, loader: 'js'
      }));
    }}]
  });
  const module = {exports: {}};
  const quiet = Object.freeze({log() {}, warn() {}, error() {}});
  runInNewContext(result.outputFiles[0].text, {module, exports: module.exports, console: quiet, btoa},
    {filename: 'adacad-pinned.bundle.cjs'});
  return module.exports;
}

async function readWif(path) {
  const info = await stat(path);
  assert(info.isFile() && info.size <= MAX_WIF_BYTES, 'Expected a local WIF file within the parser size limit');
  return new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(await readFile(path));
}

function dimensions(model) {
  return {rows: model.rows, columns: model.columns, shafts: model.shafts, treadles: model.treadles};
}

function sectionLines(source, name) {
  const header = '[' + name + ']';
  let active = false;
  const result = [];
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      if (active) break;
      active = line.trim().toUpperCase() === header;
    } else if (active && line.trim()) result.push(line);
  }
  return result;
}

function compareCrossings(actual, expected, stage) {
  assert.equal(actual.rows, expected.rows, stage + ': weft count');
  assert.equal(actual.columns, expected.columns, stage + ': warp count');
  assert.equal(actual.cells.length, expected.cells.length, stage + ': crossing count');
  const mismatch = actual.cells.findIndex((value, index) => value !== expected.cells[index]);
  if (mismatch !== -1) {
    const pick = Math.floor(mismatch / expected.columns) + 1;
    const end = mismatch % expected.columns + 1;
    throw new Error(stage + ': pick ' + pick + ', WIF end ' + end + ': expected '
      + expected.cells[mismatch] + ', got ' + actual.cells[mismatch]);
  }
  assert.deepEqual(actual.threading, expected.threading, stage + ': threading in WIF end order');
}

async function nativeImport(ada, service, source, expected, stage) {
  const loaded = await service.loader.wif('local.wif', source);
  assert.equal(loaded.status, 0, stage + ': FileService status');
  assert.equal(loaded.data.draft_nodes.length, 1, stage + ': draft count');
  const node = loaded.data.draft_nodes[0];
  assert.equal(node.loom_settings.type, 'frame', stage + ': loom dispatch');
  const drawdown = node.draft.drawdown;
  assert.equal(drawdown.length, expected.rows, stage + ': drawdown row count');
  const cells = [];
  for (const row of drawdown) {
    assert.equal(row.length, expected.columns, stage + ': drawdown row width');
    for (let column = row.length - 1; column >= 0; column--) {
      const value = ada.getCellValue(row[column]);
      assert.equal(typeof value, 'boolean', stage + ': unexpected unset crossing');
      cells.push(Number(value));
    }
  }
  const threading = Array.from(node.loom.threading, frame => frame + 1).reverse();
  compareCrossings({rows: drawdown.length, columns: drawdown[0].length, cells, threading}, expected, stage);
  assert.equal(node.loom_settings.frames, expected.shafts, stage + ': declared shafts');
  assert.equal(node.loom_settings.treadles, expected.treadles, stage + ': declared treadles');
  assert.deepEqual(Array.from(node.loom.treadling, pick => Array.from(pick, treadle => treadle + 1)),
    expected.treadling, stage + ': per-pick treadling');
  return node;
}

async function verify(ada, source, expected, label) {
  assert(expected.mode === 'tieup' && expected.risingShed,
    label + ': supply a rising-shed frame WIF or pass --exchange to generate one');
  const service = new ada.FileService();
  const imported = await nativeImport(ada, service, source, expected, label + ' native import');
  const href = await service.saver.wif(imported.draft, imported.loom, imported.loom_settings);
  const encoded = /^data:text\/plain;base64,([A-Za-z0-9+/]+=*)$/.exec(href);
  assert(encoded, label + ': unexpected WIF exporter return value');
  const exported = Buffer.from(encoded[1], 'base64').toString('latin1');
  let roundtrip;
  try { roundtrip = parseWholeWif(exported); }
  catch (cause) {
    let nativeReimportError = null;
    try {
      await nativeImport(ada, new ada.FileService(), exported, expected, label + ' native reimport');
    } catch (error) {
      nativeReimportError = error?.message ?? String(error);
    }
    return {label, roundtripVerified: false, input: dimensions(expected), crossingsChecked: expected.cells.length,
      zeroActionPicks: expected.treadling.flatMap((pick, index) => pick.length ? [] : [index + 1]),
      nativeExportWifParseError: cause.message, nativeReimportError,
      nativeExportSections: {WEAVING: sectionLines(exported, 'WEAVING'),
        TIEUP: sectionLines(exported, 'TIEUP'), TREADLING: sectionLines(exported, 'TREADLING')}};
  }
  compareCrossings(roundtrip, expected, label + ' native export');
  assert(roundtrip.mode === 'tieup' && roundtrip.risingShed, label + ': native export frame/rising mode');
  assert.deepEqual(roundtrip.treadling, expected.treadling, label + ': exported pick actions');
  const zeroPicks = expected.treadling.flatMap((pick, index) => pick.length ? [] : [index + 1]);
  const omittedPicks = roundtrip.actionRowDiagnostics.TREADLING.missingRows;
  assert.deepEqual(omittedPicks, zeroPicks, label + ': native export omitted exactly the no-action picks');
  await nativeImport(ada, new ada.FileService(), exported, roundtrip, label + ' native reimport');
  return {label, roundtripVerified: true, input: dimensions(expected), nativeExport: dimensions(roundtrip),
    crossingsChecked: expected.cells.length, zeroActionPicks: zeroPicks, omittedByNativeExport: omittedPicks};
}

function zeroProbe(picks) {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes',
    'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=2',
    'Treadles=' + Math.max(1, ...picks), 'Rising Shed=yes', '[WARP]', 'Threads=3', '[WEFT]',
    'Threads=' + picks.length, '[THREADING]', '1=1', '2=1', '3=2', '[TIEUP]', '1=1',
    ...(picks.includes(2) ? ['2=2'] : []), '[TREADLING]',
    ...picks.map((action, index) => (index + 1) + '=' + action), ''].join('\n');
}

async function verifyProject(ada, expected, colors, project, addedId, baseProject = null) {
  const service = new ada.FileService();
  const plain = value => JSON.parse(JSON.stringify(value));
  const metadata = {id: 1, name: 'local.ada'};
  const baseline = baseProject === null ? null : await service.loader.ada(JSON.parse(baseProject), metadata, 'upload');
  if (baseline) assert.equal(baseline.status, 0, 'Original .ada native load failed');
  const originalMaterials = baseline ? plain(service.ms.getShuttles()) : [];
  const loaded = await service.loader.ada(JSON.parse(project), metadata, 'upload');
  assert.equal(loaded.status, 0);
  const node = loaded.data.draft_nodes.find(entry => entry.node_id === addedId);
  assert(node, 'Missing native loaded Floatkeeper draft');
  const graphNode = plain(loaded.data.nodes.filter(entry => entry.node_id === addedId));
  const graphTree = plain(loaded.data.tree.filter(entry => entry.node === addedId));
  assert.equal(graphNode.length, 1);
  assert.equal(graphNode[0].type, 'draft');
  assert.equal(graphNode[0].node_id, node.node_id);
  assert.deepEqual(graphTree, [{node: node.node_id, parent: -1, inputs: [], outputs: []}]);
  if (baseline) {
    const originalData = {...loaded.data,
      nodes: loaded.data.nodes.filter(entry => entry.node_id !== addedId),
      tree: loaded.data.tree.filter(entry => entry.node !== addedId),
      draft_nodes: loaded.data.draft_nodes.filter(entry => entry.node_id !== addedId)};
    assert.deepEqual(plain(originalData), plain(baseline.data), 'Native pre-existing project data changed');
    assert.deepEqual(plain(service.ms.getShuttles().slice(0, originalMaterials.length)), originalMaterials,
      'Native pre-existing materials changed');
  } else {
    assert.equal(loaded.data.nodes.length, 1);
    assert.equal(loaded.data.tree.length, 1);
    assert.equal(loaded.data.draft_nodes.length, 1);
    assert.equal(loaded.data.ops.length, 0);
    assert.equal(loaded.data.indexed_image_data.length, 0);
  }
  assert.equal(node.draft.id, node.node_id);
  const kind = expected.mode === 'liftplan' ? 'direct' : 'frame';
  assert.equal(node.loom_settings.type, kind);
  assert.equal(node.loom_settings.frames, expected.shafts);
  const threading = Array.from(node.loom.threading, shaft => shaft + 1).reverse();
  const actions = kind === 'frame' ? expected.treadling : expected.liftplan;
  assert.deepEqual(Array.from(node.loom.treadling, pick => Array.from(pick, id => id + 1)), actions);
  assert.deepEqual(Array.from(node.loom.tieup, (row, shaft) => Array.from(row, (active, treadle) =>
    Boolean(active) === (kind === 'frame' ? expected.tieup[treadle].includes(shaft + 1) : shaft === treadle))),
  Array.from({length: expected.shafts}, () => Array(kind === 'frame' ? expected.treadles : expected.shafts).fill(true)),
  'Native loom tieup');
  function checkDrawdown(drawdown, stage) {
    const cells = [];
    for (const row of drawdown) {
      assert.equal(row.length, expected.columns, stage + ': native drawdown width');
      for (let column = row.length - 1; column >= 0; column--) {
        const value = ada.getCellValue(row[column]);
        assert.equal(typeof value, 'boolean', stage + ': native unset crossing');
        cells.push(Number(value));
      }
    }
    compareCrossings({rows: drawdown.length, columns: expected.columns, cells, threading}, expected, stage);
  }
  checkDrawdown(node.draft.drawdown, 'Native .ada decoded draft');
  checkDrawdown(await ada.getLoomUtilByType(kind).computeDrawdownFromLoom(node.loom), 'Native .ada recomputed loom');
  assert.equal(node.render_colors, colors.complete);
  if (colors.complete) {
    const rgb = id => {
      const material = service.ms.getShuttle(id);
      assert(material, 'Missing loaded color slot ' + id);
      return [material.rgb.r, material.rgb.g, material.rgb.b];
    };
    assert.deepEqual(Array.from(node.draft.colShuttleMapping, rgb).reverse(), colors.warp);
    assert.deepEqual(Array.from(node.draft.rowShuttleMapping, rgb), colors.weft);
  }
  return {kind, ...dimensions(expected), verifiedCrossings: expected.cells.length,
    verifiedColorLines: colors.complete ? expected.columns + expected.rows : 0,
    ...(baseline ? {preservedNodes: baseline.data.nodes.length, preservedOperations: baseline.data.ops.length,
      preservedMaterials: originalMaterials.length} : {})};
}

async function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return console.log(USAGE);
  if (args[0] === '--project' || args[0] === '--append') {
    const append = args[0] === '--append';
    const [, inputPath, ...projectPaths] = args;
    const [basePath, projectPath, ...extra] = append ? projectPaths : [null, ...projectPaths];
    assert(inputPath && !inputPath.startsWith('--') && extra.length === 0, USAGE);
    assert(!append || basePath, USAGE);
    const source = await readWif(inputPath);
    const baseProject = append ? await readFile(basePath, 'utf8') : null;
    const generated = append ? appendAdaCadProjectDraft(baseProject, source) : createAdaCadProjectExport(source);
    const project = projectPath ? await readFile(projectPath, 'utf8') : generated.source;
    assert.equal(project, generated.source, 'The supplied .ada differs from a fresh verified export of this WIF');
    const checkout = resolve(process.env.ADACAD_CHECKOUT || join(WORKFLOW, 'pinned'));
    const esbuild = loadEsbuild();
    const ada = await loadAdaCad(checkout, esbuild);
    const native = await verifyProject(ada, parseWholeWif(source), readWifColors(source), project, generated.draftId, baseProject);
    console.log(JSON.stringify({status: 'pass', adaCadCommit: PIN, esbuild: esbuild.version, inputPath,
      baseProject: basePath, exportedProject: projectPath ?? null, native}, null, 2));
    return;
  }
  const exchange = args[0] === '--exchange';
  const [inputPath, originalPath, ...extra] = exchange ? args.slice(1) : args;
  assert(inputPath && !inputPath.startsWith('--') && !extra.length, USAGE);
  const supplied = await readWif(inputPath);
  const exchangeResult = exchange ? exportAdaCadStructure(supplied) : null;
  const candidate = exchangeResult?.source ?? supplied;
  const expected = parseWholeWif(candidate);
  const reference = originalPath ? parseWholeWif(await readWif(originalPath)) : null;
  if (exchange) compareCrossings(expected, parseWholeWif(supplied), 'Floatkeeper exchange vs input');
  if (reference) compareCrossings(expected, reference, 'Candidate vs supplied original');

  const checkout = resolve(process.env.ADACAD_CHECKOUT || join(WORKFLOW, 'pinned'));
  const esbuild = loadEsbuild();
  const ada = await loadAdaCad(checkout, esbuild);
  const probes = [];
  const failures = [];
  for (const [label, picks, zeroPicks] of [
    ['explicit leading, interior and trailing zeros', [0, 1, 0, 2, 0], [1, 3, 5]],
    ['explicit all-zero treadling', [0, 0, 0], [1, 2, 3]]
  ]) {
    const source = zeroProbe(picks);
    const parsed = parseWholeWif(source);
    assert.deepEqual(parsed.actionRowDiagnostics.TREADLING.missingRows, [], label + ': all input rows explicit');
    const outcome = await verify(ada, source, parsed, label);
    assert.deepEqual(outcome.zeroActionPicks, zeroPicks, label + ': known zero pick indices');
    probes.push(outcome);
    const handoff = exportAdaCadStructure(source);
    assert.equal(handoff.emptyPicks, zeroPicks.length, label + ': Floatkeeper zero-pick count');
    assert.equal(handoff.addedIdleShaft, undefined, label + ': no fabricated shaft');
    assert.equal(handoff.idleShaft, undefined, label + ': native zero rows use no dummy shaft');
    const handedOff = parseWholeWif(handoff.source);
    compareCrossings(handedOff, parsed, label + ' Floatkeeper handoff');
    const handoffOutcome = await verify(ada, handoff.source, handedOff, label + ' Floatkeeper handoff');
    probes.push(handoffOutcome);
    if (!handoffOutcome.roundtripVerified) failures.push(handoffOutcome);
  }
  const input = await verify(ada, candidate, expected, 'supplied WIF');
  if (!input.roundtripVerified) failures.push(input);
  const handoff = exchangeResult && {rows: exchangeResult.rows, columns: exchangeResult.columns,
    shafts: exchangeResult.shafts, treadles: exchangeResult.treadles,
    emptyPicks: exchangeResult.emptyPicks, shedConverted: exchangeResult.shedConverted};
  console.log(JSON.stringify({status: failures.length ? 'fail' : 'pass', adaCadCommit: PIN,
    esbuild: esbuild.version, inputPath, originalPath: originalPath ?? null,
    generatedExchange: exchange, handoff, input, probes, failures: failures.map(failure => failure.label)}, null, 2));
  if (failures.length) process.exitCode = 1;
}

try { await main(process.argv.slice(2)); }
catch (error) {
  console.error(error?.message ?? String(error));
  process.exitCode = 1;
}
