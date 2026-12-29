import { describe, expect, it } from "vitest";
import { computeLibraryStats } from "@/features/library-stats/model/libraryStats";
import { buildLocalSnapshot } from "@/services/sync/SyncRuntime";
import type { ArtistData, PlaylistData, TrackData } from "@/types/tagData";
import {
  isArtistEmpty, isPlaylistEmpty, isTrackEmpty, keepArtistsWithValidTags, keepPlaylistsWithValidTags, withoutRemovedTags,
} from "../tagData.helpers";
import {
  editEntityInSpotifyViews, editEntityOnTagifyPage, editInBulk, editInSpotifyViews, editOnAnotherDevice, editOnTagifyPage, libraryWith, NOW, SONG_ID, SONG_URI, undoEdit,
  type Outcome,
} from "./annotationRuleCopies";

/**
 * Tagify takes a song out of the library once nothing is set on it. That rule is written in
 * several places. Each row gives all of them the same record and the answer each gives today.
 * A place that edits gets the record with one more tag and that tag is then taken off, so the
 * record in the row is what the edit leaves. Rows under "existing behaviour, not endorsed"
 * record where the places differ; they don't say which answer is right.
 */
type Answer = "kept" | "empty";
const LAST_TAG = "tag_last";
const plus = <T extends { tagIds: string[] }>(record: T): T => ({ ...record, tagIds: [...record.tagIds, LAST_TAG] });
const saved = (result: Outcome<unknown>): Answer => {
  if (result === "unchanged") throw new Error("The edit should have changed the record");
  return result === "removed" ? "empty" : "kept";
};
const present = (records: Record<string, unknown>): Answer => (SONG_URI in records ? "kept" : "empty");
const validTags = (song: { tagIds: string[] }) => new Set(song.tagIds);

const SONG_RULES = {
  "the shared check": (song: TrackData): Answer => (isTrackEmpty(song) ? "empty" : "kept"),
  "Tagify page": async (song: TrackData) => saved(await editOnTagifyPage(plus(song), { removeTag: LAST_TAG })),
  "bulk edit": (song: TrackData) => saved(editInBulk(plus(song), { removeTag: LAST_TAG })),
  "Spotify's views": (song: TrackData) => saved(editInSpotifyViews(plus(song), { removeTag: LAST_TAG })),
  "Undo": (song: TrackData) => saved(undoEdit(song, plus(song))),
  "deleting a tag": (song: TrackData) => present(withoutRemovedTags({ [SONG_URI]: plus(song) }, new Set([LAST_TAG]), isTrackEmpty)),
  "sync from another device": (song: TrackData) => saved(editOnAnotherDevice(plus(song), { removeTag: LAST_TAG })),
  "Stats": (song: TrackData): Answer => (computeLibraryStats(libraryWith({ [SONG_URI]: song }), "all", NOW).overview.tracks ? "kept" : "empty"),
  "the copy sent to Community": async (song: TrackData): Promise<Answer> =>
    ((await buildLocalSnapshot("123e4567-e89b-42d3-a456-426614174004", libraryWith({ [SONG_URI]: song }))).annotations.length ? "kept" : "empty"),
};
type SongRule = keyof typeof SONG_RULES;

const NOTHING_SET: TrackData = { rating: 0, energy: 0, bpm: null, tagIds: [], name: "Velvet Harbor", artists: "Paper Lanterns", dateCreated: 1_000, dateModified: 2_000 };
const identity = { isrc: "QZINV2400001", artistIds: ["a".repeat(22)], durationMs: 200_000, name: "Velvet Harbor" };
const LINKED: TrackData = { ...NOTHING_SET, recordingIdentity: identity, recordingGroupId: "invented-group" };

async function answers(song: TrackData): Promise<Record<string, Answer>> {
  const entries = Object.entries(SONG_RULES).map(async ([rule, check]) => [rule, await check(song)] as const);
  return Object.fromEntries(await Promise.all(entries));
}
const everyRule = (answer: Answer, except: Partial<Record<SongRule, Answer>> = {}) =>
  ({ ...Object.fromEntries(Object.keys(SONG_RULES).map((rule) => [rule, answer])), ...except });

describe("a song with nothing set on it: every place agrees", () => {
  it.each<[string, TrackData, Answer]>([
    ["only a rating", { ...NOTHING_SET, rating: 0.5 }, "kept"],
    ["only energy", { ...NOTHING_SET, energy: 1 }, "kept"],
    ["only a tag", { ...NOTHING_SET, tagIds: ["tag_calm"] }, "kept"],
    ["nothing", NOTHING_SET, "empty"],
    ["a BPM and key read from Spotify", { ...NOTHING_SET, bpm: 120, camelotKey: "8A" }, "empty"],
    ["album, length and release date", { ...NOTHING_SET, albumName: "Glass Orchard", durationMs: 200_000, releaseDate: "2004-05" }, "empty"],
    ["a recording identity without a link", { ...NOTHING_SET, recordingIdentity: identity, recordingCopySource: "tagged" }, "empty"],
  ])("%s", async (_name, song, answer) => {
    expect(await answers(song)).toEqual(everyRule(answer));
  });

  it("only the person's answer that another song is a different one: every place forgets it (existing behaviour, not endorsed)", async () => {
    // recordingReuse says of this answer: "don't ask again".
    const answered = { ...NOTHING_SET, recordingNotSameAs: [`spotify:track:${"x".repeat(22)}`] };
    expect(await answers(answered)).toEqual(everyRule("empty"));
  });
});

