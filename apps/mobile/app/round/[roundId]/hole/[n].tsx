import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { getDb } from "../../../../src/db/client";
import { getOrCreateHole, updateHole, useBag, useCurrentPlayer } from "../../../../src/db/hooks";
import { rounds, type Hole } from "../../../../src/db/schema";
import { buildRecommendInput } from "../../../../src/model/buildRecommendInput";
import { recommend, ScoringError } from "../../../../src/model/scoring";
import type { Lie, RecommendResult, RoundType } from "../../../../src/model/types";
import {
  AdjustmentBreakdown,
  AlternativesList,
  NumberField,
  RecommendationCard,
  WindDial,
  theme,
} from "../../../../src/ui";
import { eq } from "drizzle-orm";

const LIE_OPTIONS: { label: string; value: Lie }[] = [
  { label: "Tee", value: "tee" },
  { label: "Fairway", value: "fairway" },
  { label: "Light rough", value: "light_rough" },
  { label: "Heavy rough", value: "heavy_rough" },
  { label: "Bunker", value: "bunker" },
  { label: "Trouble", value: "trouble" },
];

export default function ShotScreen() {
  const { roundId, n } = useLocalSearchParams<{ roundId: string; n: string }>();
  const holeNumber = Number(n);

  const { player } = useCurrentPlayer();
  const playerId = player === "loading" || player === null ? undefined : player.id;
  const { bag } = useBag(playerId);

  const [hole, setHole] = useState<Hole | null>(null);
  const [roundType, setRoundType] = useState<RoundType | null>(null);

  const [distanceText, setDistanceText] = useState("");
  const [elevationText, setElevationText] = useState("");
  const [lie, setLie] = useState<Lie | null>(null);

  useEffect(() => {
    if (!roundId || !Number.isFinite(holeNumber)) return;
    (async () => {
      const h = await getOrCreateHole(roundId, holeNumber);
      setHole(h);
      setDistanceText(h.distanceToPinYd != null ? String(h.distanceToPinYd) : "");
      setElevationText(h.elevationChangeYd != null ? String(h.elevationChangeYd) : "");
      setLie((h.lie as Lie | null) ?? null);

      const db = getDb();
      const r = await db.select().from(rounds).where(eq(rounds.id, roundId)).limit(1);
      setRoundType(r[0]?.roundType ?? "regulation_18");
    })();
  }, [roundId, holeNumber]);

  const distance = Number(distanceText);
  const distanceValid = distanceText.length > 0 && Number.isFinite(distance) && distance > 0;
  const elevation = elevationText.length > 0 ? Number(elevationText) : 0;

  async function persist(patch: Partial<Hole>) {
    if (!hole) return;
    const merged = { ...hole, ...patch };
    setHole(merged);
    await updateHole(hole.id, patch);
  }

  async function handleWindChange(wind: { speedMps: number; alphaDeg: number } | null) {
    await persist({
      windSpeedMps: wind?.speedMps ?? null,
      windAlphaDeg: wind?.alphaDeg ?? null,
      weatherSource: wind ? "manual" : "none",
    });
  }

  const { result, error } = useMemo(() => {
    if (!hole || !player || player === "loading" || !roundType) return { result: null, error: null };
    if (!distanceValid || !lie || bag.length === 0) return { result: null, error: null };

    const input = buildRecommendInput({
      player,
      hole: { ...hole, distanceToPinYd: distance, elevationChangeYd: elevation, lie },
      clubs: bag,
      roundType,
    });
    if (!input) return { result: null, error: null };

    try {
      return { result: recommend(input) as RecommendResult, error: null };
    } catch (e) {
      return { result: null, error: e instanceof ScoringError ? e : new Error(String(e)) };
    }
  }, [hole, player, roundType, distance, distanceValid, elevation, lie, bag]);

  if (!hole || player === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={theme.color.accent} />
      </View>
    );
  }

  if (bag.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={styles.help}>Add clubs to your bag before requesting a recommendation.</Text>
      </View>
    );
  }

  const displayNameFor = (clubId: string) => {
    const club = bag.find((c) => c.id === clubId);
    return club ? club.name : "Unknown club";
  };

  const alternativesExcludingBest = result
    ? result.alternatives.filter((a) => a.clubId !== result.recommended.clubId)
    : [];

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.holeLabel}>Hole {holeNumber}</Text>

      <NumberField
        testID="distance-input"
        label="Distance to pin"
        value={distanceText}
        onChangeText={(t) => {
          setDistanceText(t);
          const v = Number(t);
          if (t.length > 0 && Number.isFinite(v)) persist({ distanceToPinYd: v });
        }}
        placeholder="155"
        suffix="yd"
        autoFocus
      />

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Lie</Text>
        <View style={styles.chipRow}>
          {LIE_OPTIONS.map((opt) => {
            const active = lie === opt.value;
            return (
              <Pressable
                key={opt.value}
                testID={`lie-${opt.value}`}
                onPress={() => {
                  setLie(opt.value);
                  persist({ lie: opt.value });
                }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={active ? styles.chipTextActive : styles.chipText}>{opt.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <NumberField
        testID="elevation-input"
        label="Elevation change (+ uphill)"
        value={elevationText}
        onChangeText={(t) => {
          setElevationText(t);
          const v = t.length > 0 ? Number(t) : 0;
          if (Number.isFinite(v)) persist({ elevationChangeYd: t.length > 0 ? v : null });
        }}
        placeholder="0"
        suffix="yd"
      />

      <WindDial
        value={
          hole.windSpeedMps != null && hole.windAlphaDeg != null
            ? { speedMps: hole.windSpeedMps, alphaDeg: hole.windAlphaDeg }
            : null
        }
        onChange={handleWindChange}
      />

      {error ? (
        <Text style={styles.error}>
          Couldn't compute a recommendation: {error instanceof ScoringError ? error.code : error.message}
        </Text>
      ) : null}

      {result ? (
        <View style={styles.results}>
          <RecommendationCard
            club={result.recommended}
            displayName={displayNameFor(result.recommended.clubId)}
          />
          <AlternativesList alternatives={alternativesExcludingBest} displayNameFor={displayNameFor} />
          <AdjustmentBreakdown breakdown={result.breakdown} windAssumedCalm={result.windAssumedCalm} />
        </View>
      ) : !error ? (
        <Text style={styles.help}>Enter a distance and lie to see a recommendation.</Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.color.background,
    padding: theme.space(4),
  },
  container: { padding: theme.space(4), gap: theme.space(4), backgroundColor: theme.color.background },
  holeLabel: { color: theme.color.textMuted, fontSize: theme.font.size.sm, letterSpacing: 1 },
  section: { gap: theme.space(2) },
  sectionLabel: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) },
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
  results: { gap: theme.space(3) },
  help: { color: theme.color.textMuted, textAlign: "center" },
  error: { color: theme.color.danger },
});
