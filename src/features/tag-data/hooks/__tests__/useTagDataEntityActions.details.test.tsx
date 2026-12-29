import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALBUM, ARTIST, PLAYLIST, SIDES, libraryOf, libraryWith, openSide, recordsOf, spotifyAnswers, type EntityDetails, type EntityRecord, type Side } from "./entityActionSides";

// How playlists, albums and artists get their names, images and other details from Spotify today,
// through the real hooks: first what all three do, then each one's own rules. Invented music only.

const NOW = 50_000;
let now = NOW;
beforeEach(() => { now = NOW; vi.spyOn(Date, "now").mockImplementation(() => now); });
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

const ANNOTATIONS = { rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: 100, dateModified: 200 };

describe.each(SIDES)("$kind details looked up after an edit", (side) => {
  const { uri } = side;
  const nameless = { ...side.noDetails, ...ANNOTATIONS };

  it("are added when they arrive, in one save that doesn't move the item", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(uri, 4));
    now += 5_000;
    await spotify.answer(side.details);
    expect(page.record()).toStrictEqual({ ...side.details, rating: 4, energy: 0, tagIds: [], dateCreated: NOW, dateModified: NOW });
    expect(page.commits).toHaveLength(3);
    expect(page.shown).toBe(page.library);
  });

  it("are looked up for a saved item without a name, but not for one that has any name", async () => {
    const spotify = spotifyAnswers(side);
    for (const name of [undefined, ""]) {
      const page = openSide(side, libraryWith(side, { [uri]: { ...nameless, name } }));
      await page.run((actions) => actions.setRating(uri, 4));
      page.unmount();
    }
    expect(spotify.lookup.mock.calls).toEqual([[uri, { priority: "background" }], [uri, { priority: "background" }]]);
    for (const name of ["Lantern", "Unknown Playlist", "Unknown Album", "Unknown Artist"]) {
      const page = openSide(side, libraryWith(side, { [uri]: { ...nameless, name } }));
      await page.run((actions) => actions.setRating(uri, 4));
      page.unmount();
    }
    expect(spotify.lookup).toHaveBeenCalledTimes(2);
  });

  it("keep the edits made while waiting, which don't ask again", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    now += 1_000;
    await page.run((actions) => actions.setEnergy(uri, 8));
    await page.run((actions) => actions.addTags(uri, ["tag_gale"]));
    expect(spotify.lookup).toHaveBeenCalledTimes(1);
    page.library = { ...page.library, tracks: {} };
    await spotify.answer(side.details);
    expect(page.record()).toStrictEqual({ ...side.details, rating: 0, energy: 8, tagIds: ["tag_mist", "tag_gale"], dateCreated: NOW, dateModified: NOW + 1_000 });
    expect(page.library.tracks).toEqual({});
  });

  it.each(["no answer", "an error"])("leave the item as it is after %s, and the next edit asks again", async (outcome) => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(uri, 4));
    const before = page.library;
    await (outcome === "an error" ? spotify.fail(new Error("Spotify is busy")) : spotify.answer(null));
    expect(page.library).toBe(before);
    expect(page.commits).toHaveLength(2);
    await page.run((actions) => actions.setRating(uri, 5));
    expect(spotify.lookup).toHaveBeenCalledTimes(2);
    await spotify.answer(side.details, 1);
    expect(page.record()).toMatchObject({ name: side.details.name, rating: 5 });
  });

  it("fail quietly: no error escapes, whether the item is still there or was removed", async () => {
    const escaped: unknown[] = [];
    const note = (error: unknown) => { escaped.push(error); };
    process.on("unhandledRejection", note);
    try {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => actions.setRating(uri, 4));
      await spotify.fail(new Error("Spotify is busy"));
      await page.run((actions) => actions.setRating(uri, 5));
      await page.run((actions) => actions.setRating(uri, 0));
      await spotify.answer(side.details, 1);
      // Node reports an unhandled rejection only after the current work is done.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(escaped).toEqual([]);
    } finally { process.off("unhandledRejection", note); }
  });

  it("are ignored for an item removed while waiting", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    const before = page.library;
    await spotify.answer(side.details);
    expect(page.library).toBe(before);
    expect(recordsOf(side, before)).toStrictEqual({});
  });

  it("are asked for again when the item is removed and added back, even in the same moment, and only the newer answer is used", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    await page.run((actions) => actions.toggleTag(uri, "tag_gale"));
    expect(spotify.lookup).toHaveBeenCalledTimes(2);
    await spotify.answer(side.otherDetails, 0);
    expect(page.record()?.name).toBeUndefined();
    // The older answer doesn't end the newer wait.
    await page.run((actions) => actions.setRating(uri, 4));
    expect(spotify.lookup).toHaveBeenCalledTimes(2);
    await spotify.answer(side.details, 1);
    expect(page.record()).toMatchObject({ name: side.details.name, tagIds: ["tag_gale"], rating: 4 });
  });

  it("are ignored when something else replaced the item with one added at another time", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(uri, 4));
    page.library = libraryWith(side, { [uri]: { ...nameless, dateCreated: 1 } });
    const before = page.library;
    await spotify.answer(side.details);
    expect(page.library).toBe(before);
  });

  it("are ignored after the account changed, where the same item gets its own lookup", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(uri, 4));
    localStorage.setItem("tagify:sync:account-id", "another-invented-account");
    const before = page.library;
    await page.run((actions) => actions.setRating(uri, 5));
    expect(spotify.lookup).toHaveBeenCalledTimes(2);
    await spotify.answer(side.otherDetails, 0);
    expect(page.record()?.name).toBeUndefined();
    expect(page.library).not.toBe(before);
    await spotify.answer(side.details, 1);
    expect(page.record()?.name).toBe(side.details.name);
  });

  it.each([undefined, 0])("are added on the first edit of an item saved without a date added (%s)", async (dateCreated) => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side, libraryWith(side, { [uri]: { ...nameless, dateCreated } }));
    await page.run((actions) => actions.setRating(uri, 4));
    await spotify.answer(side.details);
    expect(page.record()).toStrictEqual({ ...side.details, ...ANNOTATIONS, rating: 4, dateCreated: NOW, dateModified: NOW });
  });

  it("don't give a modified date to an item that has none, and leave the count of failed name lookups", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(uri, 4));
    const { dateModified: _none, ...undated } = page.record() as EntityRecord;
    page.library = libraryWith(side, { [uri]: { ...undated, backfillAttempts: 2 } });
    await spotify.answer(side.details);
    expect(page.record()).toStrictEqual({ ...undated, ...side.details, backfillAttempts: 2 });
  });
});

