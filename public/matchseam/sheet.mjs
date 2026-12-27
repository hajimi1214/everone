import {analyzeProject} from './engine.mjs';

const rounded = value => String(Number(value.toFixed(9)));
const pointText = point => point.map(rounded).join(',');

export function makeSheet(project) {
  const solved = analyzeProject(project);
  if (solved.status !== 'ready') throw new RangeError('没有可导出的配对。');
  const boxes = solved.project.pieces.map(({points}) => {
    const min = [Math.min(...points.map(point => point[0])), Math.min(...points.map(point => point[1]))];
    const max = [Math.max(...points.map(point => point[0])), Math.max(...points.map(point => point[1]))];
    return {min, width: max[0] - min[0], height: max[1] - min[1]};
  });
  const descriptionHeight = 24;
  const padding = 12;
  const gutter = 18;
  const width = Math.max(105, ...boxes.map(box => box.width)) + 2 * padding;
  const height = descriptionHeight + boxes[0].height + boxes[1].height + gutter + 2 * padding;
  const totalWidth = width <= 210 && height <= 297 ? 210 : width;
  const totalHeight = width <= 210 && height <= 297 ? 297 : height;
  const panels = solved.project.pieces.map((piece, side) => {
    const label = side ? 'B' : 'A';
    const top = descriptionHeight + padding + (side ? boxes[0].height + gutter : 0);
    const shifted = [padding - boxes[side].min[0], top - boxes[side].min[1]];
    const {start, end, normal} = solved.frames[side];
    const terminal = side && solved.project.reverse ? [end, start] : [start, end];
    const ends = terminal.map(([x, y], index) => {
      const position = [x - 3 * normal[0], y - 3 * normal[1]];
      return '<text x="' + rounded(position[0]) + '" y="' + rounded(position[1]) + '" text-anchor="middle">' + ['X', 'Y'][index] + '</text>';
    }).join('');
    const marks = solved.marks.map((mark, index) => {
      const [x, y] = mark.checks[side].point;
      return '<g data-distance-mm="' + rounded(mark.position) + '" transform="translate(' + rounded(x) + ' ' + rounded(y) + ')">'
        + '<path d="M -0.65 0 H .65 M 0 -.65 V .65" stroke="#000" stroke-width="0.16"/>'
        + '<text x="' + rounded(2.5 * normal[0]) + '" y="' + rounded(2.5 * normal[1])
        + '" text-anchor="middle" dominant-baseline="central" font-size="1.7">' + (index + 1) + '</text></g>';
    }).join('');
    return '<text x="' + (padding - 7) + '" y="' + (top + 2) + '" font-size="4">' + label + '</text>'
      + '<g id="piece-' + label + '" transform="translate(' + shifted.join(' ') + ')">'
      + '<polygon points="' + piece.points.map(pointText).join(' ') + '" fill="none" stroke="#000" stroke-width=".22"/>'
      + '<polyline points="' + pointText(start) + ' ' + pointText(end) + '" fill="none" stroke="#000" stroke-dasharray="1 .65" stroke-width=".55"/>'
      + ends + marks + '</g>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + totalWidth + 'mm" height="' + totalHeight + 'mm" viewBox="0 0 ' + totalWidth + ' ' + totalHeight + '">'
    + '<title>Matchseam alignment template</title><desc>Placement: ' + solved.project.placement + '. Marks are centers only, not cut paths. Coordinates rounded to 0.000000001 mm, not a physical precision claim; verify printed scale.</desc>'
    + '<g font-family="sans-serif" font-size="2.6" fill="#000">'
    + '<text x="12" y="10" font-size="4">MATCHSEAM / ' + solved.project.count + ' paired centers</text>'
    + '<text x="12" y="16">Print at 100%. Verify scale. Guide only, not a cut file.</text>'
    + '<path d="M 12 20 H 32 M 12 19 V 21 M 32 19 V 21" stroke="#000" stroke-width=".22"/>'
    + '<text x="34" y="21">20 mm</text><text x="55" y="21">Match X to X and Y to Y along dashed edges.</text>'
    + panels + '</g></svg>';
}
