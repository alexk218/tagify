// Per-edit library computations timed at a given library size, outside the browser.
// Each case is what one tag edit or one search keystroke costs the page at that size.
import { createPerfLibrary } from "./perf-library";
import { measureLibraryReads } from "./perf-micro-reads";
import { recordingCandidates, confirmedRecordingSets, hasRecordingConflict, createRecordingLibraryTracker, recordingCheckSignature } from "@/features/recording-reuse/utils/recordingLibrary";
import { recordingAnnotations } from "@/features/recording-reuse/utils/recordingReuse";
import { automaticRecordingCandidates, nearRecordingCandidates } from "@/features/recording-reuse/services/automaticRecordingReuse";
import { buildArtistTrackSummaries } from "@/features/track-insights/utils/artistTrackSummaries";
import { hasTrackAnnotation } from "@/features/playlist-state/utils/albumTrackSummary";
import { reuseUnchanged } from "@/features/tag-data/utils/tagData.rebase";
import { buildTrackInfoMap, filterTrackEntries, filterSortedTrackEntries, sortTrackEntries, sortedTrackOrder, listedTaggedTrackEntries } from "@/features/track-session/utils/trackList.logic";
import { SORT_OPTIONS, SORT_ORDERS } from "@/constants/trackList";
import { listedSongIds, sameListedSongIds, sameUriList, spotifyIdOf } from "@/features/track-session/hooks/useTrackListCommunity";
import { librarySongCounts } from "@/features/track-session/utils/librarySongCounts";
import type { TrackData } from "@/types/tagData";
import type { TrackListEntry } from "@/features/track-session/model/trackList.types";

const songs = Number(process.env.SONGS || 50_000);
const runs = Number(process.env.RUNS || 7);
const library = createPerfLibrary({ songs });
const { tracks, taxonomy } = library;

function time(label: string, fn: () => unknown) {
  fn(); // warm up
  const samples: number[] = [];
  for (let index = 0; index < runs; index += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return { label, medianMs: Number(samples[Math.floor(samples.length / 2)].toFixed(1)) };
}

const signature = (all: Record<string, TrackData>, candidates: string[][]) => JSON.stringify(["account", candidates.map(members => members.map(uri => [uri, all[uri].recordingIdentity, all[uri].recordingGroupId, recordingAnnotations(all[uri])]))]);
const candidates = recordingCandidates(tracks);
const entries = Object.entries(tracks) as TrackListEntry[];
const listed = listedTaggedTrackEntries(entries);
const info = buildTrackInfoMap(listed);
const filters = { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null, normalizedCamelotKeyFilters: [], searchTerm: "lo" };
const persisted = structuredClone(library);
const listedUris = listed.map(([uri]) => uri);
const listedSet = listedSongIds(listedUris);
const nameOrder = sortedTrackOrder(listed, info, { sortBy: SORT_OPTIONS.ALPHABETICAL, sortOrder: SORT_ORDERS.ASC });
// One tag edit: the same library with one song's record replaced, as the page's state update does.
const editedUri = Object.keys(tracks)[Math.floor(songs / 2)];
const edited = { ...tracks, [editedUri]: { ...tracks[editedUri], tagIds: [...tracks[editedUri].tagIds, "perf-edit"] } };
const tracker = createRecordingLibraryTracker();
let flip = false;
const editOnce = () => { flip = !flip; return flip ? edited : tracks; };
// A run of one-tag edits, each a new library object, built up front so building them isn't timed.
const editChain: Record<string, TrackData>[] = [tracks];
for (let index = 1; index < runs + 3; index += 1) {
  const before = editChain[index - 1];
  editChain.push({ ...before, [editedUri]: { ...before[editedUri], tagIds: [...before[editedUri].tagIds, `perf-${index}`] } });
}
let chainStep = 0;
const shownSong = { uri: editedUri, name: tracks[editedUri].name || "" };

const results = [
  time("recordingCandidates (per edit)", () => recordingCandidates(tracks)),
  time("confirmedRecordingSets + conflicts (per edit)", () => confirmedRecordingSets(tracks).filter(hasRecordingConflict)),
  time("recording signature (per App render)", () => signature(tracks, candidates)),
  time("recording library tracker: one tag edit (per edit)", () => tracker(editOnce())),
  time("recording signature, reused parts (per edit; memoized between renders)", () => recordingCheckSignature("account", candidates, editOnce())),
  time("same-song lookups for the shown song (per edit, tracks view)", () => { const next = editChain[++chainStep % editChain.length]; return [automaticRecordingCandidates(shownSong, next), nearRecordingCandidates(shownSong, next)]; }),
  time("artist insights requestKey (per edit)", () => JSON.stringify(Object.entries(tracks).filter(([uri, track]) => uri.startsWith("spotify:track:") && hasTrackAnnotation(track, taxonomy)).map(([uri]) => uri).sort())),
  time("artist summaries (per edit)", () => buildArtistTrackSummaries(tracks, taxonomy, {})),
  time("reuseUnchanged after full reload", () => reuseUnchanged(library, persisted)),
  time("search keystroke: filter", () => filterTrackEntries(listed, info, filters, taxonomy)),
  time("search keystroke: filter + A-Z sort", () => sortTrackEntries(filterTrackEntries(listed, info, filters, taxonomy), info, { sortBy: SORT_OPTIONS.ALPHABETICAL, sortOrder: SORT_ORDERS.ASC })),
  time("search keystroke: filter + date sort", () => sortTrackEntries(filterTrackEntries(listed, info, filters, taxonomy), info, { sortBy: SORT_OPTIONS.DATE_MODIFIED, sortOrder: SORT_ORDERS.DESC })),
  time("search keystroke now: filter, listed in the presorted order (any sort)", () => filterSortedTrackEntries(listed, nameOrder, info, filters, taxonomy)),
  time("buildTrackInfoMap (per edit)", () => buildTrackInfoMap(listed)),
  // The list is now sorted once per edit or sort change, and each keystroke only filters it.
  time("sort whole list once: A-Z (per edit or sort change)", () => sortTrackEntries(listed, info, { sortBy: SORT_OPTIONS.ALPHABETICAL, sortOrder: SORT_ORDERS.ASC })),
  time("sort whole list once: date (per edit or sort change)", () => sortTrackEntries(listed, info, { sortBy: SORT_OPTIONS.DATE_MODIFIED, sortOrder: SORT_ORDERS.DESC })),
  time("library tag counts (before: a set per song + a second pass, per edit)", () => {
    const counts = new Map<string, number>();
    for (const track of Object.values(tracks)) for (const tagId of new Set(track.tagIds)) counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
    return [Math.max(0, ...counts.values()), Object.values(tracks).filter((track) => track.rating > 0 || track.energy > 0).length];
  }),
  time("library tag counts (now: one pass, per edit)", () => librarySongCounts(tracks)),
  time("track list Community song set (before: sort + join every ID, per edit)", () => listedUris.map(spotifyIdOf).filter(Boolean).sort().join(",")),
  time("track list Community song set (now, same songs listed: compare URIs in order, per edit)", () => sameUriList(listedUris, listed.map(([uri]) => uri))),
  time("track list Community song set (now, a song added or removed: count IDs)", () => sameListedSongIds(listedSet, listedSongIds(listedUris))),
];
console.log(JSON.stringify({ songs, runs, recordingCandidateGroups: candidates.length, results }, null, 2));
// Library reads per action (fake-indexeddb). READS=0 skips them; saving the test library takes a few seconds.
if (process.env.READS !== "0") console.log(JSON.stringify(await measureLibraryReads({ library, runs }), null, 2));
