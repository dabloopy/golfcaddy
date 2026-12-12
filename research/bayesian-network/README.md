# PrecisionCaddie — Bayesian network club recommender

The probabilistic-modeling prototype behind GolfCaddy, built for USF CS 562 (Probabilistic Reasoning).
Given a player's handicap, the remaining distance, the lie and the wind, it recommends the club most
likely to reach the target, using a discrete Bayesian network with exact inference.

This is probabilistic ML (Bayesian networks, conditional probability tables, Variable Elimination), not
an LLM application. Development used an LLM in places; those cells are marked in the notebook and the
bugs it helped find are logged in its final cell.

## Model

```
PlayerSkill ─┐
Distance ────┤
Lie ─────────┼──▶ ClubChoice
Wind ────────┘
```

| Variable | States |
|---|---|
| PlayerSkill (from handicap) | low (scratch–5), mid (6–15), high (16+) |
| Distance | Short (0–75 yd), Medium (76–150 yd), Long (151+ yd) |
| Lie | Tee, Fairway, Rough, Bunker, Green |
| Wind | Calm, Headwind, Tailwind, Crosswind |
| ClubChoice | 14 clubs, Driver through Putter |

The four parents have uniform priors. The 14 × 180 ClubChoice table is **derived, not hand-written**: for
every combination of conditions, a shot-outcome engine scores each eligible club and the scores are
normalized into a distribution.

**Shot-outcome engine**
- Carry is Gaussian. Mean carry per club and skill comes from published handicap-level club distances;
  dispersion is 5 / 7 / 10 % of carry for low / mid / high skill.
- Lie and wind modifiers shift and widen the distribution; a hazard term scales down the chance of
  finding the target.
- Each club gets P(Short), P(Target), P(Long), P(Hazard). P(Target) across eligible clubs, normalized,
  becomes that row of the table.
- Eligibility rules: on the green, or inside 25 yards, it's the putter; no driver off the fairway;
  only wedges through 5-iron from a bunker.
- The carry model was sanity-checked against 832 launch-monitor shots.

**Inference:** exact, by Variable Elimination (pgmpy). The recommendation is the posterior mode, which is
the club most likely to reach the target.

## Results

Mid-handicap player (10), 150 yards, fairway, calm:

| Club | P(ClubChoice) |
|---|---|
| Pitching wedge | 0.467 |
| 9-iron | 0.238 |
| Gap wedge | 0.225 |
| 8-iron | 0.060 |

With the same shot under different wind, the model clubs up into a headwind (PW → 9-iron), clubs down with a
tailwind (PW → GW), and keeps the pick in a crosswind with lower confidence.

## Assumptions and limitations

- The lie, wind and hazard constants come from golf domain knowledge, not from fitted data.
- Distance has three states, so every distance in a bucket shares one representative target.
- There are no labeled shot outcomes with lie and wind in this data, so results are evaluated under the
  model's own engine. They show the value of conditioning on the playing conditions, not real-world accuracy.

## Run it

1. Open `PrecisionCaddie.ipynb` in Google Colab (File → Upload notebook, or open it from GitHub).
2. Upload the three CSVs from `data/` to the Colab session.
3. Runtime → Run all. The first cell installs `pgmpy`.
4. Try your own shot:
   ```python
   recommend_club(handicap=12, distance_yards=165, lie="Rough", wind="Headwind")
   ```

## Data

| File | Source |
|---|---|
| `golf_club_distances_handicap.csv` | [HackMotion: golf club distances by handicap](https://hackmotion.com/golf-club-distances-by-handicap/) |
| `golf_trajectory.csv` | [Kaggle: golf swing and trajectory data](https://www.kaggle.com/datasets/jamieb122/golf-swing-and-trajectory-data) |
| `shot_baseline.csv` | [Kaggle: PGA Tour strokes-gained baseline values](https://www.kaggle.com/datasets/evancallaghan/pga-tour-strokes-gained-baseline-values) |

These files are third-party data and are not covered by the repo's MIT license. See [`data/README.md`](data/README.md) for each file's terms.

## Future work

- Learn the table from real shots (personal Arccos export) with Bayesian parameter learning, for a
  personalized caddie. In the app, this becomes Phase 4 of the [GolfCaddy roadmap](../../README.md#roadmap).
- Add a temporal model (an HMM over a round) to capture form and fatigue.
