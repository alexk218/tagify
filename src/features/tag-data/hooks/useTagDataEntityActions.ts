import { getTagifyDatabaseName, noteTagMethods } from "@/services/sync/SyncLocalState";
import { Dispatch, MutableRefObject, SetStateAction, useCallback, useRef } from "react";
import { TagDataStructure, TagTaxonomy } from "@/types/tagData";
import { buildValidTagIdSet } from "@/utils/tagTaxonomy";
import {
  commitEntityMutation,
  withEntityEnergy,
  withEntityRating,
  withToggledEntityTag,
  type EntityRecord,
  type EntityRecordsKey,
} from "../utils/tagData.entityMutations";
import { findTagNameInTaxonomy } from "../utils/tagData.helpers";

/**
 * What differs between playlists (with albums) and artists. Describe each side once, outside the
 * hook: the actions are only rebuilt when this object changes.
 */
export interface EntitySide<K extends EntityRecordsKey, Metadata> {
  /** Where the records are saved in the library. */
  recordsKey: K;
  normalizeUri: (uriOrId: string) => string;
  lookupMetadata: (uriOrId: string, background?: boolean) => Promise<Metadata | null>;
  /** Whether a record still lacks details, so an answer that arrives late may be used. */
  needsMetadata: (uri: string, record: EntityRecord<K>) => boolean;
  createInitial: (now: number, metadata?: Metadata) => EntityRecord<K>;
  withMetadata: (record: EntityRecord<K>, metadata: Metadata, now: number) => EntityRecord<K>;
  /** Whether nothing is left on a record, so saving it takes it out of the library. */
  isEmpty: (record: EntityRecord<K>) => boolean;
  keepWithValidTags: (
    records: TagDataStructure[K],
    validTagIds: Set<string>,
  ) => Record<string, EntityRecord<K>>;
}

export interface UseTagDataEntityActionsOptions {
  tagData: TagDataStructure;
  setTagData: Dispatch<SetStateAction<TagDataStructure>>;
  latestTagDataRef: MutableRefObject<TagDataStructure>;
}

/** The saved record, typed for its own side: TypeScript can't follow the key that far by itself. */
function readRecord<K extends EntityRecordsKey>(
  data: TagDataStructure,
  recordsKey: K,
  uri: string,
): EntityRecord<K> | undefined {
  return data[recordsKey][uri] as EntityRecord<K> | undefined;
}

/**
 * Whether a record was removed and added again since `original` was read. An item saved without a
 * date added gets one from its first edit, which doesn't make it another record.
 */
function isAnotherRecord(
  original: { dateCreated?: number } | undefined,
  current: { dateCreated?: number },
): boolean {
  return Boolean(original?.dateCreated) && current.dateCreated !== original?.dateCreated;
}

const PLACEHOLDER_NAMES = ["Unknown Playlist", "Unknown Album", "Unknown Artist"];
const hasRealName = (record: { name?: string }): boolean =>
  Boolean(record.name) && !PLACEHOLDER_NAMES.includes(record.name!);

/** The fields of a record that hold something, so a late answer only fills in the others. */
function knownFields<T extends object>(record: T): Partial<T> {
  return Object.fromEntries(Object.entries(record).filter(([, value]) =>
    value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length))) as Partial<T>;
}

