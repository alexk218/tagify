import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { markConfirmedMembershipBaselines } from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { recordingAnnotations } from "@/features/recording-reuse/utils/recordingReuse";
import { SONG_CHECK_WAIT_MS } from "@/services/SmartPlaylistSongCopies";
import { SmartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { planPulledBatch } from "@/services/sync/SyncRuntime";
import { setDesktopSyncConfiguration, type DesktopSyncConfiguration } from "@/services/sync/SyncLocalState";
import type { RecordingIdentity } from "@/types/tagData";

const A = "spotify:track:0InventedSong000000001", B = "spotify:track:0InventedSong000000002";
const identity = { isrc: "QZINV2400001", artistIds: ["a".repeat(22)], durationMs: 200_000, name: "Velvet Harbor" };
const list = (id: string, ratingFilters: number[]): SmartPlaylistCriteria => ({
  id, playlistId: id, playlistName: id, isActive: true, createdAt: 1, lastSyncAt: 1, smartPlaylistTrackUris: [],
  criteria: { includeTagClauses: [], clauseConnectors: [], ratingFilters, energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null },
});
const LISTS = [list("five", [5]), list("four-up", [4, 4.5, 5])];
let members: Record<string, string[]>;
let cursor = 0;
const EDITED = "2026-12-28T19:59:00.000Z";
let identities: Record<string, RecordingIdentity | undefined>;
let getIdentity: MockInstance<Parameters<typeof spotifyApiService.getRecordingIdentity>, ReturnType<typeof spotifyApiService.getRecordingIdentity>>;
/** One edit made on a phone, as a pull from Community saves it here. */
async function phoneRates(uri: string, rating: number | null, syncNow = true) {
  cursor += 1;
  const operation = { type: "annotation.patch", operationId: `op-${cursor}`, entity: { provider: "spotify", kind: "track", providerId: uri.split(":")[2] }, fields: { rating }, expectedRevisions: { rating: 0 }, modifiedAt: EDITED };
  const batch = { batchId: `batch-${cursor}`, cursor, committedAt: "2026-12-28T20:00:00.000Z", operations: [operation] } as unknown as Parameters<typeof planPulledBatch>[1];
  const outcome = await indexedDBStorage.runSyncTransaction({ tracks: [uri], playlists: [], artists: [], taxonomy: false, stateKeys: ["cursor", `entity:spotify:track:${uri.split(":")[2]}`], appStateDomains: [] },
    (context) => planPulledBatch(context, batch, { own: false, keepLocalAppState: new Map(), conflicts: [] }));
  if (syncNow) await new SmartPlaylistSyncService().syncTracks(Object.fromEntries(await Promise.all((outcome.changedTracks ?? []).map(async (changed) => [changed, await indexedDBStorage.getTrack(changed)]))));
}
const sync = async (uri: string) => new SmartPlaylistSyncService().syncTracks({ [uri]: await indexedDBStorage.getTrack(uri) });
const link = async () => {
  const saved = await indexedDBStorage.getRecordingTracks([A, B]);
  return indexedDBStorage.linkRecordings(Object.fromEntries([A, B].map((uri) => [uri, { identity, annotations: recordingAnnotations(saved[uri]), details: { name: identity.name } }])), A, false, { automatic: true });
};

beforeEach(async () => {
  localStorage.clear(); cursor = 0;
  vi.stubGlobal("indexedDB", new IDBFactory());
  expect(await indexedDBStorage.init()).toBe(true);
  vi.spyOn(storageService, "isReady").mockReturnValue(true);
  delete window.__tagifyRecordingChecks;
  identities = { [A]: identity, [B]: identity };
  getIdentity = vi.spyOn(spotifyApiService, "getRecordingIdentity").mockImplementation(async (uri) => identities[uri]);
  members = { five: [], "four-up": [] };
  const read = async (id: string) => [...members[id]];
  vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockImplementation(read);
  vi.spyOn(spotifyApiService, "getTrackUrisForBackgroundSync").mockImplementation(read as never);
  vi.spyOn(spotifyApiService, "updatePlaylistTracks").mockImplementation(async (id, added, removed, _known, options) => {
    if (added.length) await options?.beforeWrite?.(added, "add");
    if (removed.length) await options?.beforeWrite?.(removed, "remove");
    members[id] = [...members[id].filter((uri) => !removed.includes(uri)), ...added];
    return { added, removed, alreadyPresent: [], success: true };
  });
  expect(await indexedDBStorage.saveAll({ ...defaultTagData, tracks: {}, smartPlaylists: LISTS })).toBe(true);
  markConfirmedMembershipBaselines(LISTS, new Set(LISTS.map((item) => item.playlistId)));
});
afterEach(() => { indexedDBStorage.resetConnection(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });


const both = (uris: string[]) => ({ five: uris, "four-up": uris });
const recheck = () => new SmartPlaylistSyncService().reconcileAll();
const saveSong = async (uri: string, data: Record<string, unknown>) =>
  indexedDBStorage.saveTrack(uri, { rating: 0, energy: 0, bpm: null, camelotKey: null, tagIds: [], dateCreated: 100, dateModified: 100, ...data } as never);

describe("a song tagged on a phone whose other release is saved too", () => {
  it.each([["the first release first", A, B], ["the second release first", B, A]])("joins each playlist once when both arrive before Tagify linked them: %s", async (_name, first, second) => {
    await phoneRates(first, 5);
    await phoneRates(second, 5);
    expect(members).toEqual(both([first]));
    // A restart and later checks, before and after the copies are linked.
    await recheck(); await recheck();
    expect(members).toEqual(both([first]));
    await link(); await recheck();
    expect(members).toEqual(both([first]));
    expect(getIdentity).toHaveBeenCalledTimes(2);
  });
  it("joins once when both arrive in one pass or are first seen by a full check", async () => {
    await phoneRates(A, 5, false); await phoneRates(B, 5, false);
    await new SmartPlaylistSyncService().syncTracks((await indexedDBStorage.getRecordingTracks([A, B])));
    expect(members).toEqual(both([A]));
    members = { five: [], "four-up": [] };
    await recheck();
    expect(members).toEqual(both([A]));
  });
  it("joins once when Tagify linked the copies before the other one syncs", async () => {
    await phoneRates(A, 5); await link(); await sync(B); await recheck();
    expect(members).toEqual(both([A]));
  });
  it("recognizes a copy rated in Spotify by its title and recording", async () => {
    await saveSong(A, { rating: 5, name: "Velvet Harbor" }); await sync(A);
    await saveSong(B, { rating: 5, name: "Velvet Harbor (feat. Someone)" }); await sync(B); await recheck();
    expect(members).toEqual(both([A]));
  });
  it("keeps edit times and leaves the saved ratings alone", async () => {
    await phoneRates(A, 5); await phoneRates(B, 5); await recheck();
    const saved = await indexedDBStorage.getRecordingTracks([A, B]);
    expect([saved[A].dateModified, saved[B].dateModified]).toEqual([Date.parse(EDITED), Date.parse(EDITED)]);
    expect([saved[A].rating, saved[B].rating]).toEqual([5, 5]);
  });
  it("joins the playlist only the second release matches", async () => {
    await phoneRates(A, 4); await phoneRates(B, 5); await recheck();
    expect(members.five).toEqual([B]);
  });
  it("doesn't add back the second copy of an old double once it is removed in Spotify", async () => {
    await saveSong(A, { rating: 5 }); await saveSong(B, { rating: 5 });
    members = both([A, B]); await recheck();
    expect(members).toEqual(both([A, B]));
    members = both([A]); await recheck(); await sync(B);
    expect(members).toEqual(both([A]));
  });
});

describe("songs that stay separate", () => {
  it.each([
    ["a live version", { ...identity, name: "Velvet Harbor (Live)" }],
    ["a different length", { ...identity, durationMs: 260_000 }],
    ["a different recording", { ...identity, isrc: "QZINV2400002", durationMs: 201_000 }],
  ])("%s", async (_name, other) => {
    identities[B] = other;
    await phoneRates(A, 5); await phoneRates(B, 5); await recheck();
    expect(members).toEqual(both([A, B]));
  });
  it.each([["kept unlinked", { recordingReuseDisabled: true }], ["marked as different songs", { recordingNotSameAs: [A] }]])("copies %s on purpose", async (_name, choice) => {
    await phoneRates(A, 5);
    await saveSong(B, { rating: 5, recordingIdentity: identity, ...choice }); await sync(B); await recheck();
    expect(members).toEqual(both([A, B]));
  });
  it("two copies already in a playlist", async () => {
    await saveSong(A, { rating: 5, recordingIdentity: identity }); await saveSong(B, { rating: 5, recordingIdentity: identity });
    members = both([A, B]);
    await recheck(); await sync(B); await recheck();
    expect(members).toEqual(both([A, B]));
  });
});

describe("when Spotify can't say which recording a song is", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("waits, adds nothing twice, and catches up by itself", async () => {
    await phoneRates(A, 5);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    getIdentity.mockRejectedValueOnce(new Error("unavailable"));
    await phoneRates(B, 5);
    expect(members).toEqual(both([A]));
    expect((await indexedDBStorage.getTrack(B))?.recordingIdentity).toBeUndefined();
    // Its own timer asks again after Spotify's cooldown.
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    await vi.waitFor(async () => expect((await indexedDBStorage.getTrack(B))?.recordingIdentity).toMatchObject(identity));
    await sync(B);
    expect(members).toEqual(both([A]));
  });
  it("adds the song after the wait", async () => {
    await phoneRates(A, 5);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    getIdentity.mockRejectedValue(new Error("unavailable"));
    const service = new SmartPlaylistSyncService();
    await phoneRates(B, 5, false);
    const run = async () => service.syncTracks({ [B]: await indexedDBStorage.getTrack(B) });
    await run();
    expect(members).toEqual(both([A]));
    vi.setSystemTime(Date.now() + SONG_CHECK_WAIT_MS + 1000);
    await run();
    expect(members).toEqual(both([A, B]));
  });
  it("waits while the song already there can't be identified, then adds no double", async () => {
    await phoneRates(A, 5);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    let down = true;
    getIdentity.mockImplementation(async (uri) => { if (uri === A && down) throw new Error("unavailable"); return identities[uri]; });
    await phoneRates(B, 5);
    expect(members).toEqual(both([A]));
    down = false;
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    await vi.waitFor(async () => expect((await indexedDBStorage.getTrack(A))?.recordingIdentity).toMatchObject(identity));
    await sync(B); await recheck();
    expect(members).toEqual(both([A]));
  });
  it("adds a different song after the wait when the one already there is never identified", async () => {
    identities[B] = { ...identity, isrc: "QZINV2400002", name: "Paper Lanterns" };
    await phoneRates(A, 5);
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    getIdentity.mockImplementation(async (uri) => { if (uri === A) throw new Error("unavailable"); return identities[uri]; });
    const service = new SmartPlaylistSyncService();
    await phoneRates(B, 5, false);
    const run = async () => service.syncTracks({ [B]: await indexedDBStorage.getTrack(B) });
    await run();
    expect(members).toEqual(both([A]));
    vi.setSystemTime(Date.now() + SONG_CHECK_WAIT_MS + 1000);
    await run();
    expect(members).toEqual(both([A, B]));
  });
  it("finds the copy among more unidentified songs than one pass can ask about", async () => {
    const others = Array.from({ length: 8 }, (_, i) => `spotify:track:0InventedOther0000000${i}`);
    others.forEach((uri, i) => { identities[uri] = { ...identity, isrc: `QZINV250000${i}`, name: `Invented ${i}` }; });
    for (const uri of [...others, A]) await saveSong(uri, { rating: 5 });
    members = both([...others, A]); await recheck();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: Date.now() });
    await phoneRates(B, 5);
    expect(members).toEqual(both([...others, A]));
    vi.setSystemTime(Date.now() + 61_000);
    await sync(B); await recheck();
    expect((await indexedDBStorage.getTrack(A))?.recordingIdentity).toMatchObject(identity);
    expect(members).toEqual(both([...others, A]));
  });
  it("adds a song Spotify has no recording for", async () => {
    await phoneRates(A, 5); identities[B] = undefined; await phoneRates(B, 5);
    expect(members).toEqual(both([A, B]));
  });
});

