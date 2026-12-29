import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName, registerLocalPersistenceFlusher, setLocalPersistencePaused, setDesktopSyncConfiguration } from "@/services/sync/SyncLocalState";
import { savePrivateNote } from "@/services/sync/PrivateNotes";
import { spotifyApiService } from "@/services/SpotifyApiService";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { buildTaxonomyFromCategoryTree, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import { useTagData, type PreparedImport, type ReadyImport } from "../useTagData";

// What backup, import, undo and reset do today, seen from outside `useTagData`: files downloaded,
// records saved, events sent, messages shown, and the order of all of it. Written before that code
// moves out of the hook, so the move can be shown to change nothing. Invented music only.

// Opening the library starts a background check that notes on each song when its details were looked
// up. It is not part of these flows, and where it lands would vary from run to run.
vi.mock("@/features/metadata-backfill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/metadata-backfill")>()),
  runMetadataBackfillOnce: async () => 0,
}));

const one = `spotify:track:${"1".repeat(22)}`;
const two = `spotify:track:${"2".repeat(22)}`;
const three = `spotify:track:${"3".repeat(22)}`;
const playlistUri = `spotify:playlist:${"4".repeat(22)}`;
const artistUri = `spotify:artist:${"5".repeat(22)}`;
const SORT = "tagify:trackListSortBy";
const FREQUENCY = "tagify:autoFileBackupFrequency";

const taxonomy = buildTaxonomyFromCategoryTree([
  { id: "weather", name: "Weather", subcategories: [{ id: "storm", name: "Storm", tags: [{ id: "gale", name: "Gale" }, { id: "squall", name: "Squall" }] }] },
]);
const [gale, squall] = Object.keys(taxonomy.tagsById);
const song = (name: string, dateModified: number, tagIds: string[]): TrackData => ({
  name, artists: "Made-Up Artist", rating: 3, energy: 4, bpm: 120, tagIds, dateCreated: 10, dateModified,
});
const smartPlaylist: SmartPlaylistCriteria = {
  id: "invented-smart", playlistId: "invented-playlist", playlistName: "Invented smart playlist",
  criteria: {
    includeTagClauses: [], clauseConnectors: [], ratingFilters: [5],
    energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
  },
  isActive: false, createdAt: 1, updatedAt: 1, lastSyncAt: 1, smartPlaylistTrackUris: [],
};
const library: TagDataStructure = {
  schemaVersion: TAG_DATA_SCHEMA_VERSION,
  taxonomy,
  tracks: { [one]: song("Lantern Weather", 1_000, [gale]), [two]: song("Slow Kindling", 2_000, [gale, squall]) },
  playlists: { [playlistUri]: { rating: 4, energy: 2, tagIds: [squall], dateCreated: 20, dateModified: 3_000 } },
  artists: { [artistUri]: { rating: 5, energy: 1, tagIds: [gale], dateCreated: 30, dateModified: 4_000 } },
  smartPlaylists: [smartPlaylist],
};
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

const datesOf = (data: TagDataStructure) => Object.fromEntries(
  [data.tracks, data.playlists, data.artists].flatMap((records) =>
    Object.entries(records).map(([uri, record]) => [uri, [record.dateCreated, record.dateModified]])));
const libraryDates = { [one]: [10, 1_000], [two]: [10, 2_000], [playlistUri]: [20, 3_000], [artistUri]: [30, 4_000] };

const saved = () => indexedDBStorage.loadAllStrict();
const noteText = async (uri: string) => (await indexedDBStorage.getPrivateNotes()).find((note) => note.uri === uri)?.text ?? "";

/** Files, saves, Tagify events and messages, in the order they happened. */
let log: string[];
let downloads: Array<{ name: string; blob: Blob }>;

const readBlob = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
});
const downloaded = async (index = downloads.length - 1) => JSON.parse(await readBlob(downloads[index].blob));

function watch() {
  let blob = new Blob();
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => { blob = value as Blob; return "blob:invented"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob });
    log.push(`file ${this.download.replace(/-\d{4}-\d\d-\d\d.*$/, "")}`);
  });
  const dispatch = window.dispatchEvent.bind(window);
  vi.spyOn(window, "dispatchEvent").mockImplementation((event) => {
    const type = (event as CustomEvent).detail?.type;
    if (event.type.startsWith("tagify:")) log.push(`event ${event.type}${type ? ` (${type})` : ""}`);
    return dispatch(event);
  });
  vi.spyOn(Spicetify, "showNotification").mockImplementation((message: unknown, isError?: boolean) => {
    log.push(`${isError ? "error" : "message"} ${String(message)}`);
  });
  const saveAll = indexedDBStorage.saveAll.bind(indexedDBStorage);
  vi.spyOn(indexedDBStorage, "saveAll").mockImplementation((data, reason, options) => {
    log.push(`save whole library (${reason ?? "import"})`);
    return saveAll(data, reason, options);
  });
  const applyImportPlan = indexedDBStorage.applyImportPlan.bind(indexedDBStorage);
  vi.spyOn(indexedDBStorage, "applyImportPlan").mockImplementation((...args) => {
    log.push("save differences");
    return applyImportPlan(...args);
  });
  const undoImport = indexedDBStorage.undoImport.bind(indexedDBStorage);
  vi.spyOn(indexedDBStorage, "undoImport").mockImplementation((...args) => {
    log.push("undo differences");
    return undoImport(...args);
  });
  const restoreCommunity = indexedDBStorage.restoreCommunityBackupState.bind(indexedDBStorage);
  vi.spyOn(indexedDBStorage, "restoreCommunityBackupState").mockImplementation((state) => {
    log.push("save Community details");
    return restoreCommunity(state);
  });
}

async function openLibrary() {
  const { result } = renderHook(() => useTagData());
  await waitFor(() => expect(result.current.isLoading).toBe(false), { timeout: 10_000 });
  log = [];
  downloads = [];
  return result;
}
type Hook = Awaited<ReturnType<typeof openLibrary>>;

