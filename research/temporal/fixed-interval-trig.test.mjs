import assert from 'node:assert/strict';
import test from 'node:test';
import { sunPosition } from '../../public/engine/solar.mjs';
import { modelUpDerivative } from './daylight-extrema.mjs';
import {
  boundModelSunUp,
  boundModelSunUpTaylor,
  boundPiTrigonometry,
  boundTrigRadians
} from './fixed-interval-trig.mjs';

const scale = 1n << 192n;

function decimalBounds(text) {
  const [whole, fraction = ''] = text.split('.');
  const denominator = 10n ** BigInt(fraction.length);
  const numerator = (BigInt(whole) * denominator + BigInt(fraction)) * scale;
  const floor = numerator / denominator;
  return { lower: floor, upper: floor + (numerator % denominator === 0n ? 0n : 1n) };
}

function fixedContains(bounds, value) {
  return BigInt(bounds.lower) <= value && value <= BigInt(bounds.upper);
}

function classify(site, start, end = start) {
  const result = boundModelSunUp(site, start, end);
  assert.equal(result.scaleBits, 192);
  assert.equal(result.productEngineEquivalent, false);
  assert.ok(BigInt(result.boundsFixed.lower) <= BigInt(result.boundsFixed.upper));
  return result;
}

test('Machin pi and exact endpoint identities have narrow outward enclosures', () => {
  const pi = boundPiTrigonometry();
  assert.equal(pi.scaleBits, 192);
  assert.ok(pi.arctangentTerms >= 100);
  const piLower = BigInt(pi.piFixed.lower);
  const piUpper = BigInt(pi.piFixed.upper);
  assert.ok(piLower < piUpper);
  assert.ok(piUpper - piLower < 10_000n);
  const knownPiLower = decimalBounds('3.14159265358979323846264338327950288419716939937510582097');
  const knownPiUpper = decimalBounds('3.14159265358979323846264338327950288419716939937510582098');
  assert.ok(piLower <= knownPiLower.lower);
  assert.ok(piUpper >= knownPiUpper.upper);
  assert.ok(Math.abs(Number(piLower) / Number(scale) - 3.141592653589793) < 1e-15);
  assert.ok(fixedContains(pi.sineFixed, 0n));
  assert.ok(fixedContains(pi.cosineFixed, -scale));

  const zero = boundTrigRadians(0);
  assert.ok(fixedContains(zero.sineFixed, 0n));
  assert.ok(fixedContains(zero.cosineFixed, scale));

  const repeatedSineMaximum = boundTrigRadians(7.5, 8).sineFixed;
  assert.equal(BigInt(repeatedSineMaximum.upper), scale);
  const repeatedSineMinimum = boundTrigRadians(10.9, 11.1).sineFixed;
  assert.equal(BigInt(repeatedSineMinimum.lower), -scale);
  const bothRepeatedExtrema = boundTrigRadians(7, 11).sineFixed;
  assert.equal(BigInt(bothRepeatedExtrema.lower), -scale);
  assert.equal(BigInt(bothRepeatedExtrema.upper), scale);
});

test('fixed-point sign enclosures resolve the short polar-night witness', () => {
  const site = {
    latitude: 66.5479280745937,
    longitude: -1,
    utcOffset: 12,
    date: '2026-06-21'
  };
  assert.equal(classify(site, 12.08, 12.081).sign, 'positive');
  assert.equal(classify(site, 12.08855 - 0.005 / 3600, 12.08855 + 0.005 / 3600).sign, 'negative');
  assert.equal(classify(site, 12.095, 12.096).sign, 'positive');
  assert.equal(classify(site, 12.08824178 - 0.005 / 3600, 12.08824178 + 0.005 / 3600).sign, 'contains-zero');
  assert.equal(classify(site, 12.08898888 - 0.005 / 3600, 12.08898888 + 0.005 / 3600).sign, 'contains-zero');
  assert.ok(sunPosition(site, 12.08861533).up < 0);
});

test('sign bounds remain useful away from the horizon across hemispheres and dates', () => {
  let classifiedCount = 0;
  for (const latitude of [-90, -66.55, -31.23, 0, 31.23, 66.55, 90]) {
    for (const date of ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21']) {
      for (const [longitude, utcOffset] of [[0, 0], [121.47, 8], [-150, 5.75]]) {
        const site = { latitude, longitude, utcOffset, date };
        for (const hour of [0.125, 3.5, 6, 9, 12, 15, 18, 21.25, 23.875]) {
          const interval = classify(site, hour);
          const runtimeSign = Math.sign(sunPosition(site, hour).up);
          if (Math.abs(sunPosition(site, hour).up) > 1e-8) {
            assert.equal(interval.sign, runtimeSign > 0 ? 'positive' : 'negative');
            classifiedCount += 1;
          } else assert.equal(interval.sign, 'contains-zero');
        }
      }
    }
  }
  assert.ok(classifiedCount > 700);
});

test('derivative enclosures match the repository model away from numerical zero', () => {
  let firstDerivativeChecks = 0;
  let secondDerivativeChecks = 0;
  for (const latitude of [-90, -66.55, -31.23, 0, 31.23, 66.55, 90]) {
    for (const date of ['2026-03-20', '2026-06-21', '2026-09-22', '2026-12-21']) {
      for (const [longitude, utcOffset] of [[0, 0], [121.47, 8], [-150, 5.75]]) {
        const site = { latitude, longitude, utcOffset, date };
        for (const hour of [0.125, 3.5, 6, 9, 12, 15, 18, 21.25, 23.875]) {
          const result = boundModelSunUp(site, hour);
          const first = modelUpDerivative(site, hour);
          const delta = 0.5 / 3600;
          const second = (modelUpDerivative(site, hour + delta) - modelUpDerivative(site, hour - delta))
            / (2 * delta);
          if (Math.abs(first) > 1e-8) {
            assert.equal(result.upDerivative.sign, first > 0 ? 'positive' : 'negative');
            firstDerivativeChecks += 1;
          }
          if (Math.abs(second) > 1e-6) {
            assert.equal(result.upSecondDerivative.sign, second > 0 ? 'positive' : 'negative');
            secondDerivativeChecks += 1;
          }
        }
      }
    }
  }
  assert.ok(firstDerivativeChecks > 700);
  assert.ok(secondDerivativeChecks > 500);
});

test('validates the model date, site domain, and local-hour box', () => {
  const site = { latitude: 0, longitude: 0, utcOffset: 0, date: '2026-03-20' };
  assert.deepEqual(boundModelSunUpTaylor(site, 12).boundsFixed, boundModelSunUp(site, 12).boundsFixed);
  assert.throws(() => boundModelSunUp({ ...site, latitude: 91 }, 12), RangeError);
  assert.throws(() => boundModelSunUpTaylor({ ...site, latitude: 91 }, 12), RangeError);
  assert.throws(() => boundModelSunUp({ ...site, longitude: 181 }, 12), RangeError);
  assert.throws(() => boundModelSunUp({ ...site, date: '2026-02-29' }, 12), RangeError);
  assert.throws(() => boundModelSunUp(site, -1), RangeError);
  assert.throws(() => boundModelSunUpTaylor(site, -1), RangeError);
  assert.throws(() => boundModelSunUp(site, 13, 12), RangeError);
});
