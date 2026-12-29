import { describe, expect, it } from "vitest";
import { memberEnteredBpm, memberEnteredKey } from "@/services/sync/SyncLocalState";
import type { PlaylistData, TrackData } from "@/types/tagData";
import { withEntityRating, withToggledEntityTag } from "../tagData.entityMutations";
import {
  applyFromCommunity, editEntityInSpotifyViews, editInBulk, editInSpotifyViews, editOnAnotherDevice, editOnTagifyPage, NOW, onTagifyPage, patchFromCommunity, SONG_URI, undoEdit,
  type Edit, type Outcome,
} from "./annotationRuleCopies";

/**
 * The same edit to the same song, made in each place Tagify can make it, with the whole saved
 * record each one leaves today. Rows under "existing behaviour, not endorsed" record where the
 * places differ; they don't say which answer is right.
 */
const SONG: TrackData = {
  name: "Velvet Harbor", artists: "Paper Lanterns", albumName: "Glass Orchard", rating: 3, energy: 4, bpm: 120, camelotKey: "8A",
  tagIds: ["tag_calm"], dateCreated: 1_000, dateModified: 2_000,
};
const RATED: TrackData = { ...SONG, energy: 0, tagIds: [] };

interface Places<T = Outcome | "throws"> { page: T; bulk: T; spotifyViews: T; sync: T }
const attempt = async (run: () => Outcome | Promise<Outcome>): Promise<Outcome | "throws"> => {
  try { return await run(); } catch (error) {
    if (error instanceof TypeError) return "throws";
    throw error;
  }
};
const everywhere = async (song: TrackData | null, edit: Edit): Promise<Places> => ({
  page: await attempt(() => editOnTagifyPage(song, edit)),
  bulk: await attempt(() => editInBulk(song, edit)),
  spotifyViews: await attempt(() => editInSpotifyViews(song, edit)),
  sync: await attempt(() => editOnAnotherDevice(song, edit)),
});
const same = (result: Outcome): Places => ({ page: result, bulk: result, spotifyViews: result, sync: result });

describe("the same edit in every place: all agree", () => {
  it.each<[string, TrackData, Edit, Outcome]>([
    ["a new rating", SONG, { rating: 4.5 }, { ...SONG, rating: 4.5, dateModified: NOW }],
    ["a new energy", SONG, { energy: 7 }, { ...SONG, energy: 7, dateModified: NOW }],
    ["clearing the rating of a tagged song", SONG, { rating: 0 }, { ...SONG, rating: 0, dateModified: NOW }],
    ["adding a tag, last in the list", SONG, { addTag: "tag_night" }, { ...SONG, tagIds: ["tag_calm", "tag_night"], dateModified: NOW }],
    ["taking a rated song's only tag off", SONG, { removeTag: "tag_calm" }, { ...SONG, tagIds: [], dateModified: NOW }],
    ["clearing the last thing set, with a BPM and key still there", RATED, { rating: 0 }, "removed"],
    ["taking off the last tag", { ...SONG, rating: 0, energy: 0 }, { removeTag: "tag_calm" }, "removed"],
    ["an edit to a song kept apart from its other releases", { ...RATED, recordingReuseDisabled: true }, { rating: 0 },
      { ...RATED, recordingReuseDisabled: true, rating: 0, dateModified: NOW }],
  ])("%s", async (_name, song, edit, result) => {
    expect(await everywhere(song, edit)).toEqual(same(result));
  });

  it("clears every tag in one step on the page with the same result as taking them off", async () => {
    expect(await onTagifyPage({ ...SONG, tagIds: ["tag_calm", "tag_night"] }, (page) => page.clearTrackTags(SONG_URI))).toEqual({ ...SONG, tagIds: [], dateModified: NOW });
  });
});

