import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { flushLocalPersistence, getTagifyDatabaseName, setDesktopSyncConfiguration, SYNC_STORES } from "@/services/sync/SyncLocalState";
import type { TagDataStructure } from "@/types/tagData";
import { useTagData } from "../useTagData";
import { ARTIST, PLAYLIST, SIDES, artistActions, libraryWith, playlistActions, recordsOf, spotifyAnswers, type EntityActions, type Side } from "./entityActionSides";

// The same actions on the page's real useTagData, with a real (in-memory) database: what is saved,
// which events follow and what waits to be sent to Community. Invented music only.

// Opening the library starts a background details check; where it lands would vary from run to run.
vi.mock("@/features/metadata-backfill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/metadata-backfill")>()),
  runMetadataBackfillOnce: async () => 0,
}));
vi.setConfig({ testTimeout: 30_000 });

const NOW = 1_800_000_000_000;
const EARLIER = NOW - 86_400_000;
const iso = (time: number) => new Date(time).toISOString();
let now = NOW;
let log: string[];

const connect = () => setDesktopSyncConfiguration({
  accountId: "invented-account", libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
  apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example", supabasePublishableKey: "key",
  accessToken: "token", refreshToken: "refresh", expiresAt: NOW + 60_000,
} as Parameters<typeof setDesktopSyncConfiguration>[0]);

