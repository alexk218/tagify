import "../features/onboarding/preview/installSandbox";
/**
 * Remembers which songs were just checked for a saved release of the same recording, so a row
 * or the now-playing bar that is redrawn with the same saved songs isn't checked again for five
 * minutes. Keeps the latest 500 songs.
 *
 * Elements are held weakly, so rows Spotify removed (its lists redraw rows as you scroll) can be
 * freed. Whether an element still shows the song is asked of the caller passing that element
 * now: each caller's check depends only on the element and the song, so it answers exactly as
 * the earlier caller's would.
 */
export function createRecordingCheckCache({ limit = 500, keepForMs = 5 * 60_000 } = {}) {
  const checks = new Map();
  return {
    /**
     * Whether this song was checked against the same saved songs for the same element, which
     * still shows it (`isCurrent`), within the last five minutes.
     */
    isFresh(uri, signature, target, isCurrent) {
      const previous = checks.get(uri);
      return previous?.signature === signature && previous.target.deref() === target && isCurrent() && previous.until > Date.now();
    },
    remember(uri, signature, target) {
      if (checks.size >= limit) checks.delete(checks.keys().next().value);
      checks.set(uri, { signature, target: new WeakRef(target), until: Date.now() + keepForMs });
    },
    delete(uri) {
      return checks.delete(uri);
    },
    get size() { return checks.size; },
  };
}
