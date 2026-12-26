import { compareFields, resolveFields } from './merge.mjs';

const namespace = 'https://tropy.org/v1/tropy#';
const requiredContext = {
  '@version': 1.1,
  '@vocab': namespace,
  template: { '@type': '@id' },
  photo: { '@id': namespace + 'photo', '@container': '@list' },
  note: { '@id': namespace + 'note', '@container': '@list' },
  selection: { '@id': namespace + 'selection', '@container': '@list' }
};
const imageKeys = ['angle', 'brightness', 'contrast', 'height', 'hue', 'mirror', 'negative',
  'saturation', 'sharpen', 'width'];
const photoKeys = ['checksum', 'color', 'density', 'filename', 'mimetype', 'orientation', 'page',
  'path', 'protocol', 'size'];
const forbiddenKeys = new Set(['@id', '@context', 'list', 'transcription']);
const reservedNames = new Set(['Item', 'Photo', 'Selection', 'Note', 'template', 'photo', 'selection', 'note',
  'tag', 'list', 'transcription', 'text', 'html', 'markdown', ...imageKeys, ...photoKeys, 'x', 'y']);

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function detach(value) {
  return JSON.parse(JSON.stringify(value));
}

function plain(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + '须为对象。');
}

function string(value, label, maximum = 200000) {
  if (typeof value !== 'string' || value.length > maximum) throw new Error(label + '须为受限文本。');
}

function number(value, label, minimum, maximum) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(label + '的范围无效。');
  }
}

function uri(value) {
  return typeof value === 'string' && /^https?:\/\/[^\s<>]+$/.test(value);
}

function checkContext(context) {
  plain(context, '@context');
  for (const [key, value] of Object.entries(requiredContext)) {
    if (canonical(context[key]) !== canonical(value)) throw new Error('仅接受 Tropy 1.17.3 原生内联上下文。');
  }
  for (const [key, value] of Object.entries(context)) {
    if (Object.hasOwn(requiredContext, key)) continue;
    if (key.startsWith('@') || reservedNames.has(key)) throw new Error('不接受重定义保留 JSON-LD 词项。');
    if (typeof value === 'string' && uri(value) && !value.startsWith(namespace)) continue;
    if (value && typeof value === 'object' && !Array.isArray(value) && uri(value['@id'])
      && !value['@id'].startsWith(namespace) && uri(value['@type'])
      && Object.keys(value).length === 2) continue;
    throw new Error('未覆盖的 JSON-LD 词项映射：' + key);
  }
}

function notes(value) {
  if (!Array.isArray(value) || value.length > 32) throw new Error('每处须为至多 32 条笔记的完整数组。');
  for (const note of value) {
    plain(note, '笔记');
    if (note['@type'] !== 'Note' || !Object.hasOwn(note, 'html')) {
      throw new Error('笔记必须包含原生 Note 类型和 html；仅文本导出无法原生回导。');
    }
    for (const [key, content] of Object.entries(note)) {
      if (key === '@type') continue;
      if (!['text', 'html', 'markdown'].includes(key)) throw new Error('未覆盖的笔记字段：' + key);
      if (typeof content === 'string') string(content, '笔记');
      else {
        plain(content, '带语言笔记');
        if (Object.keys(content).length !== 2 || !Object.hasOwn(content, '@value')
          || !Object.hasOwn(content, '@language')) throw new Error('未覆盖的笔记语言记录。');
        string(content['@value'], '笔记');
        string(content['@language'], '笔记语言', 64);
      }
    }
  }
}

function termIri(key, context) {
  if (uri(key)) return key;
  const direct = context[key];
  if (typeof direct === 'string') return direct;
  if (direct && typeof direct === 'object') return direct['@id'];
  const boundary = key.indexOf(':');
  if (boundary > 0) {
    const prefix = context[key.slice(0, boundary)];
    if (typeof prefix === 'string' && uri(prefix)) return prefix + key.slice(boundary + 1);
  }
  return null;
}

function metadata(key, value, context) {
  if (key.startsWith('@') || reservedNames.has(key)) throw new Error('未覆盖的原生字段：' + key);
  const prefix = key.includes(':') ? key.slice(0, key.indexOf(':')) : null;
  if (!uri(key) && !Object.hasOwn(context, key)
    && !(prefix && typeof context[prefix] === 'string' && uri(context[prefix]))) {
    throw new Error('元数据字段没有明确的外部词项映射：' + key);
  }
  if (!uri(termIri(key, context)) || termIri(key, context).startsWith(namespace)) {
    throw new Error('元数据不得伪装成 Tropy 结构词项。');
  }
  if (typeof value === 'string') { string(value, '元数据'); return; }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return;
  plain(value, '元数据值');
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('@value') || !keys.includes('@type') || !uri(value['@type'])) {
    throw new Error('仅支持原生单一带类型元数据值。');
  }
  string(value['@value'], '带类型元数据');
}

