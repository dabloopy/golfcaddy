import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Button, theme } from "../../src/ui";
import { useOnboardingDraft } from "../../src/state/onboarding";
import type { NewPlayer } from "../../src/db/schema";

const TENDENCIES: { label: string; value: NonNullable<NewPlayer["ballFlightTendency"]> }[] = [
  { label: "Draw", value: "draw" },
  { label: "Fade", value: "fade" },
  { label: "Straight", value: "straight" },
  { label: "Unpredictable", value: "unpredictable" },
];

const TEE_NAMES = ["Forward", "Middle", "Back", "Championship"];

/** Ball-flight tendency + tee box — collected per architecture.md §3.7's
 * cold-start list. Neither feeds physics in Phase 1's recommend() call
 * (no dispersion modeling until a later phase), but they're stored now so
 * that phase doesn't need a re-onboarding pass. */
export default function TendencyScreen() {
  const [draft, setDraft] = useOnboardingDraft();

  return (
    <View style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.eyebrow}>3 of 4</Text>
        <Text style={styles.title}>Ball flight & tee</Text>

        <Text style={styles.label}>Typical shot shape</Text>
        <View style={styles.chipRow}>
          {TENDENCIES.map((t) => {
            const active = draft.ballFlightTendency === t.value;
            return (
              <Pressable
                key={t.value}
                testID={`tendency-${t.value}`}
                onPress={() => setDraft({ ballFlightTendency: t.value })}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={active ? styles.chipTextActive : styles.chipText}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.label}>Usual tee</Text>
        <View style={styles.chipRow}>
          {TEE_NAMES.map((name) => {
            const active = draft.preferredTeeName === name;
            return (
              <Pressable
                key={name}
                testID={`tee-${name}`}
                onPress={() => setDraft({ preferredTeeName: name })}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={active ? styles.chipTextActive : styles.chipText}>{name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Button label="Next" onPress={() => router.push("/onboarding/complete")} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.color.background,
    padding: theme.space(6),
    justifyContent: "space-between",
  },
  body: { gap: theme.space(3), marginTop: theme.space(12) },
  eyebrow: { color: theme.color.textMuted, fontSize: theme.font.size.sm, letterSpacing: 1 },
  title: { color: theme.color.text, fontSize: theme.font.size.xl, fontWeight: "800", marginBottom: theme.space(2) },
  label: { color: theme.color.textMuted, fontSize: theme.font.size.sm, marginTop: theme.space(3) },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) },
  chip: {
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingVertical: theme.space(2),
    paddingHorizontal: theme.space(3),
  },
  chipActive: { backgroundColor: theme.color.accentMuted, borderColor: theme.color.accent },
  chipText: { color: theme.color.textMuted },
  chipTextActive: { color: theme.color.text, fontWeight: "600" },
});
