import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import { evaluateRegistrationEvidence, normalizeApiV2Study, validateTrialRecord } from '../public/trialclock/engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const trialDirectory = path.join(root, 'public', 'trialclock');
const recordBytes = await readFile(path.join(trialDirectory, 'record.json'));
const record = JSON.parse(recordBytes.toString('utf8'));
const manifest = JSON.parse(await readFile(path.join(trialDirectory, 'manifest.json'), 'utf8'));
const app = await readFile(path.join(trialDirectory, 'app.mjs'), 'utf8');
const engine = await readFile(path.join(trialDirectory, 'engine.mjs'), 'utf8');
const html = await readFile(path.join(trialDirectory, 'index.html'), 'utf8');

function apiV2Fixture() {
  return {
    protocolSection: {
      identificationModule: { nctId: 'NCT04280705', briefTitle: 'Selected complete response' },
      designModule: { studyType: 'INTERVENTIONAL', phases: ['PHASE3'] },
      statusModule: {
        studyFirstSubmitDate: '2020-02-20',
        studyFirstSubmitQcDate: '2020-02-20',
        studyFirstPostDateStruct: { date: '2020-02-21', type: 'ACTUAL' },
        startDateStruct: { date: '2020-02-21', type: 'ACTUAL' },
        overallStatus: 'COMPLETED',
        expandedAccessInfo: { hasExpandedAccess: false }
      },
      sponsorCollaboratorsModule: { leadSponsor: { name: 'A public sponsor' } }
    },
    documentSection: { largeDocumentModule: { largeDocs: [] } },
    derivedSection: { miscInfoModule: { versionHolder: 'other full-response fields remain acceptable' } }
  };
}

test('manifest byte length and SHA-256 cover the exact packaged UTF-8 record', () => {
  assert.deepEqual(Object.keys(manifest).sort(), ['bytesUtf8', 'digestScope', 'file', 'schemaVersion', 'sha256', 'sourceApi', 'sourceKind'].sort());
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.file, 'record.json');
  assert.equal(manifest.bytesUtf8, recordBytes.byteLength);
  assert.match(manifest.sha256, /^[a-f0-9]{64}$/);
  assert.equal(createHash('sha256').update(recordBytes).digest('hex'), manifest.sha256);
  assert.match(manifest.digestScope, /Exact UTF-8 file bytes/);
  assert.match(manifest.digestScope, /not an official signature/);
  assert.equal(manifest.sourceApi, record.source.api);
  assert.match(manifest.sourceKind, /curated extraction/);
  assert.match(manifest.sourceKind, /not the full API response/);
});

test('packaged extract preserves named field provenance and discloses missing history and consent evidence', () => {
  const validated = validateTrialRecord(record);
  assert.equal(validated.nctId, 'NCT04280705');
  assert.equal(validated.fields.firstSubmittedDate.value, '2020-02-20');
  assert.equal(validated.fields.firstSubmittedDate.apiField, 'protocolSection.statusModule.studyFirstSubmitDate');
  assert.equal(validated.fields.firstSubmitQcDate.value, '2020-02-20');
  assert.equal(validated.fields.firstSubmitQcDate.apiField, 'protocolSection.statusModule.studyFirstSubmitQcDate');
  assert.equal(validated.fields.firstPostedDate.value, '2020-02-21');
  assert.equal(validated.fields.firstPostedDate.type, 'ACTUAL');
  assert.equal(validated.fields.firstPostedDate.apiField, 'protocolSection.statusModule.studyFirstPostDateStruct');
  assert.equal(validated.fields.studyStartDate.value, '2020-02-21');
  assert.equal(validated.fields.studyStartDate.type, 'ACTUAL');
  assert.equal(validated.fields.studyStartDate.apiField, 'protocolSection.statusModule.startDateStruct');
  assert.match(validated.source.snapshotKind, /not a complete registry record/);
  assert.match(validated.source.snapshotKind, /historical-version archive/);
  assert.match(validated.scope, /does not provide a first patient consent date/);
  assert.equal(Object.hasOwn(validated, 'firstConsentDate'), false);
  assert.equal(Object.hasOwn(validated, 'versions'), false);

  const evidence = evaluateRegistrationEvidence(record, { firstConsentDate: '', firstConsentSource: '', fdaaaApplicability: 'not-assessed', fdaaaBasis: '' });
  assert.deepEqual(evidence.chronology, {
    submissionToQcCalendarDays: 0,
    submissionToFirstPostCalendarDays: 1,
    firstPostToStudyStartCalendarDays: 0,
    identicalSubmissionAndPostingDates: false
  });
  assert.equal(evidence.icmje.status, 'unknown');
  assert.equal(evidence.fdaaa.status, 'not-assessed');
});

