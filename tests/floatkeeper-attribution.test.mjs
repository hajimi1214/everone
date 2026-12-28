import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {resampleDraft, validateDraft} from '../public/floatkeeper/engine.mjs';
import {renderPatternSvg} from '../public/floatkeeper/export.mjs';
import {deriveShaftPlan, renderWeavingWif} from '../public/floatkeeper/loom.mjs';
import {validateWeavingProject} from '../public/floatkeeper/project.mjs';
import {knownDraftAttribution, validateKnownDraftAttribution} from '../public/floatkeeper/sample-attribution.mjs';
import {parseWeavingWif} from '../public/floatkeeper/wif.mjs';

const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
const attribution = knownDraftAttribution(source);
const imported = parseWeavingWif(source, {reduceRepeats: true});
const draft = validateDraft({...imported.draft, sourceAttribution: attribution});

test('the cycle importer recognizes the authentic CC BY sample and keeps metadata through both project draft witnesses', () => {
  assert.equal(draft.columns, 16);
  assert.equal(draft.rows, 4);
  assert.deepEqual(draft.sourceAttribution, attribution);
  const savedDesign = JSON.parse(JSON.stringify(draft));
  assert.deepEqual(validateDraft(savedDesign).sourceAttribution, attribution);
  const project = validateWeavingProject({
    format: 'everone-floatkeeper-project',
    schemaVersion: 1,
    draft,
    sourceWeaving: null,
    repeat: imported.repeat,
    settings: {maxShafts: null, keepThreading: false, keepTieup: false, maxPresses: 2,
      requireInterlaced: false, maxNodes: 12000},
    originalDraft: structuredClone(draft)
  });
  assert.deepEqual(project.draft.sourceAttribution, attribution);
  assert.deepEqual(project.originalDraft.sourceAttribution, attribution);
  const editedDraft = validateDraft({...project.draft, cells: [...project.draft.cells], locked: [...project.draft.locked]});
  assert.deepEqual(editedDraft.sourceAttribution, attribution);
  for (const [columns, rows] of [[8, 4], [16, 8], [12, 6]]) {
    const resized = resampleDraft(draft, columns, rows);
    assert.equal(resized.cells.length, columns * rows);
    assert.equal(resized.locked.length, columns * rows);
    assert.deepEqual(resized.sourceAttribution, attribution);
    assert.deepEqual(deriveShaftPlan(resized).threading.length, columns);
    assert.deepEqual(validateDraft(JSON.parse(JSON.stringify(resized))).sourceAttribution, attribution);
  }
  const ordinaryResize = resampleDraft(imported.draft, 12, 6);
  assert.equal(ordinaryResize.cells.length, 72);
  assert.equal(Object.hasOwn(ordinaryResize, 'sourceAttribution'), false);
  assert.equal(validateKnownDraftAttribution({...attribution, author: 'unverified input'}), null);
  assert.throws(() => validateDraft({...imported.draft, sourceAttribution: {...attribution, author: 'unverified input'}}), /公开织稿署名记录完全匹配/u);
});

test('SVG and WIF derivatives carry the pinned source, license and adaptation while unmarked exports remain byte-identical', () => {
  const markedSvg = renderPatternSvg(draft);
  assert.ok(markedSvg.includes('Design parameters by Elizabeth Pankratz (2022).'));
  assert.ok(markedSvg.includes('blob/0eaf8fc4454376f675d1ca017e11194ab0f043fb/draftmaker.py'));
  assert.ok(markedSvg.includes('CC BY 4.0 https://creativecommons.org/licenses/by/4.0/'));
  assert.ok(markedSvg.includes(attribution.adaptation));
  assert.ok(markedSvg.includes('selected repeated unit and edited cells'));
  const {sourceAttribution: _sourceAttribution, ...unmarkedDraft} = draft;
  assert.equal(renderPatternSvg(unmarkedDraft), renderPatternSvg(imported.draft));

  const markedWif = renderWeavingWif(draft, {attribution: draft.sourceAttribution});
  assert.ok(markedWif.includes('NOTES=true'));
  assert.ok(markedWif.includes('[NOTES]') && markedWif.includes('Design parameters by Elizabeth Pankratz (2022).')
    && markedWif.includes('CC BY 4.0'));
  assert.ok(markedWif.includes('selected repeated unit and later edits may differ'));
  const roundTrip = parseWeavingWif(markedWif);
  assert.deepEqual(roundTrip.draft.cells, draft.cells);
  assert.deepEqual(knownDraftAttribution(markedWif), attribution);

  const ordinaryWif = renderWeavingWif(unmarkedDraft);
  const baselineWif = renderWeavingWif(imported.draft);
  assert.equal(ordinaryWif, baselineWif);
  assert.ok(!ordinaryWif.includes('[NOTES]') && !ordinaryWif.includes('CC BY')
    && !ordinaryWif.includes('Elizabeth Pankratz'));
});
