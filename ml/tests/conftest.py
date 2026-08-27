"""Shared pytest fixtures for ml/tests.

This file only wires up import paths and shared constants — it does not implement any physics.

Function names/signatures are per docs/architecture/API_SPEC.md. Python side names are NOT given
explicitly in that doc (only TypeScript names are) — this file assumes the conventional
snake_case mirror of each TS export (e.g. `playsLikeYardage` -> `plays_like_yardage`) and falls
back to a couple of alternates. If the real names in ml/src/caddybot_ml/ differ, only this file's
`_first_attr` candidate lists need updating, not every test file.
"""

from __future__ import annotations

import importlib
import json
import re
import sys
from pathlib import Path
from typing import Any

import pytest

ML_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ML_ROOT / "src"
FIXTURE_PATH = ML_ROOT / "fixtures" / "golden-v1.json"
MODEL_PATH = ML_ROOT / "fixtures" / "model-v1.json"

# Fallback: if ml/pyproject.toml hasn't wired up an editable install yet, make sure
# `import caddybot_ml` still works when running pytest directly from ml/. Once
# ml/pyproject.toml + `uv sync` handles this properly, this is a no-op (src dir already
# importable).
if str(SRC_DIR) not in sys.path and SRC_DIR.exists():
    sys.path.insert(0, str(SRC_DIR))


def _try_import(module_name: str):
    try:
        return importlib.import_module(module_name)
    except ModuleNotFoundError as err:
        pytest.skip(
            f"caddybot_ml module '{module_name}' not importable yet ({err}). "
            "Pending: ml/src/caddybot_ml/ not yet implemented, not a bug in this test."
        )


def _camel_to_snake(name: str) -> str:
    s1 = re.sub(r"(.)([A-Z][a-z]+)", r"\1_\2", name)
    return re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", s1).lower()


def _first_attr(module: Any, *names: str):
    for name in names:
        fn = getattr(module, name, None)
        if callable(fn):
            return fn
    return None


@pytest.fixture
def physics_module():
    """ml/src/caddybot_ml/ballistics.py, per API_SPEC.md section 2 (mirrors physics.ts)."""
    return _try_import("caddybot_ml.ballistics")


@pytest.fixture
def recommend_module():
    """ml/src/caddybot_ml/decision.py -- recommend.ts's Python mirror, per API_SPEC.md section 4."""
    for candidate in ("caddybot_ml.decision", "caddybot_ml.recommend", "caddybot_ml.ballistics", "caddybot_ml"):
        try:
            return importlib.import_module(candidate)
        except ModuleNotFoundError:
            continue
    pytest.skip(
        "No importable module found for recommend() (tried caddybot_ml.decision, "
        "caddybot_ml.recommend, caddybot_ml.ballistics, caddybot_ml). "
        "Pending: ml/src/caddybot_ml/ not yet implemented."
    )


@pytest.fixture
def decision_module():
    return _try_import("caddybot_ml.decision")


@pytest.fixture
def model_artifact() -> dict:
    """Loads ml/fixtures/model-v1.json -- the full model artifact `recommend()` needs as its
    first argument. Distinct from golden_fixture (ml/fixtures/golden-v1.json), which only records
    a `modelVersion` string, not the full model dict."""
    if not MODEL_PATH.exists():
        pytest.skip(
            f"model-v1.json not found at {MODEL_PATH}. Pending: ml/export.py has not generated "
            "it yet. Expected red/skip state, not a bug in this test."
        )
    return json.loads(MODEL_PATH.read_text())


@pytest.fixture
def wind_components_from_relative_fn(physics_module):
    fn = _first_attr(physics_module, "wind_components_from_relative", "windComponentsFromRelative")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized wind_components_from_relative "
            "function (API_SPEC.md 2.2). Confirm the real name in ml/src/caddybot_ml/ballistics.py "
            "and update ml/tests/conftest.py."
        )
    return fn


