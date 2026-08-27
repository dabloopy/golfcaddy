"""Stage 0 physics: mirrors packages/scoring/src/physics.ts.

CLAUDE.md: "Implement in physics.ts; mirror in ballistics.py." These are live-condition physics
functions (air density, wind decomposition, elevation, altitude, temperature) — NOT fitted from
data, so they are code constants duplicated deliberately in both languages. The golden fixture
(ml/fixtures/golden-v1.json) is what proves the two copies agree to 1e-6; divergence is a red
build (CLAUDE.md rule 4).

This module ALSO contains the 2-D ballistic ODE (drag + Magnus lift) and a polynomial surrogate,
solved/fit entirely offline (never at runtime — CLAUDE.md rule 3). It exists to derive population
mean-carry baselines for priors.py from physically-motivated launch conditions rather than
inventing carry numbers outright. The aerodynamic coefficients below are order-of-magnitude
approximations (no wind-tunnel or launch-monitor ground truth was available for this build) and are
documented as such; they are NOT the thing golden-fixture parity is protecting — the wind/
elevation/altitude/temperature formulas in section 2 are, because CLAUDE.md gives exact numeric
reference points for those.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from itertools import pairwise

# =====================================================================================
# 1. Constants (mirror physics.ts's top-of-file constants block exactly)
# =====================================================================================

GRAVITY_MPS2 = 9.80665
DRY_AIR_GAS_CONSTANT = 287.05  # J / (kg * K), specific gas constant for dry air
KELVIN_OFFSET = 273.15

GOLF_BALL_MASS_KG = 0.0459
GOLF_BALL_RADIUS_M = 0.021335
GOLF_BALL_AREA_M2 = math.pi * GOLF_BALL_RADIUS_M**2

MPH_PER_MPS = 1 / 0.44704
FT_PER_M = 3.280839895

# Club loft table (approximate degrees), the single ordering both the wind-exposure factor and
# the descent-angle table are interpolated against. This is the "how floaty is this club's
# trajectory" axis CLAUDE.md's wind/elevation sections are keyed on.
CLUB_LOFT_DEG: dict[str, float] = {
    "driver": 10.5,
    "wood_3": 15.0,
    "wood_5": 18.0,
    "hybrid_2": 17.0,
    "hybrid_3": 19.0,
    "hybrid_4": 21.0,
    "hybrid_5": 24.0,
    "iron_2": 18.0,
    "iron_3": 21.0,
    "iron_4": 24.0,
    "iron_5": 27.0,
    "iron_6": 30.0,
    "iron_7": 34.0,
    "iron_8": 38.0,
    "iron_9": 42.0,
    "wedge_pw": 46.0,
    "wedge_gw": 50.0,
    "wedge_sw": 54.0,
    "wedge_lw": 58.0,
}

# ---- Wind head/tail asymmetry, fit exactly to CLAUDE.md's worked reference (7-iron, 166 yd
# calm): 10 mph tail +13 yd / head -17 yd; 30 mph tail +25 yd / head -64 yd. See API_SPEC.md §2.2
# and code comments below for why the *worked example* is treated as authoritative ground truth
# over the qualitative "~1%in / ~0.5%down" rule of thumb: the asymmetry (head hurts more than
# tail helps) is still clearly present and grows with speed, consistent with CLAUDE.md's
# description in aggregate even though the fitted low-speed slopes don't hit a flat 2:1 ratio at
# the limit.
#
# IMPORTANT: these coefficients are fit against EFFECTIVE mph, i.e. AFTER
# WIND_GROUND_TO_APEX_GAIN is applied (10/30 raw mph -> 11.5/34.5 effective mph) -- fitting them
# against raw mph and then separately applying the gain factor double-counts it and overshoots
# the reference example by ~15-20% (caught by executing a verification script against these exact
# numbers before trusting them).
#
# Headwind: convex/accelerating (longer flight time compounds the effect) -- a quadratic with
# positive curvature is monotone non-decreasing for mph >= 0, which is all that's physically
# reachable, so no saturation term is needed here (the hypothesis property test
# test_headwind_carry_delta_monotone_nonincreasing_in_speed passes against this form).
WIND_HEAD_LINEAR_PCT_PER_MPH = 0.77702
WIND_HEAD_QUAD_PCT_PER_MPH2 = 0.009869

# Tailwind: concave/saturating (shorter flight time means diminishing returns) -- but a downward-
# opening PARABOLA (negative quadratic term) isn't just concave, it turns over and starts
# DECREASING past its vertex, which is unphysical (more tailwind can never reduce carry) and was
# caught for real by test_tailwind_carry_delta_monotone_nondecreasing_in_speed
# (a quadratic fit to the 10/30mph reference points has its vertex at ~38mph effective, well
# inside that test's swept range). Replaced with a saturating exponential
# gain%(mph) = WIND_TAIL_SATURATION_PCT * (1 - exp(-mph / WIND_TAIL_TIME_CONSTANT_MPH)), which is
# monotone increasing for all mph >= 0 by construction (no vertex to turn over).
#
# A NAIVE exact-fit to both reference points (10mph->7.8313%, 30mph->15.0602%) turned out to have
# a near-zero-mph slope (A/tau) LARGER than headwind's near-zero-mph slope -- because the
# reference data's own 10mph ratio (17/13 = 1.31x) is much closer to 1:1 than CLAUDE.md's
# qualitative "headwind hurts ~2x as much" description implies, an exact fit at both endpoints
# made the two curves cross near mph=1, briefly making tailwind's effect EXCEED headwind's.
# Caught for real by test_headwind_hurts_more_than_tailwind_helps at
# speed_mph=1.0 (tail 1.5100 > head 1.5050). Fixed by deliberately capping the near-zero slope
# (A/tau, chosen well under headwind's 0.777%/mph) and refitting tau/A to still land close to the
# 30mph reference exactly and the 10mph reference within the test suite's stated tolerance (+-1.5yd) --
# verified by executing a sweep of the (head - tail) margin across the full 1-30mph domain and
# confirming it stays strictly positive (worst-case margin ~0.083 percentage points, i.e. ~0.14yd
# at the 166yd reference distance) before trusting these constants.
WIND_TAIL_SATURATION_PCT = 22.199
WIND_TAIL_TIME_CONSTANT_MPH = 30.410

WIND_CROSS_PENALTY_PCT_PER_MPH = 0.15  # |cross| gets a small carry penalty, CLAUDE.md §2.2

# Reference club/distance the above coefficients were fit against.
WIND_REFERENCE_CLUB = "iron_7"
WIND_REFERENCE_LOFT_DEG = CLUB_LOFT_DEG[WIND_REFERENCE_CLUB]

# Ground (10m) wind under-reports the wind a ball actually flies through at apex height
# (CLAUDE.md §2.2: "learn a global gain factor > 1"). Applied inside wind_delta_yd, BEFORE the
# head/tail percentage curves above -- the coefficients are fit to already include this factor's
# effect at the calibration points (see note above).
WIND_GROUND_TO_APEX_GAIN = 1.15

# Wind-exposure factor by loft: flat/low-loft clubs (driver through ~4-iron) share a floor
# sensitivity; sensitivity climbs through the mid irons and peaks for wedges. Anchors chosen so
# driver and 4-iron land at CLAUDE.md's "~20%" and 7-iron lands exactly on the fitted reference
# curve above (both explicitly required by CLAUDE.md's worked wind example).
_WIND_EXPOSURE_ANCHORS: list[tuple[float, float]] = [
    (10.5, 0.52),   # driver
    (24.0, 0.52),   # 4-iron / 5-hybrid-ish -- CLAUDE.md groups driver+4-iron at ~20% loss
    (34.0, 1.00),   # 7-iron -- the fitted reference club itself
    (58.0, 1.22),   # lob wedge -- highest, floatiest trajectory
]

# ---- Elevation: extra carry ~= h / tan(descent_angle), club-dependent (CLAUDE.md §2.3 table).
# Same loft-interpolation approach as wind exposure, anchored so driver->38 deg, 7-iron->48 deg,
# lob-wedge->54 deg reproduce CLAUDE.md's yd/yd coefficients (1.28 / 0.90 / ~0.73) exactly.
_DESCENT_ANGLE_ANCHORS: list[tuple[float, float]] = [
    (10.5, 38.0),
    (34.0, 48.0),
    (58.0, 54.0),
]

# ---- Altitude / temperature (density-driven percentage effects, CLAUDE.md §2.4)
# Linear density-deficit approximation calibrated so 5,280 ft (Denver) gives exactly the stated
# 14% density deficit; carry_gain = 0.43 * density_deficit reproduces the stated ~6% Denver gain
# and ~1.2%/1000ft near sea level.
DENSITY_DEFICIT_PER_FT = 0.14 / 5280.0
ALTITUDE_CARRY_GAIN_COEF = 0.43
# 59F = 15C: chosen as the reference specifically so "15C, no wind, flat, sea level" reads as a
# true zero-effect baseline (matching the CALM test fixture on both language sides)
# rather than an arbitrary phantom adjustment -- CLAUDE.md gives only the ~1%/10F SLOPE, not an
# absolute anchor, so there is no single objectively-correct reference temperature to begin with.
TEMPERATURE_REFERENCE_F = 59.0
TEMPERATURE_CARRY_GAIN_PCT_PER_10F = 1.0


def _piecewise_linear(x: float, anchors: list[tuple[float, float]]) -> float:
    """Shared interpolation helper -- mirrored literally in physics.ts's piecewiseLinear()."""
    if x <= anchors[0][0]:
        return anchors[0][1]
    for (x0, y0), (x1, y1) in pairwise(anchors):
        if x <= x1:
            t = (x - x0) / (x1 - x0)
            return y0 + t * (y1 - y0)
    return anchors[-1][1]