describe("the same edit in every place: places differ (existing behaviour, not endorsed)", () => {
  it.each<[string, Edit]>([["rating", { rating: 3 }], ["energy", { energy: 4 }]])(
    "choosing the %s the song already has moves it in Last Updated only on the Tagify page", async (_name, edit) => {
      expect(await everywhere(SONG, edit)).toEqual({ ...same("unchanged"), page: { ...SONG, dateModified: NOW } });
    });

  it.each<[string, Edit, Edit]>([
    ["a rating between half stars", { rating: 4.25 }, { rating: 4.5 }], ["a rating above five stars", { rating: 7 }, { rating: 5 }],
    ["a rating below zero", { rating: -1 }, { rating: 0 }], ["an energy between levels", { energy: 4.5 }, { energy: 5 }],
    ["an energy above ten", { energy: 11 }, { energy: 10 }],
  ])("%s is saved as given on the Tagify page and in bulk edits, ignored in Spotify's views, and corrected on its way to another device", async (_name, edit, sent) => {
    const asGiven = { ...SONG, ...edit, dateModified: NOW };
    expect(await everywhere(SONG, edit)).toEqual({ page: asGiven, bulk: asGiven, spotifyViews: "unchanged", sync: { ...SONG, ...sent, dateModified: NOW } });
  });

  it("a song's first rating saves different empty fields and dates", async () => {
    const first = { rating: 4, energy: 0, bpm: null, tagIds: [], dateModified: NOW };
    expect(await everywhere(null, { rating: 4 })).toEqual({
      page: { ...first, dateCreated: NOW },
      bulk: { ...first, dateCreated: NOW },
      spotifyViews: { ...first, camelotKey: null, dateCreated: NOW },
      // Another device's edit without its own first-tagged date leaves the song undated.
      sync: { ...first, camelotKey: null },
    });
    expect(patchFromCommunity(null, { rating: 4 }, { createdAt: new Date(9_000).toISOString() })).toEqual({ ...first, camelotKey: null, dateCreated: 9_000 });
  });

  it("clearing a song that isn't saved is a removal on the Tagify page and nothing elsewhere", async () => {
    expect(await everywhere(null, { rating: 0 })).toEqual({ ...same("unchanged"), page: "removed" });
  });

  it("a song without a first-tagged date gets one from every edit except one from another device", async () => {
    const { dateCreated: _dateCreated, ...undated } = SONG;
    const edited = { ...undated, rating: 5, dateModified: NOW };
    expect(await everywhere(undated, { rating: 5 })).toEqual({ ...same({ ...edited, dateCreated: NOW }), sync: edited });
  });

  it("a first-tagged date of 0 is replaced on the Tagify page and in bulk edits, and kept elsewhere", async () => {
    const kept = { ...SONG, dateCreated: 0, rating: 5, dateModified: NOW };
    const replaced = { ...kept, dateCreated: NOW };
    expect(await everywhere({ ...SONG, dateCreated: 0 }, { rating: 5 })).toEqual({ page: replaced, bulk: replaced, spotifyViews: kept, sync: kept });
  });

  it("a tag listed twice comes off once on the Tagify page and completely elsewhere", async () => {
    const edited = { ...SONG, tagIds: [], dateModified: NOW };
    expect(await everywhere({ ...SONG, tagIds: ["tag_calm", "tag_calm"] }, { removeTag: "tag_calm" }))
      .toEqual({ ...same(edited), page: { ...edited, tagIds: ["tag_calm"] } });
  });

  it("a damaged record without a tag list can be tagged everywhere except on the Tagify page", async () => {
    const { tagIds: _tagIds, ...damaged } = SONG;
    expect(await everywhere(damaged as TrackData, { addTag: "tag_night" }))
      .toEqual({ ...same({ ...SONG, tagIds: ["tag_night"], dateModified: NOW }), page: "throws" });
  });

  it("the Tagify page switches a tag on or off, so adding one the song has takes it off", async () => {
    expect(await everywhere(SONG, { addTag: "tag_calm" })).toEqual({ ...same("unchanged"), page: { ...SONG, tagIds: [], dateModified: NOW } });
    expect(await everywhere(SONG, { removeTag: "tag_night" }))
      .toEqual({ ...same("unchanged"), page: { ...SONG, tagIds: ["tag_calm", "tag_night"], dateModified: NOW } });
  });

  it("removing a song on another device removes it here even when clearing it here would keep it", async () => {
    const keptApart = { ...RATED, recordingReuseDisabled: true };
    expect(applyFromCommunity(keptApart, { type: "annotation.delete", expectedEntityRevision: 1 })).toBe("removed");
    expect(await editOnTagifyPage(keptApart, { rating: 0 })).toMatchObject({ rating: 0, recordingReuseDisabled: true });
  });
});

describe("edits Tagify makes on its own", () => {
  it("an automatic tag rule keeps Last Updated, unlike the same bulk edit made by the person", async () => {
    expect(editInBulk(SONG, { addTag: "tag_night" }, ["rule"])).toEqual({ ...SONG, tagIds: ["tag_calm", "tag_night"] });
  });

  it("filling in a missing BPM and key keeps Last Updated", async () => {
    const { camelotKey: _camelotKey, ...missing } = { ...SONG, bpm: null };
    expect(await onTagifyPage(missing, (page) => page.fillMissingAudioFeatures(SONG_URI, { bpm: 96, camelotKey: "3b" }))).toEqual({ ...SONG, bpm: 96, camelotKey: "3B" });
  });
});

/** Typing a BPM or key in song details on the Tagify page. */
const typeBpm = async (song: TrackData, bpm: number, at = NOW) => await onTagifyPage(song, (page) => page.setBpm(SONG_URI, bpm), at) as TrackData;
const typeKey = async (song: TrackData, key: string | null, at = NOW) => await onTagifyPage(song, (page) => page.setCamelotKey(SONG_URI, key), at) as TrackData;

