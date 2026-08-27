"""Population priors: carry distributions, carry/total split, expected-strokes surface, and the
fixed quadrature nodes/weights that replace Monte Carlo sampling in the golden path: cross-language
RNG parity is unachievable, so the golden path never samples at runtime (see
docs/architecture/API_SPEC.md §4.1).

Everything in this module is DATA (fitted/tabulated once offline), not live-condition physics --
see API_SPEC.md §0's "data vs code" boundary. Where a number is not sourced from real fleet data
(none exists yet -- Phase 1 has no logged shots), it is a documented, monotone, physically
reasoned estimate, never an unremarked invented constant.
"""

from __future__ import annotations

import math
from itertools import pairwise

import numpy as np

from caddybot_ml import ballistics

CLUB_CLASSES: list[str] = list(ballistics.CLUB_LOFT_DEG.keys())
HANDICAP_BANDS: list[str] = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_plus"]
LIE_BUCKETS: list[str] = ["tee_fairway", "light_rough", "heavy_rough_bunker", "trouble"]
STROKES_LIE_CATEGORIES: list[str] = ["Tee", "Fairway", "Rough", "Sand", "Recovery"]

STUDENT_T_NU = 4.0
# 12 nodes was the original choice but converges too slowly for nu=4's heavy tail: the
# quadrature-implied first moment sum(weights*nodes) only reaches ~0.9908 vs. the exact 1.0
# (half_t_first_moment), a ~0.9% error that a real regression test
# (test_quadrature_implied_moment_matches_analytic_half_t_first_moment, abs_tol=1e-3) correctly
# caught as a genuine mean/mode-correction consistency risk, not just a rounding nit -- found by
# executing the check across several node counts (12/20/30/50/80/96/120), which showed a slow,
# monotone convergence (a tail-representation issue inherent to quantile-transformed Gauss-
# Legendre on a heavy-tailed distribution, not a bug). 96 nodes gets comfortably under the 1e-3
# tolerance (diff ~4.3e-4) while remaining trivially cheap on-device (2*96 lookup+interpolation
# evaluations per candidate club).
QUADRATURE_NODE_COUNT = 96

# =====================================================================================
# 1. Quadrature: quantile-transformed Gauss-Legendre for the half Student-t(nu) density.
# See contracts/model-v1.schema.json's `quadrature` field description for why this method
# (not moment-based Golub-Welsch) is used: nu=4 has infinite moments of order >= 4.
# =====================================================================================


def _student_t_pdf(t: float, nu: float) -> float:
    coef = math.gamma((nu + 1) / 2) / (math.sqrt(nu * math.pi) * math.gamma(nu / 2))
    return coef * (1 + t * t / nu) ** (-(nu + 1) / 2)


def _half_t_cdf_grid(nu: float, t_max: float = 60.0, n: int = 400_000) -> tuple[np.ndarray, np.ndarray]:
    """Fine grid of the half-density's CDF via cumulative trapezoid, for numerical inversion."""
    ts = np.linspace(0.0, t_max, n)
    pdf = np.array([2.0 * _student_t_pdf(t, nu) for t in ts])  # half-density = 2*full pdf on [0, inf)
    cdf = np.concatenate([[0.0], np.cumsum((pdf[1:] + pdf[:-1]) * 0.5 * (ts[1] - ts[0]))])
    cdf = cdf / cdf[-1]  # normalize away residual truncation error at t_max
    return ts, cdf


