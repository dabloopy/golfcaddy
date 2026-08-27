/**
 * Plain unit conversion constants — arithmetic, not physics. Nothing here
 * touches wind decomposition, elevation, air density, or club selection;
 * it exists solely because the UI shows mph (US golf convention) while
 * @caddybot/scoring's wind inputs are in mps (API_SPEC.md §2.2).
 */
const MPH_PER_MPS = 2.2369362920544;

export function mphToMps(mph: number): number {
  return mph / MPH_PER_MPS;
}

export function mpsToMph(mps: number): number {
  return mps * MPH_PER_MPS;
}
