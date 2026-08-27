import { StyleSheet, Text, TextInput, View } from "react-native";

import { theme } from "./theme";

type Props = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  suffix?: string;
  testID?: string;
  autoFocus?: boolean;
};

/** Numeric text input used throughout onboarding, bag setup, and the shot
 * screen's manual distance entry. Deliberately a plain decimal keyboard
 * input, not a stepper — golfers know the number, they don't want to tap
 * a +/- forty times. */
export function NumberField({
  label,
  value,
  onChangeText,
  placeholder,
  suffix,
  testID,
  autoFocus,
}: Props) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.color.textMuted}
          keyboardType="decimal-pad"
          autoFocus={autoFocus}
          style={styles.input}
        />
        {suffix ? <Text style={styles.suffix}>{suffix}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space(1) },
  label: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.color.surfaceAlt,
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingHorizontal: theme.space(4),
  },
  input: {
    flex: 1,
    color: theme.color.text,
    fontSize: theme.font.size.xl,
    paddingVertical: theme.space(3),
  },
  suffix: { color: theme.color.textMuted, fontSize: theme.font.size.md },
});
