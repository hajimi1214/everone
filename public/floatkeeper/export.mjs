import { validateDraft } from './engine.mjs';

export function renderPatternSvg(input) {
  const draft = validateDraft(input);
  const rectangles = draft.cells.map((value, index) =>
    `<rect x="${index % draft.columns}" y="${Math.floor(index / draft.columns)}" width="1" height="1" fill="${value ? '#f3deaa' : '#263b30'}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${draft.columns} ${draft.rows}" role="img" aria-labelledby="title description"><title id="title">补纬 · 双色周期格纹</title><desc id="description">${draft.columns}列，${draft.rows}行。单色格不表示真实纱线交织。</desc>${rectangles}</svg>`;
}
