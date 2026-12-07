/**
 * Small view state (which sub-tab, which account) kept for the life of the
 * browser tab, so a refresh comes back to the same place. Storage can be
 * unavailable (private mode, blocked site data), so every access is guarded
 * and the caller's fallback is used instead.
 */
const PREFIX = 'transdash-view:';

export function readViewState<T extends string>(
  key: string,
  fallback: T,
  allowed?: readonly T[]
): T {
  try {
    const value = sessionStorage.getItem(PREFIX + key);
    if (value === null) return fallback;
    if (allowed && !allowed.includes(value as T)) return fallback;
    return value as T;
  } catch {
    return fallback;
  }
}

export function writeViewState(key: string, value: string | null): void {
  try {
    if (value === null || value === '') sessionStorage.removeItem(PREFIX + key);
    else sessionStorage.setItem(PREFIX + key, value);
  } catch {
    // Not remembered; the page still works.
  }
}
