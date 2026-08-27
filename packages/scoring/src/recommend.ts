/**
 * Stage 2 decision layer. Mirrors ml/src/caddybot_ml/decision.py's recommend()/club_expected_strokes()
 * literally. Recommends from the DISTRIBUTION, not the mean (CLAUDE.md rule 5) -- verified by
 * executing ml/tests/test_recommend_distribution.py against the Python mirror before this file
 * was trusted; see that test and API_SPEC.md section 4.1 for the worked example.
 *
 * No Monte Carlo, no sampling, no RNG anywhere in this file: cross-language RNG parity is
 * unachievable, so every candidate club's expected value is a fixed-length weighted sum against
 * model.quadrature's shipped nodes/weights.
 */

import { playsLikeYardage, elevationAdjustmentYd, windComponentsFromRelative, windDeltaYd } from "./physics.js";
import { expectedStrokes } from "./strokes.js";
import type {
  BagClub,
  ClubClass,
  HandicapBand,
  Lie,
  ModelV1,
  RoundType,
  StrokesLieCategory,
  SwingType,
} from "./types.js";
import {
  ScoringError,
  isHandicapBand,
  isLie,
  isRoundType,
  isSwingType,
  lieToBucket,
  requireFinite,
  requirePositiveDistance,
} from "./types.js";

// ---------------------------------------------------------------------------------------------
// 4.2 Lie feasibility (hard constraint on the action set)
// ---------------------------------------------------------------------------------------------

export interface LieFeasibilityRule {
  lie: Lie;
  excludedClubClasses: ClubClass[];
}

const LONG_CLUBS: ClubClass[] = [
  "driver",
  "wood_3",
  "wood_5",
  "hybrid_2",
  "hybrid_3",
  "hybrid_4",
  "hybrid_5",
  "iron_2",
  "iron_3",
  "iron_4",
];

export const DEFAULT_LIE_FEASIBILITY: LieFeasibilityRule[] = [
  { lie: "tee", excludedClubClasses: [] },
  { lie: "fairway", excludedClubClasses: [] },
  { lie: "light_rough", excludedClubClasses: [] },
  { lie: "heavy_rough", excludedClubClasses: ["driver", "wood_3", "wood_5"] },
  { lie: "bunker", excludedClubClasses: [...LONG_CLUBS] },
  { lie: "trouble", excludedClubClasses: [...new Set([...LONG_CLUBS, "wood_5", "hybrid_5"])] as ClubClass[] },
];

