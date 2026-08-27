# Caddybot — Architecture & Implementation Plan

**Status:** v2 — decisions locked.
**Scope of this file:** the Phase 0 / Phase 1 implementation extract. Sections that do not bind
current work (competitive analysis, third-party data ingest, evaluation methodology, appendices) are
summarized rather than reproduced. Binding rules also live in `CLAUDE.md`, which every agent
loads automatically.

---

## Decision log

| # | Decision | Rationale |
|---|---|---|
| 1 | **Two-stage physics + distribution architecture.** Direct club classifier demoted to an optional "habit model" contrast feature. | The classifier's label is the club you *chose*, not the optimal one. |
| 2 | **Fresh repo.** | Backend role changes fundamentally; Flask stops being a runtime service. |
| 3 | **Portfolio piece, no deadline.** | Buys the right to do the Bayes and evaluation rigor properly. |
| 4 | **No launch monitor.** Training data = ~10 rounds of existing tracker exports + self-logging. | Materially changes cold start. |
| 5 | **User-marked pins for v1 course geometry.** | $0, ODbL-clean, more accurate for pin position than any database. |
| 6 | **Full swings only. Floor at 50 yards.** | Mainstream shot trackers define short game as inside 50 yd. |
| 7 | **NWS + WeatherAPI.com to start.** | $0 and license-clean. Open-Meteo later for multi-altitude wind. |

---

## 0. Why a club classifier was rejected

Training on `(conditions) -> club` means the labels are *the club the golfer chose*, not the club
they should have chosen. That is behavior cloning, and its ceiling is the demonstrator. Trained on
amateur rounds it learns to under-club on approaches — the single biggest statistical leak in
amateur golf — then hands that habit back as advice.

Supporting problems: no shared label space across bags (breaks pooling); high irreducible error
(adjacent clubs ~10-12 yd apart, mid-handicap sigma ~8-12 yd); cross-entropy ignores ordinality;
and distance alone predicts club choice at ~70-80%, so wind and elevation get almost no gradient.

**Replacement — a physics-informed, hierarchically-pooled, two-stage system:**

```
STAGE 0 - PHYSICS (deterministic, zero training data)
  raw yardage + wind + elevation + air density -> "plays like"
STAGE 1 - LEARNED PLAYER MODEL (Phase 4+)
  per club, predict a CARRY DISTRIBUTION: mean, distance sigma, lateral sigma, mishit rate
STAGE 2 - DECISION LAYER (deterministic optimization)
  argmin over clubs of E[strokes to hole out]
```

> **The rule that decides everything:** recommend from the **distribution**, not the mean.
> "Hit the club whose average equals the yardage" reproduces the amateur's biggest leak.

---

## 1.2 Scope boundary — full swings only, floor at 50 yards

**In:** tee and approach shots over 50 yd, from tee/fairway/rough.
**Out:** putting, chips and pitches inside 50 yd, bunker shots, deliberate partial wedges.

50 yards is the industry consensus: mainstream shot trackers bucket short game as inside 50 yd and
approach play as beyond it. At least one major vendor documents that non-full-swing wedge shots
are excluded from its own club-suggestion logic.

Incumbents filter partials *statistically* (outlier exclusion, 70th-percentile smart distance,
manual curation) and **still get it wrong** — there are well-documented user reports of gap wedges
averaging ~50 yards because every greenside chip was counted. That is the exact failure `swing_type` prevents.

---

## 2. The physics engine (Stage 0)

Ships first, needs zero training data, and is the baseline every later addition is measured against.

### 2.1 Where the adjustment actually comes from

| Factor | Share |
|---|---|
| Wind | **63.9%** |
| Slope / elevation | 19.9% |
| Temperature | 12.4% |
| Altitude | 2.6% |
| Humidity | 1.1% |

On 91% of shots the non-slope adjustment exceeds the slope adjustment. Every rangefinder on the
market does slope only. **Wind is the product.**

### 2.2 Wind

Never feed raw wind direction to anything — it is circular.

```
theta_shot = bearing(ball -> target)
phi_wind   = meteorological direction (where wind comes FROM)
alpha      = wrap_to_pi(phi_wind - theta_shot)
head       = W * cos(alpha)     # signed, positive = headwind
cross      = W * sin(alpha)     # signed, positive = left-to-right
```

`head` drives carry. Signed `cross` drives aim and dispersion, not carry. `abs(cross)` gets a
small carry penalty.