def build_half_student_t_quadrature(nu: float, node_count: int) -> tuple[list[float], list[float]]:
    """Returns (nodes, weights): nodes strictly ascending non-negative, weights positive summing
    to 1.0. Method: standard Gauss-Legendre nodes/weights on [-1,1] (numpy, exact/deterministic),
    mapped to probabilities u in (0,1), then inverted through the half-t(nu) CDF (built on a fine
    grid and inverted by monotone linear interpolation) to get the quadrature nodes in t-space.
    This makes sum(weights[i] * f(nodes[i])) ~= integral_0^inf f(t) * half_t_pdf(t) dt for smooth
    f, exactly the mechanism API_SPEC.md §4.1 describes."""
    gl_x, gl_w = np.polynomial.legendre.leggauss(node_count)  # nodes/weights on [-1, 1], sum(w)=2
    u = (gl_x + 1.0) / 2.0  # -> (0, 1)
    w = gl_w / 2.0  # sums to 1.0

    ts, cdf = _half_t_cdf_grid(nu)
    nodes = np.interp(u, cdf, ts)

    order = np.argsort(nodes)
    nodes = nodes[order]
    w = w[order]
    return [float(x) for x in nodes], [float(x) for x in w]


def half_t_first_moment(nu: float) -> float:
    """m = integral_0^inf t * half_t_pdf(t) dt = E|T| for the full symmetric Student-t(nu).
    Closed form: 2*sqrt(nu)*Gamma((nu+1)/2) / ((nu-1)*sqrt(pi)*Gamma(nu/2)). At nu=4 this is
    exactly 1 (see the mean/mode correctness fix's derivation in decision.py)."""
    return (
        2
        * math.sqrt(nu)
        * math.gamma((nu + 1) / 2)
        / ((nu - 1) * math.sqrt(math.pi) * math.gamma(nu / 2))
    )


# =====================================================================================
# 2. Carry/total split (CLAUDE.md §3.6: ~100% wedges, ~93-95% mid-irons, ~85-88% driver)
# =====================================================================================


def build_carry_total_split() -> dict[str, float]:
    # Interpolated by loft, same anchor-based approach as the physics tables: low-loft clubs
    # (driver) roll out more after landing (lower split ratio), wedges land soft with minimal
    # roll (ratio ~1.0).
    anchors = [(10.5, 0.865), (24.0, 0.94), (34.0, 0.955), (46.0, 0.985), (58.0, 1.0)]
    split: dict[str, float] = {}
    for club in CLUB_CLASSES:
        loft = ballistics.CLUB_LOFT_DEG[club]
        split[club] = ballistics._piecewise_linear(loft, anchors)
    return split


# =====================================================================================
# 3. Carry priors: population mean/sigma per (club, handicap_band, lie_bucket)
# =====================================================================================

# Nominal launch conditions (ball speed mps, launch angle deg, backspin rpm) for a mid-handicap
# (10-14) golfer, by club -- order-of-magnitude figures reasoned from commonly published
# clubfitting/launch-monitor averages, NOT wind-tunnel or launch-monitor ground truth (none available
# for this build; documented per API_SPEC.md's honesty requirement). Interpolated by loft so
# every CLUB_CLASSES entry gets a value without hand-tuning all 19.
_LAUNCH_ANCHORS_BALL_SPEED_MPS = [(10.5, 63.0), (24.0, 52.0), (34.0, 44.0), (46.0, 34.0), (58.0, 24.0)]
_LAUNCH_ANCHORS_ANGLE_DEG = [(10.5, 13.0), (24.0, 17.0), (34.0, 24.0), (46.0, 30.0), (58.0, 34.0)]
_LAUNCH_ANCHORS_SPIN_RPM = [(10.5, 2600.0), (24.0, 4500.0), (34.0, 6800.0), (46.0, 9500.0), (58.0, 10500.0)]

# Per-handicap-band ball-speed scaling relative to the 10_14 band the anchors above describe --
# lower handicaps swing (and strike) faster on average; higher handicaps slower and less
# consistent. Documented estimate, not measured.
_HANDICAP_SPEED_SCALE: dict[str, float] = {
    "0_4": 1.09,
    "5_9": 1.05,
    "10_14": 1.00,
    "15_19": 0.96,
    "20_24": 0.91,
    "25_plus": 0.86,
}

