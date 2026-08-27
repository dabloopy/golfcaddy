/**
 * Shared types for @caddybot/scoring. Pure TypeScript -- NO react, react-native, or expo-*
 * imports anywhere in this package (CLAUDE.md's single most important constraint).
 *
 * Units are explicit suffixes on every field: _yd yards, _m metres, _mps metres/second,
 * _deg degrees, _c Celsius, _hpa hectopascals, _pct percent (0-100). See
 * docs/architecture/API_SPEC.md section 1 -- this file is a direct, literal implementation of
 * that spec; if the two ever disagree, the spec is normative and this file has drifted.
 */

// ---------------------------------------------------------------------------------------------
// Enums -- mirror contracts/*.schema.json exactly. Contracts are normative.
// ---------------------------------------------------------------------------------------------

/** Canonical lie. Categorical, not ordinal (CLAUDE.md) -- effects are not monotone in any
 * ordering. */
export type Lie = "tee" | "fairway" | "light_rough" | "heavy_rough" | "bunker" | "trouble";

/** The 4-bucket grouping used internally by carry_priors / physics-adjacent effects. */
export type LieBucket = "tee_fairway" | "light_rough" | "heavy_rough_bunker" | "trouble";

/** The 5-category Broadie grouping used by the expected-strokes surface. */
export type StrokesLieCategory = "Tee" | "Fairway" | "Rough" | "Sand" | "Recovery";

const LIE_VALUES: readonly Lie[] = [
  "tee",
  "fairway",
  "light_rough",
  "heavy_rough",
  "bunker",
  "trouble",
];

const LIE_TO_BUCKET: Record<Lie, LieBucket> = {
  tee: "tee_fairway",
  fairway: "tee_fairway",
  light_rough: "light_rough",
  heavy_rough: "heavy_rough_bunker",
  bunker: "heavy_rough_bunker",
  trouble: "trouble",
};

const LIE_TO_STROKES_CATEGORY: Record<Lie, StrokesLieCategory> = {
  tee: "Tee",
  fairway: "Fairway",
  light_rough: "Rough",
  heavy_rough: "Rough",
  bunker: "Sand",
  trouble: "Recovery",
};

export function isLie(value: unknown): value is Lie {
  return typeof value === "string" && (LIE_VALUES as readonly string[]).includes(value);
}