const prepare = async (hook: Hook, file: unknown): Promise<PreparedImport> => {
  let prepared!: PreparedImport;
  await act(async () => { prepared = await hook.current.prepareImport(file); });
  return prepared;
};
const prepareReady = async (hook: Hook, file: unknown): Promise<ReadyImport> => {
  const prepared = await prepare(hook, file);
  if (prepared.kind !== "ready") throw new Error(prepared.problems.join(" "));
  return prepared;
};
const confirm = async (hook: Hook, prepared: ReadyImport): Promise<string> => {
  let undoId = "";
  await act(async () => { ({ undoId } = await hook.current.confirmImport(prepared)); });
  return undoId;
};
/** Runs a call that must fail and gives its message. */
const failure = async (run: () => Promise<unknown>): Promise<string> => {
  let caught: unknown;
  await act(async () => { caught = await run().then(() => null, (error) => error); });
  expect(caught).toBeInstanceOf(Error);
  return (caught as Error).message;
};
const envelope = (tagData: unknown, extra: object = {}) => ({
  format: "tagify-backup", envelopeVersion: 2, exportedAt: "2026-10-05T00:00:00.000Z", tagifyVersion: "3.0.0",
  tagData, community: { publicationPolicy: null, ownerIdentityMapping: null, installations: [] }, ...extra,
});
/** A backup with one song changed, one removed and one new, plus a note, a setting and a Community detail. */
const fullBackup = () => envelope({
  ...copy(library),
  tracks: { [one]: song("Lantern Weather", 50, [gale, squall]), [three]: song("Paper Harbor", 60, [squall]) },
}, {
  community: { publicationPolicy: { invented: true }, ownerIdentityMapping: null, installations: [] },
  privateNotes: { [one]: { text: "Note from the file" } },
  appState: { preferences: { [SORT]: "rating", [FREQUENCY]: "never" } },
});
const refuseToSaveSort = () => {
  const write = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
    if (key === SORT) throw new DOMException("full", "QuotaExceededError");
    write(key, value);
  });
};
const connectAccount = (accountId: string) => setDesktopSyncConfiguration({
  accountId, libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
  apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example", supabasePublishableKey: "key",
  accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 60_000,
} as Parameters<typeof setDesktopSyncConfiguration>[0]);

const SAFETY_COPY = ["message Your current library was saved to Downloads first"];
const COPY_FAILED = "Tagify couldn't save a copy of your current library first, so nothing was changed. Please try again.";
const ACCOUNT_CHANGED = "Your Spotify account changed. Return to the account where you started importing your backup.";
const SETTINGS_WAITING = "error Everything is saved except your settings, because Tagify couldn't save them right now. It will try again the next time you open Tagify.";
const NOTES_EVENTS = ["event tagify:privateNotesChanged", "event tagify:syncOutboxChanged"];
const SETTINGS_EVENTS = ["event tagify:durableStateRestored", "event tagify:settingsChanged", "event tagify:keyboardSettingsChanged"];

vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.clear();
  localStorage.setItem("tagify:migrationCompleted", "true");
  localStorage.setItem(FREQUENCY, "never");
  localStorage.setItem(SORT, "title");
  log = [];
  downloads = [];
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(copy(library))).toBe(true);
  await savePrivateNote(two, "Note kept here", "");
  vi.spyOn(spotifyApiService, "getAllUserPlaylistReferencesStrict").mockResolvedValue([
    { playlistId: smartPlaylist.playlistId, playlistName: smartPlaylist.playlistName },
  ]);
  vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockResolvedValue([]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  watch();
});

