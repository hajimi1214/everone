import data from './data.json' with { type: 'json' };
import { makeWitness } from './engine.mjs';

const byId = id => document.getElementById(id);
const namespace = 'http://www.tei-c.org/ns/1.0';
const suffixes = ['a', 'b'];
let witness = null;
let ready = false;
let draftValid = false;

function escape(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

function hypotheses() {
  return suffixes.map(suffix => ({ target: Number(byId('target').value), start: Number(byId('start').value), leafCount: Number(byId('count-' + suffix).value), structure: byId('structure-' + suffix).value }));
}

function diagram(result, offset = 0) {
  const { hypothesis, end, pairs } = result;
  const heading = `旧号 ${hypothesis.start}–${end} · ${hypothesis.leafCount} 叶 · 条件示意`;
  if (hypothesis.structure === 'unknown') {
    return `<g transform="translate(0 ${offset})"><text x="300" y="34" text-anchor="middle" fill="#746b72" font-size="13">${escape(heading)}</text><text x="300" y="160" text-anchor="middle" font-size="92" fill="#b4a8b0">?</text><text x="300" y="220" text-anchor="middle" font-size="16" fill="#49364c">不作完整双叶假设，连接保持未知</text></g>`;
  }
  const position = number => 38 + (number - hypothesis.start) * 524 / (hypothesis.leafCount - 1);
  const strokes = pairs.map((pair, index) => {
    const left = position(pair.left);
    const right = position(pair.right);
    const top = 63 + index * Math.min(18, 140 / pairs.length);
    const color = pair.selected ? '#a44f39' : '#c3b9bf';
    return `<path d="M ${left} 239 V ${top + 24} Q ${left} ${top} ${left + 24} ${top} H ${right - 24} Q ${right} ${top} ${right} ${top + 24} V 239" fill="none" stroke="${color}" stroke-width="${pair.selected ? 3.5 : 1.4}"/>`;
  }).join('');
  const leaves = Array.from({ length: hypothesis.leafCount }, (_, index) => {
    const number = hypothesis.start + index;
    const listed = data.evidence.earlyNumbers.includes(number);
    const selected = number === hypothesis.target;
    const partner = number === result.partner?.number;
    const horizontal = position(number);
    return `<circle cx="${horizontal}" cy="239" r="${selected || partner ? 7 : 4}" fill="${selected ? '#342c35' : listed ? '#557267' : '#faf8f1'}" stroke="${partner ? '#a44f39' : listed ? '#557267' : '#a44f39'}" stroke-width="${partner ? 3 : 1.2}"${!listed ? ' stroke-dasharray="2 2"' : ''}/><text x="${horizontal}" y="270" text-anchor="middle" fill="${selected || partner ? '#a44f39' : '#746b72'}" font-size="${hypothesis.leafCount > 16 ? 11 : 15}">${number}</text>`;
  }).join('');
  return `<g transform="translate(0 ${offset})"><text x="300" y="32" text-anchor="middle" fill="#746b72" font-size="13">${escape(heading)}</text>${strokes}${leaves}<text x="300" y="307" text-anchor="middle" fill="#746b72" font-size="12">按假设的旧号顺序排布；不是实物展开或现代叶次</text></g>`;
}

function renderResult(result, suffix) {
  const { hypothesis, partner } = result;
  const label = partner ? `<strong>${partner.number}</strong>` : '<strong class="unknown-answer">未知</strong>';
  const statusText = partner ? `旧叶 ${partner.number}：<b>${partner.catalogStatus === 'listed' ? '目录旧号摘要已列' : '目录旧号摘要未列'}</b>。实物是否存在、是否相连：<b>未知</b>。` : escape(result.explanation);
  byId('model-' + suffix + '-title').textContent = `如果是一帖 ${hypothesis.leafCount} 叶`;
  const buttons = Array.from({ length: hypothesis.leafCount }, (_, index) => {
    const number = hypothesis.start + index;
    return `<button type="button" data-leaf="${number}" class="${number === hypothesis.target ? 'active ' : ''}${data.evidence.earlyNumbers.includes(number) ? '' : 'not-listed'}" aria-label="追问旧叶号 ${number}" aria-pressed="${number === hypothesis.target}"${number > 10000 ? ' disabled' : ''}>${number}</button>`;
  }).join('');
  byId('result-' + suffix).innerHTML = `<p class="answer">旧叶 ${hypothesis.target} 的条件对应叶${label}</p><p class="catalog-status">${statusText}</p><div class="plot-scroll"><svg class="diagram" viewBox="0 0 600 328" role="img" aria-label="假设 ${suffix.toUpperCase()} 的条件双叶图；${partner ? '旧叶 ' + hypothesis.target + ' 与 ' + partner.number + ' 条件相连' : '对应叶未知'}" xmlns="http://www.w3.org/2000/svg">${diagram(result)}</svg></div><div class="selection-strip" aria-label="更换目标旧叶号，不改变假设">${buttons}</div>${partner ? `<p class="formula">${hypothesis.start} + ${result.end} − ${hypothesis.target} = ${partner.number}<br>起始旧号 + 结束旧号 − 目标旧号 = 条件对应旧号</p>` : ''}<details><summary>这张图依赖什么假设？</summary><ul>${result.assumptions.map(assumption => '<li>' + escape(assumption) + '</li>').join('')}</ul></details>`;
}

function update() {
  if (!ready) return;
  try {
    for (const id of ['target', 'start']) {
      if (!byId(id).checkValidity() || byId(id).value === '') throw new Error('目标旧叶号和帖起点须为 1–10000 的整数。旧结果保留，但暂不可导出。');
    }
    const next = makeWitness(data, hypotheses());
    witness = next;
    draftValid = true;
    byId('models').classList.remove('stale');
    byId('draft-state').textContent = '';
    next.analysis.results.forEach((result, index) => renderResult(result, suffixes[index]));
    const partners = next.analysis.partnerNumbers;
    byId('comparison').textContent = next.analysis.agreement === 'same' ? `两种假设都把旧叶 ${byId('target').value} 连向旧叶 ${partners[0]}。一致仍以这些假设成立为条件。` : next.analysis.agreement === 'different' ? `同一旧叶 ${byId('target').value}，条件对应叶却是 ${partners.join(' 或 ')}。改变的不是史料，而是假设。` : '至少一种假设没有确定对应叶。不能用另一张完整的图，替它填上答案。';
    for (const button of byId('early-numbers').querySelectorAll('button')) {
      const selected = Number(button.dataset.leaf) === Number(byId('target').value);
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  } catch (error) {
    draftValid = false;
    byId('models').classList.add('stale');
    byId('draft-state').textContent = error.message + (witness ? ' 下方为上一次有效假设。' : '');
  }
  byId('export-json').disabled = !draftValid;
  byId('export-svg').disabled = !draftValid;
  byId('export-state').textContent = '';
}

function download(contents, type, name) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  byId('export-state').textContent = '已生成本地文件；其中的未列 / 未知状态未被改写。';
}

function exportSvg() {
  if (!draftValid || !witness) return;
  const notes = [
    '完整双叶模型：原始帖完整套叠；旧号有效且连续；无单叶、插叶或补叶。',
    '不作完整双叶假设时，连接未知；超出帖范围时，不推导对应叶。',
    '连线只是条件推导；目录未列不等于实物缺叶；旧号不对应现代叶。',
    '已列：绿色实心点。未列：空心虚线点。目标：深色点。条件对应：红圈。',
    '来源：' + data.source.url,
    'SHA-256：' + data.source.sha256,
    '元数据：CC0 1.0；本图未使用手稿影像。完整证据与假设在 SVG metadata 中。'
  ];
  const summaries = witness.analysis.results.map((result, index) => `<text x="28" y="${64 + index * 380}" font-size="18" fill="#a44f39">${suffixes[index].toUpperCase()} · 旧叶 ${result.hypothesis.target} → ${result.partner?.number ?? '未知'} · ${result.partner ? result.partner.catalogStatus === 'listed' ? '目录已列；实物状态未知' : '目录未列；实物状态未知' : '不推导连接'}</text>${diagram(result, 76 + index * 380)}`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="1680" viewBox="0 0 640 1120"><title>悬叶 / Unbound — 条件装订假设，不是历史复原</title><metadata>${escape(JSON.stringify(witness))}</metadata><rect width="640" height="1120" fill="#faf8f1"/><g font-family="sans-serif"><text x="28" y="30" font-size="13" fill="#746b72">悬叶 / UNBOUND · PENN LJS 479 · 条件对应叶，不是实物连接</text>${summaries}${notes.map((note, index) => `<text x="28" y="${895 + index * 26}" font-size="${index === 4 || index === 5 ? 8 : 11}" fill="#49364c">${escape(note)}</text>`).join('')}</g></svg>`;
  download(svg, 'image/svg+xml', 'unbound-conditional-sheets.svg');
}

async function initialize() {
  const response = await fetch('./source.xml');
  if (!response.ok) throw new Error('无法读取本地 TEI 档案。');
  const buffer = await response.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  if (buffer.byteLength !== data.source.bytes || hash !== data.source.sha256) throw new Error('源文件指纹不匹配；未启用推导或导出。');
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(buffer), 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('TEI XML 无法解析。');
  const textOf = name => xml.getElementsByTagNameNS(namespace, name)[0]?.textContent;
  if (textOf('foliation') !== data.evidence.foliationText || textOf('extent') !== data.evidence.extentText || textOf('summary') !== data.evidence.summaryText) throw new Error('摘录与原始目录不一致；未启用推导。');
  const range = data.evidence.foliationText.match(/; ([0-9, -]+), early foliation/);
  if (!range) throw new Error('无法核对早期叶号摘要。');
  const numbers = range[1].split(',').flatMap(part => {
    const [first, last = first] = part.trim().split('-').map(Number);
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  });
  const surfaces = [...xml.getElementsByTagNameNS(namespace, 'surface')].map(surface => surface.getAttribute('n')).filter(label => /^[0-9]+[rv]$/.test(label));
  if (JSON.stringify(numbers) !== JSON.stringify(data.evidence.earlyNumbers) || JSON.stringify(surfaces) !== JSON.stringify(data.evidence.modernSurfaces) || data.evidence.correspondence !== null) throw new Error('叶号摘录核对失败；没有推导旧号与现代叶面的映射。');
  for (const suffix of suffixes) {
    byId('count-' + suffix).innerHTML = Array.from({ length: 12 }, (_, index) => { const count = 2 + index * 2; return `<option value="${count}">${count} 叶 / ${count / 2} 张双叶</option>`; }).join('');
    byId('count-' + suffix).value = suffix === 'a' ? '8' : '10';
    byId('count-' + suffix).addEventListener('change', update);
    byId('structure-' + suffix).addEventListener('change', update);
  }
  for (const [id, value] of [['extent', data.evidence.extentText], ['foliation', data.evidence.foliationText], ['summary', data.evidence.summaryText], ['count-caution', data.evidence.countCaution]]) byId(id).textContent = value;
  byId('early-numbers').innerHTML = numbers.map(number => `<button type="button" data-leaf="${number}" aria-label="以目录旧叶号 ${number} 为目标" aria-pressed="false">${number}</button>`).join('');
  byId('fingerprint').textContent = `${data.source.bytes.toLocaleString()} bytes · SHA-256 ${hash}`;
  byId('source-state').textContent = `TEI 字节与摘录已核对 · ${data.evidence.modernLeafCount} 叶的记载 · ${numbers.length} 个早期叶号 · 没有旧号—现代叶映射`;
  byId('hypotheses').addEventListener('submit', event => event.preventDefault());
  byId('hypotheses').addEventListener('input', update);
  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-leaf]');
    if (!button) return;
    byId('target').value = button.dataset.leaf;
    update();
  });
  byId('reset').addEventListener('click', () => {
    byId('target').value = '12'; byId('start').value = '11';
    byId('count-a').value = '8'; byId('count-b').value = '10';
    for (const suffix of suffixes) byId('structure-' + suffix).value = 'regular';
    update();
  });
  byId('export-json').addEventListener('click', () => { if (draftValid && witness) download(JSON.stringify(witness, null, 2), 'application/json', 'unbound-conditional-witness.json'); });
  byId('export-svg').addEventListener('click', exportSvg);
  ready = true;
  byId('instrument').hidden = false;
  update();
}

initialize().catch(error => { byId('source-state').textContent = error.message; byId('source-state').style.color = '#a44f39'; });