export function lieToBucket(lie: Lie): LieBucket {
  if (!isLie(lie)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown lie: ${String(lie)}`, "lie", lie);
  }
  return LIE_TO_BUCKET[lie];
}

export function lieToStrokesCategory(lie: Lie): StrokesLieCategory {
  if (!isLie(lie)) {
    throw new ScoringError("UNKNOWN_ENUM", `unknown lie: ${String(lie)}`, "lie", lie);
  }
  return LIE_TO_STROKES_CATEGORY[lie];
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

export const CLUB_CLASSES: readonly ClubClass[] = [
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
  "iron_5",
  "iron_6",
  "iron_7",
  "iron_8",
  "iron_9",
  "wedge_pw",
  "wedge_gw",
  "wedge_sw",
  "wedge_lw",
];

export function isClubClass(value: unknown): value is ClubClass {
  return typeof value === "string" && (CLUB_CLASSES as readonly string[]).includes(value);
}

export type HandicapBand = "0_4" | "5_9" | "10_14" | "15_19" | "20_24" | "25_plus";

export const HANDICAP_BANDS: readonly HandicapBand[] = [
  "0_4",
  "5_9",
  "10_14",
  "15_19",
  "20_24",
  "25_plus",
];

export function isHandicapBand(value: unknown): value is HandicapBand {
  return typeof value === "string" && (HANDICAP_BANDS as readonly string[]).includes(value);
}

/** Bands are inclusive on their upper edge, i.e. handicapToBand(4) === "0_4". Negative index
 * (plus-handicap players) fall into "0_4". */
export function handicapToBand(handicapIndex: number): HandicapBand {
  if (!Number.isFinite(handicapIndex)) {
    throw new ScoringError("INVALID_NUMBER", "handicapIndex must be finite", "handicapIndex", handicapIndex);
  }
  if (handicapIndex <= 4) return "0_4";
  if (handicapIndex <= 9) return "5_9";
  if (handicapIndex <= 14) return "10_14";
  if (handicapIndex <= 19) return "15_19";
  if (handicapIndex <= 24) return "20_24";
  return "25_plus";
}

export type SwingType = "full" | "partial" | "punch" | "chip" | "pitch" | "putt";
export const SWING_TYPES: readonly SwingType[] = ["full", "partial", "punch", "chip", "pitch", "putt"];
export function isSwingType(value: unknown): value is SwingType {
  return typeof value === "string" && (SWING_TYPES as readonly string[]).includes(value);
}

export type RoundType = "regulation_18" | "regulation_9" | "par3_course" | "range";
export const ROUND_TYPES: readonly RoundType[] = [
  "regulation_18",
  "regulation_9",
  "par3_course",
  "range",
];
export function isRoundType(value: unknown): value is RoundType {
  return typeof value === "string" && (ROUND_TYPES as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------------------------
// Bag
// ---------------------------------------------------------------------------------------------

/** One entry in the player's bag. Persistence (SQLite/Drizzle) is apps/mobile's concern; this is
 * just the shape scoring functions consume. */
export interface BagClub {
  clubId: string;
  clubClass: ClubClass;
  /** Optional user-calibrated carry (e.g. from the onboarding 7-iron-carry anchor, scaled to
   * other clubs, or a launch-monitor number later). When absent, recommend.ts falls back to the
   * population prior for (clubClass, handicapBand, lieBucket). Phase 1 does NOT learn/update
   * this from logged shots -- that is Phase 4's player.ts. This is a TRUE MEAN, same as
   * CarryPrior.meanCarryYd -- see that field's doc comment for why this distinction matters. */
  calibratedCarryYd?: number;
}

// ---------------------------------------------------------------------------------------------
// Model artifact (parsed contracts/model-v1.schema.json). packages/scoring does no file I/O --
// the app loads and passes this in.
// ---------------------------------------------------------------------------------------------

export interface ModelV1 {
  modelVersion: string;
  schemaVersion: string;
  goldenFixtureSeed: number;
  carryTotalSplit: Record<ClubClass, number>;
  carryPriors: CarryPrior[];
  expectedStrokesSurface: StrokesSurfacePoint[];
  quadrature: HalfStudentTQuadrature;
}

export interface CarryPrior {
  clubClass: ClubClass;
  handicapBand: HandicapBand;
  lieBucket: LieBucket;
  /**
   * The TRUE MEAN E[X] of the carry distribution -- what a published carry table reports and
   * what a player's onboarding answer ("my 7-iron carries about 155") means. This is
   * DELIBERATELY NOT the split point of the two-piece density (they differ whenever
   * sigmaShortYd != sigmaLongYd, which is always). Never split the density directly at this
   * value -- derive the split point first. See recommend.ts's splitPointYd() and
   * API_SPEC.md section 4.1 for the full story of why this distinction exists (a real bug,
   * caught before any fixture was generated).
   */
  meanCarryYd: number;
  /** Scale of the heavy short-side tail (applies below the derived split point, not below
   * meanCarryYd). */
  sigmaShortYd: number;
  /** Scale of the light long-side tail (applies at/above the derived split point, not at/above
   * meanCarryYd). */
  sigmaLongYd: number;
  /** Student-t degrees of freedom, default 4 per CLAUDE.md. */
  nu: number;
  /** Population lateral (offline) dispersion sigma. Not consumed by Phase 1's 1-D
   * recommend.ts (documented simplification) but shipped for player.ts's Phase-4 interface. */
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
  /** Non-negative, strictly ascending, standardized deviates. */
  nodes: number[];
  /** Positive, sums to 1.0. */
  weights: number[];
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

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

  constructor(code: ScoringErrorCode, message: string, field?: string, value?: unknown) {
    super(message);
    this.name = "ScoringError";
    this.code = code;
    if (field !== undefined) this.field = field;
    if (value !== undefined) this.value = value;
  }
}

export function requireFinite(name: string, value: number): void {
  if (typeof value !== "number" || Number.isNaN(value) || !Number.isFinite(value)) {
    throw new ScoringError("INVALID_NUMBER", `${name} must be a finite number`, name, value);
  }
}

export function requireNonNegativeDistance(name: string, value: number): void {
  requireFinite(name, value);
  if (value < 0) {
    throw new ScoringError("NEGATIVE_DISTANCE", `${name} must be >= 0`, name, value);
  }
}

export function requirePositiveDistance(name: string, value: number): void {
  requireFinite(name, value);
  if (value <= 0) {
    throw new ScoringError("NEGATIVE_DISTANCE", `${name} must be > 0`, name, value);
  }
}

export function requireDegreeRange(name: string, value: number): void {
  requireFinite(name, value);
  if (value < 0 || value >= 360) {
    throw new ScoringError("OUT_OF_RANGE", `${name} must be in [0, 360)`, name, value);
  }
}

/**
 * Structural validation of a parsed model-v1.json beyond what JSON Schema alone expresses.
 * Call once after loading/parsing the bundled or EAS-updated model asset; a thrown
 * MODEL_SHAPE_INVALID means "don't ship this update" (API_SPEC.md section 1).
 */
export function validateModel(model: ModelV1): void {
  if (!model || typeof model !== "object") {
    throw new ScoringError("MODEL_SHAPE_INVALID", "model must be an object");
  }
  if (!model.quadrature || model.quadrature.nodes.length !== model.quadrature.weights.length) {
    throw new ScoringError("MODEL_SHAPE_INVALID", "quadrature nodes/weights length mismatch");
  }
  if (model.quadrature.nodes.length === 0) {
    throw new ScoringError("MODEL_SHAPE_INVALID", "quadrature must have at least one node");
  }
  const weightSum = model.quadrature.weights.reduce((a, b) => a + b, 0);
  if (Math.abs(weightSum - 1.0) > 1e-6) {
    throw new ScoringError("MODEL_SHAPE_INVALID", `quadrature weights must sum to 1.0, got ${weightSum}`);
  }
  for (let i = 1; i < model.quadrature.nodes.length; i++) {
    const prev = model.quadrature.nodes[i - 1];
    const cur = model.quadrature.nodes[i];
    if (prev === undefined || cur === undefined || cur <= prev) {
      throw new ScoringError("MODEL_SHAPE_INVALID", "quadrature nodes must be strictly ascending");
    }
  }

  const expectedKeys = new Set<string>();
  for (const clubClass of CLUB_CLASSES) {
    for (const band of HANDICAP_BANDS) {
      for (const bucket of ["tee_fairway", "light_rough", "heavy_rough_bunker", "trouble"] as const) {
        expectedKeys.add(`${clubClass}|${band}|${bucket}`);
      }
    }
  }
  const actualKeys = new Set(model.carryPriors.map((p) => `${p.clubClass}|${p.handicapBand}|${p.lieBucket}`));
  if (expectedKeys.size !== actualKeys.size || [...expectedKeys].some((k) => !actualKeys.has(k))) {
    throw new ScoringError(
      "MODEL_SHAPE_INVALID",
      "carryPriors is missing (or has extra/duplicate) club/handicapBand/lieBucket combinations",
    );
  }

  if (!model.expectedStrokesSurface || model.expectedStrokesSurface.length === 0) {
    throw new ScoringError("MODEL_SHAPE_INVALID", "expectedStrokesSurface must be non-empty");
  }
}

/**
 * Converts a raw parsed model-v1.json (snake_case, per contracts/model-v1.schema.json -- the
 * on-disk/wire shape shared with the Python side) into the camelCase ModelV1 this package's
 * functions consume. This is the ONE place that bridges the two conventions -- callers (the app,
 * test suites) should always go through this rather than hand-rolling the conversion, which is
 * exactly the kind of thing that silently drifts (found via a test that loaded model-v1.json
 * raw and got `undefined` reading `.carryPriors` because the field is `carry_priors` on disk).
 *
 * Deliberately permissive about unknown/extra top-level fields (forward-compatible with future
 * schema additions); throws MODEL_SHAPE_INVALID only when a field this package actually reads is
 * missing or the wrong shape. Call validateModel() afterward for the fuller structural check
 * (full club/handicap/lie cross-product coverage, etc.) if desired -- parsing and validating are
 * kept as separate steps on purpose.
 */
export function parseModelV1(raw: unknown): ModelV1 {
  if (!raw || typeof raw !== "object") {
    throw new ScoringError("MODEL_SHAPE_INVALID", "model-v1.json must be an object");
  }
  const r = raw as Record<string, unknown>;

  const carryPriorsRaw = r["carry_priors"];
  const surfaceRaw = r["expected_strokes_surface"];
  const quadratureRaw = r["quadrature"] as Record<string, unknown> | undefined;
  if (!Array.isArray(carryPriorsRaw) || !Array.isArray(surfaceRaw) || !quadratureRaw) {
    throw new ScoringError(
      "MODEL_SHAPE_INVALID",
      "model-v1.json missing carry_priors, expected_strokes_surface, or quadrature",
    );
  }

  return {
    modelVersion: String(r["model_version"]),
    schemaVersion: String(r["schema_version"]),
    goldenFixtureSeed: Number(r["golden_fixture_seed"]),
    carryTotalSplit: r["carry_total_split"] as Record<ClubClass, number>,
    carryPriors: carryPriorsRaw.map((p: Record<string, unknown>) => ({
      clubClass: p["club_class"] as ClubClass,
      handicapBand: p["handicap_band"] as HandicapBand,
      lieBucket: p["lie_bucket"] as LieBucket,
      meanCarryYd: Number(p["mean_carry_yd"]),
      sigmaShortYd: Number(p["sigma_short_yd"]),
      sigmaLongYd: Number(p["sigma_long_yd"]),
      nu: Number(p["nu"]),
      lateralSigmaYd: Number(p["lateral_sigma_yd"]),
    })),
    expectedStrokesSurface: surfaceRaw.map((s: Record<string, unknown>) => ({
      handicapBand: s["handicap_band"] as HandicapBand,
      lieCategory: s["lie_category"] as StrokesLieCategory,
      distanceYd: Number(s["distance_yd"]),
      expectedStrokes: Number(s["expected_strokes"]),
    })),
    quadrature: {
      distribution: "half_student_t",
      nu: Number(quadratureRaw["nu"]),
      nodeCount: Number(quadratureRaw["node_count"]),
      nodes: quadratureRaw["nodes"] as number[],
      weights: quadratureRaw["weights"] as number[],
    },
  };
}
