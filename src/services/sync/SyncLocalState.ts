import type { AnnotationFieldSourcesV1, SyncEntityRefV1, TagMembershipMethod } from "@tagify/sync-contracts";
import type { ArtistData, PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";
import { normalizeCamelotKey } from "@/utils/camelotKey";
import { withoutUntouchedTastePacks } from "@/utils/tastePackTaxonomy";
import { isOnboardingPreviewActive, onboardingPreviewDatabaseName } from "@/features/onboarding/preview/onboardingPreview";
import {
  SYNC_OUTBOX_CHANGED_EVENT,
  LOCAL_PERSISTENCE_EVENT,
  type LocalPersistenceDetail,
} from "@/constants/windowEvents";

export const TAGIFY_DATABASE_VERSION = 13;
export const SYNC_STORES = {
  OUTBOX: "sync-outbox",
  STATE: "sync-state",
  CONFLICTS: "sync-conflicts",
  TOMBSTONES: "sync-tombstones",
  APP_STATE: "sync-app-state",
  RECOVERY_CHECKPOINT: "sync-recovery-checkpoint",
  PRIVATE_NOTES: "private-notes",
} as const;
/** The sync-state record of how far the library history catch-up got (LibraryHistoryBackfill.ts). */
export const HISTORY_BACKFILL_STATE_KEY = "history-backfill";
export const STATS_BASELINE_CHANGED_EVENT = "tagify:statsBaselineChanged";
export { SYNC_OUTBOX_CHANGED_EVENT };
/** Local-file tracks have no outbox intent; this asks sync to back them up. */
export const LOCAL_FILES_CHANGED_EVENT = "tagify:localFilesChanged";

const ACCOUNT_KEY = "tagify:sync:account-id";
const CONFIG_KEY = "tagify:sync:configuration";
const DISCONNECTED_PROVENANCE_KEY = "tagify:sync:disconnected-provenance";
const notifyingTransactions = new WeakSet<IDBTransaction>();

// The Tagify page and the background extension are separate bundles, each
// with its own copy of this module. Sync runs in the extension, so the
// registry of unsaved-edit flushers must be shared through the window.
function localPersistenceFlushers(): Set<() => Promise<void>> {
  return (window.__tagifyLocalPersistenceFlushers ??= new Set());
}

export function setLocalPersistencePaused(paused: boolean): void {
  window.__tagifyLocalPersistencePaused = paused;
  window.dispatchEvent(new CustomEvent<LocalPersistenceDetail>(LOCAL_PERSISTENCE_EVENT, { detail: { paused } }));
}

export function isLocalPersistencePaused(): boolean {
  return window.__tagifyLocalPersistencePaused === true;
}

export function registerLocalPersistenceFlusher(flusher: () => Promise<void>): () => void {
  localPersistenceFlushers().add(flusher);
  return () => { localPersistenceFlushers().delete(flusher); };
}

export async function flushLocalPersistence(): Promise<void> {
  await Promise.all([...localPersistenceFlushers()].map((flusher) => flusher()));
}

export type SyncableEntityData = TrackData | PlaylistData | ArtistData;

// Community accepts a narrower set of values than a device library can hold
// (old imports, manual entries, Community installs). Values are converted at
// the sync boundary so a single unsupported value can never stop every later
// backup. The device copy keeps the original value.
export const SYNC_NAME_MAX_LENGTH = 80;
const SYNC_SAFE_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function normalizeSyncRating(rating: number | null | undefined): number | null {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating <= 0) return null;
  const halfStep = Math.min(5, Math.round(rating * 2) / 2);
  return halfStep > 0 ? halfStep : null;
}

export function normalizeSyncEnergy(energy: number | null | undefined): number | null {
  if (typeof energy !== "number" || !Number.isFinite(energy) || energy <= 0) return null;
  const level = Math.min(10, Math.round(energy));
  return level > 0 ? level : null;
}

export function normalizeSyncBpm(bpm: number | null | undefined): number | null {
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm < 20 || bpm > 400) return null;
  return Math.round(bpm * 100) / 100;
}

export function normalizeSyncKey(key: string | null | undefined): string | null {
  return normalizeCamelotKey(key);
}

type TrackAudio = Pick<TrackData, "bpm" | "camelotKey" | "memberAudio">;

/**
 * The BPM Tagify Community may receive for a song: only one the member entered
 * themselves. A BPM read from Spotify (or saved before Tagify recorded where it
 * came from) stays on this computer.
 */