function excludedClubsForLie(lie: Lie): Set<ClubClass> {
  const rule = DEFAULT_LIE_FEASIBILITY.find((r) => r.lie === lie);
  if (!rule) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown lie: ${lie}`, "lie", lie);
  }
  return new Set(rule.excludedClubClasses);
}

// ---------------------------------------------------------------------------------------------
// 4.1 The integral
// ---------------------------------------------------------------------------------------------

/**
 * m MUST come from the shipped quadrature itself (sum(weights[i]*nodes[i])), not from a separate
 * closed-form moment formula -- using an externally-computed exact value here while integrating
 * with the (necessarily approximate, finite-node) quadrature makes splitPointYd and the integral
 * algebraically INCONSISTENT by exactly the gap between the two. Deriving m from the same arrays
 * used for the integration makes "integrating the split density recovers meanCarryYd" an exact
 * identity regardless of node count. (This exact inconsistency was found by ml/tests -- the
 * Python mirror originally used the closed-form shortcut and was corrected; this file was written
 * to match the corrected version from the start.)
 */
function quadratureFirstMoment(model: ModelV1): number {
  const { nodes, weights } = model.quadrature;
  let m = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const w = weights[i];
    if (n === undefined || w === undefined) continue;
    m += w * n;
  }
  return m;
}

/** mu = meanCarryYd - m*(sigmaLongYd - sigmaShortYd). See CarryPrior.meanCarryYd's doc comment
 * in types.ts -- never split at meanCarryYd directly. */
export function splitPointYd(meanCarryYd: number, sigmaShortYd: number, sigmaLongYd: number, m: number): number {
  return meanCarryYd - m * (sigmaLongYd - sigmaShortYd);
}

/**
 * Phase 1's deliberate, documented simplification: symmetric around the pin. Coming up short and
 * flying the green are NOT equivalent misses in real golf (docs/architecture.md section 9 names
 * "% of approaches finishing short" as a headline metric precisely because amateurs' costly miss
 * is short). This symmetry is the main force that could pull argmin_c back toward mean-matching
 * behavior -- the two-piece distribution's own short-side weighting still does real work (see
 * ml/tests/test_recommend_distribution.py's passing regression test), but a true short-side
 * stroke penalty would sharpen this further and is the first thing dispersion modeling should add
 * in a later phase, ahead of lateral/hazard modeling.
 */
export function lossDistance(distanceToPinYd: number, carryYd: number): number {
  return Math.abs(distanceToPinYd - carryYd);
}

function clubExpectedStrokes(
  model: ModelV1,
  meanCarryYd: number,
  sigmaShortYd: number,
  sigmaLongYd: number,
  distanceToPinYd: number,
  handicapBand: HandicapBand,
  nextLieCategory: StrokesLieCategory = "Fairway",
): number {
  const { nodes, weights } = model.quadrature;
  const m = quadratureFirstMoment(model);
  const mu = splitPointYd(meanCarryYd, sigmaShortYd, sigmaLongYd, m);

  const wShort = sigmaShortYd / (sigmaShortYd + sigmaLongYd);
  const wLong = sigmaLongYd / (sigmaShortYd + sigmaLongYd);

  let shortSum = 0;
  let longSum = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const weight = weights[i];
    if (node === undefined || weight === undefined) continue;
    const carryShort = mu - sigmaShortYd * node;
    const carryLong = mu + sigmaLongYd * node;
    shortSum += weight * expectedStrokes(model, {
      handicapBand,
      lieCategory: nextLieCategory,
      distanceYd: lossDistance(distanceToPinYd, carryShort),
    });
    longSum += weight * expectedStrokes(model, {
      handicapBand,
      lieCategory: nextLieCategory,
      distanceYd: lossDistance(distanceToPinYd, carryLong),
    });
  }
  return wShort * shortSum + wLong * longSum;
}

// ---------------------------------------------------------------------------------------------
// 4.3 Public interface
// ---------------------------------------------------------------------------------------------

export interface RecommendInput {
  model: ModelV1;
  distanceToPinYd: number;
  elevationChangeYd: number;
  wind: { speedMps: number; alphaDeg: number } | null;
  tempC: number;
  altitudeFt: number;
  pressureHpa: number;
  humidityPct: number;
  lie: Lie;
  handicapBand: HandicapBand;
  bag: BagClub[];
  roundType: RoundType;
  swingType: SwingType;
}

export interface ClubRecommendation {
  clubId: string;
  clubClass: ClubClass;
  expectedStrokes: number;
  strokesGapFromBest: number;
  carryEstimate: { meanYd: number; sigmaShortYd: number; sigmaLongYd: number };
}

export interface RecommendResult {
  recommended: ClubRecommendation;
  alternatives: ClubRecommendation[];
  playsLikeYd: number;
  breakdown: import("./physics.js").PlaysLikeBreakdown;
  windAssumedCalm: boolean;
  modelVersion: string;
}

export function recommend(input: RecommendInput): RecommendResult {
  requirePositiveDistance("distanceToPinYd", input.distanceToPinYd);
  requireFinite("elevationChangeYd", input.elevationChangeYd);
  requireFinite("tempC", input.tempC);
  requireFinite("altitudeFt", input.altitudeFt);
  requireFinite("pressureHpa", input.pressureHpa);
  requireFinite("humidityPct", input.humidityPct);
  if (!isLie(input.lie)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown lie: ${String(input.lie)}`, "lie", input.lie);
  }
  if (!isHandicapBand(input.handicapBand)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown handicapBand: ${String(input.handicapBand)}`, "handicapBand", input.handicapBand);
  }
  if (!isRoundType(input.roundType)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown roundType: ${String(input.roundType)}`, "roundType", input.roundType);
  }
  if (!isSwingType(input.swingType)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown swingType: ${String(input.swingType)}`, "swingType", input.swingType);
  }
  if (!input.bag || input.bag.length === 0) {
    throw new ScoringError("EMPTY_BAG", "bag must be non-empty");
  }

  const excluded = excludedClubsForLie(input.lie);
  const feasible = input.bag.filter((c) => !excluded.has(c.clubClass));
  if (feasible.length === 0) {
    throw new ScoringError("EMPTY_BAG", `no feasible clubs for lie=${input.lie}`, "lie", input.lie);
  }

  const lieBucket = lieToBucket(input.lie);

  const { playsLikeYd, breakdown } = playsLikeYardage({
    distanceToPinYd: input.distanceToPinYd,
    elevationChangeYd: input.elevationChangeYd,
    wind: input.wind,
    tempC: input.tempC,
    altitudeFt: input.altitudeFt,
    pressureHpa: input.pressureHpa,
    humidityPct: input.humidityPct,
  });

  const scored: (ClubRecommendation & { _sort: number })[] = feasible.map((bagClub) => {
    const prior = input.model.carryPriors.find(
      (p) =>
        p.clubClass === bagClub.clubClass &&
        p.handicapBand === input.handicapBand &&
        p.lieBucket === lieBucket,
    );
    if (!prior) {
      throw new ScoringError(
        "MODEL_SHAPE_INVALID",
        `no carry prior for ${bagClub.clubClass}/${input.handicapBand}/${lieBucket}`,
      );
    }

    const meanCarry = bagClub.calibratedCarryYd ?? prior.meanCarryYd;

    // Per-club live-condition adjustment (elevation + wind), applied directly rather than
    // reusing the single reference-club playsLikeYd (API_SPEC.md section 2.5).
    const elevationDelta = elevationAdjustmentYd(input.elevationChangeYd, bagClub.clubClass);
    let windDelta = 0;
    if (input.wind !== null) {
      const { headMps, crossMps } = windComponentsFromRelative(input.wind.speedMps, input.wind.alphaDeg);
      windDelta = windDeltaYd(meanCarry, bagClub.clubClass, headMps, crossMps);
    }
    const adjustedTargetYd = input.distanceToPinYd + elevationDelta - windDelta;

    const es = clubExpectedStrokes(
      input.model,
      meanCarry,
      prior.sigmaShortYd,
      prior.sigmaLongYd,
      adjustedTargetYd,
      input.handicapBand,
    );

    return {
      clubId: bagClub.clubId,
      clubClass: bagClub.clubClass,
      expectedStrokes: es,
      strokesGapFromBest: 0,
      carryEstimate: { meanYd: meanCarry, sigmaShortYd: prior.sigmaShortYd, sigmaLongYd: prior.sigmaLongYd },
      _sort: es,
    };
  });

  scored.sort((a, b) => a._sort - b._sort);
  const best = scored[0];
  if (best === undefined) {
    throw new ScoringError("EMPTY_BAG", "no scored clubs");
  }
  for (const c of scored) {
    c.strokesGapFromBest = c.expectedStrokes - best.expectedStrokes;
  }

  const top = scored.slice(0, Math.min(3, scored.length)).map(({ _sort: _drop, ...rest }) => rest);
  const [recommended, ...alternatives] = top;
  if (recommended === undefined) {
    throw new ScoringError("EMPTY_BAG", "no scored clubs");
  }

  return {
    recommended,
    alternatives,
    playsLikeYd,
    breakdown,
    windAssumedCalm: input.wind === null,
    modelVersion: input.model.modelVersion,
  };
}
