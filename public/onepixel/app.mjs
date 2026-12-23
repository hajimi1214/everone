import { evaluateStandardizedCell } from './engine.mjs';

const examples = [
  [
    { id: 'a', label: '虚构位置 A', checklistOccurrence: 0.25, conditionalExpectedCount: 4 },
    { id: 'b', label: '虚构位置 B', checklistOccurrence: 0.5, conditionalExpectedCount: 2 }
  ],
  [
    { id: 'a', label: '虚构位置 A', checklistOccurrence: 0.4, conditionalExpectedCount: 2.5 },
    { id: 'b', label: '虚构位置 B', checklistOccurrence: 0.2, conditionalExpectedCount: 5 }
  ]
];
const element = (id) => document.getElementById(id);
let exampleIndex = 0;
let visits = 5;
let guess = '';
let revealed = false;

function percent(value) { return (value * 100).toFixed(1) + '%'; }
function decimal(value) { return Number(value.toFixed(2)).toString(); }

function render() {
  const sites = examples[exampleIndex];
  const values = sites.map((site) => evaluateStandardizedCell(site, visits));
  element('visit-value').textContent = visits + ' 次';
  element('example-label').textContent = '虚构参数组 ' + (exampleIndex + 1) + ' / ' + examples.length;
  element('occurrence-type-a').textContent = sites[0].checklistOccurrence > sites[1].checklistOccurrence
    ? 'HIGHER OCCURRENCE' : sites[0].checklistOccurrence < sites[1].checklistOccurrence ? 'LOWER OCCURRENCE' : 'SAME OCCURRENCE';
  element('occurrence-type-b').textContent = sites[1].checklistOccurrence > sites[0].checklistOccurrence
    ? 'HIGHER OCCURRENCE' : sites[1].checklistOccurrence < sites[0].checklistOccurrence ? 'LOWER OCCURRENCE' : 'SAME OCCURRENCE';
  element('fiction-note').textContent = decimal(sites[0].checklistOccurrence) + ' × ' + decimal(sites[0].conditionalExpectedCount)
    + ' 与 ' + decimal(sites[1].checklistOccurrence) + ' × ' + decimal(sites[1].conditionalExpectedCount)
    + ' 都等于 ' + decimal(values[0].expectedRelativeAbundance)
    + '。这些不是物种调查值；它们是为了显出乘积可识别性而选的虚构参数。';
  if (!revealed) element('reveal').textContent = '揭开 ' + visits + ' 次的结果';
  for (const [index, site] of sites.entries()) {
    const result = values[index];
    element('occurrence-' + site.id).textContent = percent(result.checklistOccurrence);
    element('conditional-' + site.id).textContent = decimal(result.conditionalExpectedCount) + ' 只';
    element('abundance-' + site.id).textContent = decimal(result.expectedRelativeAbundance);
    element('zero-' + site.id).textContent = percent(result.probabilityNoOccurrence);
    element('bar-' + site.id).style.width = Math.max(2, result.probabilityNoOccurrence * 100) + '%';
    element('bar-' + site.id).setAttribute('aria-valuenow', String((result.probabilityNoOccurrence * 100).toFixed(1)));
    element('total-' + site.id).textContent = decimal(result.expectedCountAcrossVisits) + ' 只';
  }
  if (revealed) {
    element('result').hidden = false;
    element('answer').textContent = values[0].probabilityNoOccurrence > values[1].probabilityNoOccurrence
      ? 'A' : values[1].probabilityNoOccurrence > values[0].probabilityNoOccurrence ? 'B' : '一样';
    const answer = element('answer').textContent.toLowerCase();
    element('guess-feedback').textContent = guess
      ? guess === answer ? '你的预测一致。还要记住：同一个期望值，并不意味着同样常见的零记录。'
        : '你的预测不同。数学模型给出的不是地点实测，而是在这些假设下的比较。'
      : '这是模型比较，不是一次实际调查。';
  }
}

for (const button of document.querySelectorAll('[data-guess]')) {
  button.addEventListener('click', () => {
    guess = button.dataset.guess;
    for (const choice of document.querySelectorAll('[data-guess]')) {
      choice.setAttribute('aria-pressed', String(choice === button));
    }
    if (revealed) render();
  });
}

element('visits').addEventListener('input', (event) => {
  visits = Number(event.target.value);
  if (revealed) render();
  else {
    element('visit-value').textContent = visits + ' 次';
    element('reveal').textContent = '揭开 ' + visits + ' 次的结果';
  }
});

element('reveal').addEventListener('click', () => {
  revealed = true;
  element('result').hidden = false;
  element('reveal').textContent = '重看这个比较';
  render();
});

element('change-example').addEventListener('click', () => {
  exampleIndex = (exampleIndex + 1) % examples.length;
  guess = '';
  revealed = false;
  element('result').hidden = true;
  for (const button of document.querySelectorAll('[data-guess]')) {
    button.setAttribute('aria-pressed', 'false');
  }
  for (const button of document.querySelectorAll('[data-guess]')) {
    if (button.dataset.guess === 'a') button.textContent = '位置 A';
    if (button.dataset.guess === 'b') button.textContent = '位置 B';
    if (button.dataset.guess === 'same') button.textContent = '一样';
  }
  render();
});

render();
