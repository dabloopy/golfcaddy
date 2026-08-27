import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { completeOnboarding, upsertClub } from "../../src/db/hooks";
import { defaultBagFromSevenIron } from "../../src/model/clubDisplay";
import { Button, Card, theme } from "../../src/ui";
import { useOnboardingDraft } from "../../src/state/onboarding";

/** Step 4 of 4: shows the starter bag derived from the 7-iron anchor
 * (architecture.md §3.7 ratios), saves the player + bag, then hands off to
 * /bag so the user can correct any club before their first round — the
 * ratios are a starting point, not a claim of accuracy. */
export default function CompleteScreen() {
  const [draft] = useOnboardingDraft();
  const [saving, setSaving] = useState(false);

  const starterBag = useMemo(
    () => (draft.sevenIronCarryYds ? defaultBagFromSevenIron(draft.sevenIronCarryYds) : []),
    [draft.sevenIronCarryYds]
  );

  async function handleFinish() {
    if (!draft.sevenIronCarryYds) {
      router.replace("/onboarding/seven-iron");
      return;
    }
    setSaving(true);
    const player = await completeOnboarding({
      sevenIronCarryYds: draft.sevenIronCarryYds,
      handicapOrTypicalScore: draft.handicapOrTypicalScore,
      ballFlightTendency: draft.ballFlightTendency,
      preferredTeeName: draft.preferredTeeName,
    });
    await Promise.all(
      starterBag.map((club) =>
        upsertClub({
          playerId: player.id,
          name: club.name,
          clubClass: club.clubClass,
          calibratedCarryYd: club.calibratedCarryYd,
          sortOrder: club.sortOrder,
          inBag: true,
        })
      )
    );
    setSaving(false);
    router.replace("/bag");
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.eyebrow}>4 of 4</Text>
        <Text style={styles.title}>Your starter bag</Text>
        <Text style={styles.help}>
          Scaled from your 7-iron carry. These are rough population defaults, not measured — you'll
          want to correct anything that doesn't match your actual game before your first round.
        </Text>
        <Card style={styles.card}>
          {starterBag.map((club) => (
            <View key={club.clubClass} style={styles.row}>
              <Text style={styles.clubName}>{club.name}</Text>
              <Text style={styles.clubCarry}>{club.calibratedCarryYd} yd</Text>
            </View>
          ))}
        </Card>
      </ScrollView>
      <Button label={saving ? "Saving…" : "Save & go to Bag"} onPress={handleFinish} disabled={saving} />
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
  body: { gap: theme.space(4), marginTop: theme.space(8) },
  eyebrow: { color: theme.color.textMuted, fontSize: theme.font.size.sm, letterSpacing: 1 },
  title: { color: theme.color.text, fontSize: theme.font.size.xl, fontWeight: "800" },
  help: { color: theme.color.textMuted, fontSize: theme.font.size.md, lineHeight: 22 },
  card: { gap: theme.space(1) },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: theme.space(2),
    borderBottomWidth: 1,
    borderBottomColor: theme.color.border,
  },
  clubName: { color: theme.color.text, fontSize: theme.font.size.md },
  clubCarry: { color: theme.color.textMuted, fontSize: theme.font.size.md },
});
