const SCALE_BITS = 192;
const SCALE = 1n << BigInt(SCALE_BITS);
const TAYLOR_TERMS = 80;
const PI_TERMS = 120;

function floorDiv(numerator, denominator) {
  if (denominator <= 0n) throw new RangeError('denominator must be positive');
  let quotient = numerator / denominator;
  if (numerator < 0n && numerator % denominator !== 0n) quotient -= 1n;
  return quotient;
}

function ceilDiv(numerator, denominator) {
  return -floorDiv(-numerator, denominator);
}

function interval(lower, upper = lower) {
  if (lower > upper) throw new RangeError('interval lower bound exceeds upper bound');
  return { lower, upper };
}

function add(left, right) {
  return interval(left.lower + right.lower, left.upper + right.upper);
}

function negate(value) {
  return interval(-value.upper, -value.lower);
}

function subtract(left, right) {
  return add(left, negate(right));
}

function multiply(left, right) {
  const products = [
    left.lower * right.lower,
    left.lower * right.upper,
    left.upper * right.lower,
    left.upper * right.upper
  ];
  const smallest = products.reduce((minimum, value) => value < minimum ? value : minimum);
  const largest = products.reduce((maximum, value) => value > maximum ? value : maximum);
  return interval(floorDiv(smallest, SCALE), ceilDiv(largest, SCALE));
}

function square(value) {
  const maximum = [value.lower * value.lower, value.upper * value.upper]
    .reduce((largest, item) => item > largest ? item : largest);
  const minimum = value.lower <= 0n && value.upper >= 0n
    ? 0n
    : [value.lower * value.lower, value.upper * value.upper]
      .reduce((smallest, item) => item < smallest ? item : smallest);
  return interval(floorDiv(minimum, SCALE), ceilDiv(maximum, SCALE));
}

function multiplyInteger(value, factor) {
  const scaled = BigInt(factor);
  return scaled >= 0n
    ? interval(value.lower * scaled, value.upper * scaled)
    : interval(value.upper * scaled, value.lower * scaled);
}

function dividePositiveInteger(value, denominator) {
  const divisor = BigInt(denominator);
  if (divisor <= 0n) throw new RangeError('divisor must be positive');
  return interval(floorDiv(value.lower, divisor), ceilDiv(value.upper, divisor));
}

function divideInteger(value, numerator, denominator = 1n) {
  const scaled = multiplyInteger(value, numerator);
  const divisor = BigInt(denominator);
  if (divisor === 0n) throw new RangeError('divisor must be nonzero');
  return divisor > 0n
    ? interval(floorDiv(scaled.lower, divisor), ceilDiv(scaled.upper, divisor))
    : interval(floorDiv(-scaled.upper, -divisor), ceilDiv(-scaled.lower, -divisor));
}

function absoluteUpper(value) {
  const lowerMagnitude = value.lower < 0n ? -value.lower : value.lower;
  const upperMagnitude = value.upper < 0n ? -value.upper : value.upper;
  return lowerMagnitude > upperMagnitude ? lowerMagnitude : upperMagnitude;
}

function minimum(left, right) {
  return left < right ? left : right;
}

function maximum(left, right) {
  return left > right ? left : right;
}

function decimalInterval(text) {
  if (typeof text !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(text)) {
    throw new TypeError('decimal constants must be plain decimal strings');
  }
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = unsigned.split('.');
  const denominator = 10n ** BigInt(fraction.length);
  const numerator = (BigInt(whole) * denominator + BigInt(fraction || '0')) * SCALE;
  const signed = negative ? -numerator : numerator;
  return interval(floorDiv(signed, denominator), ceilDiv(signed, denominator));
}

function numberInterval(value) {
  if (!Number.isFinite(value)) throw new RangeError('number input must be finite');
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value, false);
  const bits = view.getBigUint64(0, false);
  const negative = (bits >> 63n) !== 0n;
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  if (exponentBits === 0 && fraction === 0n) return interval(0n);
  const significand = exponentBits === 0 ? fraction : (1n << 52n) | fraction;
  const exponent = exponentBits === 0 ? -1074 : exponentBits - 1023 - 52;
  const signed = negative ? -significand : significand;
  const shift = exponent + SCALE_BITS;
  if (shift >= 0) {
    const exact = signed << BigInt(shift);
    return interval(exact);
  }
  const denominator = 1n << BigInt(-shift);
  return interval(floorDiv(signed, denominator), ceilDiv(signed, denominator));
}

