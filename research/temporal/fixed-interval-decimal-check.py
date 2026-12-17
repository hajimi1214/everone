import datetime
import hashlib
import json
import struct
import subprocess
from decimal import Context, Decimal, ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_EVEN, getcontext
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCALE = 1 << 192
SCALE_DECIMAL = Decimal(SCALE)
PRECISION = 180
ARCTANGENT_TERMS = 200
TAYLOR_TERMS = 100
FLOOR = Context(prec=PRECISION, rounding=ROUND_FLOOR)
CEILING = Context(prec=PRECISION, rounding=ROUND_CEILING)
NEAREST = Context(prec=PRECISION, rounding=ROUND_HALF_EVEN)
getcontext().prec = PRECISION


def exact_interval(value):
    if isinstance(value, float):
        exact = Decimal.from_float(value)
    else:
        exact = Decimal(value)
    return exact, exact


def interval_add(left, right):
    return FLOOR.add(left[0], right[0]), CEILING.add(left[1], right[1])


def interval_negate(value):
    return value[1].copy_negate(), value[0].copy_negate()


def interval_subtract(left, right):
    return interval_add(left, interval_negate(right))


def interval_multiply(left, right):
    lower_products = [FLOOR.multiply(a, b) for a in left for b in right]
    upper_products = [CEILING.multiply(a, b) for a in left for b in right]
    return min(lower_products), max(upper_products)


def interval_square(value):
    squares = [FLOOR.multiply(value[0], value[0]), FLOOR.multiply(value[1], value[1])]
    lower = Decimal(0) if value[0] <= 0 <= value[1] else min(squares)
    upper = max(CEILING.multiply(value[0], value[0]), CEILING.multiply(value[1], value[1]))
    return lower, upper


def interval_divide_positive(value, denominator):
    divisor = Decimal(denominator)
    return FLOOR.divide(value[0], divisor), CEILING.divide(value[1], divisor)


def interval_scale(value, factor):
    return interval_multiply(value, exact_interval(factor))


def absolute_upper(value):
    return max(abs(value[0]), abs(value[1]))


def arctangent_reciprocal(denominator):
    total = exact_interval(0)
    power = denominator
    for index in range(ARCTANGENT_TERMS):
        divisor = power * (2 * index + 1)
        term = (
            FLOOR.divide(Decimal(1), Decimal(divisor)),
            CEILING.divide(Decimal(1), Decimal(divisor))
        )
        total = interval_add(total, term) if index % 2 == 0 else interval_subtract(total, term)
        power *= denominator * denominator
    next_divisor = power * (2 * ARCTANGENT_TERMS + 1)
    next_term_upper = CEILING.divide(Decimal(1), Decimal(next_divisor))
    if ARCTANGENT_TERMS % 2 == 0:
        return total[0], CEILING.add(total[1], next_term_upper)
    return FLOOR.subtract(total[0], next_term_upper), total[1]


def machin_pi():
    return interval_subtract(
        interval_scale(arctangent_reciprocal(5), 16),
        interval_scale(arctangent_reciprocal(239), 4)
    )


PI = machin_pi()
TWO_PI = interval_scale(PI, 2)
KNOWN_PI_LOWER = Decimal('3.14159265358979323846264338327950288419716939937510')
KNOWN_PI_UPPER = Decimal('3.14159265358979323846264338327950288419716939937511')
if PI[0] < KNOWN_PI_LOWER or PI[1] > KNOWN_PI_UPPER:
    raise ArithmeticError(
        f'Directed Machin pi interval escapes the known decimal enclosure: {PI[0]}..{PI[1]}'
    )


