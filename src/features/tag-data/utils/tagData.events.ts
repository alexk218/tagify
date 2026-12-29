import type { TrackData } from "@/types/tagData";
import type { SavedTagDataDiff } from "./tagData.persistence";
import {
  TAG_DATA_UPDATED_EVENT,
  TRACK_CHANGED_EVENT,
  type TagDataUpdatedDetail,
  type TagDataUpdatedEventType,
  type TrackChangedDetail,
} from "@/constants/windowEvents";

export { TAG_DATA_UPDATED_EVENT, type TagDataUpdatedEventType };

// The Tagify page and the background extension are separate bundles, each
// with its own copy of this module, so this tells a bundle's own events apart.
const BUNDLE_SOURCE_ID = typeof crypto !== "undefined" && "randomUUID" in crypto
  ? crypto.randomUUID()
  : `bundle-${Math.random().toString(36).slice(2)}`;

/**
 * `recordsAnnounced` marks a save whose records were also sent in record
 * events (trackChanged and similar), so pages can show them without reading
 * the whole library again.
 */
export function dispatchTagDataUpdatedEvent(type: TagDataUpdatedEventType, options: { recordsAnnounced?: boolean } = {}) {
  window.dispatchEvent(
    new CustomEvent<TagDataUpdatedDetail>(TAG_DATA_UPDATED_EVENT, {
      detail: { type, sourceId: BUNDLE_SOURCE_ID, ...(options.recordsAnnounced ? { recordsAnnounced: true } : {}) },
    }),
  );
}

/**
 * Whether an update event reports library changes this bundle has not shown
 * yet: anything another bundle saved, synced changes, and Smart Playlist
 * updates and song details saved in the background. This bundle's own saves,
 * imports, and bulk edits are already shown.
 */
export function isUnshownTagDataUpdate(detail: { type?: string; origin?: string; sourceId?: string; recordsAnnounced?: boolean } | null | undefined): boolean {
  if (!detail) return true;
  if (detail.recordsAnnounced) return false;
  if (detail.type === "sync") return detail.origin === "remote";
  if (detail.sourceId !== BUNDLE_SOURCE_ID) return true;
  return detail.type === "smartPlaylistSync" || detail.type === "songDetails";
}

/**
 * The songs a sync from another device changed, when it changed nothing but
 * songs (every change names its song); otherwise null, and the whole library
 * is read. Linked releases these songs reach are found from the songs.
 */
export function syncedTrackUris(detail: { type?: string; origin?: string; operationIds?: unknown; entities?: unknown } | null | undefined): string[] | null {
  if (detail?.type !== "sync" || detail.origin !== "remote") return null;
  const { entities, operationIds } = detail;
  if (!Array.isArray(entities) || !Array.isArray(operationIds) || !entities.length || entities.length !== operationIds.length) return null;
  // A Spotify song's sync key is its URI.
  return entities.every((key) => typeof key === "string" && key.startsWith("spotify:track:")) ? entities as string[] : null;
}

/** Whether an update event was sent by the other bundle (the Tagify page or the extension). */
export function isOtherBundleTagDataUpdate(detail: { sourceId?: string } | null | undefined): boolean {
  return typeof detail?.sourceId === "string" && detail.sourceId !== BUNDLE_SOURCE_ID;
}

/** Whether a song event carries records this bundle sent and already shows. */
export function isShownInThisBundle(detail: { shownBy?: string } | null | undefined): boolean {
  return detail?.shownBy === BUNDLE_SOURCE_ID;
}

/**
 * Tells the Tagify page, Smart Playlists, and Spotify's views about saved
 * songs. Each song event carries the saved record, never a guess, so views
 * show it without reading the whole library again.
 * `smartPlaylistsSynced`: the sender already synced Smart Playlists, so the
 * extension doesn't sync again. `shownHere`: the sender already shows these
 * records, so its own views skip them.
 */
export function announceSavedTracks(
  saved: Record<string, TrackData | null>,
  type: TagDataUpdatedEventType = "save",
  options: { smartPlaylistsSynced?: boolean; shownHere?: boolean } = {},
): void {
  const entries = Object.entries(saved);
  if (!entries.length) return;
  dispatchTagDataUpdatedEvent(type, { recordsAnnounced: true });
  const marks = {
    ...(options.smartPlaylistsSynced ? { smartPlaylistsSynced: true } : {}),
    ...(options.shownHere ? { shownBy: BUNDLE_SOURCE_ID } : {}),
  };
  for (const [trackUri, trackData] of entries) {
    window.dispatchEvent(new CustomEvent<TrackChangedDetail>(TRACK_CHANGED_EVENT, { detail: { trackUri, trackData, timestamp: Date.now(), ...marks } }));
  }
}

/**
 * Tells the extension and other views what a save on the Tagify page wrote.
 * A save of songs only sends each saved song, so the extension shows them
 * without reading the whole library again; any other save asks views to read
 * the library, as before.
 */
// Background fills on the page write songs without telling the extension. Spotify's views used to
// catch up with them at the next page save, which always made the extension read the whole
// library; the next save after such a write still does.
let unannouncedPageWrites = false;

/** Notes a page write the extension wasn't told about, so the next page save makes it read everything. */
export function noteUnannouncedPageWrites(): void {
  unannouncedPageWrites = true;
}

export function announcePageSave(saved: SavedTagDataDiff): void {
  if (saved.otherRecords || !Object.keys(saved.tracks).length || unannouncedPageWrites) {
    unannouncedPageWrites = false;
    dispatchTagDataUpdatedEvent("save");
    return;
  }
  // The page syncs Smart Playlists for its own edits and already shows these songs.
  announceSavedTracks(saved.tracks, "save", { smartPlaylistsSynced: true, shownHere: true });
}
