// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { SORT_OPTIONS, SORT_ORDERS } from "@/constants/trackList";
import type { TagTaxonomy } from "@/types/tagData";
import { parseLocalFileUri } from "@/utils/LocalFileParser";
import { normalizeCamelotKey } from "@/utils/camelotKey";
import { matchesSongDetailFilters } from "@/utils/songDetails";
import { compileTagFilterFormula } from "@/utils/tagFilterGroups";
import { collapseRecordingEntries } from "@/features/recording-reuse/utils/recordingLibrary";
import { buildTrackInfoMap, filterSortedTrackEntries, filterTrackEntries, sortedTrackOrder, sortTrackEntries } from "@/features/track-session/utils/trackList.logic";
import type { TrackListEntry, TrackListFilterInputs, TrackListSortInputs, TrackListTrackInfo } from "@/features/track-session/model/trackList.types";

afterEach(() => { vi.restoreAllMocks(); });

// The functions as they were before this change, to compare against.
function previousBuildTrackInfoMap(trackEntries: TrackListEntry[]): Record<string, TrackListTrackInfo> {
  const infoMap: Record<string, TrackListTrackInfo> = {};
  trackEntries.forEach(([uri, trackData]) => {
    if (uri.startsWith("spotify:local:")) { const parsed = parseLocalFileUri(uri); infoMap[uri] = { name: parsed.title, artists: parsed.artist }; return; }
    if (trackData?.name && trackData?.artists) { infoMap[uri] = { name: trackData.name, artists: trackData.artists }; return; }
    infoMap[uri] = { name: "Unknown Track", artists: "Unknown Artist" };
  });
  return infoMap;
}
function previousSort(tracksToSort: TrackListEntry[], trackInfo: Record<string, TrackListTrackInfo>, { sortBy, sortOrder, communityPeople }: TrackListSortInputs) {
  return [...tracksToSort].sort((a, b) => {
    const [uriA, dataA] = a; const [uriB, dataB] = b;
    const infoA = trackInfo[uriA]; const infoB = trackInfo[uriB];
    let comparison = 0;
    switch (sortBy) {
      case SORT_OPTIONS.ALPHABETICAL: if (!infoA || !infoB) return 0; comparison = infoA.name.localeCompare(infoB.name); break;
      case SORT_OPTIONS.DATE_CREATED: comparison = (dataA.dateCreated || 0) - (dataB.dateCreated || 0); break;
      case SORT_OPTIONS.DATE_MODIFIED: comparison = (dataA.dateModified || 0) - (dataB.dateModified || 0); break;
      case SORT_OPTIONS.RATING: comparison = dataA.rating - dataB.rating; break;
      case SORT_OPTIONS.ENERGY: comparison = dataA.energy - dataB.energy; break;
      case SORT_OPTIONS.BPM: comparison = (dataA.bpm || 0) - (dataB.bpm || 0); break;
      case SORT_OPTIONS.COMMUNITY_PEOPLE: comparison = (communityPeople?.get(uriA) ?? 0) - (communityPeople?.get(uriB) ?? 0) || (dataA.dateModified || 0) - (dataB.dateModified || 0); break;
      case SORT_OPTIONS.TAG_COUNT: {
        const byCount = (dataA.tagIds || []).length - (dataB.tagIds || []).length;
        return (sortOrder === SORT_ORDERS.DESC ? -byCount : byCount) || (dataB.dateModified || 0) - (dataA.dateModified || 0);
      }
      default: return 0;
    }
    return sortOrder === SORT_ORDERS.DESC ? -comparison : comparison;
  });
}
function previousFilter(trackEntries: TrackListEntry[], trackInfo: Record<string, TrackListTrackInfo>, { includeTagClauses, clauseConnectors, ratingFilters, energyMinFilter, energyMaxFilter, bpmMinFilter, bpmMaxFilter, normalizedCamelotKeyFilters, searchTerm, ...songDetailFilters }: TrackListFilterInputs, taxonomy: TagTaxonomy | null) {
  const matchesTagFormula = compileTagFilterFormula({ clauses: includeTagClauses ?? [], connectors: clauseConnectors ?? [] }, taxonomy);
  return trackEntries.filter(([uri, trackData]) => {
    const info = trackInfo[uri];
    const isLocalFile = uri.startsWith("spotify:local:");
    if (!isLocalFile && !info) return false;
    const matchesRest = ((includeTagClauses ?? []).length === 0 || matchesTagFormula(trackData.tagIds || [])) &&
      (ratingFilters.length === 0 || (trackData.rating > 0 && ratingFilters.includes(trackData.rating))) &&
      (energyMinFilter === null || trackData.energy >= energyMinFilter) && (energyMaxFilter === null || trackData.energy <= energyMaxFilter) &&
      (bpmMinFilter === null || (trackData.bpm !== null && trackData.bpm >= bpmMinFilter)) && (bpmMaxFilter === null || (trackData.bpm !== null && trackData.bpm <= bpmMaxFilter)) &&
      (normalizedCamelotKeyFilters.length === 0 || (normalizeCamelotKey(trackData.camelotKey) !== null && normalizedCamelotKeyFilters.includes(normalizeCamelotKey(trackData.camelotKey)!))) &&
      matchesSongDetailFilters(trackData, songDetailFilters);
    if (isLocalFile && !info) return searchTerm === "" && matchesRest;
    return (searchTerm === "" || info.name.toLowerCase().includes(searchTerm.toLowerCase()) || info.artists.toLowerCase().includes(searchTerm.toLowerCase())) && matchesRest;
  });
}

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const NAMES = ["Alpha", "alpha", "Álpha", "ALPHA", "Beta 10", "Beta 9", "beta", "Ça va", "Zebra", "zébra", "Éclair", "eclair", "10 Songs", "9 Songs", "", "İstanbul", "straße", "Strasse", "ﬁne", "Ω mega"];
const ARTISTS = ["DJ Lo", "Lola", "Mötley", "MOTLEY", "Ana & Bo", "Unknown"];
const KEYS = [null, "8A", "8 a", "12B", "1A", "bogus"];
function library(seed: number, size: number) {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const entries: TrackListEntry[] = [];
  for (let index = 0; index < size; index += 1) {
    const local = next() < 0.1;
    const uri = local ? `spotify:local:${encodeURIComponent(pick(ARTISTS))}:Album:${encodeURIComponent(pick(NAMES))}:${index}` : `spotify:track:${index.toString(36).padStart(22, "x")}`;
    entries.push([uri, {
      rating: Math.floor(next() * 6), energy: Math.floor(next() * 11), bpm: next() < 0.3 ? null : 80 + Math.floor(next() * 4) * 10,
      camelotKey: pick(KEYS), tagIds: next() < 0.5 ? ["t1"] : next() < 0.5 ? ["t2", "t1"] : [],
      dateCreated: next() < 0.1 ? undefined : Math.floor(next() * 20), dateModified: next() < 0.1 ? undefined : Math.floor(next() * 20),
      ...(next() < 0.9 ? { name: pick(NAMES), artists: pick(ARTISTS) } : {}),
      durationMs: next() < 0.5 ? 120_000 + Math.floor(next() * 4) * 60_000 : undefined, releaseDate: next() < 0.5 ? `${1990 + Math.floor(next() * 30)}-01-01` : undefined,
    }]);
  }
  return { entries, next, pick };
}
const SORTS = Object.values(SORT_OPTIONS);
const noFilters: TrackListFilterInputs = { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null, normalizedCamelotKeyFilters: [], searchTerm: "" };

