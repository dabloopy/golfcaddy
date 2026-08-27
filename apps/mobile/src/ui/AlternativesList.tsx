import { StyleSheet, Text, View } from "react-native";

import { theme } from "./theme";
import { TOSS_UP_STROKES_THRESHOLD, type ClubRecommendation } from "../model/types";

type Props = {
  /** Alternatives EXCLUDING the recommended club — caller filters
   * result.alternatives (which includes the recommended entry per
   * API_SPEC.md §4.3) before passing it here. */
  alternatives: ClubRecommendation[];
  displayNameFor: (clubId: string) => string;
};

/** Top 1-2 alternatives (2-3 total including the recommendation) with their
 * expected-strokes gap. When a gap is within TOSS_UP_STROKES_THRESHOLD, say
 * so explicitly — architecture.md §4: "the gap is often 0.02 strokes and
 * the user deserves to know it does not matter. That honesty builds more
 * trust than false precision." Never render a bare number with no context;
 * a golfer skimming this screen should not need to do arithmetic to know
 * whether the gap matters. */
export function AlternativesList({ alternatives, displayNameFor }: Props) {
  if (alternatives.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.heading}>Also in play</Text>
      {alternatives.map((alt) => {
        const isTossUp = alt.strokesGapFromBest <= TOSS_UP_STROKES_THRESHOLD;
        return (
          <View key={alt.clubId} style={styles.row} testID={`alternative-${alt.clubId}`}>
            <Text style={styles.name}>{displayNameFor(alt.clubId)}</Text>
            {isTossUp ? (
              <Text style={styles.tossUp}>basically a toss-up</Text>
            ) : (
              <Text style={styles.gap}>+{alt.strokesGapFromBest.toFixed(2)} strokes</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space(2) },
  heading: {
    color: theme.color.textMuted,
    fontSize: theme.font.size.xs,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: theme.space(2),
    borderBottomWidth: 1,
    borderBottomColor: theme.color.border,
  },
  name: { color: theme.color.text, fontSize: theme.font.size.md },
  gap: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  tossUp: { color: theme.color.warn, fontSize: theme.font.size.sm, fontWeight: "600" },
});
