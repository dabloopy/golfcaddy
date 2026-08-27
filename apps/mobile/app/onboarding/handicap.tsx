import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button, NumberField, theme } from "../../src/ui";
import { useOnboardingDraft } from "../../src/state/onboarding";

/** Handicap index OR typical 18-hole score — whichever the golfer actually
 * knows. Feeds handicapToBand() (src/model/types.ts), which recommend()
 * uses to pick a realistic expected-strokes surface: CLAUDE.md is explicit
 * that Tour numbers make the recommender "far too aggressive" for a 20. */
export default function HandicapScreen() {
  const [draft, setDraft] = useOnboardingDraft();
  const [text, setText] = useState(
    draft.handicapOrTypicalScore !== undefined ? String(draft.handicapOrTypicalScore) : ""
  );

  const parsed = Number(text);
  const valid = text.length === 0 || (Number.isFinite(parsed) && parsed >= 0 && parsed <= 54);

  function handleNext() {
    setDraft({ handicapOrTypicalScore: text.length > 0 ? parsed : undefined });
    router.push("/onboarding/tendency");
  }

  return (
    <View style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.eyebrow}>2 of 4</Text>
        <Text style={styles.title}>What's your handicap index?</Text>
        <Text style={styles.help}>
          No handicap? Enter roughly how many strokes over par you typically shoot for 18 holes
          instead (e.g. a 95 on a par-72 course is about a 23). This changes how aggressive the
          recommendation is — not just the distance.
        </Text>
        <NumberField
          testID="handicap-input"
          label="Handicap index (or strokes over par)"
          value={text}
          onChangeText={setText}
          placeholder="18"
        />
        {!valid ? <Text style={styles.error}>Enter a number between 0 and 54, or leave blank.</Text> : null}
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
