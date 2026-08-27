"""Regression test: recommend() must not degenerate to
mean-matching (CLAUDE.md rule 5). Mirrors packages/scoring/test/recommend-distribution.test.ts --
see that file's header comment for the full rationale and the construction of the two synthetic
clubs. This file builds its own synthetic ModelV1-shaped dict (not dependent on
ml/fixtures/model-v1.json existing) and an independent oracle computed straight from
docs/architecture/API_SPEC.md section 4.1's documented formula, so the oracle can't be wrong for
the same reason the implementation under test might be.

IMPORTANT correctness note (this file's first version got this wrong): mean_carry_yd is the
distribution's TRUE MEAN, not its split point. decision.py's split_point_yd derives the actual
split point as `mean_carry_yd - m*(sigma_long_yd - sigma_short_yd)`, m = the half-Student-t(nu)
distribution's first moment. At nu=4 (this test's quadrature), m is exactly 1.0 -- verified both
analytically (m = 2*sqrt(nu)*Gamma((nu+1)/2) / ((nu-1)*sqrt(pi)*Gamma(nu/2)) = 1.0 at nu=4 to
float precision) and against the shipped model-v1.json artifact (test_model_artifact.py). The
oracle below applies this same correction so it's testing the same distribution decision.py is.

Calling convention: decision.recommend() takes positional args and decision.BagClub dataclass
instances for the bag (confirmed by reading ml/src/caddybot_ml/decision.py directly), and returns
a dict with camelCase keys (e.g. result["recommended"]["clubId"]) via its internal _to_camel --
NOT the dict-in/dict-out shape this file originally assumed.
"""

from __future__ import annotations

from itertools import pairwise

import pytest

CLUB_CLASSES = [
    "driver", "wood_3", "wood_5",
    "hybrid_2", "hybrid_3", "hybrid_4", "hybrid_5",
    "iron_2", "iron_3", "iron_4", "iron_5", "iron_6", "iron_7", "iron_8", "iron_9",
    "wedge_pw", "wedge_gw", "wedge_sw", "wedge_lw",
]
HANDICAP_BANDS = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_plus"]
LIE_BUCKETS = ["tee_fairway", "light_rough", "heavy_rough_bunker", "trouble"]
LIE_CATEGORIES = ["Tee", "Fairway", "Rough", "Sand", "Recovery"]

BASELINE_CARRY_YD = {
    "driver": 230, "wood_3": 210, "wood_5": 195,
    "hybrid_2": 205, "hybrid_3": 195, "hybrid_4": 185, "hybrid_5": 175,
    "iron_2": 190, "iron_3": 180, "iron_4": 170, "iron_5": 160, "iron_6": 150,
    "iron_7": 140, "iron_8": 130, "iron_9": 120,
    "wedge_pw": 110, "wedge_gw": 95, "wedge_sw": 80, "wedge_lw": 65,
}

DISTANCE_GRID_YD = [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250]


def convex_expected_strokes(miss_yd: float) -> float:
    return 2.8 + 0.0018 * miss_yd * miss_yd


def interpolate_grid(grid: list[dict], x: float) -> float:
    sorted_grid = sorted(grid, key=lambda p: p["distance_yd"])
    if x <= sorted_grid[0]["distance_yd"]:
        return sorted_grid[0]["expected_strokes"]
    if x >= sorted_grid[-1]["distance_yd"]:
        return sorted_grid[-1]["expected_strokes"]
    for a, b in pairwise(sorted_grid):
        if a["distance_yd"] <= x <= b["distance_yd"]:
            t = (x - a["distance_yd"]) / (b["distance_yd"] - a["distance_yd"])
            return a["expected_strokes"] + t * (b["expected_strokes"] - a["expected_strokes"])
    raise AssertionError("unreachable")


NODES = [0.0122932919, 0.063976294, 0.1541566285, 0.2795826473, 0.43812677, 0.6304622342,
         0.8558887, 1.1235051, 1.4453263, 1.8443296, 2.3752728, 3.2]
