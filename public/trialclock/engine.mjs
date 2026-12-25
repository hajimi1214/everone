function recordKeys(source, required, optional, label) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) throw new TypeError(label + ' must be an object.');
  const prototype = Object.getPrototypeOf(source);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(label + ' must be a plain object.');
  const keys = Reflect.ownKeys(source);
  const allowed = [...required, ...optional];
  if (required.some(key => !Object.hasOwn(source, key)) || keys.some(key => !allowed.includes(key))) throw new TypeError(label + ' has an unexpected shape.');
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError(label + ' cannot contain getters or hidden fields.');
  }
}

export function parseCalendarDate(value, label = 'calendar date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError(label + ' must use YYYY-MM-DD date-only format.');
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 2200) throw new RangeError(label + ' is outside the supported date range.');
  const timestamp = Date.UTC(year, month - 1, day);
  const checked = new Date(timestamp);
  if (checked.getUTCFullYear() !== year || checked.getUTCMonth() !== month - 1 || checked.getUTCDate() !== day) throw new RangeError(label + ' is not a real calendar date.');
  return Math.floor(timestamp / 86400000);
}

function dateField(source, name, label) {
  recordKeys(source, ['value', 'apiField', 'precision'], [], label);
  parseCalendarDate(source.value, label);
  if (typeof source.apiField !== 'string' || !source.apiField.startsWith('protocolSection.') || source.precision !== 'day') throw new TypeError(label + ' must retain its exact registry field and day precision.');
  return { value: source.value, apiField: source.apiField, precision: source.precision };
}

function structuredDateField(source, name, label) {
  recordKeys(source, ['value', 'type', 'apiField', 'precision'], [], label);
  parseCalendarDate(source.value, label);
  if (source.type !== 'ACTUAL' && source.type !== 'ESTIMATED') throw new TypeError(label + ' must preserve the registry ACTUAL or ESTIMATED label.');
  if (typeof source.apiField !== 'string' || !source.apiField.startsWith('protocolSection.') || source.precision !== 'day') throw new TypeError(label + ' must retain its exact registry field and day precision.');
  return { value: source.value, type: source.type, apiField: source.apiField, precision: source.precision };
}

export function validateTrialRecord(source) {
  recordKeys(source, ['format', 'schemaVersion', 'retrievedOn', 'registry', 'apiVersion', 'apiDataTimestamp', 'source', 'nctId', 'briefTitle', 'studyType', 'phase', 'fields', 'scope'], [], 'trial record');
  if (source.format !== 'everone-trialclock-record' || source.schemaVersion !== 1) throw new TypeError('trial record format is not supported.');
  if (source.registry !== 'ClinicalTrials.gov' || typeof source.apiVersion !== 'string' || typeof source.apiDataTimestamp !== 'string') throw new TypeError('registry provenance is incomplete.');
  parseCalendarDate(source.retrievedOn, 'record retrieval date');
  recordKeys(source.source, ['record', 'api', 'snapshotKind'], [], 'record source');
  for (const key of ['record', 'api']) if (typeof source.source[key] !== 'string' || !source.source[key].startsWith('https://clinicaltrials.gov/')) throw new TypeError('record source links must stay on the cited official registry.');
  if (typeof source.source.snapshotKind !== 'string' || (!source.source.snapshotKind.includes('curated field extraction') && !source.source.snapshotKind.includes('not a complete'))) throw new TypeError('record snapshot must disclose that it is not a complete response.');
  if (typeof source.nctId !== 'string' || !/^NCT\d{8}$/.test(source.nctId) || typeof source.briefTitle !== 'string' || source.briefTitle.length > 300) throw new TypeError('trial identity is malformed.');
  if (!['INTERVENTIONAL', 'OBSERVATIONAL', 'EXPANDED_ACCESS'].includes(source.studyType)) throw new TypeError('study type is missing or unsupported.');
  if (typeof source.phase !== 'string' || typeof source.scope !== 'string' || !source.scope.includes('does not provide a first patient consent date')) throw new TypeError('trial scope or missing-evidence disclosure is incomplete.');
  recordKeys(source.fields, ['firstSubmittedDate', 'firstSubmitQcDate', 'firstPostedDate', 'studyStartDate'], [], 'trial date fields');
  const fields = {
    firstSubmittedDate: dateField(source.fields.firstSubmittedDate, '', 'first submitted date'),
    firstSubmitQcDate: dateField(source.fields.firstSubmitQcDate, '', 'first quality-control date'),
    firstPostedDate: structuredDateField(source.fields.firstPostedDate, '', 'first posted date'),
    studyStartDate: structuredDateField(source.fields.studyStartDate, '', 'study start date')
  };
  if (parseCalendarDate(fields.firstSubmitQcDate.value) < parseCalendarDate(fields.firstSubmittedDate.value)) throw new RangeError('quality control cannot precede the first submission.');
  if (parseCalendarDate(fields.firstPostedDate.value) < parseCalendarDate(fields.firstSubmitQcDate.value)) throw new RangeError('first public posting cannot precede recorded quality control.');
  return structuredClone({ ...source, fields });
}

