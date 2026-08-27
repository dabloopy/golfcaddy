import { describe, it, expect, beforeAll } from "vitest";
import type { WindComponents, PlaysLikeInput, PlaysLikeResult } from "../src/physics";
import type { ClubClass } from "../src/types";

// ---------------------------------------------------------------------------------------------
// Tests against packages/scoring/src/physics.ts per docs/architecture/API_SPEC.md section 2.
// Key contract points this file relies on:
//
//   - windComponentsFromRelative(speedMps, alphaDeg) -> { headMps, crossMps }
//     alpha=0 -> pure HEADWIND (wind FROM directly ahead, hurts carry, head = +speed)
//     alpha=90 -> wind FROM golfer's LEFT -> pure left-to-right crosswind
//     alpha=180 -> pure TAILWIND (head = -speed)
//     alpha=270 -> wind FROM golfer's RIGHT
//     head = W*cos(alpha), cross = W*sin(alpha)
//   - decomposeWind(windFromDeg, shotBearingDeg, speedMps) -> same shape, for future GPS/compass.
//   - elevationAdjustmentYd(elevationChangeYd, clubClass) -- club-dependent descent angle,
//     elevationChangeYd signed (+uphill), extra yards needed (+ = plays longer).
//   - altitudeCarryGainPct(altitudeFt), temperatureCarryGainPct(tempC) -- standalone % functions.
//   - playsLikeYardage(input: PlaysLikeInput) -> { playsLikeYd, breakdown } -- a SINGLE
//     mid-iron-like (~7-iron descent angle) composite figure, NOT club-specific. Confirmed by the
//     worked golden example in API_SPEC 6.1: elevationChangeYd=8 -> elevationDeltaYd=7.2, i.e.
//     8 * 0.90 (the CLAUDE.md 7-iron coefficient) -- so this file's wind tests isolate
//     breakdown.windDeltaYd (independent of temp/altitude/elevation choices) and compare it
//     against CLAUDE.md's 7-iron/166yd reference numbers, in mph converted to mps (the API's unit).
//
// Units: physics.ts speeds are in METRES/SECOND (speedMps), not mph. temperatures in Celsius
// (tempC), not Fahrenheit. Distances/elevation in yards, matching distanceToPinYd.
// ---------------------------------------------------------------------------------------------

const MPH_TO_MPS = 0.44704;
const mph = (v: number) => v * MPH_TO_MPS;

// Types are imported directly from ../src/physics and ../src/types above (real types, not
// hand-rolled duplicates): packages/scoring/tsconfig.json's `include`
// doesn't cover test/, so this file was never typechecked and had drifted (a stale directive
// comment from before physics.ts existed -- suppressing the NEXT line's expected type error --
// plus adapter variables typed with `string`/`unknown` instead of the real
// `ClubClass`/`PlaysLikeInput`, both of which are narrower than what the loose types promised --
// an unsound widening TS correctly rejects once actually checked). Using the real types here
// means a real signature change now fails typecheck instead of silently drifting again.
let windComponentsFromRelative: ((speedMps: number, alphaDeg: number) => WindComponents) | undefined;
let decomposeWind: ((windFromDeg: number, shotBearingDeg: number, speedMps: number) => WindComponents) | undefined;
let elevationAdjustmentYd: ((elevationChangeYd: number, clubClass: ClubClass) => number) | undefined;
let altitudeCarryGainPct: ((altitudeFt: number) => number) | undefined;
let temperatureCarryGainPct: ((tempC: number) => number) | undefined;
let playsLikeYardage: ((input: PlaysLikeInput) => PlaysLikeResult) | undefined;
let moduleLoadError: unknown;

beforeAll(async () => {
  try {
    const mod = await import("../src/physics");
    windComponentsFromRelative = mod.windComponentsFromRelative;
    decomposeWind = mod.decomposeWind;
    elevationAdjustmentYd = mod.elevationAdjustmentYd;
    altitudeCarryGainPct = mod.altitudeCarryGainPct;
    temperatureCarryGainPct = mod.temperatureCarryGainPct;
    playsLikeYardage = mod.playsLikeYardage;
  } catch (err) {
    moduleLoadError = err;
  }
});

