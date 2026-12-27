import {compareWholeDraft} from './whole-analysis.mjs';

function compareSpans(left, right) {
  return (left.axis === right.axis ? 0 : left.axis === 'warp' ? -1 : 1)
    || left.line - right.line || left.value - right.value || left.start - right.start;
}

function summarize(spans, limit) {
  let penalty = 0;
  let longest = 0;
  for (const span of spans) {
    penalty += span.length - limit;
    longest = Math.max(longest, span.length);
  }
  return {penalty, longest};
}

function describeComponent({axis, line, value, before, after}, limit) {
  if (before.length === 1 && after.length === 1
    && before[0].start === after[0].start && before[0].length === after[0].length) return null;
  const kind = before.length === 0 ? 'introduced' : after.length === 0 ? 'resolved' : 'reshaped';
  const original = summarize(before, limit);
  const current = summarize(after, limit);
  return {kind, axis, line, value, before, after,
    beforePenalty: original.penalty, afterPenalty: current.penalty,
    beforeLongest: original.longest, afterLongest: current.longest};
}

/**
 * Compares nonperiodic maximal runs strictly longer than limit; runs at or below
 * the limit are absent, even when they are residual fragments of an old run.
 * Only positive-length overlap within one axis/line/value connects old and new
 * runs. Same-draft runs are disjoint, so a sorted interval sweep recovers the
 * bipartite components in O(n log n) time and O(n) space after the shared scan.
 * Counts refer to components; unchanged components are counted but not listed.
 * beforeCount/afterCount count source runs. Reshaped runs remain over the limit,
 * even when their excess-length penalty decreases. All returned spans are detached.
 */
export function compareFloatChanges(beforeDraft, afterDraft, limit, options = {includeChangedRows: true}) {
  const comparison = compareWholeDraft(beforeDraft, afterDraft, limit, options);
  if (comparison.periodic) throw new RangeError('浮线变化账仅支持非周期整稿比较。');

  const spans = [
    ...comparison.before.violations.map(span => ({...span, side: 'before'})),
    ...comparison.after.violations.map(span => ({...span, side: 'after'})),
  ].sort(compareSpans);
  const entries = [];
  const counts = {resolved: 0, introduced: 0, reshaped: 0, unchanged: 0};
  let component = null;
  let end = 0;

  function finishComponent() {
    if (!component) return;
    const entry = describeComponent(component, limit);
    counts[entry?.kind ?? 'unchanged'] += 1;
    if (entry) entries.push(entry);
  }

  for (const {axis, line, start, length, value, side} of spans) {
    if (!component || component.axis !== axis || component.line !== line
      || component.value !== value || start >= end) {
      finishComponent();
      component = {axis, line, value, before: [], after: []};
      end = start + length;
    } else {
      end = Math.max(end, start + length);
    }
    component[side].push({axis, line, start, length, value});
  }
  finishComponent();

  return {...comparison, floatChanges: {entries, counts,
    beforeCount: comparison.before.violationCount, afterCount: comparison.after.violationCount}};
}
