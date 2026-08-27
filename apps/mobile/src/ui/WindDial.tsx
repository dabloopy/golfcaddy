import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { theme } from "./theme";
import { mphToMps, mpsToMph } from "../model/units";
import type { WindInput } from "../model/types";

type Props = {
  value: WindInput;
  onChange: (wind: WindInput) => void;
};

/**
 * Wind captured relative to the golfer facing the target — no compass, no
 * shot bearing (Phase 1 has neither GPS nor a magnetometer reading). Angle
 * convention is `alphaDeg` exactly as physics.ts's `windComponentsFromRelative`
 * expects it (API_SPEC.md §2.2), so this component hands its value straight
 * through with NO decomposition on the app side:
 *
 *   0   = wind blowing INTO the golfer (headwind, hurts carry)
 *   90  = wind coming from the golfer's LEFT (pure left-to-right cross)
 *   180 = wind blowing AT the golfer's BACK (tailwind, helps carry)
 *   270 = wind coming from the golfer's RIGHT (pure right-to-left cross)
 *
 * Speed is shown in mph (US golf convention) and converted to mps at this
 * boundary via a plain unit-conversion constant (src/model/units.ts) —
 * arithmetic, not physics.
 */
const ANGLE_OPTIONS: { label: string; angleDeg: number }[] = [
  { label: "Into", angleDeg: 0 },
  { label: "Into ↖", angleDeg: 315 },
  { label: "From left", angleDeg: 90 },
  { label: "Helping ↖", angleDeg: 135 },
  { label: "Helping", angleDeg: 180 },
  { label: "Helping ↗", angleDeg: 225 },
  { label: "From right", angleDeg: 270 },
  { label: "Into ↗", angleDeg: 45 },
];

const SPEED_OPTIONS_MPH = [5, 10, 15, 20, 25];

export function WindDial({ value, onChange }: Props) {
  const [speedMph, setSpeedMph] = useState(value ? Math.round(mpsToMph(value.speedMps)) : 10);

  const setCalm = () => onChange(null);
  const setAngle = (angleDeg: number) => onChange({ speedMps: mphToMps(speedMph), alphaDeg: angleDeg });
  const setSpeedValue = (mph: number) => {
    setSpeedMph(mph);
    if (value) onChange({ speedMps: mphToMps(mph), alphaDeg: value.alphaDeg });
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Wind (relative to your target line)</Text>

      <Pressable
        testID="wind-calm"
        onPress={setCalm}
        style={[styles.calmChip, value === null && styles.calmChipActive]}
      >
        <Text style={value === null ? styles.calmTextActive : styles.calmText}>
          Assume calm
        </Text>
      </Pressable>

      <View style={styles.grid}>
        {ANGLE_OPTIONS.map((opt) => {
          const active = value !== null && value.alphaDeg === opt.angleDeg;
          return (
            <Pressable
              key={opt.angleDeg}
              testID={`wind-angle-${opt.angleDeg}`}
              onPress={() => setAngle(opt.angleDeg)}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={active ? styles.chipTextActive : styles.chipText}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.speedRow}>
        {SPEED_OPTIONS_MPH.map((mph) => {
          const active = speedMph === mph;
          return (
            <Pressable
              key={mph}
              testID={`wind-speed-${mph}`}
              onPress={() => setSpeedValue(mph)}
              style={[styles.speedChip, active && styles.chipActive]}
            >
              <Text style={active ? styles.chipTextActive : styles.chipText}>{mph}</Text>
            </Pressable>
          );
        })}
        <Text style={styles.speedUnit}>mph</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space(2) },
  label: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  calmChip: {
    alignSelf: "flex-start",
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingVertical: theme.space(2),
    paddingHorizontal: theme.space(3),
  },
  calmChipActive: { backgroundColor: theme.color.accentMuted, borderColor: theme.color.accent },
  calmText: { color: theme.color.textMuted },
  calmTextActive: { color: theme.color.text, fontWeight: "600" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) },
  chip: {
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingVertical: theme.space(2),
    paddingHorizontal: theme.space(3),
  },
  chipActive: { backgroundColor: theme.color.accentMuted, borderColor: theme.color.accent },
  chipText: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  chipTextActive: { color: theme.color.text, fontSize: theme.font.size.sm, fontWeight: "600" },
  speedRow: { flexDirection: "row", alignItems: "center", gap: theme.space(2) },
  speedChip: {
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingVertical: theme.space(2),
    paddingHorizontal: theme.space(3),
  },
  speedUnit: { color: theme.color.textMuted, marginLeft: theme.space(1) },
});
