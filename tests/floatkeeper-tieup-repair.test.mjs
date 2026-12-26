import assert from 'node:assert/strict';
import test from 'node:test';
import { solveDraft } from '../public/floatkeeper/engine.mjs';
import { deriveTreadleChoices } from '../public/floatkeeper/loom.mjs';

const fixedTieup = {
  shafts: 6,
  risingShed: true,
  threading: [1, 3, 5, 2, 4, 6],
  ties: [[1, 2], [3, 4], [5, 6]]
};
const sourcePicks = [[1, 2], [1, 2], [1, 3], [1, 3], [2, 3], [2, 3]];

function makeDraft() {
  const cells = sourcePicks.flatMap(treadles => {
    const lifted = new Set(treadles.flatMap(treadle => fixedTieup.ties[treadle - 1]));
    return Array.from({ length: fixedTieup.threading.length }, (_unused, column) =>
      Number(lifted.has(fixedTieup.threading[column])));
  });
  return { schemaVersion: 1, columns: 6, rows: 6, maxFloat: 2, cells, locked: Array(36).fill(false) };
}

function withinCyclicFloat(cells, columns, rows, limit) {
  for (const [length, lines, indexAt] of [
    [columns, rows, (line, position) => line * columns + position],
    [rows, columns, (line, position) => position * columns + line]
  ]) {
    for (let line = 0; line < lines; line += 1) {
      for (let start = 0; start < length; start += 1) {
        const first = cells[indexAt(line, start)];
        if (Array.from({ length: limit + 1 }, (_unused, offset) =>
          cells[indexAt(line, (start + offset) % length)]).every(value => value === first)) return false;
      }
    }
  }
  return true;
}

function bruteForce(draft, patterns) {
  let minimum = Infinity;
  const cells = Array(draft.cells.length);
  const visit = row => {
    if (row === draft.rows) {
      if (!withinCyclicFloat(cells, draft.columns, draft.rows, draft.maxFloat)) return;
      const cost = cells.reduce((sum, value, index) => sum + Number(value !== draft.cells[index]), 0);
      minimum = Math.min(minimum, cost);
      return;
    }
    for (const pattern of patterns) {
      for (let column = 0; column < draft.columns; column += 1) {
        cells[row * draft.columns + column] = pattern.cells[column];
      }
      visit(row + 1);
    }
  };
  visit(0);
  return minimum;
}

for (const [maxPresses, expected] of [[1, 12], [2, 6]]) {
  test(`fixed three-treadle repair with at most ${maxPresses} per pick matches all allowed-row assignments`, () => {
    const draft = makeDraft();
    const choices = deriveTreadleChoices(fixedTieup, maxPresses);
    const expectedOptimum = bruteForce(draft, choices);
    const result = solveDraft(draft, { threading: fixedTieup.threading, rowPatterns: choices.map(choice => choice.cells) });
    assert.equal(expectedOptimum, expected);
    assert.equal(result.status, 'optimal');
    assert.equal(result.upperBound, expectedOptimum);
    assert.equal(result.lowerBound, expectedOptimum);
    for (let row = 0; row < draft.rows; row += 1) {
      const cells = result.cells.slice(row * draft.columns, (row + 1) * draft.columns);
      assert.ok(choices.some(choice => choice.cells.every((value, column) => value === cells[column])));
    }
  });
}