describe.each(SIDES)("refreshing a $kind's details", (side) => {
  const { uri } = side;
  const saved = { ...side.details, ...ANNOTATIONS };
  const open = () => openSide(side, libraryWith(side, { [uri]: saved }));
  const start = (page: ReturnType<typeof openSide>, id = uri) => {
    let pending!: Promise<EntityRecord | null>;
    act(() => { pending = page.actions.refresh(id); });
    return pending;
  };

  it("asks Spotify at once, saves the answer without moving the item and returns the saved record", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    const refreshed = start(page);
    expect(spotify.lookup.mock.calls).toEqual([[uri, { priority: "foreground" }]]);
    await spotify.answer(side.otherDetails);
    expect(await refreshed).toBe(page.record());
    expect(page.record()).toMatchObject({ name: side.otherDetails.name, ...ANNOTATIONS });
    expect(page.commits).toEqual([page.library]);
  });

  it("saves again even when nothing changed", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    start(page);
    await spotify.answer(side.details);
    expect(page.commits).toHaveLength(1);
    expect(page.record()).toStrictEqual(saved);
    expect(page.record()).not.toBe(saved);
  });

  it("returns the record as it is when Spotify has no answer", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    const refreshed = start(page);
    await spotify.answer(null);
    expect(await refreshed).toBe(page.record());
    expect(page.commits).toEqual([]);
  });

  it("returns null and adds nothing for an item that isn't in the library, though it asks Spotify", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    const refreshed = start(page);
    await spotify.answer(side.details);
    expect(await refreshed).toBeNull();
    expect(page.commits).toEqual([]);
    expect(spotify.lookup).toHaveBeenCalledTimes(1);
  });

  it("passes on Spotify's error and changes nothing", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    const error = new Error("Spotify is busy");
    const failed = start(page).catch((cause) => cause);
    await spotify.fail(error);
    expect(await failed).toBe(error);
    expect(page.commits).toEqual([]);
  });

  it("keeps edits made while waiting, and returns null when the item was removed meanwhile", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    start(page);
    await page.run((actions) => actions.setRating(uri, 5));
    await spotify.answer(side.otherDetails);
    expect(page.record()).toMatchObject({ name: side.otherDetails.name, rating: 5, dateModified: NOW });

    const refreshed = start(page);
    page.library = libraryOf();
    await spotify.answer(side.details, 1);
    expect(await refreshed).toBeNull();
    expect(recordsOf(side, page.library)).toStrictEqual({});
  });

  it("ignores the answer when the account changed while waiting, also for the item in the other account's library", async () => {
    const spotify = spotifyAnswers(side);
    const page = open();
    const refreshed = start(page);
    localStorage.setItem("tagify:sync:account-id", "another-invented-account");
    page.library = libraryWith(side, { [uri]: { ...saved, name: "The other account's name", rating: 5, dateCreated: 700, dateModified: 800 } });
    const theirs = page.library;
    await spotify.answer(side.otherDetails);
    expect(page.library).toBe(theirs);
    expect(page.commits).toEqual([]);
    expect(await refreshed).toBeNull();
  });

  it("keeps the newer details of an item removed and added again while waiting, and returns them", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side, libraryWith(side, { [uri]: { ...saved, rating: 0, energy: 0 } }));
    const refreshed = start(page);
    await page.run((actions) => actions.toggleTag(uri, "tag_gale"));
    expect(page.record()).toBeUndefined();
    now += 1_000;
    await page.run((actions) => actions.addTag(uri, "tag_mist", { ...side.details, name: "The newer name" }));
    const readded = page.record();
    await spotify.answer(side.otherDetails);
    expect(page.record()).toBe(readded);
    expect(readded).toMatchObject({ name: "The newer name", tagIds: ["tag_mist"], dateCreated: NOW + 1_000 });
    expect(await refreshed).toBe(readded);
    expect(page.commits).toHaveLength(2);
  });

  it("saves the answer for an item saved without a date added, also when it was edited while waiting", async () => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side, libraryWith(side, { [uri]: { ...saved, dateCreated: undefined } }));
    start(page);
    await page.run((actions) => actions.setRating(uri, 5));
    await spotify.answer(side.otherDetails);
    expect(page.record()).toMatchObject({ name: side.otherDetails.name, rating: 5, dateCreated: NOW });
  });
});

