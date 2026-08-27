import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";

import { startRound, useCurrentPlayer } from "../src/db/hooks";
import type { NewRound } from "../src/db/schema";
import { Button, Card, theme } from "../src/ui";

const ROUND_TYPES: { label: string; value: NewRound["roundType"] }[] = [
  { label: "18-hole round", value: "regulation_18" },
  { label: "9-hole round", value: "regulation_9" },
  { label: "Par-3 course", value: "par3_course" },
  { label: "Range session", value: "range" },
];

export default function StartRoundScreen() {
  const { player } = useCurrentPlayer();
  const [starting, setStarting] = useState(false);

  if (player === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.color.accent} />
      </View>
    );
  }

  if (player === null) {
    // Not a redirect loop risk — onboarding/complete.tsx routes back here.
    router.replace("/onboarding/welcome");
    return null;
  }

  async function handleStart(roundType: NewRound["roundType"]) {
    if (!player || player === "loading") return;
    setStarting(true);
    const roundId = await startRound({ playerId: player.id, roundType, teeName: player.preferredTeeName ?? undefined });
    setStarting(false);
    router.push(`/round/${roundId}/hole/1`);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Start a round</Text>
      <Text style={styles.subheading}>
        Distance-to-pin entry is manual in this build — no GPS yet.
      </Text>
      <View style={styles.list}>
        {ROUND_TYPES.map((rt) => (
          <Card key={rt.value} style={styles.card}>
            <Text style={styles.roundLabel}>{rt.label}</Text>
            <Button label="Start" onPress={() => handleStart(rt.value)} disabled={starting} />
          </Card>
        ))}
      </View>
      <View style={styles.footer}>
        <Button label="Bag setup" variant="secondary" onPress={() => router.push("/bag")} />
        <Button label="Settings" variant="secondary" onPress={() => router.push("/settings")} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.color.background,
  },
  container: {
    padding: theme.space(4),
    gap: theme.space(4),
    backgroundColor: theme.color.background,
  },
  heading: { color: theme.color.text, fontSize: theme.font.size.xl, fontWeight: "800" },
  subheading: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  list: { gap: theme.space(3) },
  card: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  roundLabel: { color: theme.color.text, fontSize: theme.font.size.md },
  footer: { flexDirection: "row", gap: theme.space(3), marginTop: theme.space(4) },
});
