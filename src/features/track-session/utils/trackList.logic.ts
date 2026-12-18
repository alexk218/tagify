import { SORT_OPTIONS, SORT_ORDERS } from "@/constants/trackList";
import { TagTaxonomy } from "@/types/tagData";
import { parseLocalFileUri } from "@/utils/LocalFileParser";
import { normalizeCamelotKey, sortCamelotKeys } from "@/utils/camelotKey";
import { compileTagFilterFormula } from "@/utils/tagFilterGroups";
import { compactSongDetailFilters, filterReleaseYearOf, hasSongDetailFilters, matchesSongDetailFilters, songDurationMs } from "@/utils/songDetails";
import {
  buildDuplicateTagNameSet,
  buildResolvedTagLookup,
} from "@/utils/tagTaxonomy";
import {
  BuildSmartPlaylistCriteriaInputs,
  ResolvedTag,
  SmartPlaylistCriteria,
  TagDisplayInfo,
  TrackListEntry,
  TrackListFilterInputs,
  TrackListSortInputs,
  TrackListTrackData,
  TrackListTrackInfo,
} from "@/features/track-session/model/trackList.types";

export function buildTagDisplayLookup(
  taxonomy: TagTaxonomy,
  options: { disambiguate?: boolean } = {},
): Map<string, TagDisplayInfo> {
  const lookup = new Map<string, TagDisplayInfo>();
  const resolvedLookup = buildResolvedTagLookup(taxonomy);
  const duplicateNames = options.disambiguate
    ? buildDuplicateTagNameSet(taxonomy)
    : null;

  resolvedLookup.forEach((resolvedTag, tagId) => {
    const shouldDisambiguate =
      options.disambiguate &&
      duplicateNames?.has(resolvedTag.name.toLowerCase());

    lookup.set(tagId, {
      displayName: shouldDisambiguate
        ? `${resolvedTag.name} (${resolvedTag.subcategoryName} / ${resolvedTag.categoryName})`
        : resolvedTag.name,
      accentId: resolvedTag.tag.accentId ?? null,
    });
  });

  return lookup;
}

export function buildTagNameLookup(
  taxonomy: TagTaxonomy,
  options: { disambiguate?: boolean } = {},
): Map<string, string> {
  return new Map(
    Array.from(buildTagDisplayLookup(taxonomy, options)).map(([tagId, tagInfo]) => [
      tagId,
      tagInfo.displayName,
    ]),
  );
}

export function buildTagPositionLookup(
  taxonomy: TagTaxonomy,
): Map<string, string> {
  const lookup = new Map<string, string>();
  const resolvedLookup = buildResolvedTagLookup(taxonomy);

  resolvedLookup.forEach((resolvedTag, tagId) => {
    const positionKey = `${String(resolvedTag.categoryOrder).padStart(3, "0")}-${String(
      resolvedTag.subcategoryOrder,
    ).padStart(3, "0")}-${String(resolvedTag.tagOrder).padStart(3, "0")}`;
    lookup.set(tagId, positionKey);
  });

  return lookup;
}

// A song's info depends only on its URI and saved record, so an unchanged record keeps its
// info object from one edit to the next (and with it the lowercase text search uses).
const trackInfoByRecord = new WeakMap<TrackListTrackData, { uri: string; info: TrackListTrackInfo }>();
const searchTextByInfo = new WeakMap<TrackListTrackInfo, { name: string; artists: string }>();

function trackInfoFor(uri: string, trackData: TrackListTrackData | undefined): TrackListTrackInfo {
  if (uri.startsWith("spotify:local:")) {
    const parsedLocalFile = parseLocalFileUri(uri);
    return {
      name: parsedLocalFile.title,
      artists: parsedLocalFile.artist,
    };
  }

  if (trackData?.name && trackData?.artists) {
    return {
      name: trackData.name,
      artists: trackData.artists,
    };
  }

  return {
    name: "Unknown Track",
    artists: "Unknown Artist",
  };
}

export function buildTrackInfoMap(
  trackEntries: TrackListEntry[],
): Record<string, TrackListTrackInfo> {
  const infoMap: Record<string, TrackListTrackInfo> = {};

  trackEntries.forEach(([uri, trackData]) => {
    const remembered = typeof trackData === "object" && trackData !== null ? trackInfoByRecord.get(trackData) : undefined;
    if (remembered?.uri === uri) {
      infoMap[uri] = remembered.info;
      return;
    }
    const info = trackInfoFor(uri, trackData);
    if (typeof trackData === "object" && trackData !== null) trackInfoByRecord.set(trackData, { uri, info });
    infoMap[uri] = info;
  });

  return infoMap;
}

