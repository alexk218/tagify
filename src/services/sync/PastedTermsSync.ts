import {
  assertPastedTermsDocument,
  assertPastedTermsSaveResult,
  isPastedTerm,
  MAX_PASTED_TERMS_BYTES,
  MAX_PASTED_TERMS_PER_TAG,
  PASTED_TERMS_PATH,
  pastedTermsBytes,
  type PastedTermsCapabilityV1,
  type PastedTermsDocumentV1,
  type PastedTermsV1,
} from "@tagify/sync-contracts";
import { sameTagNameKey } from "@tagify/community-contracts";
import type { TagTaxonomy } from "@/types/tagData";
import { getDesktopSyncConfiguration, type DesktopSyncConfiguration } from "./SyncLocalState";
import { syncFetch } from "./SyncFetch";
import { syncClientHeaders } from "./SyncClientHeaders";

/**
 * Remembered pasted words (tag ID -> the words a member matched to it when pasting a tag list)
 * live on each tag as `pastedTerms`, which taxonomy sync never sends. Community keeps them as one
 * private side document per library, so they follow the member between computers and come with
 * the account download without ever reaching a public profile.
 */
export const PASTED_TERMS_SHADOW_KEY = "pasted-terms";

export interface PastedTermsShadow {
  key: typeof PASTED_TERMS_SHADOW_KEY;
  /** Community revision `terms` matches; -1 when it must be read again. */
  revision: number;
  /** The document as this device last agreed it with Community: the base of the next merge. */
  terms: PastedTermsV1;
  /** Tags in `terms` that hadn't reached this device when it saved; their words apply once they arrive. */
  waiting?: string[];
}

interface Owner { tagId: string; term: string }
type Owners = Map<string, Owner>;

/** Each remembered word's tag, by name key. A word two tags claim is left out, as `rememberedPastedTerms` does. */
export function pastedTermOwners(terms: PastedTermsV1): Owners {
  const owners: Owners = new Map();
  const claimedTwice = new Set<string>();
  Object.entries(terms).forEach(([tagId, words]) => words.forEach((term) => {
    const key = sameTagNameKey(term);
    if (!key) return;
    const current = owners.get(key);
    if (current && current.tagId !== tagId) claimedTwice.add(key);
    else if (!current) owners.set(key, { tagId, term });
  }));
  claimedTwice.forEach((key) => owners.delete(key));
  return owners;
}

function documentFromOwners(owners: Owners): PastedTermsV1 {
  const byTag = new Map<string, string[]>();
  owners.forEach(({ tagId, term }) => byTag.set(tagId, [...(byTag.get(tagId) ?? []), term]));
  return Object.fromEntries([...byTag.keys()].sort().map((tagId) => [tagId, byTag.get(tagId)!.sort().slice(0, MAX_PASTED_TERMS_PER_TAG)]));
}

