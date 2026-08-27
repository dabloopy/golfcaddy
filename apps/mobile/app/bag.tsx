import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import { softDeleteClub, upsertClub, useBag, useCurrentPlayer } from "../src/db/hooks";
import { ALL_CLUB_CLASSES, CLUB_CLASS_LABEL } from "../src/model/clubDisplay";
import type { ClubClass } from "../src/model/types";
import { Card, theme } from "../src/ui";
import type { Club } from "../src/db/schema";

/** Full bag editor: add/edit/remove clubs and their calibrated carry
 * distance. This is where the onboarding starter-bag ratios (approximate,
 * population-derived) get corrected to what the golfer actually carries —
 * store the number the user gives, never recompute it. */
export default function BagScreen() {
  const { player } = useCurrentPlayer();
  const playerId = player === "loading" || player === null ? undefined : player.id;
  const { bag, reload } = useBag(playerId);

  const usedClasses = new Set(bag.map((c) => c.clubClass));
  const availableToAdd = ALL_CLUB_CLASSES.filter((c) => !usedClasses.has(c));

  async function handleAdd(clubClass: ClubClass) {
    if (!playerId) return;
    await upsertClub({
      playerId,
      name: CLUB_CLASS_LABEL[clubClass],
      clubClass,
      sortOrder: bag.length,
      inBag: true,
    });
    reload();
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.help}>
        Tap a carry distance to edit it. Leave it blank to use a population estimate instead of a
        number you've calibrated yourself.
      </Text>
      <View style={styles.list}>
        {bag.map((club) => (
          <ClubRow key={club.id} club={club} onChanged={reload} />
        ))}
      </View>

      {availableToAdd.length > 0 ? (
        <View style={styles.addSection}>
          <Text style={styles.addHeading}>Add a club</Text>
          <View style={styles.chipRow}>
            {availableToAdd.map((clubClass) => (
              <Pressable
                key={clubClass}
                testID={`add-club-${clubClass}`}
                style={styles.addChip}
                onPress={() => handleAdd(clubClass)}
              >
                <Text style={styles.addChipText}>{CLUB_CLASS_LABEL[clubClass]}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

function ClubRow({ club, onChanged }: { club: Club; onChanged: () => void }) {
  const [carryText, setCarryText] = useState(
    club.calibratedCarryYd != null ? String(club.calibratedCarryYd) : ""
  );

  async function commitCarry() {
    const parsed = Number(carryText);
    await upsertClub({
      id: club.id,
      playerId: club.playerId,
      name: club.name,
      clubClass: club.clubClass,
      calibratedCarryYd: carryText.length > 0 && Number.isFinite(parsed) ? parsed : null,
      sortOrder: club.sortOrder,
      inBag: club.inBag,
    });
    onChanged();
  }

  async function toggleInBag(value: boolean) {
    await upsertClub({
      id: club.id,
      playerId: club.playerId,
      name: club.name,
      clubClass: club.clubClass,
      calibratedCarryYd: club.calibratedCarryYd,
      sortOrder: club.sortOrder,
      inBag: value,
    });
    onChanged();
  }

  return (
    <Card style={styles.row}>
      <View style={styles.rowLeft}>
        <Text style={styles.clubName}>{club.name}</Text>
        <Switch
          testID={`in-bag-${club.id}`}
          value={club.inBag}
          onValueChange={toggleInBag}
          trackColor={{ true: theme.color.accentMuted, false: theme.color.border }}
        />
      </View>
      <View style={styles.rowRight}>
        <TextInput
          testID={`carry-${club.id}`}
          value={carryText}
          onChangeText={setCarryText}
          onEndEditing={commitCarry}
          keyboardType="decimal-pad"
          placeholder="pop. avg"
          placeholderTextColor={theme.color.textMuted}
          style={styles.carryInput}
        />
        <Text style={styles.yd}>yd</Text>
        <Pressable
          testID={`remove-${club.id}`}
          onPress={async () => {
            await softDeleteClub(club.id);
            onChanged();
          }}
        >
          <Text style={styles.remove}>Remove</Text>
        </Pressable>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  container: { padding: theme.space(4), gap: theme.space(4), backgroundColor: theme.color.background },
  help: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  list: { gap: theme.space(2) },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  rowLeft: { flexDirection: "row", alignItems: "center", gap: theme.space(3) },
  rowRight: { flexDirection: "row", alignItems: "center", gap: theme.space(2) },
  clubName: { color: theme.color.text, fontSize: theme.font.size.md, minWidth: 120 },
  carryInput: {
    color: theme.color.text,
    borderWidth: 1,
    borderColor: theme.color.border,
    borderRadius: theme.radius,
    paddingVertical: theme.space(1),
    paddingHorizontal: theme.space(2),
    minWidth: 56,
    textAlign: "right",
  },
  yd: { color: theme.color.textMuted, fontSize: theme.font.size.sm },
  remove: { color: theme.color.danger, fontSize: theme.font.size.sm },
  addSection: { gap: theme.space(2) },
  addHeading: { color: theme.color.textMuted, fontSize: theme.font.size.xs, textTransform: "uppercase" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) },
  addChip: {
    borderRadius: theme.radius,
    borderWidth: 1,
    borderColor: theme.color.border,
    paddingVertical: theme.space(2),
    paddingHorizontal: theme.space(3),
  },
  addChipText: { color: theme.color.text, fontSize: theme.font.size.sm },
});
