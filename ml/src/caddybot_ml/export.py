"""CLI entry point (`python -m caddybot_ml.export`): fits/tabulates everything in priors.py,
assembles model-v1.json, validates it against contracts/model-v1.schema.json, and generates
ml/fixtures/golden-v1.json. Local CLI only -- never imported at runtime (CLAUDE.md rule 3).
"""

from __future__ import annotations

import json
import random
from pathlib import Path

import jsonschema

from caddybot_ml import ballistics, decision, priors

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTRACTS_DIR = REPO_ROOT / "contracts"
FIXTURES_DIR = REPO_ROOT / "ml" / "fixtures"

MODEL_VERSION = "v1"
SCHEMA_VERSION = "1.0.0"
GOLDEN_FIXTURE_SEED = 20260826  # fixed and recorded in model-v1.json for reproducibility


def _round_and_renormalize_weights(weights: list[float], decimals: int = 10) -> list[float]:
    """Rounding each weight independently to `decimals` places (needed for a clean, bounded-size
    JSON artifact) reintroduces a tiny sum error (~1e-10; measured worst case was 9.5e-8 yd on the
    driver/0_4/tee_fairway carry_priors record, entirely explained by this rounding residual once
    decision.py derives its `m` from the SAME shipped array rather than a separate analytic
    formula -- see recommend.ts's splitPointYd doc comment). Push the
    entire residual onto the single largest weight (least relative distortion) so the STORED array
    sums to exactly 1.0 in float64, not just approximately -- both languages then inherit that
    exactness for free since they only ever read this array, never recompute it."""
    rounded = [round(w, decimals) for w in weights]
    residual = 1.0 - sum(rounded)
    max_i = max(range(len(rounded)), key=lambda i: rounded[i])
    rounded[max_i] = round(rounded[max_i] + residual, 15)
    return rounded


def build_model() -> dict:
    nodes, weights = priors.build_half_student_t_quadrature(priors.STUDENT_T_NU, priors.QUADRATURE_NODE_COUNT)
    return {
        "model_version": MODEL_VERSION,
        "schema_version": SCHEMA_VERSION,
        "golden_fixture_seed": GOLDEN_FIXTURE_SEED,
        "carry_total_split": priors.build_carry_total_split(),
        "carry_priors": priors.build_carry_priors(),
        "expected_strokes_surface": priors.build_expected_strokes_surface(),
        "quadrature": {
            "distribution": "half_student_t",
            "nu": priors.STUDENT_T_NU,
            "node_count": priors.QUADRATURE_NODE_COUNT,
            "nodes": [round(n, 10) for n in nodes],
            "weights": _round_and_renormalize_weights(weights),
        },
    }


def validate_model(model: dict) -> None:
    schema = json.loads((CONTRACTS_DIR / "model-v1.schema.json").read_text())
    jsonschema.validate(instance=model, schema=schema)

    # Structural invariants beyond what JSON Schema alone can express (documented in the schema's
    # carry_priors/expected_strokes_surface descriptions).
    expected_carry_keys = {
        (c, b, l)
        for c in priors.CLUB_CLASSES
        for b in priors.HANDICAP_BANDS
        for l in priors.LIE_BUCKETS
    }
    actual_carry_keys = {(r["club_class"], r["handicap_band"], r["lie_bucket"]) for r in model["carry_priors"]}
    assert actual_carry_keys == expected_carry_keys, "carry_priors missing/extra (club,band,lie) combinations"

    distances_by_group: dict[tuple[str, str], list[float]] = {}
    for r in model["expected_strokes_surface"]:
        key = (r["handicap_band"], r["lie_category"])
        distances_by_group.setdefault(key, []).append(r["distance_yd"])
    distance_sets = {tuple(sorted(v)) for v in distances_by_group.values()}
    assert len(distance_sets) == 1, "expected_strokes_surface distance_yd grid differs across groups"

    w_sum = sum(model["quadrature"]["weights"])
    assert abs(w_sum - 1.0) < 1e-9, f"quadrature weights must sum to 1.0, got {w_sum}"


