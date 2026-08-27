/**
 * Opens the on-device SQLite database and applies Drizzle-generated
 * migrations. Call `getDb()` once near the app root (see app/_layout.tsx)
 * and thread the returned instance through hooks in ./hooks.ts.
 *
 * On-device schema migration against real user data is, per CLAUDE.md, "the
 * hardest part of local-first and the thing people skip and regret" — so
 * migrations are wired from day one (see ./migrations, generated via
 * `pnpm db:generate`), not deferred until the schema is "stable."
 */
import { drizzle, type ExpoSQLiteDatabase } from "drizzle-orm/expo-sqlite";
import { useMigrations } from "drizzle-orm/expo-sqlite/migrator";
import * as SQLite from "expo-sqlite";

import migrations from "./migrations/migrations";
import * as schema from "./schema";

const DB_NAME = "caddybot.db";

let sqliteDb: SQLite.SQLiteDatabase | undefined;
let db: ExpoSQLiteDatabase<typeof schema> | undefined;

/** Lazily opens the database. Safe to call multiple times — returns the
 * same instance. */
export function getDb(): ExpoSQLiteDatabase<typeof schema> {
  if (!db) {
    sqliteDb = SQLite.openDatabaseSync(DB_NAME, { enableChangeListener: true });
    db = drizzle(sqliteDb, { schema });
  }
  return db;
}

/** React hook wrapper around drizzle's expo-sqlite migrator. Mount once at
 * the root layout; render a loading state while `success` is false and
 * surface `error` rather than silently proceeding on an unmigrated schema. */
export function useDatabaseMigrations() {
  const database = getDb();
  return useMigrations(database, migrations);
}

/** Test-only: point the module at an in-memory db so unit tests don't touch
 * the real file. Not used by app code. */
export function __resetDbForTests() {
  sqliteDb = undefined;
  db = undefined;
}
