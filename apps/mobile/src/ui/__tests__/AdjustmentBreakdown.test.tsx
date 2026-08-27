/**
 * Note: @testing-library/react-native v14's `render()` is async (React 19
 * concurrent rendering) — every call here is awaited.
 */
import { render, screen } from "@testing-library/react-native";

import { AdjustmentBreakdown } from "../AdjustmentBreakdown";

describe("<AdjustmentBreakdown />", () => {
  it("surfaces an explicit 'assumed calm' flag rather than silently defaulting wind to zero", async () => {
    await render(
      <AdjustmentBreakdown
        windAssumedCalm
        breakdown={{
          baseDistanceYd: 150,
          elevationDeltaYd: 0,
          windDeltaYd: 0,
          altitudeTempDeltaYd: 0,
          summaryLine: "150 to the pin = plays 150.",
          factors: ["150 yd to the pin", "wind: assumed calm"],
        }}
      />
    );
    expect(screen.getByTestId("wind-assumed-calm-flag")).toBeTruthy();
  });

  it("does not show the calm flag once wind has been set", async () => {
    await render(
      <AdjustmentBreakdown
        windAssumedCalm={false}
        breakdown={{
          baseDistanceYd: 155,
          elevationDeltaYd: 8,
          windDeltaYd: 9,
          altitudeTempDeltaYd: 0,
          summaryLine: "155 to the pin, +8 uphill, 6 mph into = plays 172.",
          factors: ["155 yd to the pin", "+8 yd for uphill lie", "+9 yd for 6 mph into the wind"],
        }}
      />
    );
    expect(screen.queryByTestId("wind-assumed-calm-flag")).toBeNull();
    expect(screen.getByText("155 to the pin, +8 uphill, 6 mph into = plays 172.")).toBeTruthy();
  });
});
