import { MAX_PACKET_BYTES, parseHandoffPacket, summarizeHandoffPacket } from './transport.mjs';

const packetFile = document.querySelector('#packet-file');
const packetMessage = document.querySelector('#packet-message');
const packetSummary = document.querySelector('#packet-summary');
const receivedRecords = document.querySelector('#received-records');
const recordBody = receivedRecords.querySelector('tbody');
const recordsEmpty = document.querySelector('#records-empty');
const packetPreview = document.querySelector('#packet-preview');
const packetJson = document.querySelector('#packet-json');
let latestRequest = 0;
let hasReceipt = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function stringValue(value) {
  const node = element('code', value === '' ? '（空字符串）' : value);
  node.dir = 'auto';
  if (value === '') node.className = 'empty-value';
  return node;
}

function prepareReceipt(packet) {
  const summary = summarizeHandoffPacket(packet);
  const summaryContent = document.createDocumentFragment();
  const facts = document.createElement('dl');
  facts.className = 'summary-facts';
  const originalComparison = summary.sameOriginal === null
    ? '未知：未收到原文，无法比较'
    : summary.sameOriginal ? '相同（收到的字符串完全相同）' : '不同（收到的字符串不同）';
  const factEntries = [
    ['接收方式', summary.mode === 'key-only' ? '仅搜索键 · key-only' : '携带原文 · carry-original'],
    ['文件声明的变换', packet.profile],
    ['收到的记录数', String(summary.receivedRecordCount) + ' 条 · A 与 B 分别保留'],
    ['搜索键是否相同', summary.sameSearchKey ? '相同；记录仍各自保留' : '不同；记录仍各自保留'],
    ['包内原文是否相同', originalComparison]
  ];
  for (const [label, value] of factEntries) {
    const fact = document.createElement('div');
    fact.append(element('dt', label), element('dd', value));
    facts.append(fact);
  }
  summaryContent.append(
    element('p', '已收到两条记录，分别列出。', 'receipt-heading'),
    facts,
    element('p', summary.missingOriginal
      ? '原文未知。可显示字段直接使用收到的搜索键，不把它当作原名。'
      : '可显示字段使用文件携带的原文；搜索键另列，不据此认定身份。', 'display-note')
  );

  const rows = document.createDocumentFragment();
  for (const record of summary.records) {
    const row = document.createElement('tr');
    const identifier = element('th', record.id);
    identifier.scope = 'row';
    identifier.dataset.label = '记录 ID';
    row.append(identifier);
    const fields = [
      ['收到的搜索键', stringValue(record.searchKey)],
      ['可用原文', record.original === null
        ? element('span', '未知（未随包携带）', 'unknown-value')
        : stringValue(record.original)],
      ['可显示字段', stringValue(record.displayValue)]
    ];
    for (const [label, value] of fields) {
      const cell = document.createElement('td');
      cell.dataset.label = label;
      cell.append(value);
      row.append(cell);
    }
    rows.append(row);
  }
  return { summaryContent, rows, preview: JSON.stringify(packet, null, 2) };
}

function setMessage(text, state) {
  packetMessage.textContent = text;
  packetMessage.dataset.state = state;
}

function retainedResultNote() {
  return hasReceipt ? '保留上一次成功结果及其包预览。' : '当前仍没有接收结果。';
}

packetFile.addEventListener('change', async () => {
  const request = ++latestRequest;
  const file = packetFile.files[0];
  packetFile.value = '';
  packetFile.removeAttribute('aria-invalid');
  if (!file) {
    setMessage('没有选择文件；' + retainedResultNote(), hasReceipt ? 'ready' : 'empty');
    return;
  }

  try {
    if (file.size > MAX_PACKET_BYTES) throw new Error('文件超过 128 KiB（131,072 字节）上限');
    setMessage('正在读取并校验所选文件；' + retainedResultNote(), 'loading');
    const text = await file.text();
    if (request !== latestRequest) return;
    const packet = parseHandoffPacket(text);
    const prepared = prepareReceipt(packet);
    packetSummary.replaceChildren(prepared.summaryContent);
    packetSummary.dataset.state = 'ready';
    recordBody.replaceChildren(prepared.rows);
    packetJson.textContent = prepared.preview;
    recordsEmpty.hidden = true;
    receivedRecords.hidden = false;
    packetPreview.hidden = false;
    hasReceipt = true;
    setMessage('已校验并应用所选交接文件。收到 A、B 两条记录；结构与字段校验不作真实性认证。', 'ready');
  } catch (error) {
    if (request !== latestRequest) return;
    packetFile.setAttribute('aria-invalid', 'true');
    const reason = error instanceof Error ? error.message : '无法读取或校验此文件';
    setMessage('导入失败：' + reason + '；' + retainedResultNote(), 'error');
  }
});
