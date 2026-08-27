/**
 * Types for the @caddybot/scoring surface, mirrored from
 * docs/architecture/API_SPEC.md §1/§2.5/§4.
 *
 * This file is a TRANSCRIPTION of published type declarations and a
 * handful of pure enum-remapping helpers (lieToBucket, lieToStrokesCategory,
 * handicapToBand) — fixed lookup tables, not physics or decision math, so
 * they're safe to mirror locally under the binding rule that nothing in
 * this module may compute a recommendation or a physical adjustment. When
 * `@caddybot/scoring` is added as a workspace dependency, delete this file
 * and import these types/functions from there instead.
 */

// ---- enums (mirror contracts/*.schema.json exactly; contracts are normative) ----

/** Canonical lie. Categorical, not ordinal — CLAUDE.md. */
export type Lie = "tee" | "fairway" | "light_rough" | "heavy_rough" | "bunker" | "trouble";

/** The 4-bucket grouping used internally by carry_priors / physics-adjacent effects. */
export type LieBucket = "tee_fairway" | "light_rough" | "heavy_rough_bunker" | "trouble";

/** The 5-category Broadie grouping used by the expected-strokes surface. */
export type StrokesLieCategory = "Tee" | "Fairway" | "Rough" | "Sand" | "Recovery";

export function lieToBucket(lie: Lie): LieBucket {
  switch (lie) {
    case "tee":
    case "fairway":
      return "tee_fairway";
    case "light_rough":
      return "light_rough";
    case "heavy_rough":
    case "bunker":
      return "heavy_rough_bunker";
    case "trouble":
      return "trouble";
  }
}

export function lieToStrokesCategory(lie: Lie): StrokesLieCategory {
  switch (lie) {
    case "tee":
      return "Tee";
    case "fairway":
      return "Fairway";
    case "light_rough":
    case "heavy_rough":
      return "Rough";
    case "bunker":
      return "Sand";
    case "trouble":
      return "Recovery";
  }
}

export type ClubClass =
  | "driver"
  | "wood_3"
  | "wood_5"
  | "hybrid_2"
  | "hybrid_3"
  | "hybrid_4"
  | "hybrid_5"
  | "iron_2"
  | "iron_3"
  | "iron_4"
  | "iron_5"
  | "iron_6"
  | "iron_7"
  | "iron_8"
  | "iron_9"
  | "wedge_pw"
  | "wedge_gw"
  | "wedge_sw"
  | "wedge_lw";

export type HandicapBand = "0_4" | "5_9" | "10_14" | "15_19" | "20_24" | "25_plus";

export function handicapToBand(handicapIndex: number): HandicapBand {
  if (handicapIndex < 5) return "0_4";
  if (handicapIndex < 10) return "5_9";
  if (handicapIndex < 15) return "10_14";
  if (handicapIndex < 20) return "15_19";
  if (handicapIndex < 25) return "20_24";
  return "25_plus";
}

export type SwingType = "full" | "partial" | "punch" | "chip" | "pitch" | "putt";
export type RoundType = "regulation_18" | "regulation_9" | "par3_course" | "range";

// ---- wind (manual entry, target-relative — API_SPEC.md §2.2) ----

/** `alphaDeg` convention, exactly as physics.ts/windComponentsFromRelative
 * expects: 0 = wind is coming from directly ahead (headwind, hurts carry),
 * 90 = from the golfer's left (pure left-to-right cross), 180 = from
 * directly behind (tailwind, helps carry), 270 = from the golfer's right.
 * The WindDial component captures exactly this — no compass, no shot
 * bearing, no trig on the app side. `null` = "assumed calm" and must be
 * surfaced to the user as an explicit flag, never silently treated as 0. */
export type WindInput = { speedMps: number; alphaDeg: number } | null;

// ---- bag ----

/** One entry in the player's bag, as scoring functions consume it.
 * Persistence (SQLite/Drizzle) is this app's concern — see src/db/schema.ts
 * `clubs` table, which stores exactly these fields plus a display name. */