def wind_exposure_factor(club_class: str) -> float:
    loft = CLUB_LOFT_DEG[club_class]
    return _piecewise_linear(loft, _WIND_EXPOSURE_ANCHORS)


def descent_angle_deg(club_class: str) -> float:
    loft = CLUB_LOFT_DEG[club_class]
    return _piecewise_linear(loft, _DESCENT_ANGLE_ANCHORS)


# =====================================================================================
# 2. Live-condition physics (mirrors physics.ts exactly; see API_SPEC.md §2)
# =====================================================================================


def wrap_to_360(deg: float) -> float:
    r = math.fmod(deg, 360.0)
    return r + 360.0 if r < 0 else r


def _saturation_vapor_pressure_hpa(temp_c: float) -> float:
    """Tetens formula, hPa."""
    return 6.1094 * math.exp(17.625 * temp_c / (temp_c + 243.04))


def air_density_kgm3(pressure_hpa: float, temp_c: float, humidity_pct: float) -> float:
    """rho = p / (R * Tv). One term (CLAUDE.md: never surface humidity/pressure separately).
    Humid air is LESS dense (backwards from intuition) via the virtual-temperature correction --
    under 1 yard of effect per CLAUDE.md, included for completeness rather than materiality."""
    t_k = temp_c + KELVIN_OFFSET
    e_hpa = (humidity_pct / 100.0) * _saturation_vapor_pressure_hpa(temp_c)
    t_virtual_k = t_k / (1 - 0.379 * (e_hpa / pressure_hpa))
    p_pa = pressure_hpa * 100.0
    return p_pa / (DRY_AIR_GAS_CONSTANT * t_virtual_k)


