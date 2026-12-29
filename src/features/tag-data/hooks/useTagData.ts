import { useTagDataBackupActions } from "./useTagDataBackupActions";
import { useCallback, useEffect, useRef, useState } from "react";
import { defaultTagData } from "@/constants/defaultTagData";
import { storageService } from "@/services/storage/StorageService";
import { flushLocalPersistence, getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import {
  OrchestratorProgress,
  OrchestratorResult,
} from "@/services/MigrationOrchestrator";
import {
  ArtistData,
  PlaylistData,
  TagDataStructure,
  TrackData,
} from "@/types/tagData";
import { areTrackDataEqual } from "../utils/tagData.helpers";
import { isUnshownTagDataUpdate, syncedTrackUris, TAG_DATA_UPDATED_EVENT } from "../utils/tagData.events";
import { readSavedTracks } from "../utils/tagData.savedTracks";
import type {
  UseTagDataOptions,
  UserTrackAddedEvent,
} from "../model/useTagData.types";
import { useTagDataInitialization } from "./useTagDataInitialization";
import { useTagDataPersistence } from "./useTagDataPersistence";
import { useTagDataArtistActions } from "./useTagDataArtistActions";
import { useTagDataPlaylistActions } from "./useTagDataPlaylistActions";
import { useTagDataTrackActions } from "./useTagDataTrackActions";

export type {
  UseTagDataOptions,
  UserTrackAddedEvent,
  SmartPlaylistCriteria,
} from "../model/useTagData.types";

export type { PreparedImport, ReadyImport } from "./useTagDataBackupActions";

export function useTagData(options: UseTagDataOptions = {}) {
  const { onSyncTrack, onSyncMultipleTracks } = options;

  const [tagData, setTagData] = useState<TagDataStructure>(defaultTagData);
  const [isLoading, setIsLoading] = useState(true);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [lastUserTrackAddedEvent, setLastUserTrackAddedEvent] =
    useState<UserTrackAddedEvent | null>(null);

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<TagDataStructure | null>(null);
  const skipNextAutoSaveRef = useRef(false);
  const persistedDataRef = useRef<TagDataStructure | null>(null);
  const latestTagDataRef = useRef<TagDataStructure>(defaultTagData);
  const userTrackAddedEventCounterRef = useRef(0);

  const [orchestratorResult, setOrchestratorResult] =
    useState<OrchestratorResult | null>(null);
  const [migrationProgress, setMigrationProgress] =
    useState<OrchestratorProgress | null>(null);
  const initRef = useRef(false);

  const emitUserTrackAddedEvent = useCallback((trackUris: string[] = []) => {
    userTrackAddedEventCounterRef.current += 1;
    const eventId = userTrackAddedEventCounterRef.current;
    // React can batch several manual saves into one render. Keep enough distinct
    // additions for the survey milestone rather than losing all but the last.
    setLastUserTrackAddedEvent((previous) => ({
      eventId,
      trackUris: [...new Set([...(previous?.trackUris ?? []), ...trackUris])].slice(0, 5),
    }));
  }, []);

  const { applyPersistedSnapshot, hasUnsavedEdits, showSavedLibrary, showSavedRecords } = useTagDataPersistence({
    tagData,
    isLoading,
    initRef,
    latestTagDataRef,
    setTagData,
    setLastSaved,
    saveTimeoutRef,
    pendingSaveRef,
    skipNextAutoSaveRef,
    persistedDataRef,
  });

  const queuedReloadRef = useRef<Promise<void> | null>(null);
  // The songs the queued reload needs to read; null reads the whole library.
  const queuedTrackUrisRef = useRef<Set<string> | null>(null);
  const lastReloadRef = useRef<Promise<void>>(Promise.resolve());

  /**
   * Shows the latest saved library (changes from sync, the extension, or
   * background updates) without undoing edits that are not saved yet.
   * Reloads run one at a time; requests made before a reload starts share it.
   * `trackUris` names the only songs that changed; the reload then reads just
   * those (when it can tell the result is the same as reading everything).
   */
  const queueReload = useCallback((trackUris: readonly string[] | null): Promise<void> => {
    if (queuedReloadRef.current) {
      if (!trackUris) queuedTrackUrisRef.current = null;
      else trackUris.forEach((uri) => queuedTrackUrisRef.current?.add(uri));
      return queuedReloadRef.current;
    }
    queuedTrackUrisRef.current = trackUris ? new Set(trackUris) : null;
    const reload = async () => {
      const changedTrackUris = queuedTrackUrisRef.current;
      queuedReloadRef.current = null;
      queuedTrackUrisRef.current = null;
      const account = getTagifyDatabaseName();
      try {
        await flushLocalPersistence();
      } catch (error) {
        // Unsaved edits stay in memory and are kept below; saving retries.
        console.error("Tagify: Could not save a recent edit before showing saved changes", error);
      }
      const base = persistedDataRef.current;
      if (!base) return;
      const saved = (changedTrackUris && storageService.isReady() && await readSavedTracks(base, [...changedTrackUris]))
        || await storageService.loadAllStrict();
      if (account !== getTagifyDatabaseName()) return;
      showSavedLibrary(saved, base);
    };
    const queued = lastReloadRef.current.then(reload, reload);
    queuedReloadRef.current = queued;
    lastReloadRef.current = queued.catch(() => undefined);
    return queued;
  }, [showSavedLibrary]);

  const refreshPersistedTagData = useCallback((): Promise<void> => queueReload(null), [queueReload]);
  /** Shows these saved songs' latest records, like refreshPersistedTagData. */
  const refreshSavedTracks = useCallback((trackUris: readonly string[]): Promise<void> => queueReload(trackUris), [queueReload]);

  const { loadTagData, retryMigration } = useTagDataInitialization({
    initRef,
    setIsLoading,
    setStorageError,
    setMigrationProgress,
    setOrchestratorResult,
    applyPersistedSnapshot,
    refreshPersistedTagData,
  });

  const {
    toggleTagSingleTrack,
    addTagsSingleTrack,
    clearTrackTags,
    setRating,
    setEnergy,
    setBpm,
    setCamelotKey,
    fillMissingAudioFeatures,
    updateBpm,
    applyBatchTagUpdates,
    replaceTaxonomy,
    findTagName,
  } = useTagDataTrackActions({
    refreshPersistedTagData,
    tagData,
    setTagData,
    latestTagDataRef,
    onSyncTrack,
    onSyncMultipleTracks,
    emitUserTrackAddedEvent,
  });

  const {
    addTagPlaylist,
    addTagsPlaylist,
    toggleTagPlaylist,
    setPlaylistRating,
    setPlaylistEnergy,
    refreshPlaylistMetadata,
    findPlaylistTagName,
  } = useTagDataPlaylistActions({
    tagData,
    setTagData,
    latestTagDataRef,
  });

  const {
    addTagArtist,
    addTagsArtist,
    toggleTagArtist,
    setArtistRating,
    setArtistEnergy,
    refreshArtistMetadata,
    findArtistTagName,
  } = useTagDataArtistActions({
    tagData,
    setTagData,
    latestTagDataRef,
  });

  // The extension saved these records already; show them without undoing
  // edits on this page that are not saved yet.
  const applyShortcutTrackUpdate = useCallback(
    (trackUri: string, trackData: TrackData | null) => {
      if (!trackUri) {
        return;
      }

      const trackExistedBefore = Object.prototype.hasOwnProperty.call(
        latestTagDataRef.current.tracks,
        trackUri,
      );
      if (trackData === null && !trackExistedBefore) return;
      const currentTrack = latestTagDataRef.current.tracks[trackUri];
      if (trackData && currentTrack && areTrackDataEqual(currentTrack, trackData)) return;

      showSavedRecords({ tracks: { [trackUri]: trackData } });

      if (trackData && !trackExistedBefore) {
        emitUserTrackAddedEvent([trackUri]);
      }
    },
    [emitUserTrackAddedEvent, latestTagDataRef, showSavedRecords],
  );

  const applyShortcutPlaylistUpdate = useCallback(
    (playlistUri: string, playlistData: PlaylistData | null) => {
      if (!playlistUri) return;
      if (playlistData === null && !(playlistUri in latestTagDataRef.current.playlists)) return;
      showSavedRecords({ playlists: { [playlistUri]: playlistData } });
    },
    [latestTagDataRef, showSavedRecords],
  );

  const applyShortcutArtistUpdate = useCallback(
    (artistUri: string, artistData: ArtistData | null) => {
      if (!artistUri) return;
      if (artistData === null && !(artistUri in latestTagDataRef.current.artists)) return;
      showSavedRecords({ artists: { [artistUri]: artistData } });
    },
    [latestTagDataRef, showSavedRecords],
  );

  const {
    exportData,
    exportTagData,
    importTagData,
    prepareImport,
    confirmImport,
    undoLastImport,
    resetTagData,
  } = useTagDataBackupActions({
    tagData,
    applyPersistedSnapshot,
    hasUnsavedEdits,
  });

  useEffect(() => {
    loadTagData();
  }, [loadTagData]);

  useEffect(() => {
    // Sync, the extension, and Smart Playlists save changes this page has not
    // shown yet; show them without undoing edits that are not saved yet.
    const showSavedChanges = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!initRef.current || !isUnshownTagDataUpdate(detail)) return;
      const syncedSongs = syncedTrackUris(detail);
      void (syncedSongs ? refreshSavedTracks(syncedSongs) : refreshPersistedTagData())
        .catch((error) => console.error("Tagify: Could not show saved changes", error));
    };
    window.addEventListener(TAG_DATA_UPDATED_EVENT, showSavedChanges);
    return () => window.removeEventListener(TAG_DATA_UPDATED_EVENT, showSavedChanges);
  }, [refreshPersistedTagData, refreshSavedTracks]);

  useEffect(() => {
    latestTagDataRef.current = tagData;
  }, [tagData]);

  return {
    tagData,
    setTagData,
    isLoading,
    lastSaved,
    loadTagData,
    refreshPersistedTagData,
    refreshSavedTracks,
    showSavedRecords,
    applyShortcutTrackUpdate,
    applyShortcutPlaylistUpdate,
    applyShortcutArtistUpdate,
    lastUserTrackAddedEvent,
    migrationProgress,
    storageError,
    orchestratorResult,
    retryMigration,

    toggleTagSingleTrack,
    addTagsSingleTrack,
    clearTrackTags,
    setRating,
    setEnergy,
    setBpm,
    setCamelotKey,
    fillMissingAudioFeatures,
    updateBpm,
    applyBatchTagUpdates,
    findTagName,
    addTagPlaylist,
    addTagsPlaylist,
    toggleTagPlaylist,
    setPlaylistRating,
    setPlaylistEnergy,
    refreshPlaylistMetadata,
    findPlaylistTagName,
    addTagArtist,
    addTagsArtist,
    toggleTagArtist,
    setArtistRating,
    setArtistEnergy,
    refreshArtistMetadata,
    findArtistTagName,

    replaceTaxonomy,

    exportData,
    exportTagData,
    importTagData,
    prepareImport,
    confirmImport,
    undoLastImport,
    resetTagData,
  };
}
