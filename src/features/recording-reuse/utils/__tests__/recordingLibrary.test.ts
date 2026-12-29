// @vitest-environment node
import { expect, it } from "vitest";
import type { TrackData } from "@/types/tagData";
import { collapseRecordingEntries, confirmedRecordingSets, hasRecordingConflict, recordingCandidates, recordingDisplayKeys } from "../recordingLibrary";
import { detachInconsistentRecordingGroups, expandRecordingEdits, markTaggedRecordingCopies } from "../recordingReuse";
import { collectMatchingTrackUris } from "@/features/smart-playlists/utils/smartPlaylist.syncUtils";
const a = `spotify:track:${"a".repeat(22)}`, b = `spotify:track:${"b".repeat(22)}`, c = `spotify:track:${"c".repeat(22)}`;
const identity = { isrc: "USABC2400001", artistIds: ["d".repeat(22)], durationMs: 180000, name: "Song" };
const song = { name: "Song", rating: 3, energy: 4, bpm: null, tagIds: ["house"], recordingIdentity: identity, recordingGroupId: "group", dateModified: 10 };
it("only uses titles and known ISRCs to find candidates, then requires confirmed identity and every duration pair", () => {
  const tracks = { [a]: song, [b]: { ...song, recordingIdentity: { ...identity, durationMs: 180800 } }, [c]: { ...song, recordingIdentity: { ...identity, durationMs: 185500 } }, "spotify:local:a": song };
  expect(recordingCandidates(tracks)).toEqual([[a, b, c]]);
  expect(confirmedRecordingSets(tracks).map(set => set.entries.map(([uri]) => uri))).toEqual([[a, b]]);
  expect(confirmedRecordingSets({ [a]: song, [b]: { ...song, recordingIdentity: { ...identity, isrc: "USABC2400002", durationMs: 180001 } } })).toEqual([]);
});
it("finds copies with a different title or a credit by their shared ISRC", () => {
  const tracks = { [a]: song, [b]: { ...song, name: "Uta", recordingIdentity: { ...identity, name: "Uta", durationMs: 182100 } }, [c]: { ...song, name: "Song (feat. Guest)", recordingIdentity: undefined } };
  expect(recordingCandidates(tracks)).toEqual([[a, b, c]]);
  expect(confirmedRecordingSets(tracks).map(set => set.entries.map(([uri]) => uri))).toEqual([[a, b]]);
});
it("leaves conflicting, unconfirmed, and opted-out copies visible and collapses after filtering/sorting", () => {
  const tracks = { [a]: song, [b]: { ...song, albumName: "Other album", dateModified: 20 } };
  const keys = recordingDisplayKeys(tracks);
  expect(collapseRecordingEntries([[b, tracks[b]], [a, song]], keys).map(([uri]) => uri)).toEqual([b]);
  expect(collapseRecordingEntries([[a, song]], keys).map(([uri]) => uri)).toEqual([a]);
  for (const change of [{ rating: 5 }, { recordingIdentity: undefined }, { recordingReuseDisabled: true }]) {
    const different = { [a]: song, [b]: { ...song, ...change } };
    expect(collapseRecordingEntries(Object.entries(different), recordingDisplayKeys(different))).toHaveLength(2);
  }
  expect(hasRecordingConflict(confirmedRecordingSets({ [a]: song, [b]: { ...song, rating: 5 } })[0])).toBe(true);
});
it("new playlists use one confirmed copy and full sync prefers a copy already in the playlist", () => {
  const criteria = { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null };
  const unlinked = { ...song, recordingGroupId: undefined };
  // A copy Tagify hasn't linked yet is still the same song; one kept apart on purpose isn't.
  expect(collectMatchingTrackUris({ [a]: song, [b]: song, [c]: unlinked }, criteria, null)).toEqual([a]);
  const tracks = { [a]: song, [b]: song, [c]: { ...unlinked, recordingReuseDisabled: true as const } };
  expect(collectMatchingTrackUris(tracks, criteria, null)).toEqual([a, c]);
  expect(collectMatchingTrackUris(tracks, criteria, null, [b])).toEqual([b, c]);
});
it("adds the copy the person tagged, not a release saved only because it is the same song", () => {
  const criteria = { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null };
  const compilation = { ...song, albumName: "Warm Stretch Hits", recordingCopySource: "linked" as const };
  // The compilation sorts first in the library; the album copy is still chosen.
  expect(collectMatchingTrackUris({ [a]: compilation, [b]: song }, criteria, null)).toEqual([b]);
  expect(collectMatchingTrackUris({ [a]: song, [b]: { ...song, recordingCopySource: "tagged" as const } }, criteria, null)).toEqual([b]);
  expect(collectMatchingTrackUris({ [a]: { ...song, recordingCopySource: "tagged" as const }, [b]: song }, criteria, null)).toEqual([a]);
  // A copy already in the playlist stays, so the playlist never gets a second copy.
  expect(collectMatchingTrackUris({ [a]: compilation, [b]: song }, criteria, null, [a])).toEqual([a]);
});
it("marks only the copies the person edited as tagged", () => {
  const before: Record<string, TrackData> = { [a]: { ...song, recordingCopySource: "linked" }, [b]: song, [c]: { ...song, recordingGroupId: undefined } };
  const marked = markTaggedRecordingCopies<TrackData>(before, { [a]: { ...before[a], tagIds: ["house", "latin"] }, [b]: { ...song, albumName: "Renamed" }, [c]: { ...before[c], rating: 5 } });
  expect(marked[a]?.recordingCopySource).toBe("tagged");
  expect(marked[b]?.recordingCopySource).toBeUndefined();
  expect(marked[c]?.recordingCopySource).toBeUndefined();
  const expanded = expandRecordingEdits(before, marked);
  expect(expanded[b]?.tagIds).toEqual(["house", "latin"]);
  expect(expanded[b]?.recordingCopySource).toBeUndefined();
});
it("shows linked copies once when they differ only by a tag that is no longer in the tag list", () => {
  const valid = new Set(["house", "latin"]);
  const leftover = { [a]: song, [b]: { ...song, tagIds: ["house", "removed-elsewhere"] } };
  expect(collapseRecordingEntries(Object.entries(leftover), recordingDisplayKeys(leftover, valid))).toHaveLength(1);
  const visible = { [a]: song, [b]: { ...song, tagIds: ["house", "latin"] } };
  expect(collapseRecordingEntries(Object.entries(visible), recordingDisplayKeys(visible, valid))).toHaveLength(2);
  expect(detachInconsistentRecordingGroups(leftover, valid)[b].recordingGroupId).toBe("group");
  expect(detachInconsistentRecordingGroups(visible, valid)[b].recordingGroupId).toBeUndefined();
});