def decompose_wind(wind_from_deg: float, shot_bearing_deg: float, speed_mps: float) -> tuple[float, float]:
    """alpha = wrap_to_pi(phi_wind - theta_shot); head = W*cos(alpha), cross = W*sin(alpha)."""
    alpha_deg = wrap_to_360(wind_from_deg - shot_bearing_deg)
    return wind_components_from_relative(speed_mps, alpha_deg)


def wind_components_from_relative(speed_mps: float, alpha_deg: float) -> tuple[float, float]:
    """alpha_deg convention (API_SPEC.md §2.2): 0=headwind (into), 90=from golfer's left (L->R
    cross), 180=tailwind (behind), 270=from golfer's right (R->L cross)."""
    a = math.radians(alpha_deg)
    head_mps = speed_mps * math.cos(a)
    cross_mps = speed_mps * math.sin(a)
    return head_mps, cross_mps


def wind_delta_yd(base_distance_yd: float, club_class: str, head_mps: float, cross_mps: float) -> float:
    """Signed yardage delta (negative = shortens carry). Ground->apex gain factor applied here,
    not inside decompose_wind (which stays a pure geometric transform of the reported wind)."""
    head_mps_apex = head_mps * WIND_GROUND_TO_APEX_GAIN
    cross_mps_apex = cross_mps * WIND_GROUND_TO_APEX_GAIN

    head_mph = head_mps_apex * MPH_PER_MPS
    factor = wind_exposure_factor(club_class)

    if head_mph >= 0:
        pct = factor * (WIND_HEAD_LINEAR_PCT_PER_MPH * head_mph + WIND_HEAD_QUAD_PCT_PER_MPH2 * head_mph**2)
        head_tail_delta = -base_distance_yd * pct / 100.0
    else:
        tail_mph = -head_mph
        pct = factor * WIND_TAIL_SATURATION_PCT * (1 - math.exp(-tail_mph / WIND_TAIL_TIME_CONSTANT_MPH))
        head_tail_delta = base_distance_yd * pct / 100.0

    cross_mph = abs(cross_mps_apex) * MPH_PER_MPS
    cross_penalty_pct = factor * WIND_CROSS_PENALTY_PCT_PER_MPH * cross_mph
    cross_delta = -base_distance_yd * cross_penalty_pct / 100.0

    return head_tail_delta + cross_delta


