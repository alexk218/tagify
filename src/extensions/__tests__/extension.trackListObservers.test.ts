import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import type { TagDataStructure } from "@/types/tagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";

// Adding Tagify's column to rows pauses the track-list observers and starts them again 100 ms
// later. The page observer that notices new track lists kept running through that pause; it used
// to be thrown away and recreated each time. It is now kept, and track lists that appear later
// are still decorated.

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
// Checking rows for saved releases of the same recording is covered elsewhere.
vi.mock("@/features/recording-reuse/services/automaticRecordingReuse", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkAutomaticRecordingReuse: vi.fn(async () => undefined),
}));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const eventually = (assertion: () => unknown) => vi.waitFor(assertion, { timeout: 10_000, interval: 20 });
const songUri = (index: number) => `spotify:track:${String(index).padStart(22, "0")}`;
const library = (): TagDataStructure => ({
  ...JSON.parse(JSON.stringify(defaultTagData)),
  schemaVersion: TAG_DATA_SCHEMA_VERSION,
  tracks: {},
});

/** Every observer that watches the whole page, in the order they started. */
const pageObservations: MutationObserver[] = [];
const RealMutationObserver = window.MutationObserver;

function trackList(first: number, count: number): HTMLElement {
  const cells = (header: boolean) => [1, 2, 3, 4].map((index) =>
    `<div role="${header ? "columnheader" : "gridcell"}" aria-colindex="${index}" class="${index === 4 ? "main-trackList-rowSectionEnd" : "cell"}">${index}</div>`,
  ).join("");
  const grid = document.createElement("div");
  grid.setAttribute("role", "grid");
  grid.className = "main-trackList-indexable";
  grid.innerHTML = `<div role="row" class="main-trackList-trackListHeaderRow">${cells(true)}</div><div role="presentation"></div>`;
  for (let index = first; index < first + count; index++) grid.lastElementChild!.appendChild(trackRow(index, cells(false)));
  return grid;
}

function trackRow(index: number, cells: string): HTMLElement {
  const row = document.createElement("div");
  row.setAttribute("role", "row");
  row.className = "main-trackList-trackListRow";
  row.setAttribute("aria-rowindex", String(index + 2));
  row.innerHTML = cells;
  (row as unknown as Record<string, unknown>).__reactFiber$test = { memoizedProps: { uri: songUri(index) } };
  return row;
}

const decorated = (grid: Element) => grid.querySelectorAll(".tagify-info").length;
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

beforeAll(async () => {
  vi.stubGlobal("MutationObserver", class extends RealMutationObserver {
    observe(target: Node, options?: MutationObserverInit) {
      if (target === document.body) pageObservations.push(this);
      super.observe(target, options);
    }
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.setItem("tagify:sync:account-id", "track-list-observers");
  vi.stubGlobal("indexedDB", new IDBFactory());
  indexedDBStorage.resetConnection();
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(library())).toBe(true);
  expect((await storageService.initialize()).status).toBe("ready");

  localStorage.setItem("tagify:extensionSettings", JSON.stringify({ tracklistDisplayMode: "combined", playbarDisplayMode: "disabled" }));
  document.body.innerHTML = '<main id="main-view"></main>';
  document.querySelector("main")!.appendChild(trackList(0, 3));
  // @ts-expect-error -- the extension entry point is a plain script without type declarations
  await import("../extension.js");
  await eventually(() => expect(decorated(document.querySelector("main")!)).toBe(3));
  await settle();
});

afterAll(async () => {
  window.dispatchEvent(new CustomEvent("tagify:settingsChanged", {
    detail: { tracklistDisplayMode: "disabled", playbarDisplayMode: "disabled" },
  }));
  document.body.replaceChildren();
  await new Promise((resolve) => setTimeout(resolve, 50));
  indexedDBStorage.resetConnection();
  vi.unstubAllGlobals();
});

it("keeps the page observer while rows get Tagify's column, and still decorates new rows and lists", async () => {
  const main = document.querySelector("main")!;
  const before = pageObservations.length;

  // New rows in the current list (Spotify adds them as you scroll).
  const rows = main.querySelector('[role="presentation"]')!;
  const cells = rows.firstElementChild!.innerHTML.replace(/<div[^>]*tagify-info[\s\S]*$/, "");
  for (let index = 3; index < 6; index++) rows.appendChild(trackRow(index, cells));
  await eventually(() => expect(decorated(main)).toBe(6));
  await settle();

  // A list that appears later (opening another playlist) is found by the page observer.
  const later = trackList(10, 2);
  main.appendChild(later);
  await eventually(() => expect(decorated(later)).toBe(2));
  await settle();

  // And rows added to it after its columns were added are decorated too.
  later.querySelector('[role="presentation"]')!.appendChild(trackRow(12, cells));
  await eventually(() => expect(decorated(later)).toBe(3));
  await settle();

  const recreated = pageObservations.length - before;
  if (process.env.TAGIFY_PERF) console.log("page observers recreated while decorating 3 rounds of rows", recreated);
  expect(recreated).toBe(0);
});

it("watches a replaced page body again, as before", async () => {
  const body = document.createElement("body");
  body.innerHTML = '<main id="main-view"></main>';
  const list = trackList(20, 2);
  body.firstElementChild!.appendChild(list);
  const beforeReplacing = pageObservations.length;
  document.documentElement.replaceChild(body, document.body);
  // The timed re-check finds the list on the new page and decorates it; then a page observer
  // starts watching the new body.
  await eventually(() => expect(decorated(list)).toBe(2));
  await settle();
  expect(pageObservations.length).toBe(beforeReplacing + 1);
  const watchingNewBody = pageObservations.length;

  const later = trackList(30, 1);
  body.firstElementChild!.appendChild(later);
  await eventually(() => expect(decorated(later)).toBe(1));
  await settle();
  expect(pageObservations.length).toBe(watchingNewBody);
});
