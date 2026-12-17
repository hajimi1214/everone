import datetime
import hashlib
import json
import subprocess
from decimal import Decimal, ROUND_HALF_EVEN, getcontext
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCALE = 1 << 192
SCALE_DECIMAL = Decimal(SCALE)
ORACLE_MARGIN = Decimal('1e-40')
getcontext().prec = 180


def chudnovsky_pi():
    multiplier = 1
    linear = 13_591_409
    power = 1
    coefficient = 6
    total = Decimal(linear)
    for index in range(1, 15):
        multiplier = multiplier * (coefficient ** 3 - 16 * coefficient) // index ** 3
        linear += 545_140_134
        power *= -262_537_412_640_768_000
        total += Decimal(multiplier * linear) / Decimal(power)
        coefficient += 12
    return Decimal(426_880) * Decimal(10_005).sqrt() / total


PI = chudnovsky_pi()
TWO_PI = PI * 2


def sine_cosine(value):
    turns = (value / TWO_PI).to_integral_value(rounding=ROUND_HALF_EVEN)
    reduced = value - turns * TWO_PI
    square = reduced * reduced
    sine_term = reduced
    cosine_term = Decimal(1)
    sine = Decimal(0)
    cosine = Decimal(0)
    for index in range(100):
        sine += sine_term
        cosine += cosine_term
        sine_term = -sine_term * square / Decimal((2 * index + 2) * (2 * index + 3))
        cosine_term = -cosine_term * square / Decimal((2 * index + 1) * (2 * index + 2))
    return sine, cosine


def exact_number(value):
    return Decimal.from_float(value) if isinstance(value, float) else Decimal(value)


def solar_up(site, hour):
    latitude = exact_number(site['latitude']) * PI / Decimal(180)
    longitude = exact_number(site['longitude'])
    utc_offset = exact_number(site['utcOffset'])
    local_hour = exact_number(hour)
    ordinal = datetime.date.fromisoformat(site['date']).timetuple().tm_yday
    gamma = TWO_PI / Decimal(365) * (Decimal(ordinal - 1) + (local_hour - 12) / 24)
    sin_gamma, cos_gamma = sine_cosine(gamma)
    sin_two_gamma, cos_two_gamma = sine_cosine(gamma * 2)
    sin_three_gamma, cos_three_gamma = sine_cosine(gamma * 3)

    equation = Decimal('0.000075') + Decimal('0.001868') * cos_gamma \
        - Decimal('0.032077') * sin_gamma - Decimal('0.014615') * cos_two_gamma \
        - Decimal('0.040849') * sin_two_gamma
    equation_minutes = Decimal('229.18') * equation
    equation_gamma_derivative = Decimal('229.18') * (
        -Decimal('0.001868') * sin_gamma - Decimal('0.032077') * cos_gamma
        + Decimal('0.029230') * sin_two_gamma - Decimal('0.081698') * cos_two_gamma
    )
    equation_gamma_second = Decimal('229.18') * (
        -Decimal('0.001868') * cos_gamma + Decimal('0.032077') * sin_gamma
        + Decimal('0.058460') * cos_two_gamma + Decimal('0.163396') * sin_two_gamma
    )
    declination = Decimal('0.006918') - Decimal('0.399912') * cos_gamma \
        + Decimal('0.070257') * sin_gamma - Decimal('0.006758') * cos_two_gamma \
        + Decimal('0.000907') * sin_two_gamma - Decimal('0.002697') * cos_three_gamma \
        + Decimal('0.00148') * sin_three_gamma
    declination_gamma_derivative = (
        Decimal('0.399912') * sin_gamma + Decimal('0.070257') * cos_gamma
        + Decimal('0.013516') * sin_two_gamma + Decimal('0.001814') * cos_two_gamma
        + Decimal('0.008091') * sin_three_gamma + Decimal('0.004440') * cos_three_gamma
    )
    declination_gamma_second = (
        Decimal('0.399912') * cos_gamma - Decimal('0.070257') * sin_gamma
        + Decimal('0.027032') * cos_two_gamma - Decimal('0.003628') * sin_two_gamma
        + Decimal('0.024273') * cos_three_gamma - Decimal('0.013320') * sin_three_gamma
    )
    gamma_rate = TWO_PI / Decimal(365 * 24)
    declination_rate = declination_gamma_derivative * gamma_rate
    declination_acceleration = declination_gamma_second * gamma_rate * gamma_rate
    sin_latitude, cos_latitude = sine_cosine(latitude)
    sin_declination, cos_declination = sine_cosine(declination)
    civil_minutes = local_hour * 60 + equation_minutes + longitude * 4 - utc_offset * 60
    hour_angle = PI * civil_minutes / 720 - PI
    hour_angle_rate = PI / 720 * (60 + equation_gamma_derivative * gamma_rate)
    hour_angle_acceleration = PI / 720 * equation_gamma_second * gamma_rate * gamma_rate
    sin_hour_angle, cos_hour_angle = sine_cosine(hour_angle)

    up = sin_latitude * sin_declination + cos_latitude * cos_declination * cos_hour_angle
    projection = sin_latitude * cos_declination \
        - cos_latitude * sin_declination * cos_hour_angle
    first = declination_rate * projection \
        - cos_latitude * cos_declination * sin_hour_angle * hour_angle_rate
    second = projection * declination_acceleration \
        - cos_latitude * cos_declination * sin_hour_angle * hour_angle_acceleration \
        - up * declination_rate * declination_rate \
        + 2 * cos_latitude * sin_declination * sin_hour_angle \
        * declination_rate * hour_angle_rate \
        - cos_latitude * cos_declination * cos_hour_angle \
        * hour_angle_rate * hour_angle_rate
    return up, first, second