export function memberEnteredBpm(track: Partial<TrackAudio> | null | undefined): number | null {
  const bpm = normalizeSyncBpm(track?.bpm);
  return bpm !== null && bpm === normalizeSyncBpm(track?.memberAudio?.bpm) ? bpm : null;
}

/** The key Tagify Community may receive for a song; see `memberEnteredBpm`. */
export function memberEnteredKey(track: Partial<TrackAudio> | null | undefined): string | null {
  const key = normalizeSyncKey(track?.camelotKey);
  return key !== null && key === normalizeSyncKey(track?.memberAudio?.camelotKey) ? key : null;
}

/** The `fieldSources` flags for the BPM and key Community may receive, or undefined when neither. */
export function syncFieldSources(bpm: number | null, key: string | null): AnnotationFieldSourcesV1 | undefined {
  if (bpm === null && key === null) return undefined;
  return { ...(bpm !== null ? { bpm: "member" as const } : {}), ...(key !== null ? { key: "member" as const } : {}) };
}

/**
 * Records `memberAudio` for the BPM and key the track now holds, keeping only
 * entries that still match: `entered` lists the fields the member just set.
 */
export function withMemberAudio<T extends TrackAudio>(track: T, entered: { bpm?: boolean; camelotKey?: boolean }, ...candidates: (TrackAudio["memberAudio"] | undefined)[]): T {
  const sources = [track.memberAudio, ...candidates];
  const bpm = normalizeSyncBpm(track.bpm);
  const key = normalizeSyncKey(track.camelotKey);
  const memberBpm = bpm !== null && (entered.bpm || sources.some((entry) => normalizeSyncBpm(entry?.bpm) === bpm)) ? track.bpm as number : undefined;
  const memberKey = key !== null && (entered.camelotKey || sources.some((entry) => normalizeSyncKey(entry?.camelotKey) === key)) ? key : undefined;
  const next = { ...track };
  if (memberBpm === undefined && memberKey === undefined) delete next.memberAudio;
  else next.memberAudio = { ...(memberBpm !== undefined ? { bpm: memberBpm } : {}), ...(memberKey !== undefined ? { camelotKey: memberKey } : {}) };
  return next;
}

export function syncTimestamp(milliseconds: number | null | undefined): string | undefined {
  return typeof milliseconds === "number" && Number.isFinite(milliseconds) && milliseconds > 0
    ? new Date(milliseconds).toISOString()
    : undefined;
}

export function syncTimestamps(data: { dateCreated?: number; dateModified?: number }): { createdAt?: string; modifiedAt?: string } {
  const createdAt = syncTimestamp(data.dateCreated);
  const modifiedAt = syncTimestamp(data.dateModified);
  return { ...(createdAt ? { createdAt } : {}), ...(modifiedAt ? { modifiedAt } : {}) };
}

/** Milliseconds from a Community timestamp, or undefined when absent or invalid. */
export function deviceTimestamp(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? milliseconds : undefined;
}

export function isSyncSafeId(id: unknown): id is string {
  return typeof id === "string" && SYNC_SAFE_ID.test(id);
}

/** A close, Community-safe spelling of a name: no angle brackets, at most 80 characters. */
export function normalizeSyncName(name: unknown, fallback: string): string {
  const cleaned = (typeof name === "string" ? name : "")
    .replace(LONE_SURROGATE, "\uFFFD")
    .replace(/</g, "\u2039")
    .replace(/>/g, "\u203A")
    .trim();
  let result = "";
  for (const character of cleaned) {
    if (result.length + character.length > SYNC_NAME_MAX_LENGTH) break;
    result += character;
  }
  return result.trim() || fallback;
}

export interface ReplicaManifest {
  key: "replica-manifest";
  accountId: string;
  libraryId: string;
  storageSchemaVersion: number;
  protocolVersion: number;
  appliedCursor: number;
  snapshotChecksum: string | null;
  appStateAppliedAt: string | null;
  initializedAt: string;
  updatedAt: string;
}

export type LocalReplicaClassification = "fresh-default" | "meaningful-unlinked" | "initialized-replica";

export type SyncAnnotationField = "rating" | "energy" | "bpm" | "key";
export const SYNC_ANNOTATION_FIELDS: readonly SyncAnnotationField[] = ["rating", "energy", "bpm", "key"];

/** An item's annotation in the form Community stores. */
export interface SyncAnnotationValues {
  rating: number | null; energy: number | null; bpm: number | null; key: string | null; tagIds: string[];
}