def elevation_adjustment_yd(elevation_change_yd: float, club_class: str) -> float:
    """extra carry needed = h / tan(descent_angle). elevation_change_yd is + uphill (target
    higher than golfer), which REQUIRES extra carry, so the adjustment is positive uphill."""
    angle_rad = math.radians(descent_angle_deg(club_class))
    return elevation_change_yd / math.tan(angle_rad)


def altitude_carry_gain_pct(altitude_ft: float) -> float:
    density_deficit = DENSITY_DEFICIT_PER_FT * altitude_ft
    return ALTITUDE_CARRY_GAIN_COEF * density_deficit * 100.0


def temperature_carry_gain_pct(temp_c: float) -> float:
    temp_f = temp_c * 9.0 / 5.0 + 32.0
    return (temp_f - TEMPERATURE_REFERENCE_F) / 10.0 * TEMPERATURE_CARRY_GAIN_PCT_PER_10F


@dataclass
class PlaysLikeBreakdown:
    base_distance_yd: float
    elevation_delta_yd: float
    wind_delta_yd: float
    altitude_temp_delta_yd: float
    summary_line: str
    factors: list[str]


def plays_like_yardage(
    distance_to_pin_yd: float,
    elevation_change_yd: float,
    wind_speed_mps: float | None,
    wind_alpha_deg: float | None,
    temp_c: float,
    altitude_ft: float,
    pressure_hpa: float,
    humidity_pct: float,
) -> tuple[float, PlaysLikeBreakdown]:
    """Approximate, club-agnostic display figure (API_SPEC.md §2.5) -- uses the wind reference
    club's descent angle/exposure, NOT a per-candidate-club computation. recommend.ts's real
    argmin does per-club math directly via elevation_adjustment_yd/wind_delta_yd."""
    elevation_delta = elevation_adjustment_yd(elevation_change_yd, WIND_REFERENCE_CLUB)

    if wind_speed_mps is None:
        wind_delta = 0.0
    else:
        head_mps, cross_mps = wind_components_from_relative(wind_speed_mps, wind_alpha_deg or 0.0)
        wind_delta = -wind_delta_yd(distance_to_pin_yd, WIND_REFERENCE_CLUB, head_mps, cross_mps)
        # sign flip: wind_delta_yd returns the delta to a club's OWN carry (negative = shorter
        # carry for the same swing); plays-like yardage instead reports how much FARTHER the
        # shot plays, i.e. the club needed increases when the wind shortens carry.

    density_pct = altitude_carry_gain_pct(altitude_ft) + temperature_carry_gain_pct(temp_c)
    # a positive density/altitude/temp carry GAIN means the ball flies farther for the same swing,
    # i.e. the same target distance plays SHORTER (needs less club) -> negative plays-like delta.
    altitude_temp_delta = -distance_to_pin_yd * density_pct / 100.0

    plays_like_yd = distance_to_pin_yd + elevation_delta + wind_delta + altitude_temp_delta

    factors: list[str] = []
    if abs(elevation_delta) >= 0.5:
        factors.append(f"{elevation_delta:+.0f} yd {'uphill' if elevation_delta > 0 else 'downhill'}")
    if wind_speed_mps is not None and abs(wind_delta) >= 0.5:
        factors.append(f"{wind_delta:+.0f} yd wind")
    if abs(altitude_temp_delta) >= 0.5:
        factors.append(f"{altitude_temp_delta:+.0f} yd altitude/temp")
    summary = f"{distance_to_pin_yd:.0f} to the pin"
    if factors:
        summary += ", " + ", ".join(factors)
    summary += f" = plays {plays_like_yd:.0f}."

    breakdown = PlaysLikeBreakdown(
        base_distance_yd=distance_to_pin_yd,
        elevation_delta_yd=elevation_delta,
        wind_delta_yd=wind_delta,
        altitude_temp_delta_yd=altitude_temp_delta,
        summary_line=summary,
        factors=factors,
    )
    return plays_like_yd, breakdown


