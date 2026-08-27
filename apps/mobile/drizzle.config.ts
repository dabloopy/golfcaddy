import type { Config } from "drizzle-kit";

// Generated migrations live in src/db/migrations and are checked into git.
// expo-sqlite driver: https://orm.drizzle.team/docs/get-started-sqlite#expo-sqlite
export default {
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dialect: "sqlite",
  driver: "expo",
} satisfies Config;