/** The song's name and artists in lowercase, worked out the first time a search needs them. */
function searchTextFor(info: TrackListTrackInfo) {
  let text = searchTextByInfo.get(info);
  if (!text) {
    text = { name: info.name.toLowerCase(), artists: info.artists.toLowerCase() };
    searchTextByInfo.set(info, text);
  }
  return text;
}

export function getResolvedTrackTags(
  trackData: TrackListTrackData,
  tagDisplayLookup: Map<string, TagDisplayInfo>,
): ResolvedTag[] {
  return (trackData.tagIds || [])
    .map((tagId): ResolvedTag | null => {
      const tagInfo = tagDisplayLookup.get(tagId);
      if (!tagInfo) {
        return null;
      }

      return {
        displayName: tagInfo.displayName,
        tagId,
        accentId: tagInfo.accentId,
      };
    })
    .filter((tag): tag is ResolvedTag => tag !== null);
}

export function sortResolvedTags(
  tags: ResolvedTag[],
  tagPositionLookup: Map<string, string>,
): ResolvedTag[] {
  return [...tags].sort((a, b) => {
    const posA = tagPositionLookup.get(a.tagId) || "999-999-999";
    const posB = tagPositionLookup.get(b.tagId) || "999-999-999";
    return posA.localeCompare(posB);
  });
}

export function sortTrackEntries(
  tracksToSort: TrackListEntry[],
  trackInfo: Record<string, TrackListTrackInfo>,
  sortInputs: TrackListSortInputs,
): TrackListEntry[] {
  return sortedTrackOrder(tracksToSort, trackInfo, sortInputs).map((index) => tracksToSort[index]);
}

/**
 * The positions of `tracksToSort` in the order sortTrackEntries lists them. Each song's sort
 * value is read once up front, and the positions are sorted with the same comparisons as
 * comparing the songs themselves, so the order is the same as sorting the songs.
 */
export function sortedTrackOrder(
  tracksToSort: TrackListEntry[],
  trackInfo: Record<string, TrackListTrackInfo>,
  { sortBy, sortOrder, communityPeople }: TrackListSortInputs,
): number[] {
  const values = (value: (entry: TrackListEntry) => number) => tracksToSort.map(value);
  let compare: (a: number, b: number) => number;
  switch (sortBy) {
    case SORT_OPTIONS.ALPHABETICAL: {
      const names = tracksToSort.map(([uri]) => { const info = trackInfo[uri]; return info ? info.name : null; });
      compare = (a, b) => {
        const nameA = names[a], nameB = names[b];
        if (nameA === null || nameB === null) return 0;
        return direction(nameA.localeCompare(nameB));
      };
      break;
    }
    case SORT_OPTIONS.DATE_CREATED: {
      const created = values(([, data]) => data.dateCreated || 0);
      compare = (a, b) => direction(created[a] - created[b]);
      break;
    }
    case SORT_OPTIONS.DATE_MODIFIED: {
      const modified = values(([, data]) => data.dateModified || 0);
      compare = (a, b) => direction(modified[a] - modified[b]);
      break;
    }
    case SORT_OPTIONS.RATING: {
      const ratings = values(([, data]) => data.rating);
      compare = (a, b) => direction(ratings[a] - ratings[b]);
      break;
    }
    case SORT_OPTIONS.ENERGY: {
      const energies = values(([, data]) => data.energy);
      compare = (a, b) => direction(energies[a] - energies[b]);
      break;
    }
    case SORT_OPTIONS.BPM: {
      const bpms = values(([, data]) => data.bpm || 0);
      compare = (a, b) => direction(bpms[a] - bpms[b]);
      break;
    }
    case SORT_OPTIONS.TAG_COUNT: {
      const tagCounts = values(([, data]) => getTrackTagIds(data).length);
      const modified = values(([, data]) => data.dateModified || 0);
      // Many songs share a count; those keep Last updated order (newest first) either way.
      compare = (a, b) => direction(tagCounts[a] - tagCounts[b]) || modified[b] - modified[a];
      break;
    }
    case SORT_OPTIONS.COMMUNITY_PEOPLE: {
      const people = values(([uri]) => communityPeople?.get(uri) ?? 0);
      const modified = values(([, data]) => data.dateModified || 0);
      // Ties (most songs, while Community is still answering) keep Last updated order.
      compare = (a, b) => direction(people[a] - people[b] || modified[a] - modified[b]);
      break;
    }
    default:
      compare = () => 0;
  }
  function direction(comparison: number) {
    return sortOrder === SORT_ORDERS.DESC ? -comparison : comparison;
  }
  return tracksToSort.map((_, index) => index).sort(compare);
}