WEIGHTS = [0.06, 0.09, 0.11, 0.12, 0.12, 0.11, 0.1, 0.09, 0.07, 0.06, 0.04, 0.03]
QUADRATURE_NU = 4.0
# Analytic first moment of the half-Student-t(nu=4) density: m = 2*sqrt(nu)*Gamma((nu+1)/2) /
# ((nu-1)*sqrt(pi)*Gamma(nu/2)) = 1.0 to float precision at nu=4 -- also cross-checked against the
# real shipped quadrature in test_model_artifact.py.
HALF_T4_FIRST_MOMENT = 1.0

TARGET_HANDICAP_BAND = "10_14"
TARGET_LIE_BUCKET = "tee_fairway"
DISTANCE_TO_PIN_YD = 150.0

CLUB_A = "iron_7"  # mean-matching: mean_carry_yd == distanceToPinYd exactly, wide/skewed dispersion.
CLUB_A_MEAN, CLUB_A_SIGMA_SHORT, CLUB_A_SIGMA_LONG = 150.0, 30.0, 5.0

CLUB_B = "iron_8"  # NOT mean-matching (5 yd short), tight and symmetric.
CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG = 145.0, 6.0, 6.0


def _carry_prior(club_class, handicap_band, lie_bucket, mean, sigma_short, sigma_long):
    # BUG HISTORY: this helper used to hardcode handicap_band/lie_bucket to the TARGET_* module
    # constants instead of taking them as parameters, so EVERY record in the generated table --
    # regardless of which (club_class, handicap_band, lie_bucket) loop iteration produced it --
    # claimed to be (TARGET_HANDICAP_BAND, TARGET_LIE_BUCKET). That collapsed 456 intended-distinct
    # keys down to massive duplicate groups, and decision.recommend()'s `next(p for p in ... )`
    # lookup silently returned whichever record happened to be FIRST in iteration order (an
    # early-band generic baseline) instead of this test's actually-crafted club-A/club-B records.
    # Caught by running this test against the real decision.py and finding recommend() used
    # meanYd=140/sigma=10/10 (the generic baseline) instead of the crafted 150/30/5 -- i.e. the
    # bug was in this test file, not in the implementation. Fixed by actually using the passed
    # handicap_band/lie_bucket.
    return {
        "club_class": club_class,
        "handicap_band": handicap_band,
        "lie_bucket": lie_bucket,
        "mean_carry_yd": mean,
        "sigma_short_yd": sigma_short,
        "sigma_long_yd": sigma_long,
        "nu": QUADRATURE_NU,
        "lateral_sigma_yd": 6,
    }


def build_synthetic_model() -> dict:
    carry_priors = []
    for club_class in CLUB_CLASSES:
        for handicap_band in HANDICAP_BANDS:
            for lie_bucket in LIE_BUCKETS:
                if club_class == CLUB_A and handicap_band == TARGET_HANDICAP_BAND and lie_bucket == TARGET_LIE_BUCKET:
                    carry_priors.append(_carry_prior(CLUB_A, handicap_band, lie_bucket, CLUB_A_MEAN, CLUB_A_SIGMA_SHORT, CLUB_A_SIGMA_LONG))
                elif club_class == CLUB_B and handicap_band == TARGET_HANDICAP_BAND and lie_bucket == TARGET_LIE_BUCKET:
                    carry_priors.append(_carry_prior(CLUB_B, handicap_band, lie_bucket, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG))
                else:
                    carry_priors.append(_carry_prior(club_class, handicap_band, lie_bucket, BASELINE_CARRY_YD[club_class], 10, 10))

    expected_strokes_surface = []
    for handicap_band in HANDICAP_BANDS:
        for lie_category in LIE_CATEGORIES:
            for distance_yd in DISTANCE_GRID_YD:
                expected_strokes_surface.append({
                    "handicap_band": handicap_band,
                    "lie_category": lie_category,
                    "distance_yd": distance_yd,
                    "expected_strokes": convex_expected_strokes(distance_yd),
                })

    return {
        "model_version": "v1",
        "schema_version": "1.0.0",
        "golden_fixture_seed": 1,
        "carry_total_split": {c: 0.9 for c in CLUB_CLASSES},
        "carry_priors": carry_priors,
        "expected_strokes_surface": expected_strokes_surface,
        "quadrature": {
            "distribution": "half_student_t",
            "nu": QUADRATURE_NU,
            "node_count": len(NODES),
            "nodes": NODES,
            "weights": WEIGHTS,
        },
    }