def sine_cosine(value):
    pi_midpoint = NEAREST.divide(NEAREST.add(PI[0], PI[1]), Decimal(2))
    two_pi_midpoint = NEAREST.multiply(pi_midpoint, Decimal(2))
    value_midpoint = NEAREST.divide(NEAREST.add(value[0], value[1]), Decimal(2))
    turns = NEAREST.divide(value_midpoint, two_pi_midpoint).to_integral_value(rounding=ROUND_HALF_EVEN)
    reduced = interval_subtract(value, interval_multiply(TWO_PI, exact_interval(turns)))
    if reduced[0] < Decimal('-3.2') or reduced[1] > Decimal('3.2'):
        return (Decimal(-1), Decimal(1)), (Decimal(-1), Decimal(1))

    square = interval_square(reduced)
    sine_term = reduced
    cosine_term = exact_interval(1)
    sine = exact_interval(0)
    cosine = exact_interval(0)
    for index in range(TAYLOR_TERMS):
        sine = interval_add(sine, sine_term)
        cosine = interval_add(cosine, cosine_term)
        sine_term = interval_negate(interval_divide_positive(
            interval_multiply(sine_term, square), (2 * index + 2) * (2 * index + 3)
        ))
        cosine_term = interval_negate(interval_divide_positive(
            interval_multiply(cosine_term, square), (2 * index + 1) * (2 * index + 2)
        ))
    sine_remainder = absolute_upper(sine_term)
    cosine_remainder = absolute_upper(cosine_term)
    sine = interval_add(sine, (-sine_remainder, sine_remainder))
    cosine = interval_add(cosine, (-cosine_remainder, cosine_remainder))
    return sine, cosine


def exact_number(value):
    return exact_interval(value)


def solar_up(site, hour):
    latitude = interval_divide_positive(interval_multiply(PI, exact_number(site['latitude'])), 180)
    longitude = exact_number(site['longitude'])
    utc_offset = exact_number(site['utcOffset'])
    local_hour = hour if isinstance(hour, tuple) else exact_number(hour)
    ordinal = datetime.date.fromisoformat(site['date']).timetuple().tm_yday
    gamma = interval_multiply(
        interval_divide_positive(TWO_PI, 365),
        interval_add(exact_number(ordinal - 1), interval_divide_positive(
            interval_subtract(local_hour, exact_number(12)), 24
        ))
    )
    sin_gamma, cos_gamma = sine_cosine(gamma)
    two_gamma = interval_scale(gamma, 2)
    three_gamma = interval_scale(gamma, 3)
    sin_two_gamma, cos_two_gamma = sine_cosine(two_gamma)
    sin_three_gamma, cos_three_gamma = sine_cosine(three_gamma)

    equation = interval_add(exact_number('0.000075'), interval_add(
        interval_multiply(exact_number('0.001868'), cos_gamma), interval_add(
            interval_multiply(exact_number('-0.032077'), sin_gamma), interval_add(
                interval_multiply(exact_number('-0.014615'), cos_two_gamma),
                interval_multiply(exact_number('-0.040849'), sin_two_gamma)
            )
        )
    ))
    equation_minutes = interval_scale(interval_multiply(exact_number('229.18'), equation), 1)
    equation_gamma_derivative = interval_multiply(exact_number('229.18'), interval_add(
        interval_multiply(exact_number('-0.001868'), sin_gamma), interval_add(
            interval_multiply(exact_number('-0.032077'), cos_gamma), interval_add(
                interval_multiply(exact_number('0.029230'), sin_two_gamma),
                interval_multiply(exact_number('-0.081698'), cos_two_gamma)
            )
        )
    ))
    equation_gamma_second = interval_multiply(exact_number('229.18'), interval_add(
        interval_multiply(exact_number('-0.001868'), cos_gamma), interval_add(
            interval_multiply(exact_number('0.032077'), sin_gamma), interval_add(
                interval_multiply(exact_number('0.058460'), cos_two_gamma),
                interval_multiply(exact_number('0.163396'), sin_two_gamma)
            )
        )
    ))
    declination = interval_add(exact_number('0.006918'), interval_add(
        interval_multiply(exact_number('-0.399912'), cos_gamma), interval_add(
            interval_multiply(exact_number('0.070257'), sin_gamma), interval_add(
                interval_multiply(exact_number('-0.006758'), cos_two_gamma), interval_add(
                    interval_multiply(exact_number('0.000907'), sin_two_gamma), interval_add(
                        interval_multiply(exact_number('-0.002697'), cos_three_gamma),
                        interval_multiply(exact_number('0.00148'), sin_three_gamma)
                    )
                )
            )
        )
    ))
    declination_gamma_derivative = interval_add(
        interval_multiply(exact_number('0.399912'), sin_gamma), interval_add(
            interval_multiply(exact_number('0.070257'), cos_gamma), interval_add(
                interval_multiply(exact_number('0.013516'), sin_two_gamma), interval_add(
                    interval_multiply(exact_number('0.001814'), cos_two_gamma), interval_add(
                        interval_multiply(exact_number('0.008091'), sin_three_gamma),
                        interval_multiply(exact_number('0.004440'), cos_three_gamma)
                    )
                )
            )
        )
    )
    declination_gamma_second = interval_add(
        interval_multiply(exact_number('0.399912'), cos_gamma), interval_add(
            interval_multiply(exact_number('-0.070257'), sin_gamma), interval_add(
                interval_multiply(exact_number('0.027032'), cos_two_gamma), interval_add(
                    interval_multiply(exact_number('-0.003628'), sin_two_gamma), interval_add(
                        interval_multiply(exact_number('0.024273'), cos_three_gamma),
                        interval_multiply(exact_number('-0.013320'), sin_three_gamma)
                    )
                )
            )
        )
    )
    gamma_rate = interval_divide_positive(TWO_PI, 365 * 24)
    gamma_rate_squared = interval_square(gamma_rate)
    declination_rate = interval_multiply(declination_gamma_derivative, gamma_rate)
    declination_acceleration = interval_multiply(declination_gamma_second, gamma_rate_squared)
    sin_latitude, cos_latitude = sine_cosine(latitude)
    sin_declination, cos_declination = sine_cosine(declination)
    civil_minutes = interval_add(interval_scale(local_hour, 60), interval_add(
        equation_minutes, interval_subtract(interval_scale(longitude, 4), interval_scale(utc_offset, 60))
    ))
    hour_angle = interval_subtract(interval_divide_positive(interval_multiply(PI, civil_minutes), 720), PI)
    hour_angle_rate = interval_multiply(interval_divide_positive(PI, 720), interval_add(
        exact_number(60), interval_multiply(equation_gamma_derivative, gamma_rate)
    ))
    hour_angle_acceleration = interval_multiply(interval_divide_positive(PI, 720), interval_multiply(
        equation_gamma_second, gamma_rate_squared
    ))
    sin_hour_angle, cos_hour_angle = sine_cosine(hour_angle)

    up = interval_add(interval_multiply(sin_latitude, sin_declination), interval_multiply(
        interval_multiply(interval_multiply(cos_latitude, cos_declination), cos_hour_angle), exact_number(1)
    ))
    projection = interval_subtract(interval_multiply(sin_latitude, cos_declination), interval_multiply(
        interval_multiply(cos_latitude, sin_declination), cos_hour_angle
    ))
    first = interval_subtract(interval_multiply(declination_rate, projection), interval_multiply(
        interval_multiply(interval_multiply(interval_multiply(cos_latitude, cos_declination), sin_hour_angle),
            hour_angle_rate), exact_number(1)
    ))
    second = interval_add(interval_add(
        interval_multiply(projection, declination_acceleration),
        interval_negate(interval_multiply(
            interval_multiply(interval_multiply(interval_multiply(cos_latitude, cos_declination), sin_hour_angle),
                hour_angle_acceleration), exact_number(1)
        ))
    ), interval_add(
        interval_negate(interval_multiply(up, interval_square(declination_rate))), interval_add(
            interval_scale(interval_multiply(
                interval_multiply(interval_multiply(interval_multiply(cos_latitude, sin_declination),
                    sin_hour_angle), declination_rate), hour_angle_rate
            ), 2),
            interval_negate(interval_multiply(
                interval_multiply(interval_multiply(interval_multiply(cos_latitude, cos_declination),
                    cos_hour_angle), interval_square(hour_angle_rate)), exact_number(1)
            ))
        )
    ))
    return up, first, second


