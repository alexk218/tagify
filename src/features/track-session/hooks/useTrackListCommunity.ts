import { useEffect, useMemo, useRef, useState } from "react";
import {
  currentLookupSession,
  LOOKUP_CONCURRENCY,
  LOOKUP_MAX_SONGS,
  lookupTaggedByOthers,
  savedLookupLimit,
  TaggedByOthersLookupError,
  type CommunityStop,
  type TaggedByOthersItem,
} from "@/features/community/taggedByOthers/taggedByOthersScan";

/** Answers are kept for this long in this Spotify session before the list asks Community again. */
export const TRACK_LIST_COMMUNITY_FRESH_MS = 60 * 60_000;

export type TrackListCommunityStatus = "off" | "checking" | "done" | CommunityStop;

export interface TrackListCommunity {
  /** Other members' tags for a song in the list, by Spotify URI; a song missing here has none. */
  others: ReadonlyMap<string, TaggedByOthersItem>;
  /** How many other members tagged each song, by Spotify URI, for sorting. */
  people: ReadonlyMap<string, number>;
  /** `others` for just these listed songs, such as the rows on screen; quicker than reading every song. */
  othersFor?: (uris: readonly string[]) => ReadonlyMap<string, TaggedByOthersItem>;
  /** Whether this computer can ask Community at all (connected). */
  available: boolean;
  status: TrackListCommunityStatus;
}

type Lookup = (songs: string[], signal?: AbortSignal) => Promise<TaggedByOthersItem[]>;

interface CacheEntry { checkedAt: number; item: TaggedByOthersItem | null }

/** Shared by every track list in this Spotify session, keyed by Community account. */
const cache = new Map<string, Map<string, CacheEntry>>();

export function forgetTrackListCommunity(): void {
  cache.clear();
}

const TRACK_PREFIX = "spotify:track:";
const SPOTIFY_ID = /^[A-Za-z0-9]{10,64}$/;

export function spotifyIdOf(uri: string): string | null {
  if (!uri.startsWith(TRACK_PREFIX)) return null;
  const id = uri.slice(TRACK_PREFIX.length);
  return SPOTIFY_ID.test(id) ? id : null;
}

/**
 * Asks Community, in batches, which of these songs other members tagged. Songs answered within the
 * last hour are not asked again. Stops at the first batch Community can't answer and keeps what it
 * has; nothing is retried.
 */
export async function lookupTrackListCommunity(ids: string[], {
  account,
  lookup,
  batchSize = LOOKUP_MAX_SONGS,
  now = Date.now,
  signal,
  onBatch,
}: {
  account: string;
  lookup: Lookup;
  batchSize?: number;
  now?: () => number;
  signal?: AbortSignal;
  onBatch?: () => void;
}): Promise<CommunityStop | null> {
  let known = cache.get(account);
  if (!known) { known = new Map(); cache.set(account, known); }
  const entries = known;
  const due = [...new Set(ids)].filter((id) => {
    const entry = entries.get(id);
    return !entry || now() - entry.checkedAt > TRACK_LIST_COMMUNITY_FRESH_MS;
  });
  const batches: string[][] = [];
  for (let start = 0; start < due.length; start += batchSize) batches.push(due.slice(start, start + batchSize));

  let stop: CommunityStop | null = null;
  let next = 0;
  const worker = async () => {
    while (!stop && !signal?.aborted && next < batches.length) {
      const batch = batches[next++];
      try {
        const items = await lookup(batch, signal);
        const checkedAt = now();
        const found = new Map(items.map((item) => [item.providerId, item]));
        for (const id of batch) entries.set(id, { checkedAt, item: found.get(id) ?? null });
        onBatch?.();
      } catch (error) {
        if (signal?.aborted) return;
        stop = error instanceof TaggedByOthersLookupError ? error.reason : "unreachable";
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, batches.length) }, worker));
  return stop;
}

function readCached(account: string, uris: readonly string[]): Map<string, TaggedByOthersItem> {
  const known = cache.get(account);
  const others = new Map<string, TaggedByOthersItem>();
  if (!known) return others;
  for (const uri of uris) {
    const id = spotifyIdOf(uri);
    const item = id ? known.get(id)?.item : null;
    if (item) others.set(uri, item);
  }
  return others;
}

