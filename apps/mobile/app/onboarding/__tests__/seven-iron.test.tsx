/**
 * The cold-start anchor question is the single most important input in
 * onboarding (architecture.md §3.7) — this test locks down that the field
 * is validated (60-220 yd) and that a press on "Next" is a no-op until a
 * plausible carry is entered, so a stray tap can't save a garbage anchor
 * for every other distance in the app.
 *
 * Note: @testing-library/react-native v14's `render()` AND `fireEvent()`
 * are both async (React 19 concurrent rendering) — every call is awaited.
 */
import { fireEvent, render, screen } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));

import { router } from "expo-router";
import SevenIronScreen from "../seven-iron";
import { useOnboardingDraft } from "../../../src/state/onboarding";

describe("<SevenIronScreen />", () => {
  beforeEach(() => {
    // The onboarding draft is a deliberate module-level singleton (it must
    // survive navigating between onboarding screens in the real app) — but
    // that means it needs an explicit reset between test cases.
    useOnboardingDraft.resetForTests();
  });

  it("ignores a press on Next until a plausible carry is entered, then proceeds once it is", async () => {
    await render(<SevenIronScreen />);

    await fireEvent.press(screen.getByText("Next"));
    expect(router.push).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId("seven-iron-carry-input"), "150");
    await fireEvent.press(screen.getByText("Next"));
    expect(router.push).toHaveBeenCalledWith("/onboarding/handicap");
  });

  it("rejects an out-of-range carry (e.g. a driver total typed by mistake) with an inline error", async () => {
    await render(<SevenIronScreen />);
    await fireEvent.changeText(screen.getByTestId("seven-iron-carry-input"), "310");
    expect(screen.getByText(/between 60 and 220/i)).toBeTruthy();
    await fireEvent.press(screen.getByText("Next"));
    expect(router.push).not.toHaveBeenCalled();
  });
});