/** The playlist, album and artist actions, behind useTagDataPlaylistActions and useTagDataArtistActions. */
export function useTagDataEntityActions<K extends EntityRecordsKey, Metadata>(
  side: EntitySide<K, Metadata>,
  { tagData, setTagData, latestTagDataRef }: UseTagDataEntityActionsOptions,
) {
  const commitDataSnapshot = useCallback(
    (nextData: TagDataStructure): void => {
      latestTagDataRef.current = nextData;
      setTagData(nextData);
    },
    [latestTagDataRef, setTagData],
  );

  const pendingMetadata = useRef(new Map<string, object>());
  const hydrateMetadata = useCallback((uri: string, recreated = false) => {
    const account = getTagifyDatabaseName();
    const key = `${account}:${uri}`;
    if (pendingMetadata.current.has(key) && !recreated) return;
    const original = readRecord(latestTagDataRef.current, side.recordsKey, uri);
    const token = {};
    pendingMetadata.current.set(key, token);
    void side.lookupMetadata(uri, true).then(metadata => {
      if (!metadata || account !== getTagifyDatabaseName() || pendingMetadata.current.get(key) !== token) return;
      const data = latestTagDataRef.current, current = readRecord(data, side.recordsKey, uri);
      // Never recreate a removed entity or overwrite details edited meanwhile.
      if (!current || isAnotherRecord(original, current) || !side.needsMetadata(uri, current)) return;
      const detailed = side.withMetadata(current, metadata, current.dateModified ?? 0);
      commitDataSnapshot({ ...data, [side.recordsKey]: { ...data[side.recordsKey], [uri]: hasRealName(current) ? { ...detailed, ...knownFields(current) } : detailed } });
    }).catch(() => { /* Optional details can be recovered by the bounded backfill. */ })
      .finally(() => { if (pendingMetadata.current.get(key) === token) pendingMetadata.current.delete(key); });
  }, [commitDataSnapshot, latestTagDataRef, side]);

  // Save locally first. A Spotify pause must not delay or reject an annotation.
  const getOrCreateRecord = useCallback(
    (uriOrId: string, providedMetadata?: Metadata) => {
      const uri = side.normalizeUri(uriOrId);
      const currentData = latestTagDataRef.current;
      const latest = readRecord(currentData, side.recordsKey, uri);
      if (!latest || providedMetadata) {
        const now = Date.now();
        commitDataSnapshot({ ...currentData, [side.recordsKey]: { ...currentData[side.recordsKey],
          [uri]: latest ? side.withMetadata(latest, providedMetadata!, now) : side.createInitial(now, providedMetadata),
        } });
      }
      if (!providedMetadata && (!latest || !latest.name)) hydrateMetadata(uri, !latest);
      return uri;
    },
    [commitDataSnapshot, hydrateMetadata, latestTagDataRef, side],
  );

  /** Saves an edit that changes tags, and notes for Community that they were typed here. */
  const commitTagChange = useCallback(
    (
      currentData: TagDataStructure,
      uri: string,
      previousTagIds: string[] | undefined,
      updatedRecord: EntityRecord<K>,
    ): void => {
      const { nextData } = commitEntityMutation(currentData, side.recordsKey, uri, updatedRecord, side.isEmpty);
      noteTagMethods(uri, previousTagIds, readRecord(nextData, side.recordsKey, uri)?.tagIds, "typed");
      commitDataSnapshot(nextData);
    },
    [commitDataSnapshot, side],
  );

  // Suggestions use already displayed metadata and only add; repeated clicks are harmless.
  const addTag = useCallback(
    (uriOrId: string, tagId: string, metadata?: Metadata) => {
      const currentData = latestTagDataRef.current;
      if (!buildValidTagIdSet(currentData.taxonomy).has(tagId)) return;
      const uri = side.normalizeUri(uriOrId);
      const existing = readRecord(currentData, side.recordsKey, uri);
      if (existing?.tagIds.includes(tagId)) return;
      const now = Date.now();
      const record = existing ?? side.createInitial(now, metadata);
      commitTagChange(currentData, uri, existing?.tagIds, {
        ...record,
        tagIds: [...record.tagIds, tagId],
        dateCreated: record.dateCreated || now,
        dateModified: now,
      });
    },
    [commitTagChange, latestTagDataRef, side],
  );

  // A pasted list: every tag added in one change.
  const addTags = useCallback(
    (uriOrId: string, tagIds: readonly string[], metadata?: Metadata) => {
      // Every pasted tag can have been deleted meanwhile; that must not add an untagged item.
      const { taxonomy, [side.recordsKey]: records } = latestTagDataRef.current;
      const known = buildValidTagIdSet(taxonomy);
      if (!records[side.normalizeUri(uriOrId)] && !tagIds.some((tagId) => known.has(tagId))) return;
      const uri = getOrCreateRecord(uriOrId, metadata);
      const currentData = latestTagDataRef.current;
      const record = readRecord(currentData, side.recordsKey, uri);
      if (!record) return;
      const added = [...new Set(tagIds)].filter((tagId) => known.has(tagId) && !record.tagIds.includes(tagId));
      if (!added.length) return;
      const now = Date.now();
      commitTagChange(currentData, uri, record.tagIds, {
        ...record,
        tagIds: [...record.tagIds, ...added],
        dateCreated: record.dateCreated || now,
        dateModified: now,
      });
    },
    [commitTagChange, getOrCreateRecord, latestTagDataRef, side],
  );

  const toggleTag = useCallback(
    async (uriOrId: string, tagId: string, metadata?: Metadata) => {
      // A tag deleted on another device can still be on screen: it can be taken off, not put on.
      const saved = readRecord(latestTagDataRef.current, side.recordsKey, side.normalizeUri(uriOrId));
      if (!saved?.tagIds.includes(tagId) && !buildValidTagIdSet(latestTagDataRef.current.taxonomy).has(tagId)) return;
      const uri = getOrCreateRecord(uriOrId, metadata);
      const currentData = latestTagDataRef.current;
      const record = readRecord(currentData, side.recordsKey, uri);
      if (!record) return;
      commitTagChange(currentData, uri, record.tagIds, withToggledEntityTag(record, tagId, Date.now()));
    },
    [commitTagChange, getOrCreateRecord, latestTagDataRef, side],
  );

  const setRating = useCallback(
    async (uriOrId: string, rating: number, metadata?: Metadata) => {
      const uri = getOrCreateRecord(uriOrId, metadata);
      const currentData = latestTagDataRef.current;
      const record = readRecord(currentData, side.recordsKey, uri);
      if (!record) return;
      const updatedRecord = withEntityRating(record, rating, Date.now());
      commitDataSnapshot(commitEntityMutation(currentData, side.recordsKey, uri, updatedRecord, side.isEmpty).nextData);
    },
    [commitDataSnapshot, getOrCreateRecord, latestTagDataRef, side],
  );

  const setEnergy = useCallback(
    async (uriOrId: string, energy: number, metadata?: Metadata) => {
      const uri = getOrCreateRecord(uriOrId, metadata);
      const currentData = latestTagDataRef.current;
      const record = readRecord(currentData, side.recordsKey, uri);
      if (!record) return;
      const updatedRecord = withEntityEnergy(record, energy, Date.now());
      commitDataSnapshot(commitEntityMutation(currentData, side.recordsKey, uri, updatedRecord, side.isEmpty).nextData);
    },
    [commitDataSnapshot, getOrCreateRecord, latestTagDataRef, side],
  );

  const refreshMetadata = useCallback(
    async (uriOrId: string): Promise<EntityRecord<K> | null> => {
      const uri = side.normalizeUri(uriOrId);
      const account = getTagifyDatabaseName();
      const original = readRecord(latestTagDataRef.current, side.recordsKey, uri);
      const metadata = await side.lookupMetadata(uri);
      if (account !== getTagifyDatabaseName()) return null;
      const currentData = latestTagDataRef.current;
      const record = readRecord(currentData, side.recordsKey, uri);

      // Removed and added again meanwhile: its details are newer than this answer.
      if (!record || !metadata || isAnotherRecord(original, record)) {
        return record || null;
      }

      const nextRecord = side.withMetadata(record, metadata, Date.now());
      commitDataSnapshot({
        ...currentData,
        [side.recordsKey]: { ...currentData[side.recordsKey], [uri]: nextRecord },
      });
      return nextRecord;
    },
    [commitDataSnapshot, latestTagDataRef, side],
  );

  const pruneForTaxonomy = useCallback(
    (newTaxonomy: TagTaxonomy) => {
      const validTagIds = buildValidTagIdSet(newTaxonomy);

      setTagData((currentData) => {
        const nextData = {
          ...currentData,
          [side.recordsKey]: side.keepWithValidTags(currentData[side.recordsKey], validTagIds),
        };

        latestTagDataRef.current = nextData;
        return nextData;
      });
    },
    [latestTagDataRef, setTagData, side],
  );

  const findTagName = useCallback(
    (tagId: string): string => findTagNameInTaxonomy(tagData.taxonomy, tagId),
    [tagData.taxonomy],
  );

  return {
    addTag,
    addTags,
    toggleTag,
    setRating,
    setEnergy,
    refreshMetadata,
    pruneForTaxonomy,
    findTagName,
  };
}