/** Applies an answer to a saved record through refresh, and gives what is saved. */
async function applied(side: Side, record: Partial<EntityRecord>, answer: Partial<EntityDetails>) {
  const spotify = spotifyAnswers(side);
  const page = openSide(side, libraryWith(side, { [side.uri]: { ...record, ...ANNOTATIONS } }));
  act(() => { void page.actions.refresh(side.uri); });
  await spotify.answer(answer as EntityDetails);
  const { rating: _r, energy: _e, tagIds: _t, dateCreated: _c, dateModified: _m, ...details } = page.record() as EntityRecord;
  return details;
}

describe("what an answer changes: playlists and albums keep owner, description, song count and version", () => {
  const known = { name: "Lantern Evenings", ownerName: "Made-Up Curator", imageUrl: "https://images.example/lantern", description: "Invented", trackCount: 12, snapshotId: "snapshot-1" };
  describe.each([PLAYLIST, ALBUM])("$kind", (side) => {
    it("an empty answer keeps everything", async () => {
      expect(await applied(side, known, { name: "", ownerName: null, imageUrl: null, description: null, trackCount: null, snapshotId: null })).toStrictEqual(known);
    });
    it("empty text and 0 replace what was known, except for the name", async () => {
      const cleared = { ownerName: "", imageUrl: "", description: "", trackCount: 0, snapshotId: "" };
      expect(await applied(side, known, { name: "", ...cleared })).toStrictEqual({ name: known.name, ...cleared });
    });
    it("fields never known become null, and artist fields are not picked up", async () => {
      expect(await applied(side, {}, { name: "Lantern", ownerName: null, imageUrl: null, description: null, trackCount: null, snapshotId: null, followerCount: 1, genres: ["x"] }))
        .toStrictEqual({ name: "Lantern", ownerName: null, imageUrl: null, description: null, trackCount: null, snapshotId: null });
    });
  });
});