function reciprocalRational(numerator, denominator) {
  const top = BigInt(numerator) * SCALE;
  const bottom = BigInt(denominator);
  return interval(floorDiv(top, bottom), ceilDiv(top, bottom));
}

function arctangentReciprocal(denominator, terms) {
  const squareDenominator = BigInt(denominator) ** 2n;
  let powerDenominator = BigInt(denominator);
  let sum = interval(0n);
  for (let index = 0; index < terms; index += 1) {
    const term = reciprocalRational(1n, powerDenominator * BigInt(2 * index + 1));
    sum = index % 2 === 0 ? add(sum, term) : subtract(sum, term);
    powerDenominator *= squareDenominator;
  }
  const next = reciprocalRational(1n, powerDenominator * BigInt(2 * terms + 1));
  const remainderBound = next.upper;
  return terms % 2 === 0
    ? add(sum, interval(0n, remainderBound))
    : add(sum, interval(-remainderBound, 0n));
}

function piInterval() {
  const first = multiplyInteger(arctangentReciprocal(5, PI_TERMS), 16);
  const second = multiplyInteger(arctangentReciprocal(239, PI_TERMS), 4);
  return subtract(first, second);
}

const PI = piInterval();
const TWO_PI = multiplyInteger(PI, 2);

function nearestInteger(numerator, denominator) {
  const sign = numerator < 0n ? -1n : 1n;
  const magnitude = numerator < 0n ? -numerator : numerator;
  let quotient = magnitude / denominator;
  const remainder = magnitude % denominator;
  if (2n * remainder >= denominator) quotient += 1n;
  return quotient * sign;
}

function sinCosTaylor(value) {
  const midpointPi = (PI.lower + PI.upper) / 2n;
  const midpointValue = (value.lower + value.upper) / 2n;
  const turns = nearestInteger(midpointValue, 2n * midpointPi);
  const reduced = subtract(value, multiplyInteger(PI, 2n * turns));
  const reducedSquare = square(reduced);

  let sineTerm = reduced;
  let sineSum = interval(0n);
  let cosineTerm = interval(SCALE);
  let cosineSum = interval(0n);
  for (let index = 0; index < TAYLOR_TERMS; index += 1) {
    sineSum = add(sineSum, sineTerm);
    const sineDenominator = BigInt((2 * index + 2) * (2 * index + 3));
    sineTerm = negate(dividePositiveInteger(multiply(sineTerm, reducedSquare), sineDenominator));

    cosineSum = add(cosineSum, cosineTerm);
    const cosineDenominator = BigInt((2 * index + 1) * (2 * index + 2));
    cosineTerm = negate(dividePositiveInteger(multiply(cosineTerm, reducedSquare), cosineDenominator));
  }
  const sineRemainder = absoluteUpper(sineTerm);
  const cosineRemainder = absoluteUpper(cosineTerm);
  return {
    sine: add(sineSum, interval(-sineRemainder, sineRemainder)),
    cosine: add(cosineSum, interval(-cosineRemainder, cosineRemainder))
  };
}

function floorIntegerRatio(numerator, denominator) {
  return floorDiv(numerator, denominator);
}

function ceilIntegerRatio(numerator, denominator) {
  return ceilDiv(numerator, denominator);
}

function criticalPoint(piMultiplierNumerator, piMultiplierDenominator, periodPiMultiplier, index) {
  return divideInteger(PI, BigInt(piMultiplierNumerator)
    + BigInt(index) * BigInt(periodPiMultiplier) * BigInt(piMultiplierDenominator),
    BigInt(piMultiplierDenominator));
}

function criticalPointInRange(value, multiplierNumerator, multiplierDenominator, periodPiMultiplier) {
  const periodMidpoint = (PI.lower + PI.upper) * BigInt(periodPiMultiplier) / 2n;
  const first = floorIntegerRatio(value.lower, periodMidpoint) - 3n;
  const last = ceilIntegerRatio(value.upper, periodMidpoint) + 3n;
  for (let index = first; index <= last; index += 1n) {
    const point = criticalPoint(multiplierNumerator, multiplierDenominator, periodPiMultiplier, index);
    if (point.lower <= value.upper && point.upper >= value.lower) return true;
  }
  return false;
}