def assert_contains(bounds, value, label):
    reference_lower_scaled = FLOOR.multiply(value[0], SCALE_DECIMAL)
    reference_upper_scaled = CEILING.multiply(value[1], SCALE_DECIMAL)
    lower = Decimal(int(bounds['lower']))
    upper = Decimal(int(bounds['upper']))
    if lower > reference_lower_scaled or upper < reference_upper_scaled:
        raise AssertionError(
            f'{label}: independent fixed enclosure=[{reference_lower_scaled}, {reference_upper_scaled}]; '
            f'implementation=[{bounds["lower"]}, {bounds["upper"]}]'
        )


def interval_sign(value):
    if value[0] > 0:
        return 1
    if value[1] < 0:
        return -1
    return 0


def stationary_value_enclosure(site, lower_hour, upper_hour):
    lower = Decimal.from_float(lower_hour)
    upper = Decimal.from_float(upper_hour)
    midpoint = NEAREST.divide(NEAREST.add(lower, upper), Decimal(2))
    center_values = solar_up(site, midpoint)
    delta = (
        FLOOR.subtract(lower, midpoint),
        CEILING.subtract(upper, midpoint)
    )
    curvature = solar_up(site, (lower, upper))[2]
    quadratic = interval_multiply(
        interval_divide_positive(curvature, 2),
        interval_square(delta)
    )
    linear = interval_multiply(center_values[1], delta)
    return interval_add(center_values[0], interval_add(linear, quadratic))


