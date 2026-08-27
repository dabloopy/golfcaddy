import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { Button, theme } from "../../src/ui";

export default function WelcomeScreen() {
  return (
    <View style={styles.container}>
      <View style={styles.body}>
        <Text style={styles.title}>Caddybot</Text>
        <Text style={styles.subtitle}>
          A club recommendation that shows its work — the yardage, the conditions, and why.
        </Text>
        <Text style={styles.note}>
          First, a few questions. Takes about a minute. We ask for your 7-iron carry, not your
          driver distance — it's the one number golfers report honestly.
        </Text>
      </View>
      <Button label="Get started" onPress={() => router.push("/onboarding/seven-iron")} />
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
  body: { gap: theme.space(4), marginTop: theme.space(16) },
  title: { color: theme.color.accent, fontSize: 40, fontWeight: "800" },
  subtitle: { color: theme.color.text, fontSize: theme.font.size.lg, fontWeight: "600" },
  note: { color: theme.color.textMuted, fontSize: theme.font.size.md, lineHeight: 22 },
});
