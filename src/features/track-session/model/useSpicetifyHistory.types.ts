import { SpotifyTrack } from "@/types/SpotifyTypes";
import type { TrackSelectionOptions } from "@/features/track-session/hooks/useTrackState";

export interface UseSpicetifyHistoryProps {
  setIsMultiTagging: (isMultiTagging: boolean) => void;
  setMultiTagTracks: (tracks: SpotifyTrack[]) => void;
  setIsLocked: (isLocked: boolean) => void;
  setLockedMultiTrackUri: (uri: string | null) => void;
  /** Shows a song in the editor, the same way picking it in the track list does. */
  selectTrack: (uri: string, known?: SpotifyTrack, options?: TrackSelectionOptions) => Promise<void>;
  onSelectTrack?: () => void;
  onSelectPlaylist?: (playlistUri: string) => void;
  onSelectArtist?: (artistUri: string) => void;
  onEditSmartPlaylist?: (playlistId: string) => void;
}
