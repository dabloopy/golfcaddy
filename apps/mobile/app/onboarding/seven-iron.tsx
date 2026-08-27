import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button, NumberField, theme } from "../../src/ui";
import { useOnboardingDraft } from "../../src/state/onboarding";

/** The cold-start anchor question (architecture.md §3.7): 7-iron CARRY, not
 * driver distance. People quote driver total including ~30 yd of roll and
 * inflate it by ego; 7-iron carry is the honest number. This screen is
 * deliberately alone on its own step, not bundled with the rest of the
 * questionnaire, so it doesn't get skimmed past. */
export default function SevenIronScreen() {
  const [draft, setDraft] = useOnboardingDraft();
  const [text, setText] = useState(draft.sevenIronCarryYds ? String(draft.sevenIronCarryYds) : "");

  const parsed = Number(text);
  const valid = text.length > 0 && Number.isFinite(parsed) && parsed >= 60 && parsed <= 220;

  function handleNext() {
    if (!valid) return;
    setDraft({ sevenIronCarryYds: parsed });
    router.push("/onboarding/handicap");
  }

  return (
    <View style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.eyebrow}>1 of 4</Text>
        <Text style={styles.title}>How far does your 7-iron CARRY?</Text>
        <Text style={styles.help}>
          Carry, not total — the distance to where it first lands, not where it stops rolling.
          Not your driver. If you're not sure, guess low; you can correct it later in Bag setup.
        </Text>
        <NumberField
          testID="seven-iron-carry-input"
          label="7-iron carry"
          value={text}
          onChangeText={setText}
          placeholder="150"
          suffix="yd"
          autoFocus
        />
        {text.length > 0 && !valid ? (
          <Text style={styles.error}>Enter a number between 60 and 220 yards.</Text>
        ) : null}
      </View>
      <Button label="Next" onPress={handleNext} disabled={!valid} />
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
  body: { gap: theme.space(4), marginTop: theme.space(12) },
  eyebrow: { color: theme.color.textMuted, fontSize: theme.font.size.sm, letterSpacing: 1 },
  title: { color: theme.color.text, fontSize: theme.font.size.xl, fontWeight: "800" },
  help: { color: theme.color.textMuted, fontSize: theme.font.size.md, lineHeight: 22 },
  error: { color: theme.color.danger, fontSize: theme.font.size.sm },
});