_SEA_LEVEL_CALM_AIR_DENSITY = ballistics.air_density_kgm3(1013.25, 15.0, 50.0)


def _nominal_launch(club: str) -> tuple[float, float, float]:
    loft = ballistics.CLUB_LOFT_DEG[club]
    v = ballistics._piecewise_linear(loft, _LAUNCH_ANCHORS_BALL_SPEED_MPS)
    a = ballistics._piecewise_linear(loft, _LAUNCH_ANCHORS_ANGLE_DEG)
    s = ballistics._piecewise_linear(loft, _LAUNCH_ANCHORS_SPIN_RPM)
    return v, a, s


# The ODE (ballistics.simulate_carry_m) has no wind-tunnel-validated aerodynamic coefficients to
# calibrate against (none were available for this build), so its ABSOLUTE output is systematically
# short relative to reality even after fixing the Magnus-lift sign bug found by executing it
# against realistic driver launch conditions (see ballistics.py's lift_ax/lift_ay comment) --
# short irons/wedges came out ~25-30% short, driver ~10-15% short. Its RELATIVE shape (how carry
# responds to launch-condition changes across clubs and across the handicap speed scale) is still
# physically meaningful, so rather than discard it, each club's ODE output at the 10_14 (repeated
# below as CALIBRATION_REFERENCE_BAND) "average golfer" reference band is rescaled to match widely
# published average-golfer carry-distance gapping charts (CALIBRATION_ANCHOR_CARRY_YD, general
# golf-instruction knowledge, not proprietary/measured data -- documented explicitly per
# API_SPEC.md's honesty requirement). The SAME per-club ratio is then applied at every handicap
# band, so band-to-band scaling still comes from the ODE via _HANDICAP_SPEED_SCALE.
CALIBRATION_REFERENCE_BAND = "10_14"
CALIBRATION_ANCHOR_CARRY_YD: dict[str, float] = {
    "driver": 200.0, "wood_3": 185.0, "wood_5": 175.0,
    "hybrid_2": 178.0, "hybrid_3": 172.0, "hybrid_4": 165.0, "hybrid_5": 158.0,
    "iron_2": 175.0, "iron_3": 168.0, "iron_4": 160.0, "iron_5": 152.0,
    "iron_6": 145.0, "iron_7": 137.0, "iron_8": 128.0, "iron_9": 118.0,
    "wedge_pw": 105.0, "wedge_gw": 90.0, "wedge_sw": 75.0, "wedge_lw": 60.0,
}


def _ode_carry_yd(club: str, handicap_band: str) -> float:
    v, a, s = _nominal_launch(club)
    v_scaled = v * _HANDICAP_SPEED_SCALE[handicap_band]
    carry_m = ballistics.simulate_carry_m(v_scaled, a, s, _SEA_LEVEL_CALM_AIR_DENSITY)
    return carry_m * 1.09361  # metres -> yards


def _calibration_ratio(club: str) -> float:
    ode_reference = _ode_carry_yd(club, CALIBRATION_REFERENCE_BAND)
    return CALIBRATION_ANCHOR_CARRY_YD[club] / ode_reference


def _base_mean_carry_yd(club: str, handicap_band: str) -> float:
    return _ode_carry_yd(club, handicap_band) * _calibration_ratio(club)


# Population dispersion as a fraction of mean carry, tee/fairway baseline. Left-skewed: short tail
# wider than long tail (CLAUDE.md: "you can hit a 7-iron 40 yards short, never 40 yards too far").
# Higher handicaps disperse more (both sides), documented estimate.
_SIGMA_SHORT_FRAC_BASE = 0.095
_SIGMA_LONG_FRAC_BASE = 0.050
_HANDICAP_DISPERSION_SCALE: dict[str, float] = {
    "0_4": 0.75,
    "5_9": 0.88,
    "10_14": 1.00,
    "15_19": 1.12,
    "20_24": 1.28,
    "25_plus": 1.48,
}
_LATERAL_SIGMA_FRAC_BASE = 0.06

