/**
 * Expected-strokes surface lookup. Mirrors ml/src/caddybot_ml/decision.py's expected_strokes().
 *
 * Amateur scaling methodology (API_SPEC.md section 3): Broadie's table is PGA Tour ShotLink data.
 * Applied directly to amateurs it makes the recommender far too aggressive. Calibration anchor:
 * a 20-handicap player from 100yd in the fairway averages 3.3-3.5 expected strokes, not the Tour
 * table's 2.80 -- that number comes from CLAUDE.md's binding correctness notes, not from a source
 * this package re-derives. ml/src/caddybot_ml/priors.py fits the actual surface (documented
 * there); this file only does the shared piecewise-linear interpolation over the shipped grid --
 * simple enough that divergence risk between languages is low, but still covered by the golden
 * fixture.
 *
 * The surface's distance grid extends below 50yd (0/10/30) even though CLAUDE.md rule 6 scopes
 * *recommendations* to shots >= 50yd -- the RESULT of an in-scope shot routinely lands under
 * 50yd from the pin, and without a real gradient there, every candidate club whose carry lands
 * anywhere under 50yd scores identically (found by executing a scan before trusting the decision
 * layer -- see recommend.ts section 4.1's header comment).
 */

import type { HandicapBand, ModelV1, StrokesLieCategory } from "./types.js";
import { ScoringError, requireNonNegativeDistance } from "./types.js";

export function expectedStrokes(
  model: ModelV1,
  input: { handicapBand: HandicapBand; lieCategory: StrokesLieCategory; distanceYd: number },
): number {
  requireNonNegativeDistance("distanceYd", input.distanceYd);

  const points = model.expectedStrokesSurface
    .filter((p) => p.handicapBand === input.handicapBand && p.lieCategory === input.lieCategory)
    .slice()
    .sort((a, b) => a.distanceYd - b.distanceYd);

  if (points.length === 0) {
    throw new ScoringError(
      "MODEL_SHAPE_INVALID",
      `no expectedStrokesSurface points for ${input.handicapBand}/${input.lieCategory}`,
    );
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) {
    throw new ScoringError("MODEL_SHAPE_INVALID", "expectedStrokesSurface points malformed");
  }

  if (input.distanceYd <= first.distanceYd) return first.expectedStrokes;
  if (input.distanceYd >= last.distanceYd) return last.expectedStrokes;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (p0 === undefined || p1 === undefined) continue;
    if (input.distanceYd <= p1.distanceYd) {
      const t = (input.distanceYd - p0.distanceYd) / (p1.distanceYd - p0.distanceYd);
      return p0.expectedStrokes + t * (p1.expectedStrokes - p0.expectedStrokes);
    }
  }
  /* istanbul ignore next -- unreachable given the bracketing checks above */
  throw new ScoringError("MODEL_SHAPE_INVALID", "unreachable: distance not bracketed in surface");
}
