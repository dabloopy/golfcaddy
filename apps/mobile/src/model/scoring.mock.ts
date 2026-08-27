/**
 * DELETE-ON-REAL-PACKAGE.
 *
 * Stand-in for `@caddybot/scoring`'s `recommend()`, matching the public
 * signature published in docs/architecture/API_SPEC.md §4.3 exactly
 * (RecommendInput -> RecommendResult), so the swap in scoring.ts is a
 * one-line import change with no caller-visible shape difference.
 *
 * BINDING RULE: this file must NEVER compute physics or run the
 * decision-layer integral. No wind decomposition, no descent-angle
 * elevation, no air density, no Student-t quadrature, no argmin over
 * clubs. It is fixture-driven: a small table of known inputs mapped to
 * canned, hand-written RecommendResult objects, plus a trivial fallback
 * (nearest-carry lookup, not an adjustment) that returns a well-formed
 * shape for anything else. This isn't just a placeholder-quality shortcut:
 * a mock that computes real physics becomes a second, untested physics
 * engine that can silently drift from packages/scoring, so resist the urge
 * to "helpfully" make it more realistic.
 *
 * Its only job is to unblock layout, navigation, and data flow while
 * @caddybot/scoring isn't wired into the app. It does not need to be
 * correct — it needs to be SHAPED correctly.
 */
import type {
  BagClub,
  ClubRecommendation,
  RecommendInput,
  RecommendResult,
} from "./types";

type Fixture = {
  matches: (input: RecommendInput) => boolean;
  build: (input: RecommendInput) => RecommendResult;
};

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

function pickClub(bag: BagClub[], index: number): BagClub {
  const club = bag[Math.min(index, bag.length - 1)] ?? bag[0];
  if (!club) {
    throw new Error("scoring.mock: bag is empty — cannot build a canned recommendation");
  }
  return club;
}

function toRec(
  club: BagClub,
  expectedStrokes: number,
  strokesGapFromBest: number,
  meanYd: number
): ClubRecommendation {
  return {
    clubId: club.clubId,
    clubClass: club.clubClass,
    expectedStrokes,
    strokesGapFromBest,
    carryEstimate: { meanYd, sigmaShortYd: 8, sigmaLongYd: 10 },
  };
}

/**
 * Fixture 1 — the canonical example from the shot-screen spec: "155 to the
 * pin, +8 uphill, 6 mph into = plays 172. Your 5-iron carries 174 ± 10."
 * (6 mph ~= 2.68 mps, alphaDeg 0 = pure headwind per API_SPEC.md §2.2.)
 */
const canonicalUphillIntoWind: Fixture = {
  matches: (input) =>
    Math.abs(input.distanceToPinYd - 155) <= 5 &&
    input.elevationChangeYd >= 4 &&
    input.wind !== null &&
    input.wind.speedMps >= 1.5 &&
    (input.wind.alphaDeg <= 45 || input.wind.alphaDeg >= 315),
  build: (input) => {
    const primary = pickClub(input.bag, 4);
    const second = pickClub(input.bag, 3);
    const third = pickClub(input.bag, 5);
    return {
      recommended: toRec(primary, 2.87, 0, 174),
      alternatives: [
        toRec(primary, 2.87, 0, 174),
        toRec(second, 2.89, 0.02, 185),
        toRec(third, 2.94, 0.07, 163),
      ],
      playsLikeYd: 172,
      breakdown: {
        baseDistanceYd: 155,
        elevationDeltaYd: 8,
        windDeltaYd: 9,
        altitudeTempDeltaYd: 0,
        summaryLine: "155 to the pin, +8 uphill, 6 mph into = plays 172.",
        factors: [
          "155 yd to the pin",
          "+8 yd for uphill lie",
          "+9 yd for 6 mph into the wind",
          `Your ${primary.clubClass} carries 174 ± 10 yd`,
        ],
      },
      windAssumedCalm: false,
      modelVersion: "mock-fixture-v0",
    };
  },
};

/** Fixture 2 — calm, flat, fairway. The "nothing interesting happening"
 * case, useful for confirming the UI doesn't invent adjustments. */
const calmFlatFairway: Fixture = {
  matches: (input) =>
    input.wind === null && Math.abs(input.elevationChangeYd) < 1 && input.lie === "fairway",
  build: (input) => {
    const primary = pickClub(input.bag, 3);
    const second = pickClub(input.bag, 2);
    const dist = round(input.distanceToPinYd);
    return {
      recommended: toRec(primary, 2.81, 0, dist),
      alternatives: [toRec(primary, 2.81, 0, dist), toRec(second, 2.83, 0.02, dist + 11)],
      playsLikeYd: dist,
      breakdown: {
        baseDistanceYd: dist,
        elevationDeltaYd: 0,
        windDeltaYd: 0,
        altitudeTempDeltaYd: 0,
        summaryLine: `${dist} to the pin, calm, flat = plays ${dist}.`,
        factors: [`${dist} yd to the pin`, "wind: assumed calm", `Your ${primary.clubClass} carries ${dist} ± 9 yd`],
      },
      windAssumedCalm: true,
      modelVersion: "mock-fixture-v0",
    };
  },
};

const FIXTURES: Fixture[] = [canonicalUphillIntoWind, calmFlatFairway];

/**
 * Trivial fallback for anything not in the fixture table above. Returns a
 * well-formed shape (not a physically meaningful one) so every screen can
 * always render something. Picks the bag club whose calibrated carry (or a
 * flat 150yd guess if none is calibrated) is closest to the raw
 * distance-to-pin — nearest-carry lookup, not a yardage adjustment; it does
 * not apply wind, elevation, or lie in any way.
 */
function fallback(input: RecommendInput): RecommendResult {
  if (input.bag.length === 0) {
    throw new Error("scoring.mock: cannot recommend from an empty bag");
  }
  const carryOf = (c: BagClub) => c.calibratedCarryYd ?? 150;
  const sorted = [...input.bag].sort(
    (a, b) => Math.abs(carryOf(a) - input.distanceToPinYd) - Math.abs(carryOf(b) - input.distanceToPinYd)
  );
  const primary = sorted[0]!;
  const rest = sorted.slice(1, 3);

  const alternatives: ClubRecommendation[] = [
    toRec(primary, 2.9, 0, carryOf(primary)),
    ...rest.map((club, i) => toRec(club, 2.9 + (i + 1) * 0.05, (i + 1) * 0.05, carryOf(club))),
  ];

  const windAssumedCalm = input.wind === null;
  const windFactor = windAssumedCalm
    ? "wind: assumed calm"
    : `wind noted: ${round(input.wind!.speedMps, 1)} mps (mock does not model its effect)`;
  const dist = round(input.distanceToPinYd);

  return {
    recommended: alternatives[0]!,
    alternatives,
    playsLikeYd: dist, // mock: no adjustment applied
    breakdown: {
      baseDistanceYd: dist,
      elevationDeltaYd: 0,
      windDeltaYd: 0,
      altitudeTempDeltaYd: 0,
      summaryLine: `${dist} to the pin = plays ${dist} (mock: no physics applied).`,
      factors: [`${dist} yd to the pin`, windFactor, `Your ${primary.clubClass} carries ${carryOf(primary)} ± 10 yd`],
    },
    windAssumedCalm,
    modelVersion: "mock-fallback-v0",
  };
}

export function mockRecommend(input: RecommendInput): RecommendResult {
  const fixture = FIXTURES.find((f) => f.matches(input));
  return fixture ? fixture.build(input) : fallback(input);
}