def _passthrough(obj):
    """Identity traversal -- previously rounded floats to 6dp, which capped the golden-fixture
    parity gate's sensitivity at roughly half of its stated 1e-6 tolerance (measured max diff
    between the Python and TypeScript implementations was 4.995e-07, essentially the rounding
    bound, not real divergence -- meaning a subtle constant or intermediate-rounding difference
    smaller than ~5e-7 would have been invisible to the gate). Serializing at full float64
    precision instead (Python's json module already uses the shortest round-tripping repr for
    floats, so no explicit formatting is needed -- just don't round) lets a real divergence show
    up at ~1e-15 instead. Deterministic (repr of a given float64 bit pattern is fixed),
    Python-only (no cross-language mirroring risk -- TypeScript only ever reads these numbers,
    never regenerates them). Kept as
    a recursive traversal (rather than deleting the call sites) so structure stays identical if
    a future, different post-processing step is ever needed here."""
    if isinstance(obj, dict):
        return {k: _passthrough(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_passthrough(v) for v in obj]
    return obj


def _gen_plays_like_case(rng: random.Random, case_id: str) -> dict:
    distance = round(rng.uniform(60, 240), 2)
    elevation = round(rng.uniform(-25, 25), 2)
    has_wind = rng.random() < 0.85
    wind_speed = round(rng.uniform(0, 15), 3) if has_wind else None
    wind_alpha = round(rng.uniform(0, 360 - 1e-9), 2) if has_wind else None
    temp_c = round(rng.uniform(-5, 35), 2)
    altitude_ft = round(rng.uniform(0, 6500), 1)
    pressure = round(rng.uniform(980, 1030), 2)
    humidity = round(rng.uniform(5, 95), 1)

    plays_like_yd, breakdown = ballistics.plays_like_yardage(
        distance, elevation, wind_speed, wind_alpha, temp_c, altitude_ft, pressure, humidity
    )
    return {
        "id": case_id,
        "fn": "playsLikeYardage",
        "input": {
            "distanceToPinYd": distance,
            "elevationChangeYd": elevation,
            "wind": {"speedMps": wind_speed, "alphaDeg": wind_alpha} if has_wind else None,
            "tempC": temp_c,
            "altitudeFt": altitude_ft,
            "pressureHpa": pressure,
            "humidityPct": humidity,
        },
        "output": _passthrough(
            {
                "playsLikeYd": plays_like_yd,
                "breakdown": {
                    "baseDistanceYd": breakdown.base_distance_yd,
                    "elevationDeltaYd": breakdown.elevation_delta_yd,
                    "windDeltaYd": breakdown.wind_delta_yd,
                    "altitudeTempDeltaYd": breakdown.altitude_temp_delta_yd,
                },
            }
        ),
    }


_STANDARD_BAG: list[decision.BagClub] = [
    decision.BagClub(club_id=f"bag-{cc}", club_class=cc) for cc in priors.CLUB_CLASSES
]


def _gen_recommend_case(model: dict, rng: random.Random, case_id: str) -> dict:
    distance = round(rng.uniform(70, 230), 2)
    elevation = round(rng.uniform(-15, 15), 2)
    has_wind = rng.random() < 0.7
    wind_speed = round(rng.uniform(0, 12), 3) if has_wind else None
    wind_alpha = round(rng.uniform(0, 360 - 1e-9), 2) if has_wind else None
    temp_c = round(rng.uniform(0, 30), 2)
    altitude_ft = round(rng.uniform(0, 5000), 1)
    pressure = round(rng.uniform(990, 1025), 2)
    humidity = round(rng.uniform(10, 90), 1)
    lie = rng.choice(["tee", "fairway", "light_rough", "heavy_rough", "bunker"])
    band = rng.choice(priors.HANDICAP_BANDS)
    round_type = rng.choice(["regulation_18", "regulation_9", "par3_course", "range"])

    result = decision.recommend(
        model, distance, elevation, wind_speed, wind_alpha, temp_c, altitude_ft, pressure, humidity,
        lie, band, _STANDARD_BAG, round_type, "full",
    )
    return {
        "id": case_id,
        "fn": "recommend",
        "input": {
            "distanceToPinYd": distance,
            "elevationChangeYd": elevation,
            "wind": {"speedMps": wind_speed, "alphaDeg": wind_alpha} if has_wind else None,
            "tempC": temp_c,
            "altitudeFt": altitude_ft,
            "pressureHpa": pressure,
            "humidityPct": humidity,
            "lie": lie,
            "handicapBand": band,
            "bag": [{"clubId": c.club_id, "clubClass": c.club_class} for c in _STANDARD_BAG],
            "roundType": round_type,
            "swingType": "full",
        },
        "output": _passthrough(result),
    }


def build_golden_cases(model: dict, seed: int, count: int = 500) -> list[dict]:
    rng = random.Random(seed)  # local instance, not global random state -- deterministic per seed
    cases: list[dict] = []
    for i in range(count):
        case_id = f"case-{i:04d}"
        if i % 2 == 0:
            cases.append(_gen_plays_like_case(rng, case_id))
        else:
            cases.append(_gen_recommend_case(model, rng, case_id))
    cases.sort(key=lambda c: c["id"])
    return cases


def main() -> None:
    FIXTURES_DIR.mkdir(parents=True, exist_ok=True)

    model = build_model()
    validate_model(model)

    model_path = FIXTURES_DIR / "model-v1.json"
    model_path.write_text(json.dumps(model, indent=2, sort_keys=True) + "\n")

    cases = build_golden_cases(model, GOLDEN_FIXTURE_SEED)
    golden = {"modelVersion": MODEL_VERSION, "seed": GOLDEN_FIXTURE_SEED, "cases": cases}
    golden_path = FIXTURES_DIR / "golden-v1.json"
    golden_path.write_text(json.dumps(golden, indent=2, sort_keys=True) + "\n")

    print(f"wrote {model_path}")
    print(f"wrote {golden_path} ({len(cases)} cases)")


if __name__ == "__main__":
    main()
