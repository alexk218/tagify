import type { AnnotationSnapshotV1 } from "@tagify/sync-contracts";
import { assertSyncMutationV1 } from "@tagify/sync-contracts";
import { describe, expect, it } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { TrackData } from "@/types/tagData";
import type { SyncTransactionContext } from "@/services/storage/IndexedDBStorageService";
import { withBpm, withCamelotKey, withMissingAudioFeatures } from "@/features/tag-data/utils/tagData.trackMutations";
import { normalizeTagDataStructure } from "@/features/tag-data/utils/tagData.schema";
import { buildLocalSnapshot, materializeEntity, planPulledBatch } from "../SyncRuntime";
import { createEntityReplaceIntent, memberEnteredBpm, memberEnteredKey, preserveDeviceAnnotation, syncAnnotationValues, type EntityReplaceIntent } from "../SyncLocalState";

// Invented music only. The IDs are opaque test identifiers.
const ID = "0InventedSong0000000001";
const URI = `spotify:track:${ID}`;
const entity = { provider: "spotify" as const, kind: "track" as const, providerId: ID };
const LIBRARY = "123e4567-e89b-42d3-a456-426614174004";

const fromSpotify = (): TrackData => ({ name: "Paper Lanterns Over Nowhere", artists: "The Imaginary Ferns", rating: 4, energy: 6, bpm: 124, camelotKey: "8A", tagIds: [], dateCreated: 1_000, dateModified: 2_000 });

function shadow(bpm: number | null = null, key: string | null = null): AnnotationSnapshotV1 {
  return {
    entity,
    fields: { rating: { value: 4, revision: 1 }, energy: { value: 6, revision: 1 }, bpm: { value: bpm, revision: 1 }, key: { value: key, revision: 1 } },
    tagMemberships: {}, entityRevision: 1, deleted: false,
  };
}

function context(track: TrackData): SyncTransactionContext {
  return { tracks: { [URI]: track }, playlists: {}, artists: {}, taxonomy: null, state: { cursor: { key: "cursor", value: 1 } }, appState: {}, outbox: [] };
}

