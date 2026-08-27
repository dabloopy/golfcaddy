/**
 * Drizzle schema for on-device SQLite (expo-sqlite).
 *
 * Design rules (CLAUDE.md, architecture.md §8.1):
 *  - UUID primary keys (generated app-side, not autoincrement) so this can be
 *    mirrored to Postgres later without a key-scheme migration.
 *  - created_at / updated_at stored as UTC ISO-8601 text.
 *  - soft-delete via deleted_at (nullable) — never hard-delete user data.
 *  - user_id is a local sentinel (single-device, no auth in v1) but present
 *    on every row so a future multi-user sync doesn't require a schema churn.
 *
 * `rounds` mirrors contracts/round-v1.schema.json and `shots` mirrors
 * contracts/shot-v1.schema.json, field-for-field, including swing_type and
 * round_type — per CLAUDE.md, those two fields "decide whether the project
 * works." Enum values (Lie, ClubClass, HandicapBand, etc.) are re-exported
 * from src/model/types.ts so the DB layer and the scoring boundary never
 * drift apart.
 */
import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// Local single-device sentinel. Every row carries it so a future
// Postgres/multi-user sync is additive, not a rewrite.
export const LOCAL_USER_ID = "local-user";

const timestamps = {
  createdAt: text("created_at")
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`),
  deletedAt: text("deleted_at"), // nullable — soft delete
};

// Canonical 6-value lie, exactly as contracts/shot-v1.schema.json §lie.
const LIE_VALUES = ["tee", "fairway", "light_rough", "heavy_rough", "bunker", "trouble"] as const;

// Canonical club-class taxonomy, exactly as contracts/model-v1.schema.json §clubClass.
const CLUB_CLASS_VALUES = [
  "driver",
  "wood_3",
  "wood_5",
  "hybrid_2",
  "hybrid_3",
  "hybrid_4",
  "hybrid_5",
  "iron_2",
  "iron_3",
  "iron_4",
  "iron_5",
  "iron_6",
  "iron_7",
  "iron_8",
  "iron_9",
  "wedge_pw",
  "wedge_gw",
  "wedge_sw",
  "wedge_lw",
] as const;

/** The golfer. Phase 1 is single-player/single-device, so there is exactly
 * one row, keyed by LOCAL_USER_ID, but the table shape doesn't assume that. */
export const players = sqliteTable("players", {
  id: text("id").primaryKey(), // uuid
  userId: text("user_id").notNull().default(LOCAL_USER_ID),

  // Onboarding questionnaire (architecture.md §3.7) — 7-iron carry is the
  // anchor, NEVER driver distance (people quote driver total incl. roll).
  sevenIronCarryYds: real("seven_iron_carry_yds").notNull(),
  // Handicap index (a number, e.g. 14.2) or a typical 18-hole score if the
  // user doesn't track a handicap. Bucketed into a HandicapBand by
  // handicapToBand() (src/model/types.ts) at recommend()-call time — never
  // stored pre-bucketed, since the bucketing function may change.
  handicapOrTypicalScore: real("handicap_or_typical_score"),
  genderForPriors: text("gender_for_priors", { enum: ["male", "female", "unspecified"] }),
  ageBand: text("age_band"),
  preferredTeeName: text("preferred_tee_name"),
  ballFlightTendency: text("ball_flight_tendency", {
    enum: ["draw", "fade", "straight", "unpredictable"],
  }),

  onboardingCompletedAt: text("onboarding_completed_at"),

  ...timestamps,
});

/** One row per club in the bag. `calibratedCarryYd` mirrors
 * BagClub.calibratedCarryYd (API_SPEC.md §1) — derived from the 7-iron
 * anchor at onboarding time or overwritten by the user in bag.tsx, and
 * optional: when null, recommend() falls back to the population prior for
 * (clubClass, handicapBand, lieBucket). Never recomputed at read time
 * (that's @caddybot/scoring's job, not the DB's). */
export const clubs = sqliteTable("clubs", {
  id: text("id").primaryKey(), // uuid
  userId: text("user_id").notNull().default(LOCAL_USER_ID),
  playerId: text("player_id").notNull(),

  name: text("name").notNull(), // display label, e.g. "7 Iron"
  clubClass: text("club_class", { enum: CLUB_CLASS_VALUES }).notNull(),
  calibratedCarryYd: real("calibrated_carry_yd"), // optional — omit to use population prior
  sortOrder: integer("sort_order").notNull().default(0),
  inBag: integer("in_bag", { mode: "boolean" }).notNull().default(true),

  ...timestamps,
});

/** A round (or range session). Mirrors contracts/round-v1.schema.json.
 * `course_ref`/`hole_pins` (user-marked pins, decision log #5) are stored
 * as a JSON blob — Phase 1 doesn't read or write it (no GPS/pin marking
 * yet), but the column exists so the shape doesn't change later. */
export const rounds = sqliteTable("rounds", {
  id: text("id").primaryKey(), // round_id, uuid
  userId: text("user_id").notNull().default(LOCAL_USER_ID),
  playerId: text("player_id").notNull(),

  roundType: text("round_type", {
    enum: ["regulation_18", "regulation_9", "par3_course", "range"],
  }).notNull(),
  teeName: text("tee_name"),
  courseRefJson: text("course_ref_json"), // JSON-encoded { course_name, course_id, hole_pins[] }
  holeCount: integer("hole_count"), // 9 | 18 | null (null for range)
  notes: text("notes"),
  startedAtUtc: text("started_at_utc").notNull(),
  completedAtUtc: text("completed_at_utc"),

  ...timestamps,
});

/** One row per hole played within a round — holds the manual distance-to-pin
 * entry and the conditions the shot screen was given, so the shot screen is
 * re-derivable/debuggable after the fact. This table is NOT part of the
 * contracts/ boundary (it's an app-internal staging area feeding
 * RecommendInput); its fields intentionally use the same units and enums
 * as recommend()'s input so there is exactly one conversion, done once in
 * src/model/scoring.ts, not scattered across screens. */
export const holes = sqliteTable("holes", {
  id: text("id").primaryKey(), // uuid
  userId: text("user_id").notNull().default(LOCAL_USER_ID),
  roundId: text("round_id").notNull(),

  holeNumber: integer("hole_number").notNull(), // 0 = range sentinel, else 1-18
  par: integer("par"),

  // Manual entry only in Phase 1 — no GPS auto-detection (CLAUDE.md rule 8).
  distanceToPinYd: real("distance_to_pin_yd"),
  lie: text("lie", { enum: LIE_VALUES }),
  elevationChangeYd: real("elevation_change_yd"), // signed, + = uphill, matches distanceToPinYd's unit

  // Manual wind override dial. Captured directly in the alphaDeg convention
  // physics.ts expects (API_SPEC.md §2.2: 0=into/headwind, 90=from golfer's
  // left, 180=at golfer's back/tailwind, 270=from golfer's right) — the
  // WindDial component is built to this convention so nothing here (or in
  // scoring.ts) ever does the wrap_to_pi/cos/sin decomposition itself.
  // Null speed/angle means "assumed calm" and must be surfaced as such —
  // never silently defaulted to 0 without the UI saying so.
  windSpeedMps: real("wind_speed_mps"),
  windAlphaDeg: real("wind_alpha_deg"),
  weatherSource: text("weather_source", { enum: ["api", "manual", "none"] })
    .notNull()
    .default("none"),

  ...timestamps,
});

/**
 * Mirrors contracts/shot-v1.schema.json field-for-field. Phase 1 does not
 * populate this table from the shot screen (no shot logging flywheel yet —
 * that's Phase 3); it exists now, in its final shape, per CLAUDE.md: "the
 * hardest part of local-first... is the thing people skip and regret."
 *
 * swing_type and round_type are NOT NULL by design — CLAUDE.md: "swing_type
 * is the field that decides whether this project works... omitting it
 * silently poisons every carry estimate."
 */
export const shots = sqliteTable("shots", {
  // REQUIRED
  id: text("id").primaryKey(), // shot_id, uuid
  userId: text("user_id").notNull().default(LOCAL_USER_ID),
  roundId: text("round_id").notNull(),
  playerId: text("player_id").notNull(),
  holeNumber: integer("hole_number").notNull(), // 0 = range sentinel
  shotNumberInHole: integer("shot_number_in_hole").notNull(),

  timestampUtc: text("timestamp_utc").notNull(),
  timezone: text("timezone").notNull(), // IANA tz name, e.g. "America/Denver"

  // Phase 1 has no GPS; these stay null until Phase 3 (auto-detect) or a
  // manual pin-drop. Columns exist now so the migration doesn't change
  // shape later.
  startLat: real("start_lat"),
  startLon: real("start_lon"),
  startAltM: real("start_alt_m"),
  endLat: real("end_lat"),
  endLon: real("end_lon"),
  endAltM: real("end_alt_m"),

  clubId: text("club_id").notNull(), // FK into this player's bag
  lieStart: text("lie_start", { enum: LIE_VALUES }).notNull(),

  // HIGH VALUE
  targetLat: real("target_lat"),
  targetLon: real("target_lon"),
  swingType: text("swing_type", {
    enum: ["full", "partial", "punch", "chip", "pitch", "putt"],
  }).notNull(),
  roundType: text("round_type", {
    enum: ["regulation_18", "regulation_9", "par3_course", "range"],
  }).notNull(),
  lieEnd: text("lie_end", { enum: LIE_VALUES }),
  penaltyFlag: integer("penalty_flag", { mode: "boolean" }),

  windSpeedMps: real("wind_speed_mps"),
  windDirDeg: real("wind_dir_deg"), // meteorological FROM bearing, 0-360; never decomposed here
  tempC: real("temp_c"),
  pressureHpa: real("pressure_hpa"),
  humidityPct: real("humidity_pct"),
  weatherSource: text("weather_source", { enum: ["api", "manual", "none"] }),

  dataSource: text("data_source", {
    enum: ["auto_gps", "watch", "manual", "post_round", "launch_monitor", "vendor_import"],
  })
    .notNull()
    .default("manual"),
  userVerified: integer("user_verified", { mode: "boolean" }).notNull().default(false),
  strikeQuality: text("strike_quality", { enum: ["flush", "thin", "fat"] }),

  // DERIVED AT INGEST, BUT STORED — computed by @caddybot/scoring, stamped
  // with model_version so history can be recomputed when the physics
  // improves. Phase 1 does not populate these (no shot logging flywheel
  // yet); columns exist so the migration shape is stable across phases.
  shotBearingDeg: real("shot_bearing_deg"),
  measuredDistanceYd: real("measured_distance_yd"),
  headWindMps: real("head_wind_mps"),
  crossWindMps: real("cross_wind_mps"),
  airDensityKgm3: real("air_density_kgm3"),
  playsLikeYd: real("plays_like_yd"),
  physicsResidualYd: real("physics_residual_yd"),
  modelVersion: text("model_version"), // pattern ^v[0-9]+$

  ...timestamps,
});

export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type Club = typeof clubs.$inferSelect;
export type NewClub = typeof clubs.$inferInsert;
export type Round = typeof rounds.$inferSelect;
export type NewRound = typeof rounds.$inferInsert;
export type Hole = typeof holes.$inferSelect;
export type NewHole = typeof holes.$inferInsert;
export type Shot = typeof shots.$inferSelect;
export type NewShot = typeof shots.$inferInsert;
