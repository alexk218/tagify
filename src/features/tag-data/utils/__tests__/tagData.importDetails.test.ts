import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName, setDesktopSyncConfiguration } from "@/services/sync/SyncLocalState";
import { savePrivateNote } from "@/services/sync/PrivateNotes";
import { buildTagifyBackupEnvelopeV2 } from "../tagData.backup";
import { readCompleteBackupContents } from "../tagData.backupContents";
import { finishImportSettings, planImportDetails } from "../tagData.importDetails";
import { describeImportSummary, importChangesNothing, planImport, withImportDetails } from "../tagData.importPlan";

// Invented music only.
const kept = "spotify:track:AAAAAAAAAAAAAAAAAAAAAA";
const extra = "spotify:track:BBBBBBBBBBBBBBBBBBBBBB";
const rules = "tagify:playlistSettings";
const sort = "tagify:trackListSortBy";
const db = () => getTagifyDatabaseName();
const noteText = async (uri: string) => (await indexedDBStorage.getPrivateNotes()).find((note) => note.uri === uri)?.text ?? "";
const plan = async (backup: unknown) => {
  const library = await indexedDBStorage.loadAllStrict();
  return withImportDetails(planImport(library, library), await planImportDetails(backup));
};
const connectAccount = (accountId: string) => setDesktopSyncConfiguration({
  accountId, libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
  apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example", supabasePublishableKey: "key",
  accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 60_000,
} as Parameters<typeof setDesktopSyncConfiguration>[0]);
let backup: unknown;

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  connectAccount("import-details-tests");
  await indexedDBStorage.init();
  await savePrivateNote(kept, "Backed-up note", "");
  localStorage.setItem(rules, JSON.stringify({ excluded: ["one"] }));
  localStorage.setItem(sort, "title");
  const contents = await readCompleteBackupContents();
  backup = JSON.parse(JSON.stringify(buildTagifyBackupEnvelopeV2(
    await indexedDBStorage.loadAllStrict(), contents.community, new Date(), contents.appState, contents.privateNotes,
  )));
  // What the person has now differs only outside the library.
  await savePrivateNote(kept, "Newer note", "Backed-up note");
  await savePrivateNote(extra, "Extra note", "");
  localStorage.setItem(rules, JSON.stringify({ excluded: [] }));
  localStorage.setItem(sort, "rating");
});
afterEach(() => { vi.restoreAllMocks(); indexedDBStorage.resetConnection(); localStorage.clear(); vi.unstubAllGlobals(); });

it("counts notes and settings as changes, and says so in the preview", async () => {
  const changes = await plan(backup);
  expect(importChangesNothing(changes)).toBe(false);
  expect(describeImportSummary(changes.summary)).toEqual([
    "1 private note changed", "1 private note removed", "Your settings change to the ones in this backup",
  ]);
  await indexedDBStorage.applyImportPlan(changes, db());
  await finishImportSettings();
  expect(importChangesNothing(await plan(backup))).toBe(true);
});

it("saves notes with the library and finishes the settings after an interruption", async () => {
  await indexedDBStorage.applyImportPlan(await plan(backup), db());
  // Tagify closes here: the notes are in, the settings are still waiting.
  expect([await noteText(kept), await noteText(extra)]).toEqual(["Backed-up note", ""]);
  expect(localStorage.getItem(sort)).toBe("rating");
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();

  expect(await finishImportSettings()).toBe(0);
  expect(localStorage.getItem(sort)).toBe("title");
  expect(JSON.parse(localStorage.getItem(rules)!)).toEqual({ excluded: ["one"] });
  localStorage.setItem(sort, "energy");
  expect(await finishImportSettings()).toBe(0);
  expect(localStorage.getItem(sort)).toBe("energy");
});

