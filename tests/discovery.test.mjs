import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const home = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const tryout = await readFile(new URL('../public/try.html', import.meta.url), 'utf8');

test('home page offers a distinct, low-pressure trial path beside the read-only story', () => {
  const entry = home.match(/<div class="experience-entry">([\s\S]*?)<\/div>/)?.[1];

  assert.ok(entry);
  assert.match(entry, /id="experience-open"/);
  assert.ok(entry.includes('href="./try.html" target="_blank" rel="noopener">参加 7 分钟试用'));
  assert.ok(entry.includes('href="https://github.com/hajimi1214/everone/issues/1" target="_blank" rel="noopener">自愿反馈 · GitHub 评论公开'));
});

test('participant guide contains the fictional tasks without exposing facilitator answers', () => {
  assert.match(tryout, /导入会替换本机保存的场景/);
  assert.match(tryout, /不要输入真实项目资料/);
  assert.match(tryout, /removal-two-sails\.json/);
  assert.match(tryout, /removal-overlap\.json/);
  assert.match(tryout, /谁得到遮蔽、谁仍在直晒/);
  assert.match(tryout, /其他棚保持不动时会发生什么/);
  assert.ok(tryout.includes('href="https://github.com/hajimi1214/everone/issues/1"'));
  assert.match(tryout, /账号名称和评论会公开/);
  assert.doesNotMatch(tryout, /主持人|答案核对|29\.67|3\.30/);
});