export interface EntityReplaceIntent {
  id: string;
  batchId: string;
  createdAt: number;
  type: "entity.replace";
  entity: SyncEntityRefV1;
  desired: SyncAnnotationValues & {
    /** Tagify's own first-saved and last-changed times (ISO), so a restore keeps Last Updated order. */
    createdAt?: string; modifiedAt?: string;
    /**
     * Tag origin: how this edit changed each tag it added or removed (typed,
     * bulk, copied...). Only sent to Community, never stored on the record or
     * in backups. A tag without one is sent without a method (`unknown`).
     */
    tagMethods?: Record<string, TagMembershipMethod>;
    /**
     * Set by versions that queue only BPM and key the member entered. An edit
     * queued before then may hold values read from Spotify, so only its
     * cleared BPM or key is sent.
     */
    memberAudioOnly?: true;
  };
  /**
   * The annotation just before this edit. Only fields and tags that differ
   * from it count as this device's change, so a queued edit never reverts
   * what another device changed meanwhile. Intents queued by older versions
   * have no base and send the whole annotation.
   */
  base?: SyncAnnotationValues;
}

export interface EntityDeleteIntent {
  id: string;
  batchId: string;
  createdAt: number;
  type: "entity.delete";
  entity: SyncEntityRefV1;
  /** The annotation before it was removed; see EntityReplaceIntent.base. */
  base?: SyncAnnotationValues;
}

/** The fields and tags this device changed, or "all" when an older intent has no base. */
export type EntityEdits = { fields: SyncAnnotationField[]; tagIds: string[] } | "all";

export interface TaxonomyReplaceIntent {
  id: string;
  batchId: string;
  createdAt: number;
  type: "taxonomy.replace";
  taxonomy: TagTaxonomy;
  /**
   * The device taxonomy before its first unsent edit. Only differences from
   * this base are sent, so a queued edit never reverts or deletes taxonomy
   * changes made on another device in the meantime. Intents queued by older
   * versions have no base and replace the whole taxonomy.
   */
  base?: TagTaxonomy;
}

export interface SnapshotReplaceIntent {
  id: string;
  batchId: string;
  createdAt: number;
  type: "library.snapshot";
  reason: "import" | "migration" | "reset";
}

export type LocalSyncIntent = EntityReplaceIntent | EntityDeleteIntent | TaxonomyReplaceIntent | SnapshotReplaceIntent;

export interface DesktopSyncConfiguration {
  accountId: string;
  libraryId: string;
  deviceId: string;
  apiBaseUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  profile?: {
    id?: string | null;
    handle: string | null;
    displayName: string | null;
  };
}

/**
 * A Community session is refreshed this long before it expires (by this
 * device's clock), so neither a request nor the live connection ever
 * carries an expired one, even when the clock is a few minutes off.
 */
export const SESSION_REFRESH_AHEAD_MS = 5 * 60_000;

/** Whether a session is close enough to expiring that it should be refreshed before use. */
export function sessionNeedsRefresh(configuration: Pick<DesktopSyncConfiguration, "expiresAt">, now = Date.now()): boolean {
  return !(configuration.expiresAt * 1_000 - now > SESSION_REFRESH_AHEAD_MS);
}

export interface DisconnectedSyncProvenance {
  accountId: string;
  libraryId: string;
  disconnectedAt: string;
  profile?: DesktopSyncConfiguration["profile"];
}

export function getActiveSyncAccountId(): string | null {
  try { return localStorage.getItem(ACCOUNT_KEY); } catch { return null; }
}

export function getTagifyDatabaseName(): string {
  // The onboarding preview opens its own empty library, never the real one.
  if (isOnboardingPreviewActive()) return onboardingPreviewDatabaseName("tagify-db");
  const accountId = getActiveSyncAccountId();
  return accountId ? `tagify-db:${accountId}` : "tagify-db";
}

/**
 * Whether this computer still holds a library from a Community account. Losing the saved
 * connection leaves that library behind, which tells a lost connection apart from a new user.
 */
export async function hasCommunityLibraryOnThisComputer(): Promise<boolean> {
  try {
    if (typeof indexedDB?.databases !== "function" || isOnboardingPreviewActive()) return false;
    return (await indexedDB.databases()).some((database) => database.name?.startsWith("tagify-db:"));
  } catch {
    return false;
  }
}

