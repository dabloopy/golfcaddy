import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { getDb } from "../src/db/client";
import { useCurrentPlayer } from "../src/db/hooks";
import { players } from "../src/db/schema";
import { eq } from "drizzle-orm";
import { Button, Card, NumberField, theme } from "../src/ui";

/** Edit the onboarding answers directly, rather than re-running the whole
 * wizard — a golfer's 7-iron carry or handicap changes over a season and
 * shouldn't require deleting the app to fix. */
export default function SettingsScreen() {
  const { player, reload } = useCurrentPlayer();
  const [sevenIron, setSevenIron] = useState("");
  const [handicap, setHandicap] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (player && player !== "loading") {
      setSevenIron(String(player.sevenIronCarryYds));
      setHandicap(player.handicapOrTypicalScore != null ? String(player.handicapOrTypicalScore) : "");
    }
  }, [player]);

  async function handleSave() {
    if (!player || player === "loading") return;
    const db = getDb();
    const parsedSeven = Number(sevenIron);
    const parsedHandicap = handicap.length > 0 ? Number(handicap) : null;
    await db
      .update(players)
      .set({
        sevenIronCarryYds: Number.isFinite(parsedSeven) ? parsedSeven : player.sevenIronCarryYds,
        handicapOrTypicalScore: parsedHandicap,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(players.id, player.id));
    setSaved(true);
    reload();
  }

  if (player === "loading" || player === null) {
    return (
      <View style={styles.container}>
        <Text style={styles.help}>No profile yet — complete onboarding first.</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Card style={styles.card}>
        <NumberField
          testID="settings-seven-iron"
          label="7-iron carry"
          value={sevenIron}
          onChangeText={(t) => {
            setSevenIron(t);
            setSaved(false);
          }}
          suffix="yd"
        />
        <NumberField
          testID="settings-handicap"
          label="Handicap index (or strokes over par)"
          value={handicap}
          onChangeText={(t) => {
            setHandicap(t);
            setSaved(false);
          }}
        />
      </Card>
      <Text style={styles.note}>
        Changing your 7-iron carry here does NOT rescale the rest of your bag automatically — edit
        individual club distances in Bag setup.
      </Text>
      <Button label={saved ? "Saved" : "Save"} onPress={handleSave} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: theme.space(4), gap: theme.space(4), backgroundColor: theme.color.background },
  card: { gap: theme.space(3) },
  help: { color: theme.color.textMuted },
  note: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
});