test('an explicitly selected full Public API v2 response maps named dates without needing a network fetch', () => {
  const bytes = Buffer.from(JSON.stringify(apiV2Fixture()));
  const imported = normalizeApiV2Study(JSON.parse(bytes.toString('utf8')), {
    retrievedOn: '2026-12-26', fileName: 'full-study.json', sha256: createHash('sha256').update(bytes).digest('hex')
  });
  assert.equal(imported.nctId, 'NCT04280705');
  assert.equal(imported.fields.firstSubmittedDate.value, '2020-02-20');
  assert.equal(imported.fields.firstSubmitQcDate.value, '2020-02-20');
  assert.equal(imported.fields.firstPostedDate.value, '2020-02-21');
  assert.equal(imported.fields.studyStartDate.value, '2020-02-21');
  assert.match(imported.source.snapshotKind, /user-selected local Public API v2 response/);
  assert.match(imported.source.snapshotKind, /not a complete response or version history/);
  assert.match(imported.scope, /does not provide a first patient consent date/);
  assert.doesNotThrow(() => normalizeApiV2Study({ ...apiV2Fixture(), additionalFullResponseField: { arbitrary: true } }, {
    retrievedOn: '2026-12-26', fileName: 'full-study.json', sha256: createHash('sha256').update(bytes).digest('hex')
  }));
  assert.throws(() => normalizeApiV2Study({ ...apiV2Fixture(), protocolSection: { ...apiV2Fixture().protocolSection, statusModule: { ...apiV2Fixture().protocolSection.statusModule, studyFirstSubmitQcDate: '2020-02-19' } } }, {
    retrievedOn: '2026-12-26', fileName: 'invalid-study.json', sha256: createHash('sha256').update(bytes).digest('hex')
  }));
});

test('startup and file import are explicit same-origin or local-byte paths only', () => {
  const calls = [...app.matchAll(/\bfetch\s*\(/g)];
  assert.equal(calls.length, 2);
  assert.match(app, /fetch\(new URL\('\.\/manifest\.json', import\.meta\.url\)/);
  assert.match(app, /fetch\(new URL\('\.\/record\.json', import\.meta\.url\)/);
  assert.match(app, /crypto\.subtle\.digest\('SHA-256', bytes\)/);
  assert.match(app, /bytes\.byteLength !== manifest\.bytesUtf8 \|\| digest !== manifest\.sha256/);
  assert.match(app, /new TextDecoder\('utf-8', \{ fatal: true \}\)/);
  assert.match(app, /if \(validated\.source\.api !== manifest\.sourceApi\)/);
  assert.match(app, /element\('import-button'\)\.addEventListener\('click',[\s\S]{0,100}element\('record-file'\)\.click\(\)/);
  assert.match(app, /element\('record-file'\)\.addEventListener\('change', event => importRecord\(event\.target\.files\?\.\[0\]\)/);
  assert.match(app, /const bytes = await file\.arrayBuffer\(\)/);
  assert.match(app, /normalizeApiV2Study\(apiStudy/);
  assert.doesNotMatch(app, /fetch\(\s*['"]https?:/i);
  assert.doesNotMatch(app, /\b(?:XMLHttpRequest|sendBeacon|WebSocket|EventSource|serviceWorker\.register)\b/);
  assert.match(app, /const candidateEvidence = evaluateRegistrationEvidence\(candidate, readAssumptions\(\)\);\s*record = candidate;/);
  const importStart = app.indexOf('async function importRecord(file)');
  const importEnd = app.indexOf('\nfunction exportEvidence()', importStart);
  const importSource = app.slice(importStart, importEnd);
  assert.match(importSource, /导入未应用；原有记录和结果未更改/);
  assert.equal((importSource.match(/record = candidate/g) ?? []).length, 1);
  assert.ok(importSource.indexOf('normalizeApiV2Study(apiStudy') < importSource.indexOf('record = candidate;'));

  assert.match(html, /href="\.\/styles\.css"/);
  assert.match(html, /src="\.\/app\.mjs"/);
  assert.match(html, /type="file" accept="\.json,application\/json"/);
  assert.match(html, /失败时保留当前有效记录/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:|<link[^>]+href="https?:/i);
});

test('reviewer evidence has no automatic persistence or upload and exports only on user action', () => {
  assert.doesNotMatch(app, /\b(?:localStorage|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest|WebSocket|EventSource)\b/);
  assert.match(app, /element\('export-json'\)\.addEventListener\('click', exportEvidence\)/);
  assert.match(app, /URL\.createObjectURL\(new Blob\(\[JSON\.stringify\(certificate, null, 2\)\]/);
  assert.match(app, /link\.download = currentEvidence\.record\.nctId \+ '-date-evidence\.json'/);
  assert.match(html, /证词只下载到本机/);
  assert.match(html, /不会被工具核验、上传/);
});

test('the ICMJE consent test and conditional FDAAA enrollment test stay distinct', () => {
  assert.match(html, /ICMJE：首次患者同意/);
  assert.match(html, /FDAAA：21 天上限/);
  assert.match(html, /42 CFR §11\.24 对适用临床试验规定首次入组后 21 个日历日内（first human subject enrollment）/);
  assert.match(html, /不自行认定 ACT 适用性/);
  assert.match(html, /first patient consent|首次患者同意/i);
  assert.match(app, /const firstConsentDate = element\('consent-date'\)\.value/);
  assert.match(html, /id="consent-date" type="date"/);
  assert.doesNotMatch(html, /id="consent-date"[^>]+value=/);
  assert.match(html, /<option value="not-assessed">未评估/);
  assert.match(engine, /first human subject enrollment/i);
  assert.match(engine, /at or before first patient consent for enrollment/i);
});
