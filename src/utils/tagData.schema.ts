import { detachInconsistentRecordingGroups, normalizeRecordingIdentity } from "@/utils/recordingReuse";
import { defaultTagData, KNOWN_STARTER_TAXONOMIES } from "@/constants/defaultTagData";
import { withoutUntouchedTastePacks } from "@/utils/tastePackTaxonomy";
import { normalizeReleaseDate, normalizeSongDetailFilters, SONG_DETAIL_FILTER_FIELDS, songDurationMs } from "@/utils/songDetails";
import type {
  LegacyTagDataStructure,
  LegacyTrackData,
  LegacyTrackTag,
  ArtistData,
  PlaylistData,
  TagDataStructure,
  TrackData,
} from "@/types/tagData";
import type { SmartPlaylistCriteria } from "@/types/smartPlaylist.types";
import {
  buildTaxonomyFromCategoryTree,
  createLegacyTagIdentityId,
  migrateLegacyFilterTagId,
  normalizeTaxonomyTree,
  normalizeTaxonomyCustomAccents,
  TAG_DATA_SCHEMA_VERSION,
} from "@/utils/tagTaxonomy";
import {
  buildTagFilterFormulaFromIncludeTagGroups,
  buildTagFilterFormulaFromLegacyFilters,
  normalizeTagFilterFormula,
  TAG_FILTER_OPERATORS,
} from "@/utils/tagFilterGroups";
import { normalizeTagAccentId } from "./tagAccent";
import { normalizeColorLibrary } from "./tagColorThemes";

interface LegacySmartPlaylistTagFilter {
  categoryId: string;
  subcategoryId: string;
  tagId: string;
}

function cloneDefaultTagData(): TagDataStructure {
  return JSON.parse(JSON.stringify(defaultTagData)) as TagDataStructure;
}

function dedupeTagIds(tagIds: string[]): string[] {
  return Array.from(new Set(tagIds.filter((tagId) => typeof tagId === "string" && tagId.length > 0)));
}

function isLegacyTrackTag(value: unknown): value is LegacyTrackTag {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as LegacyTrackTag).categoryId === "string" &&
    typeof (value as LegacyTrackTag).subcategoryId === "string" &&
    typeof (value as LegacyTrackTag).tagId === "string"
  );
}

function normalizeLegacyTrackTags(trackData: Partial<LegacyTrackData>): string[] {
  if (!Array.isArray(trackData.tags)) {
    return [];
  }

  return dedupeTagIds(
    trackData.tags.filter(isLegacyTrackTag).map((tag) =>
      createLegacyTagIdentityId(tag.categoryId, tag.subcategoryId, tag.tagId),
    ),
  );
}

/**
 * Fields Tagify understands for each saved record. The normalizers below
 * validate these; any other field (written by a newer Tagify, for example)
 * is kept as it is so saving, backing up, or importing a record never
 * drops information this version doesn't know about. Older field names
 * replaced by a known field are listed so they are not kept.
 */
const TRACK_FIELDS = [
  "uri", "tags", "recordingIdentity", "recordingGroupId", "recordingGroupConfirmed", "recordingReuseDisabled", "recordingNotSameAs", "recordingCopySource", "rating", "energy", "bpm",
  "camelotKey", "memberAudio", "tagIds", "dateCreated", "dateModified", "name", "artists", "albumName", "albumUri",
  "albumImageUrl", "backfillAttempts", "audioFeaturesBackfillRevision", "albumBackfillAttempts",
  "durationMs", "releaseDate", "originalReleaseDate", "songDetailsAttempts", "songDetailsCheckedAt",
] as const;
const PLAYLIST_FIELDS = [
  "uri", "rating", "energy", "tagIds", "dateCreated", "dateModified", "name", "ownerName", "imageUrl",
  "description", "trackCount", "snapshotId", "backfillAttempts",
] as const;
const ARTIST_FIELDS = [
  "uri", "rating", "energy", "tagIds", "dateCreated", "dateModified", "name", "imageUrl", "followerCount", "genres",
  "backfillAttempts",
] as const;
const SMART_PLAYLIST_FIELDS = [
  "id", "playlistId", "playlistName", "description", "isActive", "createdAt", "updatedAt", "lastSyncAt",
  "pendingTagChoices", "smartPlaylistTrackUris", "source", "criteria",
] as const;
const SMART_PLAYLIST_SOURCE_FIELDS = ["recipeId", "revision", "authorId"] as const;
const SMART_PLAYLIST_CRITERIA_FIELDS = [
  "includeTagClauses", "clauseConnectors", "includeTagGroups", "activeTagFilters", "excludedTagFilters",
  "isOrFilterMode", "ratingFilters", "energyMinFilter", "energyMaxFilter", "bpmMinFilter", "bpmMaxFilter",
  "camelotKeyFilters", "camelotMinFilter", "camelotMaxFilter", ...SONG_DETAIL_FILTER_FIELDS,
] as const;