/** The listed songs' Spotify IDs, with how many times each is listed. */
export interface ListedSongIds { counts: ReadonlyMap<string, number>; total: number }

export function listedSongIds(uris: readonly string[]): ListedSongIds {
  const counts = new Map<string, number>();
  let total = 0;
  for (const uri of uris) {
    const id = spotifyIdOf(uri);
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    total += 1;
  }
  return { counts, total };
}

/** Whether two lists hold the same songs: the same test as comparing their sorted ID lists. */
export function sameListedSongIds(a: ListedSongIds, b: ListedSongIds): boolean {
  if (a.total !== b.total || a.counts.size !== b.counts.size) return false;
  for (const [id, count] of a.counts) if (b.counts.get(id) !== count) return false;
  return true;
}

/** Whether two lists hold the same URIs in the same order. */
export function sameUriList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** The IDs to ask Community about, in the sorted order they have always been asked in. */
export function sortedListedSongIds({ counts }: ListedSongIds): string[] {
  const ids: string[] = [];
  for (const [id, count] of counts) for (let copy = 0; copy < count; copy += 1) ids.push(id);
  return ids.sort();
}

/**
 * Other members' tags for the songs in the track list. Only a computer connected to Community asks;
 * otherwise nothing is looked up and the list shows no Community data.
 */
export function useTrackListCommunity(uris: string[], { session = currentLookupSession, request }: {
  session?: typeof currentLookupSession;
  request?: typeof fetch;
} = {}): TrackListCommunity {
  const current = session();
  const account = current ? `${current.apiBaseUrl}|${current.deviceId}` : null;
  const offered = current ? savedLookupLimit(current.apiBaseUrl) !== null : false;
  const available = !!account && offered;
  // The listed songs arrive as a new list on every edit. The lookup restarts only when the set of
  // songs differs from the one it last started for, as when the sorted IDs were compared, but
  // without sorting every listed song each time: an edit usually lists the same songs in the
  // same order, which a pass over the list confirms, and only otherwise are the IDs counted.
  const lookedUpSongs = useRef<{ uris: readonly string[]; ids: ListedSongIds } | null>(null);
  const songs = useMemo(() => {
    const previous = lookedUpSongs.current;
    if (previous && sameUriList(previous.uris, uris)) return previous;
    const ids = listedSongIds(uris);
    if (!previous || !sameListedSongIds(previous.ids, ids)) return { uris, ids };
    previous.uris = uris; // Same songs in another order: still the same lookup.
    return previous;
  }, [uris]);
  useEffect(() => { lookedUpSongs.current = songs; }, [songs]);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<TrackListCommunityStatus>("off");

  useEffect(() => {
    if (!available || !account || !songs.ids.total) { setStatus("off"); return; }
    const controller = new AbortController();
    const limit = current ? savedLookupLimit(current.apiBaseUrl) : undefined;
    setStatus("checking");
    lookupTrackListCommunity(sortedListedSongIds(songs.ids), {
      account,
      batchSize: typeof limit === "number" ? limit : LOOKUP_MAX_SONGS,
      lookup: (songs, signal) => lookupTaggedByOthers(songs, { session, signal, ...(request ? { request } : {}) }),
      signal: controller.signal,
      onBatch: () => setVersion((value) => value + 1),
    }).then((stop) => {
      if (!controller.signal.aborted) setStatus(stop ?? "done");
    });
    return () => controller.abort();
    // `current` is read fresh each render; the lookup only restarts for another account or song set.
  }, [available, account, songs]);

  return useMemo(() => {
    const read = (shown: readonly string[]) => available && account ? readCached(account, shown) : new Map<string, TaggedByOthersItem>();
    // Every listed song is read only when asked for (sorting by "Most tagged by others");
    // the rows on screen use othersFor.
    let others: Map<string, TaggedByOthersItem> | undefined;
    let people: Map<string, number> | undefined;
    return {
      get others() {
        others ??= read(uris);
        return others;
      },
      get people() {
        if (!people) {
          people = new Map();
          for (const [uri, item] of this.others) people.set(uri, item.people);
        }
        return people;
      },
      othersFor: read,
      available,
      status: available ? status : "off",
    };
    // `version` changes when a batch arrives.
  }, [available, account, uris, status, version]);
}
