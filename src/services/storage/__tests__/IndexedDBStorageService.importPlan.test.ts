import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indexedDBStorage } from "../IndexedDBStorageService";
import { createEmptyTaxonomy } from "@/utils/tagTaxonomy";
import { getTagifyDatabaseName, setDesktopSyncConfiguration, SYNC_STORES } from "@/services/sync/SyncLocalState";
import { planImport } from "@/features/tag-data/utils/tagData.importPlan";
import type { TagDataStructure, TrackData } from "@/types/tagData";

// Invented music only.
const first = "spotify:track:inventedfirst";
const second = "spotify:track:inventedsecond";
const gone = "spotify:track:inventedgone";
const song = (tagIds: string[], dateModified: number): TrackData =>
  ({ rating: 3, energy: 4, bpm: 120, tagIds, dateCreated: 10, dateModified } as TrackData);

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  setDesktopSyncConfiguration({
    accountId: "import-plan-tests", libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
    apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example", supabasePublishableKey: "key",
    accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 60_000,
  } as Parameters<typeof setDesktopSyncConfiguration>[0]);
  await indexedDBStorage.init();
  const taxonomy = createEmptyTaxonomy();
  taxonomy.categoryOrder = ["genre"];
  taxonomy.categoriesById.genre = { id: "genre", name: "Genre", subcategoryIds: [], childIds: ["dusk", "dawn"] };
  taxonomy.tagsById = { dusk: { id: "dusk", name: "Dusk", subcategoryId: "genre" }, dawn: { id: "dawn", name: "Dawn", subcategoryId: "genre" } };
  await indexedDBStorage.saveTaxonomy(taxonomy);
  await indexedDBStorage.saveTrack(first, song(["dusk"], 100));
  await indexedDBStorage.saveTrack(second, song(["dawn"], 200));
  await indexedDBStorage.saveTrack(gone, song(["dawn"], 300));
});
afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.unstubAllGlobals(); });

async function outbox(): Promise<Array<{ id: string; type: string; uri?: string }>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(getTagifyDatabaseName());
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rows = await new Promise<Array<{ id: string; type: string; uri?: string }>>((resolve) => {
    const request = db.transaction(SYNC_STORES.OUTBOX, "readonly").objectStore(SYNC_STORES.OUTBOX).getAll();
    request.onsuccess = () => resolve(request.result);
  });
  db.close();
  return rows;
}

/** The edited file: "Dusk" renamed, one song gains a tag, one song removed. */
async function editedPlan() {
  const current = await indexedDBStorage.loadAllStrict();
  const incoming: TagDataStructure = JSON.parse(JSON.stringify(current));
  incoming.taxonomy!.tagsById.dusk.name = "Twilight";
  incoming.tracks[first] = { ...incoming.tracks[first], tagIds: ["dusk", "dawn"], dateModified: 1 };
  delete incoming.tracks[gone];
  return planImport(current, incoming);
}

it("saves only the differences, keeps each song's last-updated date and sends no whole-library replace", async () => {
  const before = new Set((await outbox()).map((intent) => intent.id));
  const plan = await editedPlan();
  await indexedDBStorage.applyImportPlan(plan, getTagifyDatabaseName());

  const saved = await indexedDBStorage.loadAllStrict();
  expect(saved.taxonomy!.tagsById.dusk.name).toBe("Twilight");
  expect(saved.tracks[first]).toMatchObject({ tagIds: ["dusk", "dawn"], dateModified: 100, dateCreated: 10 });
  expect(saved.tracks[second]).toMatchObject({ tagIds: ["dawn"], dateModified: 200 });
  expect(saved.tracks[gone]).toBeUndefined();

  const queued = (await outbox()).filter((intent) => !before.has(intent.id));
  expect(queued.map((intent) => intent.type).sort()).toEqual(["entity.delete", "entity.replace", "taxonomy.replace"]);
  expect(queued.some((intent) => intent.type === "library.snapshot")).toBe(false);
  expect(await indexedDBStorage.getImportUndo()).not.toBeNull();
});

