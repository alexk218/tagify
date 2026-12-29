import "fake-indexeddb/auto";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../app";
import { FIRST_RUN_TIPS_KEY } from "@/features/onboarding/firstRunTips";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { setLocalPersistencePaused } from "@/services/sync/SyncLocalState";
import { syncRuntime, type SyncStatus } from "@/services/sync/SyncRuntime";
import type { TrackData } from "@/types/tagData";
import { buildTaxonomyFromCategoryTree } from "@/utils/tagTaxonomy";

// The whole app over a real (in-memory) database: the buttons a person presses to back up, import,
// undo and reset, and what the saved library holds afterwards. The order of saves and events is
// pinned in useTagData.backupImportReset.test.tsx. Invented music only.

const taxonomy = buildTaxonomyFromCategoryTree([
  { id: "weather", name: "Weather", subcategories: [{ id: "storm", name: "Storm", tags: [{ id: "gale", name: "Gale" }] }] },
]);
const [gale] = Object.keys(taxonomy.tagsById);
const track = (name: string, dateModified: number, tagIds: string[]): TrackData => ({
  rating: 3, energy: 0, bpm: null, tagIds, name, artists: "Made-Up Artist", dateCreated: 1, dateModified,
});
const savedDates = async () => Object.fromEntries(
  Object.entries((await indexedDBStorage.loadAllStrict()).tracks).map(([uri, { dateModified }]) => [uri, dateModified]));
const libraryDates = { "spotify:track:one": 1000, "spotify:track:two": 2000 };

const blobText = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
});

let downloads: Array<{ name: string; blob: Blob }>;
const slow = { timeout: 8000 };

async function openApp() {
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({
    ...defaultTagData,
    taxonomy,
    tracks: {
      "spotify:track:one": track("Lantern Weather", 1000, [gale]),
      "spotify:track:two": track("Slow Kindling", 2000, []),
    },
  });
  indexedDBStorage.resetConnection();
  const { container } = render(<App />);
  await waitFor(() => expect(screen.queryByText("Loading tag data...")).not.toBeInTheDocument(), slow);
  await screen.findByTitle("Backup your tag data", undefined, slow);
  return container;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("tagify:taste-question:v1", "skipped");
  localStorage.setItem("tagify:autoFileBackupFrequency", "never");
  localStorage.setItem(FIRST_RUN_TIPS_KEY, JSON.stringify({ shown: [], done: {}, skipped: true }));
  vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("ResizeObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    showNotification: vi.fn(),
    Platform: {
      ...Spicetify.Platform,
      AuthorizationAPI: { getState: () => ({ token: { accessToken: "backup-token" } }) },
      UserAPI: { getUser: async () => ({ username: "backup-listener" }) },
    },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/updates") ? { schemaVersion: 1, releases: [] } : { tag_name: "v3.0.0" },
  ), { headers: { "Content-Type": "application/json" } })));
  downloads = [];
  let blob = new Blob();
  vi.spyOn(URL, "createObjectURL").mockImplementation((value) => { blob = value as Blob; return "blob:invented"; });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("backs up, resets, imports the file again and undoes that import", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const container = await openApp();

  fireEvent.click(screen.getByTitle("Backup your tag data"));
  await waitFor(() => expect(downloads.map(({ name }) => name)).toEqual([expect.stringMatching(/^tagify-backup-/)]), slow);
  const backup = downloads[0].blob;

  fireEvent.click(screen.getByTitle("Settings"));
  fireEvent.click(await screen.findByText("Reset", { selector: "button" }, slow));
  await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Tagify data reset to defaults", false), slow);
  expect(await savedDates()).toEqual({});
  expect(Object.keys((await indexedDBStorage.getTaxonomy()).tagsById)).toEqual(Object.keys(defaultTagData.taxonomy.tagsById));

  const fileInput = container.querySelector('input[type="file"][accept*="json"]') as HTMLInputElement;
  fireEvent.change(fileInput, { target: { files: [new File([backup], downloads[0].name, { type: "application/json" })] } });
  // The file would remove every starter tag, so the preview asks more firmly.
  fireEvent.click(await screen.findByText("Import anyway", { selector: "button" }, slow));
  await screen.findByText("Backup imported", undefined, slow);
  expect(await savedDates()).toEqual(libraryDates);
  expect(Object.keys((await indexedDBStorage.getTaxonomy()).tagsById)).toEqual([gale]);

  fireEvent.click(screen.getByText("Undo import", { selector: "button" }));
  await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Import undone"), slow);
  expect(await savedDates()).toEqual({});
  // The starter library alone isn't worth a copy, so only the reset saved one.
  expect(downloads.map(({ name }) => name.replace(/-\d{4}-.*/, ""))).toEqual(["tagify-backup", "tagify-before-reset"]);
}, 40_000);

