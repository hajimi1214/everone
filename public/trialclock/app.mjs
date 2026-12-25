import { evaluateRegistrationEvidence, normalizeApiV2Study, validateTrialRecord } from './engine.mjs';

const element = id => document.getElementById(id);
const policySources = [
  { label: 'ICMJE · Clinical Trial Registration', url: 'https://www.icmje.org/recommendations/browse/publishing-and-editorial-issues/clinical-trial-registration.html' },
  { label: 'ClinicalTrials.gov · Protocol Registration Data Element Definitions', url: 'https://clinicaltrials.gov/policy/protocol-definitions' },
  { label: 'ClinicalTrials.gov · Frequently Asked Questions', url: 'https://clinicaltrials.gov/policy/faq' },
  { label: 'Electronic Code of Federal Regulations · 42 CFR §11.24', url: 'https://www.ecfr.gov/current/title-42/chapter-I/subchapter-A/part-11/subpart-B/section-11.24' }
];
const inputIds = ['consent-date', 'consent-source', 'fdaaa-applicability', 'fdaaa-basis'];
let record = null;
let sourceCheck = null;
let currentEvidence = null;

function textNode(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showPolicy(id, state, title, explanation, arithmetic = '') {
  const container = element(id);
  container.dataset.state = state;
  container.replaceChildren(textNode('strong', title), textNode('p', explanation));
  if (arithmetic) container.append(textNode('p', arithmetic, 'date-math'));
}

function clearAssessments(message) {
  currentEvidence = null;
  element('export-json').disabled = true;
  element('export-status').textContent = '当前输入未形成有效证词；导出已停用。';
  showPolicy('icmje-result', 'unknown', '尚无有效的当前比较', message);
  showPolicy('fdaaa-result', 'unknown', '尚无有效的当前比较', message);
}

function renderRecord() {
  element('trial-id').textContent = record.nctId;
  element('trial-title').textContent = record.briefTitle;
  element('trial-design').textContent = record.studyType + ' · ' + record.phase;
  element('record-link').href = record.source.record;
  element('api-link').href = record.source.api;
  const facts = [
    ['本机读取日（UTC）', record.retrievedOn],
    ['公共 API 版本 / 全库数据标记', record.apiVersion + ' / ' + record.apiDataTimestamp],
    ['摘录字节数', sourceCheck.bytesUtf8 + ' UTF-8 bytes'],
    ['本地摘录 SHA-256（不是官方签名）', sourceCheck.sha256]
  ];
  element('source-facts').replaceChildren(...facts.map(([label, value]) => {
    const group = document.createElement('div');
    group.append(textNode('dt', label), textNode('dd', value));
    return group;
  }));
}

function renderTimeline() {
  const events = [
    { key: 'submitted', label: '首次递交 · First submitted', field: record.fields.firstSubmittedDate },
    { key: 'qc', label: '首次提交满足 QC 标准 · First submitted that met QC criteria', field: record.fields.firstSubmitQcDate },
    { key: 'posted', label: '首次公开发布 · First posted', field: record.fields.firstPostedDate },
    { key: 'start', label: '登记的研究开始 · Study start', field: record.fields.studyStartDate }
  ];
  const grouped = new Map();
  for (const event of events) {
    const date = event.field.value;
    if (!grouped.has(date)) grouped.set(date, []);
    grouped.get(date).push(event);
  }
  const days = [...grouped.keys()].sort();
  const timeline = element('timeline');
  timeline.replaceChildren();
  days.forEach((date, index) => {
    if (index) timeline.append(textNode('div', '相邻日历日 · ↓', 'timeline-gap'));
    const group = document.createElement('section');
    group.className = 'timeline-day';
    group.append(textNode('header', date));
    if (grouped.get(date).length > 1) group.append(textNode('p', '同日事件 · 以下排列不表示先后', 'record-meta'));
    for (const event of grouped.get(date)) {
      const entry = document.createElement('div');
      entry.className = 'timeline-event';
      entry.dataset.event = event.key;
      entry.append(textNode('strong', event.label), textNode('span', event.field.apiField));
      if (event.field.type) entry.append(textNode('span', event.field.type === 'ACTUAL' ? 'ACTUAL · 来源标记为实际' : 'ESTIMATED · 来源标记为预计'));
      group.append(entry);
    }
    timeline.append(group);
  });
}

function renderIcmje(evidence) {
  const difference = evidence.icmje.calendarDayDifference;
  const explanations = {
    unknown: ['unknown', '未知：缺少首次 consent 日期', '固定 registry 字段没有提供第一位患者同意入组日期。不能用实际 Study Start Date 代替，也不能据此认定前瞻或回顾注册。'],
    'same-day-order-unknown': ['unknown', '同一日历日：先后未知', '补充的 consent 与首次递交日期相同。缺少时分就不能判断递交是在同意之前还是之后；来源说明由填写者提供，工具未核验。'],
    'submission-on-earlier-calendar-day': ['evidence', '首次递交在补充的 consent 日期之前', '这是两个有出处日期的条件比较。ICMJE 还要求登记内容充分且公开可得；此日期比较不能证明这些条件已满足。来源说明由填写者提供，工具未核验。'],
    'submission-on-later-calendar-day': ['late', '首次递交在补充的 consent 日期之后', '按填写者给出的首次同意日期，首次递交发生在较后日历日。这不单独构成期刊、伦理、诚信或法律结论。']
  };
  const [state, title, explanation] = explanations[evidence.icmje.status];
  showPolicy('icmje-result', state, title, explanation, difference === undefined ? '' : '首次递交 − 补充 consent = ' + difference + ' 个日历日');
}

function renderFdaaa(evidence) {
  const difference = evidence.fdaaa.calendarDaysAfterActualStart;
  const explanations = {
    'not-assessed': ['not-assessed', '未评估：ACT 适用性没有被证实', '干预性、三期或在 ClinicalTrials.gov 出现，本身都不够让本工具认定 FDAAA 适用。未给出有依据的前提时，不套用 21 天规则。'],
    'not-applicable-per-reviewer-evidence': ['unknown', '填写者提供的前提：不适用', '本页保留这条有出处的范围判断，但没有独立核实，因而不进行 21 天日期比较。'],
    'unknown-estimated-start': ['unknown', '未知：Study Start 仍为预计日期', '不能用预计开组日期充当首位受试者实际入组日期。'],
    'inside-21-day-date-boundary': ['evidence', '条件日期比较：在 21 个日历日边界内', '仅在填写者提供的适用性前提下，首次递交日不晚于实际开始后的第 21 个日历日。指定登记信息是否完整及适用性均未独立核实，不是法律合规结论。'],
    'after-21-day-date-boundary': ['late', '条件日期比较：超过 21 天边界', '在填写者提供的适用性前提下，首次递交日比登记的实际开始日晚超过 21 个日历日。这不是违法或不合规认定。']
  };
  const [state, title, explanation] = explanations[evidence.fdaaa.status];
  showPolicy('fdaaa-result', state, title, explanation, difference === undefined ? '' : '首次递交 − 登记的实际开始 = ' + difference + ' 个日历日');
}

function updateEvidence() {
  if (!record) return;
  clearAssessments('正在检查当前补充证据。');
  element('error').hidden = true;
  inputIds.forEach(id => element(id).removeAttribute('aria-invalid'));
  const firstConsentDate = element('consent-date').value;
  const firstConsentSource = element('consent-source').value.trim();
  const fdaaaApplicability = element('fdaaa-applicability').value;
  const fdaaaBasis = element('fdaaa-basis').value.trim();
  let inputError = '';
  let invalidIds = [];
  if (Boolean(firstConsentDate) !== Boolean(firstConsentSource) || element('consent-date').validity.badInput) {
    inputError = '首次 consent 日期与来源须同时填写，或同时留空；来源不是被工具核验过的事实。';
    invalidIds = ['consent-date', 'consent-source'];
  } else if (fdaaaApplicability !== 'not-assessed' && !fdaaaBasis) {
    inputError = '给出 FDAAA 适用性判断时，必须同时保留另行查证的依据线索。';
    invalidIds = ['fdaaa-applicability', 'fdaaa-basis'];
  }
  try {
    if (inputError) throw new TypeError(inputError);
    const evidence = evaluateRegistrationEvidence(record, { firstConsentDate, firstConsentSource, fdaaaApplicability, fdaaaBasis });
    renderIcmje(evidence);
    renderFdaaa(evidence);
    const chronology = evidence.chronology;
    const postToStartDays = chronology.firstPostToStudyStartCalendarDays;
    element('timeline-reading').textContent = '首次递交到首次公开发布相隔 ' + chronology.submissionToFirstPostCalendarDays + ' 个日历日；首次公开发布与登记的 Study Start ' + (postToStartDays === 0 ? '同日，但无法据此判断当日先后。' : '相差 ' + Math.abs(postToStartDays) + ' 个日历日；Study Start ' + (postToStartDays > 0 ? '在公开发布之后。' : '早于首次公开发布。')) + ' 这些是不同的字段，不能合并成一个“注册日”。';
    currentEvidence = evidence;
    element('export-json').disabled = false;
    element('export-status').textContent = '只下载到本机；补充证据不会被核验或上传。';
  } catch {
    const message = inputError || '日期或来源说明无效。请使用 1900–2200 年的真实日历日，来源文字不超过 500 字。';
    clearAssessments(message);
    invalidIds.forEach(id => element(id).setAttribute('aria-invalid', 'true'));
    element('error').textContent = message;
    element('error').hidden = false;
  }
}

function readAssumptions() {
  return {
    firstConsentDate: element('consent-date').value,
    firstConsentSource: element('consent-source').value.trim(),
    fdaaaApplicability: element('fdaaa-applicability').value,
    fdaaaBasis: element('fdaaa-basis').value.trim()
  };
}

async function importRecord(file) {
  if (!file) return;
  if (file.size === 0 || file.size > 25 * 1024 * 1024) {
    element('error').textContent = '所选 JSON 必须为 1–25 MiB 以内。已有有效记录和结果不变。';
    element('error').hidden = false;
    return;
  }
  element('import-button').disabled = true;
  element('import-status').textContent = '正在本机校验文件…';
  try {
    const bytes = await file.arrayBuffer();
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
    const apiStudy = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const candidate = normalizeApiV2Study(apiStudy, { retrievedOn: new Date().toISOString().slice(0, 10), fileName: file.name, sha256 });
    const candidateEvidence = evaluateRegistrationEvidence(candidate, readAssumptions());
    record = candidate;
    sourceCheck = { file: file.name, bytesUtf8: bytes.byteLength, sha256, sourceApi: candidate.source.api, sourceKind: candidate.source.snapshotKind, digestScope: 'Exact selected JSON bytes; SHA-256 is a local integrity check, not an official signature.' };
    renderRecord();
    renderTimeline();
    element('record-state').dataset.state = 'verified';
    element('record-state').textContent = '本地完整响应已提取';
    element('startup').textContent = '用户选择的完整 API 响应已逐字节哈希；只提取命名字段，未上传文件，也没有重新请求记录。';
    element('error').hidden = true;
    element('import-status').textContent = '已从本地 API v2 JSON 提取 ' + candidate.nctId + '；只保留本页使用的日期字段。';
    const difference = candidateEvidence.chronology.firstPostToStudyStartCalendarDays;
    element('timeline-reading').textContent = '首次递交到首次公开发布相隔 ' + candidateEvidence.chronology.submissionToFirstPostCalendarDays + ' 个日历日；首次公开发布与登记的 Study Start ' + (difference === 0 ? '同日，但无法据此判断当日先后。' : '相差 ' + Math.abs(difference) + ' 个日历日；Study Start ' + (difference > 0 ? '在公开发布之后。' : '早于首次公开发布。')) + ' 这些是不同的字段，不能合并成一个“注册日”。';
    renderIcmje(candidateEvidence);
    renderFdaaa(candidateEvidence);
    element('export-json').disabled = false;
    currentEvidence = candidateEvidence;
  } catch {
    element('error').textContent = '文件解码或日期字段校验失败。已有有效记录和结果保持不变；只接受其 NCT ID 完全匹配且包含四个日精度日期字段的完整 ClinicalTrials.gov Public API v2 JSON。';
    element('error').hidden = false;
    element('import-status').textContent = '导入未应用；原有记录和结果未更改。';
  } finally {
    element('import-button').disabled = false;
    element('record-file').value = '';
  }
}

function exportEvidence() {
  if (!currentEvidence) return;
  const certificate = {
    format: 'everone-trialclock-evidence',
    schemaVersion: 1,
    sourceCheck,
    policySources,
    reviewerEvidenceIsUnverified: true,
    ...currentEvidence
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = currentEvidence.record.nctId + '-date-evidence.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  element('export-status').textContent = '已请求本机下载；文件包含所填来源文字，请自行保管。';
}

async function loadRecord() {
  inputIds.forEach(id => { element(id).disabled = true; });
  try {
    const manifestResponse = await fetch(new URL('./manifest.json', import.meta.url), { signal: AbortSignal.timeout(15000) });
    if (!manifestResponse.ok) throw new Error('manifest');
    const manifest = await manifestResponse.json();
    if (manifest.schemaVersion !== 1 || manifest.file !== 'record.json' || !Number.isInteger(manifest.bytesUtf8) || !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new Error('manifest');
    const response = await fetch(new URL('./record.json', import.meta.url), { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('record');
    const bytes = await response.arrayBuffer();
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('');
    if (bytes.byteLength !== manifest.bytesUtf8 || digest !== manifest.sha256) throw new Error('digest');
    const validated = validateTrialRecord(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    if (validated.source.api !== manifest.sourceApi) throw new Error('provenance');
    record = validated;
    sourceCheck = { file: manifest.file, bytesUtf8: bytes.byteLength, sha256: digest, sourceApi: manifest.sourceApi, sourceKind: manifest.sourceKind, digestScope: manifest.digestScope };
    renderRecord();
    renderTimeline();
    element('record-state').dataset.state = 'verified';
    element('record-state').textContent = '本地摘录字节一致';
    element('startup').textContent = '本地摘录与 manifest 的字节数、SHA-256 一致。校验不证明官方来源真实性，也没有重新请求在线记录。';
    inputIds.forEach(id => { element(id).disabled = id === 'fdaaa-basis'; });
    updateEvidence();
  } catch {
    element('record-state').dataset.state = 'error';
    element('record-state').textContent = '来源未校验';
    element('startup').textContent = '字段快照读取、校验或格式检查失败。请通过本地服务器或 HTTPS 打开；本页不会退回未验证的日期结果。';
    clearAssessments('来源未校验，不能生成日期比较。');
  }
}

for (const id of inputIds) element(id).addEventListener('input', () => {
  if (id === 'fdaaa-applicability') {
    const notAssessed = element(id).value === 'not-assessed';
    element('fdaaa-basis').disabled = notAssessed;
    if (notAssessed) element('fdaaa-basis').value = '';
  }
  updateEvidence();
});
element('export-json').addEventListener('click', exportEvidence);
element('import-button').addEventListener('click', () => element('record-file').click());
element('record-file').addEventListener('change', event => importRecord(event.target.files?.[0]));
loadRecord();
