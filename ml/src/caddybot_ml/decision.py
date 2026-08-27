"""Python mirror of packages/scoring/src/{strokes,recommend}.ts's public functions, used ONLY to
generate ml/fixtures/golden-v1.json (Python is the source of truth per docs/architecture.md §8.2 —
"Python generates golden-v1.json"). Never imported by a runtime path; this is offline CLI code.

Field names here are snake_case (idiomatic Python); export.py's fixture serialization converts
to the camelCase JSON shape both languages' public APIs use (API_SPEC.md §1/§6.1).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

# ---- Lie enums and mappings (API_SPEC.md §1 / contracts/shot-v1.schema.json) ----

LIE_VALUES = ["tee", "fairway", "light_rough", "heavy_rough", "bunker", "trouble"]

_LIE_TO_BUCKET = {
    "tee": "tee_fairway",
    "fairway": "tee_fairway",
    "light_rough": "light_rough",
    "heavy_rough": "heavy_rough_bunker",
    "bunker": "heavy_rough_bunker",
    "trouble": "trouble",
}
_LIE_TO_STROKES_CATEGORY = {
    "tee": "Tee",
    "fairway": "Fairway",
    "light_rough": "Rough",
    "heavy_rough": "Rough",
    "bunker": "Sand",
    "trouble": "Recovery",
}


def lie_to_bucket(lie: str) -> str:
    return _LIE_TO_BUCKET[lie]


def lie_to_strokes_category(lie: str) -> str:
    return _LIE_TO_STROKES_CATEGORY[lie]


# ---- Lie feasibility (API_SPEC.md §4.2): hard constraint on the action set ----

_LONG_CLUBS = {"driver", "wood_3", "wood_5", "hybrid_2", "hybrid_3", "hybrid_4", "hybrid_5",
               "iron_2", "iron_3", "iron_4"}

DEFAULT_LIE_FEASIBILITY: dict[str, set[str]] = {
    "tee": set(),
    "fairway": set(),
    "light_rough": set(),
    "heavy_rough": {"driver", "wood_3", "wood_5"},
    "bunker": _LONG_CLUBS,
    "trouble": _LONG_CLUBS | {"wood_5", "hybrid_5"},
}


class ScoringError(Exception):
    def __init__(self, code: str, message: str, field_name: str | None = None, value=None):
        super().__init__(message)
        self.code = code
        self.field = field_name
        self.value = value


def _require_finite(name: str, value: float) -> None:
    if value is None or (isinstance(value, float) and (math.isnan(value) or math.isinf(value))):
        raise ScoringError("INVALID_NUMBER", f"{name} must be a finite number", name, value)


# ---- strokes.ts mirror ----


def expected_strokes(model: dict, handicap_band: str, lie_category: str, distance_yd: float) -> float:
    if distance_yd < 0:
        raise ScoringError("NEGATIVE_DISTANCE", "distance_yd must be >= 0", "distance_yd", distance_yd)
    points = [
        p
        for p in model["expected_strokes_surface"]
        if p["handicap_band"] == handicap_band and p["lie_category"] == lie_category
    ]
    if not points:
        raise ScoringError("MODEL_SHAPE_INVALID", f"no surface points for {handicap_band}/{lie_category}")
    points.sort(key=lambda p: p["distance_yd"])
    xs = [p["distance_yd"] for p in points]
    ys = [p["expected_strokes"] for p in points]
    if distance_yd <= xs[0]:
        return ys[0]
    if distance_yd >= xs[-1]:
        return ys[-1]
    for i in range(len(xs) - 1):
        if distance_yd <= xs[i + 1]:
            t = (distance_yd - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] + t * (ys[i + 1] - ys[i])
    raise AssertionError("unreachable")


# ---- recommend.ts mirror ----


def split_point_yd(mean_carry_yd: float, sigma_short_yd: float, sigma_long_yd: float, m: float) -> float:
    """mu = meanCarryYd - m*(sigmaLongYd - sigmaShortYd). See the mean/mode correctness fix in
    API_SPEC.md §4.1 -- never split at mean_carry_yd directly."""
    return mean_carry_yd - m * (sigma_long_yd - sigma_short_yd)


def loss_distance(distance_to_pin_yd: float, carry_yd: float) -> float:
    """Phase 1's deliberate, documented simplification: symmetric around the pin. See
    API_SPEC.md §4.1's discussion of why this is a documented limitation, not an accident."""
    return abs(distance_to_pin_yd - carry_yd)


