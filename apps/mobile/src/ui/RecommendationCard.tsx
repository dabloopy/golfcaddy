import { StyleSheet, Text } from "react-native";

import { Card } from "./Card";
import { theme } from "./theme";
import type { ClubRecommendation } from "../model/types";

type Props = {
  club: ClubRecommendation;
  /** Display label resolved from the bag entry (clubClass is not a display
   * string — e.g. "iron_7" -> "7 Iron"). Resolving that mapping is a UI
   * concern, so it's passed in rather than computed here. */
  displayName: string;
};

/** The headline of the shot screen: the recommended club. Shows expected
 * strokes as supporting evidence, not as the star of the show — the club
 * name is the biggest thing on screen. Carry is shown with its asymmetric
 * short/long spread (population carry distributions are left-skewed, not a
 * single symmetric sigma — API_SPEC.md §4.1). */
export function RecommendationCard({ club, displayName }: Props) {
  const { meanYd, sigmaShortYd, sigmaLongYd } = club.carryEstimate;
  return (
    <Card style={styles.card}>
      <Text style={styles.eyebrow}>Recommended</Text>
      <Text style={styles.club}>{displayName}</Text>
      <Text style={styles.carry}>
        Carries {meanYd} yd (−{sigmaShortYd} / +{sigmaLongYd})
      </Text>
      <Text style={styles.strokes}>{club.expectedStrokes.toFixed(2)} expected strokes</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    borderColor: theme.color.accent,
    borderWidth: 2,
    gap: theme.space(1),
  },
  eyebrow: {
    color: theme.color.accent,
    fontSize: theme.font.size.xs,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  club: { color: theme.color.text, fontSize: theme.font.size.xl, fontWeight: "800" },
  carry: { color: theme.color.textMuted, fontSize: theme.font.size.md },
  strokes: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
});
