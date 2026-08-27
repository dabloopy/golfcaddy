"""Property-based tests for the physics/ballistics math (Python side), mirroring
packages/scoring/test/physics.test.ts against docs/architecture/API_SPEC.md section 2 and the
actual ml/src/caddybot_ml/ballistics.py implementation.

Per CLAUDE.md: "pytest + hypothesis for the Python math — property tests are specifically there
to catch the yards-vs-metres unit bug and non-monotone physics (∂carry/∂headwind <= 0 must always
hold)."

Calling convention (per the real ballistics.py, confirmed by reading it directly -- Python uses
positional args and tuple/dataclass returns, NOT the dict-in/dict-out shape API_SPEC.md documents
for the TypeScript side; that's a legitimate per-language convention difference, not a parity
issue, since golden-file parity is about output VALUES, not call shape):
  - wind_components_from_relative(speed_mps, alpha_deg) -> (head_mps, cross_mps) tuple.
    alpha=0 is pure HEADWIND, alpha=180 is pure TAILWIND.
  - decompose_wind(wind_from_deg, shot_bearing_deg, speed_mps) -> same tuple shape.
  - elevation_adjustment_yd(elevation_change_yd, club_class) -> float, yards.
  - altitude_carry_gain_pct(altitude_ft) -> float, in PERCENT units (e.g. 6.02 means 6.02%, not
    0.0602) -- confirmed empirically: altitude_carry_gain_pct(5280) == 6.02.
  - temperature_carry_gain_pct(temp_c) -> float, PERCENT units, relative to a 70F reference.
  - plays_like_yardage(distance_to_pin_yd, elevation_change_yd, wind_speed_mps, wind_alpha_deg,
    temp_c, altitude_ft, pressure_hpa, humidity_pct) -> (plays_like_yd, PlaysLikeBreakdown), where
    PlaysLikeBreakdown is a dataclass with snake_case fields (wind_delta_yd, etc.).
"""

from __future__ import annotations

import math

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

MPH_TO_MPS = 0.44704


def mph(v: float) -> float:
    return v * MPH_TO_MPS


NO_FIXTURE_RESET = settings(max_examples=150, suppress_health_check=[HealthCheck.function_scoped_fixture])

# -------------------------------------------------------------------------------------------
# Wind decomposition
# -------------------------------------------------------------------------------------------


@given(
    speed=st.floats(min_value=0, max_value=30, allow_nan=False),
    alpha=st.floats(min_value=0, max_value=359.999, allow_nan=False),
)
@NO_FIXTURE_RESET
def test_wind_components_magnitude_never_exceeds_speed(wind_components_from_relative_fn, speed, alpha):
    # head^2 + cross^2 == speed^2 -- a rotation of the wind vector. A yards-vs-metres or
    # mph-vs-mps unit bug tends to show up here as a magnitude off by a fixed multiplier (~1.09x,
    # ~1.15x, ~2.237x) rather than exactly matching speed.
    head, cross = wind_components_from_relative_fn(speed, alpha)
    assert abs(head) <= speed + 1e-6
    assert abs(cross) <= speed + 1e-6
    assert math.isclose(math.hypot(head, cross), speed, abs_tol=1e-6)


@given(
    speed=st.floats(min_value=0, max_value=30, allow_nan=False),
    alpha=st.floats(min_value=0, max_value=359.999, allow_nan=False),
)
@NO_FIXTURE_RESET
def test_wind_head_sign_matches_alpha_hemisphere(wind_components_from_relative_fn, speed, alpha):
    head, _cross = wind_components_from_relative_fn(speed, alpha)
    if alpha < 90 or alpha > 270:
        assert head >= -1e-6
    elif 90 < alpha < 270:
        assert head <= 1e-6


def test_wind_decomposition_invariant_under_360_wrap(decompose_wind_fn):
    for k in (-2, -1, 0, 1, 2):
        base_head, _ = decompose_wind_fn(40, 10, 7)
        wrapped_head, _ = decompose_wind_fn(40 + 360 * k, 10, 7)
        assert math.isclose(base_head, wrapped_head, abs_tol=1e-6)


# -------------------------------------------------------------------------------------------
# Monotonicity: d(carry)/d(headwind) <= 0, via wind_delta_yd (the per-club raw carry effect --
# NOT plays_like_yardage's sign-flipped display delta).
# -------------------------------------------------------------------------------------------