export function isActiveSyncDatabase(database: Pick<IDBDatabase, "name"> | null): boolean {
  return database?.name === getTagifyDatabaseName();
}

export function getDesktopSyncConfiguration(): DesktopSyncConfiguration | null {
  try {
    const value = localStorage.getItem(CONFIG_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value) as DesktopSyncConfiguration;
    return parsed.accountId && parsed.deviceId && parsed.apiBaseUrl ? parsed : null;
  } catch { return null; }
}

export function setDesktopSyncConfiguration(configuration: DesktopSyncConfiguration | null): void {
  if (configuration) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(configuration));
    localStorage.setItem(ACCOUNT_KEY, configuration.accountId);
  } else {
    localStorage.removeItem(CONFIG_KEY);
    localStorage.removeItem(ACCOUNT_KEY);
  }
}

export function getDisconnectedSyncProvenance(): DisconnectedSyncProvenance | null {
  try {
    const value = localStorage.getItem(DISCONNECTED_PROVENANCE_KEY);
    if (!value) return null;
    const parsed = JSON.parse(value) as DisconnectedSyncProvenance;
    return parsed.accountId && parsed.libraryId && parsed.disconnectedAt ? parsed : null;
  } catch {
    return null;
  }
}

export function setDisconnectedSyncProvenance(
  provenance: DisconnectedSyncProvenance | null,
): void {
  if (provenance) {
    localStorage.setItem(DISCONNECTED_PROVENANCE_KEY, JSON.stringify(provenance));
  } else {
    localStorage.removeItem(DISCONNECTED_PROVENANCE_KEY);
  }
}

/** Whether this device syncs now, chose to disconnect earlier, or has never connected. */
export function getDesktopSyncConnectionState(): "connected" | "disconnected" | "not_connected" {
  if (getDesktopSyncConfiguration()) return "connected";
  return getDisconnectedSyncProvenance() ? "disconnected" : "not_connected";
}

export function isSyncCaptureEnabled(): boolean {
  return !isLocalPersistencePaused() && Boolean(getDesktopSyncConfiguration());
}

export function entityFromUri(uri: string, storageKind: "track" | "playlist" | "artist"): SyncEntityRefV1 | null {
  const match = uri.match(/^spotify:(track|album|playlist|artist):([A-Za-z0-9]{10,64})$/);
  if (!match) return null;
  const kind = match[1] as SyncEntityRefV1["kind"];
  if (storageKind === "track" && kind !== "track") return null;
  if (storageKind === "playlist" && kind !== "playlist" && kind !== "album") return null;
  if (storageKind === "artist" && kind !== "artist") return null;
  return { provider: "spotify", kind, providerId: match[2] };
}

export const EMPTY_SYNC_ANNOTATION: Readonly<SyncAnnotationValues> = Object.freeze({ rating: null, energy: null, bpm: null, key: null, tagIds: [] });

/** The Community form of a saved record; a missing record has no annotation. */
export function syncAnnotationValues(data: SyncableEntityData | null | undefined, storageKind: "track" | "playlist" | "artist"): SyncAnnotationValues {
  if (!data) return { ...EMPTY_SYNC_ANNOTATION, tagIds: [] };
  const track = storageKind === "track" ? data as TrackData : null;
  return {
    rating: normalizeSyncRating(data.rating),
    energy: normalizeSyncEnergy(data.energy),
    // Only BPM and key the member entered leave this computer; see memberEnteredBpm.
    bpm: memberEnteredBpm(track),
    key: memberEnteredKey(track),
    tagIds: [...new Set(data.tagIds ?? [])].filter(isSyncSafeId).sort(),
  };
}

/**
 * Shows a record from the cloud copy without losing what only the device
 * holds. Community stores normalized values, so wherever the device's own
 * value normalizes to the cloud value the device keeps its original (exact
 * rating, BPM, key spelling, tags Community cannot store). The device's dates
 * stay by default. Reviewed reconciliation can adopt the saved canonical
 * dates so stats and Last Updated agree across replicas.
 */