function apiValue(source, keys, label) {
  let current = source;
  for (const key of keys) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) throw new TypeError(label + ' is missing from the selected Public API v2 response.');
    current = current[key];
  }
  if (typeof current !== 'string' || !current) throw new TypeError(label + ' must be a non-empty string.');
  return current;
}

export function normalizeApiV2Study(source, { retrievedOn, fileName, sha256 }) {
  parseCalendarDate(retrievedOn, 'local extraction date');
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 260) throw new TypeError('the selected file name is malformed.');
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new TypeError('the selected response must retain its SHA-256 digest.');
  const nctId = apiValue(source, ['protocolSection', 'identificationModule', 'nctId'], 'NCT ID');
  if (!/^NCT\d{8}$/.test(nctId)) throw new TypeError('NCT ID is malformed.');
  const briefTitle = apiValue(source, ['protocolSection', 'identificationModule', 'briefTitle'], 'brief title');
  const studyType = apiValue(source, ['protocolSection', 'designModule', 'studyType'], 'study type');
  const phaseList = source.protocolSection.designModule.phases;
  if (phaseList !== undefined && (!Array.isArray(phaseList) || phaseList.some(phase => typeof phase !== 'string'))) throw new TypeError('phase list is malformed.');
  const status = source.protocolSection.statusModule;
  const fields = {
    firstSubmittedDate: { value: apiValue(status, ['studyFirstSubmitDate'], 'first submitted date'), apiField: 'protocolSection.statusModule.studyFirstSubmitDate', precision: 'day' },
    firstSubmitQcDate: { value: apiValue(status, ['studyFirstSubmitQcDate'], 'first quality-control date'), apiField: 'protocolSection.statusModule.studyFirstSubmitQcDate', precision: 'day' },
    firstPostedDate: { value: apiValue(status, ['studyFirstPostDateStruct', 'date'], 'first posted date'), type: apiValue(status, ['studyFirstPostDateStruct', 'type'], 'first posted date type'), apiField: 'protocolSection.statusModule.studyFirstPostDateStruct', precision: 'day' },
    studyStartDate: { value: apiValue(status, ['startDateStruct', 'date'], 'study start date'), type: apiValue(status, ['startDateStruct', 'type'], 'study start date type'), apiField: 'protocolSection.statusModule.startDateStruct', precision: 'day' }
  };
  return validateTrialRecord({
    format: 'everone-trialclock-record',
    schemaVersion: 1,
    retrievedOn,
    registry: 'ClinicalTrials.gov',
    apiVersion: 'not supplied with the single-study Public API v2 response',
    apiDataTimestamp: 'not supplied with the single-study Public API v2 response',
    source: {
      record: 'https://clinicaltrials.gov/study/' + nctId,
      api: 'https://clinicaltrials.gov/api/v2/studies/' + nctId,
      snapshotKind: 'user-selected local Public API v2 response; named date-field extraction only; not a complete response or version history'
    },
    nctId,
    briefTitle,
    studyType,
    phase: phaseList?.length ? phaseList.join(', ') : 'NOT_PROVIDED_BY_REGISTRY',
    fields,
    scope: 'A locally selected Public API v2 response used to contrast submitted, QC, publicly posted, and registry-reported study start dates. The registry record does not provide a first patient consent date.'
  });
}

function checkedEvidenceDate(value, source, label) {
  const date = value === '' ? '' : value;
  const citation = source.trim();
  if (date && !citation) throw new TypeError(label + ' requires a source note; an unreferenced date would create unsupported evidence.');
  if (!date && citation) throw new TypeError(label + ' source note requires its date.');
  if (date) parseCalendarDate(date, label);
  if (citation.length > 500) throw new RangeError(label + ' source note is limited to 500 characters.');
  return { date, source: citation };
}

export function validateReviewerAssumptions(source) {
  recordKeys(source, ['firstConsentDate', 'firstConsentSource', 'fdaaaApplicability', 'fdaaaBasis'], [], 'reviewer assumptions');
  if (typeof source.firstConsentDate !== 'string' || typeof source.firstConsentSource !== 'string') throw new TypeError('consent-date evidence must be text.');
  if (!['not-assessed', 'applicable', 'not-applicable'].includes(source.fdaaaApplicability) || typeof source.fdaaaBasis !== 'string') throw new TypeError('FDAAA applicability must be explicit and attributable.');
  const firstConsent = checkedEvidenceDate(source.firstConsentDate, source.firstConsentSource, 'first consent date');
  const basis = source.fdaaaBasis.trim();
  if (source.fdaaaApplicability === 'not-assessed' && basis) throw new TypeError('an FDAAA applicability basis cannot appear before applicability is assessed.');
  if (source.fdaaaApplicability !== 'not-assessed' && !basis) throw new TypeError('an explicit FDAAA applicability decision requires its evidence basis.');
  if (basis.length > 500) throw new RangeError('FDAAA applicability basis is limited to 500 characters.');
  return { firstConsentDate: firstConsent.date, firstConsentSource: firstConsent.source, fdaaaApplicability: source.fdaaaApplicability, fdaaaBasis: basis };
}