const ownerSignature = (owners: Owners) => JSON.stringify([...owners.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
export const samePastedTerms = (a: PastedTermsV1, b: PastedTermsV1) => ownerSignature(pastedTermOwners(a)) === ownerSignature(pastedTermOwners(b));

/** The words this device remembers, as a contract document (invalid words are skipped). */
export function localPastedTerms(taxonomy: TagTaxonomy): PastedTermsV1 {
  const terms: PastedTermsV1 = {};
  Object.values(taxonomy.tagsById).forEach((tag) => {
    const words = (tag.pastedTerms ?? []).filter(isPastedTerm);
    if (words.length) terms[tag.id] = words;
  });
  return documentFromOwners(pastedTermOwners(terms));
}

/**
 * Three-way merge per word, with the shadow as base: a side that didn't change the word takes the
 * other side's value, both sides moving it to the same tag keeps it, and any other disagreement
 * drops the word so the member is asked again. Words for tags this device knows were deleted are
 * dropped.
 */
export function mergePastedTerms(base: PastedTermsV1, local: PastedTermsV1, remote: PastedTermsV1, isDeletedTag: (tagId: string) => boolean = () => false): PastedTermsV1 {
  const [b, l, r] = [pastedTermOwners(base), pastedTermOwners(local), pastedTermOwners(remote)];
  const merged: Owners = new Map();
  new Set([...b.keys(), ...l.keys(), ...r.keys()]).forEach((key) => {
    const [was, mine, theirs] = [b.get(key), l.get(key), r.get(key)];
    const pick = mine?.tagId === was?.tagId ? theirs : theirs?.tagId === was?.tagId ? mine : mine?.tagId === theirs?.tagId ? mine : undefined;
    if (pick && !isDeletedTag(pick.tagId)) merged.set(key, pick);
  });
  return documentFromOwners(merged);
}

/**
 * This device's words, plus the shadow's words for tags that hadn't reached this device (Community
 * can send the document before the tag it names): those still missing, and those that arrived since
 * without words of their own. Neither is read as forgotten.
 */
export function effectiveLocalPastedTerms(taxonomy: TagTaxonomy, shadow: Pick<PastedTermsShadow, "terms" | "waiting">, isDeletedTag: (tagId: string) => boolean): PastedTermsV1 {
  const local = localPastedTerms(taxonomy);
  const waiting = new Set(shadow.waiting ?? []);
  const notYetHere = Object.fromEntries(Object.entries(shadow.terms).filter(([tagId]) => {
    const tag = taxonomy.tagsById[tagId];
    return !isDeletedTag(tagId) && (!tag || (waiting.has(tagId) && !tag.pastedTerms?.length));
  }));
  return documentFromOwners(pastedTermOwners({ ...notYetHere, ...local }));
}

/** Waiting tags that have reached this device since the last sync. */
export const arrivedPastedTermTags = (taxonomy: TagTaxonomy, shadow: Pick<PastedTermsShadow, "waiting"> | undefined) =>
  (shadow?.waiting ?? []).filter((tagId) => taxonomy.tagsById[tagId]);

/** The taxonomy with each present tag's words set from the document; the same object when nothing changes. */
export function applyPastedTermsToTaxonomy(taxonomy: TagTaxonomy, terms: PastedTermsV1): TagTaxonomy {
  let tagsById: TagTaxonomy["tagsById"] | null = null;
  Object.values(taxonomy.tagsById).forEach((tag) => {
    const next = terms[tag.id] ?? [];
    if (samePastedTerms(tag.pastedTerms?.length ? { [tag.id]: tag.pastedTerms } : {}, next.length ? { [tag.id]: next } : {})) return;
    tagsById ??= { ...taxonomy.tagsById };
    const { pastedTerms: _previous, ...rest } = tag;
    tagsById[tag.id] = next.length ? { ...rest, pastedTerms: next } : rest;
  });
  return tagsById ? { ...taxonomy, tagsById } : taxonomy;
}

export interface PastedTermsSyncStore {
  getShadow(): Promise<PastedTermsShadow | undefined>;
  putShadow(shadow: PastedTermsShadow): Promise<void>;
  /** Tells which tags Community's copy of the taxonomy, as this device knows it, marks deleted. */
  deletedTags(): Promise<(tagId: string) => boolean>;
  getTaxonomy(): Promise<TagTaxonomy>;
  saveTaxonomy(mutation: (current: TagTaxonomy) => TagTaxonomy): Promise<boolean>;
  notifyRemoteChange(): void;
}

const MAX_SAVE_ATTEMPTS = 3;

/**
 * Brings this device's remembered pasted words and Community's private copy together. Returns
 * false when that couldn't finish; the words stay on this device and the caller retries with
 * back-off.
 */
export async function syncPastedTerms(
  configuration: DesktopSyncConfiguration,
  capability: PastedTermsCapabilityV1 | undefined,
  remoteRevision: number | undefined,
  store: PastedTermsSyncStore,
): Promise<boolean> {
  if (!capability?.enabled) return true;
  const guard = () => { if (getDesktopSyncConfiguration()?.accountId !== configuration.accountId) throw new Error("The connected account changed."); };
  const url = `${configuration.apiBaseUrl}${capability.path || PASTED_TERMS_PATH}`;
  try {
    const shadow = await store.getShadow();
    const base = shadow?.terms ?? {};
    const deleted = await store.deletedTags();
    const taxonomy = await store.getTaxonomy();
    const localBefore = localPastedTerms(taxonomy);
    const local = effectiveLocalPastedTerms(taxonomy, { terms: base, waiting: shadow?.waiting }, deleted);
    const knownRevision = shadow && shadow.revision >= 0 ? shadow.revision : undefined;
    // Community reported the revision this device already has, nothing changed here, and no tag
    // that was waiting for its words has arrived.
    if (knownRevision !== undefined && remoteRevision === knownRevision && samePastedTerms(local, base) && !arrivedPastedTermTags(taxonomy, shadow).length) return true;

    let remote: PastedTermsDocumentV1;
    if (knownRevision !== undefined && remoteRevision === knownRevision) remote = { terms: base, revision: knownRevision };
    else {
      guard();
      const response = await syncFetch(`${url}?deviceId=${encodeURIComponent(configuration.deviceId)}`, { headers: syncClientHeaders(configuration.accessToken) });
      if (!response.ok) throw new Error("Remembered pasted words couldn't be read.");
      const page = await response.json(); assertPastedTermsDocument(page); remote = page;
    }

    let merged = mergePastedTerms(base, local, remote.terms, deleted);
    for (let attempt = 1; !samePastedTerms(merged, remote.terms); attempt++) {
      if (attempt > MAX_SAVE_ATTEMPTS) throw new Error("Remembered pasted words kept changing on another computer.");
      if (pastedTermsBytes(merged) > (capability.maxBytes || MAX_PASTED_TERMS_BYTES)) throw new Error("Remembered pasted words are too large to back up.");
      guard();
      const response = await syncFetch(url, {
        method: "PUT",
        headers: { ...syncClientHeaders(configuration.accessToken), "content-type": "application/json" },
        body: JSON.stringify({ deviceId: configuration.deviceId, expectedRevision: remote.revision, terms: merged }),
      });
      if (!response.ok) throw new Error("Remembered pasted words couldn't be backed up.");
      const result = await response.json(); assertPastedTermsSaveResult(result);
      if (result.saved) { remote = { terms: result.terms, revision: result.revision }; break; }
      // Another computer saved first: merge again against what it saved.
      remote = { terms: result.terms, revision: result.revision };
      merged = mergePastedTerms(base, local, remote.terms, deleted);
    }
    guard();
    const terms = remote.terms;
    let applied = false;
    let latest = taxonomy;
    if (applyPastedTermsToTaxonomy(taxonomy, terms) !== taxonomy) {
      if (!(await store.saveTaxonomy((current) => {
        latest = current;
        // A word picked while this ran is kept; the next sync sends it.
        if (!samePastedTerms(localPastedTerms(current), localBefore)) return current;
        const next = applyPastedTermsToTaxonomy(current, terms);
        applied = next !== current;
        latest = next;
        return next;
      }))) throw new Error("Remembered pasted words couldn't be saved on this device.");
    }
    const waiting = Object.keys(terms).filter((tagId) => !latest.tagsById[tagId]);
    await store.putShadow({ key: PASTED_TERMS_SHADOW_KEY, revision: remote.revision, terms, ...(waiting.length ? { waiting } : {}) });
    if (applied) store.notifyRemoteChange();
    return true;
  } catch (error) {
    console.warn("Tagify sync: remembered pasted words will retry", error instanceof Error ? error.message : error);
    return false;
  }
}