export function preserveDeviceAnnotation<T extends SyncableEntityData>(incoming: T, device: T, storageKind: "track" | "playlist" | "artist", dates: "device" | "canonical" = "device"): T {
  const next = { ...incoming };
  if (device.dateCreated !== undefined && (dates === "device" || incoming.dateCreated === undefined)) next.dateCreated = device.dateCreated;
  if (device.dateModified !== undefined && (dates === "device" || incoming.dateModified === undefined)) next.dateModified = device.dateModified;
  if (normalizeSyncRating(device.rating) === normalizeSyncRating(next.rating)) next.rating = device.rating;
  if (normalizeSyncEnergy(device.energy) === normalizeSyncEnergy(next.energy)) next.energy = device.energy;
  if (storageKind === "track") {
    const deviceTrack = device as TrackData;
    const nextTrack = next as TrackData;
    // Community never receives a BPM or key this device read from Spotify, so
    // its empty value there keeps the device's.
    if (normalizeSyncBpm(nextTrack.bpm) === null && memberEnteredBpm(deviceTrack) === null) nextTrack.bpm = deviceTrack.bpm;
    if (normalizeSyncKey(nextTrack.camelotKey) === null && memberEnteredKey(deviceTrack) === null) nextTrack.camelotKey = deviceTrack.camelotKey;
    if (normalizeSyncBpm(deviceTrack.bpm) === normalizeSyncBpm(nextTrack.bpm)) nextTrack.bpm = deviceTrack.bpm;
    if (normalizeSyncKey(deviceTrack.camelotKey) === normalizeSyncKey(nextTrack.camelotKey)) nextTrack.camelotKey = deviceTrack.camelotKey;
    const merged = withMemberAudio(nextTrack, {}, deviceTrack.memberAudio);
    if (merged.memberAudio) nextTrack.memberAudio = merged.memberAudio; else delete nextTrack.memberAudio;
  }
  const deviceTags = device.tagIds ?? [];
  const cloudTags = new Set(next.tagIds ?? []);
  const deviceSynced = new Set(deviceTags.filter(isSyncSafeId));
  if (deviceSynced.size === cloudTags.size && [...deviceSynced].every((tagId) => cloudTags.has(tagId))) {
    next.tagIds = [...deviceTags];
  } else {
    next.tagIds = [...cloudTags, ...new Set(deviceTags.filter((tagId) => !isSyncSafeId(tagId)))];
  }
  return next;
}

/**
 * Pass `previous` (the saved record before this write, or null when there was
 * none) so only this edit's changes are sent. Leaving it out sends the whole
 * annotation, as older versions did.
 */
export function createEntityReplaceIntent(uri: string, storageKind: "track" | "playlist" | "artist", data: SyncableEntityData, batchId: string = crypto.randomUUID(), previous?: SyncableEntityData | null, tagMethods?: Record<string, TagMembershipMethod>): EntityReplaceIntent | null {
  const entity = entityFromUri(uri, storageKind);
  if (!entity) return null;
  const methods = Object.entries(tagMethods ?? {}).filter(([tagId]) => isSyncSafeId(tagId));
  return {
    id: crypto.randomUUID(), batchId, createdAt: Date.now(), type: "entity.replace", entity,
    desired: { ...syncAnnotationValues(data, storageKind), ...syncTimestamps(data), ...(methods.length ? { tagMethods: Object.fromEntries(methods) } : {}), memberAudioOnly: true },
    ...(previous === undefined ? {} : { base: syncAnnotationValues(previous, storageKind) }),
  };
}

/** Queues a saved record's change, with the tag methods noted for it (see noteTagMethods). */
export function makeEntityReplaceIntent(uri: string, storageKind: "track" | "playlist" | "artist", data: SyncableEntityData, batchId: string = crypto.randomUUID(), previous?: SyncableEntityData | null): EntityReplaceIntent | null {
  if (!isSyncCaptureEnabled()) return null;
  return createEntityReplaceIntent(uri, storageKind, data, batchId, previous, takeTagMethods(uri, previous?.tagIds, data.tagIds));
}

/**
 * Tag origin (tagify-community `docs/TAG_ORIGIN_2026-11.md`). Edits are saved
 * later and in other places than where the member made them (the editors save
 * after a short delay, linked releases copy edits), so the place that knows
 * how a tag changed notes it here and the saved change picks it up. A note
 * only applies to the same change (same item, tag and on/off) on the same
 * account, is used once and expires, so it can't label a later edit.
 */
interface TagMethodNote { method: TagMembershipMethod; present: boolean; at: number }

const TAG_METHOD_NOTE_TTL_MS = 10 * 60_000;
const MAX_TAG_METHOD_NOTES = 20_000;

declare global {
  interface Window { __tagifyTagMethodNotes?: Map<string, TagMethodNote> }
}

// Shared through the window like the persistence flushers: the Tagify page
// and the background extension are separate bundles.
function tagMethodNotes(): Map<string, TagMethodNote> {
  return (window.__tagifyTagMethodNotes ??= new Map());
}

