/**
 * DELETE-ON-REAL-PACKAGE.
 *
 * A structurally-valid but content-meaningless ModelV1 placeholder.
 * RecommendInput requires a `model: ModelV1` field (the app is meant to
 * load the real ml/export.py-produced model-v1.json as a bundled asset and
 * pass it through — packages/scoring does no file I/O). That artifact is
 * now available at ml/fixtures/model-v1.json but isn't bundled into the app
 * yet, and scoring.mock.ts's fixtures don't read `model` at all (they're
 * canned outputs, not computed from carry priors), so this stub only needs
 * to satisfy the TypeScript shape, not contain real carry priors or a real
 * expected-strokes surface.
 *
 * Pending: bundle ml/fixtures/model-v1.json as an app asset and delete this
 * file.
 */
import type { ModelV1 } from "./types";

export const MOCK_MODEL_PLACEHOLDER: ModelV1 = {
  modelVersion: "v0",
  schemaVersion: "0.0.0",
  goldenFixtureSeed: 0,
  carryTotalSplit: {
    driver: 0.87,
    wood_3: 0.9,
    wood_5: 0.92,
    hybrid_2: 0.93,
    hybrid_3: 0.93,
    hybrid_4: 0.94,
    hybrid_5: 0.94,
    iron_2: 0.94,
    iron_3: 0.95,
    iron_4: 0.95,
    iron_5: 0.96,
    iron_6: 0.97,
    iron_7: 0.97,
    iron_8: 0.98,
    iron_9: 0.99,
    wedge_pw: 1.0,
    wedge_gw: 1.0,
    wedge_sw: 1.0,
    wedge_lw: 1.0,
  },
  carryPriors: [], // fixture-driven mock never reads this
  expectedStrokesSurface: [], // fixture-driven mock never reads this
  quadrature: {
    distribution: "half_student_t",
    nu: 4,
    nodeCount: 0,
    nodes: [],
    weights: [],
  },
};
