/**
 * Component-level test for the honest-uncertainty requirement: when a
 * club's expected-strokes gap is within TOSS_UP_STROKES_THRESHOLD, the UI
 * must say so in words rather than showing a bare number that implies
 * false precision (architecture.md §4 / CLAUDE.md).
 *
 * Note: @testing-library/react-native v14's `render()` is async (React 19
 * concurrent rendering) — every call here is awaited.
 */
import { render, screen } from "@testing-library/react-native";

import { AlternativesList } from "../AlternativesList";
import type { ClubRecommendation } from "../../model/types";

function rec(clubId: string, strokesGapFromBest: number): ClubRecommendation {
  return {
    clubId,
    clubClass: "iron_6",
    expectedStrokes: 2.9 + strokesGapFromBest,
    strokesGapFromBest,
    carryEstimate: { meanYd: 155, sigmaShortYd: 8, sigmaLongYd: 10 },
  };
}

describe("<AlternativesList />", () => {
  it("renders a toss-up label instead of a number when the gap is within threshold", async () => {
    await render(<AlternativesList alternatives={[rec("a", 0.01)]} displayNameFor={() => "6 Iron"} />);
    expect(screen.getByText(/toss-up/i)).toBeTruthy();
    expect(screen.queryByText(/\+0\.01 strokes/)).toBeNull();
  });

  it("renders the numeric gap when it's meaningfully large", async () => {
    await render(<AlternativesList alternatives={[rec("b", 0.35)]} displayNameFor={() => "8 Iron"} />);
    expect(screen.getByText("+0.35 strokes")).toBeTruthy();
  });

  it("renders nothing for an empty alternatives list", async () => {
    const { toJSON } = await render(<AlternativesList alternatives={[]} displayNameFor={() => ""} />);
    expect(toJSON()).toBeNull();
  });
});
