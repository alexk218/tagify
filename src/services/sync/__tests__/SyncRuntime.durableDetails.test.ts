import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnotationSnapshotV1, LibrarySnapshotV2 } from "@tagify/sync-contracts";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { createEntityReplaceIntent, setDesktopSyncConfiguration, type DesktopSyncConfiguration } from "../SyncLocalState";
import { buildLocalSnapshot, materializeEntity, syncRuntime } from "../SyncRuntime";
import { defaultTagData } from "@/constants/defaultTagData";

const configuration: DesktopSyncConfiguration = {
  accountId: "durable-details-account", libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
  apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example",
  supabasePublishableKey: "key", accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 60_000,
};
const TRACK = "spotify:track:4uLU6hMCjMI75M1A2tKUQC";
const LOCAL = "spotify:local:My+Band:Demo:Track+One:215";

type Runtime = {
  pull(configuration: DesktopSyncConfiguration): Promise<boolean>;
  syncLocalFileBackup(configuration: DesktopSyncConfiguration, remoteRevision?: number): Promise<boolean>;
  capabilities: unknown;
  conditionalLocalFileReads: boolean;
};
const runtime = syncRuntime as unknown as Runtime;

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

function emptyShadow(): AnnotationSnapshotV1 {
  return {
    entity: { provider: "spotify", kind: "track", providerId: "4uLU6hMCjMI75M1A2tKUQC" },
    fields: { rating: { value: null, revision: 0 }, energy: { value: null, revision: 0 }, bpm: { value: null, revision: 0 }, key: { value: null, revision: 0 } },
    tagMemberships: {}, entityRevision: 0, deleted: false,
  };
}

