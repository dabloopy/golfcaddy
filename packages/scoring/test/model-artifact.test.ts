import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------------------------------------
// Validates the SHIPPED ml/fixtures/model-v1.json artifact's data integrity -- mirrors
// ml/tests/test_model_artifact.py exactly (see that file's history/comments for the full story;
// summarized here since it went through two real corrections during development):
//
// 1. mean_carry_yd is the distribution's TRUE MEAN, not its two-piece split point. The split
//    point mu is DERIVED at call time: mu = meanCarryYd - m*(sigmaLongYd - sigmaShortYd), where
//    m = sum(weights[i]*nodes[i]) over the model's OWN shipped quadrature arrays -- NOT a
//    separate analytic closed-form moment. Using the analytic value instead of the quadrature's
//    own implied moment (this file's first version did) makes the identity only approximately
//    true (~1e-3-level residual), which is a fittable-tolerance test bug, not a real artifact bug
//    -- decision.py had exactly this bug and was fixed to derive m from the shipped
//    arrays, which is what this test now also does, restoring an exact identity.
//
// 2. TOLERANCE = 1e-6, not 1e-9 or 0.05 (both were tried and wrong -- the real
//    residual was measured directly against the shipped artifact). Even with `m` derived correctly, the result
//    isn't machine-zero: model-v1.json's quadrature weights are serialized rounded to 6dp, so
//    Sum(weights) = 1 + eps with eps ~= 2e-10 (see the weights-sum-to-1 test below). Carrying that
//    through E[X] = mu*Sum(weights) + Sum(weights*nodes)*(wLong*sigmaLong - wShort*sigmaShort),
//    the mu*eps term contributes an error of roughly mu*eps -- worst observed ~9.5e-08 yd, on the
//    driver record (largest mu). Deterministic and bounded, not node-count-dependent. 1e-6 is
//    ~10x that measured worst case. MUST match ml/tests/test_model_artifact.py's tolerance
//    exactly, or the two languages will disagree about the same data.
// ---------------------------------------------------------------------------------------------

const MODEL_PATH = join(__dirname, "..", "..", "..", "ml", "fixtures", "model-v1.json");
const TOLERANCE = 1e-6;

// The RAW on-disk artifact is snake_case (matches contracts/model-v1.schema.json's property
// names -- verified directly: `python3 -c "import json; print(list(json.load(open('ml/fixtures/
// model-v1.json')).keys()))"` prints ['carry_priors', 'carry_total_split', ...]), NOT the
// camelCase `ModelV1` TypeScript interface documented in API_SPEC.md section 1. This file's first
// version assumed camelCase and failed with "model.carryPriors is not iterable" against the real
// file. Reading the raw JSON here deliberately uses the actual on-disk field names, same as
// ml/tests/test_model_artifact.py does in Python (which never had this problem -- snake_case is
// idiomatic there). OPEN QUESTION, not resolved by this test: something must
// bridge snake_case (JSON Schema / the artifact) and camelCase (the documented TS interface) --
// either apps/mobile transforms keys on load, or packages/scoring accepts the raw snake_case
// shape and API_SPEC's ModelV1 needs updating. Flagged separately; not blocking this test, which
// only cares about the artifact's own internal consistency.
type CarryPrior = {
  club_class: string;
  handicap_band: string;
  lie_bucket: string;
  mean_carry_yd: number;
  sigma_short_yd: number;
  sigma_long_yd: number;
};

type ModelV1Raw = {
  carry_priors: CarryPrior[];
  quadrature: { nodes: number[]; weights: number[] };
};

function loadModel(): ModelV1Raw {
  if (!existsSync(MODEL_PATH)) {
    throw new Error(
      `model-v1.json not found at ${MODEL_PATH}. Pending: ml/export.py has not generated it yet. Expected red ` +
        "state, not a bug in this test."
    );
  }
  return JSON.parse(readFileSync(MODEL_PATH, "utf-8")) as ModelV1Raw;
}

// mu is the DERIVED split point (mean_carry_yd corrected by the quadrature-implied moment), not
// mean_carry_yd used directly -- see header comment point 1.
function expectedValueFromMean(
  meanCarryYd: number,
  sigmaShort: number,
  sigmaLong: number,
  nodes: number[],
  weights: number[]
): number {
  const m = weights.reduce((sum, w, i) => sum + w * nodes[i]!, 0);
  const mu = meanCarryYd - m * (sigmaLong - sigmaShort);
  const wShort = sigmaShort / (sigmaShort + sigmaLong);
  const wLong = sigmaLong / (sigmaShort + sigmaLong);
  let shortSum = 0;
  let longSum = 0;
  for (let i = 0; i < nodes.length; i++) {
    shortSum += weights[i]! * (mu - sigmaShort * nodes[i]!);
    longSum += weights[i]! * (mu + sigmaLong * nodes[i]!);
  }
  return wShort * shortSum + wLong * longSum;
}

describe("model-v1.json artifact integrity", () => {
  let model: ModelV1Raw | undefined;
  let loadError: unknown;
  try {
    model = loadModel();
  } catch (err) {
    loadError = err;
  }

  it("quadrature weights sum to 1.0 (+/- 1e-9)", () => {
    if (loadError) throw loadError;
    const total = model!.quadrature.weights.reduce((a, b) => a + b, 0);
    // Not the schema's own stated "+/- 1e-12": that's unrealistically tight for float64 summation
    // of many independently 6dp-rounded weights. Observed error is ~2e-10; 1e-9 comfortably
    // covers it while still being a meaningful check.
    expect(Math.abs(total - 1.0)).toBeLessThan(1e-9);
  });

  it("quadrature nodes are strictly ascending and non-negative", () => {
    if (loadError) throw loadError;
    const { nodes } = model!.quadrature;
    for (const n of nodes) expect(n).toBeGreaterThanOrEqual(0);
    for (let i = 1; i < nodes.length; i++) expect(nodes[i]!).toBeGreaterThan(nodes[i - 1]!);
  });

  it("every carry_priors record's mean_carry_yd is recovered via the split-point correction", () => {
    if (loadError) throw loadError;
    const { nodes, weights } = model!.quadrature;
    const failures: string[] = [];
    for (const record of model!.carry_priors) {
      const eX = expectedValueFromMean(record.mean_carry_yd, record.sigma_short_yd, record.sigma_long_yd, nodes, weights);
      const diff = Math.abs(eX - record.mean_carry_yd);
      if (diff > TOLERANCE) {
        failures.push(
          `${record.club_class}/${record.handicap_band}/${record.lie_bucket}: stored mean_carry_yd=` +
            `${record.mean_carry_yd}, recovered E[X]=${eX} (diff ${diff}). This is the mode-vs-mean ` +
            "bug: mean_carry_yd must be the true distribution mean, recovered via the split-point " +
            "correction, not used as the raw split point directly."
        );
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
