/**
 * Display labels and Phase 1 cold-start defaults for the canonical
 * ClubClass enum (contracts/model-v1.schema.json). The ratios below are
 * rough population defaults for scaling off the 7-iron carry anchor
 * (architecture.md §3.7) — a starting point the user is expected to
 * correct in bag.tsx, NOT a physics computation. No wind, elevation, or
 * lie enters into it, just a fixed multiplier table.
 */
import type { ClubClass } from "./types";

export const CLUB_CLASS_LABEL: Record<ClubClass, string> = {
  driver: "Driver",
  wood_3: "3 Wood",
  wood_5: "5 Wood",
  hybrid_2: "2 Hybrid",
  hybrid_3: "3 Hybrid",
  hybrid_4: "4 Hybrid",
  hybrid_5: "5 Hybrid",
  iron_2: "2 Iron",
  iron_3: "3 Iron",
  iron_4: "4 Iron",
  iron_5: "5 Iron",
  iron_6: "6 Iron",
  iron_7: "7 Iron",
  iron_8: "8 Iron",
  iron_9: "9 Iron",
  wedge_pw: "Pitching Wedge",
  wedge_gw: "Gap Wedge",
  wedge_sw: "Sand Wedge",
  wedge_lw: "Lob Wedge",
};

export const ALL_CLUB_CLASSES = Object.keys(CLUB_CLASS_LABEL) as ClubClass[];

/** Default starter bag, ratio applied to the user's 7-iron carry anchor.
 * `iron_7` is fixed at 1.0 by construction — it IS the anchor. */
export const DEFAULT_BAG_PLAN: { clubClass: ClubClass; ratio: number; sortOrder: number }[] = [
  { clubClass: "driver", ratio: 1.55, sortOrder: 0 },
  { clubClass: "wood_3", ratio: 1.38, sortOrder: 1 },
  { clubClass: "wood_5", ratio: 1.28, sortOrder: 2 },
  { clubClass: "iron_4", ratio: 1.15, sortOrder: 3 },
  { clubClass: "iron_5", ratio: 1.1, sortOrder: 4 },
  { clubClass: "iron_6", ratio: 1.05, sortOrder: 5 },
  { clubClass: "iron_7", ratio: 1.0, sortOrder: 6 },
  { clubClass: "iron_8", ratio: 0.93, sortOrder: 7 },
  { clubClass: "iron_9", ratio: 0.85, sortOrder: 8 },
  { clubClass: "wedge_pw", ratio: 0.75, sortOrder: 9 },
  { clubClass: "wedge_sw", ratio: 0.6, sortOrder: 10 },
];

export function defaultBagFromSevenIron(sevenIronCarryYd: number) {
  return DEFAULT_BAG_PLAN.map((entry) => ({
    name: CLUB_CLASS_LABEL[entry.clubClass],
    clubClass: entry.clubClass,
    calibratedCarryYd: Math.round(sevenIronCarryYd * entry.ratio),
    sortOrder: entry.sortOrder,
  }));
}