def model_cases():
    latitudes = [-90, -66.55, 0, 66.5479280745937, 90]
    clocks = [(0, 0), (-1, 12), (180, -14), (121.47, 8)]
    dates = ['2026-05-18', '2026-06-02', '2026-08-03', '2026-10-02', '2026-12-02']
    hours = [0.125, 6, 9, 12, 14, 18, 23.875]
    cases = []
    for date in dates:
        for latitude in latitudes:
            for longitude, utc_offset in clocks:
                for hour in hours:
                    site = {
                        'latitude': latitude,
                        'longitude': longitude,
                        'utcOffset': utc_offset,
                        'date': date
                    }
                    cases.append({'site': site, 'start': hour, 'end': hour})
    return cases


def model_intervals():
    windows = [
        ('2026-05-18', 8.95, 9.05),
        ('2026-06-02', 13.95, 14.05),
        ('2026-08-03', 10.95, 11.05),
        ('2026-10-02', 5.95, 6.05),
        ('2026-12-02', 1.95, 2.05)
    ]
    sites = [
        {'latitude': 0, 'longitude': 0, 'utcOffset': 0},
        {'latitude': 66.5479280745937, 'longitude': -1, 'utcOffset': 12},
        {'latitude': -66.55, 'longitude': 180, 'utcOffset': -14},
        {'latitude': 31.23, 'longitude': 121.47, 'utcOffset': 8}
    ]
    return [
        {'site': {**site, 'date': date}, 'start': start, 'end': end}
        for date, start, end in windows
        for site in sites
    ]


def trig_intervals():
    return [
        (-42.5, -39.5), (-17.4, -17.2), (-11.1, -10.9), (-8, -7.5),
        (-7.9, -7.7), (-1.8, -1.4), (0, 0), (1.4, 1.8), (7.5, 8),
        (10.9, 11.1), (14, 14.2), (17.2, 17.4), (30, 31), (-31.5, 31.5)
    ]


def stationary_cases():
    latitudes = [-90, -66.55, 0, 66.5479280745937, 90]
    clocks = [(0, 0), (-1, 12), (180, -14), (121.47, 8)]
    dates = ['2026-05-18', '2026-06-02', '2026-08-03', '2026-10-02', '2026-12-02']
    return [
        {
            'site': {
                'latitude': latitude,
                'longitude': longitude,
                'utcOffset': utc_offset,
                'date': date
            }
        }
        for date in dates
        for latitude in latitudes
        for longitude, utc_offset in clocks
    ]


def grazing_cases():
    pivot = 66.5479281745937
    bits = struct.unpack('>Q', struct.pack('>d', pivot))[0]
    return [
        {
            'site': {
                'latitude': struct.unpack('>d', struct.pack('>Q', bits + offset))[0],
                'longitude': -1,
                'utcOffset': 12,
                'date': '2026-06-21'
            },
            'toleranceSeconds': 0.000001,
            'ulpsFromPivot': offset
        }
        for offset in range(-20, 21)
    ]


