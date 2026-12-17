import { boundModelSunUp } from './fixed-interval-trig.mjs';

const defaultToleranceSeconds = 0.01;
const defaultMaxNodes = 100_000;
const method = 'Research only: outward-rounded BigInt bounds isolate F-prime roots of the ideal real-valued solar-up equation; exact decimal coefficients, true pi enclosure and exact binary site inputs; this does not certify the current IEEE-754 solar.mjs execution or observed sunrise.';

function sign(range) {
  if (range.lower > 0n) return 1;
  if (range.upper < 0n) return -1;
  return 0;
}

function evaluate(site, start, end) {
  const bounds = boundModelSunUp(site, start, end);
  return {
    derivative: {
      lower: BigInt(bounds.upDerivative.lower),
      upper: BigInt(bounds.upDerivative.upper)
    },
    curvature: {
      lower: BigInt(bounds.upSecondDerivative.lower),
      upper: BigInt(bounds.upSecondDerivative.upper)
    }
  };
}

function refineSimpleRoot(site, lower, upper, lowerSign, upperSign, curvatureSign, toleranceSeconds, maxEvaluations) {
  let low = lower;
  let high = upper;
  let lowSign = lowerSign;
  let highSign = upperSign;
  let evaluations = 0;
  while ((high - low) * 3600 > toleranceSeconds && evaluations < maxEvaluations) {
    const fractions = [0.5, 0.25, 0.75].slice(0, maxEvaluations - evaluations);
    const samples = fractions.map(fraction => low + (high - low) * fraction)
      .map(hour => ({ hour, sign: sign(evaluate(site, hour, hour).derivative) }));
    evaluations += samples.length;
    samples.sort((left, right) => left.hour - right.hour);
    const known = [
      { hour: low, sign: lowSign },
      ...samples.filter(sample => sample.sign !== 0),
      { hour: high, sign: highSign }
    ].sort((left, right) => left.hour - right.hour);
    let bracket = null;
    for (let index = 1; index < known.length; index += 1) {
      if (known[index - 1].sign !== known[index].sign) {
        bracket = [known[index - 1], known[index]];
        break;
      }
    }
    if (!bracket) return {
      status: 'unresolved',
      evaluations,
      lower: low,
      upper: high,
      lowerSign: lowSign,
      upperSign: highSign
    };
    if (bracket[0].hour === low && bracket[1].hour === high) return {
      status: 'unresolved',
      evaluations,
      lower: low,
      upper: high,
      lowerSign: lowSign,
      upperSign: highSign
    };
    low = bracket[0].hour;
    lowSign = bracket[0].sign;
    high = bracket[1].hour;
    highSign = bracket[1].sign;
  }
  if ((high - low) * 3600 > toleranceSeconds) return {
    status: 'evaluation-limit',
    evaluations,
    lower: low,
    upper: high,
    lowerSign: lowSign,
    upperSign: highSign
  };
  return {
    status: 'isolated',
    evaluations,
    lower: low,
    upper: high,
    hour: (low + high) / 2,
    curvatureSign,
    lowerSign: lowSign,
    upperSign: highSign
  };
}

function mergeUnresolved(intervals, toleranceSeconds) {
  const merged = [];
  for (const interval of intervals.sort((left, right) => left.lower - right.lower)) {
    const previous = merged.at(-1);
    if (previous && (interval.lower - previous.upper) * 3600 <= toleranceSeconds) {
      previous.upper = Math.max(previous.upper, interval.upper);
      previous.reasons.push(...interval.reasons);
    } else merged.push({ ...interval, reasons: [...interval.reasons] });
  }
  return merged.map(interval => ({
    lower: interval.lower,
    upper: interval.upper,
    reasons: [...new Set(interval.reasons)]
  }));
}