describe("BPM and key (edited only on the Tagify page, and by another device)", () => {
  it("a typed value is saved as the person's own in both", async () => {
    expect(await typeBpm(SONG, 96)).toEqual({ ...SONG, bpm: 96, memberAudio: { bpm: 96 }, dateModified: NOW });
    expect(patchFromCommunity(SONG, { bpm: 96 }, { fieldSources: { bpm: "member" } })).toMatchObject({ bpm: 96, memberAudio: { bpm: 96 } });
  });

  it("moves the song in Last Updated only where it was typed (existing behaviour, not endorsed)", async () => {
    expect((await typeBpm(SONG, 96)).dateModified).toBe(NOW);
    expect((await typeKey(SONG, "3B")).dateModified).toBe(NOW);
    expect(patchFromCommunity(SONG, { bpm: 96, key: "3B" }, { fieldSources: { bpm: "member", key: "member" } })).toMatchObject({ dateModified: 2_000 });
  });

  it("a cleared key is left out on the Tagify page and saved as empty by sync (existing behaviour, not endorsed)", async () => {
    const typed = await typeKey(SONG, "8a", 3_000);
    expect(typed).toMatchObject({ camelotKey: "8A", memberAudio: { camelotKey: "8A" } });
    expect(await typeKey(typed, null)).not.toHaveProperty("camelotKey");
    expect(patchFromCommunity(typed, { key: null })).toHaveProperty("camelotKey", null);
  });

  it("saves a BPM below zero as given, without sending it to Community (existing behaviour, not endorsed)", async () => {
    expect(await typeBpm(SONG, -5)).toEqual({ ...SONG, bpm: -5, dateModified: NOW });
  });

  it("Undo brings a typed BPM or key back as the person's own", async () => {
    const first = await typeKey(await typeBpm(SONG, 96, 3_000), "3B", 3_000);
    const undone = undoEdit(first, await typeKey(await typeBpm(first, 140), "5A")) as TrackData;
    expect(undone).toMatchObject({ bpm: 96, camelotKey: "3B", dateModified: 3_000, memberAudio: { bpm: 96, camelotKey: "3B" } });
    // Community is sent only the person's own values, so it gets the earlier BPM and key.
    expect([memberEnteredBpm(first), memberEnteredKey(first)]).toEqual([96, "3B"]);
    expect([memberEnteredBpm(undone), memberEnteredKey(undone)]).toEqual([96, "3B"]);
  });

  it("Undo of a typed BPM leaves a typed key as the person's own, and the reverse", async () => {
    const first = await typeKey(await typeBpm(SONG, 96, 3_000), "3B", 3_000);
    expect(undoEdit(first, await typeBpm(first, 140))).toEqual(first);
    expect(undoEdit(first, await typeKey(first, "5A"))).toEqual(first);
    expect(undoEdit(SONG, await typeBpm(SONG, 140))).toEqual(SONG);
  });
});

describe("Undo", () => {
  it("puts a rating, energy and tags back with the song's earlier dates", async () => {
    expect(undoEdit(SONG, { ...SONG, rating: 5, energy: 9, tagIds: ["tag_night"], dateModified: NOW })).toEqual(SONG);
    expect(undoEdit(RATED, null)).toEqual(RATED);
    expect(undoEdit(null, { ...RATED, bpm: null, camelotKey: null })).toBe("removed");
  });
});

describe("playlists and artists", () => {
  const PLAYLIST: PlaylistData = { name: "Invented Shelf", rating: 3, energy: 0, tagIds: ["tag_calm"], dateCreated: 1_000, dateModified: 2_000 };

  it("a new rating or tag saves the same record in every place", async () => {
    const rated = { ...PLAYLIST, rating: 4, dateModified: NOW };
    expect([withEntityRating(PLAYLIST, 4, NOW), editEntityInSpotifyViews(PLAYLIST, { rating: 4 }), editOnAnotherDevice(PLAYLIST, { rating: 4 }, "playlist")])
      .toEqual([rated, rated, rated]);
    const tagged = { ...PLAYLIST, tagIds: ["tag_calm", "tag_night"], dateModified: NOW };
    expect([withToggledEntityTag(PLAYLIST, "tag_night", NOW), editEntityInSpotifyViews(PLAYLIST, { addTag: "tag_night" }),
      editOnAnotherDevice(PLAYLIST, { addTag: "tag_night" }, "playlist")]).toEqual([tagged, tagged, tagged]);
  });

  it("the page restamps an unchanged rating and accepts one between half stars; Spotify's views do neither (existing behaviour, not endorsed)", async () => {
    expect(withEntityRating(PLAYLIST, 3, NOW)).toEqual({ ...PLAYLIST, dateModified: NOW });
    expect(withEntityRating(PLAYLIST, 4.25, NOW)).toEqual({ ...PLAYLIST, rating: 4.25, dateModified: NOW });
    expect(editEntityInSpotifyViews(PLAYLIST, { rating: 3 })).toBe("unchanged");
    expect(editEntityInSpotifyViews(PLAYLIST, { rating: 4.25 })).toBe("unchanged");
  });
});
