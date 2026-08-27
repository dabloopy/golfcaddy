# Caddybot

Offline-capable mobile caddie: standing over a shot, it tells you which club to hit and *why* —
combining a physics model of ball flight with a statistical model of your own shot distributions.

**Current phase: 0 (Foundations) + 1 (Physics caddie).** Full plan: `docs/architecture.md`.

---

## Non-negotiable architectural rules

These are locked decisions. Do not violate them silently; if one appears wrong, raise it before
changing it — each exists because the obvious alternative was tried or analysed and rejected.

1. **No backend. No server. No auth. No cloud.** v1 is local-first. A recommendation must never
   require a network round-trip — the app exists precisely for places with no coverage.
   Local DB is `expo-sqlite` + Drizzle, on device.
2. **`packages/scoring` imports NOTHING from React Native.** Ever. No `react-native`, no `expo-*`,
   no `react`. It is pure TypeScript that must run in a plain Node test runner. This is the single
   most important constraint in the repo.
3. **Python is never a runtime service.** It is a local CLI for data prep, training, and artifact
   export. It emits `model-vN.json` + golden fixtures. It is not called at runtime.
4. **The golden-file fixture is the source of truth**, not either implementation. Python generates
   `ml/fixtures/golden-v1.json`; both `pytest` and `vitest` must reproduce it to 1e-6.
   Divergence between Python and TypeScript must be a red build.
5. **Recommend from the distribution, not the mean.** "Hit the club whose average equals the
   yardage" reproduces the amateur's biggest leak. If selection does that, we built a distance
   calculator, not a caddie.
6. **Scope floor is 50 yards, full swings only.** In: tee + approach shots over 50 yd from
   tee/fairway/rough. Out: putting, chips, pitches inside 50 yd, bunker shots, partial wedges.
7. **UUID primary keys, `created_at`/`updated_at` in UTC, soft-delete `deleted_at`, `user_id`
   sentinel.** Design the SQLite schema as if it will be mirrored to Postgres later.
8. **Phase 1 has no ML and no GPS auto-detection.** Manual distance-to-pin entry only.

## Phase 1 physics constants

Implement in `packages/scoring/src/physics.ts`; mirror in `ml/src/caddybot_ml/ballistics.py`.

- **Wind decomposition** (never feed raw direction to anything — it's circular):
  `α = wrap_to_pi(φ_wind − θ_shot)`; `head = W·cos(α)`; `cross = W·sin(α)`.
  `head` drives carry. Signed `cross` drives aim + dispersion, not carry. `|cross|` = small carry penalty.
- **Head/tail asymmetry:** headwind hurts ~2× as much as tailwind helps.
  Start ~+1% loss per mph into, ~−0.5% gain per mph downwind.
  Reference (7i, 166 yd calm): 10 mph tail +13 yd / head −17 yd; 30 mph tail +25 yd / head −64 yd.
- **Wind effect scales with time of flight.** At 30 mph head, driver/4i lose ~20%; PW/7i lose 30–48%.
  Express wind as **% of carry modulated by apex height and flight time** — never flat yards per mph.
- **Elevation is club-dependent:** extra carry ≈ `h / tan(descent_angle)`.
  Driver ~38° → ~1.28 yd/yd · 7-iron ~48° → ~0.90 · Wedge ~52–55° → ~0.70–0.77.
- **Air density** is one term, `ρ = p/(R·T)`. Never surface humidity/pressure separately.
  - Temperature: ~1%/10°F (density + ball COR only; golfer physiology is a separate opt-in toggle).
  - Altitude: **~1.2% per 1,000 ft** (≈6% at Denver). Do NOT assume carry tracks density deficit 1:1.
    Empirical: `carry_gain ≈ 0.43 × density_deficit`.
  - Humidity: under 1 yard. Pressure: under 1 yard.
- **Altitude and temperature are percentage effects** — longer clubs gain more absolute yards.
  Never a flat yardage.
- **Lie is a categorical multiplier, not ordinal.** Rough is bimodal (flier +20/+30 yd; buried
  −15/−30 yd), roughly doubles distance σ, and imposes hard feasibility constraints on the action
  set (no 3-wood off a bunker lip). Four buckets: tee/fairway · light rough · heavy rough/bunker · trouble.

## Stack

Expo SDK 57 + expo-router (dev build) · expo-sqlite + Drizzle · pure-TS `packages/scoring` ·
Python via `uv` in `ml/` · pnpm workspaces · GitHub Actions, **Linux runners only**.
Testing: `vitest` (scoring), `pytest` + `hypothesis` (ml), `jest-expo` (components), Maestro (E2E).
