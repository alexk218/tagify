import { recordMeaningfulAction } from "@/features/discovery-survey";
import { recordProductInteraction } from "@/features/product-analytics/productAnalytics";
import { trackEditHistory, type EditSession } from "@/services/TrackEditHistory";
import { expandRecordingEdits, markTaggedRecordingCopies } from "@/features/recording-reuse/utils/recordingReuse";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { flushLocalPersistence, getTagifyDatabaseName, noteRecordTagMethods } from "@/services/sync/SyncLocalState";
import type { TagMembershipMethod } from "@tagify/sync-contracts";
import { Dispatch, MutableRefObject, SetStateAction, useCallback, useRef } from "react";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { spotifyService } from "@/services/SpotifyService";
import {
  BatchTagUpdate,
  TagDataStructure,
  TagTaxonomy,
  TrackData,
} from "@/types/tagData";
import { dispatchTagDataUpdatedEvent } from "../utils/tagData.events";
import {
  findTagNameInTaxonomy,
  isArtistEmpty,
  isPlaylistEmpty,
  isSameTrackTag,
  isTrackEmpty,
  withoutRemovedTags,
} from "../utils/tagData.helpers";
import { buildValidTagIdSet } from "@/utils/tagTaxonomy";
import { mergeTaxonomy } from "../utils/tagData.taxonomyMerge";
import {
  commitTrackMutation,
  createInitialTrackData,
  withBpm,
  withCamelotKey,
  withClearedTrackTags,
  withMissingAudioFeatures,
  withEnergy,
  withRating,
  withToggledTrackTag,
  withTrackMetadata,
} from "../utils/tagData.trackMutations";
import type { TrackMetadata, UseTagDataOptions } from "../model/useTagData.types";

interface UseTagDataTrackActionsOptions {
  tagData: TagDataStructure;
  /** Shows the saved library without undoing edits that are not saved yet. */
  refreshPersistedTagData?: () => Promise<void>;
  setTagData: Dispatch<SetStateAction<TagDataStructure>>;
  latestTagDataRef: MutableRefObject<TagDataStructure>;
  onSyncTrack: UseTagDataOptions["onSyncTrack"];
  onSyncMultipleTracks: UseTagDataOptions["onSyncMultipleTracks"];
  emitUserTrackAddedEvent: (trackUris?: string[]) => void;
}

const TRACK_SYNC_DELAY_MS = 100;

/** An edit can't start while Undo, Redo, or a bulk save is finishing; say so instead of ignoring it. */
function isHistoryBusy(): boolean {
  if (!trackEditHistory.getSnapshot().busy) return false;
  Spicetify.showNotification("Tagify is still finishing your last change. Try that again in a moment.", true);
  return true;
}