it("saves nothing when the library changed after the preview", async () => {
  const plan = await editedPlan();
  await indexedDBStorage.saveTrack(first, song(["dusk"], 150));
  await expect(indexedDBStorage.applyImportPlan(plan, getTagifyDatabaseName())).rejects.toThrow(/library changed/);
  const saved = await indexedDBStorage.loadAllStrict();
  expect(saved.taxonomy!.tagsById.dusk.name).toBe("Dusk");
  expect(saved.tracks[gone]).toBeDefined();
  expect(await indexedDBStorage.getImportUndo()).toBeNull();
});

it("refuses to save into a different account's library", async () => {
  const plan = await editedPlan();
  await expect(indexedDBStorage.applyImportPlan(plan, "some-other-library")).rejects.toThrow(/account changed/);
});

it("undoes the import after a restart, keeping a song edited since", async () => {
  const undo = await indexedDBStorage.applyImportPlan(await editedPlan(), getTagifyDatabaseName());
  await indexedDBStorage.saveTrack(first, song(["dawn"], 999));
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();
  expect((await indexedDBStorage.getImportUndo())?.id).toBe(undo.id);

  const result = await indexedDBStorage.undoImport(undo.id, getTagifyDatabaseName());
  expect(result).toEqual({ restored: 2, kept: 1 });
  const saved = await indexedDBStorage.loadAllStrict();
  expect(saved.taxonomy!.tagsById.dusk.name).toBe("Dusk");
  expect(saved.tracks[gone]).toMatchObject({ tagIds: ["dawn"], dateModified: 300 });
  expect(saved.tracks[first]).toMatchObject({ tagIds: ["dawn"], dateModified: 999 });
  expect(await indexedDBStorage.getImportUndo()).toBeNull();
  await expect(indexedDBStorage.undoImport(undo.id, getTagifyDatabaseName())).rejects.toThrow(/can't be undone/);
});

type SmartPlaylists = NonNullable<TagDataStructure["smartPlaylists"]>;
const changeSmartPlaylists = async (change: (playlists: SmartPlaylists) => SmartPlaylists) =>
  indexedDBStorage.saveSmartPlaylists(change((await indexedDBStorage.loadAllStrict()).smartPlaylists ?? []));

it("isn't stopped by Tagify's own Smart Playlist check, before the import or before Undo", async () => {
  const smart = (playlistName: string, lastSyncAt: number, smartPlaylistTrackUris: string[]) => ({
    id: "smart_dusk", playlistId: "inventedplaylist", playlistName, isActive: true, createdAt: 10, updatedAt: 20, lastSyncAt, smartPlaylistTrackUris,
    criteria: { includeTagClauses: [["dusk"]], clauseConnectors: [], excludeTags: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null },
  }) as unknown as SmartPlaylists[number];
  await changeSmartPlaylists(() => [smart("Dusk", 1, [first])]);
  const current = await indexedDBStorage.loadAllStrict();
  expect(current.smartPlaylists).toHaveLength(1);
  const plan = planImport(current, { ...current, smartPlaylists: [{ ...current.smartPlaylists![0], playlistName: "Twilight" }] });

  // Tagify checked the playlist in Spotify while the preview was open, and again after the import.
  await changeSmartPlaylists((playlists) => playlists.map((playlist) => ({ ...playlist, lastSyncAt: 2, smartPlaylistTrackUris: [first, second] })));
  const undo = await indexedDBStorage.applyImportPlan(plan, getTagifyDatabaseName());
  await changeSmartPlaylists((playlists) => playlists.map((playlist) => ({ ...playlist, lastSyncAt: 3 })));
  expect((await indexedDBStorage.loadAllStrict()).smartPlaylists![0].playlistName).toBe("Twilight");

  expect(await indexedDBStorage.undoImport(undo.id, getTagifyDatabaseName())).toEqual({ restored: 1, kept: 0 });
  expect((await indexedDBStorage.loadAllStrict()).smartPlaylists![0]).toMatchObject({ playlistName: "Dusk", lastSyncAt: 2, smartPlaylistTrackUris: [first, second] });
});

it("still stops when the person edited a Smart Playlist after the preview", async () => {
  const smart = { id: "smart_dusk", playlistId: "", playlistName: "Dusk", isActive: false, createdAt: 10, updatedAt: 20, lastSyncAt: 0, smartPlaylistTrackUris: [], criteria: {} } as unknown as SmartPlaylists[number];
  await changeSmartPlaylists(() => [smart]);
  const current = await indexedDBStorage.loadAllStrict();
  const plan = planImport(current, { ...current, smartPlaylists: [] });
  await changeSmartPlaylists((playlists) => playlists.map((playlist) => ({ ...playlist, playlistName: "Mine now" })));
  await expect(indexedDBStorage.applyImportPlan(plan, getTagifyDatabaseName())).rejects.toThrow("changed while you were reviewing");
});

it("forgets the import once the whole library is replaced, but not when nothing was replaced", async () => {
  const undo = await indexedDBStorage.applyImportPlan(await editedPlan(), getTagifyDatabaseName());
  const library = await indexedDBStorage.loadAllStrict();
  expect(await indexedDBStorage.saveAll(library, "migration", { onlyIfEmpty: true })).toBe(false);
  expect((await indexedDBStorage.getImportUndo())?.id).toBe(undo.id);
  expect(await indexedDBStorage.saveAll(library, "reset")).toBe(true);
  expect(await indexedDBStorage.getImportUndo()).toBeNull();
});

describe("details Tagify looks up by itself", () => {
  // What the background lookup saves on a song: no dates, and BPM and key only where they were blank.
  const lookedUp = { name: "Lantern Weather", albumName: "Made-Up Album", durationMs: 201_000, releaseDate: "2024", backfillAttempts: 1, bpm: 120, camelotKey: "8A" };

  it("don't count as an edit when undoing an import", async () => {
    const undo = await indexedDBStorage.applyImportPlan(await editedPlan(), getTagifyDatabaseName());
    const imported = (await indexedDBStorage.loadAllStrict()).tracks;
    await indexedDBStorage.saveTrack(first, { ...imported[first], ...lookedUp });
    expect(await indexedDBStorage.undoImport(undo.id, getTagifyDatabaseName())).toEqual({ restored: 3, kept: 0 });
    expect((await indexedDBStorage.loadAllStrict()).tracks[first]).toMatchObject({ tagIds: ["dusk"], dateModified: 100 });
  });

  it("don't hide a BPM the person typed since the import", async () => {
    const undo = await indexedDBStorage.applyImportPlan(await editedPlan(), getTagifyDatabaseName());
    const imported = (await indexedDBStorage.loadAllStrict()).tracks;
    await indexedDBStorage.saveTrack(first, { ...imported[first], ...lookedUp, bpm: 128, memberAudio: { bpm: 128 } });
    expect(await indexedDBStorage.undoImport(undo.id, getTagifyDatabaseName())).toEqual({ restored: 2, kept: 1 });
    expect((await indexedDBStorage.loadAllStrict()).tracks[first]).toMatchObject({ tagIds: ["dusk", "dawn"], bpm: 128 });
  });

  it("don't stop an import that was already being reviewed", async () => {
    const plan = await editedPlan();
    const { tracks } = await indexedDBStorage.loadAllStrict();
    await indexedDBStorage.saveTrack(first, { ...tracks[first], ...lookedUp });
    await indexedDBStorage.applyImportPlan(plan, getTagifyDatabaseName());
    expect((await indexedDBStorage.loadAllStrict()).tracks[first].tagIds).toEqual(["dusk", "dawn"]);
  });
});