function boundTrigRange(value, kind) {
  const width = value.upper - value.lower;
  if (width >= TWO_PI.lower) return interval(-SCALE, SCALE);
  const lowerPoint = sinCosTaylor(interval(value.lower));
  const upperPoint = sinCosTaylor(interval(value.upper));
  const lowerRange = kind === 'sin'
    ? minimum(lowerPoint.sine.lower, upperPoint.sine.lower)
    : minimum(lowerPoint.cosine.lower, upperPoint.cosine.lower);
  const upperRange = kind === 'sin'
    ? maximum(lowerPoint.sine.upper, upperPoint.sine.upper)
    : maximum(lowerPoint.cosine.upper, upperPoint.cosine.upper);
  let lower = lowerRange;
  let upper = upperRange;
  if (kind === 'sin') {
    if (criticalPointInRange(value, 1, 2, 2)) upper = SCALE;
    if (criticalPointInRange(value, 3, 2, 2)) lower = -SCALE;
  } else {
    if (criticalPointInRange(value, 0, 1, 2)) upper = SCALE;
    if (criticalPointInRange(value, 1, 1, 2)) lower = -SCALE;
  }
  if (lower < -SCALE) lower = -SCALE;
  if (upper > SCALE) upper = SCALE;
  return interval(lower, upper);
}

export function boundTrigRadians(start, end = start) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new RangeError('radian interval endpoints must be finite and ordered');
  }
  const angle = interval(numberInterval(start).lower, numberInterval(end).upper);
  const sine = boundTrigRange(angle, 'sin');
  const cosine = boundTrigRange(angle, 'cos');
  return {
    sineFixed: { lower: sine.lower.toString(), upper: sine.upper.toString() },
    cosineFixed: { lower: cosine.lower.toString(), upper: cosine.upper.toString() },
    scaleBits: SCALE_BITS
  };
}

export function boundPiTrigonometry() {
  const sine = boundTrigRange(PI, 'sin');
  const cosine = boundTrigRange(PI, 'cos');
  return {
    piFixed: serializeFixed(PI),
    sineFixed: serializeFixed(sine),
    cosineFixed: serializeFixed(cosine),
    scaleBits: SCALE_BITS,
    arctangentTerms: PI_TERMS,
    taylorTerms: TAYLOR_TERMS
  };
}

function dateOrdinal(date) {
  if (typeof date !== 'string') throw new TypeError('site.date must be YYYY-MM-DD');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new TypeError('site.date must be YYYY-MM-DD');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > lengths[month - 1]) {
    throw new RangeError('site.date is not a calendar date');
  }
  return lengths.slice(0, month - 1).reduce((sum, length) => sum + length, day);
}

function serializeFixed(value) {
  return { lower: value.lower.toString(), upper: value.upper.toString() };
}

function signOfRange(value) {
  return value.lower > 0n ? 'positive' : value.upper < 0n ? 'negative' : 'contains-zero';
}

