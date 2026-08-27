import { StyleSheet, Text, View } from "react-native";

import { Card } from "./Card";
import { theme } from "./theme";
import type { PlaysLikeBreakdown } from "../model/types";

type Props = {
  breakdown: PlaysLikeBreakdown;
  windAssumedCalm: boolean;
};

/** The plain-English "why" — the product's differentiator per the brief.
 * Renders exactly the factor lines the model handed back; this component
 * does no formatting math of its own (no rounding, no unit conversion) —
 * it trusts scoring.ts to have already produced human-readable strings.
 * Air density must already be collapsed to one line upstream — this
 * component has no way to enforce that, it just renders what it's given. */
export function AdjustmentBreakdown({ breakdown, windAssumedCalm }: Props) {
  return (
    <Card style={styles.card}>
      <Text style={styles.summary}>{breakdown.summaryLine}</Text>
      {windAssumedCalm ? (
        <Text style={styles.calmFlag} testID="wind-assumed-calm-flag">
          Wind: assumed calm (not set)
        </Text>
      ) : null}
      <View style={styles.factors}>
        {breakdown.factors.map((factor, i) => (
          <Text key={i} style={styles.factor}>
            · {factor}
          </Text>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: theme.space(2) },
  summary: { color: theme.color.text, fontSize: theme.font.size.md, fontWeight: "600" },
  calmFlag: {
    color: theme.color.warn,
    fontSize: theme.font.size.sm,
    fontWeight: "600",
  },
  factors: { gap: theme.space(1) },
  factor: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
});
