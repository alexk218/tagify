import { useCallback, useEffect, useRef, useState } from "react";
import type { SetStateAction } from "react";
import { spotifyService } from "@/services/SpotifyService";
import { SpotifyTrack } from "@/types/SpotifyTypes";
import type { TrackData } from "@/types/tagData";
import {
  createLocalSpotifyTrack,
  createSpotifyTrackFromPlayerItem,
  createSpotifyTrackFromTrackInfo,
} from "@/features/track-session/utils/trackSession.mappers";
import {
  loadPersistedTrackLockState,
  persistTrackLockState,
} from "@/features/track-session/utils/trackSession.storage";

export interface TrackSelectionOptions {
  /**
   * Opened from elsewhere in Spotify (a `/tagify?uri=` link). A song with no saved details keeps the
   * current song on screen until Spotify answers, and the song already on screen stays as it is.
   */
  fromLink?: boolean;
  /** Runs once the editor shows the song. */
  onShown?: () => void;
  /** Stops the selection, and its Spotify request, when a newer link replaces it. */
  signal?: AbortSignal;
}

/** The editor's song: what's playing, or a song picked in the list or opened from elsewhere in Spotify.
 * `libraryLoaded`: whether `savedTracks` holds the saved library yet. */
export function useTrackState(savedTracks: Record<string, TrackData> = {}, libraryLoaded = true) {
  const [currentlyPlayingTrack, setCurrentlyPlayingTrack] =
    useState<SpotifyTrack | null>(null);
  const [lockedTrack, setLockedTrackState] = useState<SpotifyTrack | null>(null);
  const [isStorageLoaded, setIsStorageLoaded] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const selectionRequest = useRef(0);
  const setLockedTrack = useCallback((track: SetStateAction<SpotifyTrack | null>) => {
    selectionRequest.current++;
    setLockedTrackState(track);
  }, []);

  const activeTrack =
    isLocked ? lockedTrack : currentlyPlayingTrack;

  useEffect(() => () => { selectionRequest.current++; }, []);

  // Read after an await, where the render's own values may be out of date.
  const savedTracksRef = useRef(savedTracks);
  savedTracksRef.current = savedTracks;
  const libraryLoadedRef = useRef(libraryLoaded);
  libraryLoadedRef.current = libraryLoaded;
  // A linked song Spotify couldn't load while the library was still being read (Tagify opened by
  // the link): finishes once the library is there, which may know the song.
  const linkAwaitingLibrary = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!libraryLoaded) return;
    const finish = linkAwaitingLibrary.current;
    linkAwaitingLibrary.current = null;
    finish?.();
  }, [libraryLoaded]);

  useEffect(() => {
    const persistedState = loadPersistedTrackLockState();

    if (persistedState.isLocked && persistedState.lockedTrack) {
      setIsLocked(true);
      setLockedTrackState(persistedState.lockedTrack);
    }

    setIsStorageLoaded(true);
  }, []);

  useEffect(() => {
    persistTrackLockState(isLocked, lockedTrack);
  }, [isLocked, lockedTrack]);

  useEffect(() => {
    if (!isStorageLoaded) {
      return;
    }

    const updateCurrentTrack = () => {
      if (!Spicetify?.Player?.data) {
        return;
      }

      try {
        const playerItem = Spicetify.Player.data.item;
        const newTrack = createSpotifyTrackFromPlayerItem(playerItem);

        if (!newTrack) {
          console.warn("Could not find track data in Spicetify.Player.data");
          return;
        }

        setCurrentlyPlayingTrack(newTrack);

        if (!isLocked) {
          setLockedTrackState(newTrack);
        }
      } catch (error) {
        console.error("Error updating current track:", error);
      }
    };

    Spicetify.Player.addEventListener("songchange", updateCurrentTrack);
    updateCurrentTrack();

    return () => {
      Spicetify.Player.removeEventListener("songchange", updateCurrentTrack);
    };
  }, [isLocked, isStorageLoaded]);

  const toggleLock = () => {
    selectionRequest.current++;
    if (isLocked) {
      setLockedTrackState(currentlyPlayingTrack);
      setIsLocked(false);
      Spicetify.Platform.History.push("/tagify");
      return;
    }

    setIsLocked(true);
  };

  /** `known`: the song's details from where it was picked, used while the library has none of its own. */
  const handleSelectTrackForTagging = async (uri: string, known?: SpotifyTrack, options: TrackSelectionOptions = {}) => {
    const { fromLink = false, onShown, signal } = options;
    const request = ++selectionRequest.current;
    if (fromLink && isLocked && lockedTrack?.uri === uri) {
      onShown?.();
      return;
    }
    const isCurrent = () => request === selectionRequest.current && !signal?.aborted;
    const isLocal = uri.startsWith("spotify:local:");
    const savedTrack = (): SpotifyTrack | null => {
      const saved = savedTracksRef.current[uri];
      return saved?.name && saved.artists ? {
        uri, name: saved.name, artists: [{ name: saved.artists }],
        album: { name: saved.albumName || "", uri: saved.albumUri || undefined, images: saved.albumImageUrl ? [{ url: saved.albumImageUrl }] : [] },
        duration_ms: 0,
      } : null;
    };
    const knownTrack = savedTrack() ?? known ?? null;
    const show = (track: SpotifyTrack | null) => {
      setLockedTrackState(track);
      setIsLocked(true);
      onShown?.();
    };
    // Switch the editor now; Spotify details may arrive much later, or not at all while Spotify is
    // paused. A link to a song Tagify knows nothing about waits for them instead of an empty editor.
    const waitForDetails = fromLink && !isLocal && !knownTrack;
    if (!waitForDetails) show(isLocal ? createLocalSpotifyTrack(uri) : knownTrack);
    try {
      if (isLocal) {
        return;
      }

      const trackData = await spotifyService.getTrack(uri, signal);
      if (!isCurrent()) return;

      if (!trackData) {
        throw new Error("Failed to fetch track data");
      }

      const loaded = createSpotifyTrackFromTrackInfo(uri, trackData);
      if (waitForDetails) show(loaded);
      else setLockedTrackState(loaded);
    } catch (error) {
      if (!isCurrent()) return;
      const giveUp = () => {
        if (!isCurrent()) return;
        // The library may know the linked song even though Spotify couldn't answer.
        const fromLibrary = waitForDetails ? savedTrack() : null;
        if (fromLibrary) show(fromLibrary);
        console.error("Error loading track for tagging:", error);
        Spicetify.showNotification(knownTrack || fromLibrary ? "Some song details couldn't be loaded. You can keep tagging; open the song again to retry." : waitForDetails ? "Error loading track for tagging" : "Song details couldn't be loaded. Open the song again to retry.", true);
      };
      if (waitForDetails && !libraryLoadedRef.current) linkAwaitingLibrary.current = giveUp;
      else giveUp();
    }
  };

  return {
    currentlyPlayingTrack,
    setCurrentlyPlayingTrack,
    activeTrack,
    lockedTrack,
    setLockedTrack,
    isLocked,
    setIsLocked,
    toggleLock,
    handleSelectTrackForTagging,
  };
}
