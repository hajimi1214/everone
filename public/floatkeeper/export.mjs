import { validateDraft } from './engine.mjs';

export function renderPatternSvg(input) {
  const draft = validateDraft(input);
  const rectangles = draft.cells.map((value, index) =>
    `<rect x="${index % draft.columns}" y="${Math.floor(index / draft.columns)}" width="1" height="1" fill="${value ? '#263b30' : '#f3deaa'}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${draft.columns} ${draft.rows}" role="img" aria-labelledby="title description"><title id="title">补纬 · 周期织物交织图正面</title><desc id="description">${draft.columns}根经线和${draft.rows}根纬线的上下关系。深色交点表示经线在上，浅色交点表示纬线在上。此图没有物理尺度。</desc>${rectangles}</svg>`;
}
