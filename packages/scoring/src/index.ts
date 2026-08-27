/**
 * Public entry point of @caddybot/scoring. Pure TypeScript -- no react, react-native, or expo-*
 * imports anywhere in this package or its dependency graph (CLAUDE.md's single most important
 * constraint). Runs in a plain Node test runner.
 */

export * from "./types.js";

export {
  airDensityKgm3,
  decomposeWind,
  windComponentsFromRelative,
  windDeltaYd,
  elevationAdjustmentYd,
  altitudeCarryGainPct,
  temperatureCarryGainPct,
  playsLikeYardage,
} from "./physics.js";
export type { WindComponents, PlaysLikeBreakdown, PlaysLikeInput, PlaysLikeResult } from "./physics.js";

export { expectedStrokes } from "./strokes.js";

export { recommend, splitPointYd, lossDistance, DEFAULT_LIE_FEASIBILITY } from "./recommend.js";
export type { RecommendInput, RecommendResult, ClubRecommendation, LieFeasibilityRule } from "./recommend.js";

export { createPopulationPlayerModel } from "./player.js";
export type { PlayerModel, PlayerCarryEstimate } from "./player.js";