def club_expected_strokes(
    model: dict,
    mean_carry_yd: float,
    sigma_short_yd: float,
    sigma_long_yd: float,
    distance_to_pin_yd: float,
    handicap_band: str,
    next_lie_category: str = "Fairway",
) -> float:
    q = model["quadrature"]
    nodes, weights = q["nodes"], q["weights"]
    # m MUST come from the shipped quadrature itself (sum(weights*nodes)), not from the separate
    # closed-form priors.half_t_first_moment -- using the exact analytic value here while
    # integrating with the (necessarily approximate, finite-node) quadrature makes split_point_yd
    # and the integral algebraically INCONSISTENT by exactly (m_quadrature - m_analytic), which no
    # amount of node-count tuning can fully close. Deriving m from the same arrays used for the
    # integration makes "integrating the split density recovers mean_carry_yd" an exact identity
    # (see contracts/model-v1.schema.json's quadrature description, and
    # test_every_carry_prior_mean_is_recovered_via_real_split_point_correction, which is what
    # caught this using half_t_first_moment here instead). half_t_first_moment is still useful --
    # as a SEPARATE check that the quadrature itself was constructed correctly, never as the value
    # fed into split_point_yd.
    m = sum(w * x for w, x in zip(weights, nodes))
    mu = split_point_yd(mean_carry_yd, sigma_short_yd, sigma_long_yd, m)

    w_short = sigma_short_yd / (sigma_short_yd + sigma_long_yd)
    w_long = sigma_long_yd / (sigma_short_yd + sigma_long_yd)

    short_sum = 0.0
    long_sum = 0.0
    for node, weight in zip(nodes, weights):
        carry_short = mu - sigma_short_yd * node
        carry_long = mu + sigma_long_yd * node
        short_sum += weight * expected_strokes(
            model, handicap_band, next_lie_category, loss_distance(distance_to_pin_yd, carry_short)
        )
        long_sum += weight * expected_strokes(
            model, handicap_band, next_lie_category, loss_distance(distance_to_pin_yd, carry_long)
        )
    return w_short * short_sum + w_long * long_sum


@dataclass
class BagClub:
    club_id: str
    club_class: str
    calibrated_carry_yd: float | None = None


@dataclass
class ClubRecommendation:
    club_id: str
    club_class: str
    expected_strokes: float
    strokes_gap_from_best: float
    carry_estimate: dict = field(default_factory=dict)


