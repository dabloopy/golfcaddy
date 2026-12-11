# PrecisionCaddie Overview
Golf Club Recommendation using Bayesian and HHM

PrecisionCaddie recommends the best golf club for a player based on the current playing conditions.

It uses a Bayesian Network to estimate the probability of different shot outcomes. The recommended club is the one with the highest probability of successfully reaching the target.

# Project Goal

**Given:**
- Player handicap
- Remaining distance
- Ball lie
- Wind conditions

**Goal**

Recommend the golf club that maximizes the probability of hitting the intended target.

# Deliverables:

- A repository link containing a working Python implementation
- A recorded presentation with an explanation and working demonstration
- 1–2 slides explaining the model, assumptions, and inference or learning process
- Run instructions covering setup, dependencies, and data
- A short results summary using a measure, comparison, or case analysis

# Variables:

**PlayerSkill**
- Derived from handicap
- represents players' skill level

Possible values:
```
Low
Medium
High
```

**Distance**

- Remaining distance to the target
- influences which clubs are reasonable choices

Possible values
```
Short
Medium
Long
```

**Lie**

- Current position of the golf ball
- type of lie changes how easy it is to strike the ball cleanly
- determines which clubs are practical

Possible values
```
Tee
Fairway
Rough
Bunker
Green
```

**Wind**

- Current wind condition
- changes the expected flight distance and shot accuracy

Possible values
```
Calm
Headwind
Tailwind
Crosswind
```

**Club**

- The golf club currently being evaluated
- Different clubs produce different distances and shot characteristics

Possible values
```
Driver
3-Wood
4-Hybrid
4-Iron
5-Iron
6-Iron
7-Iron
8-Iron
9-Iron
Pitching Wedge
Gap Wedge
Sand Wedge
Lob Wedge
Putter
```

**ShotOutcome**

- The predicted result of using the selected club.

Possible values
```
Short
Target
Long
Hazard
```
*Meaning*

`Short` -> The shot does not reach the intended distance.

`Target` -> The shot reaches the desired landing area.

`Long` -> The shot travels beyond the target.

`Hazard` -> The shot lands in a bunker, water, trees, or another penalty area.

## Data used from
https://hackmotion.com/golf-club-distances-by-handicap/
https://www.kaggle.com/datasets/jamieb122/golf-swing-and-trajectory-data
https://www.kaggle.com/datasets/evancallaghan/pga-tour-strokes-gained-baseline-values
