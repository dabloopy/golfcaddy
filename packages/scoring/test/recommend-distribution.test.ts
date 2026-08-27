import { describe, it, expect, beforeAll } from "vitest";
import type { ClubClass, HandicapBand, LieBucket, StrokesLieCategory, ModelV1 } from "../src/types";
import type { RecommendInput, RecommendResult } from "../src/recommend";

// ---------------------------------------------------------------------------------------------
// Regression tests: correctness checks on the contract
// (docs/architecture/API_SPEC.md sections 1, 4). Two independent concerns:
//
// TEST 1 — "the mean must actually be the mean." carry_priors.mean_carry_yd is used as the
// two-piece distribution's split point. In that construction the split point is the MODE, not
// the mean, unless corrected: true mean = splitPoint + m*(sigmaLong - sigmaShort), where
// m = sum(weights[i] * nodes[i]) over the quadrature (m=1 at nu=4 for the documented
// construction). If mean_carry_yd is stored as the raw split point without that correction, every
// club's real distribution mean silently drifts from its documented mean by up to sigma_long -
// sigma_short yards. This file (see model-artifact.test.ts, sibling file) checks the SHIPPED
// artifact; this file's own tests operate on model objects THIS TEST constructs, so they don't
// depend on ml/fixtures/model-v1.json existing yet.
//
// TEST 2 — CLAUDE.md rule 5: "recommend from the distribution, not the mean... 'hit the club
// whose average equals the yardage' reproduces the amateur's biggest leak." This constructs a bag
// where the mean-matching club and the distribution-optimal club provably differ under a convex
// expected-strokes penalty, and asserts recommend() picks the distribution-optimal one. If it
// can't be made to differ, that's reported as a finding, not silently passed.
// ---------------------------------------------------------------------------------------------

// ClubClass/HandicapBand/LieBucket/StrokesLieCategory are imported from ../src/types above (real
// types, not hand-rolled duplicates): this file's local redeclarations
// were never checked against the real ones (test/ wasn't typechecked before tsconfig.test.json
// existed), so a real signature change wouldn't have been caught here.
const CLUB_CLASSES: ClubClass[] = [
  "driver", "wood_3", "wood_5",
  "hybrid_2", "hybrid_3", "hybrid_4", "hybrid_5",
  "iron_2", "iron_3", "iron_4", "iron_5", "iron_6", "iron_7", "iron_8", "iron_9",
  "wedge_pw", "wedge_gw", "wedge_sw", "wedge_lw",
];
const HANDICAP_BANDS: HandicapBand[] = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_plus"];
const LIE_BUCKETS: LieBucket[] = ["tee_fairway", "light_rough", "heavy_rough_bunker", "trouble"];
const LIE_CATEGORIES: StrokesLieCategory[] = ["Tee", "Fairway", "Rough", "Sand", "Recovery"];

// A rough per-class baseline carry (yards) so placeholder priors aren't absurd; exact values
// don't matter for combos this test doesn't exercise.
const BASELINE_CARRY_YD: Record<ClubClass, number> = {
  driver: 230, wood_3: 210, wood_5: 195,
  hybrid_2: 205, hybrid_3: 195, hybrid_4: 185, hybrid_5: 175,
  iron_2: 190, iron_3: 180, iron_4: 170, iron_5: 160, iron_6: 150, iron_7: 140, iron_8: 130, iron_9: 120,
  wedge_pw: 110, wedge_gw: 95, wedge_sw: 80, wedge_lw: 65,
};

// Convex-in-miss-distance expected-strokes curve. Deliberately steep so that a club with wide
// dispersion is punished much more than 2x a club with half the miss distance -- this is what
// makes matching the mean insufficient (CLAUDE.md rule 5): a tight, slightly-biased distribution
// can beat a wide, perfectly-centered one under any convex loss.
const DISTANCE_GRID_YD = [0, 5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200];
function convexExpectedStrokes(missYd: number): number {
  return 2.8 + 0.0018 * missYd * missYd;
}