export interface BagClub {
  clubId: string;
  clubClass: ClubClass;
  /** Optional user-calibrated carry (from the onboarding 7-iron-carry
   * anchor, scaled to other clubs, or overwritten in bag.tsx). Omit to use
   * the population prior for (clubClass, handicapBand, lieBucket). */
  calibratedCarryYd?: number;
}

// ---- model artifact (parsed contracts/model-v1.schema.json) ----

export interface CarryPrior {
  clubClass: ClubClass;
  handicapBand: HandicapBand;
  lieBucket: LieBucket;
  meanCarryYd: number;
  sigmaShortYd: number;
  sigmaLongYd: number;
  nu: number;
  lateralSigmaYd: number;
}

export interface StrokesSurfacePoint {
  handicapBand: HandicapBand;
  lieCategory: StrokesLieCategory;
  distanceYd: number;
  expectedStrokes: number;
}

export interface HalfStudentTQuadrature {
  distribution: "half_student_t";
  nu: number;
  nodeCount: number;
  nodes: number[];
  weights: number[];
}

export interface ModelV1 {
  modelVersion: string;
  schemaVersion: string;
  goldenFixtureSeed: number;
  carryTotalSplit: Record<ClubClass, number>;
  carryPriors: CarryPrior[];
  expectedStrokesSurface: StrokesSurfacePoint[];
  quadrature: HalfStudentTQuadrature;
}

// ---- plays-like (display composite, API_SPEC.md §2.5) ----

export interface PlaysLikeBreakdown {
  baseDistanceYd: number;
  elevationDeltaYd: number;
  windDeltaYd: number;
  altitudeTempDeltaYd: number;
  /** e.g. "150 to the pin, +8 uphill, 6 mph into = plays 162." */
  summaryLine: string;
  /** Individual plain-English factors, air density collapsed to ONE line —
   * never split into humidity/pressure/temperature (CLAUDE.md). */
  factors: string[];
}

// ---- recommend() — Stage 2 decision layer, API_SPEC.md §4.3 ----

export interface ClubRecommendation {
  clubId: string;
  clubClass: ClubClass;
  expectedStrokes: number;
  /** 0 for the top recommendation. Real, unrounded — surface gaps under
   * ~0.02 honestly rather than hiding them (CLAUDE.md / TOSS_UP threshold
   * below). */
  strokesGapFromBest: number;
  carryEstimate: { meanYd: number; sigmaShortYd: number; sigmaLongYd: number };
}

export interface RecommendInput {
  model: ModelV1;
  distanceToPinYd: number;
  elevationChangeYd: number;
  wind: WindInput;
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

export interface RecommendResult {
  recommended: ClubRecommendation;
  /** Top 2-3 TOTAL including `recommended` — length is 1-2. */
  alternatives: ClubRecommendation[];
  playsLikeYd: number;
  breakdown: PlaysLikeBreakdown;
  windAssumedCalm: boolean;
  modelVersion: string;
}

/** Threshold below which two clubs' expected-strokes gap is treated as "a
 * toss-up" in the UI, per architecture.md §4 ("the gap is often 0.02
 * strokes and the user deserves to know it does not matter"). */
export const TOSS_UP_STROKES_THRESHOLD = 0.02;

// ---- errors (API_SPEC.md §1 "Error types") ----

export type ScoringErrorCode =
  | "INVALID_NUMBER"
  | "OUT_OF_RANGE"
  | "NEGATIVE_DISTANCE"
  | "UNKNOWN_ENUM"
  | "EMPTY_BAG"
  | "MODEL_SHAPE_INVALID";

export class ScoringError extends Error {
  readonly code: ScoringErrorCode;
  readonly field?: string;
  readonly value?: unknown;
  constructor(
    code: ScoringErrorCode,
    message: string,
    opts?: { field?: string; value?: unknown }
  ) {
    super(message);
    this.name = "ScoringError";
    this.code = code;
    this.field = opts?.field;
    this.value = opts?.value;
  }
}
