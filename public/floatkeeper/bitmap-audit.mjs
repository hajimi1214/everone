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
  const invalid = () => new TypeError(label + ' 必须是尺寸一致的二值交点。');
  if (!(value instanceof Uint8Array || Array.isArray(value)) || value.length !== expectedLength) throw invalid();
  for (const bit of value) if (bit !== 0 && bit !== 1) throw invalid();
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
  const received = cells(actual, length, '被核验稿格');
  const results = transforms.map(transform => {
    const candidate = transformed(source, columns, rows, transform);
    const mismatches = [];
    let mismatchCount = 0;
    for (let index = 0; index < length; index += 1) {
      if (candidate[index] !== received[index]) {
        mismatchCount += 1;
        if (mismatches.length < 12) mismatches.push({row: Math.floor(index / columns) + 1,
          column: index % columns + 1, expected: candidate[index], actual: received[index]});
      }
    }
    return {key: transform.key, mismatchCount, mismatches};
  });
  const bestCount = Math.min(...results.map(result => result.mismatchCount));
  const best = results.filter(result => result.mismatchCount === bestCount).map(result => result.key);
  return {columns, rows, exact: bestCount === 0, identityMismatchCount: results[0].mismatchCount,
    bestMismatchCount: bestCount, bestTransforms: best, transforms: results};
}

export function buildBitmapAuditView({expected, actual, columns, rows, key}) {
  const transform = transforms.find(option => option.key === key);
  if (!transform || !Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) || columns < 1 || rows < 1) {
    throw new RangeError('二值对照的方向或尺寸无效。');
  }
  const length = columns * rows;
  const aligned = transformed(cells(expected, length, '位图基准'), columns, rows, transform);
  const received = cells(actual, length, '被核验稿格');
  const offsets = new Uint32Array(length);
  let count = 0;
  for (let index = 0; index < length; index += 1) {
    if (aligned[index] !== received[index]) offsets[count++] = index;
  }
  return {aligned, received, offsets: offsets.subarray(0, count), transform};
}