afterEach(() => {
  cleanup();
  indexedDBStorage.resetConnection();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("exporting a backup", () => {
  it("downloads one dated file with the library, notes, settings and Community details", async () => {
    const hook = await openLibrary();
    await act(() => hook.current.exportTagData());

    expect(log).toEqual(["file tagify-backup", "message Backup saved to Downloads folder"]);
    expect(downloads[0].name).toMatch(/^tagify-backup-\d{4}-\d\d-\d\d\.json$/);
    const file = await downloaded();
    expect(Object.keys(file)).toEqual([
      "format", "envelopeVersion", "exportedAt", "tagifyVersion", "tagData", "community", "appState", "privateNotes",
    ]);
    expect(file).toMatchObject({ format: "tagify-backup", envelopeVersion: 2 });
    expect(Object.keys(file.tagData).sort()).toEqual(["artists", "playlists", "schemaVersion", "smartPlaylists", "taxonomy", "tracks"]);
    expect(file.tagData.tracks).toEqual(library.tracks);
    expect(file.tagData.playlists).toMatchObject(library.playlists);
    expect(file.tagData.artists).toMatchObject(library.artists);
    expect(file.tagData.smartPlaylists).toMatchObject([smartPlaylist]);
    expect(Object.values(file.tagData.taxonomy.tagsById as Record<string, { name: string }>).map(({ name }) => name)).toEqual(["Gale", "Squall"]);
    expect(file.community).toEqual({ publicationPolicy: null, ownerIdentityMapping: null, installations: [] });
    expect(file.privateNotes).toEqual({ [two]: { text: "Note kept here" } });
    expect(file.appState).toEqual({ "filter-formulas": {}, "playlist-rules": null, preferences: { [SORT]: "title", [FREQUENCY]: "never" } });
  });

  it.each([
    ["the library can't be read", () => vi.spyOn(indexedDBStorage, "loadAllStrict").mockRejectedValue(new Error("closed"))],
    ["the notes can't be read", () => vi.spyOn(indexedDBStorage, "getPrivateNotes").mockRejectedValue(new Error("closed"))],
  ])("says so and doesn't throw when %s", async (_name, breakStorage) => {
    const hook = await openLibrary();
    breakStorage();
    await act(() => hook.current.exportTagData());
    expect(log).toEqual(["error Failed to export backup"]);
  });

  it("includes an edit that is still waiting to be saved", async () => {
    const hook = await openLibrary();
    await act(async () => {
      void hook.current.setRating(one, 5);
      await hook.current.exportTagData();
    });
    expect(hook.current.tagData.tracks[one].rating).toBe(5);
    expect((await downloaded(0)).tagData.tracks[one].rating).toBe(5);
    expect((await downloaded(0)).tagData.tracks[two]).toEqual(library.tracks[two]);
  });

  it("still downloads the saved library, then warns, when an edit waiting to be saved can't be saved", async () => {
    const hook = await openLibrary();
    const stop = registerLocalPersistenceFlusher(async () => { throw new Error("The waiting edit could not be saved"); });
    await act(() => hook.current.exportTagData());
    stop();
    expect(log).toEqual([
      "file tagify-backup",
      "error Backup saved to Downloads folder, but your latest changes couldn't be saved first and may be missing from the file.",
    ]);
    expect((await downloaded(0)).tagData.tracks).toEqual(library.tracks);
  });

  it("reports plain success while saving is paused and nothing is waiting", async () => {
    const hook = await openLibrary();
    setLocalPersistencePaused(true);
    try {
      await act(() => hook.current.exportTagData());
    } finally {
      setLocalPersistencePaused(false);
    }
    expect(log).toContain("message Backup saved to Downloads folder");
  });

  it("downloads nothing when neither saving nor reading works", async () => {
    const hook = await openLibrary();
    vi.spyOn(indexedDBStorage, "loadAllStrict").mockRejectedValue(new Error("closed"));
    const stop = registerLocalPersistenceFlusher(async () => { throw new Error("The waiting edit could not be saved"); });
    await act(() => hook.current.exportTagData());
    stop();
    expect(log).toEqual(["error Failed to export backup"]);
  });

  it("exportData describes the library on screen, edits waiting to be saved included", async () => {
    const hook = await openLibrary();
    await act(async () => { void hook.current.setRating(one, 5); });
    expect(hook.current.exportData().tracks[one]).toMatchObject({ rating: 5 });
    expect(log.filter((entry) => entry.startsWith("file"))).toEqual([]);
  });
});

describe("importing a file that replaces the library (import guardrails off)", () => {
  it("saves a copy, replaces the library, then restores details, in this order", async () => {
    const hook = await openLibrary();
    await act(() => hook.current.importTagData(fullBackup()));

    expect(log).toEqual([
      "file tagify-before-import", ...SAFETY_COPY,
      "save whole library (import)",
      "event tagify:smartPlaylistsUpdated",
      "save Community details",
      ...NOTES_EVENTS,
      ...SETTINGS_EVENTS,
      "event tagify:dataUpdated (import)",
      "message Imported 2 tracks and 1 playlists, 1 artists, and 1 smart playlists successfully!",
    ]);
    const copyFile = await downloaded(0);
    expect(copyFile.tagData.tracks).toEqual(library.tracks);
    expect(copyFile.privateNotes).toEqual({ [two]: { text: "Note kept here" } });
    expect(copyFile.appState.preferences[SORT]).toBe("title");

    const after = await saved();
    // The whole library is the file's, with the file's dates.
    expect(Object.keys(after.tracks)).toEqual([one, three]);
    expect(datesOf(after)).toEqual({ [one]: [10, 50], [three]: [10, 60], [playlistUri]: [20, 3_000], [artistUri]: [30, 4_000] });
    expect(hook.current.tagData).toEqual(after);
    expect(await noteText(one)).toBe("Note from the file");
    expect(await noteText(two)).toBe("");
    expect(localStorage.getItem(SORT)).toBe("rating");
    expect(await indexedDBStorage.getCommunityPublicationPolicy()).toMatchObject({ invented: true });
  });

  it("leaves notes, settings and Community details alone when the file has none", async () => {
    const hook = await openLibrary();
    await act(() => hook.current.importTagData(copy(library)));
    expect(log).toEqual([
      "file tagify-before-import", ...SAFETY_COPY, "save whole library (import)", "event tagify:smartPlaylistsUpdated",
      "event tagify:dataUpdated (import)",
      "message Imported 2 tracks and 1 playlists, 1 artists, and 1 smart playlists successfully!",
    ]);
    expect(await noteText(two)).toBe("Note kept here");
    expect(localStorage.getItem(SORT)).toBe("title");
  });

  it.each([
    ["not an object", "words", "Invalid backup file format"],
    ["an unrelated file", { hello: "there" }, "Invalid backup file format"],
    ["Smart Playlists that aren't a list", { ...library, smartPlaylists: "broken" }, "Invalid smart playlist data in backup file"],
    ["an unknown file version", { ...envelope(library), envelopeVersion: 3 }, "Unsupported Tagify backup envelope version"],
    ["a library from a newer Tagify", { ...library, schemaVersion: TAG_DATA_SCHEMA_VERSION + 1 }, "This backup was made by a newer version of Tagify. Update Tagify, then import it again."],
    ["damaged settings", envelope(library, { appState: "broken" }), "The file's saved settings are damaged."],
  ])("refuses %s before saving a copy or changing anything", async (_name, file, message) => {
    const hook = await openLibrary();
    expect(await failure(() => hook.current.importTagData(file))).toBe(message);
    expect(log).toEqual([`error ${message}`]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("changes nothing when the copy of the current library can't be saved", async () => {
    const hook = await openLibrary();
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("no downloads"); });
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe(COPY_FAILED);
    expect(log).toEqual([`error ${COPY_FAILED}`]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("puts an edit that was waiting to be saved in the copy", async () => {
    const hook = await openLibrary();
    await act(async () => {
      void hook.current.setRating(one, 5);
      await hook.current.importTagData(copy(library));
    });
    expect((await downloaded(0)).tagData.tracks[one].rating).toBe(5);
    expect(hook.current.tagData.tracks[one].rating).toBe(3);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("puts an edit made while Spotify answers in the copy, then replaces it", async () => {
    const hook = await openLibrary();
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockImplementation(async () => {
      void hook.current.setRating(two, 1);
      return [];
    });
    await act(() => hook.current.importTagData(copy(library)));
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect((await downloaded(0)).tagData.tracks[two].rating).toBe(1);
    expect(hook.current.tagData.tracks[two].rating).toBe(3);
    expect((await saved()).tracks[two].rating).toBe(3);
  });

  it("keeps an edit made while Spotify answers to a part the file doesn't have", async () => {
    const hook = await openLibrary();
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockImplementation(async () => {
      void hook.current.setArtistRating(artistUri, 1);
      return [];
    });
    const { artists: _artists, ...withoutArtists } = copy(library);
    await act(() => hook.current.importTagData(withoutArtists));
    expect((await saved()).artists[artistUri].rating).toBe(1);
    expect(hook.current.tagData.artists[artistUri].rating).toBe(1);
  });

  it("stops before replacing the library when the account changes while Spotify answers", async () => {
    const hook = await openLibrary();
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockImplementation(async () => {
      connectAccount("another-invented-account");
      return [];
    });
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe(ACCOUNT_CHANGED);
    expect(log.filter((entry) => entry.startsWith("save") || entry.includes("dataUpdated"))).toEqual([]);
  });

  it("says the import failed when the library can't be written, and keeps showing the current one", async () => {
    const hook = await openLibrary();
    vi.mocked(indexedDBStorage.saveAll).mockResolvedValue(false);
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe("Failed to save imported data to storage");
    expect(log).toEqual(["file tagify-before-import", ...SAFETY_COPY, "error Failed to save imported data to storage"]);
    expect(hook.current.tagData.tracks).toEqual(library.tracks);
  });

  it("a failed Community restore still puts notes and settings in place and tells other views, then says what is missing", async () => {
    const hook = await openLibrary();
    vi.mocked(indexedDBStorage.restoreCommunityBackupState).mockResolvedValue(false);
    const message = "Tag data imported, but Community provenance could not be restored";
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe(message);
    expect(Object.keys((await saved()).tracks)).toEqual([one, three]);
    expect(Object.keys(hook.current.tagData.tracks)).toEqual([one, three]);
    expect(log).toContain("event tagify:dataUpdated (import)");
    expect(log.at(-1)).toBe(`error ${message}`);
    expect(log.filter((entry) => entry.includes("successfully"))).toEqual([]);
    expect(await noteText(one)).toBe("Note from the file");
    expect(localStorage.getItem(SORT)).toBe("rating");
  });
});

describe("importing a file after a preview (import guardrails on)", () => {
  it("prepares without saving, downloading or announcing anything", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    expect(log).toEqual([]);
    expect(prepared.databaseName).toBe(getTagifyDatabaseName());
    expect(prepared.notes).toEqual([]);
    expect(prepared.backupData).toEqual(fullBackup());
    expect(prepared.plan.summary).toMatchObject({
      songsAdded: 1, songsRemoved: 1, songsGainingTags: 1, notesAdded: 1, notesRemoved: 1, settingsChanged: true, communityChanged: true,
    });
    expect((await saved()).tracks).toEqual(library.tracks);
    expect(hook.current.tagData.tracks).toEqual(library.tracks);
  });

  it("saves a copy, saves the differences, then finishes settings and tells other views, in this order", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));

    expect(log).toEqual([
      "file tagify-before-import", ...SAFETY_COPY,
      "save differences",
      "event tagify:smartPlaylistsUpdated",
      ...SETTINGS_EVENTS,
      ...NOTES_EVENTS,
      "event tagify:dataUpdated (import)",
    ]);
    expect(undoId).toBe((await indexedDBStorage.getImportUndo())?.id);
    const after = await saved();
    // A song that was already here keeps its own dates; only the new one has the file's.
    expect(after.tracks[one].tagIds).toEqual([gale, squall]);
    expect(datesOf(after)).toEqual({ [one]: [10, 1_000], [three]: [10, 60], [playlistUri]: [20, 3_000], [artistUri]: [30, 4_000] });
    expect(hook.current.tagData).toEqual(after);
    expect(await noteText(one)).toBe("Note from the file");
    expect(await noteText(two)).toBe("");
    expect(localStorage.getItem(SORT)).toBe("rating");
  });

  it("undoes everything the import changed, dates included", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    log = [];
    await act(() => hook.current.undoLastImport(undoId));

    expect(log).toEqual([
      "undo differences",
      "event tagify:smartPlaylistsUpdated",
      ...SETTINGS_EVENTS,
      ...NOTES_EVENTS,
      "event tagify:dataUpdated (import)",
      "message Import undone",
    ]);
    const after = await saved();
    expect(after.tracks).toEqual(library.tracks);
    expect(datesOf(after)).toEqual(libraryDates);
    expect(hook.current.tagData).toEqual(after);
    expect(await noteText(one)).toBe("");
    expect(await noteText(two)).toBe("Note kept here");
    expect(localStorage.getItem(SORT)).toBe("title");
  });

  it.each([
    [1, "1 item you changed"],
    [2, "2 items you changed"],
  ])("undo keeps %i newer edits and says how many", async (edits, words) => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    await indexedDBStorage.saveTrack(one, song("Lantern Weather", 9_000, []));
    if (edits === 2) localStorage.setItem(SORT, "artist");
    log = [];
    await act(() => hook.current.undoLastImport(undoId));
    expect(log.at(-1)).toBe(`message Import undone. ${words} since the import kept your newer edits.`);
    expect((await saved()).tracks[one]).toMatchObject({ tagIds: [], dateModified: 9_000 });
    expect(localStorage.getItem(SORT)).toBe(edits === 2 ? "artist" : "title");
  });

  it("refuses to undo the same import twice, without a message or event", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    await act(() => hook.current.undoLastImport(undoId));
    log = [];
    expect(await failure(() => hook.current.undoLastImport(undoId))).toBe("This import can't be undone anymore.");
    expect(log).toEqual(["undo differences"]);
  });

  it.each([
    ["not an object", "words", ["This file isn't a Tagify backup. Choose a file you exported from Tagify."]],
    ["an unknown file version", { ...envelope(library), envelopeVersion: 3 }, ["This backup was made by a newer version of Tagify. Update Tagify, then import it again."]],
    // The file check passes this one; the older validation then refuses it.
    ["a Smart Playlist that isn't a record", { ...library, smartPlaylists: ["broken"] }, ["Invalid smart playlist data in backup file"]],
  ])("refuses %s with reasons instead of throwing, and shows nothing itself", async (_name, file, problems) => {
    const hook = await openLibrary();
    expect(await prepare(hook, file)).toEqual({ kind: "rejected", problems });
    expect(log).toEqual([]);
  });

  it("compares the file with an edit that was waiting to be saved", async () => {
    const hook = await openLibrary();
    let prepared!: PreparedImport;
    await act(async () => {
      void hook.current.setRating(one, 5);
      prepared = await hook.current.prepareImport(copy(library));
    });
    expect((prepared as ReadyImport).plan.tracks[one].before).toMatchObject({ rating: 5 });
    expect((prepared as ReadyImport).plan.tracks[one].after).toMatchObject({ rating: 3 });
    expect((await saved()).tracks[one].rating).toBe(5);
  });

  it("compares the file with an edit made while Spotify answers", async () => {
    const hook = await openLibrary();
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockImplementation(async () => {
      void hook.current.setRating(two, 1);
      return [];
    });
    const { plan } = await prepareReady(hook, copy(library));
    expect(plan.tracks[two].before).toMatchObject({ rating: 1 });
  });

  it("saves waiting edits before each of its two reads of the library", async () => {
    const hook = await openLibrary();
    const stop = registerLocalPersistenceFlusher(async () => { log.push("save waiting edits"); });
    const load = indexedDBStorage.loadAllStrict.bind(indexedDBStorage);
    vi.spyOn(indexedDBStorage, "loadAllStrict").mockImplementation(() => { log.push("read library"); return load(); });
    await prepareReady(hook, copy(library));
    stop();
    expect(log).toEqual(["save waiting edits", "read library", "save waiting edits", "read library"]);
  });

  it("replaces a setting changed after the preview, and undo brings that newer choice back", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    localStorage.setItem(SORT, "artist");
    const undoId = await confirm(hook, prepared);
    expect(localStorage.getItem(SORT)).toBe("rating");
    await act(() => hook.current.undoLastImport(undoId));
    expect(localStorage.getItem(SORT)).toBe("artist");
  });

  it("announces no note or settings change when the file has none, though undo always announces notes", async () => {
    const hook = await openLibrary();
    const file = { ...copy(library), tracks: { [one]: copy(library.tracks[one]) } };
    const undoId = await confirm(hook, await prepareReady(hook, file));
    expect(log.filter((entry) => entry.startsWith("event"))).toEqual(["event tagify:smartPlaylistsUpdated", "event tagify:dataUpdated (import)"]);
    log = [];
    await act(() => hook.current.undoLastImport(undoId));
    expect(log.filter((entry) => entry.startsWith("event"))).toEqual([
      "event tagify:smartPlaylistsUpdated", ...NOTES_EVENTS, "event tagify:dataUpdated (import)",
    ]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("changes nothing but keeps the copy when the library changed after the preview", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    await indexedDBStorage.saveTrack(one, song("Lantern Weather", 9_000, []));
    log = [];
    expect(await failure(() => hook.current.confirmImport(prepared))).toBe(
      "Your library changed while you were reviewing the import. Import the file again to see the latest changes.",
    );
    expect(log).toEqual(["file tagify-before-import", ...SAFETY_COPY, "save differences"]);
    expect(Object.keys((await saved()).tracks)).toEqual([one, two]);
    expect(localStorage.getItem(SORT)).toBe("title");
  });

  it("refuses to save into another account before making a copy", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    expect(await failure(() => hook.current.confirmImport({ ...prepared, databaseName: "tagify-db:another" }))).toBe(ACCOUNT_CHANGED);
    expect(log).toEqual([]);
  });

  it("changes nothing when the copy of the current library can't be saved", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("no downloads"); });
    expect(await failure(() => hook.current.confirmImport(prepared))).toBe(COPY_FAILED);
    expect(log).toEqual([]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("still counts as imported when the settings can't be saved, and says they are waiting", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    refuseToSaveSort();
    expect(await confirm(hook, prepared)).not.toBe("");
    expect(log.slice(-4)).toEqual([
      ...NOTES_EVENTS,
      "event tagify:dataUpdated (import)",
      SETTINGS_WAITING,
    ]);
    expect(localStorage.getItem(SORT)).toBe("title");
    expect(Object.keys((await saved()).tracks)).toEqual([one, three]);
  });

  it("still counts as undone when the earlier settings can't be saved, and says they are waiting", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    refuseToSaveSort();
    log = [];
    await act(() => hook.current.undoLastImport(undoId));
    expect(log.slice(-3)).toEqual(["event tagify:dataUpdated (import)", SETTINGS_WAITING, "message Import undone"]);
    expect(localStorage.getItem(SORT)).toBe("rating");
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("says Smart Playlists will be checked again when Spotify can't read one", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    vi.mocked(spotifyApiService.getAllTrackUrisInPlaylistStrict).mockRejectedValue(new Error("Offline"));
    await confirm(hook, prepared);
    expect(log.slice(-2)).toEqual([
      "event tagify:dataUpdated (import)",
      "error Your backup is imported and your Smart Playlist connections are kept. Spotify couldn’t check every playlist yet; enabled playlists will be checked again automatically.",
    ]);
  });
});

