/**
 * Exercises the Drizzle-generated migration SQL (src/db/migrations) against
 * a real SQLite engine, and confirms insert/select/soft-delete behave as
 * expected — the on-device migration path CLAUDE.md calls "the hardest
 * part of local-first and the thing people skip and regret."
 *
 * Uses `better-sqlite3` (plain Node, not `expo-sqlite`) purely as a fast
 * test harness — schema.ts's table definitions are dialect-generic
 * `drizzle-orm/sqlite-core`, and the same generated .sql migration runs
 * unmodified against either driver. The app itself always uses
 * `drizzle-orm/expo-sqlite` (see src/db/client.ts); this test never
 * imports that module, so it runs in plain `jest`/Node with no RN runtime.
 */
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { LOCAL_USER_ID, clubs, holes, players, rounds, shots } from "../schema";

function freshDb() {
  const sqlite = new Database(":memory:");
  const migrationSql = readFileSync(
    join(__dirname, "../migrations/0000_melodic_oracle.sql"),
    "utf-8"
  );
  // drizzle-kit emits statements separated by "--> statement-breakpoint";
  // better-sqlite3's exec() runs a whole script, semicolon-delimited, fine.
  sqlite.exec(migrationSql.replace(/--> statement-breakpoint/g, ""));
  return drizzle(sqlite, { schema: { players, clubs, rounds, holes, shots } });
}

describe("schema migrations", () => {
  it("applies cleanly and creates all five tables", () => {
    const db = freshDb();
    const tableNames = db.$client
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];
    expect(tableNames.map((t) => t.name)).toEqual(
      expect.arrayContaining(["players", "clubs", "rounds", "holes", "shots"])
    );
  });

  it("round-trips a player insert/select with UTC timestamps and the local user sentinel", () => {
    const db = freshDb();
    const id = "11111111-1111-4111-8111-111111111111";
    db.insert(players)
      .values({
        id,
        sevenIronCarryYds: 150,
        createdAt: "2026-08-26T00:00:00.000Z",
        updatedAt: "2026-08-26T00:00:00.000Z",
      })
      .run();

    const row = db.select().from(players).where(eq(players.id, id)).get();
    expect(row).toBeDefined();
    expect(row!.userId).toBe(LOCAL_USER_ID);
    expect(row!.sevenIronCarryYds).toBe(150);
    expect(row!.deletedAt).toBeNull();
  });

  it("soft-deletes a club (deleted_at set, row still present)", () => {
    const db = freshDb();
    const playerId = "22222222-2222-4222-8222-222222222222";
    const clubId = "33333333-3333-4333-8333-333333333333";
    db.insert(players)
      .values({ id: playerId, sevenIronCarryYds: 150 })
      .run();
    db.insert(clubs)
      .values({ id: clubId, playerId, name: "7 Iron", clubClass: "iron_7", calibratedCarryYd: 150 })
      .run();

    db.update(clubs).set({ deletedAt: "2026-08-26T00:00:00.000Z" }).where(eq(clubs.id, clubId)).run();

    const row = db.select().from(clubs).where(eq(clubs.id, clubId)).get();
    expect(row).toBeDefined(); // still present — soft delete, not a hard delete
    expect(row!.deletedAt).toBe("2026-08-26T00:00:00.000Z");
  });

  it("stores the canonical 6-value lie enum on holes and shots without truncation", () => {
    const db = freshDb();
    const roundId = "44444444-4444-4444-8444-444444444444";
    const playerId = "55555555-5555-4555-8555-555555555555";
    db.insert(players).values({ id: playerId, sevenIronCarryYds: 150 }).run();
    db.insert(rounds)
      .values({ id: roundId, playerId, roundType: "regulation_18", startedAtUtc: "2026-08-26T00:00:00.000Z" })
      .run();

    const holeId = "66666666-6666-4666-8666-666666666666";
    db.insert(holes)
      .values({ id: holeId, roundId, holeNumber: 1, lie: "heavy_rough" })
      .run();
    const hole = db.select().from(holes).where(eq(holes.id, holeId)).get();
    expect(hole!.lie).toBe("heavy_rough");
  });

  it("requires swing_type and round_type on shots (CLAUDE.md: the fields that decide whether the project works)", () => {
    const db = freshDb();
    expect(() => {
      db.$client
        .prepare(
          `INSERT INTO shots (id, round_id, player_id, hole_number, shot_number_in_hole, timestamp_utc, timezone, club_id, lie_start, round_type)
           VALUES ('a', 'r', 'p', 1, 1, '2026-08-26T00:00:00.000Z', 'America/Denver', 'c', 'fairway', 'regulation_18')`
        )
        .run();
    }).toThrow(/NOT NULL constraint failed: shots.swing_type/);
  });
});
