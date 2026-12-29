import type { TagMembershipMethod } from "@tagify/sync-contracts";
export type PresetTagAccentId =
  | "blue"
  | "teal"
  | "green"
  | "amber"
  | "rose"
  | "slate";

export type TagAccentId = PresetTagAccentId | `custom:${string}`;

export interface CustomTagAccent {
  id: `custom:${string}`;
  name: string;
  color: string;
  themeId?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface TagColorTheme {
  id: string;
  name: string;
  colorIds: `custom:${string}`[];
  createdAt?: number;
  updatedAt?: number;
}

export interface Tag {
  id: string;
  name: string;
  accentId?: TagAccentId | null;
}

export interface TagSubcategory {
  id: string;
  name: string;
  tags: Tag[];
  subcategories?: TagSubcategory[];
}

export interface TagCategory {
  id: string;
  name: string;
  subcategories: TagSubcategory[];
  tags?: Tag[];
}

export interface TaxonomyCategory {
  id: string;
  name: string;
  subcategoryIds: string[];
  childIds?: string[];
}

export interface TaxonomyFolder {
  id: string;
  name: string;
  parentId?: string;
  categoryId?: string;
  tagIds: string[];
  childIds?: string[];
}

export type TaxonomySubcategory = TaxonomyFolder;

export interface TaxonomyTag {
  id: string;
  name: string;
  parentId?: string;
  subcategoryId: string;
  accentId?: TagAccentId | null;
  /** When this tag was created on this device (ms). Absent on tags from before Tagify recorded it. */
  createdAt?: number;
  /**
   * Words from pasted tag lists that the person matched to this tag ("fem vox" for "female
   * vocals"), so a later paste finds it without asking again. Private: never published.
   */
  pastedTerms?: string[];
  source?: {
    type: "community";
    publicTagKey: string;
    publicTagName: string;
    publicTagUrl?: string;
    importedAt: string;
  };
}

export interface TagTaxonomy {
  categoryOrder: string[];
  categoriesById: Record<string, TaxonomyCategory>;
  foldersById?: Record<string, TaxonomyFolder>;
  childrenByParentId?: Record<string, string[]>;
  subcategoriesById: Record<string, TaxonomySubcategory>;
  tagsById: Record<string, TaxonomyTag>;
  customAccentsById: Record<string, CustomTagAccent>;
  colorThemesById: Record<string, TagColorTheme>;
  colorThemeOrder?: string[];
  ungroupedColorIds: `custom:${string}`[];
}

export type TrackTag = string;
export type PlaylistTag = string;
export type ArtistTag = string;

export interface TrackData {
  recordingIdentity?: RecordingIdentity;
  recordingGroupId?: string;
  recordingGroupConfirmed?: boolean;
  recordingReuseDisabled?: boolean;
  /** Songs the person said are not the same song as this one; Tagify doesn't ask about them again. */
  recordingNotSameAs?: string[];
  /**
   * How this copy of a linked song came to be saved: "linked" when Tagify saved it only because it
   * is another release of a song the person tagged, "tagged" once the person tags this copy
   * themselves. Smart Playlists use it to pick which copy to add.
   */
  recordingCopySource?: "linked" | "tagged";
  rating: number;
  energy: number;
  bpm: number | null;
  camelotKey?: string | null;
  /**
   * The BPM and key the person entered themselves, as they entered them. A value Tagify
   * read from Spotify is never recorded here, and only a `bpm`/`camelotKey` that still
   * matches its entry here is sent to Tagify Community; everything else stays on this
   * computer (see `memberEnteredBpm` and `memberEnteredKey`).
   */
  memberAudio?: { bpm?: number; camelotKey?: string };
  tagIds: TrackTag[];
  dateCreated?: number;
  dateModified?: number;
  name?: string;
  artists?: string;
  albumName?: string;
  albumUri?: string | null;
  albumImageUrl?: string | null;
  backfillAttempts?: number;
  audioFeaturesBackfillRevision?: string;
  albumBackfillAttempts?: number;
  /** Song length from Spotify, filled in automatically. */
  durationMs?: number;
  /** The album's release date from Spotify: "2024", "2024-06" or "2024-06-01". */
  releaseDate?: string;
  /**
   * The song's original (earliest) release date as Tagify Community knows it, for a library linked
   * to Community: "1977", "1977-06" or "1977-06-01". The Released filter and Smart Playlists use the
   * earlier of this and releaseDate, so a remaster lands in its song's decade. Song details still
   * show releaseDate.
   */
  originalReleaseDate?: string;
  /** Failed lookups of length and release date, so unavailable songs aren't retried forever. */
  songDetailsAttempts?: number;
  /** When length and release date were last looked up and something was still missing (ms), so songs Tagify gave up on are tried again later. */
  songDetailsCheckedAt?: number;
}

export interface RecordingIdentity {
  isrc: string;
  artistIds: string[];
  durationMs: number;
  name: string;
  /** The first artist Spotify lists (artistIds is sorted). Absent on identities saved before 3.4.1. */
  leadArtistId?: string;
}

export interface AlbumTrackTagCoverage {
  tagId: string;
  trackCount: number;
  /** Share of the album's tagged tracks that carry this tag, from 0 to 1. */
  coverage: number;
}

/** What the user's tagged tracks say about one album. Derived, never saved. */
export interface AlbumTrackSummary {
  /** Confirmed listed tracks plus saved tracks Spotify no longer lists. */
  totalTrackCount?: number;
  /** Tracks from the album with a rating, energy, or tag. */
  taggedTrackCount: number;
  ratedTrackCount: number;
  /** Null until at least two tracks are rated. */
  ratingAverage: number | null;
  energyTrackCount: number;
  /** Null until at least two tracks have energy. */
  energyAverage: number | null;
  /**
   * Tags on at least a quarter of the tagged tracks, most common first.
   * Empty until at least two tracks have tags.
   */
  commonTags: AlbumTrackTagCoverage[];
  albumName: string | null;
  artistName: string | null;
  imageUrl: string | null;
  /** Most recent change to any of the album's tagged tracks. */
  lastTaggedAt: number | null;
}

export interface PlaylistData {
  rating: number;
  energy: number;
  tagIds: PlaylistTag[];
  dateCreated?: number;
  dateModified?: number;
  name?: string;
  ownerName?: string | null;
  imageUrl?: string | null;
  description?: string | null;
  trackCount?: number | null;
  snapshotId?: string | null;
  /** Background name lookups that came back without a name; cleared once one succeeds. */
  backfillAttempts?: number;
}

export interface ArtistData {
  rating: number;
  energy: number;
  tagIds: ArtistTag[];
  dateCreated?: number;
  dateModified?: number;
  name?: string;
  imageUrl?: string | null;
  followerCount?: number | null;
  genres?: string[];
  /** Background name lookups that came back without a name; cleared once one succeeds. */
  backfillAttempts?: number;
}

export interface TagDataStructure {
  schemaVersion: number;
  taxonomy: TagTaxonomy;
  tracks: {
    [trackUri: string]: TrackData;
  };
  playlists: {
    [playlistUri: string]: PlaylistData;
  };
  artists: {
    [artistUri: string]: ArtistData;
  };
  /** Present on normalized/current data; optional here for legacy callers and backups. */
  smartPlaylists?: import("@/types/smartPlaylist.types").SmartPlaylistCriteria[];
}

export interface BatchTagChanges {
  additions: Array<{
    trackUri: string;
    tagId: string;
  }>;
  removals: Array<{
    trackUri: string;
    tagId: string;
  }>;
}

export type BatchTrackAlbumDetails = Partial<
  Pick<TrackData, "albumUri" | "albumName" | "albumImageUrl">
>;

export interface BatchTagUpdate {
  /** Automatic enrichment preserves Last Updated order and records which rules Undo pauses. */
  automaticRuleIds?: string[];
  /**
   * Tag origin: how these tags were added or removed (bulk tagging, first-run copies...). Only sent
   * to Community; never saved on the song. Automatic rules are always `rule`.
   */
  tagMethod?: TagMembershipMethod;
  trackUri: string;
  toAdd: TrackTag[];
  toRemove: TrackTag[];
  newRating?: number;
  newEnergy?: number;
  /** Album details for tracks that do not have them yet; existing values win. */
  albumDetails?: BatchTrackAlbumDetails;
  /** Known display details only fill missing values; existing metadata wins. */
  trackDetails?: Pick<TrackData, "name" | "artists">;
}

export interface LegacyTrackTag {
  categoryId: string;
  subcategoryId: string;
  tagId: string;
}

export interface LegacyTrackData
  extends Omit<TrackData, "tagIds"> {
  tags: LegacyTrackTag[];
}

export interface LegacyTagDataStructure {
  categories: TagCategory[];
  tracks: {
    [trackUri: string]: LegacyTrackData;
  };
}
