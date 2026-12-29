import type { SmartPlaylistCriteria } from "@/types/smartPlaylist.types";
import type { SyncStatus } from "@/services/sync/SyncRuntime";
import type { ArtistData, PlaylistData, TrackData } from "@/types/tagData";

/**
 * The window events more than one part of Tagify sends or listens to: each name, and what
 * the event carries. The Tagify page and the extension are separate bundles that only meet
 * through these events, so both must use exactly the same names.
 *
 * Only types are imported, so any file can import this one without loading anything else.
 */

/** Saved library data changed. Carries `TagDataUpdatedDetail`. */
export const TAG_DATA_UPDATED_EVENT = "tagify:dataUpdated";

export type TagDataUpdatedEventType =
  | "save"
  | "import"
  | "batchUpdate"
  | "smartPlaylistSync"
  /** Song details saved in the background, such as original release dates from Community. */
  | "songDetails";

export type TagDataUpdatedDetail =
  | {
      type: TagDataUpdatedEventType;
      /** The bundle (the Tagify page or the extension) that sent it. */
      sourceId: string;
      /** The saved records were also sent in record events (trackChanged and similar). */
      recordsAnnounced?: true;
    }
  | {
      type: "sync";
      origin: "local" | "remote";
      batchId: string;
      operationIds: string[];
      /** The sync key of each changed record; an operation without a record has none. */
      entities: string[];
    };

/** One song was saved, or removed when its record is null. Carries `TrackChangedDetail`. */
export const TRACK_CHANGED_EVENT = "tagify:trackChanged";

export interface TrackChangedDetail {
  trackUri: string;
  trackData: TrackData | null;
  timestamp: number;
  /** The sender already synced Smart Playlists. */
  smartPlaylistsSynced?: boolean;
  /** The bundle that already shows this record. */
  shownBy?: string;
}

/** One playlist or album was saved, or removed when its record is null. Carries `PlaylistChangedDetail`. */
export const PLAYLIST_CHANGED_EVENT = "tagify:playlistChanged";

export interface PlaylistChangedDetail {
  playlistUri: string;
  playlistData: PlaylistData | null;
  timestamp: number;
}

/** One artist was saved, or removed when its record is null. Carries `ArtistChangedDetail`. */
export const ARTIST_CHANGED_EVENT = "tagify:artistChanged";

export interface ArtistChangedDetail {
  artistUri: string;
  artistData: ArtistData | null;
  timestamp: number;
}

/** The saved Smart Playlists changed. Carries `SmartPlaylistsUpdatedDetail`, or nothing: read them again. */
export const SMART_PLAYLISTS_UPDATED_EVENT = "tagify:smartPlaylistsUpdated";

export interface SmartPlaylistsUpdatedDetail {
  playlists: SmartPlaylistCriteria[];
  /** Restoring a backup sends only `playlists`. */
  count?: number;
  playlistIds?: string[];
}

/** Community sync's status may have changed. Carries `SyncStatusDetail`. */
export const SYNC_STATUS_EVENT = "tagify:syncStatus";

export interface SyncStatusDetail {
  status: SyncStatus;
}

/** Saved settings were replaced by a restore or an account switch: read them again. Carries nothing. */
export const DURABLE_STATE_RESTORED_EVENT = "tagify:durableStateRestored";

/**
 * Saved settings changed. The Settings window sends the display settings themselves
 * (`SettingsChangedDetail`); every other sender sends nothing, and the listener reads what is saved.
 */
export const SETTINGS_CHANGED_EVENT = "tagify:settingsChanged";

export interface SettingsChangedDetail {
  enableTracklistEnhancer: boolean;
  enablePlaybarEnhancer: boolean;
  tracklistDisplayMode: "combined" | "stars" | "energy" | "tags" | "disabled";
  playbarDisplayMode: "combined" | "stars" | "energy" | "tags" | "disabled";
}

/** Keyboard shortcuts were turned on or off (`KeyboardSettingsChangedDetail`), or restored (nothing). */
export const KEYBOARD_SETTINGS_CHANGED_EVENT = "tagify:keyboardSettingsChanged";

export interface KeyboardSettingsChangedDetail {
  enableKeyboardShortcuts: boolean;
}

/** A saved change is waiting to be sent to Community. Carries nothing. */
export const SYNC_OUTBOX_CHANGED_EVENT = "tagify:syncOutboxChanged";

/** Local saves paused or resumed. Carries `LocalPersistenceDetail`. */
export const LOCAL_PERSISTENCE_EVENT = "tagify:localPersistence";

export interface LocalPersistenceDetail {
  paused: boolean;
}