function unknownFields(value: unknown, knownFields: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([field, fieldValue]) =>
    !knownFields.includes(field) && fieldValue !== undefined));
}

function normalizeMemberAudio(value: unknown): TrackData["memberAudio"] | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const candidate = value as { bpm?: unknown; camelotKey?: unknown };
  const bpm = typeof candidate.bpm === "number" && Number.isFinite(candidate.bpm) ? candidate.bpm : undefined;
  const camelotKey = typeof candidate.camelotKey === "string" && candidate.camelotKey ? candidate.camelotKey : undefined;
  if (bpm === undefined && camelotKey === undefined) return;
  return { ...(bpm !== undefined ? { bpm } : {}), ...(camelotKey !== undefined ? { camelotKey } : {}) };
}

function normalizeNotSameAs(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return;
  const uris = [...new Set(value.filter((uri): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]{22}$/.test(uri)))];
  return uris.length ? uris : undefined;
}

function normalizeTrackData(trackData: unknown): TrackData {
  const candidate = (trackData || {}) as Partial<TrackData & LegacyTrackData>;

  const nextTagIds = Array.isArray(candidate.tagIds)
    ? dedupeTagIds(candidate.tagIds)
    : normalizeLegacyTrackTags(candidate);

  return {
    ...unknownFields(trackData, TRACK_FIELDS),
    ...(normalizeRecordingIdentity(candidate.recordingIdentity) ? { recordingIdentity: normalizeRecordingIdentity(candidate.recordingIdentity) } : {}),
    ...(normalizeRecordingIdentity(candidate.recordingIdentity) && typeof candidate.recordingGroupId === "string" && candidate.recordingGroupId && !candidate.recordingReuseDisabled ? { recordingGroupId: candidate.recordingGroupId } : {}),
    ...(candidate.recordingGroupConfirmed === true && normalizeRecordingIdentity(candidate.recordingIdentity) && typeof candidate.recordingGroupId === "string" && candidate.recordingGroupId && !candidate.recordingReuseDisabled ? { recordingGroupConfirmed: true } : {}),
    ...(candidate.recordingReuseDisabled === true ? { recordingReuseDisabled: true } : {}),
    ...(normalizeNotSameAs(candidate.recordingNotSameAs) ? { recordingNotSameAs: normalizeNotSameAs(candidate.recordingNotSameAs) } : {}),
    ...(candidate.recordingCopySource === "linked" || candidate.recordingCopySource === "tagged" ? { recordingCopySource: candidate.recordingCopySource } : {}),
    rating: typeof candidate.rating === "number" ? candidate.rating : 0,
    energy: typeof candidate.energy === "number" ? candidate.energy : 0,
    bpm:
      typeof candidate.bpm === "number" || candidate.bpm === null
        ? candidate.bpm
        : null,
    ...(typeof candidate.camelotKey === "string" || candidate.camelotKey === null
      ? { camelotKey: candidate.camelotKey }
      : {}),
    ...(normalizeMemberAudio(candidate.memberAudio) ? { memberAudio: normalizeMemberAudio(candidate.memberAudio) } : {}),
    tagIds: nextTagIds,
    ...(typeof candidate.dateCreated === "number"
      ? { dateCreated: candidate.dateCreated }
      : {}),
    ...(typeof candidate.dateModified === "number"
      ? { dateModified: candidate.dateModified }
      : {}),
    ...(typeof candidate.name === "string" ? { name: candidate.name } : {}),
    ...(typeof candidate.artists === "string"
      ? { artists: candidate.artists }
      : {}),
    ...(typeof candidate.albumName === "string"
      ? { albumName: candidate.albumName }
      : {}),
    ...(typeof candidate.albumUri === "string" || candidate.albumUri === null
      ? { albumUri: candidate.albumUri }
      : {}),
    ...(typeof candidate.albumImageUrl === "string" ||
    candidate.albumImageUrl === null
      ? { albumImageUrl: candidate.albumImageUrl }
      : {}),
    ...(typeof candidate.backfillAttempts === "number"
      ? { backfillAttempts: candidate.backfillAttempts }
      : {}),
    ...(typeof candidate.audioFeaturesBackfillRevision === "string"
      ? { audioFeaturesBackfillRevision: candidate.audioFeaturesBackfillRevision }
      : {}),
    ...(typeof candidate.albumBackfillAttempts === "number"
      ? { albumBackfillAttempts: candidate.albumBackfillAttempts }
      : {}),
    ...(songDurationMs(candidate.durationMs) !== null ? { durationMs: candidate.durationMs } : {}),
    ...(normalizeReleaseDate(candidate.releaseDate) ? { releaseDate: candidate.releaseDate } : {}),
    ...(normalizeReleaseDate(candidate.originalReleaseDate) ? { originalReleaseDate: candidate.originalReleaseDate } : {}),
    ...(typeof candidate.songDetailsAttempts === "number" && Number.isInteger(candidate.songDetailsAttempts) && candidate.songDetailsAttempts > 0
      ? { songDetailsAttempts: candidate.songDetailsAttempts }
      : {}),
    ...(typeof candidate.songDetailsCheckedAt === "number" && Number.isSafeInteger(candidate.songDetailsCheckedAt) && candidate.songDetailsCheckedAt > 0
      ? { songDetailsCheckedAt: candidate.songDetailsCheckedAt }
      : {}),
  };
}