function template(value, kind) {
  const suffix = kind === 'Item' ? 'generic' : kind.toLowerCase();
  if (value !== 'https://tropy.org/v1/templates/' + suffix) {
    throw new Error('首版仅支持 Tropy 内置 ' + suffix + ' 模板，避免缺少模板时静默回退。');
  }
}

function structure(record, kind, context) {
  plain(record, kind);
  if (record['@type'] !== kind) throw new Error('原生对象类型不符：' + kind);
  template(record.template, kind);
  const fixed = { '@type': record['@type'], template: record.template };
  const values = {};
  const fixedKeys = kind === 'Photo' ? [...imageKeys, ...photoKeys]
    : kind === 'Selection' ? [...imageKeys, 'x', 'y'] : [];
  for (const [key, value] of Object.entries(record)) {
    if (key === '@type' || key === 'template') continue;
    if (forbiddenKeys.has(key)) throw new Error('首版不接受列表、转写、嵌套上下文或实体 ID：' + key);
    if (fixedKeys.includes(key)) { fixed[key] = value; continue; }
    if (key === 'photo' && kind === 'Item') continue;
    if (key === 'selection' && kind === 'Photo') continue;
    if (key === 'note' && kind !== 'Item') { notes(value); values.note = value; continue; }
    if (key === 'tag' && kind === 'Item') {
      if (!Array.isArray(value) || value.length > 100 || value.some(tag => typeof tag !== 'string' || !tag.length || tag.length > 200)) {
        throw new Error('标签须为受限的原生文本数组。');
      }
      values.tag = value;
      continue;
    }
    metadata(key, value, context);
    values[key] = value;
  }
  for (const key of imageKeys) {
    if (!Object.hasOwn(fixed, key)) continue;
    if (['mirror', 'negative'].includes(key)) {
      if (typeof fixed[key] !== 'boolean') throw new Error('图像布尔调整值无效。');
    } else number(fixed[key], key, -1000000, 1000000);
  }
  if ((fixed.angle ?? 0) !== 0 || (fixed.mirror ?? false)) {
    throw new Error('首版仅接受未旋转、未镜像的固定矩形与照片。');
  }
  return { fixed, values };
}

function readExport(input) {
  compareFields({ document: input }, {}, {});
  const document = detach(input);
  plain(document, '导出');
  if (document.version !== '1.17.3' || Object.keys(document).some(key => !['@context', '@graph', 'version'].includes(key))) {
    throw new Error('首版仅接受未扩展的 Tropy 1.17.3 原生 JSON-LD 导出。');
  }
  checkContext(document['@context']);
  if (!Array.isArray(document['@graph']) || document['@graph'].length !== 1) throw new Error('每份导出必须恰有一个条目。');
  const item = document['@graph'][0];
  const itemParts = structure(item, 'Item', document['@context']);
  if (!Array.isArray(item.photo) || item.photo.length !== 1) throw new Error('条目必须恰有一张照片。');
  const photo = item.photo[0];
  const photoParts = structure(photo, 'Photo', document['@context']);
  number(photo.width, '照片宽', 1, 100000);
  number(photo.height, '照片高', 1, 100000);
  string(photo.checksum, '照片 checksum', 256);
  if (photo.checksum.length < 8 || photo.checksum === 'badc0de' || photo.protocol !== 'file'
    || typeof photo.path !== 'string' || !photo.path.length) {
    throw new Error('须有同一照片的 checksum 与本地 file 路径；本页不会访问该路径。');
  }
  if ((photo.orientation ?? 1) !== 1 || (photo.page ?? 0) !== 0) throw new Error('首版不接受方向变换或多页图像。');
  const regions = [];
  const selections = new Map();
  const sourceSelections = photo.selection ?? [];
  if (!Array.isArray(sourceSelections) || sourceSelections.length > 24) throw new Error('首版接受至多 24 处固定矩形选区。');
  for (const selection of sourceSelections) {
    const parts = structure(selection, 'Selection', document['@context']);
    number(selection.x, '选区 x', 0, photo.width);
    number(selection.y, '选区 y', 0, photo.height);
    number(selection.width, '选区宽', Number.MIN_VALUE, photo.width);
    number(selection.height, '选区高', Number.MIN_VALUE, photo.height);
    if (selection.x + selection.width > photo.width || selection.y + selection.height > photo.height) throw new Error('选区超出照片范围。');
    const key = 'region:' + [selection.x, selection.y, selection.width, selection.height].join(',');
    if (selections.has(key)) throw new Error('重复区域位置无法明确比较，未作任何匹配。');
    selections.set(key, { record: selection, ...parts });
    regions.push({ key, x: selection.x, y: selection.y, width: selection.width, height: selection.height });
  }
  return { document, itemParts, photoParts, selections, regions, photo };
}

