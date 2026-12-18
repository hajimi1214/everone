const radians = Math.PI / 180;
const degrees = 180 / Math.PI;

function dayOfYear(date) {
  if (typeof date !== 'string') throw new TypeError('site.date must be YYYY-MM-DD');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new TypeError('site.date must be YYYY-MM-DD');

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > monthLengths[month - 1]) {
    throw new RangeError('site.date is not a calendar date');
  }

  return {
    ordinal: monthLengths.slice(0, month - 1).reduce((sum, length) => sum + length, day),
    daysInYear: leapYear ? 366 : 365
  };
}

function finiteSiteValue(site, key, minimum, maximum) {
  const value = site?.[key];
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`site.${key} must be between ${minimum} and ${maximum}`);
  }
  return value;
}

export function sunPosition(site, hour) {
  const latitude = finiteSiteValue(site, 'latitude', -90, 90) * radians;
  const longitude = finiteSiteValue(site, 'longitude', -180, 180);
  const utcOffset = finiteSiteValue(site, 'utcOffset', -14, 14);
  const { ordinal, daysInYear } = dayOfYear(site.date);
  if (!Number.isFinite(hour) || hour < 0 || hour > 24) {
    throw new RangeError('hour must be between 0 and 24 local civil hours');
  }

  const gamma = 2 * Math.PI / daysInYear * (ordinal - 1 + (hour - 12) / 24);
  const equationOfTime = 229.18 * (
    0.000075
    + 0.001868 * Math.cos(gamma)
    - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma)
    - 0.040849 * Math.sin(2 * gamma)
  );
  const declination = (
    0.006918
    - 0.399912 * Math.cos(gamma)
    + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma)
    + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma)
    + 0.00148 * Math.sin(3 * gamma)
  );

  const solarTimeOffset = equationOfTime + 4 * longitude - 60 * utcOffset;
  const trueSolarMinutes = ((hour * 60 + solarTimeOffset) % 1440 + 1440) % 1440;
  const hourAngle = (trueSolarMinutes / 4 - 180) * radians;

  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north = Math.sin(declination) * Math.cos(latitude)
    - Math.cos(declination) * Math.cos(hourAngle) * Math.sin(latitude);
  const up = Math.sin(declination) * Math.sin(latitude)
    + Math.cos(declination) * Math.cos(hourAngle) * Math.cos(latitude);
  const magnitude = Math.hypot(east, north, up);
  const normalizedEast = east / magnitude;
  const normalizedNorth = north / magnitude;
  const normalizedUp = up / magnitude;
  const altitude = Math.asin(Math.max(-1, Math.min(1, normalizedUp))) * degrees;
  const horizontalMagnitude = Math.hypot(normalizedEast, normalizedNorth);
  const azimuth = horizontalMagnitude < 1e-12
    ? 0
    : (Math.atan2(normalizedEast, normalizedNorth) * degrees + 360) % 360;

  return {
    east: normalizedEast,
    north: normalizedNorth,
    up: normalizedUp,
    altitude,
    azimuth
  };
}
