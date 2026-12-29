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
 *
 * A song can show in several elements at once (twice in one playlist, in a row and the
 * now-playing bar). Each is remembered, so they don't take turns replacing each other: every
 * check redraws the song's editors, and the redraw asks each element again, which would
 * otherwise start a check on every frame.
 */
export function createRecordingCheckCache({ limit = 500, keepForMs = 5 * 60_000, targetsPerSong = 8 } = {}) {
  const checks = new Map();
  return {
    /**
     * Whether this song was checked against the same saved songs for the same element, which
     * still shows it (`isCurrent`), within the last five minutes.
     */
    isFresh(uri, signature, target, isCurrent) {
      const previous = checks.get(uri);
      return previous?.signature === signature && previous.until > Date.now() &&
        previous.targets.some((ref) => ref.deref() === target) && isCurrent();
    },
    remember(uri, signature, target) {
      const previous = checks.get(uri);
      if (previous?.signature === signature && previous.until > Date.now()) {
        // Same saved songs, still within five minutes: add this element and keep the deadline.
        const targets = previous.targets.filter((ref) => { const element = ref.deref(); return element && element !== target; });
        targets.push(new WeakRef(target));
        previous.targets = targets.slice(-targetsPerSong);
        return;
      }
      if (previous) checks.delete(uri);
      else if (checks.size >= limit) checks.delete(checks.keys().next().value);
      checks.set(uri, { signature, targets: [new WeakRef(target)], until: Date.now() + keepForMs });
    },
    delete(uri) {
      return checks.delete(uri);
    },
    get size() { return checks.size; },
  };
}
