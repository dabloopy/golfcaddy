/**
 * Assembles a RecommendInput from DB rows and manual-entry UI state. This
 * is plumbing (renaming fields, filling in Phase-1 defaults for inputs the
 * UI doesn't collect yet) — it does not compute a yardage adjustment,
 * decompose wind, or rank clubs. All of that stays inside recommend()
 * (today: scoring.mock.ts's fixtures).
 */
import { getModel } from "./scoring";
import { handicapToBand } from "./types";
import type { BagClub, Lie, RecommendInput, RoundType, WindInput } from "./types";
import type { Club, Hole, Player } from "../db/schema";

/**
 * Phase 1 has no weather API and no manual temperature/altitude/pressure
 * entry (out of the explicit Phase 1 scope — only distance-to-pin, lie,
 * and wind are manual inputs). Standard sea-level atmosphere is used as an
 * explicit, documented default rather than inventing UI for it. If this
 * becomes user-visible before Phase 1 ships, surface it the same way wind
 * is: an honest "assumed standard conditions" flag, not silent precision.
 */
export const STANDARD_CONDITIONS = {
  tempC: 15,
  altitudeFt: 0,
  pressureHpa: 1013.25,
  humidityPct: 50,
};

/** Conservative default when the player skipped the handicap question —
 * mid-pack rather than scratch, since CLAUDE.md warns Tour-caliber
 * assumptions make the recommender "far too aggressive" for most amateurs. */
const DEFAULT_HANDICAP_INDEX = 18;

export function buildBagClubs(clubs: Club[]): BagClub[] {
  return clubs
    .filter((c) => c.inBag && !c.deletedAt)
    .map((c) => ({
      clubId: c.id,
      clubClass: c.clubClass,
      calibratedCarryYd: c.calibratedCarryYd ?? undefined,
    }));
}

export function buildWindInput(hole: Hole): WindInput {
  if (hole.windSpeedMps == null || hole.windAlphaDeg == null) return null;
  return { speedMps: hole.windSpeedMps, alphaDeg: hole.windAlphaDeg };
}

export function buildRecommendInput(input: {
  player: Player;
  hole: Hole;
  clubs: Club[];
  roundType: RoundType;
}): RecommendInput | null {
  const { player, hole, clubs, roundType } = input;
  if (hole.distanceToPinYd == null || hole.lie == null) return null;

  const bag = buildBagClubs(clubs);
  if (bag.length === 0) return null;

  return {
    model: getModel(),
    distanceToPinYd: hole.distanceToPinYd,
    elevationChangeYd: hole.elevationChangeYd ?? 0,
    wind: buildWindInput(hole),
    lie: hole.lie as Lie,
    handicapBand: handicapToBand(player.handicapOrTypicalScore ?? DEFAULT_HANDICAP_INDEX),
    bag,
    roundType,
    swingType: "full", // Phase 1 UI never offers partial/punch/chip/pitch/putt
    ...STANDARD_CONDITIONS,
  };
}
