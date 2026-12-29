import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeTagMethods } from "@/services/sync/SyncLocalState";
import type { TagDataStructure } from "@/types/tagData";
import { SIDES, SONG_URI, libraryOf, libraryWith, openSide, recordsOf, spotifyAnswers, taxonomyOf, type EntityActions, type EntityDetails } from "./entityActionSides";

// What the playlist, album and artist actions do today, through the real hooks. Written before the
// two hooks share code, so that change can be shown to alter nothing. Where the two differ, see
// useTagDataEntityActions.details.test.tsx. Invented music only.

const NOW = 50_000;
let now = NOW;
beforeEach(() => {
  now = NOW;
  window.__tagifyTagMethodNotes?.clear();
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

type Edit = (actions: EntityActions, uri: string, details?: EntityDetails) => unknown;
/** One edit through each action that can put an item in the library, and what it leaves set. */
const EDITS: Array<{ action: string; edit: Edit; sets: object; looksUp: boolean }> = [
  { action: "toggleTag", edit: (actions, uri, details) => actions.toggleTag(uri, "tag_mist", details), sets: { tagIds: ["tag_mist"] }, looksUp: true },
  { action: "addTag", edit: (actions, uri, details) => actions.addTag(uri, "tag_mist", details), sets: { tagIds: ["tag_mist"] }, looksUp: false },
  { action: "addTags", edit: (actions, uri, details) => actions.addTags(uri, ["tag_mist", "tag_squall"], details), sets: { tagIds: ["tag_mist", "tag_squall"] }, looksUp: true },
  { action: "setRating", edit: (actions, uri, details) => actions.setRating(uri, 4, details), sets: { rating: 4 }, looksUp: true },
  { action: "setEnergy", edit: (actions, uri, details) => actions.setEnergy(uri, 7, details), sets: { energy: 7 }, looksUp: true },
];
const blank = { rating: 0, energy: 0, tagIds: [] as string[] };
const KEPT = { rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: 100, dateModified: 200 };

describe.each(SIDES)("$kind", (side) => {
  const { uri, otherUri } = side;
  const saved = { ...side.details, ...KEPT };

  describe("an item that isn't in the library yet", () => {
    it.each(EDITS)("$action adds it, dated now, without waiting for its details", async ({ edit, sets, looksUp }) => {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      const before = page.library;
      await page.run((actions) => edit(actions, uri));

      const created = { ...side.noDetails, ...blank, dateCreated: NOW, dateModified: NOW };
      expect(page.record()).toStrictEqual({ ...created, ...sets });
      expect(page.shown).toBe(page.library);
      // All but addTag save a blank record first, then the edit.
      expect(page.committed()).toStrictEqual(looksUp ? [created, { ...created, ...sets }] : [{ ...created, ...sets }]);
      expect(spotify.lookup.mock.calls).toEqual(looksUp ? [[uri, { priority: "background" }]] : []);
      expect(page.library).toStrictEqual({ ...before, [side.records]: { [uri]: { ...created, ...sets } } });
      expect(page.library.tracks).toBe(before.tracks);
      expect(page.library.taxonomy).toBe(before.taxonomy);
    });

    it.each(EDITS)("$action saves the details it is given and doesn't ask Spotify", async ({ edit, sets }) => {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => edit(actions, uri, side.details));
      expect(page.record()).toStrictEqual({ ...side.details, ...blank, dateCreated: NOW, dateModified: NOW, ...sets });
      expect(spotify.lookup).not.toHaveBeenCalled();
    });

    it.each([["setRating", 0], ["setEnergy", 0]] as const)("%s to 0 adds it and takes it out again, and its details don't bring it back", async (action, value) => {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => actions[action](uri, value));
      expect(page.committed()).toStrictEqual([{ ...side.noDetails, ...blank, dateCreated: NOW, dateModified: NOW }, undefined]);
      expect(spotify.lookup).toHaveBeenCalledTimes(1);
      await spotify.answer(side.details);
      expect(recordsOf(side, page.library)).toStrictEqual({});
      expect(page.commits).toHaveLength(2);
    });

    it("addTags with nothing but tags deleted meanwhile adds nothing, with or without details", async () => {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => actions.addTags(uri, ["no-such-tag"]));
      await page.run((actions) => actions.addTags(uri, ["no-such-tag"], side.details));
      expect(recordsOf(side, page.library)).toStrictEqual({});
      expect(page.commits).toEqual([]);
      expect(spotify.lookup).not.toHaveBeenCalled();
    });
  });

  describe("an item already in the library", () => {
    const other = { ...side.otherDetails, ...KEPT };
    const open = (record: object = saved) => openSide(side, libraryWith(side, { [uri]: record, [otherUri]: other }));

    it.each([
      ["toggleTag on", (actions) => actions.toggleTag(uri, "tag_mist"), { tagIds: ["tag_gale", "tag_mist"] }],
      ["toggleTag off", (actions) => actions.toggleTag(uri, "tag_gale"), { tagIds: [] }],
      ["addTag", (actions) => actions.addTag(uri, "tag_mist"), { tagIds: ["tag_gale", "tag_mist"] }],
      ["addTags", (actions) => actions.addTags(uri, ["tag_squall", "tag_gale", "tag_mist", "tag_squall", "no-such-tag"]), { tagIds: ["tag_gale", "tag_squall", "tag_mist"] }],
      ["setRating", (actions) => actions.setRating(uri, 5), { rating: 5 }],
      ["setRating to 0", (actions) => actions.setRating(uri, 0), { rating: 0 }],
      ["setRating to the same value", (actions) => actions.setRating(uri, 2), {}],
      ["setEnergy", (actions) => actions.setEnergy(uri, 9), { energy: 9 }],
      ["setEnergy to 0", (actions) => actions.setEnergy(uri, 0), { energy: 0 }],
    ] as Array<[string, (actions: EntityActions) => unknown, object]>)("%s changes only that and the modified date, in one save", async (_name, edit, change) => {
      const spotify = spotifyAnswers(side);
      const page = open();
      const before = page.library;
      await page.run(edit);
      expect(page.record()).toStrictEqual({ ...saved, ...change, dateModified: NOW });
      expect(page.commits).toEqual([page.library]);
      expect(page.library).toStrictEqual({ ...before, [side.records]: { [uri]: page.record(), [otherUri]: other } });
      expect(page.record(otherUri)).toBe(recordsOf(side, before)[otherUri]);
      expect(recordsOf(side, before)[uri]).toStrictEqual(saved);
      expect(spotify.lookup).not.toHaveBeenCalled();
    });

    it("toggleTag off keeps the other tags in order, and on again puts the tag last", async () => {
      const page = open({ ...saved, tagIds: ["tag_gale", "tag_mist", "tag_squall"] });
      await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
      expect(page.record()?.tagIds).toEqual(["tag_gale", "tag_squall"]);
      await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
      expect(page.record()?.tagIds).toEqual(["tag_gale", "tag_squall", "tag_mist"]);
    });

    it.each([
      ["the last tag", { tagIds: ["tag_gale"] }, (actions) => actions.toggleTag(uri, "tag_gale")],
      ["the rating", { rating: 2 }, (actions) => actions.setRating(uri, 0)],
      ["the energy", { energy: 3 }, (actions) => actions.setEnergy(uri, 0)],
    ] as Array<[string, object, (actions: EntityActions) => unknown]>)("is removed when %s was all it had", async (_name, only, edit) => {
      const page = open({ ...saved, ...blank, ...only });
      await page.run(edit);
      expect(recordsOf(side, page.library)).toStrictEqual({ [otherUri]: other });
      expect(uri in recordsOf(side, page.library)).toBe(false);
      expect(page.commits).toHaveLength(1);
      expect(page.library.tracks[SONG_URI]).toBeDefined();
    });

    it.each([
      ["addTag with a tag it has", (actions) => actions.addTag(uri, "tag_gale")],
      ["addTag with a tag it has and new details", (actions) => actions.addTag(uri, "tag_gale", side.otherDetails)],
      ["addTag with an unknown tag", (actions) => actions.addTag(uri, "no-such-tag")],
      ["addTag with an unknown tag on a new item", (actions) => actions.addTag(`${uri}9`, "no-such-tag")],
      ["addTags with tags it has or that are unknown", (actions) => actions.addTags(uri, ["tag_gale", "no-such-tag"])],
      ["addTags with an empty list", (actions) => actions.addTags(uri, [])],
    ] as Array<[string, (actions: EntityActions) => unknown]>)("%s saves nothing", async (_name, edit) => {
      const spotify = spotifyAnswers(side);
      const page = open();
      const before = page.library;
      await page.run(edit);
      expect(page.commits).toEqual([]);
      expect(page.library).toBe(before);
      expect(spotify.lookup).not.toHaveBeenCalled();
    });

    describe("saved without a name", () => {
      const nameless = { ...side.noDetails, ...KEPT, tagIds: ["tag_gale"] };

      it.each(EDITS)("$action saves the edit once; only addTag doesn't ask Spotify for the details", async ({ edit, sets, looksUp }) => {
        const spotify = spotifyAnswers(side);
        const page = open({ ...nameless, tagIds: [] });
        await page.run((actions) => edit(actions, uri));
        const edited = { ...nameless, tagIds: [], ...sets, dateModified: NOW };
        expect(page.committed()).toStrictEqual([edited]);
        expect(spotify.lookup.mock.calls).toEqual(looksUp ? [[uri, { priority: "background" }]] : []);
        if (!looksUp) return;
        await spotify.answer(side.details);
        expect(page.committed()).toStrictEqual([edited, { ...edited, ...side.details }]);
      });

      it("addTags with nothing to add saves nothing but still asks Spotify; addTag doesn't", async () => {
        const spotify = spotifyAnswers(side);
        const page = open(nameless);
        await page.run((actions) => actions.addTag(uri, "tag_gale"));
        expect(spotify.lookup).not.toHaveBeenCalled();
        await page.run((actions) => actions.addTags(uri, ["tag_gale"]));
        expect(page.commits).toEqual([]);
        expect(spotify.lookup.mock.calls).toEqual([[uri, { priority: "background" }]]);
        await spotify.answer(side.details);
        expect(page.committed()).toStrictEqual([{ ...nameless, ...side.details }]);
      });

      it("prune doesn't ask Spotify for its details", async () => {
        const spotify = spotifyAnswers(side);
        const page = open(nameless);
        await page.run((actions) => actions.prune(taxonomyOf("Mist")));
        expect(page.record()).toStrictEqual({ ...nameless, tagIds: [] });
        expect(spotify.lookup).not.toHaveBeenCalled();
      });
    });

    it("toggleTag doesn't put on a tag deleted meanwhile, but still takes one off", async () => {
      const page = open();
      await page.run((actions) => actions.toggleTag(uri, "no-such-tag"));
      expect(page.commits).toEqual([]);
      const left = open({ ...saved, tagIds: ["tag_gale", "no-such-tag"] });
      await left.run((actions) => actions.toggleTag(uri, "no-such-tag"));
      expect(left.record()).toStrictEqual({ ...saved, tagIds: ["tag_gale"], dateModified: NOW });
    });

    it("toggleTag with a tag deleted meanwhile doesn't add an item that isn't in the library", async () => {
      const spotify = spotifyAnswers(side);
      const page = openSide(side);
      await page.run((actions) => actions.toggleTag(uri, "no-such-tag", side.details));
      expect(recordsOf(side, page.library)).toStrictEqual({});
      expect(spotify.lookup).not.toHaveBeenCalled();
    });

    it.each(EDITS.filter(({ action }) => action !== "addTag"))("$action with new details saves the details first, without moving the item, then the edit", async ({ edit, sets }) => {
      const spotify = spotifyAnswers(side);
      const page = open({ ...saved, tagIds: [] });
      await page.run((actions) => edit(actions, uri, side.otherDetails));
      const detailed = { ...page.record(), ...KEPT, tagIds: [] };
      expect(page.committed()).toStrictEqual([detailed, { ...detailed, ...sets, dateModified: NOW }]);
      expect(page.record()?.name).toBe(side.otherDetails.name);
      expect(spotify.lookup).not.toHaveBeenCalled();
    });

    it("addTags with nothing new to add still saves new details, without moving the item", async () => {
      const page = open();
      await page.run((actions) => actions.addTags(uri, ["tag_gale"], side.otherDetails));
      expect(page.commits).toHaveLength(1);
      expect(page.record()).toMatchObject({ name: side.otherDetails.name, ...KEPT });
    });

    it("addTag ignores new details", async () => {
      const page = open();
      await page.run((actions) => actions.addTag(uri, "tag_mist", side.otherDetails));
      expect(page.record()).toStrictEqual({ ...saved, tagIds: ["tag_gale", "tag_mist"], dateModified: NOW });
    });

    it.each([undefined, 0])("a missing date added (%s) is filled in by every edit", async (dateCreated) => {
      for (const { action, edit } of EDITS) {
        const page = open({ ...saved, dateCreated });
        await page.run((actions) => edit(actions, uri));
        expect([action, page.record()?.dateCreated, page.record()?.dateModified]).toEqual([action, NOW, NOW]);
        page.unmount();
      }
    });
  });

  it("notes a tag put on or taken off as typed, on the item itself, and nothing for a rating or energy", async () => {
    spotifyAnswers(side);
    const page = openSide(side, libraryWith(side, { [uri]: saved }));
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    expect(takeTagMethods(uri, ["tag_gale"], ["tag_gale", "tag_mist"])).toEqual({ tag_mist: "typed" });
    await page.run((actions) => actions.toggleTag(uri, "tag_gale"));
    expect(takeTagMethods(uri, ["tag_gale", "tag_mist"], ["tag_mist"])).toEqual({ tag_gale: "typed" });
    // Taking off the last tag of an item with nothing else removes it; that is still noted.
    await page.run((actions) => actions.setRating(uri, 0));
    await page.run((actions) => actions.setEnergy(uri, 0));
    expect(window.__tagifyTagMethodNotes?.size).toBe(0);
    await page.run((actions) => actions.toggleTag(uri, "tag_mist"));
    expect(page.record()).toBeUndefined();
    expect(takeTagMethods(uri, ["tag_mist"], [])).toEqual({ tag_mist: "typed" });
    await page.run((actions) => actions.addTag(uri, "tag_squall"));
    expect(takeTagMethods(uri, [], ["tag_squall"])).toEqual({ tag_squall: "typed" });
    await page.run((actions) => actions.addTags(uri, ["tag_squall", "tag_gale", "tag_mist"]));
    expect(takeTagMethods(uri, ["tag_squall"], ["tag_squall", "tag_gale", "tag_mist"])).toEqual({ tag_gale: "typed", tag_mist: "typed" });
    expect(window.__tagifyTagMethodNotes?.size).toBe(0);
  });

  it("keeps two edits made in the same moment, and every action returns nothing", async () => {
    spotifyAnswers(side);
    const page = openSide(side);
    const returned: unknown[] = [];
    act(() => {
      returned.push(page.actions.addTag(uri, "tag_gale"), page.actions.addTags(uri, ["tag_mist"]));
      returned.push(page.actions.toggleTag(uri, "tag_squall"), page.actions.setRating(uri, 4), page.actions.setEnergy(uri, 7), page.actions.prune(page.library.taxonomy));
    });
    // Already in the library before anything is waited for.
    expect(page.record()).toMatchObject({ tagIds: ["tag_gale", "tag_mist", "tag_squall"], rating: 4, energy: 7 });
    expect(returned.map((value) => (value instanceof Promise ? "promise" : value))).toEqual([undefined, undefined, "promise", "promise", "promise", undefined]);
    expect(await Promise.all(returned)).toEqual(returned.map(() => undefined));
  });

  it("sends no Tagify event and shows no message itself", async () => {
    const spotify = spotifyAnswers(side);
    const dispatch = vi.spyOn(window, "dispatchEvent");
    const notify = vi.spyOn(Spicetify, "showNotification");
    notify.mockClear();
    const page = openSide(side);
    for (const { edit } of EDITS) await page.run((actions) => edit(actions, uri));
    await spotify.answer(side.details);
    await page.run((actions) => { void actions.refresh(uri); });
    await spotify.answer(side.otherDetails, 1);
    await page.run((actions) => actions.prune(taxonomyOf("Gale")));
    expect(page.record()?.name).toBe(side.otherDetails.name);
    expect(dispatch.mock.calls.filter(([event]) => event.type.startsWith("tagify:"))).toEqual([]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("prune takes off tags the new tag list lacks and removes items left with nothing, without moving the rest", async () => {
    const spotify = spotifyAnswers(side);
    const [tagless, untouched] = [`${uri}8`, `${uri}9`];
    const initial = libraryWith(side, {
      [uri]: { ...saved, tagIds: ["tag_squall", "tag_gale", "tag_mist"] }, [otherUri]: { ...saved, ...blank, tagIds: ["tag_gale"] },
      [tagless]: { ...saved, ...blank, tagIds: ["tag_gale"], rating: 5 }, [untouched]: { ...saved, tagIds: ["tag_mist"] },
    });
    const page = openSide(side, initial);
    await page.run((actions) => actions.prune(taxonomyOf("Mist", "Squall")));
    expect(page.library).toStrictEqual({ ...initial, [side.records]: {
      [uri]: { ...saved, tagIds: ["tag_squall", "tag_mist"] }, [tagless]: { ...saved, ...blank, rating: 5 }, [untouched]: { ...saved, tagIds: ["tag_mist"] },
    } });
    expect(page.shown).toBe(page.library);
    // The tag list itself isn't changed, and it works from React's copy of the library.
    expect(page.library.taxonomy).toBe(initial.taxonomy);
    expect([page.commits.length, page.updaters]).toEqual([0, 1]);
    // Every record is a new object, even one that didn't change.
    expect(page.record(untouched)).not.toBe(recordsOf(side, initial)[untouched]);
    expect(spotify.lookup).not.toHaveBeenCalled();
    expect(window.__tagifyTagMethodNotes?.size ?? 0).toBe(0);
  });

  it("findTagName gives the shown library's name for a tag, or an empty string", async () => {
    const page = openSide(side);
    expect([page.actions.findTagName("tag_mist"), page.actions.findTagName("no-such-tag")]).toEqual(["Mist", ""]);
    page.library = { ...page.library, taxonomy: taxonomyOf("Fog") };
    expect(page.actions.findTagName("tag_fog")).toBe("");
  });

  it("keeps the same functions between renders: only findTagName follows the tag list", () => {
    const initial = libraryOf();
    const first = { tagData: initial, setTagData: vi.fn(), latestTagDataRef: { current: initial } };
    const { result, rerender } = renderHook((props: typeof first) => side.useActions(props), { initialProps: first });
    const changed = (props: typeof first) => {
      const before = result.current;
      rerender(props);
      return (Object.keys(before) as Array<keyof EntityActions>).filter((name) => before[name] !== result.current[name]).sort();
    };
    const edits = ["addTag", "addTags", "prune", "refresh", "setEnergy", "setRating", "toggleTag"];
    expect(changed({ ...first })).toEqual([]);
    expect(changed({ ...first, tagData: { ...initial, [side.records]: { [uri]: saved } } as TagDataStructure })).toEqual([]);
    const renamed = { ...first, tagData: { ...initial, taxonomy: taxonomyOf("Fog") } };
    expect(changed(renamed)).toEqual(["findTagName"]);
    expect(result.current.findTagName("tag_fog")).toBe("Fog");
    const otherSetter = { ...renamed, setTagData: vi.fn() };
    expect(changed(otherSetter)).toEqual(edits);
    expect(changed({ ...otherSetter, latestTagDataRef: { current: initial } })).toEqual(edits);
  });
});
