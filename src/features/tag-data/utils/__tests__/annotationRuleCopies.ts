import { act, renderHook } from "@testing-library/react";
import { assertSyncMutationV2, type AnnotationSnapshotV1, type SyncMutationV2 } from "@tagify/sync-contracts";
import { vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { editSavedEntity, editSavedTrack, type AnnotationEdit } from "@/extensions/extensionEdits";
import { restoreBulkTrack } from "@/features/multi-track-tagging";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { spotifyService } from "@/services/SpotifyService";
import type { SyncTransactionContext } from "@/services/storage/IndexedDBStorageService";
import { normalizeSyncEnergy, normalizeSyncRating } from "@/services/sync/SyncLocalState";
import { planPulledBatch } from "@/services/sync/SyncRuntime";
import type { ArtistData, PlaylistData, TagDataStructure, TrackData } from "@/types/tagData";
import { useTagDataArtistActions } from "../../hooks/useTagDataArtistActions";
import { useTagDataPlaylistActions } from "../../hooks/useTagDataPlaylistActions";
import { useTagDataTrackActions } from "../../hooks/useTagDataTrackActions";
import { applyBatchTagUpdatesToData } from "../tagData.batchUpdates";

/**
 * Tagify saves an edit to a song's rating, energy and tags in several places, each with its own
 * code. These functions give each of them the same edit, always through the real code, so the
 * annotationRules tests can compare what they save. Invented music only.
 */
export const NOW = 50_000;
export const SONG_ID = "0InventedSong000000001";
export const SONG_URI = `spotify:track:${SONG_ID}`;

type AnyRecord = TrackData | PlaylistData | ArtistData;
/** What an edit leaves saved: the record, "removed", or "unchanged" when nothing is written. */
export type Outcome<T = TrackData> = T | "removed" | "unchanged";

/** One change, in the form each place is given it. */
export interface Edit { rating?: number; energy?: number; addTag?: string; removeTag?: string }

export const libraryWith = (tracks: TagDataStructure["tracks"]): TagDataStructure => ({ ...defaultTagData, tracks });
const outcome = <T extends AnyRecord>(saved: T | null | undefined): Outcome<T> =>
  saved === undefined ? "unchanged" : saved === null ? "removed" : saved;

type PageActions = ReturnType<typeof useTagDataTrackActions>;
/** Runs an edit through the Tagify page's own hook at the given time. Only Spotify's answers are stood in for. */
export async function onTagifyPage(song: TrackData | null, edit: (actions: PageActions) => unknown, at = NOW): Promise<Outcome> {
  const library = libraryWith(song ? { [SONG_URI]: song } : {});
  const latestTagDataRef = { current: library };
  const setTagData = vi.fn();
  const standIns = [
    vi.spyOn(Date, "now").mockReturnValue(at),
    vi.spyOn(spotifyService, "getTrack").mockResolvedValue(null),
    vi.spyOn(spotifyApiService, "fetchAudioFeatures").mockResolvedValue({ bpm: null, camelotKey: null } as never),
  ];
  const { result, unmount } = renderHook(() => useTagDataTrackActions({
    tagData: library, latestTagDataRef, setTagData, emitUserTrackAddedEvent: vi.fn(), onSyncTrack: undefined, onSyncMultipleTracks: undefined,
  }));
  try {
    await act(async () => { await edit(result.current); });
  } finally {
    unmount();
    standIns.forEach((standIn) => standIn.mockRestore());
  }
  if (!setTagData.mock.calls.length) return "unchanged";
  // For a song that wasn't saved, "removed" means the page added it and took it out again.
  return outcome(latestTagDataRef.current.tracks[SONG_URI] ?? null);
}

/** Song details on the Tagify page. It has no separate add and remove: a tag is switched on or off. */
export const editOnTagifyPage = (song: TrackData | null, edit: Edit): Promise<Outcome> => onTagifyPage(song, async (actions) => {
  if (edit.rating !== undefined) await actions.setRating(SONG_URI, edit.rating);
  if (edit.energy !== undefined) await actions.setEnergy(SONG_URI, edit.energy);
  const tag = edit.addTag ?? edit.removeTag;
  if (tag !== undefined) await actions.toggleTagSingleTrack(SONG_URI, tag);
});

/** Playlist and artist details on the Tagify page, through the hook for that kind. A tag is switched on or off. */
export async function editEntityOnTagifyPage<T extends PlaylistData & ArtistData>(entity: T, edit: Pick<Edit, "addTag" | "removeTag">, kind: "playlist" | "artist"): Promise<Outcome<T>> {
  const uri = `spotify:${kind}:${SONG_ID}`;
  const records = RECORDS[kind];
  const library: TagDataStructure = { ...libraryWith({}), [records]: { [uri]: entity } };
  const latestTagDataRef = { current: library };
  const setTagData = vi.fn();
  const standIns = [
    vi.spyOn(Date, "now").mockReturnValue(NOW),
    vi.spyOn(spotifyApiService, "getPlaylistMetadata").mockResolvedValue(null),
    vi.spyOn(spotifyApiService, "getArtistMetadata").mockResolvedValue(null),
  ];
  const { result, unmount } = renderHook(() => {
    const options = { tagData: library, latestTagDataRef, setTagData };
    const playlist = useTagDataPlaylistActions(options), artist = useTagDataArtistActions(options);
    return { playlist: playlist.toggleTagPlaylist, artist: artist.toggleTagArtist };
  });
  try {
    const tag = edit.addTag ?? edit.removeTag;
    if (tag !== undefined) await act(async () => { await result.current[kind](uri, tag); });
  } finally {
    unmount();
    standIns.forEach((standIn) => standIn.mockRestore());
  }
  if (!setTagData.mock.calls.length) return "unchanged";
  return outcome((latestTagDataRef.current[records][uri] as T | undefined) ?? null);
}

/** Tagging several songs at once on the Tagify page, and automatic tag rules. */
export function editInBulk(song: TrackData | null, edit: Edit, automaticRuleIds?: string[]): Outcome {
  const { nextData, finalTrackDataMap } = applyBatchTagUpdatesToData(libraryWith(song ? { [SONG_URI]: song } : {}), [{
    trackUri: SONG_URI, toAdd: edit.addTag ? [edit.addTag] : [], toRemove: edit.removeTag ? [edit.removeTag] : [],
    newRating: edit.rating, newEnergy: edit.energy, automaticRuleIds,
  }], NOW);
  const saved = finalTrackDataMap[SONG_URI];
  if (saved !== undefined && (nextData.tracks[SONG_URI] ?? null) !== saved) throw new Error("The library and the result disagree");
  return outcome(saved);
}

const extensionEdit = (edit: Edit): AnnotationEdit => ({
  ...(edit.rating !== undefined ? { rating: edit.rating } : {}), ...(edit.energy !== undefined ? { energy: edit.energy } : {}),
  ...(edit.addTag ? { addTagIds: [edit.addTag] } : {}), ...(edit.removeTag ? { removeTagIds: [edit.removeTag] } : {}),
});
/** The controls in Spotify's own views, and keyboard shortcuts. */
export const editInSpotifyViews = (song: TrackData | null, edit: Edit): Outcome => outcome(editSavedTrack(song, extensionEdit(edit), NOW));
export const editEntityInSpotifyViews = <T extends PlaylistData | ArtistData>(entity: T | null, edit: Edit): Outcome<T> =>
  outcome(editSavedEntity<T>(entity, extensionEdit(edit), NOW));

export type SyncKind = "track" | "playlist" | "artist";
type AnnotationMutation = Extract<SyncMutationV2, { type: `annotation.${string}` }>;
type AnnotationPatch = Extract<AnnotationMutation, { type: "annotation.patch" }>;
const RECORDS = { track: "tracks", playlist: "playlists", artist: "artists" } as const;

/** Applies one change made on another device to this device's record. */
export function applyFromCommunity<T extends AnyRecord = TrackData>(record: T | null, change: Record<string, unknown>, kind: SyncKind = "track"): Outcome<T> {
  const uri = `spotify:${kind}:${SONG_ID}`;
  const context: SyncTransactionContext = {
    tracks: {}, playlists: {}, artists: {}, taxonomy: null, state: { cursor: { key: "cursor", value: 1 } }, appState: {}, outbox: [],
    ...(record ? { [RECORDS[kind]]: { [uri]: record } } : {}),
  };
  const entity: AnnotationSnapshotV1["entity"] = { provider: "spotify", kind, providerId: SONG_ID };
  const operation: unknown = {
    operationId: "123e4567-e89b-42d3-a456-426614174010", origin: "web", entity, modifiedAt: new Date(NOW).toISOString(), ...change,
  };
  // The same check Community's own changes pass before they are applied.
  assertSyncMutationV2(operation);
  const writes = planPulledBatch(context, { cursor: 2, batchId: "invented-batch", committedAt: new Date(NOW).toISOString(), operations: [operation] },
    { own: false, keepLocalAppState: new Map(), conflicts: [] });
  return outcome((writes[RECORDS[kind]] as Record<string, T | null> | undefined)?.[uri]);
}
const revisionsOf = (fields: object) => Object.fromEntries(Object.keys(fields).map((field) => [field, 1]));
export const patchFromCommunity = (song: TrackData | null, fields: AnnotationPatch["fields"], more: Record<string, unknown> = {}): Outcome =>
  applyFromCommunity(song, { type: "annotation.patch", fields, expectedRevisions: revisionsOf(fields), ...more });

/** The same edit made on another device and received through sync. Values are first converted the way every device sends them. */
export function editOnAnotherDevice<T extends AnyRecord = TrackData>(record: T | null, edit: Edit, kind: SyncKind = "track"): Outcome<T> {
  const tagId = edit.addTag ?? edit.removeTag;
  if (tagId !== undefined) {
    return applyFromCommunity(record, { type: "annotation.tag-membership", tagId, present: edit.addTag !== undefined, expectedRevision: 1 }, kind);
  }
  const fields = { ...(edit.rating !== undefined ? { rating: normalizeSyncRating(edit.rating) } : {}), ...(edit.energy !== undefined ? { energy: normalizeSyncEnergy(edit.energy) } : {}) };
  return applyFromCommunity(record, { type: "annotation.patch", fields, expectedRevisions: revisionsOf(fields) }, kind);
}

/** Undoing an edit that took the song from `before` to `after`, when nothing else changed since. */
export const undoEdit = (before: TrackData | null, after: TrackData | null): Outcome => {
  const { track, restored } = restoreBulkTrack(after, before, after);
  return restored ? outcome(track) : "unchanged";
};
