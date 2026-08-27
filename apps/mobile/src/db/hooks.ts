/**
 * Typed query/mutation helpers used by the screens. Kept thin on purpose —
 * these are Drizzle queries and simple state derivation only, never
 * anything that computes a recommendation (that's src/model/scoring.ts).
 */
import { and, eq, isNull } from "drizzle-orm";
import { useCallback, useEffect, useState } from "react";

import { getDb } from "./client";
import {
  LOCAL_USER_ID,
  clubs,
  holes,
  players,
  rounds,
  type Club,
  type Hole,
  type NewClub,
  type NewHole,
  type NewPlayer,
  type NewRound,
  type Player,
} from "./schema";

function nowUtc(): string {
  return new Date().toISOString();
}

export function newId(): string {
  // expo-sqlite / Hermes both support crypto.randomUUID via expo-crypto's
  // polyfill in newer SDKs; fall back to a RFC4122-ish generator so this
  // module has no extra native dependency of its own.
  const g = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (g?.randomUUID) return g.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** The single local player row, or null if onboarding hasn't been
 * completed yet. Drives the redirect in app/_layout.tsx. */
export function useCurrentPlayer() {
  const [player, setPlayer] = useState<Player | null | "loading">("loading");

  const reload = useCallback(async () => {
    const db = getDb();
    const row = await db
      .select()
      .from(players)
      .where(eq(players.userId, LOCAL_USER_ID))
      .limit(1)
      .then((rows) => rows[0] ?? null);
    setPlayer(row);
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { player, reload };
}

export async function completeOnboarding(input: {
  sevenIronCarryYds: number;
  handicapOrTypicalScore?: number;
  ballFlightTendency?: NewPlayer["ballFlightTendency"];
  preferredTeeName?: string;
}): Promise<Player> {
  const db = getDb();
  const timestamp = nowUtc();
  const row: NewPlayer = {
    id: newId(),
    userId: LOCAL_USER_ID,
    sevenIronCarryYds: input.sevenIronCarryYds,
    handicapOrTypicalScore: input.handicapOrTypicalScore,
    ballFlightTendency: input.ballFlightTendency,
    preferredTeeName: input.preferredTeeName,
    onboardingCompletedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.insert(players).values(row);
  return row as Player;
}

export function useBag(playerId: string | undefined) {
  const [bag, setBag] = useState<Club[]>([]);

  const reload = useCallback(async () => {
    if (!playerId) return;
    const db = getDb();
    const rows = await db
      .select()
      .from(clubs)
      .where(eq(clubs.playerId, playerId))
      .orderBy(clubs.sortOrder);
    setBag(rows.filter((c) => !c.deletedAt));
  }, [playerId]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { bag, reload };
}

export async function upsertClub(
  club: Omit<NewClub, "id" | "userId" | "createdAt" | "updatedAt"> & { id?: string }
): Promise<void> {
  const db = getDb();
  const timestamp = nowUtc();
  if (club.id) {
    await db
      .update(clubs)
      .set({ ...club, updatedAt: timestamp })
      .where(eq(clubs.id, club.id));
  } else {
    await db.insert(clubs).values({
      ...club,
      id: newId(),
      userId: LOCAL_USER_ID,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }
}

export async function softDeleteClub(clubId: string): Promise<void> {
  const db = getDb();
  await db
    .update(clubs)
    .set({ deletedAt: nowUtc(), updatedAt: nowUtc() })
    .where(eq(clubs.id, clubId));
}

export async function startRound(input: {
  playerId: string;
  roundType: NewRound["roundType"];
  teeName?: string;
}): Promise<string> {
  const db = getDb();
  const id = newId();
  const timestamp = nowUtc();
  await db.insert(rounds).values({
    id,
    userId: LOCAL_USER_ID,
    playerId: input.playerId,
    roundType: input.roundType,
    teeName: input.teeName,
    startedAtUtc: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  return id;
}

/** Loads (or lazily creates) the hole row for a given round/hole-number —
 * the shot screen's manual-entry state lives here so leaving and returning
 * to a hole doesn't lose what was typed. */
export async function getOrCreateHole(roundId: string, holeNumber: number): Promise<Hole> {
  const db = getDb();
  const existing = await db
    .select()
    .from(holes)
    .where(and(eq(holes.roundId, roundId), eq(holes.holeNumber, holeNumber)))
    .limit(1)
    .then((rows) => rows[0]);
  if (existing) return existing;

  const timestamp = nowUtc();
  const row: NewHole = {
    id: newId(),
    userId: LOCAL_USER_ID,
    roundId,
    holeNumber,
    weatherSource: "none",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await db.insert(holes).values(row);
  return row as Hole;
}

export async function updateHole(holeId: string, patch: Partial<NewHole>): Promise<void> {
  const db = getDb();
  await db
    .update(holes)
    .set({ ...patch, updatedAt: nowUtc() })
    .where(eq(holes.id, holeId));
}

export { isNull, and };