it("restores the settings again when a crash loses them, but not over a later choice", async () => {
  const beforeImport = [rules, sort].map((key) => [key, localStorage.getItem(key)!]);
  await indexedDBStorage.applyImportPlan(await plan(backup), db());
  await finishImportSettings();
  // A crash here: localStorage never reached the disk, the library did.
  localStorage.removeItem(`tagify:import-settings-in-place:${db()}`);
  beforeImport.forEach(([key, value]) => localStorage.setItem(key, value));
  await finishImportSettings();
  expect(localStorage.getItem(sort)).toBe("title");

  // Choosing the old value again after that is the person's own choice.
  localStorage.setItem(sort, "rating");
  await finishImportSettings();
  expect(localStorage.getItem(sort)).toBe("rating");
  expect(await indexedDBStorage.getPendingImportSettings()).toBeNull();
  expect(localStorage.getItem(`tagify:import-settings-in-place:${db()}`)).toBeNull();
});

it("changes no setting when one can't be saved, and tries again later", async () => {
  await indexedDBStorage.applyImportPlan(await plan(backup), db());
  const write = localStorage.setItem.bind(localStorage);
  let full = true;
  vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
    if (full && key === rules && value.includes("one")) throw new DOMException("full", "QuotaExceededError");
    write(key, value);
  });
  await expect(finishImportSettings()).rejects.toThrow("full");
  expect(localStorage.getItem(sort)).toBe("rating");
  full = false;
  await finishImportSettings();
  expect(localStorage.getItem(sort)).toBe("title");
});

it.each(["just before", "during"])("never gives one account's imported settings to another when the account changes %s the read", async (moment) => {
  await indexedDBStorage.applyImportPlan(await plan(backup), db());
  if (moment === "just before") connectAccount("another-account");
  const finishing = finishImportSettings();
  connectAccount("another-account");
  // Just before, storage opens the other account's library, which has nothing waiting.
  if (moment === "just before") expect(await finishing).toBe(0);
  else await expect(finishing).rejects.toThrow("account changed");
  expect(localStorage.getItem(sort)).toBe("rating");
  expect(Object.keys(localStorage).filter((key) => key.startsWith("tagify:import-settings-in-place:"))).toEqual([]);

  // Back in the account that imported, they are still waiting.
  connectAccount("import-details-tests");
  await finishImportSettings();
  expect(localStorage.getItem(sort)).toBe("title");
});

it("saves nothing when a note changed after the preview", async () => {
  const changes = await plan(backup);
  await savePrivateNote(kept, "Edited during the preview", "Newer note");
  await expect(indexedDBStorage.applyImportPlan(changes, db())).rejects.toThrow();
  expect([await noteText(kept), await noteText(extra)]).toEqual(["Edited during the preview", "Extra note"]);
  expect(await indexedDBStorage.getPendingImportSettings()).toBeNull();
});

it("undoes notes and settings, keeping what was edited after the import", async () => {
  const undo = await indexedDBStorage.applyImportPlan(await plan(backup), db());
  await finishImportSettings();
  await savePrivateNote(kept, "Edited after", "Backed-up note");
  localStorage.setItem(sort, "energy");

  expect(await indexedDBStorage.undoImport(undo.id, db())).toEqual({ restored: 1, kept: 1 });
  expect(await finishImportSettings()).toBe(1);
  expect([await noteText(kept), await noteText(extra)]).toEqual(["Edited after", "Extra note"]);
  expect(localStorage.getItem(sort)).toBe("energy");
  expect(JSON.parse(localStorage.getItem(rules)!)).toEqual({ excluded: [] });
});

it("replaces Community details with the library and puts them back on undo", async () => {
  const mine = { publicationPolicy: null, ownerIdentityMapping: null, installations: [{ installationId: "mine" }] } as never;
  await indexedDBStorage.restoreCommunityBackupState(mine);
  const withCommunity = { ...(backup as Record<string, unknown>), community: { publicationPolicy: null, ownerIdentityMapping: null, installations: [{ installationId: "saved" }] } };
  const ids = async () => (await indexedDBStorage.getCommunityInstallations()).map((record) => record.installationId);
  const undo = await indexedDBStorage.applyImportPlan(await plan(withCommunity), db());
  expect(await ids()).toEqual(["saved"]);
  await indexedDBStorage.undoImport(undo.id, db());
  expect(await ids()).toEqual(["mine"]);
});