describe("while Spotify is still being asked about the Smart Playlists", () => {
  it.each(["replacing the library", "after a preview", "undoing"])("already shows the saved result, %s", async (kind) => {
    const hook = await openLibrary();
    const prepared = kind === "replacing the library" ? null : await prepareReady(hook, fullBackup());
    const undoId = kind === "undoing" ? await confirm(hook, prepared!) : "";
    let answer!: (uris: string[]) => void;
    vi.mocked(spotifyApiService.getAllTrackUrisInPlaylistStrict).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    log = [];

    let running!: Promise<unknown>;
    act(() => {
      running = kind === "undoing" ? hook.current.undoLastImport(undoId)
        : prepared ? hook.current.confirmImport(prepared) : hook.current.importTagData(fullBackup());
    });
    try {
      await waitFor(() => expect(Object.keys(hook.current.tagData.tracks)).toEqual(kind === "undoing" ? [one, two] : [one, three]));
      expect(log.filter((entry) => entry.startsWith("event"))).toEqual([]);
    } finally {
      // Always answered: an import left waiting would hold up the Smart Playlist queue for every later test.
      await act(async () => { answer([one]); await running.catch(() => {}); });
    }
    await running;
    // The answer is saved and shown too.
    expect(hook.current.tagData.smartPlaylists?.[0].smartPlaylistTrackUris).toEqual([one]);
    expect(log).toContain("event tagify:dataUpdated (import)");
  });
});

