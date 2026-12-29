import { IDBFactory } from "fake-indexeddb";
import { afterAll, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { smartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";

// The extension hears about the Tagify page's changes only through these window events.
// The names are written out by hand; never replace them with a constant from the app.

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

vi.setConfig({ testTimeout: 30_000 });

afterAll(async () => {
  window.dispatchEvent(new CustomEvent("tagify:settingsChanged", { detail: { tracklistDisplayMode: "disabled", playbarDisplayMode: "disabled" } }));
  document.body.replaceChildren();
  await new Promise((resolve) => setTimeout(resolve, 50));
  indexedDBStorage.resetConnection();
  vi.unstubAllGlobals();
});

it("listens to every event the Tagify page sends it, and syncs Smart Playlists for a changed song", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  indexedDBStorage.resetConnection();
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  localStorage.setItem("tagify:extensionSettings", JSON.stringify({ tracklistDisplayMode: "disabled", playbarDisplayMode: "disabled" }));
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(JSON.parse(JSON.stringify(defaultTagData)))).toBe(true);
  const listen = vi.spyOn(window, "addEventListener");
  // @ts-expect-error -- the extension entry point is a plain script without type declarations
  await import("../extension.js");

  const listened = () => listen.mock.calls.map(([type]) => String(type)).filter((type) => type.startsWith("tagify:"));
  await vi.waitFor(() => expect(listened()).toContain("tagify:smartPlaylistsUpdated"), { timeout: 10_000 });
  const times = (type: string) => listened().filter((name) => name === type).length;
  expect(times("tagify:settingsChanged")).toBe(1);
  expect(times("tagify:dataUpdated")).toBe(1);
  // Once to sync Smart Playlists, once to show the song in Spotify's views.
  expect(times("tagify:trackChanged")).toBe(2);
  expect(times("tagify:playlistChanged")).toBe(1);
  expect(times("tagify:artistChanged")).toBe(1);
  expect(times("tagify:smartPlaylistsUpdated")).toBe(1);

  const trackUri = `spotify:track:${"a".repeat(22)}`;
  window.dispatchEvent(new CustomEvent("tagify:trackChanged", { detail: { trackUri, trackData: null, timestamp: 1 } }));
  await vi.waitFor(() => expect(smartPlaylistSyncService.syncTracks).toHaveBeenCalledWith({ [trackUri]: null }), { timeout: 10_000 });
});