describe("what an answer changes: artists keep followers and genres", () => {
  const known = { name: "Tidewell", imageUrl: "https://images.example/tidewell", followerCount: 34, genres: ["invented wave"] };
  it("an empty answer keeps everything, genres included", async () => {
    expect(await applied(ARTIST, known, { name: "", imageUrl: null, followerCount: null, genres: [] })).toStrictEqual(known);
  });
  it("empty text, 0 and new genres replace what was known, except for the name", async () => {
    expect(await applied(ARTIST, known, { name: "", imageUrl: "", followerCount: 0, genres: ["invented drift"] }))
      .toStrictEqual({ name: known.name, imageUrl: "", followerCount: 0, genres: ["invented drift"] });
  });
  it("fields never known become null and an empty list, and playlist fields are not picked up", async () => {
    expect(await applied(ARTIST, {}, { name: "Tidewell", imageUrl: null, followerCount: null, genres: [], ownerName: "x", trackCount: 1 }))
      .toStrictEqual({ name: "Tidewell", imageUrl: null, followerCount: null, genres: [] });
  });
});

describe("whether a late answer is still used: each kind has its own rule for what counts as missing", () => {
  /** The answer arrives after something else changed the record's details to `meanwhile`. */
  async function isUsed(side: Side, meanwhile: Partial<EntityRecord>) {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(side.uri, 4));
    page.library = libraryWith(side, { [side.uri]: { ...ANNOTATIONS, dateCreated: NOW, ...meanwhile } });
    const before = page.library;
    await spotify.answer({ ...side.details, name: "The late answer" });
    if (page.library === before) return false;
    return true;
  }
  const name = "Set meanwhile";
  const image = "https://images.example/meanwhile";

  it.each<[string, Partial<EntityRecord>, { playlist: boolean; album: boolean; artist: boolean }]>([
    ["no name", { trackCount: 1, imageUrl: image }, { playlist: true, album: true, artist: true }],
    ["an empty name", { name: "", trackCount: 1, imageUrl: image }, { playlist: true, album: true, artist: true }],
    ["everything", { name, trackCount: 1, imageUrl: image }, { playlist: false, album: false, artist: false }],
    ["the name Unknown Playlist", { name: "Unknown Playlist", trackCount: 1, imageUrl: image }, { playlist: true, album: false, artist: false }],
    ["the name Unknown Album", { name: "Unknown Album", trackCount: 1, imageUrl: image }, { playlist: false, album: true, artist: false }],
    ["the name Unknown Artist", { name: "Unknown Artist", trackCount: 1, imageUrl: image }, { playlist: false, album: false, artist: true }],
    ["a name but no song count field", { name, imageUrl: image }, { playlist: true, album: false, artist: false }],
    ["a name and an unknown (null) song count", { name, trackCount: null, imageUrl: image }, { playlist: false, album: false, artist: false }],
    ["a name but no image field", { name, trackCount: 1 }, { playlist: false, album: true, artist: true }],
    ["a name and no image (null)", { name, trackCount: 1, imageUrl: null }, { playlist: false, album: true, artist: false }],
    ["a name and an empty image", { name, trackCount: 1, imageUrl: "" }, { playlist: false, album: true, artist: false }],
  ])("with %s", async (_name, meanwhile, expected) => {
    expect({ playlist: await isUsed(PLAYLIST, meanwhile), album: await isUsed(ALBUM, meanwhile), artist: await isUsed(ARTIST, meanwhile) }).toEqual(expected);
  });

  it.each(SIDES)("a $kind named while waiting keeps its name and details; the late answer only fills in what is missing", async (side) => {
    const spotify = spotifyAnswers(side);
    const page = openSide(side);
    await page.run((actions) => actions.setRating(side.uri, 4));
    const { imageUrl: _none, trackCount: _count, ...given } = { ...side.details, name };
    page.library = libraryWith(side, { [side.uri]: { ...given, ...ANNOTATIONS, dateCreated: NOW } });
    await spotify.answer(side.otherDetails);
    expect(page.record()).toMatchObject({ ...given, imageUrl: side.otherDetails.imageUrl });
  });

  it.each(SIDES)("a $kind without a real name takes the whole late answer", async (side) => {
    for (const placeholder of [undefined, "", side === ARTIST ? "Unknown Artist" : side === ALBUM ? "Unknown Album" : "Unknown Playlist"]) {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => actions.setRating(side.uri, 4));
      page.library = libraryWith(side, { [side.uri]: { ...side.details, name: placeholder, ...ANNOTATIONS, dateCreated: NOW } });
      await spotify.answer(side.otherDetails);
      expect(page.record()).toMatchObject(side.otherDetails);
      page.unmount();
    }
  });

  it("an album named by an edit without an image keeps that name when the late answer has no image either", async () => {
    const spotify = spotifyAnswers(ALBUM);
    const page = openSide(ALBUM);
    await page.run((actions) => actions.setRating(ALBUM.uri, 4));
    await page.run((actions) => actions.setEnergy(ALBUM.uri, 5, { ...ALBUM.details, name, imageUrl: null }));
    await spotify.answer({ ...ALBUM.otherDetails, imageUrl: null });
    expect(page.record()).toMatchObject({ name, imageUrl: null, energy: 5 });
  });
});

