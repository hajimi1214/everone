export function fraction(numerator, denominator = 1n) {
  if (denominator === 0n) throw new RangeError('分母不能为零。');
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right) [left, right] = [right, left % right];
  const divisor = left || 1n;
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

export function decimal(value) {
  const [coefficient, exponent = '0'] = String(value).toLowerCase().split('e');
  const places = coefficient.includes('.') ? coefficient.length - coefficient.indexOf('.') - 1 : 0;
  const power = Number(exponent) - places;
  const numerator = BigInt(coefficient.replace('.', ''));
  return power >= 0 ? fraction(numerator * 10n ** BigInt(power)) : fraction(numerator, 10n ** BigInt(-power));
}

export function add(first, second) { return fraction(first.numerator * second.denominator + second.numerator * first.denominator, first.denominator * second.denominator); }
export function subtract(first, second) { return fraction(first.numerator * second.denominator - second.numerator * first.denominator, first.denominator * second.denominator); }
export function multiply(first, second) { return fraction(first.numerator * second.numerator, first.denominator * second.denominator); }
export function divide(first, second) { return fraction(first.numerator * second.denominator, first.denominator * second.numerator); }
export function compare(first, second) { const delta = first.numerator * second.denominator - second.numerator * first.denominator; return delta < 0n ? -1 : delta > 0n ? 1 : 0; }
export function exact(value) { return `${value.numerator}/${value.denominator}`; }
export function approximate(value) { return Number(value.numerator) / Number(value.denominator); }
