import type { SmartPlaylistCriteria } from "@/types/smartPlaylist.types";
import type { ArtistData, PlaylistData, TrackData } from "@/types/tagData";
import type { CommunityRecords, ImportChanges, NoteContent } from "@/types/importPlan.types";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Deep equality that ignores the order of object keys and treats a missing key and an
 * undefined value alike. Arrays compare in order.
 */
export function sameImportValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => sameImportValue(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!sameImportValue(left[key], right[key])) return false;
  }
  return true;
}

export function importChangesNothing(plan: ImportChanges): boolean {
  return !plan.taxonomy && !plan.smartPlaylists
    && !Object.keys(plan.tracks).length && !Object.keys(plan.playlists).length && !Object.keys(plan.artists).length
    && !plan.details?.community
    && !Object.keys(plan.details?.notes ?? {}).length && !Object.keys(plan.details?.settings ?? {}).length;
}

/** What Tagify looks up in Spotify or Community and saves by itself, without touching any date. */
const LOOKED_UP_FIELDS: ReadonlySet<string> = new Set<keyof TrackData | keyof PlaylistData | keyof ArtistData>([
  "name", "backfillAttempts", "imageUrl",
  "artists", "albumName", "albumUri", "albumImageUrl", "albumBackfillAttempts", "audioFeaturesBackfillRevision",
  "durationMs", "releaseDate", "originalReleaseDate", "songDetailsAttempts", "songDetailsCheckedAt", "recordingIdentity",
  "ownerName", "description", "trackCount", "snapshotId",
  "followerCount", "genres",
]);

/**
 * Whether a saved song, playlist or artist is still as `expected`, apart from details Tagify looked
 * up since. It only ever fills in a BPM or key that was missing, so any other change to those counts.
 */
export function sameLibraryRecord(current: object | null, expected: object | null): boolean {
  if (!current || !expected) return !current && !expected;
  const now = current as Record<string, unknown>;
  const then = expected as Record<string, unknown>;
  return [...new Set([...Object.keys(now), ...Object.keys(then)])].every((key) =>
    LOOKED_UP_FIELDS.has(key)
    || ((key === "bpm" || key === "camelotKey") && (then[key] ?? null) === null)
    || sameImportValue(now[key], then[key]));
}

/**
 * Whether two sets of Smart Playlists are the same apart from what Tagify notes down by itself each
 * time it checks them in Spotify: when it last looked and which songs it saw.
 */
export function sameSmartPlaylists(left: SmartPlaylistCriteria[], right: SmartPlaylistCriteria[]): boolean {
  const comparable = (playlists: SmartPlaylistCriteria[]) =>
    playlists.map((playlist) => ({ ...playlist, lastSyncAt: undefined, smartPlaylistTrackUris: undefined }));
  return sameImportValue(comparable(left), comparable(right));
}

export function sameNote(left: NoteContent | null, right: NoteContent | null): boolean {
  return (left?.text ?? "") === (right?.text ?? "") && left?.conflict?.text === right?.conflict?.text;
}

/** Copies kept for going back aren't in backup files, so they don't count as a difference. */
export function sameCommunityRecords(left: CommunityRecords, right: CommunityRecords): boolean {
  const comparable = ({ policy, installations }: CommunityRecords) => ({
    policy: Object.fromEntries(policy.map((record) => [record.id, record])),
    installations: Object.fromEntries(installations.map((record) => [record.installationId, record])),
  });
  return sameImportValue(comparable(left), comparable(right));
}