function interpolateGrid(grid: { distanceYd: number; expectedStrokes: number }[], x: number): number {
  const sorted = [...grid].sort((a, b) => a.distanceYd - b.distanceYd);
  if (x <= sorted[0]!.distanceYd) return sorted[0]!.expectedStrokes;
  const last = sorted[sorted.length - 1]!;
  if (x >= last.distanceYd) return last.expectedStrokes;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (x >= a.distanceYd && x <= b.distanceYd) {
      const t = (x - a.distanceYd) / (b.distanceYd - a.distanceYd);
      return a.expectedStrokes + t * (b.expectedStrokes - a.expectedStrokes);
    }
  }
  throw new Error("unreachable");
}

// Fixed synthetic quadrature: valid per contracts/model-v1.schema.json (ascending, non-negative
// nodes; positive weights summing to 1), NOT claimed to be a precise Golub-Welsch half-t(4)
// construction -- this test is about recommend()'s ranking logic given ANY valid quadrature data,
// not about physics/statistical fidelity of the nodes themselves. (Node values match the shape of
// the real shipped ml/fixtures/model-v1.json quadrature; weights are an approximation.)
const NODES = [
  0.0122932919, 0.063976294, 0.1541566285, 0.2795826473, 0.43812677, 0.6304622342,
  0.8558887, 1.1235051, 1.4453263, 1.8443296, 2.3752728, 3.2,
];
const WEIGHTS = [0.06, 0.09, 0.11, 0.12, 0.12, 0.11, 0.1, 0.09, 0.07, 0.06, 0.04, 0.03];
const QUADRATURE_NU = 4;
// Analytic first moment of the half-Student-t(nu=4) density -- m = 2*sqrt(nu)*Gamma((nu+1)/2) /
// ((nu-1)*sqrt(pi)*Gamma(nu/2)) = 1.0 to float precision at nu=4. This is the `m` decision.ts
// (mirroring decision.py's split_point_yd) must use to derive the two-piece distribution's split
// point from meanCarryYd (the TRUE mean, per the mode/mean finding) -- see
// model-artifact.test.ts and ml/tests/test_model_artifact.py, which validate this against the
// real shipped quadrature.
const HALF_T4_FIRST_MOMENT = 1.0;

const TARGET_HANDICAP_BAND: HandicapBand = "10_14";
const TARGET_LIE_BUCKET: LieBucket = "tee_fairway";
// Not a separate constant: recommend.ts's Phase 1 decision layer always evaluates the resulting
// shot's expected-strokes against lieCategory "Fairway" (API_SPEC 4.1's documented next_lie_category
// default) -- expectedStrokesSurface below is built for every LIE_CATEGORIES entry anyway.
const DISTANCE_TO_PIN_YD = 150;

// Club "A": mean EXACTLY matches distanceToPinYd (the naive "distance calculator" choice), but
// with a large, heavily skewed short-side miss risk (sigmaShort=30 vs sigmaLong=5).
const CLUB_A: ClubClass = "iron_7";
const CLUB_A_MEAN = 150;
const CLUB_A_SIGMA_SHORT = 30;
const CLUB_A_SIGMA_LONG = 5;

// Club "B": mean is 5 yd short of the pin (NOT the mean-matching choice), but tight and
// symmetric (sigmaShort=sigmaLong=6).
const CLUB_B: ClubClass = "iron_8";
const CLUB_B_MEAN = 145;
const CLUB_B_SIGMA_SHORT = 6;
const CLUB_B_SIGMA_LONG = 6;

function buildCarryPrior(
  clubClass: ClubClass,
  handicapBand: HandicapBand,
  lieBucket: LieBucket,
  meanCarryYd: number,
  sigmaShortYd: number,
  sigmaLongYd: number
) {
  // BUG HISTORY (fixed after running the Python mirror against the real decision.py and finding
  // recommend() silently picked the generic baseline club instead of the crafted one): this used
  // to hardcode handicapBand/lieBucket to the TARGET_* constants instead of taking them as
  // parameters, so every record in the table -- regardless of which loop iteration produced it --
  // claimed to be (TARGET_HANDICAP_BAND, TARGET_LIE_BUCKET). That collapsed 456 intended-distinct
  // keys into duplicate groups, and a real recommend()'s `find`/`next`-style lookup would return
  // whichever record happens to be first in iteration order rather than the intended one.
  return {
    clubClass,
    handicapBand,
    lieBucket,
    meanCarryYd,
    sigmaShortYd,
    sigmaLongYd,
    nu: 4,
    lateralSigmaYd: 6,
  };
}