Three nonlinearities that must be modeled:

1. **Headwind hurts ~2x as much as tailwind helps.** ~+1% loss per mph into, ~-0.5% gain per mph
   downwind. Measured (7-iron, 166 yd calm): 10 mph tail +13 yd / head -17 yd; 30 mph tail +25 yd /
   head -64 yd (-39%).
2. **Effect scales with time of flight.** At 30 mph head: driver and 4-iron lose ~20%; PW and
   7-iron lose 30-48%.
3. **Ground wind is not apex wind.** APIs report 10 m; a 7-iron apexes ~25-30 m, a driver ~35 m.
   Learn a global gain factor > 1.

Express wind as **% of carry modulated by apex height and flight time. Never flat yards per mph.**

### 2.3 Elevation

Extra carry to reach a target raised by h is approximately `h / tan(descent_angle)`, which makes
the coefficient club-dependent:

| Club | Descent angle | Yards per yard |
|---|---|---|
| Driver | ~38 deg | ~1.28 |
| 7-iron | ~48 deg | ~0.90 |
| Wedge | ~52-55 deg | ~0.70-0.77 |

Every slope rangefinder computes pure trig, club-agnostic. A descent-angle-aware model is a real,
cheap edge. Downhill gains slightly more than uphill loses; second-order next to wind.

### 2.4 Air density

One term, `rho = p / (R * T)`.

- **Temperature:** ~1%/10F. Mechanisms: air density and ball COR only. Golfer physiology (cold
  muscles, layers, 4-10 yd) is a **separate opt-in toggle** — never baked into physics.
- **Altitude:** **~1.2% per 1,000 ft** (~6% at Denver). **Common error:** assuming carry gain
  tracks density deficit 1:1 gives a wrong 10-12% at Denver. Density at 5,280 ft is ~86% of sea
  level (14% deficit) yet measured gain is ~6%. Empirical: `carry_gain ~= 0.43 * density_deficit`.
- **Humidity:** under 1 yard, and backwards from intuition — humid air is *less* dense, so the ball
  flies marginally farther.
- **Pressure:** under 1 yard across 29.5-30.5 inHg.

Altitude and temperature are **percentage** effects — longer clubs gain more absolute yards.

### 2.5 Lie

**Rough is bimodal, not a penalty.** A flier lie goes +20 to +30 yd; a buried into-grain lie goes
-15 to -30 yd. Any app that says "rough: subtract 10" is wrong roughly half the time.

Model as: a **categorical** multiplier on the mean (not ordinal — effects are not monotone in any
ordering), a dispersion multiplier (rough roughly doubles distance sigma), and a **hard feasibility
constraint on the action set** (no 3-wood off a bunker lip — forgetting this is a classic bug).

Four buckets: tee/fairway | light rough | heavy rough/bunker | trouble.

**Broadie expected strokes by lie (ShotLink, 8M+ shots):**

| Distance | Tee | Fairway | Rough | Sand | Recovery |
|---|---|---|---|---|---|
| 50 yd | 2.66 | 2.87 | 2.92 | 3.79 | 3.79 |
| 100 yd | 2.92 | 2.80 | 3.02 | 3.23 | 3.80 |
| 200 yd | 3.12 | 3.19 | 3.42 | 3.55 | 3.87 |
| 300 yd | 3.71 | 3.78 | 3.90 | 4.04 | 4.20 |

**These are Tour numbers. Do NOT use them for a 20-handicap** — a 20 from 100 yd in the fairway
averages ~3.3-3.5, not 2.80. Tour tables make recommendations far too aggressive. Build a
handicap-indexed surface.

### 2.6 Implementation

Solve the 2-D ballistic ODE with drag and Magnus lift **offline in Python**; precompute a
polynomial surrogate at build time. On device it becomes a handful of multiplies. Reference:
C_d ~0.5 at low Re dropping to ~0.2 above Re 1e5 (drag crisis); C_l is 2nd-order polynomial in spin.

---

## 3.7 Cold start (bears on the Phase 1 onboarding questionnaire)

**Ask 7-iron carry, not driver distance.** People quote driver *total* including ~30 yards of roll
and inflate it by ego. 7-iron carry is the honest anchor. Also collect: handicap or typical score,
bag composition, gender, age, tee box, ball flight tendency.