def recommend(
    model: dict,
    distance_to_pin_yd: float,
    elevation_change_yd: float,
    wind_speed_mps: float | None,
    wind_alpha_deg: float | None,
    temp_c: float,
    altitude_ft: float,
    pressure_hpa: float,
    humidity_pct: float,
    lie: str,
    handicap_band: str,
    bag: list[BagClub],
    round_type: str,
    swing_type: str,
) -> dict:
    from caddybot_ml import ballistics

    if distance_to_pin_yd <= 0:
        raise ScoringError("NEGATIVE_DISTANCE", "distanceToPinYd must be > 0")
    for name, val in [
        ("distanceToPinYd", distance_to_pin_yd),
        ("elevationChangeYd", elevation_change_yd),
        ("tempC", temp_c),
        ("altitudeFt", altitude_ft),
        ("pressureHpa", pressure_hpa),
        ("humidityPct", humidity_pct),
    ]:
        _require_finite(name, val)
    if lie not in LIE_VALUES:
        raise ScoringError("UNKNOWN_ENUM", f"unknown lie {lie}", "lie", lie)
    if not bag:
        raise ScoringError("EMPTY_BAG", "bag must be non-empty")

    excluded = DEFAULT_LIE_FEASIBILITY[lie]
    feasible = [c for c in bag if c.club_class not in excluded]
    if not feasible:
        raise ScoringError("EMPTY_BAG", f"no feasible clubs for lie={lie}")

    lie_bucket = lie_to_bucket(lie)

    plays_like_yd, breakdown = ballistics.plays_like_yardage(
        distance_to_pin_yd, elevation_change_yd, wind_speed_mps, wind_alpha_deg,
        temp_c, altitude_ft, pressure_hpa, humidity_pct,
    )

    scored: list[ClubRecommendation] = []
    for bag_club in feasible:
        prior = next(
            p
            for p in model["carry_priors"]
            if p["club_class"] == bag_club.club_class
            and p["handicap_band"] == handicap_band
            and p["lie_bucket"] == lie_bucket
        )
        mean_carry = (
            bag_club.calibrated_carry_yd if bag_club.calibrated_carry_yd is not None else prior["mean_carry_yd"]
        )

        # Per-club live-condition adjustment (elevation + wind), applied to the TARGET distance
        # this club must cover -- recommend.ts does the real per-club math directly rather than
        # reusing the single reference-club plays_like_yd (API_SPEC.md §2.5).
        elevation_delta = ballistics.elevation_adjustment_yd(elevation_change_yd, bag_club.club_class)
        if wind_speed_mps is not None:
            head_mps, cross_mps = ballistics.wind_components_from_relative(wind_speed_mps, wind_alpha_deg or 0.0)
            wind_delta = ballistics.wind_delta_yd(mean_carry, bag_club.club_class, head_mps, cross_mps)
        else:
            wind_delta = 0.0
        adjusted_target_yd = distance_to_pin_yd + elevation_delta - wind_delta

        es = club_expected_strokes(
            model,
            mean_carry,
            prior["sigma_short_yd"],
            prior["sigma_long_yd"],
            adjusted_target_yd,
            handicap_band,
        )
        scored.append(
            ClubRecommendation(
                club_id=bag_club.club_id,
                club_class=bag_club.club_class,
                expected_strokes=es,
                strokes_gap_from_best=0.0,
                carry_estimate={
                    "meanYd": mean_carry,
                    "sigmaShortYd": prior["sigma_short_yd"],
                    "sigmaLongYd": prior["sigma_long_yd"],
                },
            )
        )

    scored.sort(key=lambda c: c.expected_strokes)
    best = scored[0].expected_strokes
    for c in scored:
        # NOT rounded: rounding to a fixed precision here (as an earlier version did)
        # silently capped golden-fixture parity sensitivity at that precision. Full precision
        # belongs all the way through the scoring layer; rounding for display (e.g.
        # "0.02 strokes") is the UI layer's concern, not this layer's.
        c.strokes_gap_from_best = c.expected_strokes - best

    top = scored[: min(3, len(scored))]

    return {
        "recommended": _to_camel(top[0]),
        "alternatives": [_to_camel(c) for c in top[1:]],
        "playsLikeYd": plays_like_yd,
        "breakdown": {
            "baseDistanceYd": breakdown.base_distance_yd,
            "elevationDeltaYd": breakdown.elevation_delta_yd,
            "windDeltaYd": breakdown.wind_delta_yd,
            "altitudeTempDeltaYd": breakdown.altitude_temp_delta_yd,
            "summaryLine": breakdown.summary_line,
            "factors": breakdown.factors,
        },
        "windAssumedCalm": wind_speed_mps is None,
        "modelVersion": model["model_version"],
    }


def _to_camel(c: ClubRecommendation) -> dict:
    return {
        "clubId": c.club_id,
        "clubClass": c.club_class,
        "expectedStrokes": c.expected_strokes,  # full precision -- see recommend()'s comment above
        "strokesGapFromBest": c.strokes_gap_from_best,
        "carryEstimate": c.carry_estimate,
    }