describe("dates and local files in the cloud backup", () => {
  beforeEach(async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    setDesktopSyncConfiguration(configuration);
    expect(await storageService.switchAccountDatabase()).toBe(true);
    runtime.capabilities = { localFileBackup: { enabled: true, maxRequestBytes: 1_000_000 } };
  });

  afterEach(() => {
    runtime.capabilities = null;
    runtime.conditionalLocalFileReads = true;
    indexedDBStorage.resetConnection();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends when an item was first saved and last changed", async () => {
    const intent = createEntityReplaceIntent(TRACK, "track", { rating: 4, energy: 0, bpm: null, tagIds: ["house"], dateCreated: Date.UTC(2024, 0, 2), dateModified: Date.UTC(2025, 5, 7) })!;
    const operations = await materializeEntity(intent, emptyShadow());
    expect(operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "annotation.patch", createdAt: "2024-01-02T00:00:00.000Z", modifiedAt: "2025-06-07T00:00:00.000Z" }),
      expect.objectContaining({ type: "annotation.tag-membership", createdAt: "2024-01-02T00:00:00.000Z", modifiedAt: "2025-06-07T00:00:00.000Z" }),
    ]));

    const snapshot = await buildLocalSnapshot(configuration.libraryId, {
      ...defaultTagData, playlists: {}, artists: {}, smartPlaylists: [],
      tracks: { [TRACK]: { rating: 4, energy: 0, bpm: null, tagIds: [], dateCreated: Date.UTC(2024, 0, 2), dateModified: Date.UTC(2025, 5, 7) } },
    });
    expect(snapshot.annotations[0]).toMatchObject({ createdAt: "2024-01-02T00:00:00.000Z", modifiedAt: "2025-06-07T00:00:00.000Z" });
  });

  it("keeps Last Updated order when restoring onto an empty device", async () => {
    const snapshot: LibrarySnapshotV2 = {
      protocolVersion: 2, sourceStorageSchemaVersion: 9, libraryId: configuration.libraryId, headCursor: 5,
      generatedAt: new Date().toISOString(), taxonomy: [], colors: [], collections: [], appState: [],
      annotations: [{ ...emptyShadow(), fields: { ...emptyShadow().fields, rating: { value: 5, revision: 1 } }, createdAt: "2024-01-02T00:00:00.000Z", modifiedAt: "2025-06-07T00:00:00.000Z" }],
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => json(
      String(input).includes("/sync/pull") ? { snapshotRequired: true, batches: [], headCursor: 5, conflicts: [] }
        : String(input).includes("/sync/snapshot") ? { snapshot } : {},
    ));

    await runtime.pull(configuration);

    expect(await indexedDBStorage.getTrack(TRACK)).toMatchObject({ rating: 5, dateCreated: Date.UTC(2024, 0, 2), dateModified: Date.UTC(2025, 5, 7) });
  });

  it("dates another device's change by when it was made", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => json(
      String(input).includes("/sync/pull") ? {
        batches: [{ cursor: 1, batchId: "remote", committedAt: new Date().toISOString(), operations: [{
          type: "annotation.patch", operationId: crypto.randomUUID(), origin: "desktop", entity: emptyShadow().entity,
          fields: { rating: 3 }, expectedRevisions: { rating: 0 }, createdAt: "2024-01-02T00:00:00.000Z", modifiedAt: "2026-10-01T12:00:00.000Z",
        }] }], headCursor: 1, conflicts: [],
      } : {},
    ));

    await runtime.pull(configuration);

    expect(await indexedDBStorage.getTrack(TRACK)).toMatchObject({ rating: 3, dateCreated: Date.UTC(2024, 0, 2), dateModified: Date.UTC(2026, 9, 1, 12) });
  });

  it("restores local files from Community and backs up new local-file edits", async () => {
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if ((init?.method || "GET") === "GET") {
        return json({ revision: 3, nextAfter: null, entries: { [LOCAL]: { updatedAt: 200, rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: ["house"], dateCreated: 100, dateModified: 200, name: "Track One" } } });
      }
      return json({ revision: 4, changed: true });
    });

    await runtime.syncLocalFileBackup(configuration);
    expect(await indexedDBStorage.getTrack(LOCAL)).toMatchObject({ rating: 5, tagIds: ["house"], dateCreated: 100, dateModified: 200, name: "Track One" });
    expect(requests.filter((request) => request.method === "PUT")).toHaveLength(0);

    const newer = "spotify:local:My+Band:Demo:Track+Two:180";
    expect(await indexedDBStorage.saveTrack(newer, { rating: 3, energy: 0, bpm: null, tagIds: ["chill"], dateCreated: 300, dateModified: 300 })).toBe(true);
    requests.length = 0;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      requests.push({ method: init?.method || "GET", url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return (init?.method || "GET") === "GET" ? new Response(null, { status: 304 }) : json({ revision: 4, changed: true });
    });

    await runtime.syncLocalFileBackup(configuration);

    expect(requests[0].url).toContain("/api/v2/sync/local-files?deviceId=");
    expect(requests.find((request) => request.method === "PUT")?.body).toEqual({
      deviceId: configuration.deviceId,
      entries: { [newer]: expect.objectContaining({ updatedAt: 300, rating: 3, tagIds: ["chill"] }) },
    });
  });

  it("keeps syncing the rest of the library when the local-file backup is unavailable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: { code: "sync_unavailable", message: "unavailable" } }, { status: 503 }));

    await expect(runtime.syncLocalFileBackup(configuration)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith("Tagify sync: local-file backup will retry", expect.any(String));
  });

  async function seedLocalFileShadow() {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ revision: 3, nextAfter: null, entries: {} }));
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    vi.mocked(globalThis.fetch).mockReset();
    const newer = "spotify:local:My+Band:Demo:Track+Three:200";
    expect(await indexedDBStorage.saveTrack(newer, { rating: 4, energy: 0, bpm: null, tagIds: ["late"], dateCreated: 400, dateModified: 400 })).toBe(true);
    return newer;
  }

  it("accepts Community's small unchanged reply and still backs up new local-file edits", async () => {
    const newer = await seedLocalFileShadow();
    const requests: Array<{ method: string; headers: Record<string, string> }> = [];
    vi.mocked(globalThis.fetch).mockImplementation(async (_input, init) => {
      requests.push({ method: init?.method || "GET", headers: init?.headers as Record<string, string> });
      return (init?.method || "GET") === "GET" ? json({ unchanged: true, revision: 3 }) : json({ revision: 4, changed: true });
    });

    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);

    expect(requests[0].headers["if-none-match"]).toBe('"local-files-3"');
    expect(requests.map((request) => request.method)).toEqual(["GET", "PUT"]);
    expect(await indexedDBStorage.getTrack(newer)).toMatchObject({ rating: 4, tagIds: ["late"] });
  });

  it("switches to plain reads when Spotify cannot read Community's not-modified reply", async () => {
    await seedLocalFileShadow();
    const reads: Array<string | undefined> = [];
    vi.mocked(globalThis.fetch).mockImplementation(async (_input, init) => {
      if ((init?.method || "GET") !== "GET") return json({ revision: 4, changed: true });
      const condition = (init?.headers as Record<string, string>)["if-none-match"];
      reads.push(condition);
      if (condition) throw new TypeError("Failed to fetch");
      return json({ revision: 3, nextAfter: null, entries: {} });
    });

    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);

    expect(reads).toEqual(['"local-files-3"', undefined, undefined]);
  });

  it("reports a failed backup so sync can back off", async () => {
    await seedLocalFileShadow();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await runtime.syncLocalFileBackup(configuration)).toBe(false);
    expect(runtime.conditionalLocalFileReads).toBe(true);
  });

  /**
   * Community's local-file backup as `put_local_file_backup` (migration 0114) keeps it: an entry
   * replaces Community's copy only when its `updatedAt` is not older; the same values are unchanged.
   */
  function fakeLocalFileBackup() {
    const backup = { revision: 0, entries: {} as Record<string, Record<string, unknown>> };
    const puts: Array<Record<string, Record<string, unknown>>> = [];
    const content = (entry: Record<string, unknown> | undefined) => entry && JSON.stringify(Object.entries(entry).filter(([key]) => key !== "updatedAt").sort());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      if ((init?.method || "GET") === "GET") return json({ revision: backup.revision, nextAfter: null, entries: structuredClone(backup.entries) });
      const { entries } = JSON.parse(String(init!.body)) as { entries: Record<string, Record<string, unknown>> };
      puts.push(entries);
      let changed = false;
      for (const [uri, entry] of Object.entries(entries)) {
        const current = backup.entries[uri];
        if (current && content(current) === content(entry)) continue;
        if (current && Number(entry.updatedAt) < Number(current.updatedAt)) continue;
        backup.entries[uri] = entry;
        changed = true;
      }
      if (changed) backup.revision += 1;
      return json({ revision: backup.revision, changed });
    });
    return { backup, puts };
  }

  // Undo, and importing a backup file, put back a local file's older Last Updated date. Community
  // keeps the newer copy, so the undone edit came back once another computer changed a local file.
  it("an undone local-file edit stays undone in Community and on this computer", async () => {
    const community = fakeLocalFileBackup();
    expect(await indexedDBStorage.saveTrack(LOCAL, { rating: 3, energy: 0, bpm: null, tagIds: [], dateCreated: 100, dateModified: 1_000, name: "Track One" })).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    expect(await indexedDBStorage.saveTrackChanges(new Map([[LOCAL, { rating: 5, energy: 0, bpm: null, tagIds: [], dateCreated: 100, dateModified: 2_000, name: "Track One" }]]), { undoable: true })).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    expect(community.backup.entries[LOCAL]).toMatchObject({ rating: 5 });

    await indexedDBStorage.undoBulkTagUpdate((await indexedDBStorage.getLatestBulkUndo())!.id);
    expect(await indexedDBStorage.getTrack(LOCAL)).toMatchObject({ rating: 3, dateModified: 1_000 });
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    expect(community.backup.entries[LOCAL]).toMatchObject({ rating: 3, dateModified: 1_000 });

    // Another computer changes a different local file, so this one reads the whole backup again.
    community.backup.entries["spotify:local:Other:Album:Song:100"] = { updatedAt: Date.now(), rating: 2, energy: 0, bpm: null, camelotKey: null, tagIds: [] };
    community.backup.revision += 1;
    expect(await runtime.syncLocalFileBackup(configuration, community.backup.revision)).toBe(true);

    // The undone value stays, with its Last Updated date unchanged, and nothing is sent again.
    expect(await indexedDBStorage.getTrack(LOCAL)).toMatchObject({ rating: 3, dateModified: 1_000 });
    const sent = community.puts.length;
    expect(await runtime.syncLocalFileBackup(configuration, community.backup.revision)).toBe(true);
    expect(community.puts).toHaveLength(sent);
  });

  it("a local file restored from a backup file stays restored", async () => {
    const community = fakeLocalFileBackup();
    const older = { rating: 2, energy: 4, bpm: null, tagIds: [], dateCreated: 100, dateModified: 1_000, name: "Track One" };
    expect(await indexedDBStorage.saveTrack(LOCAL, { ...older, rating: 5, dateModified: 3_000 })).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);

    expect(await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { [LOCAL]: older } })).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);

    expect(community.backup.entries[LOCAL]).toMatchObject({ rating: 2, energy: 4, dateModified: 1_000 });
    community.backup.revision += 1;
    expect(await runtime.syncLocalFileBackup(configuration, community.backup.revision)).toBe(true);
    expect(await indexedDBStorage.getTrack(LOCAL)).toMatchObject({ rating: 2, energy: 4, dateModified: 1_000 });
  });

  it("never lets an unchanged copy here replace a newer edit from another computer", async () => {
    const community = fakeLocalFileBackup();
    expect(await indexedDBStorage.saveTrack(LOCAL, { rating: 3, energy: 0, bpm: null, tagIds: [], dateCreated: 100, dateModified: 1_000 })).toBe(true);
    expect(await runtime.syncLocalFileBackup(configuration)).toBe(true);
    // Another computer rates it after this one last read the backup.
    community.backup.entries[LOCAL] = { ...community.backup.entries[LOCAL], rating: 4, dateModified: 5_000, updatedAt: 5_000 };
    community.backup.revision += 1;
    expect(await runtime.syncLocalFileBackup(configuration, community.backup.revision)).toBe(true);
    expect(await indexedDBStorage.getTrack(LOCAL)).toMatchObject({ rating: 4, dateModified: 5_000 });
    expect(community.backup.entries[LOCAL]).toMatchObject({ rating: 4, updatedAt: 5_000 });
  });

  it("does nothing until Community supports the local-file backup", async () => {
    runtime.capabilities = {};
    const request = vi.spyOn(globalThis, "fetch");

    await runtime.syncLocalFileBackup(configuration);

    expect(request).not.toHaveBeenCalled();
  });
});