- **Blend multiple published tables and hold wide priors.** The two largest amateur datasets
  disagree by **41 yards** on scratch driver distance (244 total vs 285, depending on the source).
- **Published wedge averages are garbage as full-swing priors.** 15-31% of all shots with a 54-deg
  or shorter club are inside 50 yards. A 15-handicap's 60-deg shows 44 yd in the all-shots table
  but **75 yd** in the full-swing table.
- **Carry vs total is ambiguous in most published tables.** GPS-derived on-course numbers are
  almost certainly total; physics acts on carry. Apply a split: ~100% wedges, ~93-95% mid-irons,
  ~85-88% driver.
- Practical full-swing floor: ~47-52 yd for a 0-5 handicap, ~75-79 yd for a 10-15. This is the
  empirical justification for the 50-yard boundary.

---

## 4. The decision layer (Stage 2)

```
E[strokes | club c] = integral of p_c(x,y) * S(dist_remaining(x,y), lie(x,y)) dx dy

recommend = argmin_c E[strokes | club c]   subject to lie-feasibility constraints
```

- `S` is the **handicap-calibrated** expected-strokes surface (Broadie-shaped, amateur-valued).
- Penalty areas and OB modeled explicitly (current S + 2, or model the drop zone).
- Closed form for a Gaussian, or 200-sample Monte Carlo — sub-millisecond for 14 clubs.

**Surface the top 2-3 clubs with their expected strokes.** The gap is often 0.02 strokes and the
user deserves to know it does not matter. That honesty builds more trust than false precision.

**Free exploration:** when two clubs are within ~0.02 expected strokes, break toward the
higher-*uncertainty* club. Near-zero regret, gathers information on your least-known clubs.

---

## 7. Shot schema

```
REQUIRED
  shot_id, round_id, player_id, hole_number, shot_number_in_hole
  timestamp_utc, timezone
  start_lat, start_lon, start_alt_m
  end_lat,   end_lon,   end_alt_m
  club_id                 -- FK into this player's bag
  lie_start               -- enum

HIGH VALUE
  target_lat, target_lon
  swing_type              -- {full, partial, punch, chip, pitch, putt}
  round_type              -- {regulation_18, regulation_9, par3_course, range}
  lie_end, penalty_flag
  wind_speed, wind_dir_deg, temp_c, pressure_hpa, humidity_pct
  weather_source          -- {api, manual, none}
  data_source             -- {auto_gps, watch, manual, post_round, launch_monitor, vendor_import}
  user_verified           -- bool
  strike_quality          -- optional 1-tap {flush, thin, fat}

DERIVED AT INGEST, BUT STORED (each stamped with model_version)
  shot_bearing_deg, measured_distance_yd
  head_wind_mps, cross_wind_mps, air_density
  plays_like_yd, physics_residual_yd
```

**`swing_type` is the field that decides whether this project works.** No commercial tracker
records it — mainstream trackers all classify shots geometrically, not kinematically, so none of
them know whether you made a full swing. Capturing it directly with one tap is a real technical
advantage. Omitting it silently poisons every carry estimate.

**`round_type`** separates teed par-3 data from real approach data. Without it the model
over-predicts on every fairway shot.

**`target`** matters because without it a deliberate layup off the tee looks like a terrible drive.

Stamping derived fields with `model_version` means the entire history can be recomputed when the
physics improves. The physics will improve.

---

## 8. Technical stack

| Layer | Choice |
|---|---|
| App | Expo SDK 57 + expo-router + development build |
| Local DB | expo-sqlite + Drizzle ORM |
| Backend v1 | **None** |
| Python's role | Local CLI: data prep, training, artifact export. Never a runtime service. |
| Inference | JSON model params + TypeScript scoring + golden-file parity tests |
| Repo | One repo, pnpm workspaces + uv. No Nx, no Turborepo. |
| CI | GitHub Actions, **Linux only** |

### 8.1 Why no backend for v1

What would a server do? Store rounds (device SQLite is *better* — works with no signal), serve
course geometry (bundled artifacts), run the model (tens of floats, run on device), train the model
(a laptop). Nothing is left.

A v1 backend adds auth, a deploy target, a bill, an availability dependency, and privacy-label
obligations for nothing the user notices. Worse, **it makes the app worse on a golf course**, which
frequently has no coverage. The moment a recommendation needs a round-trip, the app fails in
exactly the situation it exists for.