/**
 * Songs listed under Tagged tracks: those with a rating, energy or tag. A
 * linked release keeps its saved link after its last annotation is cleared,
 * but it isn't tagged and stays out of the list.
 */
export function listedTaggedTrackEntries(trackEntries: TrackListEntry[]): TrackListEntry[] {
  return trackEntries.filter(([, trackData]) =>
    trackData.rating > 0 || trackData.energy > 0 || getTrackTagIds(trackData).length > 0);
}

function getTrackTagIds(trackData: TrackListTrackData): string[] {
  return trackData.tagIds || [];
}

export function filterTrackEntries(
  trackEntries: TrackListEntry[],
  trackInfo: Record<string, TrackListTrackInfo>,
  filters: TrackListFilterInputs,
  taxonomy: TagTaxonomy | null,
): TrackListEntry[] {
  return trackEntries.filter(trackEntryMatcher(trackInfo, filters, taxonomy));
}

/**
 * filterTrackEntries(sortTrackEntries(trackEntries, …), …), given the sorted order from
 * sortedTrackOrder, so a search or filter change doesn't sort again. Songs are checked in
 * their own order (much quicker than in sorted order) and then listed in sorted order.
 */
export function filterSortedTrackEntries(
  trackEntries: TrackListEntry[],
  sortedOrder: readonly number[],
  trackInfo: Record<string, TrackListTrackInfo>,
  filters: TrackListFilterInputs,
  taxonomy: TagTaxonomy | null,
): TrackListEntry[] {
  const matches = trackEntryMatcher(trackInfo, filters, taxonomy);
  const passed = new Uint8Array(trackEntries.length);
  trackEntries.forEach((entry, index) => { if (matches(entry)) passed[index] = 1; });
  const listed: TrackListEntry[] = [];
  for (const index of sortedOrder) if (passed[index]) listed.push(trackEntries[index]);
  return listed;
}

function trackEntryMatcher(
  trackInfo: Record<string, TrackListTrackInfo>,
  {
    includeTagClauses,
    clauseConnectors,
    ratingFilters,
    energyMinFilter,
    energyMaxFilter,
    bpmMinFilter,
    bpmMaxFilter,
    normalizedCamelotKeyFilters,
    searchTerm,
    ...songDetailFilters
  }: TrackListFilterInputs,
  taxonomy: TagTaxonomy | null,
): (entry: TrackListEntry) => boolean {
  const resolvedIncludeTagClauses = includeTagClauses ?? [];
  const resolvedClauseConnectors = clauseConnectors ?? [];
  const matchesTagFormula = compileTagFilterFormula({
    clauses: resolvedIncludeTagClauses,
    connectors: resolvedClauseConnectors,
  }, taxonomy);
  const searchFor = searchTerm.toLowerCase();
  const filtersCamelotKeys = normalizedCamelotKeyFilters.length > 0;
  const filtersSongDetails = hasSongDetailFilters(songDetailFilters);

  return ([uri, trackData]) => {
    const info = trackInfo[uri];
    const isLocalFile = uri.startsWith("spotify:local:");
    const hasMetadata = !!info;

    if (!isLocalFile && !hasMetadata) {
      return false;
    }

    const trackTagIds = getTrackTagIds(trackData);

    const matchesIncludeTags =
      resolvedIncludeTagClauses.length === 0 ||
      matchesTagFormula(trackTagIds);

    const matchesRating =
      ratingFilters.length === 0 ||
      (trackData.rating > 0 && ratingFilters.includes(trackData.rating));

    const matchesEnergyMin =
      energyMinFilter === null || trackData.energy >= energyMinFilter;
    const matchesEnergyMax =
      energyMaxFilter === null || trackData.energy <= energyMaxFilter;

    const matchesBpmMin =
      bpmMinFilter === null ||
      (trackData.bpm !== null && trackData.bpm >= bpmMinFilter);
    const matchesBpmMax =
      bpmMaxFilter === null ||
      (trackData.bpm !== null && trackData.bpm <= bpmMaxFilter);

    const normalizedTrackCamelotKey = filtersCamelotKeys ? normalizeCamelotKey(trackData.camelotKey) : null;
    const matchesCamelotKey =
      !filtersCamelotKeys ||
      (normalizedTrackCamelotKey !== null &&
        normalizedCamelotKeyFilters.includes(normalizedTrackCamelotKey));
    const matchesSongDetails = !filtersSongDetails || matchesSongDetailFilters(trackData, songDetailFilters);

    if (isLocalFile && !hasMetadata) {
      return (
        searchTerm === "" &&
        matchesIncludeTags &&
        matchesRating &&
        matchesEnergyMin &&
        matchesEnergyMax &&
        matchesBpmMin &&
        matchesBpmMax &&
        matchesCamelotKey &&
        matchesSongDetails
      );
    }

    const searchText = searchTerm === "" ? null : searchTextFor(info);
    const matchesSearch =
      searchText === null ||
      searchText.name.includes(searchFor) ||
      searchText.artists.includes(searchFor);

    return (
      matchesSearch &&
      matchesIncludeTags &&
      matchesRating &&
      matchesEnergyMin &&
      matchesEnergyMax &&
      matchesBpmMin &&
      matchesBpmMax &&
      matchesCamelotKey &&
      matchesSongDetails
    );
  };
}