function normalizePlaylistData(playlistData: unknown): PlaylistData {
  const candidate = (playlistData || {}) as Partial<PlaylistData>;

  return {
    ...unknownFields(playlistData, PLAYLIST_FIELDS),
    rating: typeof candidate.rating === "number" ? candidate.rating : 0,
    energy: typeof candidate.energy === "number" ? candidate.energy : 0,
    tagIds: Array.isArray(candidate.tagIds)
      ? dedupeTagIds(candidate.tagIds)
      : [],
    ...(typeof candidate.dateCreated === "number"
      ? { dateCreated: candidate.dateCreated }
      : {}),
    ...(typeof candidate.dateModified === "number"
      ? { dateModified: candidate.dateModified }
      : {}),
    ...(typeof candidate.name === "string" ? { name: candidate.name } : {}),
    ...(candidate.ownerName !== undefined
      ? { ownerName: candidate.ownerName ?? null }
      : {}),
    ...(candidate.imageUrl !== undefined
      ? { imageUrl: candidate.imageUrl ?? null }
      : {}),
    ...(candidate.description !== undefined
      ? { description: candidate.description ?? null }
      : {}),
    ...(typeof candidate.trackCount === "number" || candidate.trackCount === null
      ? { trackCount: candidate.trackCount }
      : {}),
    ...(candidate.snapshotId !== undefined
      ? { snapshotId: candidate.snapshotId ?? null }
      : {}),
    ...(typeof candidate.backfillAttempts === "number"
      ? { backfillAttempts: candidate.backfillAttempts }
      : {}),
  };
}