# Lie-bucket effects on the tee/fairway baseline (CLAUDE.md §2.5): categorical, not ordinal.
# Rough's true bimodality (flier +20/+30, buried -15/-30) is Phase-1-approximated as a modest
# mean reduction plus a doubled sigma (documented simplification, not a true mixture -- see
# API_SPEC.md §6).
_LIE_MEAN_MULT: dict[str, float] = {
    "tee_fairway": 1.00,
    "light_rough": 0.97,
    "heavy_rough_bunker": 0.90,
    "trouble": 0.55,  # severely limited, low punch-out trajectory
}
_LIE_SIGMA_MULT: dict[str, float] = {
    "tee_fairway": 1.00,
    "light_rough": 1.35,
    "heavy_rough_bunker": 2.00,  # "roughly doubles distance sigma" -- CLAUDE.md
    "trouble": 2.30,
}


def build_carry_priors() -> list[dict]:
    records: list[dict] = []
    for club in CLUB_CLASSES:
        for band in HANDICAP_BANDS:
            base_mean = _base_mean_carry_yd(club, band)
            disp_scale = _HANDICAP_DISPERSION_SCALE[band]
            for bucket in LIE_BUCKETS:
                mean = base_mean * _LIE_MEAN_MULT[bucket]
                sigma_mult = _LIE_SIGMA_MULT[bucket] * disp_scale
                records.append(
                    {
                        "club_class": club,
                        "handicap_band": band,
                        "lie_bucket": bucket,
                        "mean_carry_yd": round(mean, 6),
                        "sigma_short_yd": round(mean * _SIGMA_SHORT_FRAC_BASE * sigma_mult, 6),
                        "sigma_long_yd": round(mean * _SIGMA_LONG_FRAC_BASE * sigma_mult, 6),
                        "nu": STUDENT_T_NU,
                        "lateral_sigma_yd": round(mean * _LATERAL_SIGMA_FRAC_BASE * disp_scale, 6),
                    }
                )
    records.sort(key=lambda r: (r["club_class"], r["handicap_band"], r["lie_bucket"]))
    return records


# =====================================================================================
# 4. Expected-strokes surface: Broadie (PGA Tour) anchors, amateur-scaled by handicap band.
# =====================================================================================

# Broadie ShotLink Tour table, docs/architecture.md §2.5, keyed [distance_yd][StrokesLieCategory].
# The published table starts at 50yd (CLAUDE.md rule 6: recommendations are only made FOR shots
# >=50yd). But the RESULT of an in-scope shot routinely lands under 50yd from the pin, and the
# decision layer's argmin needs a real gradient there too -- without it, every candidate club
# whose carry distribution puts it within ~50yd of the pin scores IDENTICALLY (found by executing
# a scan across distances/handicap bands before trusting this: an 88yd shot recommended "driver"
# tied with three other clubs, because everything landing under 50yd from the pin clamped to the
# same flat expected_strokes(50yd) value). The 0/10/30yd rows below are a documented Phase 1
# extension -- NOT sourced from Broadie (whose shortest row is 50yd) -- built as a monotone
# approach to 1.00 at the hole, connecting smoothly to the real 50yd anchor per lie category.
_TOUR_TABLE: dict[int, dict[str, float]] = {
    0: {"Tee": 1.00, "Fairway": 1.00, "Rough": 1.00, "Sand": 1.00, "Recovery": 1.00},
    10: {"Tee": 2.10, "Fairway": 2.20, "Rough": 2.30, "Sand": 2.60, "Recovery": 2.70},
    30: {"Tee": 2.45, "Fairway": 2.55, "Rough": 2.65, "Sand": 3.20, "Recovery": 3.30},
    50: {"Tee": 2.66, "Fairway": 2.87, "Rough": 2.92, "Sand": 3.79, "Recovery": 3.79},
    100: {"Tee": 2.92, "Fairway": 2.80, "Rough": 3.02, "Sand": 3.23, "Recovery": 3.80},
    200: {"Tee": 3.12, "Fairway": 3.19, "Rough": 3.42, "Sand": 3.55, "Recovery": 3.87},
    300: {"Tee": 3.71, "Fairway": 3.78, "Rough": 3.90, "Sand": 4.04, "Recovery": 4.20},
}
_SURFACE_DISTANCES_YD = [0, 10, 30, 50, 75, 100, 150, 200, 250, 300, 350]