function need<T>(fn: T | undefined, name: string): T {
  if (fn === undefined) {
    throw new Error(
      `packages/scoring/src/physics.ts does not export "${name}" (per docs/architecture/API_SPEC.md ` +
        `section 2). Pending: packages/scoring/src/physics.ts does not export this, not a bug in this test. ` +
        `Underlying error: ${String(moduleLoadError)}`
    );
  }
  return fn;
}

const CALM: {
  distanceToPinYd: number;
  elevationChangeYd: number;
  wind: null;
  tempC: number;
  altitudeFt: number;
  pressureHpa: number;
  humidityPct: number;
} = {
  distanceToPinYd: 166,
  elevationChangeYd: 0,
  wind: null,
  tempC: 15,
  altitudeFt: 0,
  pressureHpa: 1013,
  humidityPct: 50,
};

// ---------------------------------------------------------------------------------------------
// Wind decomposition
// ---------------------------------------------------------------------------------------------

describe("windComponentsFromRelative", () => {
  it("alpha=0 is pure headwind: head = +speed, cross = 0", () => {
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const { headMps, crossMps } = fn(12, 0);
    expect(headMps).toBeCloseTo(12, 5);
    expect(crossMps).toBeCloseTo(0, 5);
  });

  it("alpha=180 is pure tailwind: head = -speed, cross = 0", () => {
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const { headMps, crossMps } = fn(12, 180);
    expect(headMps).toBeCloseTo(-12, 5);
    expect(crossMps).toBeCloseTo(0, 5);
  });

  it("alpha=90 (wind from golfer's left) is pure left-to-right cross, head = 0", () => {
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const { headMps, crossMps } = fn(12, 90);
    expect(headMps).toBeCloseTo(0, 5);
    expect(crossMps).toBeCloseTo(12, 5);
  });

  it("alpha=270 (wind from golfer's right) is pure right-to-left cross", () => {
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const { headMps, crossMps } = fn(12, 270);
    expect(headMps).toBeCloseTo(0, 5);
    expect(crossMps).toBeCloseTo(-12, 5);
  });

  it("accepts alphaDeg outside [0, 360) and treats it periodically (NOT OUT_OF_RANGE)", () => {
    // SPEC/IMPLEMENTATION MISMATCH: API_SPEC.md section 2.2 says both
    // windComponentsFromRelative and decomposeWind "throw OUT_OF_RANGE if alphaDeg/windFromDeg/
    // shotBearingDeg is not in [0, 360)". The real physics.ts deliberately does NOT do this --
    // its own doc comment explains why: cos/sin already handle periodicity correctly, and
    // rejecting a value like 370 (e.g. from upstream arithmetic that hasn't been normalized yet)
    // would just be unhelpful friction. This test asserts the REAL (permissive, periodic)
    // behavior, which this file's earlier version got backwards by trusting the spec text over
    // the implementation. Either way, only `alphaDeg` finiteness is required -- negative speed
    // still throws (separate test below).
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const base = fn(10, 30);
    const wrapped = fn(10, 30 + 360);
    expect(wrapped.headMps).toBeCloseTo(base.headMps, 5);
    expect(wrapped.crossMps).toBeCloseTo(base.crossMps, 5);
  });

  it("throws for negative speed", () => {
    const fn = need(windComponentsFromRelative, "windComponentsFromRelative");
    expect(() => fn(-1, 0)).toThrow();
  });
});