describe("a file from an older Tagify that lists categories", () => {
  const olderFile = {
    categories: [{ id: "weather", name: "Weather", subcategories: [{ id: "storm", name: "Storm", tags: [{ id: "gale", name: "Gale" }] }] }],
    tracks: {
      [one]: { rating: 2, energy: 0, bpm: null, tags: [{ categoryId: "weather", subcategoryId: "storm", tagId: "gale" }], dateCreated: 5, dateModified: 700 },
      [three]: { rating: 1, energy: 0, bpm: null, tags: [], dateCreated: 6, dateModified: 800 },
    },
  };

  it.each([
    ["replacing the library", false, 700],
    ["after a preview", true, 1_000],
  ])("imports its songs and tags and keeps what it says nothing about, %s", async (_name, checked, dateOfExistingSong) => {
    const hook = await openLibrary();
    if (checked) await confirm(hook, await prepareReady(hook, copy(olderFile)));
    else await act(() => hook.current.importTagData(copy(olderFile)));
    const after = await saved();
    expect(Object.values(after.taxonomy.tagsById).map((tag) => tag.name)).toEqual(["Gale"]);
    expect(after.tracks[one]).toMatchObject({ rating: 2, tagIds: Object.keys(after.taxonomy.tagsById), dateModified: dateOfExistingSong });
    expect(after.tracks[three]).toMatchObject({ rating: 1, tagIds: [], dateModified: 800 });
    expect(after.tracks[two]).toBeUndefined();
    expect(Object.keys(after.playlists)).toEqual([playlistUri]);
    expect(Object.keys(after.artists)).toEqual([artistUri]);
    expect(after.smartPlaylists).toMatchObject([{ id: "invented-smart" }]);
  });
});