it("undoes the last import after a restart, from the button beside Import", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const container = await openApp();
  expect(screen.queryByTitle("Undo last import")).not.toBeInTheDocument();

  // The file has one song the library doesn't, and lacks both songs it has.
  const backup = { ...defaultTagData, taxonomy, tracks: { "spotify:track:three": track("Paper Harbour", 3000, [gale]) } };
  const importFile = async (into: HTMLElement) => {
    const fileInput = into.querySelector('input[type="file"][accept*="json"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [new File([JSON.stringify(backup)], "backup.json", { type: "application/json" })] } });
    fireEvent.click(await screen.findByText(/^Import( anyway)?$/, { selector: "button" }, slow));
    await screen.findByText("Backup imported", undefined, slow);
    fireEvent.click(screen.getByText("Done", { selector: "button" }));
  };
  await importFile(container);
  expect(await savedDates()).toEqual({ "spotify:track:three": 3000 });
  expect(await screen.findByTitle("Undo last import", undefined, slow)).toBeVisible();

  // Tagify closes and opens again.
  cleanup();
  indexedDBStorage.resetConnection();
  const reopened = render(<App />);
  const undoButton = await screen.findByTitle("Undo last import", undefined, slow);
  expect(undoButton.previousElementSibling).toBe(screen.getByTitle("Import your tag data"));

  fireEvent.click(undoButton);
  expect(screen.getByText("Undo your last import?")).toBeVisible();
  expect(await savedDates()).toEqual({ "spotify:track:three": 3000 });
  fireEvent.click(screen.getByText("Undo import", { selector: "button" }));
  await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Import undone"), slow);
  expect(await savedDates()).toEqual(libraryDates);
  await waitFor(() => expect(screen.queryByTitle("Undo last import")).not.toBeInTheDocument(), slow);
  expect(screen.queryByText("Undo your last import?")).not.toBeInTheDocument();

  // A reset replaces everything the import touched, so there is nothing left to undo.
  await importFile(reopened.container);
  await screen.findByTitle("Undo last import", undefined, slow);
  fireEvent.click(screen.getByTitle("Settings"));
  fireEvent.click(await screen.findByText("Reset", { selector: "button" }, slow));
  await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Tagify data reset to defaults", false), slow);
  await waitFor(() => expect(screen.queryByTitle("Undo last import")).not.toBeInTheDocument(), slow);
}, 40_000);

it("changes nothing when the person answers no to the reset question", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await openApp();
  fireEvent.click(screen.getByTitle("Settings"));
  fireEvent.click(await screen.findByText("Reset", { selector: "button" }, slow));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(downloads).toEqual([]);
  expect(await savedDates()).toEqual(libraryDates);
}, 40_000);

async function openAppPlayingFirstSong() {
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    Player: { ...Spicetify.Player, data: { item: { uri: "spotify:track:one", name: "Lantern Weather", artists: [{ name: "Made-Up Artist" }], album: { name: "Pretend Album" } } } },
  });
  const container = await openApp();
  await screen.findByText("Rating: 3", undefined, slow);
  return container;
}

it("a rating given just before pressing Backup is in the file, and other songs keep their dates", async () => {
  const container = await openAppPlayingFirstSong();

  // The right half of the 5th star is a whole 5. Backup follows before the page's short save delay is over.
  fireEvent.click(container.querySelectorAll("[data-index]")[4], { clientX: 10 });
  fireEvent.click(screen.getByTitle("Backup your tag data"));
  expect(screen.getByText("Rating: 5")).toBeInTheDocument();
  await waitFor(() => expect(downloads).toHaveLength(1), slow);

  const { tracks } = JSON.parse(await blobText(downloads[0].blob)).tagData;
  expect(tracks["spotify:track:one"].rating).toBe(5);
  expect(tracks["spotify:track:two"]).toMatchObject({ rating: 3, dateModified: 2000 });
  const saved = (await indexedDBStorage.loadAllStrict()).tracks;
  expect(tracks["spotify:track:one"].dateModified).toBe(saved["spotify:track:one"].dateModified);
  expect(saved["spotify:track:two"].dateModified).toBe(2000);
}, 40_000);

it("Backup still saves the library when the computer can't save a new rating, and says the rating may be missing", async () => {
  const container = await openAppPlayingFirstSong();
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Nothing more fits on the disk: saving fails, reading still works.
  const save = vi.spyOn(indexedDBStorage, "patchTracks").mockRejectedValue(new DOMException("full", "QuotaExceededError"));

  fireEvent.click(container.querySelectorAll("[data-index]")[4], { clientX: 10 });
  fireEvent.click(screen.getByTitle("Backup your tag data"));
  await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith(expect.stringMatching(/backup/i), true), slow);

  expect(downloads).toHaveLength(1);
  const { tracks } = JSON.parse(await blobText(downloads[0].blob)).tagData;
  expect(tracks["spotify:track:one"].rating).toBe(3);
  expect(tracks["spotify:track:two"].dateModified).toBe(2000);
  expect(Spicetify.showNotification).toHaveBeenCalledWith(
    "Backup saved to Downloads folder, but your latest changes couldn't be saved first and may be missing from the file.", true);
  expect(Spicetify.showNotification).not.toHaveBeenCalledWith("Backup saved to Downloads folder");
  expect(screen.getByText("Rating: 5")).toBeInTheDocument();
  save.mockRestore();
}, 40_000);

// Saving is paused only while a library comes back from Community. The window about it can be closed
// meanwhile, which leaves the stars and Backup within reach.
it("Backup says a rating given while a library is being restored may be missing from the file", async () => {
  const setSyncStatus = (status: SyncStatus) => act(() => (syncRuntime as unknown as { setStatus(status: SyncStatus): void }).setStatus(status));
  const container = await openAppPlayingFirstSong();
  try {
    setSyncStatus("restoring");
    expect(await screen.findByText("Restoring from Community…")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close recovery"));
    expect(screen.queryByText("Restoring from Community…")).not.toBeInTheDocument();

    fireEvent.click(container.querySelectorAll("[data-index]")[4], { clientX: 10 });
    fireEvent.click(screen.getByTitle("Backup your tag data"));
    await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith(
      "Backup saved to Downloads folder, but your latest changes couldn't be saved first and may be missing from the file.", true), slow);
    expect(Spicetify.showNotification).not.toHaveBeenCalledWith("Backup saved to Downloads folder");
    expect(screen.getByText("Rating: 5")).toBeInTheDocument();
    expect(JSON.parse(await blobText(downloads[0].blob)).tagData.tracks["spotify:track:one"].rating).toBe(3);
  } finally {
    setSyncStatus("unlinked");
    setLocalPersistencePaused(false);
  }
}, 40_000);