function normalizeArtistData(artistData: unknown): ArtistData {
  const candidate = (artistData || {}) as Partial<ArtistData>;

  return {
    ...unknownFields(artistData, ARTIST_FIELDS),
    rating: typeof candidate.rating === "number" ? candidate.rating : 0,
    energy: typeof candidate.energy === "number" ? candidate.energy : 0,
    tagIds: Array.isArray(candidate.tagIds)
      ? dedupeTagIds(candidate.tagIds)
      : [],
    ...(typeof candidate.dateCreated === "number"
      ? { dateCreated: candidate.dateCreated }
      : {}),
    ...(typeof candidate.dateModified === "number"
      ? { dateModified: candidate.dateModified }
      : {}),
    ...(typeof candidate.name === "string" ? { name: candidate.name } : {}),
    ...(candidate.imageUrl !== undefined
      ? { imageUrl: candidate.imageUrl ?? null }
      : {}),
    ...(typeof candidate.followerCount === "number" ||
    candidate.followerCount === null
      ? { followerCount: candidate.followerCount }
      : {}),
    ...(Array.isArray(candidate.genres)
      ? { genres: candidate.genres.filter((genre): genre is string => typeof genre === "string") }
      : {}),
    ...(typeof candidate.backfillAttempts === "number"
      ? { backfillAttempts: candidate.backfillAttempts }
      : {}),
  };
}

function normalizeTaxonomy(
  taxonomy: TagDataStructure["taxonomy"],
): TagDataStructure["taxonomy"] {
  const customAccentsById = normalizeTaxonomyCustomAccents(taxonomy);
  const colorLibrary = normalizeColorLibrary({ ...taxonomy, customAccentsById });
  const normalizedTree = normalizeTaxonomyTree({ ...taxonomy, tagsById: colorLibrary.tagsById });

  return {
    ...normalizedTree,
    ...colorLibrary,
    tagsById: Object.fromEntries(
      Object.entries(colorLibrary.tagsById || {}).map(([tagId, tag]) => [
        tagId,
        {
          ...tag,
          accentId: normalizeTagAccentId(tag?.accentId, colorLibrary.customAccentsById),
        },
      ]),
    ),
  };
}

let normalizedStarterTaxonomies: Set<string> | null = null;

/**
 * Whether a taxonomy holds anything beyond Tagify's starting tags. A library that still has the
 * starter tags of an earlier Tagify version, untouched, holds nothing of its own either, and
 * neither do taste packs left as they were added.
 */
export function hasCustomTaxonomy(taxonomy: TagDataStructure["taxonomy"] | null | undefined): boolean {
  if (!taxonomy || !Array.isArray(taxonomy.categoryOrder) || taxonomy.categoryOrder.length === 0) return false;
  const ownTags = withoutUntouchedTastePacks(taxonomy);
  if (ownTags.categoryOrder.length === 0) return false;
  normalizedStarterTaxonomies ??= new Set(
    KNOWN_STARTER_TAXONOMIES.map((starter: TagDataStructure["taxonomy"]) => JSON.stringify(normalizeTaxonomy(starter))),
  );
  // When a tag was created is device-only detail, not a change to the starter tags.
  const withoutCreationTimes = {
    ...ownTags,
    tagsById: Object.fromEntries(Object.entries(ownTags.tagsById || {}).map(([id, { createdAt: _createdAt, ...tag }]) => [id, tag])),
  };
  return !normalizedStarterTaxonomies.has(JSON.stringify(normalizeTaxonomy(withoutCreationTimes)));
}

/** Whether a library holds anything the user made: saved records, Smart Playlists, or their own tags. */
export function hasUserLibraryContent(data: TagDataStructure): boolean {
  return Object.keys(data.tracks).length > 0 ||
    Object.keys(data.playlists || {}).length > 0 ||
    Object.keys(data.artists || {}).length > 0 ||
    (data.smartPlaylists?.length ?? 0) > 0 ||
    hasCustomTaxonomy(data.taxonomy);
}

function isLegacyTagDataStructure(value: unknown): value is LegacyTagDataStructure {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as LegacyTagDataStructure).categories) &&
    typeof (value as LegacyTagDataStructure).tracks === "object" &&
    (value as LegacyTagDataStructure).tracks !== null
  );
}