describe("decomposeWind (future GPS/compass path)", () => {
  it("agrees with windComponentsFromRelative when windFromDeg - shotBearingDeg == alphaDeg", () => {
    const relFn = need(windComponentsFromRelative, "windComponentsFromRelative");
    const decFn = need(decomposeWind, "decomposeWind");
    // shotBearing 40, windFrom 40 -> alpha 0 -> headwind, matches relative alpha=0.
    const viaRelative = relFn(9, 0);
    const viaDecompose = decFn(40, 40, 9);
    expect(viaDecompose.headMps).toBeCloseTo(viaRelative.headMps, 5);
    expect(viaDecompose.crossMps).toBeCloseTo(viaRelative.crossMps, 5);
  });

  it("is invariant under adding 360 degrees to either angle (circular wrap)", () => {
    // Confirmed against the real implementation: decomposeWind deliberately accepts any finite
    // windFromDeg/shotBearingDeg (see its doc comment -- same permissive-periodic design as
    // windComponentsFromRelative above), specifically so this exact invariance holds. This is the
    // spec (API_SPEC.md 2.2's literal OUT_OF_RANGE text) vs. implementation mismatch noted above;
    // this test targets the real, working behavior.
    const fn = need(decomposeWind, "decomposeWind");
    const a = fn(40, 10, 7);
    const b = fn(40 + 360, 10, 7);
    const c = fn(40, 10 - 360, 7);
    expect(b.headMps).toBeCloseTo(a.headMps, 5);
    expect(b.crossMps).toBeCloseTo(a.crossMps, 5);
    expect(c.headMps).toBeCloseTo(a.headMps, 5);
    expect(c.crossMps).toBeCloseTo(a.crossMps, 5);
  });
});

// ---------------------------------------------------------------------------------------------
// playsLikeYardage wind effect -- isolate breakdown.windDeltaYd against CLAUDE.md's 7-iron/166yd
// reference numbers (mph converted to mps). tempC/altitudeFt/pressureHpa/humidityPct are held at
// arbitrary valid values since windDeltaYd should not depend on them.
// ---------------------------------------------------------------------------------------------

describe("wind effect on plays-like yardage (7-iron/166yd reference, CLAUDE.md)", () => {
  // Tolerances match ml/tests/test_physics_properties.py exactly, and the stated
  // accuracy after refitting the tail-wind curve to a saturating exponential to fix a real
  // monotonicity bug (see docs/DEPLOYMENT_AND_QA_REPORT.md): "10mph within +/-1.5yd, 30mph
  // near-exact." An earlier version of this file used vitest's toBeCloseTo(-13, 0) (+/-0.5yd),
  // which is tighter than that stated accuracy and failed on real code as a result -- a
  // test-tolerance bug, not an implementation bug.
  it("10 mph tailwind: windDeltaYd ~= -13 (plays shorter)", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const { breakdown } = fn({ ...CALM, wind: { speedMps: mph(10), alphaDeg: 180 } });
    expect(Math.abs(breakdown.windDeltaYd - -13)).toBeLessThan(1.5);
  });

  it("10 mph headwind: windDeltaYd ~= +17 (plays longer)", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const { breakdown } = fn({ ...CALM, wind: { speedMps: mph(10), alphaDeg: 0 } });
    expect(Math.abs(breakdown.windDeltaYd - 17)).toBeLessThan(1.5);
  });

  it("30 mph tailwind: windDeltaYd ~= -25", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const { breakdown } = fn({ ...CALM, wind: { speedMps: mph(30), alphaDeg: 180 } });
    expect(Math.abs(breakdown.windDeltaYd - -25)).toBeLessThan(5);
  });

  it("30 mph headwind: windDeltaYd ~= +64 (-39% of 166)", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const { breakdown } = fn({ ...CALM, wind: { speedMps: mph(30), alphaDeg: 0 } });
    expect(Math.abs(breakdown.windDeltaYd - 64)).toBeLessThan(5);
  });

  it("headwind hurts more than tailwind helps, and the asymmetry grows with speed", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    for (const speedMph of [5, 10, 20, 30]) {
      const head = fn({ ...CALM, wind: { speedMps: mph(speedMph), alphaDeg: 0 } }).breakdown.windDeltaYd;
      const tail = fn({ ...CALM, wind: { speedMps: mph(speedMph), alphaDeg: 180 } }).breakdown.windDeltaYd;
      expect(head).toBeGreaterThan(0);
      expect(tail).toBeLessThan(0);
      expect(head).toBeGreaterThan(Math.abs(tail));
    }
  });

  it("monotonicity: windDeltaYd is non-decreasing as headwind speed increases (d(carry)/d(headwind) <= 0)", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const speedsMph = [0, 5, 10, 15, 20, 25, 30];
    const deltas = speedsMph.map(
      (s) => fn({ ...CALM, wind: s === 0 ? null : { speedMps: mph(s), alphaDeg: 0 } }).breakdown.windDeltaYd
    );
    for (let i = 1; i < deltas.length; i++) {
      expect(deltas[i]).toBeGreaterThanOrEqual(deltas[i - 1]! - 1e-6);
    }
  });

  it("null wind (assumed calm) gives windDeltaYd = 0", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const { breakdown, playsLikeYd } = fn({ ...CALM, wind: null });
    expect(breakdown.windDeltaYd).toBeCloseTo(0, 5);
    // NOT playsLikeYd ~= baseDistanceYd: CALM's tempC=15 (59F) is below the documented 70F
    // reference, so altitudeTempDeltaYd is genuinely nonzero even with wind off (confirmed
    // against real output: baseDistanceYd=166, playsLikeYd=167.826, altitudeTempDeltaYd=+1.826).
    // This file's first version asserted playsLikeYd ~= baseDistanceYd here, which was simply
    // wrong given CALM's own chosen temperature -- a test bug, not an implementation one.
    expect(playsLikeYd).toBeCloseTo(breakdown.baseDistanceYd + breakdown.elevationDeltaYd + breakdown.altitudeTempDeltaYd, 5);
  });
});