export function collectTrackFilterData(
  trackEntries: TrackListEntry[],
  tagDisplayLookup: Map<string, TagDisplayInfo>,
): {
  allUniqueTagsMap: Map<string, TagDisplayInfo>;
  allRatings: Set<number>;
  allEnergyLevels: Set<number>;
  allBpmValues: Set<number>;
  allCamelotKeys: string[];
  hasSongLengths: boolean;
  allReleaseYears: Set<number>;
} {
  const allUniqueTags = new Map<string, TagDisplayInfo>();
  const ratings = new Set<number>();
  const energies = new Set<number>();
  const bpmValues = new Set<number>();
  const camelotKeys = new Set<string>();
  const releaseYears = new Set<number>();
  let hasSongLengths = false;

  trackEntries.forEach(([, track]) => {
    if (!hasSongLengths && songDurationMs(track.durationMs) !== null) hasSongLengths = true;
    const releaseYear = filterReleaseYearOf(track);
    if (releaseYear !== null) releaseYears.add(releaseYear);
    if (track.rating > 0) {
      ratings.add(track.rating);
    }
    if (track.energy > 0) {
      energies.add(track.energy);
    }
    if (track.bpm !== null && track.bpm > 0) {
      bpmValues.add(track.bpm);
    }

    const camelotKey = normalizeCamelotKey(track.camelotKey);
    if (camelotKey !== null) {
      camelotKeys.add(camelotKey);
    }

    (track.tagIds || []).forEach((tagId) => {
      allUniqueTags.set(tagId, tagDisplayLookup.get(tagId) || {
        displayName: tagId,
        accentId: null,
      });
    });
  });

  return {
    allUniqueTagsMap: allUniqueTags,
    allRatings: ratings,
    allEnergyLevels: energies,
    allBpmValues: bpmValues,
    allCamelotKeys: sortCamelotKeys(camelotKeys),
    hasSongLengths,
    allReleaseYears: releaseYears,
  };
}

export function hasIncompleteTags(trackData: TrackListTrackData): boolean {
  const missingRating = trackData.rating === 0 || trackData.rating === undefined;
  const missingEnergy = trackData.energy === 0 || trackData.energy === undefined;
  const missingTags = !trackData.tagIds || trackData.tagIds.length === 0;

  return missingRating || missingEnergy || missingTags;
}

export function buildSmartPlaylistCriteria({
  playlistId,
  playlistName,
  trackUris,
  includeTagClauses,
  clauseConnectors,
  ratingFilters,
  energyMinFilter,
  energyMaxFilter,
  bpmMinFilter,
  bpmMaxFilter,
  normalizedCamelotKeyFilters,
  ...songDetailFilters
}: BuildSmartPlaylistCriteriaInputs): SmartPlaylistCriteria {
  return {
    playlistId,
    playlistName,
    criteria: {
      includeTagClauses,
      clauseConnectors,
      ratingFilters,
      energyMinFilter,
      energyMaxFilter,
      bpmMinFilter,
      bpmMaxFilter,
      camelotKeyFilters: normalizedCamelotKeyFilters,
      ...compactSongDetailFilters(songDetailFilters),
    },
    isActive: true,
    createdAt: Date.now(),
    lastSyncAt: Date.now(),
    smartPlaylistTrackUris: trackUris,
  };
}