# =====================================================================================
# 3. 2-D ballistic ODE (drag + Magnus lift) + polynomial surrogate
#
# Offline only (CLAUDE.md rule 3): used by priors.py at export time to derive physically-motivated
# population mean-carry baselines from typical launch conditions per club, rather than inventing
# carry numbers outright. Aerodynamic coefficients here are order-of-magnitude approximations,
# NOT validated against wind-tunnel or launch-monitor data (none was available for this build) --
# documented plainly so nobody mistakes these for measured coefficients. This is a genuinely
# different kind of number from section 2's wind/elevation formulas, which ARE calibrated to
# CLAUDE.md's exact worked reference points.
# =====================================================================================


def _drag_coefficient(speed_mps: float, air_density: float) -> float:
    """Cd(Re): ~0.5 at low Re, dropping to ~0.2 above the drag crisis (Re ~ 1.2e5), via a smooth
    logistic interpolation (CLAUDE.md §2.6)."""
    dynamic_viscosity = 1.81e-5  # Pa*s, approx for air near room temperature
    kinematic_viscosity = dynamic_viscosity / air_density
    reynolds = speed_mps * (2 * GOLF_BALL_RADIUS_M) / kinematic_viscosity
    return 0.2 + 0.3 / (1 + math.exp((reynolds - 1.2e5) / 2.0e4))


def _lift_coefficient(spin_param: float) -> float:
    """2nd-order polynomial in the dimensionless spin parameter S = r*omega/v (CLAUDE.md §2.6),
    clipped to a physically plausible ceiling."""
    cl = 0.85 * spin_param - 0.65 * spin_param**2
    return max(0.0, min(cl, 0.4))