def _carry_wind_delta(physics_module, base_carry_yd: float, speed_mps: float, alpha_deg: float) -> float:
    head, cross = physics_module.wind_components_from_relative(speed_mps, alpha_deg)
    return physics_module.wind_delta_yd(base_carry_yd, "iron_7", head, cross)


@given(
    base_carry=st.floats(min_value=80, max_value=320, allow_nan=False),
    w1=st.floats(min_value=0.01, max_value=18, allow_nan=False),
    w2=st.floats(min_value=0.01, max_value=18, allow_nan=False),
)
@NO_FIXTURE_RESET
def test_headwind_carry_delta_monotone_nonincreasing_in_speed(physics_module, base_carry, w1, w2):
    """As headwind speed increases, the club's own carry (base_carry + delta) must not increase --
    i.e. d(carry)/d(headwind) <= 0, the exact property CLAUDE.md calls out for hypothesis."""
    lo, hi = sorted([w1, w2])
    delta_lo = _carry_wind_delta(physics_module, base_carry, lo, 0)
    delta_hi = _carry_wind_delta(physics_module, base_carry, hi, 0)
    assert delta_hi <= delta_lo + 1e-6, (
        f"carry delta increased as headwind increased: {lo}mps -> {delta_lo}, {hi}mps -> {delta_hi}. "
        "Violates d(carry)/d(headwind) <= 0."
    )


@given(
    base_carry=st.floats(min_value=80, max_value=320, allow_nan=False),
    w1=st.floats(min_value=0.01, max_value=18, allow_nan=False),
    w2=st.floats(min_value=0.01, max_value=18, allow_nan=False),
)
@NO_FIXTURE_RESET
def test_tailwind_carry_delta_monotone_nondecreasing_in_speed(physics_module, base_carry, w1, w2):
    lo, hi = sorted([w1, w2])
    delta_lo = _carry_wind_delta(physics_module, base_carry, lo, 180)
    delta_hi = _carry_wind_delta(physics_module, base_carry, hi, 180)
    assert delta_hi >= delta_lo - 1e-6


# -------------------------------------------------------------------------------------------
# Head/tail asymmetry + CLAUDE.md's exact worked reference (7-iron, 166 yd calm).
# -------------------------------------------------------------------------------------------


@given(speed_mph=st.floats(min_value=1, max_value=30, allow_nan=False))
@NO_FIXTURE_RESET
def test_headwind_hurts_more_than_tailwind_helps(physics_module, speed_mph):
    speed_mps = mph(speed_mph)
    head_delta = _carry_wind_delta(physics_module, 166, speed_mps, 0)
    tail_delta = _carry_wind_delta(physics_module, 166, speed_mps, 180)
    assert head_delta < 0, f"headwind at {speed_mph}mph did not reduce carry"
    assert tail_delta > 0, f"tailwind at {speed_mph}mph did not increase carry"
    assert abs(head_delta) > tail_delta, (
        f"at {speed_mph}mph, |headwind delta| ({abs(head_delta)}) should exceed tailwind delta "
        f"({tail_delta}) -- CLAUDE.md: headwind hurts ~2x as much as tailwind helps."
    )


def test_reference_case_10mph(physics_module):
    tail = _carry_wind_delta(physics_module, 166, mph(10), 180)
    head = _carry_wind_delta(physics_module, 166, mph(10), 0)
    assert tail == pytest.approx(13, abs=1.5)
    assert head == pytest.approx(-17, abs=1.5)


def test_reference_case_30mph(physics_module):
    tail = _carry_wind_delta(physics_module, 166, mph(30), 180)
    head = _carry_wind_delta(physics_module, 166, mph(30), 0)
    assert tail == pytest.approx(25, abs=5)
    assert head == pytest.approx(-64, abs=5)


# -------------------------------------------------------------------------------------------
# Altitude: ~1.2%/1000ft (percent units, e.g. 1.2 means 1.2%), NOT the ~2.3x-too-aggressive
# 1:1 density-deficit bug.
# -------------------------------------------------------------------------------------------