describe("a song with nothing set on it: places differ (existing behaviour, not endorsed)", () => {
  // These two look only at rating, energy and tags.
  const NOT_LOOKING_AT_LINKS = {
    "Stats": "empty", "the copy sent to Community": "empty",
  } as const;
  const MORE_THAN_ZERO = { "Stats": "empty", "the copy sent to Community": "empty" } as const;

  it.each<[string, TrackData, Partial<Record<SongRule, Answer>>]>([
    ["linked to another release by the person's or a play-count match", { ...LINKED, recordingGroupConfirmed: true }, NOT_LOOKING_AT_LINKS],
    ["kept apart from its other releases", { ...NOTHING_SET, recordingReuseDisabled: true }, NOT_LOOKING_AT_LINKS],
    // The page and sync also remove automatic links whose copies are all blank. The others do so as they save; see the savedLibrary tests.
    ["linked automatically", LINKED, { ...NOT_LOOKING_AT_LINKS, "Tagify page": "empty", "sync from another device": "empty" }],
    ["no energy saved at all", { ...NOTHING_SET, energy: undefined as unknown as number }, MORE_THAN_ZERO],
    ["no rating saved at all", { ...NOTHING_SET, rating: undefined as unknown as number }, MORE_THAN_ZERO],
    ["a rating below zero", { ...NOTHING_SET, rating: -1 }, MORE_THAN_ZERO],
  ])("%s", async (_name, song, except) => {
    expect(await answers(song)).toEqual(everyRule("kept", except));
  });

  it("only a BPM or key the person typed: sent to Community, but every other place says nothing is set", async () => {
    const except = { "the copy sent to Community": "kept" } as const;
    expect(await answers({ ...NOTHING_SET, bpm: 96, memberAudio: { bpm: 96 } })).toEqual(everyRule("empty", except));
    expect(await answers({ ...NOTHING_SET, camelotKey: "8A", memberAudio: { camelotKey: "8A" } })).toEqual(everyRule("empty", except));
  });
});

describe.each(["playlist", "artist"] as const)("a saved %s with nothing set on it", (kind) => {
  type Entity = PlaylistData & ArtistData;
  const NOTHING: Entity = { rating: 0, energy: 0, tagIds: [], name: "Invented Shelf", dateCreated: 1_000, dateModified: 2_000 };
  const uri = `spotify:${kind}:${SONG_ID}`;
  const isEmpty = kind === "playlist" ? isPlaylistEmpty : isArtistEmpty;
  const kept = (records: Record<string, unknown>): Answer => (uri in records ? "kept" : "empty");
  const library = (entity: Entity) => ({ ...libraryWith({}), [`${kind}s`]: { [uri]: entity } });

  const entityAnswers = async (entity: Entity) => ({
    check: isEmpty(entity) ? "empty" : "kept",
    page: saved(await editEntityOnTagifyPage(plus(entity), { removeTag: LAST_TAG }, kind)),
    spotifyViews: saved(editEntityInSpotifyViews(plus(entity), { removeTag: LAST_TAG })),
    sync: saved(editOnAnotherDevice(plus(entity), { removeTag: LAST_TAG }, kind)),
    deletedTag: kept(withoutRemovedTags({ [uri]: plus(entity) }, new Set([LAST_TAG]), isEmpty)),
    unknownTags: kept((kind === "playlist" ? keepPlaylistsWithValidTags : keepArtistsWithValidTags)({ [uri]: plus(entity) }, validTags(entity))),
    sentToCommunity: (await buildLocalSnapshot("123e4567-e89b-42d3-a456-426614174004", library(entity))).annotations.length ? "kept" : "empty",
  });
  const all = (answer: Answer) => ({ check: answer, page: answer, spotifyViews: answer, sync: answer, deletedTag: answer, unknownTags: answer, sentToCommunity: answer });

  it.each<[string, Partial<Entity>, Answer]>([
    ["only a rating", { rating: 2 }, "kept"], ["only energy", { energy: 3 }, "kept"], ["only a tag", { tagIds: ["tag_calm"] }, "kept"],
    ["nothing", {}, "empty"], ["a picture and genres", { imageUrl: null, genres: ["house"] }, "empty"],
  ])("every place agrees: %s", async (_name, change, answer) => {
    expect(await entityAnswers({ ...NOTHING, ...change })).toEqual(all(answer));
  });

  it("no energy saved at all: only the copy sent to Community calls it empty (existing behaviour, not endorsed)", async () => {
    expect(await entityAnswers({ ...NOTHING, energy: undefined as unknown as number })).toEqual({ ...all("kept"), sentToCommunity: "empty" });
  });
});