def assert_contains(bounds, value, label):
    scaled = value * SCALE_DECIMAL
    lower = Decimal(int(bounds['lower'])) - ORACLE_MARGIN
    upper = Decimal(int(bounds['upper'])) + ORACLE_MARGIN
    if scaled < lower or scaled > upper:
        raise AssertionError(
            f'{label}: oracle fixed={scaled}; enclosure=[{bounds["lower"]}, {bounds["upper"]}]'
        )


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


def verify_root_brackets(expanded_cases, expanded_results):
    study_path = ROOT / 'research/temporal/fixed-interval-isolation-study-v1.json'
    study = json.loads(study_path.read_text(encoding='utf-8'))
    for relative_path, expected_hash in study['sourceHashes'].items():
        actual_hash = hashlib.sha256((ROOT / relative_path).read_bytes()).hexdigest()
        if actual_hash != expected_hash:
            raise AssertionError(f'Study source hash mismatch: {relative_path}')

    endpoint_checks = 0
    refined_root_checks = 0
    expanded_root_count = 0
    bracket_sets = []
    for record in study['records']:
        site = {
            'latitude': record['latitude'],
            'longitude': record['longitude'],
            'utcOffset': record['utcOffset'],
            'date': record['date']
        }
        bracket_sets.append((site, record['roots']))
    for case, result in zip(expanded_cases, expanded_results):
        if result['status'] != 'isolated' or result['complete'] is not True:
            raise AssertionError(f'Expanded critical-date isolation unresolved: {case} {result}')
        expanded_root_count += len(result['roots'])
        bracket_sets.append((case['site'], result['roots']))

    for site, roots in bracket_sets:
        for root in roots:
            lower = Decimal.from_float(root['lower'])
            upper = Decimal.from_float(root['upper'])
            lower_derivative = solar_up(site, lower)[1]
            lower_sign = 1 if lower_derivative > 0 else -1 if lower_derivative < 0 else 0
            upper_derivative = solar_up(site, upper)[1]
            upper_sign = 1 if upper_derivative > 0 else -1 if upper_derivative < 0 else 0
            if lower_sign != root['lowerSign'] or upper_sign != root['upperSign']:
                raise AssertionError(f'Decimal endpoint derivative sign mismatch: {record} {root}')
            if lower_sign == 0 or upper_sign == 0 or lower_sign == upper_sign:
                raise AssertionError(f'Decimal root bracket does not strictly change sign: {record} {root}')
            endpoint_checks += 2

            refined_lower = lower
            refined_upper = upper
            refined_lower_sign = lower_sign
            for _ in range(40):
                midpoint = (refined_lower + refined_upper) / 2
                midpoint_derivative = solar_up(site, midpoint)[1]
                midpoint_sign = 1 if midpoint_derivative > 0 else -1 if midpoint_derivative < 0 else 0
                if midpoint_sign == 0:
                    refined_lower = midpoint
                    refined_upper = midpoint
                    break
                if midpoint_sign == refined_lower_sign:
                    refined_lower = midpoint
                    refined_lower_sign = midpoint_sign
                else:
                    refined_upper = midpoint
            if refined_lower < lower or refined_upper > upper:
                raise AssertionError(f'Decimal-refined root escaped its stored bracket: {record} {root}')
            refined_hour = (refined_lower + refined_upper) / 2
            curvature = solar_up(site, refined_hour)[2]
            curvature_sign = 1 if curvature > 0 else -1 if curvature < 0 else 0
            if curvature_sign != root['curvatureSign']:
                raise AssertionError(f'Decimal root curvature sign mismatch: {record} {root}')
            refined_root_checks += 1
    return (
        len(study['records']),
        sum(len(record['roots']) for record in study['records']),
        endpoint_checks,
        refined_root_checks,
        expanded_root_count
    )