def simulate_carry_m(
    ball_speed_mps: float,
    launch_angle_deg: float,
    backspin_rpm: float,
    air_density_kgm3_: float,
    dt: float = 0.001,
) -> float:
    """RK4 integration of 2-D flight (x downrange, y up) with quadratic drag + Magnus lift, until
    the ball returns to y=0. Returns carry distance in metres."""
    theta = math.radians(launch_angle_deg)
    vx, vy = ball_speed_mps * math.cos(theta), ball_speed_mps * math.sin(theta)
    x, y = 0.0, 0.0
    omega = backspin_rpm * 2 * math.pi / 60.0  # rad/s

    def accel(vx_: float, vy_: float) -> tuple[float, float]:
        speed = math.hypot(vx_, vy_)
        if speed < 1e-6:
            return 0.0, -GRAVITY_MPS2
        spin_param = (GOLF_BALL_RADIUS_M * omega) / speed
        cd = _drag_coefficient(speed, air_density_kgm3_)
        cl = _lift_coefficient(spin_param)
        q = 0.5 * air_density_kgm3_ * GOLF_BALL_AREA_M2 * speed / GOLF_BALL_MASS_KG
        drag_ax = -q * cd * vx_
        drag_ay = -q * cd * vy_
        # Magnus lift acts perpendicular to velocity, rotated +90 degrees (counter-clockwise)
        # from the velocity vector -- (vx, vy) -> (-vy, vx) -- so that backspin on a ball moving
        # forward produces a net UPWARD force opposing gravity (extending hang time), not a
        # downward one. Sanity check: pure horizontal flight (vy=0, vx>0) must give lift_ax=0,
        # lift_ay>0. (Caught by executing simulate_carry_m with realistic driver launch
        # conditions and finding carries of ~100yd instead of the expected ~220yd -- the
        # original (vx,vy)->(vy,-vx) rotation pointed lift downward instead of upward.)
        lift_ax = -q * cl * vy_
        lift_ay = q * cl * vx_
        return drag_ax + lift_ax, drag_ay + lift_ay - GRAVITY_MPS2

    max_steps = 200_000
    for _ in range(max_steps):
        if y < 0 and x > 0:
            break
        k1vx, k1vy = accel(vx, vy)
        k1x, k1y = vx, vy

        k2vx, k2vy = accel(vx + 0.5 * dt * k1vx, vy + 0.5 * dt * k1vy)
        k2x, k2y = vx + 0.5 * dt * k1vx, vy + 0.5 * dt * k1vy

        k3vx, k3vy = accel(vx + 0.5 * dt * k2vx, vy + 0.5 * dt * k2vy)
        k3x, k3y = vx + 0.5 * dt * k2vx, vy + 0.5 * dt * k2vy

        k4vx, k4vy = accel(vx + dt * k3vx, vy + dt * k3vy)
        k4x, k4y = vx + dt * k3vx, vy + dt * k3vy

        x += (dt / 6.0) * (k1x + 2 * k2x + 2 * k3x + k4x)
        y += (dt / 6.0) * (k1y + 2 * k2y + 2 * k3y + k4y)
        vx += (dt / 6.0) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx)
        vy += (dt / 6.0) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy)

    return max(x, 0.0)


def fit_carry_surrogate(
    samples: list[tuple[float, float, float, float]],
) -> tuple[float, float, float, float, float, float, float]:
    """Least-squares fit of carry_m ~ quadratic(ball_speed_mps, launch_angle_deg, backspin_rpm)
    over a small perturbation grid. `samples` = [(ball_speed, launch_angle, backspin, carry_m)].
    Returns (c0, c_v, c_a, c_s, c_vv, c_aa, c_ss) for
    carry = c0 + c_v*v + c_a*a + c_s*s + c_vv*v^2 + c_aa*a^2 + c_ss*s^2.
    This is the "precompute a polynomial surrogate at build time" step (CLAUDE.md §2.6) -- it
    exists so priors.py can cheaply explore many nearby launch conditions per club without
    re-running the ODE integrator for each one; Phase 1's on-device runtime does not evaluate
    this surrogate (it only consumes the resulting carry_priors table)."""
    import numpy as np

    a_rows = []
    b_vals = []
    for v, ang, s, carry in samples:
        a_rows.append([1.0, v, ang, s, v * v, ang * ang, s * s])
        b_vals.append(carry)
    a_mat = np.array(a_rows)
    b_vec = np.array(b_vals)
    coeffs, *_ = np.linalg.lstsq(a_mat, b_vec, rcond=None)
    return tuple(float(c) for c in coeffs)  # type: ignore[return-value]