describe("resetting Tagify", () => {
  it("saves a copy, then puts the starter library in place", async () => {
    const hook = await openLibrary();
    await act(() => hook.current.resetTagData());
    expect(log).toEqual([
      "file tagify-before-reset", ...SAFETY_COPY, "save whole library (reset)", "event tagify:dataUpdated (import)",
    ]);
    expect((await downloaded(0)).tagData.tracks).toEqual(library.tracks);
    expect(hook.current.tagData).toEqual(defaultTagData);
    // The shared starter library itself must never be the one people edit.
    expect(hook.current.tagData).not.toBe(defaultTagData);
    const after = await saved();
    expect([after.tracks, after.playlists, after.artists, after.smartPlaylists]).toEqual([{}, {}, {}, []]);
    expect(Object.keys(after.taxonomy.tagsById)).toEqual(Object.keys(defaultTagData.taxonomy.tagsById));
  });

  it("puts an edit that was waiting to be saved in the copy, and doesn't save it again afterwards", async () => {
    const hook = await openLibrary();
    await act(async () => {
      void hook.current.setRating(one, 5);
      await hook.current.resetTagData();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect((await downloaded(0)).tagData.tracks[one].rating).toBe(5);
    expect((await saved()).tracks).toEqual({});
  });

  it("downloads no copy when there is nothing to lose", async () => {
    expect(await indexedDBStorage.saveAll(copy(defaultTagData))).toBe(true);
    await savePrivateNote(two, "", "Note kept here");
    const hook = await openLibrary();
    await act(() => hook.current.resetTagData());
    expect(log).toEqual(["save whole library (reset)", "event tagify:dataUpdated (import)"]);
  });

  it("changes nothing when the copy can't be saved, and leaves the message to the caller", async () => {
    const hook = await openLibrary();
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("no downloads"); });
    expect(await failure(() => hook.current.resetTagData())).toBe(COPY_FAILED);
    expect(log).toEqual([]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it("keeps showing the library when the reset can't be written", async () => {
    const hook = await openLibrary();
    vi.mocked(indexedDBStorage.saveAll).mockResolvedValue(false);
    expect(await failure(() => hook.current.resetTagData())).toBe("Failed to reset tag data in storage");
    expect(log).toEqual(["file tagify-before-reset", ...SAFETY_COPY]);
    expect(hook.current.tagData.tracks).toEqual(library.tracks);
  });

  it("existing behaviour, not yet confirmed as intended (B16): leaves private notes, settings and Community details as they are", async () => {
    await indexedDBStorage.restoreCommunityBackupState({ publicationPolicy: { invented: true } as never, ownerIdentityMapping: null, installations: [] });
    const hook = await openLibrary();
    await act(() => hook.current.resetTagData());
    expect(await noteText(two)).toBe("Note kept here");
    expect(localStorage.getItem(SORT)).toBe("title");
    expect(await indexedDBStorage.getCommunityPublicationPolicy()).toMatchObject({ invented: true });
  });
});

describe("exporting, resetting and importing the file again", () => {
  it.each([["replacing the library", false], ["after a preview", true]])("brings back every record with its dates, %s", async (_name, checked) => {
    const hook = await openLibrary();
    const before = await saved();
    await act(() => hook.current.exportTagData());
    const file = await downloaded(0);
    await act(() => hook.current.resetTagData());
    if (checked) await confirm(hook, await prepareReady(hook, file));
    else await act(() => hook.current.importTagData(file));

    const after = await saved();
    expect(datesOf(after)).toEqual(libraryDates);
    expect(after.tracks).toEqual(before.tracks);
    expect(after.playlists).toEqual(before.playlists);
    expect(after.artists).toEqual(before.artists);
    expect(after.taxonomy.tagsById).toMatchObject(before.taxonomy.tagsById);
    expect(after.smartPlaylists?.map(({ lastSyncAt: _checkedAt, ...playlist }) => playlist))
      .toEqual(before.smartPlaylists?.map(({ lastSyncAt: _checkedAt, ...playlist }) => playlist));
    expect(hook.current.tagData).toEqual(after);
  });
});

/** Runs `run` while a save that was waiting can't be finished. */
const whileSavingFails = async <T,>(run: () => Promise<T>): Promise<T> => {
  const stop = registerLocalPersistenceFlusher(async () => { throw new Error("The waiting edit could not be saved"); });
  try { return await run(); } finally { stop(); }
};

describe("when the current library can't be read for its copy", () => {
  // These two failures keep their own message; only a failed download turns into COPY_FAILED.
  const flows = [
    ["replacing the library", (hook: Hook) => async () => () => hook.current.importTagData(fullBackup()), true],
    ["after a preview", (hook: Hook) => async () => {
      const prepared = await prepareReady(hook, fullBackup());
      return () => hook.current.confirmImport(prepared);
    }, false],
    ["resetting", (hook: Hook) => async () => () => hook.current.resetTagData(), false],
  ] as const;

  it.each(flows)("passes on a waiting edit's own error and downloads nothing, %s", async (_name, ready, announced) => {
    const hook = await openLibrary();
    const run = await ready(hook)();
    expect(await whileSavingFails(() => failure(run))).toBe("The waiting edit could not be saved");
    expect(log).toEqual(announced ? ["error The waiting edit could not be saved"] : []);
    expect(downloads).toEqual([]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });

  it.each(flows)("passes on the storage error and downloads nothing, %s", async (_name, ready, announced) => {
    const hook = await openLibrary();
    const run = await ready(hook)();
    vi.spyOn(indexedDBStorage, "loadAllStrict").mockRejectedValueOnce(new Error("The library could not be read"));
    expect(await failure(run)).toBe("The library could not be read");
    expect(log).toEqual(announced ? ["error The library could not be read"] : []);
    expect(downloads).toEqual([]);
    expect((await saved()).tracks).toEqual(library.tracks);
  });
});

describe("when the account changes while a library is being saved", () => {
  const changeAccountDuringSave = (succeeds: boolean) => {
    const save = vi.mocked(indexedDBStorage.saveAll).getMockImplementation()!;
    vi.mocked(indexedDBStorage.saveAll).mockImplementation(async (...args) => {
      const result = await save(...args);
      connectAccount("another-invented-account");
      return succeeds && result;
    });
  };

  it("stops a replacing import right after the save, without showing the imported library", async () => {
    const hook = await openLibrary();
    changeAccountDuringSave(true);
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe(ACCOUNT_CHANGED);
    expect(hook.current.tagData.tracks).toEqual(library.tracks);
    expect(log).toEqual(["file tagify-before-import", ...SAFETY_COPY, "save whole library (import)", `error ${ACCOUNT_CHANGED}`]);
  });

  it("names the account change rather than the failed save when both happen", async () => {
    const hook = await openLibrary();
    changeAccountDuringSave(false);
    expect(await failure(() => hook.current.importTagData(fullBackup()))).toBe(ACCOUNT_CHANGED);
  });

  it("asks to undo in the account that is connected now, and changes nothing there", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    connectAccount("another-invented-account");
    const account = getTagifyDatabaseName();
    log = [];
    expect(await failure(() => hook.current.undoLastImport(undoId))).toBe("This import can't be undone anymore.");
    expect(account).toBe("tagify-db:another-invented-account");
    expect(vi.mocked(indexedDBStorage.undoImport).mock.calls).toEqual([[undoId, account]]);
    expect(log).toEqual(["undo differences"]);
    expect(Object.keys(hook.current.tagData.tracks)).toEqual([one, three]);
  });
});

describe("what a preview says about Smart Playlists", () => {
  const otherRating = { ...copy(smartPlaylist), criteria: { ...copy(smartPlaylist.criteria), ratingFilters: [4] }, smartPlaylistTrackUris: [one] };
  const fileWith = (playlist: SmartPlaylistCriteria) => envelope({ ...copy(library), smartPlaylists: [playlist] });
  const spotifyHas = (...playlists: Array<{ playlistId: string; playlistName: string }>) =>
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockResolvedValue(playlists);

  it.each([
    ["was renamed in Spotify", [{ playlistId: smartPlaylist.playlistId, playlistName: "Renamed in Spotify" }]],
    ["is missing from Spotify's list", []],
  ])("no change for one that is already here as the file has it, even if it %s", async (_name, playlists) => {
    const hook = await openLibrary();
    spotifyHas(...playlists);
    const { plan } = await prepareReady(hook, fileWith(copy(smartPlaylist)));
    expect(plan.smartPlaylists).toBeNull();
    expect(plan.summary.smartPlaylistsChanged).toBe(0);
  });

  it("a changed one keeps its connection and its songs, under the name Spotify has now", async () => {
    const hook = await openLibrary();
    spotifyHas({ playlistId: smartPlaylist.playlistId, playlistName: "Renamed in Spotify" });
    const { plan } = await prepareReady(hook, fileWith(otherRating));
    expect(plan.summary.smartPlaylistsChanged).toBe(1);
    expect(plan.smartPlaylists?.before).toMatchObject([smartPlaylist]);
    expect(plan.smartPlaylists?.after).toMatchObject([{ ...otherRating, playlistName: "Renamed in Spotify" }]);
  });

  it("a changed one loses its connection when Spotify's list is empty", async () => {
    const hook = await openLibrary();
    spotifyHas();
    const { plan } = await prepareReady(hook, fileWith({ ...otherRating, isActive: true }));
    expect(plan.summary.smartPlaylistsChanged).toBe(1);
    expect(plan.smartPlaylists?.after).toMatchObject([{ ...otherRating, playlistId: "", isActive: false, lastSyncAt: 0, smartPlaylistTrackUris: [] }]);
  });

  it("a changed one stays exactly as the file has it when Spotify's list can't be read", async () => {
    const hook = await openLibrary();
    vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockRejectedValue(new Error("Offline"));
    const { plan } = await prepareReady(hook, fileWith({ ...otherRating, isActive: true }));
    expect(plan.summary.smartPlaylistsChanged).toBe(1);
    expect(plan.smartPlaylists?.after).toMatchObject([{ ...otherRating, isActive: true }]);
    expect(log).toEqual([]);
  });
});

it("a replacing import says it worked first, then that Smart Playlists will be checked again", async () => {
  const hook = await openLibrary();
  vi.mocked(spotifyApiService.getAllTrackUrisInPlaylistStrict).mockRejectedValue(new Error("Offline"));
  await act(() => hook.current.importTagData(fullBackup()));
  expect(log.slice(-3)).toEqual([
    "event tagify:dataUpdated (import)",
    "message Imported 2 tracks and 1 playlists, 1 artists, and 1 smart playlists successfully!",
    "error Your backup is imported and your Smart Playlist connections are kept. Spotify couldn’t check every playlist yet; enabled playlists will be checked again automatically.",
  ]);
});

it("exportData gives this whole record, which holds the export time but no record's own dates", async () => {
  const hook = await openLibrary();
  const [categoryId] = taxonomy.categoryOrder;
  const [subcategoryId] = taxonomy.categoriesById[categoryId].subcategoryIds;
  const galeTag = { tagId: gale, categoryId, subcategoryId, name: "Gale", full_path: "Weather > Storm > Gale" };
  const squallTag = { tagId: squall, categoryId, subcategoryId, name: "Squall", full_path: "Weather > Storm > Squall" };
  const counts = { total_tags: 2, used_tags: 2, unused_tags: 0 };

  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T00:00:00.000Z") });
  let exported: ReturnType<Hook["current"]["exportData"]>;
  try { exported = hook.current.exportData(); } finally { vi.useRealTimers(); }

  expect(exported).toStrictEqual({
    version: "2.0", schema_version: TAG_DATA_SCHEMA_VERSION, exported_at: "2026-10-05T00:00:00.000Z",
    tracks: {
      [one]: { rating: 3, energy: 4, bpm: 120, tags: [galeTag], rekordbox_comment: "BPM 120 - Energy 4 - Gale" },
      [two]: { rating: 3, energy: 4, bpm: 120, tags: [galeTag, squallTag], rekordbox_comment: "BPM 120 - Energy 4 - Gale, Squall" },
    },
    playlists: {
      [playlistUri]: {
        rating: 4, energy: 2, name: "Unknown Playlist", owner_name: null, description: null, image_url: null,
        track_count: null, snapshot_id: null, tags: [squallTag],
      },
    },
    artists: {
      [artistUri]: { rating: 5, energy: 1, name: "Unknown Artist", image_url: null, follower_count: null, genres: [], tags: [galeTag] },
    },
    tag_analytics: {
      total_categories: 1, total_subcategories: 1, ...counts,
      categories: [{
        id: categoryId, name: "Weather", order: 0, total_subcategories: 1, ...counts,
        subcategories: [{
          id: subcategoryId, name: "Storm", order: 0, ...counts,
          tags: [
            { id: gale, name: "Gale", order: 0, usage_count: 3, is_used: true, full_path: "Weather > Storm > Gale" },
            { id: squall, name: "Squall", order: 1, usage_count: 2, is_used: true, full_path: "Weather > Storm > Squall" },
          ],
        }],
      }],
      tag_usage_summary: {
        most_used_tags: [{ name: "Gale", usage_count: 3 }, { name: "Squall", usage_count: 2 }],
        unused_tag_names: [], usage_percentage: 100,
      },
    },
  });
});

describe("what goes to the console when something fails", () => {
  const COPY = "Tagify: Could not save a copy of the current library";
  const UNVERIFIED = "Could not verify imported smart-playlist bindings; membership will be re-confirmed later";
  /** The first argument of each console call, and the message of the error passed with it. */
  const logged = (level: "error" | "warn") =>
    vi.mocked(console[level]).mock.calls.map(([text, error]) => [text, (error as Error | undefined)?.message]);
  const quietFrom = () => { vi.mocked(console.error).mockClear(); vi.mocked(console.warn).mockClear(); };
  const noDownloads = () => vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error("no downloads"); });
  const noPlaylistList = () => vi.mocked(spotifyApiService.getAllUserPlaylistReferencesStrict).mockRejectedValue(new Error("Offline"));

  it("exporting", async () => {
    const hook = await openLibrary();
    noDownloads();
    quietFrom();
    await act(() => hook.current.exportTagData());
    expect(logged("error")).toEqual([["Failed to export tag data:", "no downloads"]]);
    expect(logged("warn")).toEqual([]);
  });

  it("replacing the library, when its copy can't be saved", async () => {
    const hook = await openLibrary();
    noDownloads();
    quietFrom();
    await failure(() => hook.current.importTagData(fullBackup()));
    expect(logged("error")).toEqual([[COPY, "no downloads"], ["Failed to import tag data:", COPY_FAILED]]);
    expect(logged("warn")).toEqual([]);
  });

  it("replacing the library, when Spotify's playlist list can't be read", async () => {
    const hook = await openLibrary();
    noPlaylistList();
    quietFrom();
    await act(() => hook.current.importTagData(fullBackup()));
    expect(logged("warn")).toEqual([[UNVERIFIED, "Offline"]]);
    expect(logged("error")).toEqual([]);
  });

  it("preparing, when Spotify's playlist list can't be read; a refused file logs nothing", async () => {
    const hook = await openLibrary();
    quietFrom();
    expect((await prepare(hook, "words")).kind).toBe("rejected");
    expect([...logged("error"), ...logged("warn")]).toEqual([]);
    noPlaylistList();
    await prepareReady(hook, fullBackup());
    expect(logged("warn")).toEqual([[UNVERIFIED, "Offline"]]);
    expect(logged("error")).toEqual([]);
  });

  it("confirming, when the copy can't be saved", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    noDownloads();
    quietFrom();
    await failure(() => hook.current.confirmImport(prepared));
    expect(logged("error")).toEqual([[COPY, "no downloads"], ["Failed to import tag data:", COPY_FAILED]]);
  });

  it("confirming, when the settings can't be saved", async () => {
    const hook = await openLibrary();
    const prepared = await prepareReady(hook, fullBackup());
    refuseToSaveSort();
    quietFrom();
    await confirm(hook, prepared);
    expect(logged("error")).toEqual([["Tagify: Could not put the imported settings in place", "full"]]);
  });

  it("undoing, when the earlier settings can't be saved", async () => {
    const hook = await openLibrary();
    const undoId = await confirm(hook, await prepareReady(hook, fullBackup()));
    refuseToSaveSort();
    quietFrom();
    await act(() => hook.current.undoLastImport(undoId));
    expect(logged("error")).toEqual([["Tagify: Could not put the earlier settings back", "full"]]);
  });

  it("undoing an import that can't be undone logs nothing", async () => {
    const hook = await openLibrary();
    quietFrom();
    await failure(() => hook.current.undoLastImport("no-such-import"));
    expect([...logged("error"), ...logged("warn")]).toEqual([]);
  });

  it("resetting, when the copy or the starter library can't be saved", async () => {
    const hook = await openLibrary();
    vi.mocked(indexedDBStorage.saveAll).mockResolvedValueOnce(false);
    quietFrom();
    await failure(() => hook.current.resetTagData());
    expect(logged("error")).toEqual([["Failed to reset tag data:", "Failed to reset tag data in storage"]]);
    noDownloads();
    quietFrom();
    await failure(() => hook.current.resetTagData());
    expect(logged("error")).toEqual([[COPY, "no downloads"], ["Failed to reset tag data:", COPY_FAILED]]);
  });
});

