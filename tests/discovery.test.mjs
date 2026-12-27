import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const home = await readFile(new URL('../public/commonshade.html', import.meta.url), 'utf8');
const tryout = await readFile(new URL('../public/try.html', import.meta.url), 'utf8');
const guide = await readFile(new URL('../docs/TRY_COMMONSHADE.md', import.meta.url), 'utf8');
const app = await readFile(new URL('../public/app.mjs', import.meta.url), 'utf8');

test('the Commonshade page offers a distinct, low-pressure trial path beside the read-only story', () => {
  const entry = home.match(/<div class="experience-entry">([\s\S]*?)<\/div>/)?.[1];

  assert.ok(entry);
  assert.match(entry, /id="experience-open"/);
  assert.ok(entry.includes('href="./try.html" target="_blank" rel="noopener">参加 7 分钟试用'));
  assert.ok(entry.includes('href="https://github.com/hajimi1214/everone/issues/1" target="_blank" rel="noopener">自愿反馈 · GitHub 评论公开'));
});

test('the Commonshade page keeps its relative app resources and a single portfolio entrance', () => {
  const pageUrl = new URL('https://example.test/everone/commonshade.html');
  const archives = [...home.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>EVERDAY Lab · 作品档案<\/a>/g)];

  assert.equal(archives.length, 1);
  assert.equal(new URL(archives[0][1], pageUrl).pathname, '/everone/');
  assert.doesNotMatch(home, /href="\.\/[^"/]+\/index\.html"/);
  assert.match(home, /<link rel="stylesheet" href="\.\/styles\.css"/);
  assert.match(home, /<script type="module" src="\.\/app\.mjs"><\/script>/);
  assert.match(home, /<script type="module" src="\.\/offline\.mjs"><\/script>/);
});

test('participant guide contains the fictional tasks without exposing facilitator answers', () => {
  assert.match(tryout, /导入会替换本机保存的场景/);
  assert.match(tryout, /不要输入真实项目资料/);
  assert.match(tryout, /removal-two-sails\.json/);
  for (const sample of ['removal-two-sails', 'removal-overlap', 'zone-pattern-left', 'zone-pattern-right']) {
    assert.ok(tryout.includes(`href="./commonshade.html?try=${sample}" target="_blank" rel="noopener"`));
    assert.ok(guide.includes(`/commonshade.html?try=${sample}`));
  }
  assert.equal((tryout.match(/href="\.\/commonshade\.html">← 返回共荫沙盘/g) ?? []).length, 2);
  assert.match(tryout, /removal-overlap\.json/);
  assert.match(tryout, /谁得到遮蔽、谁仍在直晒/);
  assert.match(tryout, /其他棚保持不动时会发生什么/);
  assert.ok(tryout.includes('href="https://github.com/hajimi1214/everone/issues/1"'));
  assert.match(tryout, /账号名称和评论会公开/);
  assert.doesNotMatch(tryout, /主持人|答案核对|29\.67|3\.30/);
});

test('blank-draft observation path is optional, low-pressure, and answer-free', () => {
  const participantGuide = guide.split('## 主持人 / 结果记录')[0];
  assert.match(tryout, /约 3 分钟？从空白场地开始/);
  assert.match(tryout, /href="\.\/commonshade\.html\?draft=blank" target="_blank" rel="noopener"/);
  assert.match(tryout, /添加第一群人/);
  assert.match(tryout, /已经存在的建筑或树冠/);
  assert.match(tryout, /等待时长、座椅或排队位置、通行条件、维护责任/);
  assert.match(tryout, /不要输入姓名、精确地址、真实项目资料/);
  assert.match(guide, /从空白场地开始（另加约 3 分钟）/);
  assert.match(guide, /\/commonshade\.html\?draft=blank/);
  assert.match(guide, /等待时长、座椅或排队位置、通行条件、维护责任/);
  assert.doesNotMatch(tryout, /29\.67|3\.30|主持人部分/);
  assert.doesNotMatch(participantGuide, /29\.67|3\.30/);
});

test('visible model boundary discloses solar approximation and sample limits', () => {
  const note = home.match(/<p class="method-note" id="method-note" hidden>([^<]+)<\/p>/)?.[1];

  assert.ok(note);
  assert.match(note, /NOAA 简化方程/);
  assert.match(note, /不是 NREL SPA 高精度星历/);
  assert.match(note, /太阳较低时/);
  assert.match(note, /30 分钟和 2 米网格采样/);
  assert.match(note, /不是实测值/);
  assert.match(note, /必须等待、活动强度、座椅\/队列位置/);
  assert.match(note, /不能把结果当作舒适度、健康风险或运营优先级结论/);
});

test('optimizer action explains the selected priority and application consequences', () => {
  const consequence = home.match(/id="plan-consequence" role="note">([^<]+)/)?.[1];

  assert.match(home, /id="plan-button"[^>]*aria-describedby="plan-consequence"[^>]*>[\s\S]*?计算并应用当前优先方案/);
  assert.ok(consequence);
  assert.match(consequence, /替换当前新增设施/);
  assert.match(consequence, /保存到本机/);
  assert.match(consequence, /本页可撤销/);
  assert.match(consequence, /刷新后无法撤销回旧摆法/);
  assert.match(consequence, /先导出 JSON/);
  assert.match(consequence, /底线未达标时不会应用/);
});

test('optimizer alternatives label switching as applying the selected layout', () => {
  assert.match(app, /state\.appliedObjective === objective \? '正在画布上' : '应用这版摆法 ↗'/);
  assert.match(app, /state\.appliedObjective === 'floor' \? '正在画布上' : '应用这版摆法 ↗'/);
});

test('empty activity state names the available add path', () => {
  assert.match(app, /还没有活动区域；点击下方“添加一群人”，再填写名称、人数和时段。/);
  assert.doesNotMatch(app, /还没有活动区域；在沙盘里放一块，或点击下方添加。/);
});
