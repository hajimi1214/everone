const transforms = Object.freeze([
  {key: 'identity', horizontal: false, vertical: false, invert: false},
  {key: 'horizontal', horizontal: true, vertical: false, invert: false},
  {key: 'vertical', horizontal: false, vertical: true, invert: false},
  {key: 'both', horizontal: true, vertical: true, invert: false},
  {key: 'inverse', horizontal: false, vertical: false, invert: true},
  {key: 'horizontal-inverse', horizontal: true, vertical: false, invert: true},
  {key: 'vertical-inverse', horizontal: false, vertical: true, invert: true},
  {key: 'both-inverse', horizontal: true, vertical: true, invert: true}
]);

function cells(value, expectedLength, label) {
  if (!(value instanceof Uint8Array || Array.isArray(value)) || value.length !== expectedLength
    || [...value].some(bit => bit !== 0 && bit !== 1)) {
    throw new TypeError(label + ' 必须是尺寸一致的二值交点。');
  }
  return Uint8Array.from(value);
}

function transformed(source, columns, rows, transform) {
  const output = new Uint8Array(source.length);
  for (let row = 0; row < rows; row += 1) {
    const sourceRow = transform.vertical ? rows - 1 - row : row;
    for (let column = 0; column < columns; column += 1) {
      const sourceColumn = transform.horizontal ? columns - 1 - column : column;
      const bit = source[sourceRow * columns + sourceColumn];
      output[row * columns + column] = transform.invert ? 1 - bit : bit;
    }
  }
  return output;
}

export function compareBitmapCells({expected, actual, columns, rows}) {
  if (!Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1) {
    throw new RangeError('位图核验尺寸必须为正整数。');
  }
  const length = columns * rows;
  const source = cells(expected, length, '位图基准');
  const received = cells(actual, length, '当前 WIF');
  const results = transforms.map(transform => {
    const candidate = transformed(source, columns, rows, transform);
    const mismatches = [];
    for (let index = 0; index < length; index += 1) {
      if (candidate[index] !== received[index]) mismatches.push({row: Math.floor(index / columns) + 1,
        column: index % columns + 1, expected: candidate[index], actual: received[index]});
    }
    return {key: transform.key, mismatchCount: mismatches.length, mismatches: mismatches.slice(0, 12)};
  });
  const bestCount = Math.min(...results.map(result => result.mismatchCount));
  const best = results.filter(result => result.mismatchCount === bestCount).map(result => result.key);
  return {columns, rows, exact: bestCount === 0, identityMismatchCount: results[0].mismatchCount,
    bestMismatchCount: bestCount, bestTransforms: best, transforms: results};
}