function buildSyntheticModel(): ModelV1 {
  const carryPriors: ReturnType<typeof buildCarryPrior>[] = [];
  for (const clubClass of CLUB_CLASSES) {
    for (const handicapBand of HANDICAP_BANDS) {
      for (const lieBucket of LIE_BUCKETS) {
        if (
          clubClass === CLUB_A &&
          handicapBand === TARGET_HANDICAP_BAND &&
          lieBucket === TARGET_LIE_BUCKET
        ) {
          carryPriors.push(buildCarryPrior(CLUB_A, handicapBand, lieBucket, CLUB_A_MEAN, CLUB_A_SIGMA_SHORT, CLUB_A_SIGMA_LONG));
        } else if (
          clubClass === CLUB_B &&
          handicapBand === TARGET_HANDICAP_BAND &&
          lieBucket === TARGET_LIE_BUCKET
        ) {
          carryPriors.push(buildCarryPrior(CLUB_B, handicapBand, lieBucket, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG));
        } else {
          const mean = BASELINE_CARRY_YD[clubClass];
          carryPriors.push(buildCarryPrior(clubClass, handicapBand, lieBucket, mean, 10, 10));
        }
      }
    }
  }

  const expectedStrokesSurface: { handicapBand: HandicapBand; lieCategory: StrokesLieCategory; distanceYd: number; expectedStrokes: number }[] = [];
  for (const handicapBand of HANDICAP_BANDS) {
    for (const lieCategory of LIE_CATEGORIES) {
      for (const distanceYd of DISTANCE_GRID_YD) {
        expectedStrokesSurface.push({ handicapBand, lieCategory, distanceYd, expectedStrokes: convexExpectedStrokes(distanceYd) });
      }
    }
  }

  const carryTotalSplit = Object.fromEntries(CLUB_CLASSES.map((c) => [c, 0.9])) as Record<ClubClass, number>;

  return {
    modelVersion: "v1",
    schemaVersion: "1.0.0",
    goldenFixtureSeed: 1,
    carryTotalSplit,
    carryPriors,
    expectedStrokesSurface,
    quadrature: {
      distribution: "half_student_t" as const,
      nu: QUADRATURE_NU,
      nodeCount: NODES.length,
      nodes: NODES,
      weights: WEIGHTS,
    },
  };
}

// Independent oracle, computed straight from API_SPEC.md section 4.1's documented formula, WITH
// the mode/mean split-point correction: mu = meanCarryYd -
// m*(sigmaLongYd - sigmaShortYd), NOT meanCarryYd used directly as the split point. NOT calling
// anything from packages/scoring/src, so it can't be wrong for the same reason the implementation
// under test might be wrong.
function oracleExpectedStrokes(
  distanceToPinYd: number,
  meanCarryYd: number,
  sigmaShortYd: number,
  sigmaLongYd: number,
  grid: { distanceYd: number; expectedStrokes: number }[]
): number {
  const mu = meanCarryYd - HALF_T4_FIRST_MOMENT * (sigmaLongYd - sigmaShortYd);
  const wShort = sigmaShortYd / (sigmaShortYd + sigmaLongYd);
  const wLong = sigmaLongYd / (sigmaShortYd + sigmaLongYd);
  let shortSum = 0;
  let longSum = 0;
  for (let i = 0; i < NODES.length; i++) {
    const node = NODES[i]!;
    const weight = WEIGHTS[i]!;
    shortSum += weight * interpolateGrid(grid, Math.abs(distanceToPinYd - (mu - sigmaShortYd * node)));
    longSum += weight * interpolateGrid(grid, Math.abs(distanceToPinYd - (mu + sigmaLongYd * node)));
  }
  return wShort * shortSum + wLong * longSum;
}

// RecommendInput/RecommendResult imported from ../src/recommend above (real types): the previous
// `(input: unknown) => {recommended: {clubId, expectedStrokes}, ...}` was
// both looser than the real signature (unsound: a function requiring RecommendInput isn't
// assignable to a variable typed to accept `unknown`) AND a partial duplicate of RecommendResult,
// so a real field rename wouldn't have been caught here since test/ was never typechecked
// before tsconfig.test.json existed.
let recommend: ((input: RecommendInput) => RecommendResult) | undefined;
let moduleLoadError: unknown;