type Waiting = Record<string, unknown> & { id: string; createdAt: number };
async function readOutbox(): Promise<Waiting[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(getTagifyDatabaseName());
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rows = await new Promise<Waiting[]>((resolve, reject) => {
    const request = db.transaction(SYNC_STORES.OUTBOX, "readonly").objectStore(SYNC_STORES.OUTBOX).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return rows.sort((a, b) => a.createdAt - b.createdAt);
}
/** What saving the test's own library queued before any edit. */
let seeded = new Set<string>();
/** What the edits left waiting to be sent to Community, oldest first, without random IDs. */
const waitingForCommunity = async () => (await readOutbox()).filter(({ id }) => !seeded.has(id))
  .map(({ id: _id, batchId: _batch, createdAt: _at, ...rest }) => rest as Record<string, unknown>);

async function open(library: TagDataStructure) {
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(library)).toBe(true);
  const { result } = renderHook(() => useTagData());
  await waitFor(() => expect(result.current.isLoading).toBe(false), { timeout: 10_000 });
  seeded = new Set((await readOutbox()).map(({ id }) => id));
  log = [];
  return {
    result,
    /** Makes an edit and waits until it is saved. */
    edit: async (side: Side, change: (actions: Omit<EntityActions, "prune">) => unknown) => {
      await act(async () => { await change(side.onPage(result.current)); });
      await act(() => flushLocalPersistence());
    },
    saved: async (side: Side) => recordsOf(side, await indexedDBStorage.loadAllStrict()),
  };
}

beforeEach(() => {
  now = NOW;
  log = [];
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.clear();
  localStorage.setItem("tagify:migrationCompleted", "true");
  localStorage.setItem("tagify:autoFileBackupFrequency", "never");
  window.__tagifyTagMethodNotes?.clear();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const dispatch = window.dispatchEvent.bind(window);
  vi.spyOn(window, "dispatchEvent").mockImplementation((event) => {
    const { type, recordsAnnounced } = (event as CustomEvent).detail ?? {};
    if (event.type.startsWith("tagify:")) log.push([event.type, type, recordsAnnounced && "records sent"].filter(Boolean).join(" "));
    return dispatch(event);
  });
});
afterEach(() => {
  cleanup();
  indexedDBStorage.resetConnection();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SAVED = ["tagify:dataUpdated save"];
const SAVED_AND_QUEUED = ["tagify:syncOutboxChanged", ...SAVED];

describe.each(SIDES)("$kind", (side) => {
  const { uri } = side;
  const entity = { provider: "spotify", kind: side.kind, providerId: uri.split(":")[2] };
  const values = (rating: number | null, energy: number | null, tagIds: string[]) => ({ rating, energy, bpm: null, key: null, tagIds });

  it("saves a new item, then its details, then its removal, telling other views each time and Community what to send", async () => {
    connect();
    const spotify = spotifyAnswers(side);
    const page = await open(libraryWith(side, {}));

    await page.edit(side, (actions) => actions.toggleTag(uri, "tag_mist"));
    const created = { ...side.noDetails, rating: 0, energy: 0, tagIds: ["tag_mist"], dateCreated: NOW, dateModified: NOW };
    expect((await page.saved(side))[uri]).toEqual(created);
    expect(log).toEqual(SAVED_AND_QUEUED);
    const added = {
      type: "entity.replace", entity, base: values(null, null, []),
      desired: { ...values(null, null, ["tag_mist"]), createdAt: iso(NOW), modifiedAt: iso(NOW), tagMethods: { tag_mist: "typed" }, memberAudioOnly: true },
    };
    expect(await waitingForCommunity()).toEqual([added]);

    // Details never reach Community, but saving them queues an entry that changes nothing.
    log = [];
    now += 1_000;
    await spotify.answer(side.details);
    await act(() => flushLocalPersistence());
    expect((await page.saved(side))[uri]).toEqual({ ...created, ...side.details });
    expect(log).toEqual(SAVED_AND_QUEUED);
    const detailsOnly = {
      type: "entity.replace", entity, base: values(null, null, ["tag_mist"]),
      desired: { ...values(null, null, ["tag_mist"]), createdAt: iso(NOW), modifiedAt: iso(NOW), memberAudioOnly: true },
    };
    expect(await waitingForCommunity()).toEqual([added, detailsOnly]);

    log = [];
    await page.edit(side, (actions) => actions.toggleTag(uri, "tag_mist"));
    expect(await page.saved(side)).toEqual({});
    expect(log).toEqual(SAVED_AND_QUEUED);
    const queued = await waitingForCommunity();
    expect(queued.slice(0, 2)).toEqual([added, detailsOnly]);
    expect(queued.slice(2)).toEqual([{ type: "entity.delete", entity, base: values(null, null, ["tag_mist"]) }]);
    expect(spotify.lookup).toHaveBeenCalledTimes(1);
  });

  it("changes a saved item and sends only the new values, with nothing sent when no account is connected", async () => {
    const record = { ...side.details, rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: EARLIER, dateModified: EARLIER };
    const page = await open(libraryWith(side, { [uri]: record }));
    await page.edit(side, (actions) => actions.setEnergy(uri, 6));
    expect((await page.saved(side))[uri]).toEqual({ ...record, energy: 6, dateModified: NOW });
    expect(log).toEqual(SAVED);
    expect(await waitingForCommunity()).toEqual([]);
  });

  it.each([
    ["setRating", (actions) => actions.setRating(uri, 5), { rating: 5 }, undefined],
    ["setEnergy", (actions) => actions.setEnergy(uri, 6), { energy: 6 }, undefined],
    ["addTag", (actions) => actions.addTag(uri, "tag_mist"), { tagIds: ["tag_gale", "tag_mist"] }, { tag_mist: "typed" }],
    ["addTags", (actions) => actions.addTags(uri, ["tag_squall", "tag_mist"]), { tagIds: ["tag_gale", "tag_squall", "tag_mist"] }, { tag_mist: "typed", tag_squall: "typed" }],
  ] as Array<[string, (actions: Omit<EntityActions, "prune">) => unknown, Partial<{ rating: number; energy: number; tagIds: string[] }>, object | undefined]>)(
    "%s on a saved item queues one change for Community", async (_name, change, sets, tagMethods) => {
      connect();
      const record = { ...side.details, rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: EARLIER, dateModified: EARLIER };
      const page = await open(libraryWith(side, { [uri]: record }));
      await page.edit(side, change);
      const after = { ...record, ...sets, dateModified: NOW };
      expect((await page.saved(side))[uri]).toEqual(after);
      expect(log).toEqual(SAVED_AND_QUEUED);
      expect(await waitingForCommunity()).toEqual([{
        type: "entity.replace", entity, base: values(2, 3, ["tag_gale"]),
        desired: { ...values(after.rating, after.energy, [...after.tagIds].sort()), createdAt: iso(EARLIER), modifiedAt: iso(NOW), ...(tagMethods ? { tagMethods } : {}), memberAudioOnly: true },
      }]);
    });

  it("a refresh saves the new details without changing the dates", async () => {
    const spotify = spotifyAnswers(side);
    const record = { ...side.details, rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: EARLIER, dateModified: EARLIER };
    const page = await open(libraryWith(side, { [uri]: record }));
    act(() => { void side.onPage(page.result.current).refresh(uri); });
    await spotify.answer(side.otherDetails);
    await act(() => flushLocalPersistence());
    expect((await page.saved(side))[uri]).toMatchObject({ name: side.otherDetails.name, rating: 2, energy: 3, tagIds: ["tag_gale"], dateCreated: EARLIER, dateModified: EARLIER });
    expect(log).toEqual(SAVED);
  });
});

it("a playlist and an artist edited in the same moment are saved together, with one save event", async () => {
  connect();
  const page = await open(libraryWith(PLAYLIST, {}));
  await act(async () => {
    artistActions(page.result.current).addTag(ARTIST.uri, "tag_gale", ARTIST.details);
    playlistActions(page.result.current).addTag(PLAYLIST.uri, "tag_mist", PLAYLIST.details);
  });
  await act(() => flushLocalPersistence());
  expect((await page.saved(PLAYLIST))[PLAYLIST.uri]).toMatchObject({ name: PLAYLIST.details.name, tagIds: ["tag_mist"] });
  expect((await page.saved(ARTIST))[ARTIST.uri]).toMatchObject({ name: ARTIST.details.name, tagIds: ["tag_gale"] });
  // Playlists are written before artists.
  expect(log).toEqual(["tagify:syncOutboxChanged", "tagify:syncOutboxChanged", "tagify:dataUpdated save"]);
  expect((await waitingForCommunity()).map(({ entity }) => (entity as { kind: string }).kind)).toEqual(["playlist", "artist"]);
});

it("the page offers every playlist and artist action but prune", async () => {
  const { result } = await open(libraryWith(PLAYLIST, {}));
  expect(Object.keys(result.current).filter((name) => /playlist|artist/i.test(name)).sort()).toEqual([
    "addTagArtist", "addTagPlaylist", "addTagsArtist", "addTagsPlaylist", "applyShortcutArtistUpdate", "applyShortcutPlaylistUpdate",
    "findArtistTagName", "findPlaylistTagName", "refreshArtistMetadata", "refreshPlaylistMetadata", "setArtistEnergy", "setArtistRating",
    "setPlaylistEnergy", "setPlaylistRating", "toggleTagArtist", "toggleTagPlaylist",
  ]);
});