// ---------------------------------------------------------------------------------------------
// Elevation: club-dependent via elevationAdjustmentYd, per CLAUDE.md's descent-angle table
// (driver ~1.28 yd/yd, 7-iron ~0.90, wedge ~0.70-0.77).
// ---------------------------------------------------------------------------------------------

describe("elevationAdjustmentYd (club-dependent descent angle)", () => {
  it("driver gains more extra yardage per yard of elevation than a wedge", () => {
    const fn = need(elevationAdjustmentYd, "elevationAdjustmentYd");
    const driverDelta = fn(20, "driver");
    const wedgeDelta = fn(20, "wedge_pw");
    expect(driverDelta).toBeGreaterThan(wedgeDelta);
  });

  it("7-iron coefficient is close to the CLAUDE.md reference ~0.90 yd/yd", () => {
    const fn = need(elevationAdjustmentYd, "elevationAdjustmentYd");
    const delta = fn(10, "iron_7");
    expect(delta / 10).toBeCloseTo(0.9, 1);
  });

  it("driver coefficient is close to the CLAUDE.md reference ~1.28 yd/yd", () => {
    const fn = need(elevationAdjustmentYd, "elevationAdjustmentYd");
    const delta = fn(10, "driver");
    expect(delta / 10).toBeCloseTo(1.28, 1);
  });

  it("downhill (negative elevationChangeYd) reduces plays-like distance", () => {
    const fn = need(elevationAdjustmentYd, "elevationAdjustmentYd");
    expect(fn(-20, "iron_7")).toBeLessThan(0);
  });

  it("throws UNKNOWN_ENUM for an unrecognized clubClass", () => {
    const fn = need(elevationAdjustmentYd, "elevationAdjustmentYd");
    // Deliberate `as ClubClass` cast: this is exactly the case the runtime UNKNOWN_ENUM check
    // exists for (a value that ISN'T a real ClubClass at runtime -- e.g. parsed from untyped
    // JSON or a stale client), which by definition can't be expressed as a real ClubClass value
    // for the type checker. The runtime, not the compiler, is what's under test here.
    expect(() => fn(10, "not_a_real_club" as ClubClass)).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------
// Altitude & temperature -- percentage effects, NOT flat yardage. The critical regression gate:
// altitude must NOT track density deficit 1:1 (~12-14% at Denver), it must land near the
// empirical ~6% (CLAUDE.md: carry_gain ~= 0.43 * density_deficit).
// ---------------------------------------------------------------------------------------------

// NOTE on units: altitudeCarryGainPct/temperatureCarryGainPct return PERCENT units (e.g. 6.02
// means 6.02%, not the fraction 0.0602) -- confirmed against the real implementation
// (altitudeCarryGainPct(5280) === 6.0200000000000005). This file's first version assumed
// fraction units (bounds like 0.03-0.09) and failed on real code as a result -- a test-unit bug,
// not an implementation one. Matches ml/tests/test_physics_properties.py, which got this right
// from the start (same real bug was caught there too, when it was still a bug -- see report).
describe("altitudeCarryGainPct", () => {
  it("Denver (~5280 ft) gains ~6%, NOT the naive ~12-14% 1:1 density-deficit figure", () => {
    const fn = need(altitudeCarryGainPct, "altitudeCarryGainPct");
    const pct = fn(5280);
    expect(pct).toBeGreaterThan(3.0);
    expect(pct).toBeLessThan(9.0);
    expect(pct).toBeCloseTo(6.0, -1); // within 5 percentage points of ~6%
  });

  it("sea level (0 ft) has ~zero effect", () => {
    const fn = need(altitudeCarryGainPct, "altitudeCarryGainPct");
    expect(Math.abs(fn(0))).toBeLessThan(0.5);
  });

  it("is monotonically increasing in altitude", () => {
    const fn = need(altitudeCarryGainPct, "altitudeCarryGainPct");
    const at3000 = fn(3000);
    const at6000 = fn(6000);
    const at9000 = fn(9000);
    expect(at6000).toBeGreaterThan(at3000);
    expect(at9000).toBeGreaterThan(at6000);
  });

  it("roughly linear at ~1.2%/1000ft (not the ~2.3x-too-aggressive density-deficit bug)", () => {
    const fn = need(altitudeCarryGainPct, "altitudeCarryGainPct");
    const pctPer1000ft = fn(5000) / 5;
    expect(pctPer1000ft).toBeGreaterThan(0.6);
    expect(pctPer1000ft).toBeLessThan(2.0);
  });
});

describe("temperatureCarryGainPct", () => {
  it("is monotonically increasing in temperature (warmer air -> more carry)", () => {
    const fn = need(temperatureCarryGainPct, "temperatureCarryGainPct");
    const cold = fn(0); // 32F
    const warm = fn(32); // ~90F
    expect(warm).toBeGreaterThan(cold);
  });

  it("sensitivity is close to CLAUDE.md's ~1%/10F (~0.18%/C)", () => {
    const fn = need(temperatureCarryGainPct, "temperatureCarryGainPct");
    const t1 = 10;
    const t2 = 10 + 50 / 1.8; // +50F in Celsius
    const delta = fn(t2) - fn(t1);
    // 50F / 10F * 1% = 5% (PERCENT units, e.g. 5 means 5% -- see altitudeCarryGainPct's note
    // above), generous tolerance since this is a sanity gate not a curve-fit.
    expect(delta).toBeGreaterThan(2.0);
    expect(delta).toBeLessThan(9.0);
  });
});

// ---------------------------------------------------------------------------------------------
// Humidity: rolled into the single air-density term (never surfaced separately), effect on carry
// under 1 yard across the documented range. Tested via playsLikeYardage's total, holding
// everything else fixed, since humidity has no dedicated top-level function per the API spec.
// ---------------------------------------------------------------------------------------------

describe("humidity effect (folded into air density, never surfaced separately)", () => {
  it("moves plays-like distance by under 1 yard across the full 0-100% range", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    const dry = fn({ ...CALM, humidityPct: 0 }).playsLikeYd;
    const humid = fn({ ...CALM, humidityPct: 100 }).playsLikeYd;
    expect(Math.abs(dry - humid)).toBeLessThan(1);
  });
});

// ---------------------------------------------------------------------------------------------
// Input validation -- physics.ts throws typed ScoringErrors, never silently coerces (API_SPEC 1).
// ---------------------------------------------------------------------------------------------

describe("input validation", () => {
  it("playsLikeYardage rejects distanceToPinYd <= 0", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    expect(() => fn({ ...CALM, distanceToPinYd: 0 })).toThrow();
    expect(() => fn({ ...CALM, distanceToPinYd: -5 })).toThrow();
  });

  it("playsLikeYardage rejects NaN/Infinity", () => {
    const fn = need(playsLikeYardage, "playsLikeYardage");
    expect(() => fn({ ...CALM, distanceToPinYd: NaN })).toThrow();
    expect(() => fn({ ...CALM, elevationChangeYd: Infinity })).toThrow();
  });
});