def main():
    points = model_cases()
    intervals = model_intervals()
    angle_intervals = trig_intervals()
    expanded_cases = stationary_cases()
    payload = {'model': points + intervals, 'trig': angle_intervals, 'stationary': expanded_cases}
    javascript = """
import { readFileSync } from 'node:fs';
import { boundModelSunUp, boundTrigRadians } from './research/temporal/fixed-interval-trig.mjs';
import { isolateIdealModelUpStationaryPoints } from './research/temporal/fixed-interval-isolation.mjs';
const input = JSON.parse(readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({
  model: input.model.map(({ site, start, end }) => boundModelSunUp(site, start, end)),
  trig: input.trig.map(([start, end]) => boundTrigRadians(start, end)),
  stationary: input.stationary.map(({ site }) => {
    const result = isolateIdealModelUpStationaryPoints(site);
    return { status: result.status, complete: result.complete, roots: result.roots };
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
            sine, cosine = sine_cosine(angle)
            assert_contains(sine_range, sine, f'sin({angle}) in [{start_value}, {end_value}]')
            assert_contains(cosine_range, cosine, f'cos({angle}) in [{start_value}, {end_value}]')
            trig_point_checks += 2
        for index in range(-20, 21):
            for critical in (PI / 2 + index * TWO_PI, Decimal(3) * PI / 2 + index * TWO_PI):
                if start <= critical <= end:
                    sine, cosine = sine_cosine(critical)
                    assert_contains(sine_range, sine, f'sin critical point {critical}')
                    assert_contains(cosine_range, cosine, f'cos at sine critical point {critical}')
                    critical_extrema_checks += 2
            for critical in (index * TWO_PI, PI + index * TWO_PI):
                if start <= critical <= end:
                    sine, cosine = sine_cosine(critical)
                    assert_contains(sine_range, sine, f'sin at cosine critical point {critical}')
                    assert_contains(cosine_range, cosine, f'cos critical point {critical}')
                    critical_extrema_checks += 2

    study_records, stationary_roots, root_endpoint_checks, refined_root_checks, expanded_roots = \
        verify_root_brackets(expanded_cases, bounds['stationary'])
    print(json.dumps({
        'referenceCheck': 'Python Decimal, Chudnovsky pi, 100-term Taylor sine/cosine',
        'precisionDigits': getcontext().prec,
        'modelPointCases': len(points),
        'modelPointComponentChecks': model_point_checks,
        'modelIntervalCases': len(intervals),
        'modelIntervalComponentSamples': model_interval_checks,
        'trigIntervals': len(angle_intervals),
        'trigPointChecks': trig_point_checks,
        'criticalExtremaChecks': critical_extrema_checks,
        'sourceHashedStudyRecords': study_records,
        'stationaryRoots': stationary_roots,
        'rootBracketEndpointChecks': root_endpoint_checks,
        'decimalRefinedRootChecks': refined_root_checks,
        'expandedCriticalDateCases': len(expanded_cases),
        'expandedCriticalDateRoots': expanded_roots,
        'assuranceLimit': 'High-precision point checks only; not a certified enclosure or continuous proof.',
        'result': 'passed; no files written'
    }, indent=2))


if __name__ == '__main__':
    main()