function tagMethodKey(database: string, uri: string, tagId: string): string {
  return `${database}\u0000${uri}\u0000${tagId}`;
}

function changedTags(before: readonly string[] | undefined, after: readonly string[] | undefined): Array<{ tagId: string; present: boolean }> {
  const was = new Set(before ?? []);
  const now = new Set(after ?? []);
  return [
    ...[...now].filter((tagId) => !was.has(tagId)).map((tagId) => ({ tagId, present: true })),
    ...[...was].filter((tagId) => !now.has(tagId)).map((tagId) => ({ tagId, present: false })),
  ];
}

/** Notes how the tags that differ between `before` and `after` on one item were changed. */
export function noteTagMethods(uri: string, before: readonly string[] | undefined, after: readonly string[] | undefined, method: TagMembershipMethod, database = getTagifyDatabaseName(), now = Date.now()): void {
  const notes = tagMethodNotes();
  for (const { tagId, present } of changedTags(before, after)) {
    const key = tagMethodKey(database, uri, tagId);
    notes.delete(key);
    notes.set(key, { method, present, at: now });
  }
  while (notes.size > MAX_TAG_METHOD_NOTES) notes.delete(notes.keys().next().value!);
}

/** noteTagMethods for every record that changed between two sets of records (null: removed). */
export function noteRecordTagMethods(before: Record<string, { tagIds?: string[] } | null | undefined>, after: Record<string, { tagIds?: string[] } | null | undefined>, method: TagMembershipMethod, database = getTagifyDatabaseName()): void {
  for (const [uri, record] of Object.entries(after)) {
    if (record !== before[uri]) noteTagMethods(uri, before[uri]?.tagIds, record?.tagIds, method, database);
  }
}

function readTagMethods(uri: string, before: readonly string[] | undefined, after: readonly string[] | undefined, database: string, now: number, use: boolean): Record<string, TagMembershipMethod> | undefined {
  const notes = tagMethodNotes();
  if (!notes.size) return undefined;
  const methods: Record<string, TagMembershipMethod> = {};
  for (const { tagId, present } of changedTags(before, after)) {
    const key = tagMethodKey(database, uri, tagId);
    const note = notes.get(key);
    if (!note) continue;
    if (use) notes.delete(key);
    if (note.present === present && now - note.at <= TAG_METHOD_NOTE_TTL_MS) methods[tagId] = note.method;
  }
  return Object.keys(methods).length ? methods : undefined;
}

/** The noted methods for this change to one item's tags, used up as they're read. */
export function takeTagMethods(uri: string, before: readonly string[] | undefined, after: readonly string[] | undefined, database = getTagifyDatabaseName(), now = Date.now()): Record<string, TagMembershipMethod> | undefined {
  return readTagMethods(uri, before, after, database, now, true);
}

/** takeTagMethods without using the notes up, for the device's library history. */
export function peekTagMethods(uri: string, before: readonly string[] | undefined, after: readonly string[] | undefined, database = getTagifyDatabaseName(), now = Date.now()): Record<string, TagMembershipMethod> | undefined {
  return readTagMethods(uri, before, after, database, now, false);
}

/**
 * The latest method for each tag across one item's queued intents (oldest
 * first). A later change to a tag that carries no method clears an earlier
 * one, so a typed add followed by an undo isn't sent as typed.
 */
export function mergedTagMethods(intents: ReadonlyArray<EntityReplaceIntent | EntityDeleteIntent>): Record<string, TagMembershipMethod> | undefined {
  const methods: Record<string, TagMembershipMethod> = {};
  for (const intent of intents) {
    const own = intent.type === "entity.replace" ? intent.desired.tagMethods ?? {} : {};
    if (intent.base) {
      const after = intent.type === "entity.replace" ? intent.desired.tagIds : [];
      for (const { tagId } of changedTags(intent.base.tagIds, after)) {
        if (own[tagId]) methods[tagId] = own[tagId]; else delete methods[tagId];
      }
    } else Object.assign(methods, own);
  }
  return Object.keys(methods).length ? methods : undefined;
}

export function createEntityDeleteIntent(uri: string, storageKind: "track" | "playlist" | "artist", batchId: string = crypto.randomUUID(), previous?: SyncableEntityData | null): EntityDeleteIntent | null {
  const entity = entityFromUri(uri, storageKind);
  return entity ? {
    id: crypto.randomUUID(), batchId, createdAt: Date.now(), type: "entity.delete", entity,
    ...(previous === undefined ? {} : { base: syncAnnotationValues(previous, storageKind) }),
  } : null;
}

