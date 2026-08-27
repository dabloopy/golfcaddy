/**
 * Deliberately tiny module-level store — Phase 1 has exactly one piece of
 * cross-screen state (the onboarding draft) and does not need Redux/Zustand
 * as a dependency for that. If a second use case shows up, reconsider.
 */
import { useSyncExternalStore } from "react";

export function create<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();

  const notify = () => listeners.forEach((l) => l());

  function set(patch: Partial<T>) {
    state = { ...state, ...patch };
    notify();
  }

  function reset() {
    state = initial;
    notify();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function getSnapshot() {
    return state;
  }

  function useStore(): [T, (patch: Partial<T>) => void, () => void] {
    const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    return [snapshot, set, reset];
  }

  // Exposed for tests only — the store is a deliberate module-level
  // singleton within a running app (that's the point: it survives
  // navigating between onboarding screens), but that same persistence
  // leaks state across test cases in the same file unless something can
  // reset it outside of a rendered component.
  useStore.resetForTests = reset;

  return useStore;
}
