/**
 * Confirms the mock is SHAPED correctly against RecommendInput/RecommendResult
 * (API_SPEC.md §4.3) — not that it's physically correct, which is explicitly
 * not its job (binding condition: scoring.mock.ts must never compute
 * physics). Also asserts the honest-uncertainty and assumed-calm-wind
 * behaviors the UI depends on.
 */
import { mockRecommend } from "../scoring.mock";
import { MOCK_MODEL_PLACEHOLDER } from "../mockModel";
import { TOSS_UP_STROKES_THRESHOLD, type BagClub, type RecommendInput } from "../types";

const bag: BagClub[] = [
  { clubId: "driver", clubClass: "driver", calibratedCarryYd: 240 },
  { clubId: "iron4", clubClass: "iron_4", calibratedCarryYd: 172 },
  { clubId: "iron5", clubClass: "iron_5", calibratedCarryYd: 163 },
  { clubId: "iron6", clubClass: "iron_6", calibratedCarryYd: 155 },
  { clubId: "iron7", clubClass: "iron_7", calibratedCarryYd: 150 },
  { clubId: "iron8", clubClass: "iron_8", calibratedCarryYd: 140 },
];

function baseInput(overrides: Partial<RecommendInput> = {}): RecommendInput {
  return {
    model: MOCK_MODEL_PLACEHOLDER,
    distanceToPinYd: 155,
    elevationChangeYd: 8,
    wind: { speedMps: 2.68, alphaDeg: 0 }, // ~6 mph, pure headwind per API_SPEC.md convention
    tempC: 15,
    altitudeFt: 0,
    pressureHpa: 1013.25,
    humidityPct: 50,
    lie: "fairway",
    handicapBand: "15_19",
    bag,
    roundType: "regulation_18",
    swingType: "full",
    ...overrides,
  };
}

describe("scoring.mock recommend()", () => {
  it("returns a RecommendResult shape: recommended + 1-2 alternatives, breakdown, modelVersion", () => {
    const result = mockRecommend(baseInput());
    expect(result.recommended).toBeDefined();
    expect(result.alternatives.length).toBeGreaterThanOrEqual(1);
    expect(result.alternatives.length).toBeLessThanOrEqual(3);
    expect(result.alternatives.some((a) => a.clubId === result.recommended.clubId)).toBe(true);
    expect(typeof result.playsLikeYd).toBe("number");
    expect(result.breakdown.summaryLine.length).toBeGreaterThan(0);
    expect(result.modelVersion.length).toBeGreaterThan(0);
  });

  it("matches the canonical fixture: 155/+8 uphill/6mph into = plays 172", () => {
    const result = mockRecommend(baseInput());
    expect(result.playsLikeYd).toBe(172);
    expect(result.breakdown.summaryLine).toBe("155 to the pin, +8 uphill, 6 mph into = plays 172.");
    expect(result.windAssumedCalm).toBe(false);
  });

  it("surfaces windAssumedCalm=true and does not silently zero out wind when wind is null", () => {
    const result = mockRecommend(baseInput({ wind: null, elevationChangeYd: 0, lie: "fairway" }));
    expect(result.windAssumedCalm).toBe(true);
    expect(result.breakdown.factors.some((f) => f.toLowerCase().includes("assumed calm"))).toBe(true);
  });

  it("flags a near-zero strokes gap as a toss-up per TOSS_UP_STROKES_THRESHOLD", () => {
    const result = mockRecommend(baseInput());
    const tossUps = result.alternatives.filter(
      (a) => a.clubId !== result.recommended.clubId && a.strokesGapFromBest <= TOSS_UP_STROKES_THRESHOLD
    );
    expect(tossUps.length).toBeGreaterThanOrEqual(1);
  });

  it("falls back to a well-formed (not physically meaningful) result for an unrecognized scenario", () => {
    const result = mockRecommend(
      baseInput({ distanceToPinYd: 310, elevationChangeYd: -20, wind: { speedMps: 12, alphaDeg: 90 } })
    );
    expect(result.recommended).toBeDefined();
    expect(result.modelVersion).toBe("mock-fallback-v0");
  });

  it("throws rather than silently recommending from an empty bag", () => {
    expect(() => mockRecommend(baseInput({ bag: [], distanceToPinYd: 999 }))).toThrow(/empty/i);
  });
});