export function makeEntityDeleteIntent(uri: string, storageKind: "track" | "playlist" | "artist", batchId: string = crypto.randomUUID(), previous?: SyncableEntityData | null): EntityDeleteIntent | null {
  return isSyncCaptureEnabled()
    ? createEntityDeleteIntent(uri, storageKind, batchId, previous)
    : null;
}

/**
 * What this device changed on one item across its queued intents (oldest
 * first). Each intent contributes the difference between its base and its
 * result; one intent without a base makes the whole annotation this device's.
 */
export function entityEdits(intents: ReadonlyArray<EntityReplaceIntent | EntityDeleteIntent>): EntityEdits {
  const fields = new Set<SyncAnnotationField>();
  const tagIds = new Set<string>();
  for (const intent of intents) {
    if (!intent.base) return "all";
    const after: SyncAnnotationValues = intent.type === "entity.replace" ? intent.desired : EMPTY_SYNC_ANNOTATION;
    for (const field of SYNC_ANNOTATION_FIELDS) if (intent.base[field] !== after[field]) fields.add(field);
    const before = new Set(intent.base.tagIds);
    const next = new Set(after.tagIds);
    for (const tagId of [...before, ...next]) if (before.has(tagId) !== next.has(tagId)) tagIds.add(tagId);
  }
  return { fields: [...fields], tagIds: [...tagIds].sort() };
}

export function editsInclude(edits: EntityEdits, change: { field?: SyncAnnotationField; tagId?: string }): boolean {
  if (edits === "all") return true;
  if (change.field) return edits.fields.includes(change.field);
  return change.tagId !== undefined && edits.tagIds.includes(change.tagId);
}

export function hasEntityEdits(edits: EntityEdits): boolean {
  return edits === "all" || edits.fields.length > 0 || edits.tagIds.length > 0;
}

declare global {
  interface Window {
    __tagifyLocalPersistencePaused?: boolean;
    __tagifyLocalPersistenceFlushers?: Set<() => Promise<void>>;
  }
}

export function makeTaxonomyIntent(taxonomy: TagTaxonomy, batchId = crypto.randomUUID(), base?: TagTaxonomy): TaxonomyReplaceIntent | null {
  return isSyncCaptureEnabled() ? { id: crypto.randomUUID(), batchId, createdAt: Date.now(), type: "taxonomy.replace", taxonomy, ...(base ? { base } : {}) } : null;
}

export function makeSnapshotIntent(reason: SnapshotReplaceIntent["reason"]): SnapshotReplaceIntent | null {
  return isSyncCaptureEnabled() ? { id: crypto.randomUUID(), batchId: crypto.randomUUID(), createdAt: Date.now(), type: "library.snapshot", reason } : null;
}

const localFileTransactions = new WeakSet<IDBTransaction>();

/** Announces a saved local-file track once its transaction commits. */
export function noteLocalFileChange(transaction: IDBTransaction, uri: string, captureSync = true): void {
  if (!captureSync || !uri.startsWith("spotify:local:") || !isSyncCaptureEnabled() || localFileTransactions.has(transaction)) return;
  localFileTransactions.add(transaction);
  transaction.addEventListener("complete", () => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCAL_FILES_CHANGED_EVENT));
  }, { once: true });
}

/** Per outbox transaction: intents waiting for the latest queued time, or the last time given. */
const queueTimes = new WeakMap<IDBTransaction, LocalSyncIntent[] | number>();

/**
 * Queues an intent. The outbox is read in `createdAt` order and the latest
 * intent for an item decides what is sent, so two intents must never share a
 * time: one made in the same millisecond as an earlier one (deleting a folder
 * clears a song, then the song is tagged again) would otherwise be read back in
 * either order. Each intent is therefore queued after everything already in
 * the outbox, whichever bundle wrote it. A read-write transaction holds the
 * outbox to itself, so it reads the latest time once.
 */
