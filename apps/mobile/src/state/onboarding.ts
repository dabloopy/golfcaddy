/**
 * In-memory wizard state for the onboarding flow. Nothing here touches the
 * DB until `complete.tsx` calls `completeOnboarding` (src/db/hooks.ts) —
 * abandoning onboarding mid-flow should never leave a half-written player
 * row.
 */
import { create } from "./tinyStore";
import type { NewPlayer } from "../db/schema";

export type OnboardingDraft = {
  sevenIronCarryYds?: number;
  handicapOrTypicalScore?: number;
  ballFlightTendency?: NewPlayer["ballFlightTendency"];
  preferredTeeName?: string;
};

const initial: OnboardingDraft = {};

export const useOnboardingDraft = create<OnboardingDraft>(initial);

export { defaultBagFromSevenIron } from "../model/clubDisplay";