function flatten(source) {
  const values = {};
  const fields = [];
  const locations = new Map();
  const append = (prefix, label, regionKey, parts) => {
    for (const [name, value] of Object.entries(parts.values)) {
      const key = prefix + '/' + name;
      values[key] = value;
      fields.push({ key, label: label + ' · ' + (name === 'note' ? '完整笔记组' : name === 'tag' ? '标签组' : name), regionKey });
      locations.set(key, { prefix, name });
    }
  };
  append('item', '条目', null, source.itemParts);
  append('photo', '整张照片', null, source.photoParts);
  for (const [key, parts] of source.selections) append(key, '区域 ' + key.slice(7), key, parts);
  return { values, fields, locations };
}

function sourceSummary(source) {
  const flat = flatten(source);
  return { photoChecksum: source.photo.checksum, width: source.photo.width,
    height: source.photo.height, fixedRegionCount: source.regions.length, comparedFieldCount: flat.fields.length };
}

export function prepareMerge(base, left, right) {
  const sources = [base, left, right].map(readExport);
  const baseline = sources[0];
  const context = canonical(baseline.document['@context']);
  const sortedRegions = [...baseline.selections.keys()].sort();
  const termAddresses = new Map();
  for (const source of sources) {
    const flat = flatten(source);
    for (const { key } of flat.fields) {
      const boundary = key.indexOf('/');
      const location = key.slice(0, boundary);
      const name = key.slice(boundary + 1);
      if (['tag', 'note'].includes(name)) continue;
      const expanded = location + '/' + termIri(name, source.document['@context']);
      if (termAddresses.has(expanded) && termAddresses.get(expanded) !== key) {
        throw new Error('同一元数据词项使用不同别名；首版拒绝歧义而不重复合并。');
      }
      termAddresses.set(expanded, key);
    }
  }
  for (const other of sources.slice(1)) {
    if (canonical(other.document['@context']) !== context || canonical(other.itemParts.fixed) !== canonical(baseline.itemParts.fixed)
      || canonical(other.photoParts.fixed) !== canonical(baseline.photoParts.fixed)
      || canonical([...other.selections.keys()].sort()) !== canonical(sortedRegions)) {
      throw new Error('三份文件的上下文、模板、照片或区域位置不一致；没有猜测记录身份。');
    }
    for (const key of sortedRegions) if (canonical(other.selections.get(key).fixed) !== canonical(baseline.selections.get(key).fixed)) {
      throw new Error('区域的固定变换或模板不一致。');
    }
  }
  const flat = sources.map(flatten);
  const fieldMap = new Map(flat.flatMap(entry => entry.fields).map(field => [field.key, field]));
  return {
    comparison: compareFields(...flat.map(entry => entry.values)),
    fields: [...fieldMap.values()].sort((first, second) => first.key.localeCompare(second.key)),
    regions: baseline.regions,
    photo: { width: baseline.photo.width, height: baseline.photo.height, checksum: baseline.photo.checksum, algorithm: '未由导出文件声明' },
    identity: baseline.photo.checksum + ' / ' + baseline.photo.width + '×' + baseline.photo.height + ' / ' + sortedRegions.length + ' 个固定区域',
    sources: sources.map(source => source.document)
  };
}

export function finishMerge(prepared, resolutions = {}) {
  if (!prepared || !Array.isArray(prepared.sources) || prepared.sources.length !== 3) throw new Error('没有完整的三方底稿。');
  const clean = prepareMerge(...prepared.sources);
  const resolved = resolveFields(clean.comparison, resolutions);
  const baseline = readExport(clean.sources[0]);
  const document = baseline.document;
  const item = document['@graph'][0];
  const photo = item.photo[0];
  const containers = new Map([['item', { record: item, parts: baseline.itemParts }],
    ['photo', { record: photo, parts: baseline.photoParts }],
    ...[...baseline.selections].map(([key, parts]) => [key, { record: parts.record, parts }])]);
  for (const { record, parts } of containers.values()) for (const key of Object.keys(parts.values)) delete record[key];
  for (const [key, value] of Object.entries(resolved.values)) {
    const boundary = key.indexOf('/');
    const prefix = key.slice(0, boundary);
    const name = key.slice(boundary + 1);
    const container = containers.get(prefix);
    if (!container) throw new Error('无法定位合并字段。');
    container.record[name] = detach(value);
  }
  readExport(document);
  return { document, report: { kind: 'everone-notefork-report', schemaVersion: 1,
    scope: 'fixed-location-content-comparison-not-entity-sync', identity: clean.identity,
    assumptions: ['三份导出来自同一共同底稿；照片及区域位置未移动或互换。',
      '区域地址不是 Tropy 记录 ID；相同位置不能证明相同记录。',
      '每处笔记数组整体比较；不推断单条笔记身份。',
      '候选 JSON 的原生回导未验证；原照片文件需单独可访问。',
      '源摘要省略本地文件路径；冲突记录按需包含所选笔记内容。'],
    integration: '原生 Tropy 导入／再导出往返未执行；候选数据不是已验证交接文件。',
    decisions: resolved.decisions,
    sources: { base: sourceSummary(baseline), left: sourceSummary(readExport(clean.sources[1])),
      right: sourceSummary(readExport(clean.sources[2])) } } };
}