@given(altitude_ft=st.floats(min_value=500, max_value=10000, allow_nan=False))
@NO_FIXTURE_RESET
def test_altitude_gain_pct_bounded_below_density_deficit_bug(altitude_carry_gain_pct_fn, altitude_ft):
    pct = altitude_carry_gain_pct_fn(altitude_ft)  # percent units
    pct_per_1000ft = pct / (altitude_ft / 1000)
    assert 0.0 <= pct_per_1000ft < 2.0, (
        f"at {altitude_ft}ft, altitudeCarryGainPct implies {pct_per_1000ft:.2f}%/1000ft -- expected "
        "roughly ~1.2%/1000ft. A value near 2.5%+/1000ft indicates the 1:1 density-deficit bug."
    )


def test_denver_altitude_gain_is_roughly_six_percent_not_twelve(altitude_carry_gain_pct_fn):
    pct = altitude_carry_gain_pct_fn(5280)  # percent units
    assert 3.0 < pct < 9.0, (
        f"Denver (5280ft) altitudeCarryGainPct is {pct:.1f}%, expected ~6%. A value near 10-14% "
        "indicates the 1:1 density-deficit bug."
    )


@given(a1=st.floats(min_value=0, max_value=9000, allow_nan=False), a2=st.floats(min_value=0, max_value=9000, allow_nan=False))
@NO_FIXTURE_RESET
def test_altitude_gain_monotone_increasing(altitude_carry_gain_pct_fn, a1, a2):
    lo, hi = sorted([a1, a2])
    assert altitude_carry_gain_pct_fn(hi) >= altitude_carry_gain_pct_fn(lo) - 1e-9


# -------------------------------------------------------------------------------------------
# Temperature: ~1%/10F, monotone in temperature.
# -------------------------------------------------------------------------------------------


@given(t1=st.floats(min_value=-10, max_value=45, allow_nan=False), t2=st.floats(min_value=-10, max_value=45, allow_nan=False))
@NO_FIXTURE_RESET
def test_temperature_gain_monotone_increasing(temperature_carry_gain_pct_fn, t1, t2):
    lo, hi = sorted([t1, t2])
    assert temperature_carry_gain_pct_fn(hi) >= temperature_carry_gain_pct_fn(lo) - 1e-9


def test_temperature_sensitivity_matches_claude_md(temperature_carry_gain_pct_fn):
    delta = temperature_carry_gain_pct_fn(10 + 50 / 1.8) - temperature_carry_gain_pct_fn(10)  # +50F
    assert 4.0 < delta < 6.0  # ~5% expected (50F / 10F * 1%)


# -------------------------------------------------------------------------------------------
# Humidity: under 1 yard across the full range (folded into the single air-density term, never
# surfaced separately per CLAUDE.md).
# -------------------------------------------------------------------------------------------


@given(distance_yd=st.floats(min_value=80, max_value=320, allow_nan=False))
@NO_FIXTURE_RESET
def test_humidity_effect_under_one_yard(plays_like_fn, distance_yd):
    dry_yd, _ = plays_like_fn(distance_yd, 0, None, None, 15, 0, 1013, 0)
    humid_yd, _ = plays_like_fn(distance_yd, 0, None, None, 15, 0, 1013, 100)
    assert abs(dry_yd - humid_yd) < 1.0


# -------------------------------------------------------------------------------------------
# Elevation: club-dependent, driver gains more per yard than a wedge.
# -------------------------------------------------------------------------------------------


def test_driver_elevation_coefficient_exceeds_wedge(elevation_adjustment_yd_fn):
    driver_delta = elevation_adjustment_yd_fn(20, "driver")
    wedge_delta = elevation_adjustment_yd_fn(20, "wedge_sw")
    assert driver_delta > wedge_delta


def test_elevation_reference_coefficients(elevation_adjustment_yd_fn):
    assert elevation_adjustment_yd_fn(10, "driver") / 10 == pytest.approx(1.28, abs=0.1)
    assert elevation_adjustment_yd_fn(10, "iron_7") / 10 == pytest.approx(0.90, abs=0.1)
    assert elevation_adjustment_yd_fn(10, "wedge_sw") / 10 == pytest.approx(0.75, abs=0.08)


@given(elevation_yd=st.floats(min_value=-40, max_value=40, allow_nan=False))
@NO_FIXTURE_RESET
def test_elevation_adjustment_sign_matches_direction(elevation_adjustment_yd_fn, elevation_yd):
    delta = elevation_adjustment_yd_fn(elevation_yd, "iron_7")
    if elevation_yd > 0:
        assert delta > 0
    elif elevation_yd < 0:
        assert delta < 0