function isCurrentTagDataStructure(value: unknown): value is TagDataStructure {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as TagDataStructure).schemaVersion === "number" &&
    typeof (value as TagDataStructure).taxonomy === "object" &&
    (value as TagDataStructure).taxonomy !== null &&
    typeof (value as TagDataStructure).tracks === "object" &&
    (value as TagDataStructure).tracks !== null
  );
}

export function isSupportedTagDataBackup(
  value: unknown,
): value is TagDataStructure | LegacyTagDataStructure {
  return isCurrentTagDataStructure(value) || isLegacyTagDataStructure(value);
}

export function normalizeTagDataStructure(value: unknown): TagDataStructure {
  if (isCurrentTagDataStructure(value)) {
    const candidate = value as TagDataStructure;
    const nextTracks = Object.fromEntries(
      Object.entries(candidate.tracks).map(([trackUri, trackData]) => [
        trackUri,
        normalizeTrackData(trackData),
      ]),
    );
    const nextPlaylists = Object.fromEntries(
      Object.entries(candidate.playlists || {}).map(([playlistUri, playlistData]) => [
        playlistUri,
        normalizePlaylistData(playlistData),
      ]),
    );
    const nextArtists = Object.fromEntries(
      Object.entries(candidate.artists || {}).map(([artistUri, artistData]) => [
        artistUri,
        normalizeArtistData(artistData),
      ]),
    );

    const taxonomy = normalizeTaxonomy(candidate.taxonomy);
    return {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy,
      tracks: detachInconsistentRecordingGroups(nextTracks, new Set(Object.keys(taxonomy.tagsById))),
      playlists: nextPlaylists,
      artists: nextArtists,
      smartPlaylists: normalizeSmartPlaylistCriteriaList(
        (candidate as TagDataStructure).smartPlaylists,
      ),
    };
  }

  if (isLegacyTagDataStructure(value)) {
    const candidate = value as LegacyTagDataStructure;
    return {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: buildTaxonomyFromCategoryTree(candidate.categories),
      tracks: detachInconsistentRecordingGroups(Object.fromEntries(
        Object.entries(candidate.tracks).map(([trackUri, trackData]) => [
          trackUri,
          normalizeTrackData(trackData),
        ]),
      )),
      playlists: {},
      artists: {},
      smartPlaylists: [],
    };
  }

  return cloneDefaultTagData();
}

function normalizeStoredTagFilterIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return dedupeTagIds(
    value
      .filter((tagId): tagId is string => typeof tagId === "string")
      .map((tagId) => migrateLegacyFilterTagId(tagId)),
  );
}

export function normalizeFilterState(value: unknown): {
  includeTagClauses: {
    tagIds: string[];
    excludedTagIds: string[];
    operator: "AND" | "OR";
  }[];
  clauseConnectors: ("AND" | "OR")[];
} {
  const candidate = (value || {}) as {
    includeTagClauses?: unknown;
    clauseConnectors?: unknown;
    includeTagGroups?: unknown;
    activeTagFilters?: unknown;
    excludedTagFilters?: unknown;
    isOrFilterMode?: unknown;
  };

  const normalizedExcludedTagFilters = normalizeStoredTagFilterIds(
    candidate.excludedTagFilters,
  );
  const normalizedFormula = Array.isArray(candidate.includeTagClauses)
    ? normalizeTagFilterFormula({
        clauses: candidate.includeTagClauses.map((clause) => ({
          tagIds: normalizeStoredTagFilterIds(
            (clause as { tagIds?: unknown })?.tagIds,
          ),
          excludedTagIds: normalizeStoredTagFilterIds(
            (clause as { excludedTagIds?: unknown })?.excludedTagIds,
          ),
          operator:
            (clause as { operator?: unknown })?.operator === TAG_FILTER_OPERATORS.AND
              ? TAG_FILTER_OPERATORS.AND
              : TAG_FILTER_OPERATORS.OR,
        })),
        connectors: Array.isArray(candidate.clauseConnectors)
          ? candidate.clauseConnectors
          : [],
        })
      : Array.isArray(candidate.includeTagGroups)
      ? buildTagFilterFormulaFromIncludeTagGroups(
          candidate.includeTagGroups.map((group) =>
            normalizeStoredTagFilterIds(group),
          ),
          normalizedExcludedTagFilters,
        )
      : buildTagFilterFormulaFromLegacyFilters(
          normalizeStoredTagFilterIds(candidate.activeTagFilters),
          candidate.isOrFilterMode === true,
          normalizedExcludedTagFilters,
        );

  return {
    includeTagClauses: normalizedFormula.clauses,
    clauseConnectors: normalizedFormula.connectors,
  };
}

