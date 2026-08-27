/**
 * Phase 4 stub. NO learning. NO Kalman filter. NO hierarchical pooling. Returns population
 * priors behind the exact interface Phase 4 will implement, so recommend.ts's call sites never
 * change shape (API_SPEC.md section 5). Do not add an update() method here -- Phase 4 adds one
 * (Kalman-updated per logged shot); Phase 1 has no learned player model at all.
 */

import type { BagClub, ClubClass, HandicapBand, LieBucket, ModelV1 } from "./types.js";
import { ScoringError } from "./types.js";

export interface PlayerCarryEstimate {
  meanCarryYd: number;
  sigmaShortYd: number;
  sigmaLongYd: number;
  nu: number;
  lateralSigmaYd: number;
  /** Phase 1: always "population". Phase 4 will add "shrinkage"/"learned" here -- the union
   * grows, existing callers pattern-matching on "population" keep working. */
  source: "population";
}

export interface PlayerModel {
  estimateCarry(clubClass: ClubClass, lieBucket: LieBucket): PlayerCarryEstimate;
}

/** The only implementation in Phase 1: looks up model.carryPriors for the given handicapBand,
 * applying calibratedCarryYd as a mean-only override when a BagClub provides one (sigma is not
 * adjusted from a single calibration point -- that requires more than one data point, which is
 * Phase 4 territory). */
export function createPopulationPlayerModel(
  model: ModelV1,
  handicapBand: HandicapBand,
  bag: BagClub[],
): PlayerModel {
  const calibratedByClub = new Map<ClubClass, number>();
  for (const club of bag) {
    if (club.calibratedCarryYd !== undefined) {
      calibratedByClub.set(club.clubClass, club.calibratedCarryYd);
    }
  }

  return {
    estimateCarry(clubClass: ClubClass, lieBucket: LieBucket): PlayerCarryEstimate {
      const prior = model.carryPriors.find(
        (p) => p.clubClass === clubClass && p.handicapBand === handicapBand && p.lieBucket === lieBucket,
      );
      if (!prior) {
        throw new ScoringError(
          "MODEL_SHAPE_INVALID",
          `no carry prior for ${clubClass}/${handicapBand}/${lieBucket}`,
        );
      }
      const meanCarryYd = calibratedByClub.get(clubClass) ?? prior.meanCarryYd;
      return {
        meanCarryYd,
        sigmaShortYd: prior.sigmaShortYd,
        sigmaLongYd: prior.sigmaLongYd,
        nu: prior.nu,
        lateralSigmaYd: prior.lateralSigmaYd,
        source: "population",
      };
    },
  };
}
