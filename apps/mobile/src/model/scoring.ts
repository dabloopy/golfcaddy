/**
 * Single import surface for club recommendation.
 *
 * Every screen imports `recommend` from HERE, never from scoring.mock.ts
 * directly and never re-implements anything from packages/scoring locally —
 * no yardage adjustment or club-selection math belongs in a component.
 *
 * Today this re-exports the fixture-driven mock (see scoring.mock.ts —
 * DELETE-ON-REAL-PACKAGE) plus a placeholder model artifact (see
 * mockModel.ts — also DELETE-ON-REAL-PACKAGE). `@caddybot/scoring` now
 * exists as a package (packages/scoring), but is not yet wired in here —
 * that swap is a separate decision. Once it's added as a workspace
 * dependency, swap the body of `recommend` below to call the real package
 * and delete both mock files. No caller elsewhere in the app should need
 * to change.
 */
import { MOCK_MODEL_PLACEHOLDER } from "./mockModel";
import { mockRecommend } from "./scoring.mock";
import type { RecommendInput, RecommendResult } from "./types";

/** The bundled model artifact. Pending: @caddybot/scoring not yet wired in
 * — once it is, bundle the real ml/export.py-produced model-v1.json
 * (already available at ml/fixtures/model-v1.json) as an asset and load it
 * here instead of the placeholder. Everything downstream already expects a
 * `ModelV1`, so this is the only line that needs to change. */
export function getModel() {
  return MOCK_MODEL_PLACEHOLDER;
}

export function recommend(input: RecommendInput): RecommendResult {
  // Pending: @caddybot/scoring not yet wired in. Replace with
  // `import { recommend } from "@caddybot/scoring"` when that swap happens.
  return mockRecommend(input);
}

export * from "./types";
