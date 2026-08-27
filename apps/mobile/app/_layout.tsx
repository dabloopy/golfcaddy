import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useDatabaseMigrations } from "../src/db/client";
import { theme } from "../src/ui/theme";

export default function RootLayout() {
  const { success, error } = useDatabaseMigrations();

  if (error) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <Text style={styles.errorTitle}>Database migration failed</Text>
          <Text style={styles.errorBody}>{error.message}</Text>
        </View>
      </SafeAreaProvider>
    );
  }

  if (!success) {
    return (
      <SafeAreaProvider>
        <View style={styles.center}>
          <ActivityIndicator color={theme.color.accent} size="large" />
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: theme.color.background },
          headerTintColor: theme.color.text,
          contentStyle: { backgroundColor: theme.color.background },
        }}
      >
        <Stack.Screen name="index" options={{ title: "Caddybot" }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="bag" options={{ title: "Your Bag" }} />
        <Stack.Screen name="settings" options={{ title: "Settings" }} />
        <Stack.Screen name="round/[roundId]/hole/[n]" options={{ title: "Shot" }} />
      </Stack>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.color.background,
    padding: theme.space(4),
    gap: theme.space(2),
  },
  errorTitle: { color: theme.color.danger, fontSize: theme.font.size.lg, fontWeight: "700" },
  errorBody: { color: theme.color.textMuted, textAlign: "center" },
});