export function useTagDataTrackActions({
  tagData,
  refreshPersistedTagData,
  setTagData,
  latestTagDataRef,
  onSyncTrack,
  onSyncMultipleTracks,
  emitUserTrackAddedEvent,
}: UseTagDataTrackActionsOptions) {
  const commitDataSnapshot = useCallback(
    (nextData: TagDataStructure, session: EditSession | null = null, tagMethod?: TagMembershipMethod): void => {
      const current = latestTagDataRef.current.tracks;
      const edits = markTaggedRecordingCopies(current, Object.fromEntries(Object.entries(nextData.tracks).filter(([uri, track]) => track !== current[uri])));
      const expanded = expandRecordingEdits(current, edits);
      const tracks = { ...nextData.tracks, ...expanded };
      // Linked copies left with nothing set are removed (see blankAutomaticRecordingCopies).
      Object.entries(expanded).forEach(([uri, track]) => { if (!track) delete tracks[uri]; });
      nextData = { ...nextData, tracks: tracks as Record<string, TrackData> };
      // Linked releases keep the method of the edit they copy.
      if (tagMethod) noteRecordTagMethods(current, { ...edits, ...expanded }, tagMethod);
      // Only the edited songs and their linked releases can differ.
      trackEditHistory.record(session, current, nextData.tracks, "saved", [...Object.keys(edits), ...Object.keys(expanded)]);
      latestTagDataRef.current = nextData;
      setTagData(nextData);
    },
    [latestTagDataRef, setTagData],
  );

  const syncTrackAfterDelay = useCallback(
    (trackUri: string) => {
      const account = getTagifyDatabaseName();
      setTimeout(() => {
        if (account !== getTagifyDatabaseName()) return;
        const group = latestTagDataRef.current.tracks[trackUri]?.recordingGroupId;
        if (group && onSyncMultipleTracks) {
          void onSyncMultipleTracks(Object.fromEntries(Object.entries(latestTagDataRef.current.tracks).filter(([, track]) => track.recordingGroupId === group)));
        } else onSyncTrack?.(trackUri, latestTagDataRef.current.tracks[trackUri] || null);
      }, TRACK_SYNC_DELAY_MS);
    },
    [onSyncTrack, onSyncMultipleTracks, latestTagDataRef],
  );

  const getTrackMetadata = useCallback(
    async (trackUri: string): Promise<TrackMetadata | null> => {
      try {
        const playerData = Spicetify?.Player?.data;
        const currentlyPlayingUri = playerData?.item?.uri;

        if (trackUri === currentlyPlayingUri && playerData?.item) {
          const item = playerData.item;
          const artists = Array.isArray(item.artists)
            ? item.artists
                .map((artist) => artist?.name)
                .filter((artistName): artistName is string => Boolean(artistName))
                .join(", ")
            : "";

          return {
            name: item.name || "Unknown Track",
            artists: artists || "Unknown Artist",
            albumName: item.album?.name,
            albumUri: item.album?.uri ?? null,
            albumImageUrl:
              item.album?.images?.[0]?.url ||
              item.images?.[0]?.url ||
              item.metadata?.image_url ||
              null,
          };
        }

        const trackInfo = await spotifyService.getTrack(trackUri, undefined, "background", "track-details");
        if (trackInfo) {
          return {
            name: trackInfo.name,
            artists: trackInfo.artists,
            albumName: trackInfo.albumName,
            albumUri: trackInfo.albumUri,
            albumImageUrl: trackInfo.albumImageUrl,
          };
        }

        return null;
      } catch (error) {
        console.error("Error getting track metadata:", error);
        return null;
      }
    },
    [],
  );

  const audioEdits = useRef(new Map<string, number>());
  const pendingMetadata = useRef(new Map<string, object>());
  const hydrateTrack = useCallback((trackUri: string, providedMetadata?: TrackMetadata, recreated = false) => {
    const account = getTagifyDatabaseName(), key = `${account}:${trackUri}`;
    if (pendingMetadata.current.has(key) && !recreated) return;
    const original = latestTagDataRef.current.tracks[trackUri];
    const token = {}, audioRevision = audioEdits.current.get(trackUri) ?? 0;
    pendingMetadata.current.set(key, token);
    void (async () => {
      const metadata = providedMetadata || await getTrackMetadata(trackUri);
      if (account !== getTagifyDatabaseName() || pendingMetadata.current.get(key) !== token) return;
      let audio: { bpm: number | null; camelotKey: string | null } | null = null;
      try {
        if (!trackUri.startsWith("spotify:local:")) audio = await spotifyApiService.fetchAudioFeatures(trackUri, { priority: "background" });
      } catch { /* Keep any metadata already available when audio lookup is paused. */ }
      if (account !== getTagifyDatabaseName() || pendingMetadata.current.get(key) !== token) return;
      const data = latestTagDataRef.current, current = data.tracks[trackUri];
      if (!current || current.dateCreated !== original?.dateCreated) return;
      const updated = metadata ? withTrackMetadata(current, metadata, current.dateModified ?? 0) : { ...current };
      const canFillAudio = audioRevision === 0 && (audioEdits.current.get(trackUri) ?? 0) === audioRevision && !trackEditHistory.getSnapshot().redo.some(entry => entry.changes[trackUri]);
      if (canFillAudio && current.bpm === original.bpm && current.bpm == null && audio?.bpm != null) updated.bpm = audio.bpm;
      if (canFillAudio && current.camelotKey === original.camelotKey && !current.camelotKey && audio?.camelotKey) updated.camelotKey = audio.camelotKey;
      if (JSON.stringify(updated) === JSON.stringify(current)) return;
      commitDataSnapshot({ ...data, tracks: { ...data.tracks, [trackUri]: updated } });
      syncTrackAfterDelay(trackUri);
    })().catch(() => { /* Keep the saved edit; bounded backfill can retry optional details. */ })
      .finally(() => { if (pendingMetadata.current.get(key) === token) pendingMetadata.current.delete(key); });
  }, [commitDataSnapshot, getTrackMetadata, latestTagDataRef, syncTrackAfterDelay]);

  const ensureTrackData = useCallback(
    (trackUri: string, providedMetadata?: TrackMetadata): boolean => {
      const data = latestTagDataRef.current, existing = data.tracks[trackUri];
      if (!existing) {
        commitDataSnapshot({ ...data, tracks: { ...data.tracks,
          [trackUri]: createInitialTrackData(Date.now(), null, providedMetadata),
        } });
        hydrateTrack(trackUri, providedMetadata, true);
        return true;
      }
      if ((!existing.name || !existing.artists) && providedMetadata) {
        commitDataSnapshot({ ...data, tracks: { ...data.tracks,
          [trackUri]: withTrackMetadata(existing, providedMetadata, existing.dateModified ?? 0),
        } });
      } else if (!existing.name || !existing.artists) hydrateTrack(trackUri);
      return false;
    }, [commitDataSnapshot, hydrateTrack, latestTagDataRef],
  );

  /**
   * Saves an edited tag setup. `base` is the setup the edit started from, so
   * tags created elsewhere since then are kept. Only tags the user removed
   * are taken off songs, playlists, and artists.
   */
  const replaceTaxonomy = useCallback(
    (newTaxonomy: TagTaxonomy, removedTagIds: string[] = [], base?: TagTaxonomy) => {
      const removed = new Set(removedTagIds);

      setTagData((currentData) => {
        const nextData = {
          ...currentData,
          taxonomy: base ? mergeTaxonomy(base, newTaxonomy, currentData.taxonomy) : newTaxonomy,
          tracks: withoutRemovedTags(currentData.tracks, removed, isTrackEmpty),
          playlists: withoutRemovedTags(currentData.playlists, removed, isPlaylistEmpty),
          artists: withoutRemovedTags(currentData.artists, removed, isArtistEmpty),
        };
        // Deleting a tag takes it off everything at once.
        if (removed.size) for (const key of ["tracks", "playlists", "artists"] as const) {
          const before: Record<string, { tagIds?: string[] } | undefined> = currentData[key];
          noteRecordTagMethods(before, Object.fromEntries(Object.keys(before).map((uri) => [uri, (nextData[key] as Record<string, { tagIds?: string[] } | undefined>)[uri] ?? null])), "bulk");
        }

        latestTagDataRef.current = nextData;
        return nextData;
      });
    },
    [latestTagDataRef, setTagData],
  );

  const applyBatchTagUpdates = useCallback(
    async (updates: BatchTagUpdate[]) => {
      const databaseName = getTagifyDatabaseName();
      await flushLocalPersistence();
      const currentData = latestTagDataRef.current;
      const finalTrackDataMap = await indexedDBStorage.applyBulkTagUpdates(updates, databaseName);
      if (databaseName === getTagifyDatabaseName()) {
        const manual = updates.filter(update => !update.automaticRuleIds?.length && Object.hasOwn(finalTrackDataMap, update.trackUri));
        const tagged = new Set(manual.filter(update => JSON.stringify(currentData.tracks[update.trackUri]?.tagIds ?? []) !== JSON.stringify(finalTrackDataMap[update.trackUri]?.tagIds ?? [])).map(update => update.trackUri));
        if (tagged.size) void recordMeaningfulAction("tagging", undefined, tagged.size);
        if (manual.some(update => update.newRating !== undefined && update.newRating !== (currentData.tracks[update.trackUri]?.rating ?? 0))) void recordMeaningfulAction("rating");
      }
      if (refreshPersistedTagData) await refreshPersistedTagData();
      else commitDataSnapshot(await indexedDBStorage.loadAllStrict());
      const addedUris = Object.keys(finalTrackDataMap).filter((uri) =>
        !currentData.tracks[uri] && finalTrackDataMap[uri] !== null,
      );
      if (addedUris.length && !updates.some(update => update.automaticRuleIds?.length)) emitUserTrackAddedEvent(addedUris);

      dispatchTagDataUpdatedEvent("batchUpdate");

      setTimeout(() => {
        if (databaseName !== getTagifyDatabaseName()) return;
        // Undo or another edit may have happened since this batch was saved.
        onSyncMultipleTracks?.(Object.fromEntries(Object.keys(finalTrackDataMap).map(uri => [uri, latestTagDataRef.current.tracks[uri] || null])));
      }, TRACK_SYNC_DELAY_MS);
      return finalTrackDataMap;
    },
    [refreshPersistedTagData, commitDataSnapshot, emitUserTrackAddedEvent, latestTagDataRef, onSyncMultipleTracks],
  );

  const setBpm = useCallback(
    async (trackUri: string, bpm: number | null, session = trackEditHistory.capture("single", [trackUri]), source: "member" | "spotify" = "member") => {
      if (session && isHistoryBusy()) return;
      if (!latestTagDataRef.current.tracks[trackUri]) {
        Spicetify.showNotification("Try tagging the track first!", true);
        return;
      }

      audioEdits.current.set(trackUri, (audioEdits.current.get(trackUri) ?? 0) + 1);
      while (audioEdits.current.size > 1000) audioEdits.current.delete(audioEdits.current.keys().next().value!);
      ensureTrackData(trackUri);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];

      if (!trackData) {
        return;
      }

      const now = Date.now();
      const { nextData } = commitTrackMutation(
        currentData,
        trackUri,
        withBpm(trackData, bpm, now, source),
      );

      commitDataSnapshot(nextData, session);
      syncTrackAfterDelay(trackUri);
    },
    [commitDataSnapshot, ensureTrackData, latestTagDataRef, syncTrackAfterDelay],
  );

  const setCamelotKey = useCallback(
    async (trackUri: string, camelotKey: string | null) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      if (!latestTagDataRef.current.tracks[trackUri]) {
        Spicetify.showNotification("Try tagging the track first!", true);
        return;
      }

      audioEdits.current.set(trackUri, (audioEdits.current.get(trackUri) ?? 0) + 1);
      while (audioEdits.current.size > 1000) audioEdits.current.delete(audioEdits.current.keys().next().value!);
      ensureTrackData(trackUri);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];

      if (!trackData) {
        return;
      }

      const now = Date.now();
      const { nextData } = commitTrackMutation(
        currentData,
        trackUri,
        withCamelotKey(trackData, camelotKey, now),
      );

      commitDataSnapshot(nextData, session);
      syncTrackAfterDelay(trackUri);
    },
    [commitDataSnapshot, ensureTrackData, latestTagDataRef, syncTrackAfterDelay],
  );

  // Track Details' automatic BPM/key lookup: fills only what's missing, keeps
  // dateModified and stays out of Undo, like the background backfill.
  const fillMissingAudioFeatures = useCallback(
    (trackUri: string, features: { bpm: number | null; camelotKey: string | null }) => {
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];
      if (!trackData) return;
      const updated = withMissingAudioFeatures(trackData, features);
      if (updated === trackData) return;
      commitDataSnapshot({ ...currentData, tracks: { ...currentData.tracks, [trackUri]: updated } });
      syncTrackAfterDelay(trackUri);
    },
    [commitDataSnapshot, latestTagDataRef, syncTrackAfterDelay],
  );

  const updateBpm = useCallback(
    async (trackUri: string): Promise<number | null> => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return null;
      try {
        const bpm = await spotifyApiService.fetchBpm(trackUri);
        if (bpm !== null) {
          // Read from Spotify, so it stays on this computer.
          await setBpm(trackUri, bpm, session, "spotify");
        }
        return bpm;
      } catch (error) {
        console.error("Error updating BPM:", error);
        return null;
      }
    },
    [setBpm],
  );

  const toggleTagSingleTrack = useCallback(
    async (
      trackUri: string,
      tagId: string,
      metadata?: TrackMetadata,
      // Tag origin when this adds the tag: typed in the editor, or copied from other members' tags.
      tagMethod: TagMembershipMethod = "typed",
    ) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      const createdTrack = ensureTrackData(trackUri, metadata);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];

      if (!trackData) {
        return;
      }

      const now = Date.now();
      const { nextData, finalTrackData } = commitTrackMutation(
        currentData,
        trackUri,
        withToggledTrackTag(trackData, tagId, now),
      );

      commitDataSnapshot(nextData, session, tagMethod);
      void recordMeaningfulAction("tagging", undefined, 1);
      syncTrackAfterDelay(trackUri);

      if (createdTrack && finalTrackData !== null) {
        emitUserTrackAddedEvent([trackUri]);
      }
    },
    [
      commitDataSnapshot,
      emitUserTrackAddedEvent,
      ensureTrackData,
      latestTagDataRef,
      syncTrackAfterDelay,
    ],
  );

  // A pasted list: every tag added in one step, so a single Undo takes them all back off.
  const addTagsSingleTrack = useCallback(
    (trackUri: string, tagIds: readonly string[], metadata?: TrackMetadata) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      const createdTrack = ensureTrackData(trackUri, metadata);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];
      if (!trackData) return;
      const now = Date.now();
      const valid = buildValidTagIdSet(currentData.taxonomy);
      const added = [...new Set(tagIds)].filter(
        (tagId) => valid.has(tagId) && !trackData.tagIds.some((tag) => isSameTrackTag(tag, tagId)),
      );
      if (!added.length) return;
      const nextTrackData = added.reduce((data, tagId) => withToggledTrackTag(data, tagId, now), trackData);
      const { nextData, finalTrackData } = commitTrackMutation(currentData, trackUri, nextTrackData);

      commitDataSnapshot(nextData, session, "typed");
      void recordMeaningfulAction("tagging", undefined, added.length);
      syncTrackAfterDelay(trackUri);

      if (createdTrack && finalTrackData !== null) {
        emitUserTrackAddedEvent([trackUri]);
      }
    },
    [
      commitDataSnapshot,
      emitUserTrackAddedEvent,
      ensureTrackData,
      latestTagDataRef,
      syncTrackAfterDelay,
    ],
  );

  // One step, so a single Undo brings back every tag that was cleared.
  const clearTrackTags = useCallback(
    (trackUri: string) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];
      if (!trackData?.tagIds.length) return;

      const { nextData } = commitTrackMutation(
        currentData,
        trackUri,
        withClearedTrackTags(trackData, Date.now()),
      );

      commitDataSnapshot(nextData, session);
      syncTrackAfterDelay(trackUri);
    },
    [commitDataSnapshot, latestTagDataRef, syncTrackAfterDelay],
  );

  const setRating = useCallback(
    async (
      trackUri: string,
      rating: number,
      metadata?: TrackMetadata,
    ) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      const createdTrack = ensureTrackData(trackUri, metadata);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];

      if (!trackData) {
        return;
      }

      const now = Date.now();
      const { nextData, finalTrackData } = commitTrackMutation(
        currentData,
        trackUri,
        withRating(trackData, rating, now),
      );

      commitDataSnapshot(nextData, session);
      if (trackData.rating !== rating) void recordMeaningfulAction("rating");
      syncTrackAfterDelay(trackUri);

      if (createdTrack && finalTrackData !== null) {
        emitUserTrackAddedEvent([trackUri]);
      }
    },
    [
      commitDataSnapshot,
      emitUserTrackAddedEvent,
      ensureTrackData,
      latestTagDataRef,
      syncTrackAfterDelay,
    ],
  );

  const setEnergy = useCallback(
    async (
      trackUri: string,
      energy: number,
      metadata?: TrackMetadata,
    ) => {
      const session = trackEditHistory.capture("single", [trackUri]);
      if (session && isHistoryBusy()) return;
      const createdTrack = ensureTrackData(trackUri, metadata);
      const currentData = latestTagDataRef.current;
      const trackData = currentData.tracks[trackUri];

      if (!trackData) {
        return;
      }

      const now = Date.now();
      const { nextData, finalTrackData } = commitTrackMutation(
        currentData,
        trackUri,
        withEnergy(trackData, energy, now),
      );

      commitDataSnapshot(nextData, session);
      if ((trackData.energy ?? 0) !== energy) recordProductInteraction("energy_set", { edit_surface: "tagify_page" });
      syncTrackAfterDelay(trackUri);

      if (createdTrack && finalTrackData !== null) {
        emitUserTrackAddedEvent([trackUri]);
      }
    },
    [
      commitDataSnapshot,
      emitUserTrackAddedEvent,
      ensureTrackData,
      latestTagDataRef,
      syncTrackAfterDelay,
    ],
  );

  const findTagName = useCallback(
    (tagId: string): string => findTagNameInTaxonomy(tagData.taxonomy, tagId),
    [tagData.taxonomy],
  );

  return {
    replaceTaxonomy,
    applyBatchTagUpdates,
    setBpm,
    setCamelotKey,
    fillMissingAudioFeatures,
    updateBpm,
    toggleTagSingleTrack,
    addTagsSingleTrack,
    clearTrackTags,
    setRating,
    setEnergy,
    findTagName,
  };
}