def verify_root_brackets(expanded_cases, expanded_results, grazing_cases_list, grazing_results):
    study_path = ROOT / 'research/temporal/fixed-interval-isolation-study-v2.json'
    study = json.loads(study_path.read_text(encoding='utf-8'))
    for relative_path, expected_hash in study['sourceHashes'].items():
        actual_hash = hashlib.sha256((ROOT / relative_path).read_bytes()).hexdigest()
        if actual_hash != expected_hash:
            raise AssertionError(f'Study source hash mismatch: {relative_path}')

    endpoint_checks = 0
    refined_root_checks = 0
    expanded_root_count = 0
    grazing_root_count = 0
    grazing_sign_counts = {}
    grazing_noon_direct_sign_counts = {}
    grazing_noon_taylor_sign_counts = {}
    grazing_noon_signs_by_offset = {}
    grazing_taylor_overlap_sign_matches = 0
    bracket_sets = []
    for record in study['records']:
        site = {
            'latitude': record['latitude'],
            'longitude': record['longitude'],
            'utcOffset': record['utcOffset'],
            'date': record['date']
        }
        bracket_sets.append((site, record['roots'], record, False))
    for case, result in zip(expanded_cases, expanded_results):
        if result['status'] != 'isolated' or result['complete'] is not True:
            raise AssertionError(f'Expanded critical-date isolation unresolved: {case} {result}')
        expanded_root_count += len(result['roots'])
        bracket_sets.append((case['site'], result['roots'], case, False))
    for case, result in zip(grazing_cases_list, grazing_results):
        if result['status'] != 'isolated' or result['complete'] is not True:
            raise AssertionError(f'Near-grazing isolation unresolved: {case} {result}')
        grazing_root_count += len(result['roots'])
        bracket_sets.append((case['site'], result['roots'], case, True))

    for site, roots, source_record, is_grazing in bracket_sets:
        for root in roots:
            lower = Decimal.from_float(root['lower'])
            upper = Decimal.from_float(root['upper'])
            lower_derivative = solar_up(site, lower)[1]
            lower_sign = interval_sign(lower_derivative)
            upper_derivative = solar_up(site, upper)[1]
            upper_sign = interval_sign(upper_derivative)
            if lower_sign != root['lowerSign'] or upper_sign != root['upperSign']:
                raise AssertionError(f'Decimal endpoint derivative sign mismatch: {source_record} {root}')
            if lower_sign == 0 or upper_sign == 0 or lower_sign == upper_sign:
                raise AssertionError(f'Decimal root bracket does not strictly change sign: {source_record} {root}')
            endpoint_checks += 2

            refined_lower = lower
            refined_upper = upper
            refined_lower_sign = lower_sign
            for _ in range(40):
                midpoint = (refined_lower + refined_upper) / 2
                midpoint_derivative = solar_up(site, midpoint)[1]
                midpoint_sign = interval_sign(midpoint_derivative)
                if midpoint_sign == 0:
                    break
                if midpoint_sign == refined_lower_sign:
                    refined_lower = midpoint
                    refined_lower_sign = midpoint_sign
                else:
                    refined_upper = midpoint
            if refined_lower < lower or refined_upper > upper:
                raise AssertionError(f'Decimal-refined root escaped its stored bracket: {source_record} {root}')
            refined_hour = (refined_lower + refined_upper) / 2
            curvature = solar_up(site, refined_hour)[2]
            curvature_sign = interval_sign(curvature)
            if curvature_sign != root['curvatureSign']:
                raise AssertionError(f'Decimal root curvature sign mismatch: {source_record} {root}')
            stationary_height = stationary_value_enclosure(site, root['lower'], root['upper'])
            height_sign = interval_sign(stationary_height)
            if is_grazing:
                implementation_bounds = root['taylorBounds']
                implementation_lower = int(implementation_bounds['lower'])
                implementation_upper = int(implementation_bounds['upper'])
                reference_lower = FLOOR.multiply(stationary_height[0], SCALE_DECIMAL)
                reference_upper = CEILING.multiply(stationary_height[1], SCALE_DECIMAL)
                if implementation_lower > reference_upper or implementation_upper < reference_lower:
                    raise AssertionError(
                        f'Independent Taylor stationary-value intervals do not overlap: '
                        f'{source_record} {root} {stationary_height}'
                    )
                if interval_sign((Decimal(implementation_lower), Decimal(implementation_upper))) != height_sign:
                    raise AssertionError(
                        f'Independent Taylor stationary-value signs disagree: '
                        f'{source_record} {root} {stationary_height}'
                    )
                grazing_taylor_overlap_sign_matches += 1
                grazing_sign_counts[height_sign] = grazing_sign_counts.get(height_sign, 0) + 1
                if 12 < root['hour'] < 13:
                    direct_height = solar_up(site, (lower, upper))[0]
                    direct_sign = interval_sign(direct_height)
                    grazing_noon_direct_sign_counts[direct_sign] = \
                        grazing_noon_direct_sign_counts.get(direct_sign, 0) + 1
                    grazing_noon_taylor_sign_counts[height_sign] = \
                        grazing_noon_taylor_sign_counts.get(height_sign, 0) + 1
                    grazing_noon_signs_by_offset[source_record['ulpsFromPivot']] = height_sign
                if height_sign == 0:
                    raise AssertionError(
                        f'Near-grazing stationary height remains unresolved after Taylor enclosure: '
                        f'{source_record} {root} {stationary_height}'
                    )
            refined_root_checks += 1
    return (
        len(study['records']),
        sum(len(record['roots']) for record in study['records']),
        endpoint_checks,
        refined_root_checks,
        expanded_root_count,
        grazing_root_count,
        grazing_sign_counts,
        grazing_noon_direct_sign_counts,
        grazing_noon_taylor_sign_counts,
        grazing_noon_signs_by_offset,
        grazing_taylor_overlap_sign_matches
    )