export function isolateIdealModelUpStationaryPoints(site, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options must be an object');
  }
  for (const key of Object.keys(options)) {
    if (!['start', 'end', 'toleranceSeconds', 'maxNodes', 'maxRootEvaluations'].includes(key)) {
      throw new TypeError(`Unsupported option: ${key}`);
    }
  }
  const start = options.start ?? 0;
  const end = options.end ?? 24;
  const toleranceSeconds = options.toleranceSeconds ?? defaultToleranceSeconds;
  const maxNodes = options.maxNodes ?? defaultMaxNodes;
  const maxRootEvaluations = options.maxRootEvaluations ?? 10_000;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > 24 || end < start) {
    throw new RangeError('start and end must be finite local hours with 0 <= start <= end <= 24');
  }
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 1e-6 || toleranceSeconds > 60) {
    throw new RangeError('toleranceSeconds must be finite and between 0.000001 and 60');
  }
  if (!Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 1_000_000) {
    throw new RangeError('maxNodes must be an integer between 1 and 1000000');
  }
  if (!Number.isInteger(maxRootEvaluations) || maxRootEvaluations < 1 || maxRootEvaluations > 1_000_000) {
    throw new RangeError('maxRootEvaluations must be an integer between 1 and 1000000');
  }
  if (start === end) {
    const point = evaluate(site, start, end);
    const derivativeSign = sign(point.derivative);
    const unresolvedWindows = derivativeSign === 0 ? [{
      lower: start,
      upper: end,
      reasons: ['A stationary endpoint sign interval contains zero.']
    }] : [];
    return {
      status: unresolvedWindows.length > 0 ? 'unresolved' : 'no-interval',
      assurance: 'outward-rounded-ideal-real-reference',
      complete: unresolvedWindows.length === 0,
      roots: [],
      unresolvedWindows,
      diagnostics: {
        intervalNodesVisited: 0,
        rootEvaluations: 0,
        maxNodes,
        maxRootEvaluations,
        toleranceSeconds,
        scaleBits: 192,
        initialDerivative: derivativeSign,
        initialCurvature: sign(point.curvature)
      },
      method
    };
  }

  const initial = evaluate(site, start, end);
  const pending = [{ lower: start, upper: end, lowerDerivative: sign(evaluate(site, start, start).derivative),
    upperDerivative: sign(evaluate(site, end, end).derivative) }];
  const roots = [];
  const unresolved = [];
  let intervalNodesVisited = 0;
  let rootEvaluations = 0;
  while (pending.length > 0 && intervalNodesVisited < maxNodes) {
    const box = pending.pop();
    intervalNodesVisited += 1;
    const intervalBounds = evaluate(site, box.lower, box.upper);
    const derivativeSign = sign(intervalBounds.derivative);
    if (derivativeSign !== 0) continue;
    const curvatureSign = sign(intervalBounds.curvature);
    if (curvatureSign !== 0) {
      if (box.lowerDerivative === 0 || box.upperDerivative === 0) {
        unresolved.push({ lower: box.lower, upper: box.upper, reasons: ['A stationary endpoint sign interval contains zero.'] });
        continue;
      }
      if (box.lowerDerivative === box.upperDerivative) continue;
      const root = refineSimpleRoot(site, box.lower, box.upper, box.lowerDerivative, box.upperDerivative,
        curvatureSign, toleranceSeconds, maxRootEvaluations - rootEvaluations);
      rootEvaluations += root.evaluations;
      if (root.status === 'isolated') roots.push(root);
      else unresolved.push({
        lower: root.lower,
        upper: root.upper,
        reasons: [root.status === 'evaluation-limit' ? 'Root refinement evaluation budget exhausted.' : 'Could not refine a strict-sign stationary bracket.']
      });
      continue;
    }
    if ((box.upper - box.lower) * 3600 <= toleranceSeconds) {
      unresolved.push({ lower: box.lower, upper: box.upper, reasons: ['F-prime and curvature intervals both contain zero at the leaf width.'] });
      continue;
    }
    const midpoint = (box.lower + box.upper) / 2;
    const midpointSign = sign(evaluate(site, midpoint, midpoint).derivative);
    pending.push(
      { lower: midpoint, upper: box.upper, lowerDerivative: midpointSign, upperDerivative: box.upperDerivative },
      { lower: box.lower, upper: midpoint, lowerDerivative: box.lowerDerivative, upperDerivative: midpointSign }
    );
  }
  if (pending.length > 0) unresolved.push(...pending.map(box => ({
    lower: box.lower,
    upper: box.upper,
    reasons: ['Adaptive interval-node budget exhausted.']
  })));

  roots.sort((left, right) => left.hour - right.hour);
  for (let index = 1; index < roots.length; index += 1) {
    const separationSeconds = (roots[index].hour - roots[index - 1].hour) * 3600;
    if (roots[index - 1].upper >= roots[index].lower || separationSeconds <= toleranceSeconds) {
      unresolved.push({
        lower: roots[index - 1].lower,
        upper: roots[index].upper,
        reasons: ['Distinct stationary roots overlap or are closer than the requested time tolerance.']
      });
    }
  }
  const unresolvedWindows = mergeUnresolved(unresolved, toleranceSeconds);
  return {
    status: unresolvedWindows.length > 0 ? 'unresolved' : 'isolated',
    assurance: 'outward-rounded-ideal-real-reference',
    complete: unresolvedWindows.length === 0,
    roots,
    unresolvedWindows,
    diagnostics: {
      intervalNodesVisited,
      rootEvaluations,
      maxNodes,
      maxRootEvaluations,
      toleranceSeconds,
      scaleBits: 192,
      initialDerivative: sign(initial.derivative),
      initialCurvature: sign(initial.curvature)
    },
    method
  };
}