it("sorts songs in exactly the same order as before, for every sort, including ties and songs without info", () => {
  for (let seed = 1; seed <= 25; seed += 1) {
    const { entries, next } = library(seed, 300);
    const info = previousBuildTrackInfoMap(entries);
    for (const [uri] of entries) if (next() < 0.05) delete info[uri]; // inconsistent ties must still match
    const communityPeople = new Map(entries.filter(() => next() < 0.3).map(([uri]) => [uri, Math.floor(next() * 3)]));
    for (const sortBy of [...SORTS, "unknown" as never]) for (const sortOrder of Object.values(SORT_ORDERS)) {
      expect(sortTrackEntries(entries, info, { sortBy, sortOrder, communityPeople })).toEqual(previousSort(entries, info, { sortBy, sortOrder, communityPeople }));
    }
  }
});

it("lists the same songs in the same order when the list is sorted first and then searched and filtered", () => {
  const terms = ["", "a", "A", "lo", "LO", "é", "Ä", "beta 1", "10", "straße", "zz-no-match", "İ"];
  for (let seed = 1; seed <= 20; seed += 1) {
    const { entries, next, pick } = library(seed, 250);
    const info = buildTrackInfoMap(entries);
    expect(info).toEqual(previousBuildTrackInfoMap(entries));
    const recordingKeys = new Map(entries.filter(() => next() < 0.2).map(([uri]) => [uri, `group-${Math.floor(next() * 5)}`]));
    const communityPeople = new Map(entries.filter(() => next() < 0.3).map(([uri]) => [uri, Math.floor(next() * 3)]));
    for (const sortBy of SORTS) for (const sortOrder of Object.values(SORT_ORDERS)) {
      const sort = { sortBy, sortOrder, communityPeople };
      const sorted = sortTrackEntries(entries, info, sort);
      const order = sortedTrackOrder(entries, info, sort);
      for (let round = 0; round < 6; round += 1) {
        const filters: TrackListFilterInputs = {
          ...noFilters, searchTerm: pick(terms),
          ...(next() < 0.3 ? { ratingFilters: [3, 4, 5] } : {}),
          ...(next() < 0.3 ? { normalizedCamelotKeyFilters: ["8A", "12B"] } : {}),
          ...(next() < 0.2 ? { bpmMinFilter: 90 } : {}),
          ...(next() < 0.2 ? { lengthMinFilter: 180 } : {}),
          ...(next() < 0.2 ? { releaseYearMaxFilter: 2005 } : {}),
          ...(next() < 0.2 ? { includeTagClauses: [{ tagIds: ["t1"], operator: "OR" }] as never } : {}),
        };
        const before = collapseRecordingEntries(previousSort(previousFilter(entries, info, filters, null), info, sort), recordingKeys);
        expect(collapseRecordingEntries(filterTrackEntries(sorted, info, filters, null), recordingKeys)).toEqual(before);
        expect(collapseRecordingEntries(filterSortedTrackEntries(entries, order, info, filters, null), recordingKeys)).toEqual(before);
      }
    }
  }
});

it("lowercases each song's name and artists once, and keeps unchanged songs' info between edits", () => {
  const { entries } = library(5, 50);
  const info = buildTrackInfoMap(entries);
  filterTrackEntries(entries, info, { ...noFilters, searchTerm: "A" }, null);
  const lower = vi.spyOn(String.prototype, "toLowerCase");
  filterTrackEntries(entries, info, { ...noFilters, searchTerm: "Al" }, null);
  expect(lower).toHaveBeenCalledTimes(1); // only the search term
  lower.mockRestore();
  const [uri, data] = entries[3];
  const edited: TrackListEntry[] = entries.map((entry) => entry[0] === uri ? [uri, { ...data, rating: 5 }] : entry);
  const next = buildTrackInfoMap(edited);
  expect(next[entries[4][0]]).toBe(info[entries[4][0]]);
  expect(next[uri]).toEqual(info[uri]);
});
