import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import { evaluateRegistrationEvidence, normalizeApiV2Study, parseCalendarDate, validateReviewerAssumptions, validateTrialRecord } from '../public/trialclock/engine.mjs';

const moduleRoot = path.dirname(fileURLToPath(import.meta.url));
const trialRoot = path.resolve(moduleRoot, '..', 'public', 'trialclock');
const record = JSON.parse(await readFile(path.join(trialRoot, 'record.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(trialRoot, 'manifest.json'), 'utf8'));

function assumptions(changes = {}) {
  return { firstConsentDate: '', firstConsentSource: '', fdaaaApplicability: 'not-assessed', fdaaaBasis: '', ...changes };
}

function inSubmissionWindow(fdaaaApplicability = 'applicable') {
  return assumptions({ fdaaaApplicability, fdaaaBasis: fdaaaApplicability === 'not-assessed' ? '' : 'Separated reviewer premise for the date-window exercise.' });
}

test('the frozen one-record extract matches its byte digest and names each official API field', async () => {
  const bytes = await readFile(path.join(trialRoot, manifest.file));
  assert.equal(bytes.length, manifest.bytesUtf8);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
  const validated = validateTrialRecord(JSON.parse(bytes.toString('utf8')));
  assert.equal(validated.nctId, 'NCT04280705');
  assert.equal(validated.fields.firstSubmittedDate.apiField, 'protocolSection.statusModule.studyFirstSubmitDate');
  assert.equal(validated.fields.studyStartDate.type, 'ACTUAL');
});

test('the record separates first submission, QC, public posting, and actual study start', () => {
  const evidence = evaluateRegistrationEvidence(record, assumptions());
  assert.deepEqual(evidence.chronology, {
    submissionToQcCalendarDays: 0,
    submissionToFirstPostCalendarDays: 1,
    firstPostToStudyStartCalendarDays: 0,
    identicalSubmissionAndPostingDates: false
  });
  assert.equal(evidence.icmje.status, 'unknown');
  assert.equal(evidence.fdaaa.status, 'not-assessed');
  assert.match(evidence.interpretationBoundary, /not legal/);
});

test('a full official API v2 response normalizes only named date evidence', () => {
  const completeResponse = {
    protocolSection: {
      identificationModule: { nctId: 'NCT01234567', briefTitle: 'A fictional local import' },
      designModule: { studyType: 'OBSERVATIONAL', phases: [] },
      statusModule: {
        studyFirstSubmitDate: '2024-02-19',
        studyFirstSubmitQcDate: '2024-02-20',
        studyFirstPostDateStruct: { date: '2024-02-21', type: 'ACTUAL' },
        startDateStruct: { date: '2024-02-22', type: 'ESTIMATED' }
      },
      sponsorCollaboratorsModule: { briefSummary: 'Unrelated full-response field is not retained.' }
    }
  };
  const imported = normalizeApiV2Study(completeResponse, {
    retrievedOn: '2026-12-26', fileName: 'response.json', sha256: 'a'.repeat(64)
  });
  assert.equal(imported.nctId, 'NCT01234567');
  assert.equal(imported.phase, 'NOT_PROVIDED_BY_REGISTRY');
  assert.equal(imported.fields.firstSubmittedDate.value, '2024-02-19');
  assert.equal(imported.fields.studyStartDate.type, 'ESTIMATED');
  assert.equal(imported.source.snapshotKind.includes('not a complete'), true);
  assert.equal(Object.hasOwn(imported, 'sponsorCollaboratorsModule'), false);
  assert.throws(() => normalizeApiV2Study({ ...completeResponse, protocolSection: { ...completeResponse.protocolSection, statusModule: { ...completeResponse.protocolSection.statusModule, startDateStruct: { date: '2024-02' } } } }, {
    retrievedOn: '2026-12-26', fileName: 'bad.json', sha256: 'b'.repeat(64)
  }));
});

test('first-consent evidence stays distinct from the registry first-enrollment date', () => {
  const sameDay = evaluateRegistrationEvidence(record, assumptions({
    firstConsentDate: '2020-02-20', firstConsentSource: 'Explicit date quoted from an external public protocol.'
  }));
  assert.equal(sameDay.icmje.status, 'same-day-order-unknown');
  const beforeDay = evaluateRegistrationEvidence(record, assumptions({
    firstConsentDate: '2020-02-21', firstConsentSource: 'Explicit date quoted from an external public protocol.'
  }));
  assert.equal(beforeDay.icmje.status, 'submission-on-earlier-calendar-day');
  const afterDay = evaluateRegistrationEvidence(record, assumptions({
    firstConsentDate: '2020-02-19', firstConsentSource: 'Explicit date quoted from an external public protocol.'
  }));
  assert.equal(afterDay.icmje.status, 'submission-on-later-calendar-day');
});

test('an explicitly supplied applicability premise gates the FDAAA date-only calculation', () => {
  const conditional = evaluateRegistrationEvidence(record, inSubmissionWindow());
  assert.equal(conditional.fdaaa.status, 'inside-21-day-date-boundary');
  assert.equal(conditional.fdaaa.calendarDaysAfterActualStart, -1);
  assert.match(conditional.fdaaa.reason, /cannot certify/);
  const notApplicable = evaluateRegistrationEvidence(record, inSubmissionWindow('not-applicable'));
  assert.equal(notApplicable.fdaaa.status, 'not-applicable-per-reviewer-evidence');
});

test('estimated start dates cannot be used as actual enrollment dates', () => {
  const snapshot = structuredClone(record);
  snapshot.fields.studyStartDate.type = 'ESTIMATED';
  const result = evaluateRegistrationEvidence(snapshot, inSubmissionWindow());
  assert.equal(result.fdaaa.status, 'unknown-estimated-start');
});

test('FDAAA boundary uses 21 calendar days inclusively, then places later dates beyond', () => {
  const makeRecord = (firstSubmittedDate, qcDate, postDate) => {
    const snapshot = structuredClone(record);
    snapshot.fields.firstSubmittedDate.value = firstSubmittedDate;
    snapshot.fields.firstSubmitQcDate.value = qcDate;
    snapshot.fields.firstPostedDate.value = postDate;
    return snapshot;
  };
  assert.equal(evaluateRegistrationEvidence(makeRecord('2020-03-12', '2020-03-12', '2020-03-13'), inSubmissionWindow()).fdaaa.status, 'inside-21-day-date-boundary');
  assert.equal(evaluateRegistrationEvidence(makeRecord('2020-03-13', '2020-03-13', '2020-03-14'), inSubmissionWindow()).fdaaa.status, 'inside-21-day-date-boundary');
  assert.equal(evaluateRegistrationEvidence(makeRecord('2020-03-14', '2020-03-14', '2020-03-15'), inSubmissionWindow()).fdaaa.status, 'after-21-day-date-boundary');
});

test('invalid, unreferenced, and retrograde date evidence rejects without a partial result', () => {
  for (const date of ['2020-02-30', '2020-2-20', '2019-02-29', '2201-01-01']) assert.throws(() => parseCalendarDate(date));
  assert.throws(() => validateReviewerAssumptions(assumptions({ firstConsentDate: '2020-02-21' })), /requires a source note/);
  assert.throws(() => validateReviewerAssumptions(assumptions({ firstConsentSource: 'Unmatched note.' })), /requires its date/);
  assert.throws(() => validateReviewerAssumptions(assumptions({ fdaaaApplicability: 'applicable' })), /requires its evidence basis/);
  const invalidRecord = structuredClone(record);
  invalidRecord.fields.firstPostedDate.value = '2020-02-19';
  assert.throws(() => evaluateRegistrationEvidence(invalidRecord, assumptions()), /cannot precede recorded quality control/);
});

test('date-only arithmetic is stable across leap days without local timezone assumptions', () => {
  assert.equal(parseCalendarDate('2020-03-01') - parseCalendarDate('2020-02-29'), 1);
  const result = evaluateRegistrationEvidence(record, inSubmissionWindow());
  assert.deepEqual(result.record, record);
  assert.deepEqual(result.assumptions, inSubmissionWindow());
});
