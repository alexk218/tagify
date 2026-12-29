import type { TrackData } from "@/types/tagData";
import { isTrackEmpty } from "@/features/tag-data";

// Moved to src/types/multiTrackTagging.types.ts, so shared code can use it without importing a feature.
export type { BulkUndoEntry } from "@/types/multiTrackTagging.types";

const fields = ["rating", "energy", "bpm", "camelotKey", "tagIds"] as const;
const empty: TrackData = { rating: 0, energy: 0, bpm: null, tagIds: [] };
const equal = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Puts back whether the person entered this BPM or key themselves (see TrackData.memberAudio): Community gets only those. */
function restoreMemberAudio(next: TrackData, previous: TrackData, field: "bpm" | "camelotKey") {
  const { [field]: _undone, ...entered } = next.memberAudio ?? {};
  const value = previous.memberAudio?.[field];
  const restored = { ...entered, ...(value !== undefined ? { [field]: value } : {}) };
  if (Object.keys(restored).length) next.memberAudio = restored;
  else delete next.memberAudio;
}

/** Restore only fields whose value still matches the completed bulk save. */
export function restoreBulkTrack(current: TrackData | null, before: TrackData | null, after: TrackData | null, validTagIds?: Set<string>) {
  const previous = before || empty;
  const saved = after || empty;
  const live = current || empty;
  const next = { ...(current || before || empty) };
  let restored = 0;
  let skipped = 0;
  fields.forEach((field) => {
    if (equal(previous[field], saved[field])) return;
    if (field === "tagIds" && validTagIds && previous.tagIds.some((id) => !validTagIds.has(id))) { skipped++; return; }
    if (!equal(live[field], saved[field])) { skipped++; return; }
    Object.assign(next, { [field]: previous[field] });
    if (field === "bpm" || field === "camelotKey") restoreMemberAudio(next, previous, field);
    restored++;
  });
  if (!restored) return { track: current, restored, skipped };
  if (fields.every((field) => equal(next[field], previous[field]))) {
    next.dateCreated = before?.dateCreated;
    next.dateModified = before?.dateModified;
    // Undoing the edit also undoes "the person tagged this copy" (see TrackData.recordingCopySource).
    if (before?.recordingCopySource) next.recordingCopySource = before.recordingCopySource;
    else delete next.recordingCopySource;
  }
  return { track: isTrackEmpty(next) ? null : next, restored, skipped };
}
