# Caddybot

An offline-capable mobile caddie. Standing over a shot, it tells you which club to hit — and *why* —
by combining a ball-flight physics model with a statistical model of shot distributions.

**Status: Phase 1 (physics caddie).** Plays-like yardage, onboarding, bag setup, manual
distance-to-pin entry, and a recommendation screen. No machine learning and no GPS auto-detection
yet; see [Roadmap](#roadmap).

---

## What it does

You enter the distance to the pin, the lie, the elevation change, and the wind. The app returns:

- the recommended club,
- the next two or three alternatives **with their expected-strokes gap**, and
- a plain-English breakdown of the adjustment:

> 155 to the pin, +8 uphill, 6 mph into = plays 172. Your 5-iron carries 174 ± 10.

When two clubs are within ~0.02 expected strokes it says so, rather than manufacturing a
preference it can't justify.

## Design constraints

Four decisions shape everything else.

**No backend, no auth, no network on the recommendation path.** A golf course frequently has no
coverage, which is precisely when you need a caddie. Everything runs on device against a bundled
model artifact; storage is `expo-sqlite` via Drizzle. The SQLite schema is nevertheless designed to
mirror to Postgres later — UUID primary keys, UTC `created_at`/`updated_at`, soft-delete
`deleted_at`.

**Recommend from the distribution, not the mean.** Choosing the club whose average carry equals the
yardage reproduces the single biggest scoring leak in amateur golf. Instead, each club's carry
distribution is integrated against a handicap-scaled expected-strokes surface and the lowest
expected score wins. A regression test asserts the recommender does not degenerate into
mean-matching.

**Python is never a runtime service.** `ml/` is a local CLI that solves the ballistics ODE offline,
fits a polynomial surrogate, and emits a versioned JSON artifact. The app reads the artifact; it
never calls Python.

**The golden fixture is the source of truth — not either implementation.** The scoring logic exists
twice, in TypeScript for the device and in Python for artifact generation. Both must reproduce
`ml/fixtures/golden-v1.json` to `1e-9`, or the build is red. The scoring path contains no RNG:
cross-language parity of random draws is unachievable, so the integral uses fixed quadrature nodes
shipped as data. Fixtures regenerate byte-identically on a given CPU architecture — see
[Regenerating the fixtures](#regenerating-the-fixtures).

## Layout

```
contracts/          JSON Schema — the cross-language boundary
packages/scoring/   Pure TypeScript serving path. Imports nothing from React
                    Native; enforced by both a lint rule and a test.
ml/                 Python CLI: ballistics ODE, population priors, artifact export
apps/mobile/        Expo + expo-router, expo-sqlite + Drizzle
docs/               Architecture, API spec, deployment & QA report
research/           PrecisionCaddie: the Bayesian network prototype (Colab notebook + data)
```

## Getting started

**Prerequisites:** Node 22+, [pnpm](https://pnpm.io) 9+, and — only if you intend to work on `ml/` —
Python 3.11+ with [uv](https://docs.astral.sh/uv/). Docker is an alternative to installing `uv`
locally (see below).

```bash
pnpm install
pnpm --filter @caddybot/mobile start   # Expo dev build
```

The mobile app needs an Expo **development build**, not Expo Go — it uses `expo-sqlite` with
Drizzle migrations.

### Working on the model

```bash
pnpm ml:test          # pytest + hypothesis property tests
```

Without `uv` installed locally, use the container:

```bash
docker compose run --rm ml pytest
docker compose run --rm ml ruff check .
```

### Regenerating the fixtures

**Always regenerate through the container**, never with a local `pnpm ml:export`:

```bash
docker compose run --rm ml python -m caddybot_ml.export
```

The fixtures are a build output, and the compose service pins `linux/amd64` for a reason.
`libm` transcendentals (`exp`, `pow`, `sin`) differ by one unit in the last place between
arm64 and x86_64, and the ballistics ODE amplifies that — so identical source produces
different *bytes* on an Apple Silicon machine than on CI. The values still agree far inside
the `1e-9` parity tolerance, and both test suites pass against either build, but the
byte-identity gate needs one canonical producing architecture.

Regenerating natively on arm64 will therefore appear to "change" the fixtures when nothing
changed. Use the container and the diff means what it says: a genuine model change.

## Testing

```bash
pnpm typecheck                          # all workspace packages
pnpm lint
pnpm test:scoring                       # vitest — physics, parity, import boundary
pnpm --filter @caddybot/mobile test     # jest-expo
pnpm ml:test                            # pytest + hypothesis
```

CI runs four jobs on `ubuntu-latest`: `python` (ruff + pytest), `ts` (tsc + eslint + vitest),
`mobile` (jest), and `parity`, which regenerates the fixtures and fails on any drift between the
Python and TypeScript implementations.

## Scope

**In:** tee and approach shots over 50 yards, from tee, fairway, or rough.

**Out:** putting, chips and pitches inside 50 yards, bunker shots, and deliberate partial wedges.
Inside 50 yards the decision stops being *which club* and becomes a technique-and-lie judgment,
which club recommendation is the wrong tool for.

## Research: PrecisionCaddie

Before the app, the club-recommendation problem was modeled as a discrete Bayesian network:
P(ClubChoice | PlayerSkill, Distance, Lie, Wind), with a 14 × 180 conditional probability table derived
from a Gaussian shot-outcome engine and queried by exact inference (Variable Elimination, pgmpy). It
lives in [`research/bayesian-network/`](research/bayesian-network/) with its own README, data and
commit history. The app's Phase 4 player model builds on the same idea: per-club distributions that
update from your own shots.

## Roadmap

| Phase | Scope |
|---|---|
| 0 | Foundations — contracts, CI, cross-language parity harness ✅ |
| 1 | **Physics caddie** — plays-like yardage, onboarding, bag, manual entry ✅ |
| 2 | Third-party ingest — import existing tracker exports, normalize to schema |
| 3 | Shot logging — GPS session, auto-detection, post-round review |
| 4 | Player model — per-club carry distributions that learn from your shots |
| 5 | Full caddie — dispersion, mishit rates, hazard-aware decision layer |

See [`docs/architecture.md`](docs/architecture.md) for the full plan and the reasoning behind each
decision, and [`docs/architecture/API_SPEC.md`](docs/architecture/API_SPEC.md) for the scoring
package's public interface.
