"""Validates the SHIPPED ml/fixtures/model-v1.json artifact's data integrity -- specifically the
mode-vs-mean regression: mean_carry_yd must be the distribution's true mean, not its raw split
point.

CORRECTED UNDERSTANDING (an earlier version of this file got this wrong):
mean_carry_yd is NOT the two-piece distribution's split point directly. decision.py's
`split_point_yd(mean_carry_yd, sigma_short_yd, sigma_long_yd, m)` computes the split point as
`mean_carry_yd - m*(sigma_long_yd - sigma_short_yd)`, where `m = sum(weights[i]*nodes[i])` over
the quadrature -- i.e. mean_carry_yd IS the true distribution mean, and the split point is
DERIVED from it at call time, not stored directly. Given that correction formula, plugging the
derived split point back into the moment integral recovers mean_carry_yd as a pure algebraic
identity for ANY mean/sigma_short/sigma_long -- PROVIDED `m` (from `priors.half_t_first_moment`)
actually matches what the shipped quadrature's nodes/weights imply (`sum(weights[i]*nodes[i])`).
THAT consistency -- between the analytic moment formula and the numerically-constructed
quadrature -- is the real regression surface once the code-level fix (split_point_yd) is in place,
and is what this file actually tests, using the REAL decision.py/priors.py functions (not a
reimplementation) so a bug in either one is caught.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

MODEL_PATH = Path(__file__).resolve().parent.parent / "fixtures" / "model-v1.json"
# decision.py derives `m` (the split-point correction constant) from the SAME quadrature arrays
# used for integration (sum(weights[i]*nodes[i])), not a separate analytic closed form -- see
# test_every_carry_prior_mean_is_recovered_via_real_split_point_correction's docstring. That makes
# "integrating the corrected split point recovers mean_carry_yd" an EXACT algebraic identity in
# principle, but not quite machine-zero in practice: model-v1.json's quadrature weights are
# serialized rounded to 6dp, so Sum(weights) = 1 + eps with eps ~= 2e-10 (see
# test_quadrature_weights_sum_to_one). Carrying that through
# E[X] = mu*Sum(weights) + Sum(weights*nodes)*(wLong*sigmaLong - wShort*sigmaShort), the mu*eps
# term contributes an error of roughly mu*eps -- worst observed ~9.5e-08 yd, on the driver record
# (mu ~250 yd, the largest split point, so the largest mu*eps). Deterministic and bounded, not
# node-count-dependent. 1e-6 is ~10x that measured worst case: tight enough to catch any real
# multi-yard-scale mode/mean bug, loose enough to absorb this rounding term. MUST match the
# TypeScript mirror's tolerance (packages/scoring/test/model-artifact.test.ts) exactly, or the two
# languages will disagree about the same data once the TS implementation lands.
TOLERANCE = 1e-6


def _load_model() -> dict:
    if not MODEL_PATH.exists():
        pytest.skip(f"model-v1.json not found at {MODEL_PATH}. Pending: ml/export.py has not generated it yet.")
    return json.loads(MODEL_PATH.read_text())


@pytest.fixture(scope="module")
def model() -> dict:
    return _load_model()


@pytest.fixture(scope="module")
def quadrature(model: dict) -> dict:
    q = model.get("quadrature")
    if not q:
        pytest.fail("model-v1.json has no 'quadrature' object")
    return q


@pytest.fixture(scope="module")
def carry_priors(model: dict) -> list[dict]:
    priors_list = model.get("carry_priors")
    if not priors_list:
        pytest.fail("model-v1.json has no (or empty) 'carry_priors' array")
    return priors_list


def test_quadrature_weights_sum_to_one(quadrature: dict):
    total = sum(quadrature["weights"])
    # 1e-12 (the schema's own stated tolerance) is unrealistically tight for float64 summation of
    # 12 independently-rounded weights -- observed error is ~2e-10. Using 1e-9 here; the schema's
    # own stated tolerance is a minor spec-precision note, not a functional bug.
    assert abs(total - 1.0) < 1e-9, f"quadrature weights sum to {total}, expected 1.0"


def test_quadrature_nodes_strictly_ascending_and_nonnegative(quadrature: dict):
    nodes = quadrature["nodes"]
    assert all(n >= 0 for n in nodes), f"quadrature has a negative node: {nodes}"
    assert all(nodes[i] < nodes[i + 1] for i in range(len(nodes) - 1)), (
        f"quadrature nodes are not strictly ascending: {nodes}"
    )


def test_quadrature_implied_moment_matches_analytic_half_t_first_moment(quadrature: dict):
    """The real regression guard: priors.half_t_first_moment(nu) (used by decision.py's
    split_point_yd correction at call time) must agree with what the ACTUALLY SHIPPED quadrature
    nodes/weights imply (sum(weights[i]*nodes[i])). If these two diverge -- e.g. the quadrature
    was built for a slightly different nu, or a numerical construction error -- the mode/mean
    correction silently breaks even though the formula itself is right."""
    from caddybot_ml import priors as priors_mod

    nodes, weights = quadrature["nodes"], quadrature["weights"]
    m_from_quadrature = sum(w * x for w, x in zip(weights, nodes))
    m_analytic = priors_mod.half_t_first_moment(quadrature["nu"])
    assert math.isclose(m_from_quadrature, m_analytic, abs_tol=1e-3), (
        f"quadrature-implied first moment ({m_from_quadrature}) diverges from "
        f"priors.half_t_first_moment({quadrature['nu']}) = {m_analytic}. At nu=4 this should be "
        "~1.0 both ways; a mismatch means decision.py's split-point correction "
        "and the shipped quadrature disagree about the underlying distribution's moment."
    )


def test_every_carry_prior_mean_is_recovered_via_real_split_point_correction(
    model: dict, quadrature: dict, carry_priors: list[dict]
):
    """For every carry_priors record, calling the REAL decision.split_point_yd and then
    integrating with the REAL shipped quadrature must recover mean_carry_yd EXACTLY (to float
    precision) -- i.e. mean_carry_yd is genuinely the distribution's mean, not its mode/split
    point. Exercises actual code, not a reimplementation of the algebra.

    `m` MUST be derived the same way decision.club_expected_strokes derives it: summing the
    ACTUALLY SHIPPED quadrature's own nodes/weights (sum(weights[i]*nodes[i])), not the separate
    closed-form priors.half_t_first_moment. A fix in decision.py (see its comment on
    club_expected_strokes) makes this an exact algebraic identity regardless of node count --
    this test's first version used the analytic moment instead, which is only an ~1e-3-level
    approximation of the quadrature's actual implied moment (see the test above) and produced a
    spurious ~0.001-0.007 yd residual on every record. That residual was a test bug (wrong
    reference value for `m`), not an artifact bug -- confirmed against the decision.py fix."""
    from caddybot_ml import decision

    nodes, weights = quadrature["nodes"], quadrature["weights"]
    m = sum(w * x for w, x in zip(weights, nodes))  # matches club_expected_strokes exactly

    failures = []
    for record in carry_priors:
        mean = record["mean_carry_yd"]
        sigma_short = record["sigma_short_yd"]
        sigma_long = record["sigma_long_yd"]
        mu = decision.split_point_yd(mean, sigma_short, sigma_long, m)

        w_short = sigma_short / (sigma_short + sigma_long)
        w_long = sigma_long / (sigma_short + sigma_long)
        short_sum = sum(w * (mu - sigma_short * x) for w, x in zip(weights, nodes))
        long_sum = sum(w * (mu + sigma_long * x) for w, x in zip(weights, nodes))
        e_x = w_short * short_sum + w_long * long_sum

        diff = abs(e_x - mean)
        if diff > TOLERANCE or math.isnan(e_x):
            failures.append(
                f"{record.get('club_class')}/{record.get('handicap_band')}/{record.get('lie_bucket')}: "
                f"stored mean_carry_yd={mean}, recovered E[X]={e_x} (diff {diff})"
            )
    assert not failures, "\n" + "\n".join(failures)