**But design the SQLite schema as if it will be mirrored to Postgres:** UUID primary keys,
`created_at`/`updated_at` in UTC, soft-delete `deleted_at`, `user_id` local sentinel.
**Set up Drizzle-generated migrations on day one.**

### 8.2 The golden-file contract

Rejected: ONNX Runtime RN (no valid Expo config plugin), Pyodide/WASM (no RN WASM runtime),
Chaquopy (Android-only).

**Define the model as data, not code:**

```
contracts/model-v1.schema.json       - JSON Schema, single source of truth
ml/export.py                         - fits model, writes model-v1.json
ml/fixtures/golden-v1.json           - N input->output cases, generated by Python
packages/scoring/src/recommend.ts    - the TS implementation
packages/scoring/test/golden.test.ts - runs the SAME fixture file
```

Python emits ~500 randomized cases. pytest asserts Python reproduces them; vitest asserts
TypeScript reproduces them to 1e-6. **Divergence must be a red build.** The *fixture* is the source
of truth, not either implementation.

Model updates then ship as a JSON file via EAS Update — no App Store review, no rebuild.

### 8.3 Location permissions

**Design so you need neither iOS "Always" nor Android `ACCESS_BACKGROUND_LOCATION`.**

- **iOS:** "When In Use" + `allowsBackgroundLocationUpdates = true` keeps delivering after
  backgrounding *provided updates started in the foreground*. Need
  `NSLocationWhenInUseUsageDescription`, not the Always key.
- **Android:** foreground service with `foregroundServiceType="location"`. Permissions:
  `ACCESS_FINE_LOCATION` + `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_LOCATION`. No background
  location declaration form, no demo video, no extra review round.

Handle iOS 14+ reduced accuracy: detect `reducedAccuracy` and call
`requestTemporaryFullAccuracyAuthorization` — approximate location is ~1-20 km, catastrophic here.

### 8.4 Repo structure

```
caddybot/
  apps/mobile/              # Expo app
    app/                    # expo-router routes
    src/{db,location,weather,terrain,model,ui}/
  packages/scoring/         # pure TS. NO react-native imports, ever.
    src/{physics,player,strokes,recommend,types}.ts
    test/{physics,golden}.test.ts
  ml/                       # Python, uv
    src/caddybot_ml/{ballistics,priors,hierarchical,export,evaluate}.py
    fixtures/golden-v1.json
    tests/
  contracts/                # the cross-language boundary
    {model,shot,round}-v1.schema.json
  docs/
  .github/workflows/ci.yml
```

**The one constraint to enforce religiously: `packages/scoring` imports nothing from React
Native.** That rule means the most important and most bug-prone code runs in a plain Node test
runner in under a second.

### 8.5 CI

```
jobs:
  python:  uv sync -> ruff check -> pytest
  ts:      pnpm install -> tsc --noEmit -> eslint -> vitest run
  parity:  regenerate goldens -> git diff --exit-code -> run both suites
```

Never use macOS runners (10x multiplier). Don't put EAS Build in CI — the free tier is 15 iOS +
15 Android builds/month and a push-triggered build burns it in two days.

Testing: pytest + hypothesis for Python math (property tests catch the yards-vs-metres unit bug),
vitest for `packages/scoring`, jest-expo for components only, **Maestro not Detox** for E2E.

---

## 10. Roadmap

| Phase | Scope |
|---|---|
| **0 — Foundations** | Fresh repo, SDK 57 dev build. Contracts, CI, golden-file harness. |
| **1 — Physics caddie** | Ballistics + plays-like. Onboarding questionnaire + population priors. Bag setup. Manual distance-to-pin entry. **No ML, no GPS auto-detect.** |
| 2 — Third-party ingest | Import existing tracker exports, normalize to schema, infer swing_type, flag round_type. |
| 3 — Logging | GPS session + shot auto-detect + post-round review. Launch monitor CSV import. |
| 4 — Player model | Rank-1 speed factor + Kalman per-club update + shrinkage. Shadow mode. |
| 5 — Full caddie | Dispersion, mishit mixture, handicap-calibrated strokes surface, decision layer. |
| 6 — Scale | Offline hierarchical refit, recalibrated physics, monotone-constrained GBM. |
| 7 — Optional | Store submission, Supabase + auth + sync, Apple Watch, wedge matrix. |

**Phases 0 and 1 are the current build target. Nothing beyond Phase 1 is in scope.**