export function appendIntent(transaction: IDBTransaction, intent: LocalSyncIntent | null): void {
  if (!intent || !transaction.objectStoreNames.contains(SYNC_STORES.OUTBOX)) return;
  const outbox = transaction.objectStore(SYNC_STORES.OUTBOX);
  const queueAfter = (items: LocalSyncIntent[], after: number) => {
    let last = after;
    for (const item of items) {
      if (!(item.createdAt > last)) item.createdAt = last + 1;
      last = item.createdAt;
      outbox.put(item);
    }
    queueTimes.set(transaction, last);
  };
  const state = queueTimes.get(transaction);
  if (Array.isArray(state)) state.push(intent);
  else if (typeof state === "number") queueAfter([intent], state);
  else {
    const waiting = [intent];
    queueTimes.set(transaction, waiting);
    const latest = outbox.index("by-created-at").openCursor(null, "prev");
    latest.onsuccess = () => queueAfter(waiting, (latest.result?.value as LocalSyncIntent | undefined)?.createdAt ?? 0);
  }
  if (notifyingTransactions.has(transaction)) return;
  notifyingTransactions.add(transaction);
  transaction.addEventListener("complete", () => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SYNC_OUTBOX_CHANGED_EVENT));
  }, { once: true });
}

export function ensureSyncStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(SYNC_STORES.PRIVATE_NOTES)) db.createObjectStore(SYNC_STORES.PRIVATE_NOTES, { keyPath: "uri" });
  if (!db.objectStoreNames.contains(SYNC_STORES.OUTBOX)) {
    const outbox = db.createObjectStore(SYNC_STORES.OUTBOX, { keyPath: "id" });
    outbox.createIndex("by-created-at", "createdAt", { unique: false });
    outbox.createIndex("by-entity", ["entity.provider", "entity.kind", "entity.providerId"], { unique: false });
  }
  if (!db.objectStoreNames.contains(SYNC_STORES.STATE)) db.createObjectStore(SYNC_STORES.STATE, { keyPath: "key" });
  if (!db.objectStoreNames.contains(SYNC_STORES.CONFLICTS)) db.createObjectStore(SYNC_STORES.CONFLICTS, { keyPath: "id" });
  if (!db.objectStoreNames.contains(SYNC_STORES.TOMBSTONES)) db.createObjectStore(SYNC_STORES.TOMBSTONES, { keyPath: "key" });
  if (!db.objectStoreNames.contains(SYNC_STORES.APP_STATE)) db.createObjectStore(SYNC_STORES.APP_STATE, { keyPath: "domain" });
  if (!db.objectStoreNames.contains(SYNC_STORES.RECOVERY_CHECKPOINT)) db.createObjectStore(SYNC_STORES.RECOVERY_CHECKPOINT, { keyPath: "key" });
}

/**
 * `starterTaxonomies` lists every starter tag set Tagify has shipped: a library that still holds
 * any one of them untouched, with nothing saved, is a fresh default whichever version it began with.
 * Taste packs left as they were added don't count as the library's own tags.
 */
export function classifyLocalReplica(
  data: { taxonomy: TagTaxonomy; tracks: Record<string, unknown>; playlists: Record<string, unknown>; artists: Record<string, unknown> },
  starterTaxonomies: TagTaxonomy | readonly TagTaxonomy[],
  manifest: ReplicaManifest | null,
): LocalReplicaClassification {
  if (manifest) return "initialized-replica";
  const hasAnnotations = Object.keys(data.tracks).length > 0 || Object.keys(data.playlists).length > 0 || Object.keys(data.artists).length > 0;
  const ownTags = withoutUntouchedTastePacks(data.taxonomy);
  const taxonomyHasNodes = ownTags.categoryOrder.length > 0 ||
    Object.keys(ownTags.categoriesById).length > 0 ||
    Object.keys(ownTags.subcategoriesById).length > 0 ||
    Object.keys(ownTags.tagsById).length > 0;
  const starters = Array.isArray(starterTaxonomies) ? starterTaxonomies as readonly TagTaxonomy[] : [starterTaxonomies as TagTaxonomy];
  // When a tag was created is device-only detail, not a change to the starter tags.
  const taxonomy = taxonomyHasNodes ? stableJson(withoutTagCreationTimes(ownTags)) : "";
  const taxonomyIsFresh = !taxonomyHasNodes || starters.some((starter) => stableJson(starter) === taxonomy);
  return !hasAnnotations && taxonomyIsFresh ? "fresh-default" : "meaningful-unlinked";
}

function withoutTagCreationTimes(taxonomy: TagTaxonomy): TagTaxonomy {
  return {
    ...taxonomy,
    tagsById: Object.fromEntries(Object.entries(taxonomy.tagsById).map(([id, { createdAt: _createdAt, ...tag }]) => [id, tag])),
  };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}