describe("which item an ID means", () => {
  it.each<[string, Side, string, string]>([
    ["a bare ID given to the playlist actions is a playlist", PLAYLIST, "0InventedPlaylist00001", PLAYLIST.uri],
    ["a playlist address is kept", PLAYLIST, PLAYLIST.uri, PLAYLIST.uri],
    ["an album address is kept, and saved among the playlists", ALBUM, ALBUM.uri, ALBUM.uri],
    ["a bare ID given to the artist actions is an artist", ARTIST, "0InventedArtist0000001", ARTIST.uri],
    ["an artist address is kept", ARTIST, ARTIST.uri, ARTIST.uri],
    ["any other address given to the artist actions is put after the artist prefix", ARTIST, ALBUM.uri, `spotify:artist:${ALBUM.uri}`],
    ["any other address given to the playlist actions is put after the playlist prefix", PLAYLIST, ARTIST.uri, `spotify:playlist:${ARTIST.uri}`],
  ])("%s", async (_name, side, given, uri) => {
    const spotify = spotifyAnswers(side);
    for (const edit of ["toggleTag", "addTag", "addTags", "setRating", "setEnergy"] as const) {
      const page = openSide(side);
      await page.run((actions) => edit === "addTags" ? actions.addTags(given, ["tag_mist"])
        : edit === "toggleTag" || edit === "addTag" ? actions[edit](given, "tag_mist") : actions[edit](given, 3));
      expect([edit, Object.keys(page.library.playlists), Object.keys(page.library.artists)])
        .toEqual([edit, side === ARTIST ? [] : [uri], side === ARTIST ? [uri] : []]);
      page.unmount();
    }
    const page = openSide(side, libraryWith(side, { [uri]: { ...side.details, ...ANNOTATIONS } }));
    act(() => { void page.actions.refresh(given); });
    expect(spotify.lookup.mock.calls.map(([asked]) => asked)).toEqual(Array(5).fill(uri));
    await spotify.answer(side.otherDetails, 4);
    expect(page.record(uri)?.name).toBe(side.otherDetails.name);
  });
});
