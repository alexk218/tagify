/**
 * Day-3 return nudge (Growth Picks row `growth-week2-return-nudge`, Alex's pick A on 2026-12-16): one line,
 * shown once on the next Tagify open, for a Spotify account that has opened Tagify but still has no tagged song.
 *
 * Wording approved by Alex on 2026-12-18 (Picks row `return-nudge-day3-wording`, option B).
 */
export const RETURN_NUDGE_COPY_APPROVED = true;

export const RETURN_NUDGE_TITLE = "Tag your first song";
export const RETURN_NUDGE_TEXT = "Pick any song and tap a tag. That's it, now you can find it by tag.";

/** The nudge waits until this many days after Tagify first saw this account. */
export const RETURN_NUDGE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const FIRST_SEEN_PREFIX = "tagify:return-nudge:first-seen:v1:";
const ANSWERED_PREFIX = "tagify:return-nudge:answered:v1:";

/** Stamps the first time this account is seen on this device, and returns it. Stays on the device. */
export function firstSeenAt(accountDigest: string, now: number): number {
  try {
    const saved = Number(localStorage.getItem(FIRST_SEEN_PREFIX + accountDigest));
    if (Number.isFinite(saved) && saved > 0 && saved <= now) return saved;
    localStorage.setItem(FIRST_SEEN_PREFIX + accountDigest, String(now));
  } catch { /* Without storage the nudge simply never comes due. */ }
  return now;
}

/** Due on the first open at least three days after the first one, while no song is tagged. */
export function isReturnNudgeDue(firstSeen: number, taggedSongs: number, now: number): boolean {
  return taggedSongs === 0 && now - firstSeen >= RETURN_NUDGE_AFTER_DAYS * DAY_MS;
}

export function isReturnNudgeAnswered(accountDigest: string): boolean {
  try { return localStorage.getItem(ANSWERED_PREFIX + accountDigest) === "1"; } catch { return false; }
}

export function answerReturnNudge(accountDigest: string): void {
  try { localStorage.setItem(ANSWERED_PREFIX + accountDigest, "1"); } catch { /* Hidden for this session anyway. */ }
}