describe("only BPM and key the member entered leave this computer", () => {
  it("keeps a BPM and key read from Spotify out of the Community form", () => {
    expect(syncAnnotationValues(fromSpotify(), "track")).toMatchObject({ rating: 4, bpm: null, key: null });
    // Saved before Tagify recorded where values came from: treated as not the member's.
    expect(memberEnteredBpm({ bpm: 98 })).toBeNull();
  });

  it("sends a BPM and key the member typed, flagged as theirs", async () => {
    const typed = withCamelotKey(withBpm(fromSpotify(), 131.5, 3_000), "11b", 3_000);
    expect(typed.memberAudio).toEqual({ bpm: 131.5, camelotKey: "11B" });
    const intent = createEntityReplaceIntent(URI, "track", typed, "typed-batch", fromSpotify())!;

    const [patch] = await materializeEntity(intent, shadow());

    expect(patch).toMatchObject({ type: "annotation.patch", fields: { bpm: 131.5, key: "11B" }, fieldSources: { bpm: "member", key: "member" } });
    expect(() => assertSyncMutationV1(patch)).not.toThrow();
  });

  it("sends only cleared BPM and key from an edit queued by an older version", async () => {
    const queued = {
      id: "queued-before", batchId: "queued-batch", createdAt: 1, type: "entity.replace" as const, entity,
      desired: { rating: 4, energy: 6, bpm: 124, key: null, tagIds: [] },
    } satisfies EntityReplaceIntent;

    const [patch] = await materializeEntity(queued, shadow(null, "8A"));

    expect(patch).toMatchObject({ fields: { key: null } });
    expect(patch).not.toHaveProperty("fields.bpm");
    expect(patch).not.toHaveProperty("fieldSources");
  });

  it("clears a BPM Community holds without flagging the empty value", async () => {
    const intent = {
      id: "cleared", batchId: "cleared-batch", createdAt: 1, type: "entity.replace" as const, entity,
      desired: syncAnnotationValues(fromSpotify(), "track"),
    } satisfies EntityReplaceIntent;

    const [patch] = await materializeEntity(intent, shadow(124, "8A"));

    expect(patch).toMatchObject({ fields: { bpm: null, key: null } });
    expect(patch).not.toHaveProperty("fieldSources");
  });

  it("stops treating a value as the member's once Spotify's replaces it", () => {
    const typed = withBpm({ ...fromSpotify(), bpm: null }, 140, 3_000);
    const refreshed = withBpm(typed, 124, 4_000, "spotify");
    expect(memberEnteredBpm(refreshed)).toBeNull();
    expect(refreshed.memberAudio).toBeUndefined();
    const filled = withMissingAudioFeatures({ ...fromSpotify(), bpm: null, camelotKey: null, memberAudio: { bpm: 140, camelotKey: "3A" } }, { bpm: 124, camelotKey: "8A" });
    expect(memberEnteredBpm(filled)).toBeNull();
    expect(memberEnteredKey(filled)).toBeNull();
    expect(filled.dateModified).toBe(2_000);
  });

  it("uploads a library without Spotify's BPM and key and keeps every date", async () => {
    const spotifyOnly = { ...fromSpotify(), rating: 0, energy: 0 };
    const typed = withBpm(fromSpotify(), 100, 3_000);
    const data = { ...defaultTagData, tracks: { [URI]: typed, "spotify:track:0InventedSong0000000002": spotifyOnly } };

    const snapshot = await buildLocalSnapshot(LIBRARY, data);

    expect(snapshot.annotations).toHaveLength(1);
    expect(snapshot.annotations[0]).toMatchObject({ fields: { bpm: { value: 100 }, key: { value: null } }, fieldSources: { bpm: "member" } });
    expect(typed.dateModified).toBe(3_000);
    expect(spotifyOnly.dateModified).toBe(2_000);
  });

  it("keeps this computer's Spotify BPM when Community's copy has none, and records another device's typed value as the member's", () => {
    const cleared = planPulledBatch(context(fromSpotify()), {
      cursor: 2, batchId: "b2", committedAt: "2026-12-11T00:00:00.000Z",
      operations: [{ type: "annotation.patch", operationId: "123e4567-e89b-42d3-a456-426614174010", origin: "web", entity, fields: { bpm: null, key: null }, expectedRevisions: { bpm: 1, key: 1 } }],
    }, { own: false, keepLocalAppState: new Map(), conflicts: [] });
    expect(cleared.tracks?.[URI]).toBeUndefined();

    const typedElsewhere = planPulledBatch(context(fromSpotify()), {
      cursor: 2, batchId: "b3", committedAt: "2026-12-11T00:00:00.000Z",
      operations: [{ type: "annotation.patch", operationId: "123e4567-e89b-42d3-a456-426614174011", origin: "web", entity, fields: { bpm: 90 }, expectedRevisions: { bpm: 1 }, fieldSources: { bpm: "member" } }],
    }, { own: false, keepLocalAppState: new Map(), conflicts: [] });
    expect(typedElsewhere.tracks?.[URI]).toMatchObject({ bpm: 90, camelotKey: "8A", memberAudio: { bpm: 90 } });
  });

  it("keeps the device's Spotify values and dates when a cloud copy without them is restored", () => {
    const device = fromSpotify();
    const restored = preserveDeviceAnnotation({ ...device, bpm: null, camelotKey: null, dateModified: 9_000 }, device, "track");
    expect(restored).toMatchObject({ bpm: 124, camelotKey: "8A", dateModified: 2_000 });
    expect(memberEnteredBpm(restored)).toBeNull();
  });

  it("keeps the member flag through saving and importing", () => {
    const typed = withBpm(fromSpotify(), 77, 3_000);
    const saved = normalizeTagDataStructure({ ...defaultTagData, tracks: { [URI]: typed } });
    expect(saved.tracks[URI].memberAudio).toEqual({ bpm: 77 });
  });
});