describe("what useTagData returns", () => {
  it("these fields, in this order", async () => {
    const hook = await openLibrary();
    expect(Object.keys(hook.current)).toEqual([
      "tagData", "setTagData", "isLoading", "lastSaved", "loadTagData", "refreshPersistedTagData", "refreshSavedTracks",
      "showSavedRecords", "applyShortcutTrackUpdate", "applyShortcutPlaylistUpdate", "applyShortcutArtistUpdate",
      "lastUserTrackAddedEvent", "migrationProgress", "storageError", "orchestratorResult", "retryMigration",
      "toggleTagSingleTrack", "addTagsSingleTrack", "clearTrackTags", "setRating", "setEnergy", "setBpm", "setCamelotKey",
      "fillMissingAudioFeatures", "updateBpm", "applyBatchTagUpdates", "findTagName", "addTagPlaylist", "addTagsPlaylist",
      "toggleTagPlaylist", "setPlaylistRating", "setPlaylistEnergy", "refreshPlaylistMetadata", "findPlaylistTagName",
      "addTagArtist", "addTagsArtist", "toggleTagArtist", "setArtistRating", "setArtistEnergy", "refreshArtistMetadata",
      "findArtistTagName", "replaceTaxonomy", "exportData", "exportTagData", "importTagData", "prepareImport",
      "confirmImport", "undoLastImport", "resetTagData",
    ]);
  });

  // `exportData` reads the library on screen, so it is a new function after an edit. The rest never change.
  it.each([
    ["exportTagData", true], ["importTagData", true], ["prepareImport", true], ["confirmImport", true],
    ["undoLastImport", true], ["resetTagData", true], ["exportData", false],
  ] as const)("the same %s when nothing changed; the same after an edit: %s", async (name, sameAfterEdit) => {
    const { result, rerender } = renderHook(() => useTagData());
    await waitFor(() => expect(result.current.isLoading).toBe(false), { timeout: 10_000 });
    const { tagData, [name]: before } = result.current;
    rerender();
    expect(result.current.tagData).toBe(tagData);
    expect(result.current[name]).toBe(before);
    await act(async () => { await result.current.setRating(one, 5); });
    expect(result.current.tagData).not.toBe(tagData);
    expect(result.current[name] === before).toBe(sameAfterEdit);
    // Saved before the test ends, so the edit can't land in the next test's library.
    await waitFor(async () => expect((await saved()).tracks[one].rating).toBe(5));
  });
});
