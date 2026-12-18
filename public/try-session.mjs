import { parseProject } from './project.mjs';

const SAMPLE_FILES = Object.freeze({
  'removal-two-sails': 'removal-two-sails.json',
  'removal-overlap': 'removal-overlap.json',
  'zone-pattern-left': 'zone-pattern-left.json',
  'zone-pattern-right': 'zone-pattern-right.json'
});

export function resolveTrySession(search) {
  const values = new URLSearchParams(search).getAll('try');
  if (values.length === 0) return { mode: 'normal' };
  if (values.length !== 1 || !Object.hasOwn(SAMPLE_FILES, values[0])) {
    return {
      mode: 'invalid',
      message: '试用链接无效。请从共荫试用指南重新打开样例；本机保存的场地没有改动。'
    };
  }

  return { mode: 'temporary', sample: values[0], file: SAMPLE_FILES[values[0]] };
}

export async function loadTrySample(session, fetchSample = fetch) {
  if (session?.mode !== 'temporary' || !Object.hasOwn(SAMPLE_FILES, session.sample)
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
