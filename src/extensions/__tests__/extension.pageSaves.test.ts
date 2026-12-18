import { IDBFactory } from "fake-indexeddb";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { smartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import { persistTagDataDiff, type SavedTagDataDiff } from "@/features/tag-data/utils/tagData.persistence";

// Spotify's views read the whole library again after every save on the Tagify
// page, which took about half a second per edit with 50,000 tagged songs. A
// save of songs now sends the saved songs, and the views show them from those.

vi.mock("@/services/sync/SyncRuntime", () => ({ syncRuntime: { start: vi.fn() } }));
vi.mock("@/services/sync/SyncInstallRecovery", () => ({ restoreDesktopSyncConfiguration: vi.fn(async () => undefined) }));
vi.mock("@/services/SmartPlaylistSyncService", () => ({
  smartPlaylistSyncService: { syncTrack: vi.fn(async () => undefined), syncTracks: vi.fn(async () => undefined), startBackgroundReconciliation: vi.fn() },
}));
vi.mock("@/services/KeyboardShortcutService", () => ({ keyboardShortcutService: { initialize: vi.fn() } }));
vi.mock("@/extensions/WelcomeModal", () => ({ welcomeModal: { initialize: vi.fn() } }));
vi.mock("@/features/smart-playlists/utils/smartPlaylist.storage", () => ({ loadSmartPlaylistsFromStorage: vi.fn(async () => []) }));
vi.mock("@/features/tag-data/utils/communityPopularTags", () => ({ preloadCommunityPopularTags: vi.fn(async () => undefined), getCommunityPopularTags: () => [] }));
vi.mock("@/features/community/communityEntityCache", () => ({
  peekCommunityEntity: vi.fn(() => undefined),
  lookupCommunityEntity: vi.fn(async () => ({ found: false, entity: null })),
}));

const rock = Object.values(defaultTagData.taxonomy.tagsById).find((tag) => tag.name === "Rock")!.id;
const songUri = `spotify:track:${"p".repeat(22)}`;
const song: TrackData = {
  name: "Slide", artists: "Tidewell", rating: 2, energy: 0, bpm: null, camelotKey: null,
  tagIds: [rock], dateCreated: 1_000, dateModified: 1_000,
};
const library = (): TagDataStructure => ({
  ...JSON.parse(JSON.stringify(defaultTagData)),
  schemaVersion: TAG_DATA_SCHEMA_VERSION,
  tracks: { [songUri]: song },
});

const spicetify = (globalThis as unknown as { Spicetify: typeof Spicetify }).Spicetify;
let extensionLoaded = false;
let testAccount = 0;
// The Tagify page is a separate bundle with its own copy of the event helpers.
let page: typeof import("@/features/tag-data/utils/tagData.events");

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const eventually = (assertion: () => unknown) => vi.waitFor(assertion, { timeout: 10_000, interval: 20 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
const control = () => document.querySelector<HTMLElement>(".tagify-playbar-info .tagify-inline-editor");
const button = (label: string) => control()?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? null;
const tagLabel = () => control()?.querySelector<HTMLElement>('[aria-label^="Edit applied tags"]')?.getAttribute("aria-label");

/** Saves an edit the way the Tagify page does, and announces it from the page's bundle. */
async function pageSaves(edit: (library: TagDataStructure) => TagDataStructure): Promise<SavedTagDataDiff> {
  const before = await indexedDBStorage.loadAllStrict();
  const saved = await persistTagDataDiff(before, edit(before));
  if (!saved) throw new Error("The page's save failed");
  page.announcePageSave(saved);
  return saved;
}

beforeEach(async () => {
  localStorage.setItem("tagify:sync:account-id", `page-saves-${++testAccount}`);
  vi.stubGlobal("indexedDB", new IDBFactory());
  indexedDBStorage.resetConnection();
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(library())).toBe(true);
  expect((await storageService.initialize()).status).toBe("ready");

  if (!extensionLoaded) {
    localStorage.setItem("tagify:extensionSettings", JSON.stringify({ tracklistDisplayMode: "disabled", playbarDisplayMode: "combined" }));
    document.body.innerHTML = '<div data-testid="now-playing-widget"><div class="main-trackInfo-container">Slide</div></div>';
    (spicetify.Player as unknown as { data: unknown }).data = { item: { uri: songUri, name: "Slide" } };
    // @ts-expect-error -- the extension entry point is a plain script without type declarations
    await import("../extension.js");
    extensionLoaded = true;
    vi.resetModules();
    page = await import("@/features/tag-data/utils/tagData.events");
  } else {
    window.dispatchEvent(new CustomEvent("tagify:dataUpdated", { detail: { type: "save" } }));
  }
  await eventually(() => expect(button("Clear 2 star rating")).not.toBeNull());
  await settle();
  vi.mocked(smartPlaylistSyncService.syncTracks).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  indexedDBStorage.resetConnection();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  window.dispatchEvent(new CustomEvent("tagify:settingsChanged", {
    detail: { tracklistDisplayMode: "disabled", playbarDisplayMode: "disabled" },
  }));
  document.body.replaceChildren();
  await new Promise((resolve) => setTimeout(resolve, 50));
});

it("shows a song the Tagify page saved without reading the library, exactly as a full read shows it", async () => {
  const fullRead = vi.spyOn(indexedDBStorage, "loadAllStrict");
  const saved = await pageSaves((before) => ({
    ...before, tracks: { ...before.tracks, [songUri]: { ...before.tracks[songUri], rating: 4, dateModified: 2_000 } },
  }));
  expect(Object.keys(saved.tracks)).toEqual([songUri]);
  fullRead.mockClear();

  await eventually(() => expect(button("Clear 4 star rating")).not.toBeNull());
  await settle();
  expect(fullRead).not.toHaveBeenCalled();
  // The page syncs Smart Playlists for its own edits, as before; the extension doesn't again.
  expect(smartPlaylistSyncService.syncTracks).not.toHaveBeenCalled();
  const shown = control()!.outerHTML;

  // What reading the whole library shows, as Spotify's views did before.
  window.dispatchEvent(new CustomEvent("tagify:dataUpdated", { detail: { type: "save" } }));
  await eventually(() => expect(fullRead).toHaveBeenCalledTimes(1));
  await settle();
  expect(control()!.outerHTML).toBe(shown);
});

it("shows a song the Tagify page removed without reading the library", async () => {
  const fullRead = vi.spyOn(indexedDBStorage, "loadAllStrict");
  await pageSaves((before) => ({ ...before, tracks: {} }));
  fullRead.mockClear();

  await eventually(() => expect(button("Set rating to 2 stars")).not.toBeNull());
  await settle();
  expect(fullRead).not.toHaveBeenCalled();
  expect(smartPlaylistSyncService.syncTracks).not.toHaveBeenCalled();
});

it("reads the library when a Tagify page save also renamed a tag", async () => {
  await eventually(() => expect(tagLabel()).toBe("Edit applied tags: Rock"));
  const rename = (name: string) => pageSaves((before) => ({
    ...before,
    taxonomy: { ...before.taxonomy, tagsById: { ...before.taxonomy.tagsById, [rock]: { ...before.taxonomy.tagsById[rock], name } } },
  }));
  const fullRead = vi.spyOn(indexedDBStorage, "loadAllStrict");
  try {
    expect((await rename("Krautrock")).otherRecords).toBe(true);
    await eventually(() => expect(tagLabel()).toBe("Edit applied tags: Krautrock"));
    expect(fullRead).toHaveBeenCalled();
  } finally {
    await rename("Rock");
    await eventually(() => expect(tagLabel()).toBe("Edit applied tags: Rock"));
  }
});