@pytest.fixture
def decompose_wind_fn(physics_module):
    fn = _first_attr(physics_module, "decompose_wind", "decomposeWind")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized decompose_wind function "
            "(API_SPEC.md 2.2). Confirm the real name in ml/src/caddybot_ml/ballistics.py."
        )
    return fn


@pytest.fixture
def elevation_adjustment_yd_fn(physics_module):
    fn = _first_attr(physics_module, "elevation_adjustment_yd", "elevationAdjustmentYd")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized elevation_adjustment_yd "
            "function (API_SPEC.md 2.3). Confirm the real name in ml/src/caddybot_ml/ballistics.py."
        )
    return fn


@pytest.fixture
def altitude_carry_gain_pct_fn(physics_module):
    fn = _first_attr(physics_module, "altitude_carry_gain_pct", "altitudeCarryGainPct")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized altitude_carry_gain_pct "
            "function (API_SPEC.md 2.4). Confirm the real name in ml/src/caddybot_ml/ballistics.py."
        )
    return fn


@pytest.fixture
def temperature_carry_gain_pct_fn(physics_module):
    fn = _first_attr(physics_module, "temperature_carry_gain_pct", "temperatureCarryGainPct")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized temperature_carry_gain_pct "
            "function (API_SPEC.md 2.4). Confirm the real name in ml/src/caddybot_ml/ballistics.py."
        )
    return fn


@pytest.fixture
def plays_like_fn(physics_module):
    fn = _first_attr(physics_module, "plays_like_yardage", "playsLikeYardage", "plays_like_distance")
    if fn is None:
        pytest.fail(
            "caddybot_ml.ballistics does not export a recognized plays_like_yardage function "
            "(API_SPEC.md 2.5). Confirm the real name in ml/src/caddybot_ml/ballistics.py."
        )
    return fn


@pytest.fixture
def recommend_fn(recommend_module):
    fn = _first_attr(recommend_module, "recommend")
    if fn is None:
        pytest.fail(
            "No module exports a recognized recommend() function (API_SPEC.md 4.3). Confirm the "
            "real module/function name in ml/src/caddybot_ml/ and update ml/tests/conftest.py."
        )
    return fn


@pytest.fixture
def golden_fixture() -> dict:
    """Loads ml/fixtures/golden-v1.json — the cross-language source of truth (CLAUDE.md rule #4).

    Generated by ml/export.py. Skips loudly (not silently) if the fixture doesn't exist yet.
    Shape per API_SPEC.md 6.1: {modelVersion, seed, cases: [{id, fn, input, output}, ...]}.
    """
    if not FIXTURE_PATH.exists():
        pytest.skip(
            f"Golden fixture not found at {FIXTURE_PATH}. Pending: ml/export.py has not generated "
            "ml/fixtures/golden-v1.json yet. Expected red/skip state, not a bug in this test."
        )
    raw = json.loads(FIXTURE_PATH.read_text())
    cases = raw.get("cases") if isinstance(raw, dict) else raw
    if not cases:
        pytest.fail(
            f"Golden fixture at {FIXTURE_PATH} parsed but contained no cases. Expected the shape "
            "documented in docs/architecture/API_SPEC.md section 6.1. If the real shape differs, "
            "this loader needs correcting."
        )
    return raw


@pytest.fixture
def golden_cases(golden_fixture) -> list[dict]:
    cases = golden_fixture.get("cases") if isinstance(golden_fixture, dict) else golden_fixture
    return cases


def resolve_fn_for_case(module_candidates: list[Any], fn_name: str):
    """Given the fixture's `fn` field (a TS-style camelCase name, e.g. "playsLikeYardage"), find
    the matching Python callable across the given modules by trying the exact name and its
    snake_case conversion."""
    snake = _camel_to_snake(fn_name)
    for module in module_candidates:
        for candidate_name in (snake, fn_name):
            fn = getattr(module, candidate_name, None)
            if callable(fn):
                return fn
    return None