def oracle_expected_strokes(distance_to_pin_yd: float, mean_carry_yd: float, sigma_short_yd: float, sigma_long_yd: float, grid: list[dict]) -> float:
    """API_SPEC.md 4.1's formula, WITH the mode/mean split-point correction:
    mu = mean_carry_yd - m*(sigma_long_yd - sigma_short_yd), m = HALF_T4_FIRST_MOMENT."""
    mu = mean_carry_yd - HALF_T4_FIRST_MOMENT * (sigma_long_yd - sigma_short_yd)
    w_short = sigma_short_yd / (sigma_short_yd + sigma_long_yd)
    w_long = sigma_long_yd / (sigma_short_yd + sigma_long_yd)
    short_sum = 0.0
    long_sum = 0.0
    for node, weight in zip(NODES, WEIGHTS):
        short_sum += weight * interpolate_grid(grid, abs(distance_to_pin_yd - (mu - sigma_short_yd * node)))
        long_sum += weight * interpolate_grid(grid, abs(distance_to_pin_yd - (mu + sigma_long_yd * node)))
    return w_short * short_sum + w_long * long_sum


def _grid():
    return [{"distance_yd": d, "expected_strokes": convex_expected_strokes(d)} for d in DISTANCE_GRID_YD]


def test_oracle_shows_mean_matching_club_losing_to_tighter_biased_club():
    """Sanity check on the TEST's own construction, not the SUT -- confirms this scenario is a
    real test of CLAUDE.md rule 5 before recommend() is even called."""
    grid = _grid()
    e_a = oracle_expected_strokes(DISTANCE_TO_PIN_YD, CLUB_A_MEAN, CLUB_A_SIGMA_SHORT, CLUB_A_SIGMA_LONG, grid)
    e_b = oracle_expected_strokes(DISTANCE_TO_PIN_YD, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG, grid)
    assert e_b < e_a
    assert e_a - e_b > 0.7  # clear margin (~0.89 as constructed), not a coin-flip case


def test_recommend_picks_distribution_optimal_not_mean_matching(decision_module):
    model = build_synthetic_model()
    bag = [
        decision_module.BagClub(club_id="club-a", club_class=CLUB_A),
        decision_module.BagClub(club_id="club-b", club_class=CLUB_B),
    ]
    result = decision_module.recommend(
        model, DISTANCE_TO_PIN_YD, 0, None, None, 15, 0, 1013, 50,
        "fairway", TARGET_HANDICAP_BAND, bag, "regulation_18", "full",
    )

    recommended_id = result["recommended"]["clubId"]
    if recommended_id == "club-a":
        pytest.fail(
            "FINDING: recommend() chose the mean-matching club (mean_carry_yd == "
            "distanceToPinYd exactly) over a club with a lower independently-computed expected-"
            "strokes value (oracle: club-b's E[strokes] is roughly 0.9 strokes lower). Phase 1's "
            "decision layer appears observationally equivalent to mean-matching on this scenario "
            "-- CLAUDE.md rule 5 is not actually satisfied."
        )
    assert recommended_id == "club-b"


def test_recommend_expected_strokes_close_to_oracle(decision_module):
    model = build_synthetic_model()
    bag = [
        decision_module.BagClub(club_id="club-a", club_class=CLUB_A),
        decision_module.BagClub(club_id="club-b", club_class=CLUB_B),
    ]
    result = decision_module.recommend(
        model, DISTANCE_TO_PIN_YD, 0, None, None, 15, 0, 1013, 50,
        "fairway", TARGET_HANDICAP_BAND, bag, "regulation_18", "full",
    )
    grid = _grid()
    oracle_b = oracle_expected_strokes(DISTANCE_TO_PIN_YD, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG, grid)
    assert result["recommended"]["expectedStrokes"] == pytest.approx(oracle_b, abs=0.5)