function isLegacySmartPlaylistTagFilter(value: unknown): value is LegacySmartPlaylistTagFilter {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as LegacySmartPlaylistTagFilter).categoryId === "string" &&
    typeof (value as LegacySmartPlaylistTagFilter).subcategoryId === "string" &&
    typeof (value as LegacySmartPlaylistTagFilter).tagId === "string"
  );
}

function normalizeSmartPlaylistTagFilters(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return dedupeTagIds(
    value.flatMap((filter) => {
      if (typeof filter === "string") {
        return [migrateLegacyFilterTagId(filter)];
      }

      if (isLegacySmartPlaylistTagFilter(filter)) {
        return [
          createLegacyTagIdentityId(
            filter.categoryId,
            filter.subcategoryId,
            filter.tagId,
          ),
        ];
      }

      return [];
    }),
  );
}

export function normalizeSmartPlaylistCriteriaList(value: unknown): SmartPlaylistCriteria[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((playlist) => {
    if (typeof playlist !== "object" || playlist === null) {
      return [];
    }

    const candidate = playlist as Partial<SmartPlaylistCriteria> & {
      criteria?: {
        includeTagClauses?: unknown;
        clauseConnectors?: unknown;
        includeTagGroups?: unknown;
        activeTagFilters?: unknown;
        excludedTagFilters?: unknown;
        ratingFilters?: unknown;
        energyMinFilter?: unknown;
        energyMaxFilter?: unknown;
        bpmMinFilter?: unknown;
        bpmMaxFilter?: unknown;
        camelotKeyFilters?: unknown;
        camelotMinFilter?: unknown;
        camelotMaxFilter?: unknown;
        isOrFilterMode?: unknown;
      };
    };

    if (
      typeof candidate.playlistId !== "string" ||
      typeof candidate.playlistName !== "string" ||
      typeof candidate.isActive !== "boolean" ||
      !candidate.criteria
    ) {
      return [];
    }

    return [
      {
        ...unknownFields(playlist, SMART_PLAYLIST_FIELDS),
        id:
          typeof candidate.id === "string" && candidate.id.trim()
            ? candidate.id
            : `smart-playlist:${candidate.playlistId || candidate.playlistName}:${
                typeof candidate.createdAt === "number" ? candidate.createdAt : 0
              }`,
        playlistId: candidate.playlistId,
        playlistName: candidate.playlistName,
        ...(typeof candidate.description === "string"
          ? { description: candidate.description }
          : {}),
        isActive: candidate.isActive,
        createdAt:
          typeof candidate.createdAt === "number" ? candidate.createdAt : Date.now(),
        updatedAt:
          typeof candidate.updatedAt === "number"
            ? candidate.updatedAt
            : typeof candidate.createdAt === "number"
              ? candidate.createdAt
              : Date.now(),
        lastSyncAt:
          typeof candidate.lastSyncAt === "number" ? candidate.lastSyncAt : 0,
        ...(Array.isArray(candidate.pendingTagChoices) ? {
          pendingTagChoices: [...new Set(candidate.pendingTagChoices.filter((uri): uri is string => typeof uri === "string"))],
        } : {}),
        smartPlaylistTrackUris: Array.isArray(candidate.smartPlaylistTrackUris)
          ? candidate.smartPlaylistTrackUris.filter(
              (trackUri): trackUri is string => typeof trackUri === "string",
            )
          : [],
        ...(candidate.source &&
        typeof candidate.source === "object" &&
        typeof candidate.source.recipeId === "string" &&
        typeof candidate.source.revision === "number"
          ? {
              source: {
                ...unknownFields(candidate.source, SMART_PLAYLIST_SOURCE_FIELDS),
                recipeId: candidate.source.recipeId,
                revision: candidate.source.revision,
                ...(typeof candidate.source.authorId === "string"
                  ? { authorId: candidate.source.authorId }
                  : {}),
              },
            }
          : {}),
        criteria: {
          ...unknownFields(candidate.criteria, SMART_PLAYLIST_CRITERIA_FIELDS),
          ...(() => {
            const normalizedFormula = Array.isArray(candidate.criteria.includeTagClauses)
              ? normalizeTagFilterFormula({
                  clauses: candidate.criteria.includeTagClauses.map((clause) => ({
                    tagIds: normalizeSmartPlaylistTagFilters(
                      (clause as { tagIds?: unknown })?.tagIds,
                    ),
                    excludedTagIds: normalizeSmartPlaylistTagFilters(
                      (clause as { excludedTagIds?: unknown })?.excludedTagIds,
                    ),
                    operator:
                      (clause as { operator?: unknown })?.operator ===
                      TAG_FILTER_OPERATORS.AND
                        ? TAG_FILTER_OPERATORS.AND
                        : TAG_FILTER_OPERATORS.OR,
                  })),
                  connectors: Array.isArray(candidate.criteria.clauseConnectors)
                    ? candidate.criteria.clauseConnectors
                    : [],
                })
              : Array.isArray(candidate.criteria.includeTagGroups)
                ? buildTagFilterFormulaFromIncludeTagGroups(
                    candidate.criteria.includeTagGroups.map((group) =>
                      normalizeSmartPlaylistTagFilters(group),
                    ),
                    normalizeSmartPlaylistTagFilters(
                      candidate.criteria.excludedTagFilters,
                    ),
                  )
                : buildTagFilterFormulaFromLegacyFilters(
                    normalizeSmartPlaylistTagFilters(candidate.criteria.activeTagFilters),
                    candidate.criteria.isOrFilterMode === true,
                    normalizeSmartPlaylistTagFilters(
                      candidate.criteria.excludedTagFilters,
                    ),
                  );

            return {
              includeTagClauses: normalizedFormula.clauses,
              clauseConnectors: normalizedFormula.connectors,
            };
          })(),
          ratingFilters: Array.isArray(candidate.criteria.ratingFilters)
            ? candidate.criteria.ratingFilters.filter(
                (rating): rating is number => typeof rating === "number",
              )
            : [],
          energyMinFilter:
            typeof candidate.criteria.energyMinFilter === "number" ||
            candidate.criteria.energyMinFilter === null
              ? candidate.criteria.energyMinFilter
              : null,
          energyMaxFilter:
            typeof candidate.criteria.energyMaxFilter === "number" ||
            candidate.criteria.energyMaxFilter === null
              ? candidate.criteria.energyMaxFilter
              : null,
          bpmMinFilter:
            typeof candidate.criteria.bpmMinFilter === "number" ||
            candidate.criteria.bpmMinFilter === null
              ? candidate.criteria.bpmMinFilter
              : null,
          bpmMaxFilter:
            typeof candidate.criteria.bpmMaxFilter === "number" ||
            candidate.criteria.bpmMaxFilter === null
              ? candidate.criteria.bpmMaxFilter
              : null,
          camelotKeyFilters: Array.isArray(candidate.criteria.camelotKeyFilters)
            ? candidate.criteria.camelotKeyFilters.filter(
                (key): key is string => typeof key === "string",
              )
            : [],
          camelotMinFilter:
            typeof candidate.criteria.camelotMinFilter === "string" ||
            candidate.criteria.camelotMinFilter === null
              ? candidate.criteria.camelotMinFilter
              : null,
          camelotMaxFilter:
            typeof candidate.criteria.camelotMaxFilter === "string" ||
            candidate.criteria.camelotMaxFilter === null
              ? candidate.criteria.camelotMaxFilter
              : null,
          ...normalizeSongDetailFilters(candidate.criteria),
        },
      },
    ];
  });
}