function solarUpInterval(site, startHour, endHour) {
  const ordinal = dateOrdinal(site.date);
  const latitude = numberInterval(site.latitude);
  const longitude = numberInterval(site.longitude);
  const utcOffset = numberInterval(site.utcOffset);
  const hour = interval(numberInterval(startHour).lower, numberInterval(endHour).upper);
  const gamma = multiply(divideInteger(multiplyInteger(PI, 2), 1, 365),
    add(interval(BigInt(ordinal - 1) * SCALE), divideInteger(subtract(hour, interval(12n * SCALE)), 1, 24)));
  const sinGamma = boundTrigRange(gamma, 'sin');
  const cosGamma = boundTrigRange(gamma, 'cos');
  const sin2Gamma = boundTrigRange(multiplyInteger(gamma, 2), 'sin');
  const cos2Gamma = boundTrigRange(multiplyInteger(gamma, 2), 'cos');
  const sin3Gamma = boundTrigRange(multiplyInteger(gamma, 3), 'sin');
  const cos3Gamma = boundTrigRange(multiplyInteger(gamma, 3), 'cos');
  const equationOfTime = add(
    decimalInterval('0.000075'),
    add(
      add(multiply(decimalInterval('0.001868'), cosGamma), multiply(decimalInterval('-0.032077'), sinGamma)),
      add(multiply(decimalInterval('-0.014615'), cos2Gamma), multiply(decimalInterval('-0.040849'), sin2Gamma))
    )
  );
  const equationMinutes = multiply(decimalInterval('229.18'), equationOfTime);
  const equationGammaDerivative = multiply(decimalInterval('229.18'), add(
    add(multiply(decimalInterval('-0.001868'), sinGamma), multiply(decimalInterval('-0.032077'), cosGamma)),
    add(multiply(decimalInterval('0.029230'), sin2Gamma), multiply(decimalInterval('-0.081698'), cos2Gamma))
  ));
  const equationGammaSecondDerivative = multiply(decimalInterval('229.18'), add(
    add(multiply(decimalInterval('-0.001868'), cosGamma), multiply(decimalInterval('0.032077'), sinGamma)),
    add(multiply(decimalInterval('0.058460'), cos2Gamma), multiply(decimalInterval('0.163396'), sin2Gamma))
  ));
  const declination = add(
    decimalInterval('0.006918'),
    add(
      add(multiply(decimalInterval('-0.399912'), cosGamma), multiply(decimalInterval('0.070257'), sinGamma)),
      add(
        add(multiply(decimalInterval('-0.006758'), cos2Gamma), multiply(decimalInterval('0.000907'), sin2Gamma)),
        add(multiply(decimalInterval('-0.002697'), cos3Gamma), multiply(decimalInterval('0.00148'), sin3Gamma))
      )
    )
  );
  const declinationGammaDerivative = add(
    add(multiply(decimalInterval('0.399912'), sinGamma), multiply(decimalInterval('0.070257'), cosGamma)),
    add(
      add(multiply(decimalInterval('0.013516'), sin2Gamma), multiply(decimalInterval('0.001814'), cos2Gamma)),
      add(multiply(decimalInterval('0.008091'), sin3Gamma), multiply(decimalInterval('0.004440'), cos3Gamma))
    )
  );
  const declinationGammaSecondDerivative = add(
    add(multiply(decimalInterval('0.399912'), cosGamma), multiply(decimalInterval('-0.070257'), sinGamma)),
    add(
      add(multiply(decimalInterval('0.027032'), cos2Gamma), multiply(decimalInterval('-0.003628'), sin2Gamma)),
      add(multiply(decimalInterval('0.024273'), cos3Gamma), multiply(decimalInterval('-0.013320'), sin3Gamma))
    )
  );
  const gammaRateInterval = divideInteger(multiplyInteger(PI, 2), 1, 365 * 24);
  const gammaRateSquared = square(gammaRateInterval);
  const declinationDerivativePerHour = multiply(declinationGammaDerivative, gammaRateInterval);
  const declinationSecondDerivativePerHour = multiply(declinationGammaSecondDerivative, gammaRateSquared);
  const latitudeRadians = divideInteger(multiply(PI, latitude), 1, 180);
  const sinLatitude = boundTrigRange(latitudeRadians, 'sin');
  const cosLatitude = boundTrigRange(latitudeRadians, 'cos');
  const sinDeclination = boundTrigRange(declination, 'sin');
  const cosDeclination = boundTrigRange(declination, 'cos');
  const civilMinutes = add(
    multiplyInteger(hour, 60),
    add(equationMinutes, subtract(multiplyInteger(longitude, 4), multiplyInteger(utcOffset, 60)))
  );
  const hourAngle = subtract(divideInteger(multiply(PI, civilMinutes), 1, 720), PI);
  const hourAngleDerivative = multiply(
    divideInteger(PI, 1, 720),
    add(interval(60n * SCALE), multiply(equationGammaDerivative, gammaRateInterval))
  );
  const hourAngleSecondDerivative = multiply(
    divideInteger(PI, 1, 720),
    multiply(equationGammaSecondDerivative, gammaRateSquared)
  );
  const sinHourAngle = boundTrigRange(hourAngle, 'sin');
  const cosHourAngle = boundTrigRange(hourAngle, 'cos');
  const up = add(
    multiply(sinLatitude, sinDeclination),
    multiply(multiply(cosLatitude, cosDeclination), cosHourAngle)
  );
  const projection = subtract(
    multiply(sinLatitude, cosDeclination),
    multiply(multiply(cosLatitude, sinDeclination), cosHourAngle)
  );
  const upDerivative = subtract(
    multiply(declinationDerivativePerHour, projection),
    multiply(multiply(multiply(cosLatitude, cosDeclination), sinHourAngle), hourAngleDerivative)
  );
  const upSecondDerivative = add(
    add(
      multiply(projection, declinationSecondDerivativePerHour),
      negate(multiply(multiply(multiply(cosLatitude, cosDeclination), sinHourAngle), hourAngleSecondDerivative))
    ),
    add(
      negate(multiply(up, square(declinationDerivativePerHour))),
      add(
        multiplyInteger(multiply(multiply(multiply(multiply(cosLatitude, sinDeclination), sinHourAngle),
          declinationDerivativePerHour), hourAngleDerivative), 2),
        negate(multiply(multiply(multiply(cosLatitude, cosDeclination), cosHourAngle),
          square(hourAngleDerivative)))
      )
    )
  );
  return {
    up,
    upDerivative,
    upSecondDerivative,
    gamma,
    declination,
    latitudeRadians,
    equationMinutes,
    civilMinutes,
    hourAngle,
    declinationGammaSecondDerivative,
    hourAngleDerivative
  };
}