def verify_polar_transition_study():
    relative_path = 'research/temporal/fixed-interval-polar-transition-study-v2.json'
    study = json.loads((ROOT / relative_path).read_text(encoding='utf-8'))
    for source_path, expected_hash in study['sourceHashes'].items():
        actual_hash = hashlib.sha256((ROOT / source_path).read_bytes()).hexdigest()
        if actual_hash != expected_hash:
            raise AssertionError(f'Polar-transition source hash mismatch: {source_path}')

    labels = set()
    endpoint_checks = 0
    taylor_checks = 0
    for transition in study['transitions']:
        if transition['label'] in labels:
            raise AssertionError(f'Duplicate polar-transition label: {transition["label"]}')
        labels.add(transition['label'])
        lower_bits = struct.unpack('>Q', struct.pack('>d', transition['lower']['magnitude']))[0]
        upper_bits = struct.unpack('>Q', struct.pack('>d', transition['upper']['magnitude']))[0]
        if upper_bits - lower_bits != 1:
            raise AssertionError(f'Polar transition is not one binary64 step: {transition}')
        if transition['lower']['sign'] == transition['upper']['sign']:
            raise AssertionError(f'Polar transition endpoints do not have opposite signs: {transition}')

        for endpoint in (transition['lower'], transition['upper']):
            site = {
                'latitude': endpoint['latitude'],
                'longitude': transition['longitude'],
                'utcOffset': transition['utcOffset'],
                'date': transition['date']
            }
            root = endpoint['root']
            lower_hour = Decimal.from_float(root['lower'])
            upper_hour = Decimal.from_float(root['upper'])
            lower_sign = interval_sign(solar_up(site, lower_hour)[1])
            upper_sign = interval_sign(solar_up(site, upper_hour)[1])
            if lower_sign != root['lowerDerivativeSign'] or upper_sign != root['upperDerivativeSign']:
                raise AssertionError(f'Polar root endpoint derivative sign mismatch: {transition} {endpoint}')
            if lower_sign == 0 or upper_sign == 0 or lower_sign == upper_sign:
                raise AssertionError(f'Polar root bracket is not a strict sign change: {transition} {endpoint}')
            endpoint_checks += 2

            midpoint = (lower_hour + upper_hour) / 2
            curvature_sign = interval_sign(solar_up(site, midpoint)[2])
            if curvature_sign != transition['curvatureSign']:
                raise AssertionError(f'Polar extremum curvature sign mismatch: {transition} {endpoint}')

            reference_height = stationary_value_enclosure(site, root['lower'], root['upper'])
            reference_sign = interval_sign(reference_height)
            implementation_bounds = root['taylorBoundsFixed']
            implementation_lower = int(implementation_bounds['lower'])
            implementation_upper = int(implementation_bounds['upper'])
            reference_lower = FLOOR.multiply(reference_height[0], SCALE_DECIMAL)
            reference_upper = CEILING.multiply(reference_height[1], SCALE_DECIMAL)
            if implementation_lower > reference_upper or implementation_upper < reference_lower:
                raise AssertionError(f'Polar Taylor intervals do not overlap: {transition} {endpoint}')
            if reference_sign != endpoint['sign'] or interval_sign((
                Decimal(implementation_lower), Decimal(implementation_upper)
            )) != reference_sign:
                raise AssertionError(f'Polar Taylor height signs disagree: {transition} {endpoint}')
            taylor_checks += 1

    if study['transitionCount'] != len(study['transitions']) or len(labels) != 4:
        raise AssertionError('Unexpected polar-transition record count.')
    return study['transitionCount'], endpoint_checks, taylor_checks


