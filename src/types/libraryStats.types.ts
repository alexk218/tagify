/**
 * Each track's last-updated date when Stats first opened, so a library already has a history on
 * day one. Tracks tagged after `takenAt` count from when they were first tagged. Saved once and
 * never updated, since last-updated moves with every edit.
 */
export interface StatsBaseline {
  takenAt: number;
  dates: Record<string, number>;
}
