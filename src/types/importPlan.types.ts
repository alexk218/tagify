import type { SmartPlaylistCriteria } from "@/types/smartPlaylist.types";
import type { PrivateNoteV1 } from "@tagify/sync-contracts";
import type { ArtistData, PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";

export interface RecordChange<T> {
  /** Null when the record is new. */
  before: T | null;
  /** Null when the import removes the record. */
  after: T | null;
}

/** What a private note says: its text, and the other device's copy while the two disagree. */
export interface NoteContent {
  text: string;
  conflict?: PrivateNoteV1;
}

/** The Community stores as saved, including the copies Community tag updates keep for going back. */
export interface CommunityRecords {
  policy: Array<{ id: string }>;
  installations: Array<{ installationId: string }>;
  rollbacks: unknown[];
}

/** Everything a backup carries besides the library. */
export interface ImportDetails {
  notes: Record<string, RecordChange<NoteContent>>;
  community: RecordChange<CommunityRecords> | null;
  /** Saved settings by localStorage key, as stored there. */
  settings: Record<string, RecordChange<string>>;
}

export interface ImportChanges {
  tracks: Record<string, RecordChange<TrackData>>;
  playlists: Record<string, RecordChange<PlaylistData>>;
  artists: Record<string, RecordChange<ArtistData>>;
  taxonomy: RecordChange<TagTaxonomy> | null;
  smartPlaylists: RecordChange<SmartPlaylistCriteria[]> | null;
  /** Absent in undo points saved before imports covered these. */
  details?: ImportDetails;
}

/** What the import's Undo restores; saved with the import. */
export interface ImportUndoPoint extends ImportChanges {
  id: string;
  createdAt: number;
}