def main():
    points = model_cases()
    intervals = model_intervals()
    angle_intervals = trig_intervals()
    expanded_cases = stationary_cases()
    grazing_case_list = grazing_cases()
    payload = {
        'model': points + intervals,
        'trig': angle_intervals,
        'stationary': expanded_cases,
        'grazing': grazing_case_list
    }
    javascript = """
import { readFileSync } from 'node:fs';
import { boundModelSunUp, boundModelSunUpTaylor, boundTrigRadians } from './research/temporal/fixed-interval-trig.mjs';
import { isolateIdealModelUpStationaryPoints } from './research/temporal/fixed-interval-isolation.mjs';
const input = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({
  model: input.model.map(({ site, start, end }) => boundModelSunUp(site, start, end)),
  trig: input.trig.map(([start, end]) => boundTrigRadians(start, end)),
  stationary: input.stationary.map(({ site }) => {
    const result = isolateIdealModelUpStationaryPoints(site);
    return { status: result.status, complete: result.complete, roots: result.roots };
  }),
  grazing: input.grazing.map(({ site, toleranceSeconds }) => {
    const result = isolateIdealModelUpStationaryPoints(site, { toleranceSeconds });
    return {
      status: result.status,
      complete: result.complete,
      roots: result.roots.map(root => ({
        ...root,
        taylorBounds: boundModelSunUpTaylor(site, root.lower, root.upper).boundsFixed
      }))
    };
  })
}));
"""
    output = subprocess.run(
        ['node', '--input-type=module', '-e', javascript],
        cwd=ROOT,
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        check=True
    )
    bounds = json.loads(output.stdout)
    model_point_checks = 0
    for case, enclosure in zip(points, bounds['model']):
        values = solar_up(case['site'], case['start'])
        ranges = [
            enclosure['boundsFixed'],
            enclosure['upDerivative'],
            enclosure['upSecondDerivative']
        ]
        for label, value, interval in zip(('F', "F'", "F''"), values, ranges):
            assert_contains(interval, value, f'{label} at {case}')
            model_point_checks += 1

    model_interval_checks = 0
    offset_samples = [Decimal(index) / Decimal(16) for index in range(17)]
    for case, enclosure in zip(intervals, bounds['model'][len(points):]):
        start = Decimal.from_float(case['start'])
        end = Decimal.from_float(case['end'])
        ranges = [
            enclosure['boundsFixed'],
            enclosure['upDerivative'],
            enclosure['upSecondDerivative']
        ]
        for fraction in offset_samples:
            hour = start + (end - start) * fraction
            values = solar_up(case['site'], hour)
            for label, value, interval in zip(('F', "F'", "F''"), values, ranges):
                assert_contains(interval, value, f'{label} at {case} sample={fraction}')
                model_interval_checks += 1

    trig_point_checks = 0
    critical_extrema_checks = 0
    trig_sample_fractions = [Decimal(index) / Decimal(32) for index in range(33)]
    for (start_value, end_value), enclosure in zip(angle_intervals, bounds['trig']):
        start = Decimal.from_float(start_value)
        end = Decimal.from_float(end_value)
        sine_range = enclosure['sineFixed']
        cosine_range = enclosure['cosineFixed']
        samples = [start + (end - start) * fraction for fraction in trig_sample_fractions]
        for angle in samples:
            sine, cosine = sine_cosine(exact_interval(angle))
            assert_contains(sine_range, sine, f'sin({angle}) in [{start_value}, {end_value}]')
            assert_contains(cosine_range, cosine, f'cos({angle}) in [{start_value}, {end_value}]')
            trig_point_checks += 2
        for index in range(-20, 21):
            sine_critical_points = (
                interval_add(interval_divide_positive(PI, 2), interval_scale(TWO_PI, index)),
                interval_add(interval_divide_positive(interval_scale(PI, 3), 2),
                    interval_scale(TWO_PI, index))
            )
            for critical_index, critical in enumerate(sine_critical_points):
                if critical[0] <= end and critical[1] >= start:
                    sine_value = exact_interval(1 if critical_index == 0 else -1)
                    assert_contains(sine_range, sine_value, f'sin critical point {critical}')
                    assert_contains(cosine_range, exact_interval(0), f'cos at sine critical point {critical}')
                    critical_extrema_checks += 2
            cosine_critical_points = (
                interval_scale(TWO_PI, index),
                interval_add(PI, interval_scale(TWO_PI, index))
            )
            for critical_index, critical in enumerate(cosine_critical_points):
                if critical[0] <= end and critical[1] >= start:
                    assert_contains(sine_range, exact_interval(0), f'sin at cosine critical point {critical}')
                    cosine_value = exact_interval(1 if critical_index == 0 else -1)
                    assert_contains(cosine_range, cosine_value, f'cos critical point {critical}')
                    critical_extrema_checks += 2

    study_records, stationary_roots, root_endpoint_checks, refined_root_checks, expanded_roots, \
        grazing_roots, grazing_sign_counts, grazing_noon_direct_sign_counts, \
        grazing_noon_taylor_sign_counts, grazing_noon_signs_by_offset, \
        grazing_taylor_overlap_sign_matches = verify_root_brackets(
            expanded_cases, bounds['stationary'], grazing_case_list, bounds['grazing']
        )
    polar_transitions, polar_endpoint_checks, polar_taylor_checks = verify_polar_transition_study()
    grazing_offsets = sorted(grazing_noon_signs_by_offset)
    grazing_sign_transitions = [
        [offset, offset + 1, grazing_noon_signs_by_offset[offset], grazing_noon_signs_by_offset[offset + 1]]
        for offset in grazing_offsets
        if offset + 1 in grazing_noon_signs_by_offset
        and grazing_noon_signs_by_offset[offset] != grazing_noon_signs_by_offset[offset + 1]
    ]
    if grazing_noon_direct_sign_counts != {0: 41}:
        raise AssertionError(f'Expected all 41 direct near-grazing interval bounds to remain undecided: {grazing_noon_direct_sign_counts}')
    if grazing_noon_taylor_sign_counts != {-1: 21, 1: 20}:
        raise AssertionError(f'Unexpected Taylor-classified near-grazing signs: {grazing_noon_taylor_sign_counts}')
    if grazing_sign_transitions != [[0, 1, -1, 1]]:
        raise AssertionError(f'Expected one adjacent-binary64 grazing transition: {grazing_sign_transitions}')
    if grazing_taylor_overlap_sign_matches != 82:
        raise AssertionError(
            f'Expected two overlapping, sign-matching Taylor intervals per grazing case, '
            f'got {grazing_taylor_overlap_sign_matches}'
        )
    print(json.dumps({
        'referenceCheck': 'Python Decimal directed intervals, Machin pi alternating bounds, Taylor alternating remainder',
        'precisionDigits': PRECISION,
        'piSeriesTermsPerArctangent': ARCTANGENT_TERMS,
        'trigTaylorTerms': TAYLOR_TERMS,
        'trigReductionDomainRadians': [-3.2, 3.2],
        'pointEnclosure': 'Directed Decimal operations with exact binary64 inputs and alternating-series remainder bounds; argument intervals outside the reduction domain conservatively return [-1,1].',
        'modelPointCases': len(points),
        'modelPointComponentChecks': model_point_checks,
        'modelIntervalCases': len(intervals),
        'modelIntervalComponentSamples': model_interval_checks,
        'trigIntervals': len(angle_intervals),
        'trigPointChecks': trig_point_checks,
        'criticalExtremaChecks': critical_extrema_checks,
        'sourceHashedStudyRecordsV2': study_records,
        'stationaryRoots': stationary_roots,
        'rootBracketEndpointChecks': root_endpoint_checks,
        'decimalRefinedRootChecks': refined_root_checks,
        'expandedCriticalDateCases': len(expanded_cases),
        'expandedCriticalDateRoots': expanded_roots,
        'nearGrazingCases': len(grazing_case_list),
        'nearGrazingStationaryRoots': grazing_roots,
        'nearGrazingStationaryHeightSigns': grazing_sign_counts,
        'nearGrazingNoonDirectIntervalSigns': grazing_noon_direct_sign_counts,
        'nearGrazingNoonTaylorSigns': grazing_noon_taylor_sign_counts,
        'nearGrazingNoonSignTransitions': grazing_sign_transitions,
        'nearGrazingTaylorIntervalOverlapAndSignChecks': grazing_taylor_overlap_sign_matches,
        'polarTransitionConfigurations': polar_transitions,
        'polarRootEndpointChecks': polar_endpoint_checks,
        'polarTaylorOverlapAndSignChecks': polar_taylor_checks,
        'assuranceLimit': 'Outward point and Taylor stationary-value enclosures are rigorous under Decimal contexts, alternating-series bounds and the isolator bracket assumptions; sampled checks do not prove every point outside checked intervals.',
        'result': 'passed; no files written'
    }, indent=2))


if __name__ == '__main__':
    main()