export function boundModelSunUp(site, startHour, endHour = startHour) {
  if (typeof site !== 'object' || site === null || Array.isArray(site)) throw new TypeError('site must be an object');
  if (!Number.isFinite(site.latitude) || site.latitude < -90 || site.latitude > 90
    || !Number.isFinite(site.longitude) || site.longitude < -180 || site.longitude > 180
    || !Number.isFinite(site.utcOffset) || site.utcOffset < -14 || site.utcOffset > 14) {
    throw new RangeError('site latitude, longitude, or utcOffset is outside the solar model domain');
  }
  if (!Number.isFinite(startHour) || !Number.isFinite(endHour) || startHour < 0 || endHour > 24 || endHour < startHour) {
    throw new RangeError('hours must be finite with 0 <= startHour <= endHour <= 24');
  }
  const components = solarUpInterval(site, startHour, endHour);
  const range = components.up;
  return {
    sign: signOfRange(range),
    boundsFixed: serializeFixed(range),
    upDerivative: { sign: signOfRange(components.upDerivative), ...serializeFixed(components.upDerivative) },
    upSecondDerivative: { sign: signOfRange(components.upSecondDerivative), ...serializeFixed(components.upSecondDerivative) },
    componentsFixed: {
      gamma: serializeFixed(components.gamma),
      declination: serializeFixed(components.declination),
      latitudeRadians: serializeFixed(components.latitudeRadians),
      equationMinutes: serializeFixed(components.equationMinutes),
      civilMinutes: serializeFixed(components.civilMinutes),
      hourAngle: serializeFixed(components.hourAngle),
      upDerivative: serializeFixed(components.upDerivative),
      upSecondDerivative: serializeFixed(components.upSecondDerivative)
    },
    scaleBits: SCALE_BITS,
    assurance: 'outward-rounded-fixed-point-for-ideal-real-equation',
    productEngineEquivalent: false,
    method: 'BigInt fixed-point interval arithmetic, Machin-series pi enclosure, range-aware sin/cos extrema and Taylor remainder bounds; coefficients are exact decimal reals and Number inputs are exact binary rationals. This bounds an ideal real-valued reference, not the IEEE-754 Math.sin/cos execution in solar.mjs.'
  };
}

export function boundModelSunUpTaylor(site, startHour, endHour = startHour) {
  if (typeof site !== 'object' || site === null || Array.isArray(site)) throw new TypeError('site must be an object');
  if (!Number.isFinite(site.latitude) || site.latitude < -90 || site.latitude > 90
    || !Number.isFinite(site.longitude) || site.longitude < -180 || site.longitude > 180
    || !Number.isFinite(site.utcOffset) || site.utcOffset < -14 || site.utcOffset > 14) {
    throw new RangeError('site latitude, longitude, or utcOffset is outside the solar model domain');
  }
  if (!Number.isFinite(startHour) || !Number.isFinite(endHour) || startHour < 0 || endHour > 24 || endHour < startHour) {
    throw new RangeError('hours must be finite with 0 <= startHour <= endHour <= 24');
  }
  const centerHour = startHour + (endHour - startHour) / 2;
  const center = solarUpInterval(site, centerHour, centerHour);
  const range = solarUpInterval(site, startHour, endHour);
  const centerTime = numberInterval(centerHour);
  const delta = interval(
    subtract(numberInterval(startHour), centerTime).lower,
    subtract(numberInterval(endHour), centerTime).upper
  );
  const taylorUp = add(center.up, add(
    multiply(center.upDerivative, delta),
    divideInteger(multiply(range.upSecondDerivative, square(delta)), 1, 2)
  ));
  return {
    sign: signOfRange(taylorUp),
    boundsFixed: serializeFixed(taylorUp),
    scaleBits: SCALE_BITS,
    assurance: 'outward-rounded-fixed-point-for-ideal-real-equation',
    method: 'Taylor enclosure about the binary64 midpoint: F(c) + F\u2032(c)(t-c) + F\u2033(I)(t-c)^2/2, with outward-rounded interval F\u2033 over the entire time box. It encloses the model up component throughout the supplied interval; classifying a stationary value additionally requires an independently valid stationary-root bracket within that interval.'
  };
}