beforeAll(async () => {
  try {
    const mod = await import("../src/recommend");
    recommend = mod.recommend;
  } catch (err) {
    moduleLoadError = err;
  }
});

function needRecommend() {
  if (!recommend) {
    throw new Error(
      "packages/scoring/src/recommend.ts does not export recommend() (API_SPEC.md section 4.3). " +
        `Pending: packages/scoring/src/recommend.ts does not export this yet. Underlying error: ${String(moduleLoadError)}`
    );
  }
  return recommend;
}

describe("recommend() does not degenerate to mean-matching (CLAUDE.md rule 5)", () => {
  it("sanity: the oracle itself shows the mean-matching club losing to the tighter, biased club", () => {
    const grid = DISTANCE_GRID_YD.map((d) => ({ distanceYd: d, expectedStrokes: convexExpectedStrokes(d) }));
    const eA = oracleExpectedStrokes(DISTANCE_TO_PIN_YD, CLUB_A_MEAN, CLUB_A_SIGMA_SHORT, CLUB_A_SIGMA_LONG, grid);
    const eB = oracleExpectedStrokes(DISTANCE_TO_PIN_YD, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG, grid);
    // This assertion is about the TEST's own construction, not the SUT -- confirms the scenario
    // is a real test of rule 5 before we even call recommend().
    expect(eB).toBeLessThan(eA);
    // ~0.89 as constructed (verified against the equivalent Python oracle in
    // ml/tests/test_recommend_distribution.py, cross-checked against the real decision.py) --
    // 0.7 is a safe margin below that, not a coin-flip threshold.
    expect(eA - eB).toBeGreaterThan(0.7);
  });

  it("recommend() picks the distribution-optimal club (B), not the mean-matching club (A)", () => {
    const fn = needRecommend();
    const model = buildSyntheticModel();
    const result = fn({
      model,
      distanceToPinYd: DISTANCE_TO_PIN_YD,
      elevationChangeYd: 0,
      wind: null,
      tempC: 15,
      altitudeFt: 0,
      pressureHpa: 1013,
      humidityPct: 50,
      lie: "fairway",
      handicapBand: TARGET_HANDICAP_BAND,
      bag: [
        { clubId: "club-a", clubClass: CLUB_A },
        { clubId: "club-b", clubClass: CLUB_B },
      ],
      roundType: "regulation_18",
      swingType: "full",
    });

    if (result.recommended.clubId === "club-a") {
      throw new Error(
        "FINDING: recommend() chose the mean-matching club (mean_carry_yd == " +
          "distanceToPinYd exactly) over a club with a lower independently-computed expected-" +
          "strokes value (oracle: club-b's E[strokes] is roughly 0.9 strokes lower). This means " +
          "Phase 1's decision layer is observationally equivalent to mean-matching on this " +
          "scenario -- CLAUDE.md rule 5 ('recommend from the distribution, not the mean') is not " +
          "actually satisfied."
      );
    }
    expect(result.recommended.clubId).toBe("club-b");
  });

  it("recommend()'s expectedStrokes for the winning club is close to the independent oracle", () => {
    const fn = needRecommend();
    const model = buildSyntheticModel();
    const grid = DISTANCE_GRID_YD.map((d) => ({ distanceYd: d, expectedStrokes: convexExpectedStrokes(d) }));
    const result = fn({
      model,
      distanceToPinYd: DISTANCE_TO_PIN_YD,
      elevationChangeYd: 0,
      wind: null,
      tempC: 15,
      altitudeFt: 0,
      pressureHpa: 1013,
      humidityPct: 50,
      lie: "fairway",
      handicapBand: TARGET_HANDICAP_BAND,
      bag: [
        { clubId: "club-a", clubClass: CLUB_A },
        { clubId: "club-b", clubClass: CLUB_B },
      ],
      roundType: "regulation_18",
      swingType: "full",
    });
    const oracleB = oracleExpectedStrokes(DISTANCE_TO_PIN_YD, CLUB_B_MEAN, CLUB_B_SIGMA_SHORT, CLUB_B_SIGMA_LONG, grid);
    expect(result.recommended.expectedStrokes).toBeCloseTo(oracleB, 1);
  });
});
