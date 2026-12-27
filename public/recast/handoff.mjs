import { SCORE } from './score.mjs';
import { castForRole, copyMarks, createState } from './engine.mjs';

export function makeHandoff(firstCast = 'A', marks) {
  const initial = createState(firstCast);
  const accepted = copyMarks(marks);
  const stations = Object.fromEntries(['stop', 'yield'].map((kind) => [kind,
    accepted[kind] === null ? null : { ...SCORE.stage[kind].find((station) => station.id === accepted[kind]) }
  ]));
  const markChoosers = { stop: castForRole(initial, 'arrive'), yield: castForRole(initial, 'hold') };
  return {
    format: 'everone-recast-score',
    version: 1,
    scoreId: SCORE.id,
    title: SCORE.title,
    englishTitle: SCORE.englishTitle,
    subtitle: SCORE.subtitle,
    premise: SCORE.premise,
    setting: SCORE.setting,
    firstCast,
    marks: accepted,
    stations,
    markChoosers,
    stage: {
      coordinateSystem: 'illustration-only-not-measured-space',
      origins: { arrive: { ...SCORE.stage.origins.arrive }, hold: { ...SCORE.stage.origins.hold } },
      chair: { ...SCORE.stage.chair },
      beside: { ...SCORE.stage.beside },
      stop: SCORE.stage.stop.map((station) => ({ ...station })),
      yield: SCORE.stage.yield.map((station) => ({ ...station }))
    },
    note: '这是完整的原创双轮动作谱，不是任何人实际演出、完成或感受的记录。角色互换并非本作发明；本作不声称治疗、共情或关系改善效果。',
    alternatives: '可以只在心里走一遍，或用桌面上的两个标记代演；无需起身、交谈或身体接触。选择宽敞、稳定的地方，不必真正搬动或坐上椅子。随时停下，不需要向页面交代原因。',
    roles: SCORE.roles.map((role) => ({ ...role })),
    passes: [0, 1].map((pass) => {
      const state = { ...initial, pass };
      return {
        pass: pass + 1,
        cast: Object.fromEntries(SCORE.roles.map((role) => [role.id, castForRole(state, role.id)])),
        cues: SCORE.cues.map((cue, cueIndex) => ({
          number: cueIndex + 1,
          title: cue.title,
          actingRole: cue.actor,
          actingPerson: castForRole(state, cue.actor),
          stillRole: cue.actor === 'arrive' ? 'hold' : 'arrive',
          stillPerson: castForRole(state, cue.actor === 'arrive' ? 'hold' : 'arrive'),
          action: cue.action,
          still: cue.still,
          thought: cue.thought
        }))
      };
    })
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

export function renderHandoff(firstCast = 'A', marks) {
  const score = makeHandoff(firstCast, marks);
  const roleNames = Object.fromEntries(score.roles.map((role) => [role.id, role.name]));
  const markSummary = (kind) => score.stations[kind]
    ? score.stations[kind].label + '（第一遍由 ' + score.markChoosers[kind] + ' 决定）'
    : '第一遍由 ' + score.markChoosers[kind] + ' 圈出一处：' + score.stage[kind].map((station) => station.label).join(' / ');
  const markNotes = '停点：' + markSummary('stop') + '；让路点：' + markSummary('yield') + '。第二遍照用，不重选。';
  const diagram = '<svg viewBox="0 0 600 390" role="img" aria-label="俯视站位图：入口在下，椅前居中，空椅在上。停点沿通道，让路点在左右侧。" style="width:100%;max-height:300px"><path d="M300 350V170M195 250H405" fill="none" stroke="#b8b2a1" stroke-dasharray="5 5"/><rect x="278" y="125" width="44" height="42" fill="none" stroke="#283e39"/><path d="M278 135H322" stroke="#283e39"/><circle cx="300" cy="350" r="10" fill="none" stroke="#283e39"/><circle cx="300" cy="250" r="10" fill="none" stroke="#283e39"/><text x="330" y="355">入口</text><text x="330" y="255">椅前</text><text x="330" y="150">空椅</text>'
    + SCORE.stage.stop.map((station) => '<circle cx="' + station.x + '" cy="' + station.y + '" r="5" fill="' + (score.marks.stop === station.id ? '#a64c32' : 'none') + '" stroke="#a64c32"/>').join('')
    + SCORE.stage.yield.map((station) => '<rect x="' + (station.x - 6) + '" y="' + (station.y - 6) + '" width="12" height="12" fill="' + (score.marks.yield === station.id ? '#267269' : 'none') + '" stroke="#267269"/>').join('') + '</svg>';
  const passes = score.passes.map((pass) => {
    const heading = 'A 是' + roleNames[pass.cast.arrive === 'A' ? 'arrive' : 'hold'] + '，B 是' + roleNames[pass.cast.arrive === 'B' ? 'arrive' : 'hold'];
    const cues = pass.cues.map((cue) => '<article class="cue"><p class="number">' + String(cue.number).padStart(2, '0')
      + '</p><div><h3>' + escapeHtml(cue.title) + '</h3><p><b>' + cue.actingPerson + ' · ' + escapeHtml(roleNames[cue.actingRole])
      + '</b>　' + escapeHtml(cue.action) + '</p><p><b>' + cue.stillPerson + ' · ' + escapeHtml(roleNames[cue.stillRole])
      + '</b>　' + escapeHtml(cue.still) + '</p><p class="thought">' + escapeHtml(cue.thought) + '</p></div></article>').join('');
    return '<section class="pass"><header><p class="eyebrow">第 ' + pass.pass + ' 遍 · ' + (pass.pass === 1 ? '初见' : '换位')
      + '</p><h2>' + escapeHtml(heading) + '</h2><p>动作不变；谁动、谁等，跟着角色及其起点走。</p><p class="note">' + escapeHtml(markNotes) + '</p></header>' + cues + '</section>';
  }).join('');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;; form-action &apos;none&apos;">'
    + '<title>' + escapeHtml(score.title) + ' · 双轮剧谱</title><style>*{box-sizing:border-box}body{margin:0 auto;padding:48px 24px;max-width:780px;background:#f4efe4;color:#283e39;font:17px/1.9 Georgia,serif}h1{font-size:52px;font-weight:400;margin:8px 0}h2{font-size:29px;font-weight:400}h3{font-size:23px;margin:0;font-weight:400}p{margin:8px 0}.eyebrow,.number{font:13px/1.6 system-ui,sans-serif;letter-spacing:.12em}.front{padding:0 0 40px;border-bottom:1px solid #bbb5a2}.pass{margin-top:48px}.cue{display:grid;grid-template-columns:30px minmax(0,1fr);gap:12px;padding:24px 0;border-bottom:1px solid #d5cfbf;break-inside:avoid}.number{color:#8e513b}.thought,.note{font-size:14px;color:#5d6e65}footer{margin-top:40px;padding-top:24px;border-top:1px solid #bbb5a2}a{color:inherit}@media print{body{background:white;color:black;padding:15mm;max-width:none}.pass+.pass{break-before:page}.front{padding-bottom:15px}.cue{padding:12px 0}h1{font-size:32pt}footer{font-size:9pt}}</style></head><body>'
    + '<header class="front"><p class="eyebrow">EVERONE · TWO PASSES / SIX CUES</p><h1>' + escapeHtml(score.title) + '</h1><p>' + escapeHtml(score.englishTitle)
    + '</p><p>' + escapeHtml(score.subtitle) + '</p><p>' + escapeHtml(score.premise) + '</p><p>' + escapeHtml(score.setting) + '</p>' + diagram + '<p class="note">' + escapeHtml(markNotes) + '</p><p class="note">' + escapeHtml(score.alternatives)
    + '</p><p class="note">每个动作可以停留多久，由你们决定。不要用页面前进证明自己做完；可以仅阅读。第一遍结束后两人交换角色对应的起点，再用同一组停点与让路点走完第二遍。图上标记不是实际演出或空间测量记录。</p></header>'
    + passes + '<footer><p>现在可以把椅子留空。无需写下感想，也不用给彼此一个解释。</p><p class="note">' + escapeHtml(score.note)
    + '</p><p class="note">原创文本与程序：EVERONE · <a href="https://hajimi1214.github.io/everone/recast/index.html">在线作品</a>。这份静态 HTML 本身不依赖网络、脚本或外部资产，可直接阅读或使用浏览器打印。</p></footer></body></html>';
}
