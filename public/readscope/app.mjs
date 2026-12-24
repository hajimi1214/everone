import { recallNotice } from './data.mjs';
import { evaluateNotice, validateEvaluation } from './engine.mjs';

const selectors = {
  model: document.querySelector('#model-marking'),
  dateCode: document.querySelector('#date-code'),
  button: document.querySelector('#check-button'),
  container: document.querySelector('#decision'),
  title: document.querySelector('#decision-title'),
  detail: document.querySelector('#decision-detail'),
  modelCondition: document.querySelector('#condition-model'),
  yearCondition: document.querySelector('#condition-year'),
  codeCondition: document.querySelector('#condition-code'),
  symbol: document.querySelector('.status-symbol'),
  label: document.querySelector('.decision-label')
};

const statuses = {
  'matches-date-code-fragment': { label: 'RESULT / 符合此公告条件', symbol: '✓' },
  'does-not-match-this-notice': { label: 'RESULT / 未命中此公告条件', symbol: '↘' },
  'cannot-determine': { label: 'RESULT / 仍需核对', symbol: '?' }
};

function displayModel(input) {
  if (input === 'cpsc-p100s') return '匹配：P100S';
  if (input === 'manufacturer-p100-su') return '写作 P100 SU · 不自动合并';
  if (input === 'other') return '不是本公告型号';
  return '未确认';
}

function displayYear(state) {
  if (state === 'matches-2023') return '匹配：2023';
  if (state === 'does-not-match-2023-year') return '码内年份与 2023 不同';
  if (state === 'not-applicable') return '该型号不适用';
  return '未确认';
}

function displayCode(state, value) {
  if (state === 'threshold-or-higher') return value + ' · 已达门槛';
  if (state === 'below-stated-threshold') return value + ' · 早于 2308';
  if (state === 'invalid-week') return value + ' · 周码不可解释';
  return '未确认';
}

function check() {
  const evaluation = evaluateNotice(recallNotice, {
    model: selectors.model.value,
    dateCode: selectors.dateCode.value
  });
  validateEvaluation(evaluation);
  const status = statuses[evaluation.status];
  selectors.container.dataset.status = evaluation.status;
  selectors.container.classList.remove('result-pulse');
  void selectors.container.offsetWidth;
  selectors.container.classList.add('result-pulse');
  selectors.title.textContent = evaluation.title;
  selectors.detail.textContent = evaluation.detail;
  selectors.modelCondition.textContent = displayModel(selectors.model.value);
  selectors.yearCondition.textContent = displayYear(evaluation.conditions.manufactureYear);
  selectors.codeCondition.textContent = displayCode(evaluation.conditions.dateCode, selectors.dateCode.value.trim());
  selectors.symbol.textContent = status.symbol;
  selectors.label.textContent = status.label;
}

if (Object.values(selectors).some((element) => !element)) {
  throw new Error('召回条件判读界面不完整。');
}

for (const eventName of ['input', 'change']) {
  selectors.model.addEventListener(eventName, check);
  selectors.dateCode.addEventListener(eventName, check);
}
selectors.button.addEventListener('click', check);

for (const button of document.querySelectorAll('[data-date-code]')) {
  button.addEventListener('click', () => {
    selectors.model.value = button.dataset.model;
    selectors.dateCode.value = button.dataset.dateCode;
    check();
    selectors.title.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

check();
