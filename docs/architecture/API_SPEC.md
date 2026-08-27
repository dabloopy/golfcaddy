# `@caddybot/scoring` — API Spec (Phase 0 + Phase 1)

This is the single source of truth for the public interface of `packages/scoring`, for
`contracts/*.schema.json`, and for the boundary between `ml/` and everything else. Mock/test
against this document; any mismatch between this spec and the implementation is a bug to fix.

Status: Phase 0 (contracts) + Phase 1 (Stage 0 physics + population priors + bag model +
deterministic Stage 2 decision layer over **population** distributions). No learned player model
(Phase 4). No GPS auto-detection (manual distance-to-pin entry only, per CLAUDE.md rule 8).

---

## 0. Data vs. code boundary

Two different things both look like "the model," and they live in different places on purpose:

| | Lives in | Why |
|---|---|---|
| **Physics of flight** (air density, wind decomposition, elevation/descent-angle, altitude, temperature) | `physics.ts` **and** `ballistics.py`, as mirrored source constants (CLAUDE.md: "Implement in physics.ts; mirror in ballistics.py") | Pure function of *live conditions* (wind speed measured right now, today's temperature, this course's altitude) and physical constants that don't get refit from data. Both languages compute it independently; the golden fixture is what proves they agree. |
| **Population statistics** (club carry distributions, lie effects on those distributions, the handicap-indexed expected-strokes surface, quadrature nodes/weights) | `contracts/model-v1.schema.json`, produced once by `ml/export.py` | Fitted/tabulated/computed offline from data (or from documented published-table interpolation in Phase 1's absence of real user data). Ships as a **JSON artifact**, read identically by both languages, updatable via EAS Update with no rebuild. |

Consequence for lie: CLAUDE.md §2.5 discusses lie under "physics constants," but its effect (categorical multiplier on a *club's* carry mean/dispersion) is behavioral/population data, not a live-condition physics computation — so it lives in `model-v1.json`'s `carry_priors` (dimensioned by `lie_bucket`), not as a `physics.ts` export. `physics.ts` owns wind/elevation/altitude/temperature/density; `recommend.ts` owns lie (both its distribution effect via `carry_priors` and its hard feasibility constraint on the action set).

---

## 1. `types.ts` — shared types

All units are explicit suffixes: `_yd` yards, `_m` metres, `_mps` metres/second, `_deg` degrees,
`_c` Celsius, `_hpa` hectopascals, `_pct` percent (0-100). No bare numbers for anything
physical.

```ts
// ---- enums (mirror contracts/*.schema.json exactly; contracts are normative) ----

/** Canonical lie. Categorical, not ordinal — CLAUDE.md. */
export type Lie = "tee" | "fairway" | "light_rough" | "heavy_rough" | "bunker" | "trouble";

/** The 4-bucket grouping used internally by carry_priors / physics-adjacent effects. */
export type LieBucket = "tee_fairway" | "light_rough" | "heavy_rough_bunker" | "trouble";

/** The 5-category Broadie grouping used by the expected-strokes surface. */
export type StrokesLieCategory = "Tee" | "Fairway" | "Rough" | "Sand" | "Recovery";

export function lieToBucket(lie: Lie): LieBucket;
export function lieToStrokesCategory(lie: Lie): StrokesLieCategory;

export type ClubClass =
  | "driver" | "wood_3" | "wood_5"
  | "hybrid_2" | "hybrid_3" | "hybrid_4" | "hybrid_5"
  | "iron_2" | "iron_3" | "iron_4" | "iron_5" | "iron_6" | "iron_7" | "iron_8" | "iron_9"
  | "wedge_pw" | "wedge_gw" | "wedge_sw" | "wedge_lw";

export type HandicapBand = "0_4" | "5_9" | "10_14" | "15_19" | "20_24" | "25_plus";

export function handicapToBand(handicapIndex: number): HandicapBand;

export type SwingType = "full" | "partial" | "punch" | "chip" | "pitch" | "putt";
export type RoundType = "regulation_18" | "regulation_9" | "par3_course" | "range";

// ---- bag ----

/** One entry in the player's bag. Persistence (SQLite/Drizzle) is apps/mobile's concern;
 * this is just the shape scoring functions consume. */
export interface BagClub {
  clubId: string;              // opaque id, FK in the app's own schema — NOT re-validated here
  clubClass: ClubClass;
  /** Optional user-calibrated carry (e.g. from the onboarding 7-iron-carry anchor, scaled to
   * other clubs, or a launch-monitor number later). When absent, recommend.ts falls back to the
   * population prior for (clubClass, handicapBand, lieBucket). Phase 1 does NOT learn/update
   * this from logged shots — that is Phase 4's player.ts. */
  calibratedCarryYd?: number;
}

// ---- model artifact (parsed contracts/model-v1.schema.json; the app loads and passes it in —
// packages/scoring does no file I/O, per the no-React-Native / pure-function constraint) ----
//
// IMPORTANT: model-v1.json ON DISK is snake_case (matching contracts/model-v1.schema.json and
// the Python side). ModelV1 below is camelCase (matching TypeScript convention). These are NOT
// the same shape — parsing the raw file with JSON.parse() and handing it straight to recommend()
// fails (`.carryPriors` is `undefined`; the field is `carry_priors` on disk). Use the exported
// `parseModelV1(raw: unknown): ModelV1` converter (in types.ts) to bridge this — it is the ONE
// place this conversion should happen; do not hand-roll it per call site (found as a real bug in
// found as a real bug in a test that loaded the raw JSON directly).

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
  meanCarryYd: number;
  sigmaShortYd: number;   // heavy short-side tail scale (x < mean)
  sigmaLongYd: number;    // light long-side tail scale (x >= mean)
  nu: number;              // Student-t degrees of freedom, default 4
  lateralSigmaYd: number;  // shipped for forward-compat with player.ts; unused by Phase 1 recommend.ts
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
  nodes: number[];    // non-negative, strictly ascending, standardized deviates
  weights: number[];  // positive, sums to 1.0
}
```

### Error types

Every exported function validates its inputs at the boundary and throws a typed, discriminated
error — never silently coerces or clamps. `NaN`, `Infinity`, out-of-range bearings, negative
distances, and unknown enum values are all rejected loudly.

```ts
export type ScoringErrorCode =
  | "INVALID_NUMBER"        // NaN / Infinity where a finite number was required
  | "OUT_OF_RANGE"          // finite but outside the documented domain (e.g. pressureHpa/humidityPct) -- NOT bearings, which are periodic and unrestricted (section 2.2)
  | "NEGATIVE_DISTANCE"
  | "UNKNOWN_ENUM"          // lie / clubClass / handicapBand / roundType / swingType not in the type
  | "EMPTY_BAG"             // recommend() called with zero feasible clubs after lie-filtering
  | "MODEL_SHAPE_INVALID";  // ModelV1 failed structural invariants (e.g. carryPriors missing a
                             // (clubClass, handicapBand, lieBucket) combination) — checked once at
                             // load, not per-call, for performance

export class ScoringError extends Error {
  readonly code: ScoringErrorCode;
  readonly field?: string;   // which input field failed, when applicable
  readonly value?: unknown;  // the offending value (never a whole large object)
  constructor(code: ScoringErrorCode, message: string, opts?: { field?: string; value?: unknown });
}
```

`recommend()` performing model-shape validation once (via `validateModel(model: ModelV1): void`,
also exported) rather than per-call is a deliberate perf choice — the caller (app startup) should
call `validateModel` once after parsing the bundled/updated JSON and treat a thrown
`MODEL_SHAPE_INVALID` as "don't ship this update."

---

## 2. `physics.ts`

Pure functions of live conditions. No knowledge of clubs, bags, or strokes.

### 2.1 Air density

```ts
/** rho = p / (R * T), one term (CLAUDE.md: never surface humidity/pressure separately). */
export function airDensityKgm3(input: {
  pressureHpa: number;   // 800-1100
  tempC: number;
  humidityPct: number;   // 0-100, sub-1yd effect, included for the one-term rho only
}): number;
```

### 2.2 Wind decomposition — READ THIS BEFORE WIRING UP THE UI

This is the exact spot CLAUDE.md warns about ("never feed raw direction to anything — it's
circular") and the exact spot a wind-direction dial needs pinned down precisely,
because a sign error here is silent and directionally plausible either way.

**Convention** (matches `docs/architecture.md` §2.2's `alpha = wrap_to_pi(phi_wind - theta_shot)`
literally, with `phi_wind` = meteorological "wind is coming FROM" bearing and `theta_shot` = the
shot's bearing to target):

```
alpha = 0°   -> wind is coming from directly ahead (from the target, blowing back at the golfer)
                -> pure HEADWIND, hurts carry
alpha = 90°  -> wind is coming from the golfer's LEFT (as they face the target)
                -> pure LEFT-TO-RIGHT crosswind
alpha = 180° -> wind is coming from directly behind (blowing toward the target)
                -> pure TAILWIND, helps carry
alpha = 270° -> wind is coming from the golfer's RIGHT
                -> pure RIGHT-TO-LEFT crosswind

head  = W * cos(alpha)   // signed; POSITIVE = headwind (hurts)
cross = W * sin(alpha)   // signed; POSITIVE = left-to-right
```

Phase 1 has no compass/GPS bearing (manual entry only), so the public API skips the raw
`phi_wind - theta_shot` subtraction and takes `alpha` directly — this is exactly what a
body-relative WindDial ("where is the wind coming from, relative to you facing the target")
produces, with **no translation needed on the app side**, provided the dial is built to this
convention: `0° = into me`, `90° = from my left`, `180° = at my back`, `270° = from my right`.

A wind-direction dial must use `0°=headwind/into` as its zero point, not `0°=tailwind`
(the mirror-image convention is equally plausible on its face and easy to pick by accident).
Reasoning for picking this direction rather than the other: it's literally `alpha` from
the shared formula with no extra minus sign introduced, so when GPS/compass bearing lands in a
later phase, `decomposeWind` (below) will produce identical `head`/`cross` for the same physical
wind — the manual-entry path and the future automatic path share one internal representation.

```ts
export interface WindComponents {
  headMps: number;   // signed, +hurts
  crossMps: number;  // signed, +left-to-right
}

/** For future GPS/compass automation (not used by Phase 1 UI). */
export function decomposeWind(windFromDeg: number, shotBearingDeg: number, speedMps: number): WindComponents;

/** Phase 1 manual-entry convenience: alphaDeg IS the relative angle defined above, so this is
 * literally { headMps: speedMps*cos(alphaDeg), crossMps: speedMps*sin(alphaDeg) } in disguise —
 * exposed as a named function so the UI never has to know the trig, only the 0/90/180/270 story. */
export function windComponentsFromRelative(speedMps: number, alphaDeg: number): WindComponents;
```

**These angles are NOT range-restricted to `[0, 360)`, by design** (confirmed by a
360-degree-wrap invariance test exercised against the real implementation). `alphaDeg`/`windFromDeg`/
`shotBearingDeg` are periodic compass-style bearings — 400 degrees means the same thing as 40
degrees — so they are only checked for `INVALID_NUMBER` (finite), never `OUT_OF_RANGE`. Rejecting
values outside `[0, 360)` would break the natural invariant that adding/subtracting 360 to any of
these inputs must not change the result, and `ballistics.py`'s mirror never had this restriction
to begin with. `speedMps` still gets its `NEGATIVE_DISTANCE`-shaped check (`INVALID_NUMBER` if
NaN, `NEGATIVE_DISTANCE` if negative).

Nonlinearities implemented per CLAUDE.md: head/tail asymmetry (~+1%/mph into, ~-0.5%/mph
downwind — headwind hurts ~2x what tailwind helps), wind effect scaled by time-of-flight/apex
height (so a driver loses less % than a wedge at the same wind speed), and a >1 gain factor
correcting 10 m reported wind to apex-height wind. Reference points physics.ts is tested against
(also in the golden fixture): 7-iron 166 yd calm, 10 mph tail +13 yd / head −17 yd, 30 mph tail
+25 yd / head −64 yd.

### 2.3 Elevation

```ts
/**
 * Extra carry needed (or given back) for a target elevated relative to the golfer.
 * elevationChangeYd is signed, + = target is UPHILL, in YARDS (not feet, not metres) — this
 * matches distanceToPinYd's unit so a manual-entry UI does one unit conversion (whatever the
 * user's display preference is) at most once, at the edge, rather than mixing units internally.
 * Club-dependent via descent angle (CLAUDE.md table: driver ~1.28 yd/yd, 7-iron ~0.90, wedge
 * ~0.70-0.77) — pass the CLUB you're evaluating, not a generic constant. Throws UNKNOWN_ENUM for
 * an unrecognized clubClass -- a JS object index on an unknown key returns undefined rather
 * than throwing the way Python's dict lookup does, so this is checked explicitly rather than
 * relying on that language difference.
 */
export function elevationAdjustmentYd(elevationChangeYd: number, clubClass: ClubClass): number;
```

### 2.4 Altitude & temperature (density-driven, percentage effects)

**Units: PERCENT-as-a-number, not a fraction** — `altitudeCarryGainPct(5280)` returns `6.02`
(meaning 6.02%), not `0.0602`. This matches `ml/src/caddybot_ml/ballistics.py`'s already-tested
convention (`ml/tests/test_physics_properties.py` asserts `3.0 < altitude_carry_gain_pct_fn(5280)
< 9.0`) and the `*Pct` suffix's natural reading elsewhere in this package.
`temperatureCarryGainPct` uses a reference point of **59°F (15°C)** — chosen so "15°C, no wind,
flat, sea level" reads as a true zero-effect baseline (matching the natural "calm" test fixture on
both language sides) rather than an arbitrary phantom adjustment; CLAUDE.md specifies only the
~1%/10°F *slope*, not an absolute anchor, so there is no single objectively-correct reference
temperature — this is a documented convention choice, not a derived constant.

```ts
export function altitudeCarryGainPct(altitudeFt: number): number;   // ~1.2%/1000ft via 0.43 * density_deficit, NOT 1:1 -- percent-as-number
export function temperatureCarryGainPct(tempC: number): number;      // ~1%/10F relative to 59F/15C, density+COR only, no physiology -- percent-as-number
```

### 2.5 Plays-like yardage (display-only composite)

```ts
export interface PlaysLikeInput {
  distanceToPinYd: number;       // manual entry, > 0
  elevationChangeYd: number;     // signed, + uphill
  wind: { speedMps: number; alphaDeg: number } | null;  // null = assumed calm
  tempC: number;
  altitudeFt: number;
  pressureHpa: number;
  humidityPct: number;
}

/**
 * A SINGLE approximate number for display ("150 plays like 162"), using a fixed mid-iron-like
 * reference descent angle and flight time — NOT club-specific. This is intentionally a
 * simplification: elevation and wind are both genuinely club-dependent (CLAUDE.md), so the real
 * argmin_c computation in recommend.ts does NOT reuse this number — it calls the per-club
 * primitives above directly for each candidate club. playsLikeYardage() exists only to give the
 * UI one honest-enough headline figure; recommend.ts is where correctness lives.
 */
export function playsLikeYardage(input: PlaysLikeInput): { playsLikeYd: number; breakdown: PlaysLikeBreakdown };

export interface PlaysLikeBreakdown {
  baseDistanceYd: number;
  elevationDeltaYd: number;
  windDeltaYd: number;
  altitudeTempDeltaYd: number;
  summaryLine: string;     // "150 to the pin, +8 uphill, 6 mph into = plays 162."
  factors: string[];       // ["+8 yd uphill", "+6 yd into 6 mph headwind", "+1 yd altitude/temp"]
}
```

All numeric fields reject `NaN`/`Infinity` (`INVALID_NUMBER`), `distanceToPinYd <= 0`
(`NEGATIVE_DISTANCE`), and `pressureHpa`/`humidityPct` out of documented range (`OUT_OF_RANGE`).
`wind.alphaDeg` is a periodic bearing and is NOT range-restricted (see section 2.2's correction) —
only checked for `INVALID_NUMBER`.

---

## 3. `strokes.ts` — expected-strokes surface

### Amateur scaling methodology

Broadie's table (reproduced in `docs/architecture.md` §2.5) is **PGA Tour** ShotLink data —
e.g. 100 yd from the fairway = 2.80 expected strokes. Applied directly to amateurs, this makes
the recommender far too aggressive (CLAUDE.md). The calibration anchor we use: **a 20-handicap
player from 100 yd in the fairway averages 3.3-3.5 expected strokes**, not 2.80 — that figure
comes from CLAUDE.md's binding correctness notes, not from a source `export.py` re-derives, and
this spec states that plainly so nobody downstream mistakes it for measured data. `priors.py`
fits a monotone penalty-vs-distance curve per lie category such that: (a) at handicap band
`0_4` the surface is ~= the Tour table (scratch players are close to Tour-caliber approach play),
(b) at `20_24`, 100 yd/Fairway lands in the stated 3.3-3.5 range, and (c) the penalty **grows**
with distance and with lie difficulty (a 20-handicap's gap vs. Tour is proportionally larger from
200 yd than from 100 yd — long/mid-iron approach play is amateur golf's biggest leak) rather than
being a flat additive or multiplicative constant. The fitted grid ships as
`expected_strokes_surface` in `model-v1.json`; `priors.py`'s fitting choices (which curve family,
which anchor points) are documented in code comments there, not duplicated in TS.

**The surface's distance grid extends below 50 yd (0/10/30), even though Broadie's published
table starts at 50 yd and CLAUDE.md rule 6 scopes *recommendations* to shots >= 50 yd.** Found by
executing a scan (not by inspection) before trusting the decision layer: without sub-50 grid
points, `expectedStrokes()` clamps flat below 50 yd, so *every* candidate club whose carry lands
anywhere under 50 yd from the pin scores identically — an 88 yd test case recommended `driver`,
tied with three shorter clubs, because the remaining distance in every case clamped to the same
number regardless of whether it was 2 yd or 45 yd left. The 0/10/30 rows are a documented,
not-Broadie-sourced Phase 1 extension (monotone approach to 1.00 at the hole) precisely so the
argmin has a real gradient in the range most approach shots actually land in.

```ts
/**
 * Piecewise-linear interpolation over model.expectedStrokesSurface's distanceYd grid, for a
 * given (handicapBand, lieCategory). Both languages implement the identical interpolation —
 * simple enough (lookup the bracketing two grid points, linear-interpolate) that divergence risk
 * is low, but it's still covered by the golden fixture. Clamps to the nearest edge value outside
 * the grid's [min, max] distance (documented, not silently wrong — see error notes).
 */
export function expectedStrokes(
  model: ModelV1,
  input: { handicapBand: HandicapBand; lieCategory: StrokesLieCategory; distanceYd: number }
): number;
```

Throws `NEGATIVE_DISTANCE` if `distanceYd < 0`, `UNKNOWN_ENUM` if `handicapBand`/`lieCategory`
isn't a valid member, `MODEL_SHAPE_INVALID` (rethrown from `validateModel`) if the surface is
missing that band/category entirely.

---

## 4. `recommend.ts` — Stage 2 decision layer

**Recommends from the distribution, not the mean** (CLAUDE.md rule 5). For each feasible club,
integrates that club's population carry distribution against the expected-strokes surface using
the fixed quadrature from `model.quadrature` — no sampling, no per-call randomness.

### 4.1 The integral, concretely

**Critical: `meanCarryYd` is a true mean, not the split point of the piecewise density.**
`mean_carry_yd` is what a published carry table reports and what a player's onboarding answer
("my 7-iron carries about 155") means — a mean. But the two-piece scale-t's mass weighting
(`wShort`/`wLong` below) means the distribution's *location parameter* (where the density switches
from `sigmaShortYd` to `sigmaLongYd`) is **not** equal to its mean whenever the two sigmas differ,
which is always. Splitting directly at `meanCarryYd` silently biases every club's effective mean
short by `sigmaLongYd - sigmaShortYd` yards (more than half a club for a typical short-sided
distribution). The fix, derived from the
first absolute moment of the shipped quadrature itself (no new schema field needed):

```
m       = sum_i( weights[i] * nodes[i] )              // E|Z| of the standard base density —
                                                        // exact, falls straight out of the arrays
                                                        // already shipped in model.quadrature
muSplit = meanCarryYd - m * (sigmaLongYd - sigmaShortYd)

wShort = sigmaShortYd / (sigmaShortYd + sigmaLongYd)
wLong  = sigmaLongYd  / (sigmaShortYd + sigmaLongYd)

E[strokes | club] =
    wShort * sum_i( weights[i] * S(lossDistance(distanceToPinYd, muSplit - sigmaShortYd * nodes[i]), nextLie) )
  + wLong  * sum_i( weights[i] * S(lossDistance(distanceToPinYd, muSplit + sigmaLongYd  * nodes[i]), nextLie) )
```

`m` is computed once per `model` load (it only depends on `model.quadrature`, not on the club) and
reused for every club/candidate — implement it as one shared helper (`splitPointYd(meanCarryYd,
sigmaShortYd, sigmaLongYd, quadrature)`) in both languages so this derivation cannot drift between
them the way the mean/mode conflation itself did. **Never split at `meanCarryYd` directly** — that
is the exact bug this section documents.

`nodes`/`weights` are `model.quadrature`'s fixed half-Student-t(nu) arrays and `S` is
`expectedStrokes()`. This is `2 * nodeCount` evaluations of a simple lookup+interpolation — a
handful of multiplies, no special functions, on-device.

**`lossDistance` is intentionally not just `Math.abs` — read this before implementing it.**
`lossDistance(distanceToPinYd, carryYd)` is Phase 1's model of "how far the resulting shot leaves
you to finish the hole," and the honest version of this function is asymmetric: coming up short
and flying the green are not the same outcome (`docs/architecture.md` §9 names "% of approaches
finishing short" as a headline metric specifically because amateurs' costly miss is short, not
long). **Phase 1 ships the symmetric simplification `lossDistance = |distanceToPinYd - carryYd|`
as a deliberate, documented limitation, not an accident of using `Math.abs`.** This symmetry is
the main force that could pull `argmin_c` back toward mean-matching behavior (the exact failure
CLAUDE.md rule 5 exists to forbid) — the two-piece distribution's own short-side weight still does
real work here (a club whose short tail eats a lot of probability mass still looks worse than one
whose mass sits tighter to the pin), but a true short-side stroke penalty would sharpen this
further and is the **first thing dispersion modeling should add** in a later phase, ahead of
lateral/hazard modeling. A regression test asserting the recommender does not degenerate to pure
mean-matching guards this; if that test is red, this is the first place to look.

**Phase 1 simplification, documented explicitly**: `nextLie` (the lie assumed for the resulting
shot) defaults to `"Fairway"` regardless of carry outcome — there is no lateral/dispersion-driven
hazard simulation and no lie-transition model in Phase 1 (that arrives with dispersion/mishit
modeling in a later phase, per the roadmap). `lateralSigmaYd` is carried in `carryPriors` for
forward compatibility but is **not** consumed by this integral yet.

**Answering the Phase 1 scope question directly**: yes, Phase 1's `recommend()` returns real
`expectedStrokes` numbers and ranks by them, computed against the **population**, handicap-band-
indexed surface above — not the per-player learned/Bayesian-calibrated surface, which is Phase 4/5.
CLAUDE.md's explicit Phase 1 scope ("a deterministic Stage 2 decision layer over population
distributions") is authoritative over `docs/architecture.md`'s longer-horizon roadmap table.

### 4.2 Lie feasibility (hard constraint on the action set)

```ts
export interface LieFeasibilityRule {
  lie: Lie;
  excludedClubClasses: ClubClass[];  // e.g. bunker/trouble exclude woods and long irons
}

export const DEFAULT_LIE_FEASIBILITY: LieFeasibilityRule[]; // exported so the app can display *why*
```

`recommend()` filters the bag to clubs not excluded for the given `lie` **before** running the
integral. If the filtered set is empty, throws `EMPTY_BAG` (e.g. a bag with only a driver and the
lie is `trouble`) rather than silently returning a bad recommendation.

### 4.3 Public signature

```ts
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
  swingType: SwingType;   // Phase 1 UI always passes "full"; validated, not assumed
}

export interface ClubRecommendation {
  clubId: string;
  clubClass: ClubClass;
  expectedStrokes: number;
  strokesGapFromBest: number;   // 0 for the top recommendation
  carryEstimate: { meanYd: number; sigmaShortYd: number; sigmaLongYd: number };
}

export interface RecommendResult {
  recommended: ClubRecommendation;
  alternatives: ClubRecommendation[];  // top 2-3 TOTAL including `recommended`, i.e. alternatives.length is 1-2
  playsLikeYd: number;
  breakdown: PlaysLikeBreakdown;
  windAssumedCalm: boolean;   // true iff input.wind was null
  modelVersion: string;
}

export function recommend(input: RecommendInput): RecommendResult;
```

**Stated principle: scoring functions never round for display.** `expectedStrokes` and
`strokesGapFromBest` are returned at full precision, not rounded to some "reasonable" number of
decimal places — rounding for display (e.g. showing "0.02 strokes" in the UI) is
the UI layer's concern, not this package's. This was a real bug, not a hypothetical:
`decision.py`'s `_to_camel()` helper and its `strokes_gap_from_best` assignment independently
rounded to 6dp, which silently capped the golden-fixture parity gate's sensitivity (measured max
diff ~5e-7, essentially the rounding bound) until it was found and removed — after which measured
cross-language agreement is ~5.7e-14 (float64 ULP noise, i.e. the implementations genuinely
agree, not "agree because both are rounded the same way"). Watch for this creeping back in:
per-club expected-strokes gaps under ~0.02 are real and should be surfaced as such (CLAUDE.md:
"the gap is often 0.02 strokes and the user deserves to know it does not matter") — `recommend()`
does not hide or round this away.
`swingType !== "full"` is accepted (validated as a known enum) but Phase 1 makes no scope
guarantee about accuracy below the 50-yard/full-swing floor (CLAUDE.md rule 6) — enforcing that
floor in the UI is a UI-layer call, not something `recommend()` silently rejects,
since a partial-swing distance is still a valid (if out-of-spec) number.

Validation: `distanceToPinYd <= 0` → `NEGATIVE_DISTANCE`; any `NaN`/`Infinity` → `INVALID_NUMBER`;
unrecognized `lie`/`handicapBand`/`roundType`/`swingType`/`clubClass` → `UNKNOWN_ENUM`; empty
`bag` or all-clubs-infeasible → `EMPTY_BAG`; malformed `model` → `MODEL_SHAPE_INVALID` (call
`validateModel(model)` once at load time to catch this before it surfaces mid-recommendation).

---

## 5. `player.ts` — Phase 4 stub

**No learning. No Kalman filter. No hierarchical pooling.** Returns population priors behind the
exact interface Phase 4 will implement, so `recommend.ts`'s call sites never change shape.

```ts
export interface PlayerCarryEstimate {
  meanCarryYd: number;
  sigmaShortYd: number;
  sigmaLongYd: number;
  nu: number;
  lateralSigmaYd: number;
  /** Phase 1: always "population". Phase 4 will add "shrinkage"/"learned" here — the union
   * grows, existing callers pattern-matching on "population" keep working. */
  source: "population";
}

export interface PlayerModel {
  estimateCarry(clubClass: ClubClass, lieBucket: LieBucket): PlayerCarryEstimate;
}

/** The only implementation in Phase 1: looks up model.carryPriors for the given handicapBand,
 * applying calibratedCarryYd as a mean-only override when a BagClub provides one. No update()
 * method exists yet — Phase 4 adds one (Kalman-updated per logged shot); do not add it now. */
export function createPopulationPlayerModel(model: ModelV1, handicapBand: HandicapBand, bag: BagClub[]): PlayerModel;
```

---

## 6. `ml/src/caddybot_ml/` — Python CLI (mirrors the above, never a runtime service)

- `ballistics.py`: 2-D ODE (drag + Magnus lift) solved offline; fits a low-order polynomial
  surrogate. The ODE itself never ships — only the surrogate's coefficients feed `priors.py`'s
  carry means, and the mirrored physics constants in `physics.ts`/`ballistics.py` (wind/elevation/
  altitude/temperature math) are validated against each other via the golden fixture, not shipped
  as `model-v1.json` data (see §0).
- `priors.py`: builds `carry_priors` (population carry distributions per club/handicap/lie-bucket,
  with the CLAUDE.md lie mean/dispersion effects applied — flier/buried bimodality is Phase-1-
  approximated as a doubled `sigma` on rough rather than a true mixture, documented in-code).
  **The ODE's absolute output is calibrated, not used raw**: with no wind-tunnel-validated
  aerodynamic coefficients available, `simulate_carry_m`'s raw output came out systematically
  short (found by executing it against realistic driver launch conditions before trusting it —
  short irons/wedges ~25-30% short, driver ~10-15% short, even after fixing a Magnus-lift sign
  bug the same executed check caught). Each club's ODE output at the `10_14` handicap band is
  rescaled to match widely published average-golfer carry-distance gapping charts
  (`priors.CALIBRATION_ANCHOR_CARRY_YD` — general golf-instruction knowledge, not measured data),
  and that same per-club ratio is applied at every other band, so the ODE still supplies the
  band-to-band and launch-condition-driven relative shape even though it doesn't supply the
  absolute scale. This and
  `carry_total_split`, and constructs the `quadrature` nodes/weights once via quantile-transformed
  Gauss-Legendre construction for the half-Student-t(nu=4) density (not classical moment-based
  Golub-Welsch — Student-t(nu=4) has infinite moments of order >= 4, so raw-moment orthogonal-
  polynomial construction doesn't apply; the quantile transform only needs a smooth quantile
  function, which exists regardless of moment order).
- `export.py`: writes `model-v1.json` (validated against `contracts/model-v1.schema.json` at
  generation time — a malformed artifact fails the CLI run, not a later CI job) and
  `ml/fixtures/golden-v1.json`.

### 6.1 Golden fixture shape

```json
{
  "modelVersion": "v1",
  "seed": 20260826,
  "cases": [
    {
      "id": "case-0000",
      "fn": "playsLikeYardage",
      "input": { "distanceToPinYd": 150, "elevationChangeYd": 8, "wind": {"speedMps": 2.68, "alphaDeg": 0}, "tempC": 15, "altitudeFt": 500, "pressureHpa": 1013, "humidityPct": 50 },
      "output": { "playsLikeYd": 161.4, "breakdown": { "baseDistanceYd": 150, "elevationDeltaYd": 7.2, "windDeltaYd": 3.9, "altitudeTempDeltaYd": 0.3 } }
    },
    {
      "id": "case-0001",
      "fn": "recommend",
      "input": { "...RecommendInput...": true },
      "output": { "...RecommendResult, minus the free-text breakdown.summaryLine/factors (locale/wording is not parity-tested)...": true }
    }
  ]
}
```

Rules that keep `git diff --exit-code` green on a clean regenerate:

- `cases` is generated from `seed` (== `golden_fixture_seed` in `model-v1.json`) via a
  **deterministic** pseudo-random sequence (e.g. a fixed-seed PCG/xorshift implemented once in
  Python — no reliance on NumPy's global RNG state or iteration over an unordered
  `dict`/`set`), sorted by `id` ascending. Case outputs are serialized at full float64
  precision, not rounded — rounding earlier in the pipeline masked real cross-language
  divergence behind a shared rounding bound; see the "scoring functions never round for
  display" principle above.
- **No `generated_at` or any wall-clock timestamp appears anywhere in `golden-v1.json` or
  `model-v1.json`** — it is omitted entirely rather than excluded from the diff, so
  the parity job needs no `jq`-based field exclusion. Provenance instead comes
  from `modelVersion`/`seed` (fixture) and `model_version`/`golden_fixture_seed` (artifact).
- Every array without an inherent order (all the `model-v1.json` record tables, `cases` here) is
  emitted pre-sorted by its key fields — see each contract's field descriptions for the exact
  sort key.
- `fn: "recommend"` cases compare every field of `RecommendResult` **except**
  `breakdown.summaryLine`/`breakdown.factors` (free text, not parity-relevant) — those two string
  fields are excluded from the equality check, not the whole `breakdown` object.

### 6.2 Test script / manifest status

- `packages/scoring/package.json`'s `test` script runs `vitest run`, with `vitest` added as a
  `devDependency`. `packages/scoring/vitest.config.ts` and everything under
  `packages/scoring/test/` are maintained separately from `packages/scoring/src/`.
- Quadrature nodes/weights: `contracts/model-v1.schema.json`'s `quadrature` object, populated in
  the real artifact at `ml/fixtures/model-v1.json` alongside `golden-v1.json` — read from there,
  not regenerated in test code on either side.

### 6.3 Implementation notes

- `priors.py`'s curve family for the amateur strokes-scaling penalty (§3) is documented in code
  comments there (anchor points, distance/lie difficulty factors).
- The quadrature's `node_count` is 96, tuned for convergence against the strokes surface's
  smoothness (see `priors.py`'s comment on the convergence sweep that produced this number).