function dayDifference(later, earlier) { return parseCalendarDate(later) - parseCalendarDate(earlier); }

function assessIcmje(firstSubmittedDate, consentEvidence) {
  if (!consentEvidence.date) return {
    status: 'unknown', policy: 'At or before first patient consent for enrollment',
    reason: 'The cited registry field does not provide a first consent date.'
  };
  const submittedMinusConsent = dayDifference(firstSubmittedDate, consentEvidence.date);
  if (submittedMinusConsent < 0) return {
    status: 'submission-on-earlier-calendar-day', policy: 'At or before first patient consent for enrollment',
    calendarDayDifference: submittedMinusConsent, firstConsentSource: consentEvidence.source,
    reason: 'The first submitted date precedes the cited consent date; the registry records calendar dates, not time-of-day.'
  };
  if (submittedMinusConsent > 0) return {
    status: 'submission-on-later-calendar-day', policy: 'At or before first patient consent for enrollment',
    calendarDayDifference: submittedMinusConsent, firstConsentSource: consentEvidence.source,
    reason: 'The first submitted date follows the cited consent date at day precision.'
  };
  return {
    status: 'same-day-order-unknown', policy: 'At or before first patient consent for enrollment',
    calendarDayDifference: 0, firstConsentSource: consentEvidence.source,
    reason: 'Both source dates identify the same calendar day; neither supplies the time-of-day order.'
  };
}

function assessFdaaa(record, assumptions) {
  if (assumptions.fdaaaApplicability === 'not-assessed') return {
    status: 'not-assessed', rule: 'For an applicable clinical trial, submit the required information within 21 calendar days after first human subject enrollment.',
    reason: 'Applicability is not established; this instrument does not infer it from phase or study type.'
  };
  if (assumptions.fdaaaApplicability === 'not-applicable') return {
    status: 'not-applicable-per-reviewer-evidence', reviewerBasis: assumptions.fdaaaBasis,
    reason: 'The reviewer supplied this scope determination; the instrument does not independently classify an ACT.'
  };
  const start = record.fields.studyStartDate;
  if (start.type !== 'ACTUAL') return {
    status: 'unknown-estimated-start', reviewerBasis: assumptions.fdaaaBasis,
    reason: 'The registry start date is estimated, not an actual first enrollment date.'
  };
  const daysAfterStart = dayDifference(record.fields.firstSubmittedDate.value, start.value);
  if (daysAfterStart <= 21) return {
    status: 'inside-21-day-date-boundary', reviewerBasis: assumptions.fdaaaBasis,
    calendarDaysAfterActualStart: daysAfterStart,
    reason: 'The submitted calendar date is no more than 21 calendar days after the registry-reported actual start; the day-only record cannot certify all required fields or ACT scope.'
  };
  return {
    status: 'after-21-day-date-boundary', reviewerBasis: assumptions.fdaaaBasis,
    calendarDaysAfterActualStart: daysAfterStart,
    reason: 'The submitted calendar date is more than 21 calendar days after the registry-reported actual start; this alone is not a legal finding.'
  };
}

export function evaluateRegistrationEvidence(recordSource, assumptionsSource) {
  const record = validateTrialRecord(recordSource);
  const assumptions = validateReviewerAssumptions(assumptionsSource);
  const firstSubmission = record.fields.firstSubmittedDate.value;
  const firstPublicPost = record.fields.firstPostedDate.value;
  const actualStart = record.fields.studyStartDate.value;
  return {
    record,
    assumptions,
    chronology: {
      submissionToQcCalendarDays: dayDifference(record.fields.firstSubmitQcDate.value, firstSubmission),
      submissionToFirstPostCalendarDays: dayDifference(firstPublicPost, firstSubmission),
      firstPostToStudyStartCalendarDays: dayDifference(actualStart, firstPublicPost),
      identicalSubmissionAndPostingDates: firstSubmission === firstPublicPost
    },
    icmje: assessIcmje(firstSubmission, { date: assumptions.firstConsentDate, source: assumptions.firstConsentSource }),
    fdaaa: assessFdaaa(record, assumptions),
    interpretationBoundary: 'Date-field comparisons are conditional evidence, not legal, ethics, honesty, journal-admissibility, trial-eligibility, or clinical judgments.'
  };
}