# Amateur scaling methodology (API_SPEC.md §3):
# calibration anchor is CLAUDE.md's "20-handicap, 100yd, fairway ~= 3.3-3.5 strokes" (we target
# the midpoint, 3.4) vs. the Tour table's 2.80 at the same cell -- an ADDITIVE penalty of 0.60
# strokes at that single point. The penalty is modeled as growing with both distance (long/mid-
# iron approach play is amateur golf's biggest leak, per docs/architecture.md) and lie difficulty,
# and shrinking toward ~0 at the scratch (0_4) band, via:
#   penalty(d, lie, band) = penalty_unit(band) * distance_factor(d) * lie_factor(lie)
# with distance_factor(100) * lie_factor(Fairway) * penalty_unit(20_24) == 0.60 by construction.
_HANDICAP_PENALTY_UNIT: dict[str, float] = {
    "0_4": 0.06,
    "5_9": 0.16,
    "10_14": 0.30,
    "15_19": 0.46,
    "20_24": 0.60,
    "25_plus": 0.85,
}
_STROKES_LIE_DIFFICULTY: dict[str, float] = {
    "Tee": 0.85,
    "Fairway": 1.00,
    "Rough": 1.20,
    "Sand": 1.45,
    "Recovery": 1.70,
}


def _distance_factor(distance_yd: float) -> float:
    """Monotone increasing, ==1.0 at the 100yd calibration anchor. Longer approach shots are
    disproportionately harder for amateurs than the Tour-vs-amateur gap at 100yd suggests."""
    return (distance_yd / 100.0) ** 0.85


def _tour_value(distance_yd: float, lie: str) -> float:
    xs = sorted(_TOUR_TABLE.keys())
    if distance_yd <= xs[0]:
        return _TOUR_TABLE[xs[0]][lie]
    if distance_yd >= xs[-1]:
        # linear extrapolation using the last segment's slope
        x0, x1 = xs[-2], xs[-1]
        y0, y1 = _TOUR_TABLE[x0][lie], _TOUR_TABLE[x1][lie]
        slope = (y1 - y0) / (x1 - x0)
        return y1 + slope * (distance_yd - x1)
    for x0, x1 in pairwise(xs):
        if distance_yd <= x1:
            y0, y1 = _TOUR_TABLE[x0][lie], _TOUR_TABLE[x1][lie]
            t = (distance_yd - x0) / (x1 - x0)
            return y0 + t * (y1 - y0)
    raise AssertionError("unreachable")


def build_expected_strokes_surface() -> list[dict]:
    records: list[dict] = []
    for band in HANDICAP_BANDS:
        unit = _HANDICAP_PENALTY_UNIT[band]
        for lie in STROKES_LIE_CATEGORIES:
            lie_factor = _STROKES_LIE_DIFFICULTY[lie]
            for d in _SURFACE_DISTANCES_YD:
                tour = _tour_value(d, lie)
                penalty = unit * _distance_factor(d) * lie_factor
                records.append(
                    {
                        "handicap_band": band,
                        "lie_category": lie,
                        "distance_yd": float(d),
                        "expected_strokes": round(tour + penalty, 6),
                    }
                )
    records.sort(key=lambda r: (r["handicap_band"], r["lie_category"], r["distance_yd"]))
    return records
