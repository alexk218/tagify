import { useEffect, useRef } from "react";
import { spotifyService } from "@/services/SpotifyService";
import { SpicetifyHistoryLocation, SpotifyTrack } from "@/types/SpotifyTypes";
import {
  createFailedSpotifyTrack,
  createLoadingSpotifyTrack,
  createLocalSpotifyTrack,
  createSpotifyTrackFromTrackInfo,
} from "@/features/track-session/utils/trackSession.mappers";
import {
  parseHistoryTrackSelection,
} from "@/features/track-session/utils/spicetifyHistory.location";
import { UseSpicetifyHistoryProps } from "@/features/track-session/model/useSpicetifyHistory.types";

function isHistoryListenAvailable(): boolean {
  return Boolean(
    Spicetify.Platform &&
      Spicetify.Platform.History &&
      typeof Spicetify.Platform.History.listen === "function",
  );
}

export function useSpicetifyHistory({
  setIsMultiTagging,
  setMultiTagTracks,
  setIsLocked,
  setLockedMultiTrackUri,
  selectTrack,
  onSelectTrack,
  onSelectPlaylist,
  onSelectArtist,
  onEditSmartPlaylist,
}: UseSpicetifyHistoryProps) {
  // The listener below lives for the whole session; it must pick songs with the latest library.
  const selectTrackRef = useRef(selectTrack);
  selectTrackRef.current = selectTrack;

  useEffect(() => {
    let selectionRevision = 0;
    let controller = new AbortController();
    let previousSelection = "";
    // A single song replaces Bulk Tag. This listener lives for the whole session, so it can't read
    // `isMultiTagging` (that value is the one from the first render); clearing is harmless when
    // Bulk Tag isn't open.
    const leaveBulkTagging = () => {
      setIsMultiTagging(false);
      setMultiTagTracks([]);
      setLockedMultiTrackUri(null);
    };
    const checkForTrackUris = async () => {

      const location = Spicetify.Platform.History
        .location as SpicetifyHistoryLocation;

      const {
        trackUri,
        trackUris,
        playlistUri,
        artistUri,
        editSmartPlaylistId,
      } =
        parseHistoryTrackSelection(location);

      const selection = JSON.stringify([trackUri, trackUris, playlistUri, artistUri, editSmartPlaylistId]);
      if (selection === previousSelection) return;
      previousSelection = selection;
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const revision = ++selectionRevision;

      if (editSmartPlaylistId) {
        onEditSmartPlaylist?.(editSmartPlaylistId);
        setIsMultiTagging(false);
        setMultiTagTracks([]);
        setLockedMultiTrackUri(null);
        return;
      }

      if (artistUri) {
        onSelectArtist?.(artistUri);
        setIsMultiTagging(false);
        setMultiTagTracks([]);
        setLockedMultiTrackUri(null);
        return;
      }

      if (playlistUri) {
        onSelectPlaylist?.(playlistUri);
        setIsMultiTagging(false);
        setMultiTagTracks([]);
        setLockedMultiTrackUri(null);
        return;
      }

      if (trackUri) {
        onSelectTrack?.();
        // Like picking the song in the list: a song in the library shows right away from its saved
        // details, even when Spotify is slow or paused.
        await selectTrackRef.current(trackUri, undefined, { fromLink: true, onShown: leaveBulkTagging, signal });
        return;
      }

      if (!trackUris) {
        return;
      }

      try {
        onSelectTrack?.();

        if (trackUris.length === 0) {
          throw new Error("Invalid track URIs format");
        }

        setIsMultiTagging(true);
        setIsLocked(false);
        setLockedMultiTrackUri(null);

        const placeholderTracks: SpotifyTrack[] = trackUris.map((uri) =>
          createLoadingSpotifyTrack(uri),
        );

        setMultiTagTracks(placeholderTracks);

        const fetchTrackData = async () => {
          const trackDataByUri = await spotifyService.getBatchTracks(trackUris, 2, signal);

          const resolvedTracks = trackUris.map((uri) => {
            if (uri.startsWith("spotify:local:")) {
              return createLocalSpotifyTrack(uri);
            }

            const trackData = trackDataByUri[uri];
            return trackData
              ? createSpotifyTrackFromTrackInfo(uri, trackData)
              : createFailedSpotifyTrack(uri);
          });

          if (revision === selectionRevision) setMultiTagTracks(resolvedTracks);
        };

        fetchTrackData().catch((error) => {
          if (signal.aborted) return;
          console.error("Tagify: Error in async track data fetching:", error);
          Spicetify.showNotification("Error loading some tracks", true);
        });
      } catch (error) {
        console.error("Tagify: Error processing track URIs:", error);
        Spicetify.showNotification("Error loading tracks for tagging", true);
      }
    };

    void checkForTrackUris();

    let unlisten: (() => void) | null = null;

    if (isHistoryListenAvailable()) {
      try {
        const unlistenFunc = Spicetify.Platform.History.listen(() => {
          void checkForTrackUris();
        });

        if (typeof unlistenFunc === "function") {
          unlisten = unlistenFunc;
        } else {
          console.warn("Tagify: History.listen did not return a cleanup function");
          unlisten = () => {
            console.log("Tagify: Using fallback cleanup for history listener");
          };
        }
      } catch (error) {
        console.error("Tagify: Error setting up history listener:", error);
      }
    }

    return () => {
      controller.abort();
      selectionRevision += 1;
      if (unlisten) {
        unlisten();
      }
    };
  }, []);
}