describe("a rating removed on the phone", () => {
  it("leaves every linked release, in every playlist, straight away", async () => {
    await phoneRates(A, 5); await link(); await sync(B);
    await phoneRates(A, null);
    expect(members).toEqual(both([]));
    expect(await indexedDBStorage.getRecordingTracks([A, B])).toEqual({});
    await recheck();
    expect(members).toEqual(both([]));
  });
  it("queues the linked release's removal for Community", async () => {
    await phoneRates(A, 5); await link();
    const tracks = await indexedDBStorage.getRecordingTracks([A, B]);
    setDesktopSyncConfiguration({
      accountId: "account-a", libraryId: "library-a", deviceId: "device-a", apiBaseUrl: "https://community.tagify.fm",
      supabaseUrl: "https://example.supabase.co", supabasePublishableKey: "publishable-key", accessToken: "token",
    } as DesktopSyncConfiguration);
    const operation = { type: "annotation.patch", operationId: "op-9", entity: { provider: "spotify", kind: "track", providerId: A.split(":")[2] }, fields: { rating: null }, expectedRevisions: { rating: 1 }, modifiedAt: EDITED };
    const writes = planPulledBatch({ tracks, playlists: {}, artists: {}, taxonomy: null, state: {}, appState: {}, outbox: [] },
      { batchId: "batch-9", cursor: 9, committedAt: EDITED, operations: [operation] } as unknown as Parameters<typeof planPulledBatch>[1],
      { own: false, keepLocalAppState: new Map(), conflicts: [] });
    expect(writes.tracks).toEqual({ [A]: null, [B]: null });
    expect(writes.intents).toHaveLength(1);
    expect(writes.intents![0]).toMatchObject({ type: "entity.delete", entity: { providerId: B.split(":")[2] } });
  });
  it("leaves a release that is only the same recording, not linked, as rated", async () => {
    await phoneRates(A, 5); await phoneRates(B, 5);
    await phoneRates(A, null); await recheck();
    expect(members).toEqual(both([B]));
  });
  it("removes both copies of a linked song that is already in twice", async () => {
    await phoneRates(A, 5); await link();
    members = both([A, B]); await recheck();
    await phoneRates(A, null); await recheck();
    expect(members).toEqual(both([]));
  });
});
