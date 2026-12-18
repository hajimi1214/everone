import { parseProject, validateProject } from './project.mjs';

const SAMPLE_FILES = Object.freeze({
  'removal-two-sails': 'removal-two-sails.json',
  'removal-overlap': 'removal-overlap.json',
  'zone-pattern-left': 'zone-pattern-left.json',
  'zone-pattern-right': 'zone-pattern-right.json'
});

export function resolveTrySession(search) {
  const parameters = new URLSearchParams(search);
  const values = parameters.getAll('try');
  const drafts = parameters.getAll('draft');
  if (values.length === 0 && drafts.length === 0) return { mode: 'normal' };
  if (values.length === 0 && drafts.length === 1 && drafts[0] === 'blank') {
    return { mode: 'temporary', kind: 'blank' };
  }
  if (drafts.length > 0) {
    return {
      mode: 'invalid',
      message: '试用链接无效。请从共荫试用指南重新打开样例；本机保存的场地没有改动。'
    };
  }
  if (values.length !== 1 || !Object.hasOwn(SAMPLE_FILES, values[0])) {
    return {
      mode: 'invalid',
      message: '试用链接无效。请从共荫试用指南重新打开样例；本机保存的场地没有改动。'
    };
  }

  return { mode: 'temporary', kind: 'sample', sample: values[0], file: SAMPLE_FILES[values[0]] };
}

export function createBlankTryDraft() {
  const scene = {
    schemaVersion: 1,
    id: 'commonshade-blank-draft',
    title: '新建空白草稿',
    site: { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-06-21' },
    bounds: { width: 48, depth: 34 },
    objects: [],
    zones: []
  };
  const issues = validateProject(scene);
  if (issues.length) throw new Error(`空白草稿无效：${issues[0].path} ${issues[0].message}`);
  return scene;
}

export async function loadTrySample(session, fetchSample = fetch) {
  if (session?.mode !== 'temporary' || session.kind !== 'sample'
    || !Object.hasOwn(SAMPLE_FILES, session.sample)
    || session.file !== SAMPLE_FILES[session.sample]) {
    throw new Error('试用样例链接无效；本机保存的场地没有改动。');
  }

  const url = new URL(`./examples/${session.file}`, import.meta.url);
  let response;
  try {
    response = await fetchSample(url);
  } catch (error) {
    throw new Error(`试用样例 ${session.file} 无法载入。此样例需联网下载，离线缓存不包含样例文件；请联网后重开试用链接。本机保存的场地没有改动。`, { cause: error });
  }
  if (!response.ok) {
    throw new Error(`试用样例 ${session.file} 无法载入（HTTP ${response.status}）。本机保存的场地没有改动。`);
  }

  try {
    return parseProject(await response.text());
  } catch (error) {
    throw new Error(`试用样例 ${session.file} 未通过完整场景校验，本机保存的场地没有改动：${error.message}`, { cause: error });
  }
}
