import type { RecordingIdentity, TrackData } from "@/types/tagData";
import { recordingIdentityFor, recordingLookupRetryAt } from "@/features/recording-reuse/services/automaticRecordingReuse";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import { isSpotifySong, keptApart, playlistSongKeys } from "@/utils/recordingLibrary";
import { baseRecordingName } from "@/utils/recordingReuse";

const MINUTE = 60_000;
/** How long a song waits for Spotify to say which recording it is before it joins anyway. */
export const SONG_CHECK_WAIT_MS = 10 * MINUTE;
/** Songs asked about in one pass; the shared same-song budget allows 12 background reads a minute. */
const CHECKS_PER_PASS = 12;
const MEMBER_CHECKS_PER_PASS = 6;
/** More new songs than this (an import, a new computer) join without waiting. */
const MOST_WAITING = 60;

/** The matching songs already in a playlist, and the matching ones about to join it. */
export interface PlaylistSongs { members: string[]; additions: string[] }

/**
 * Finds which songs about to join a Smart Playlist are another copy of a song already there.
 * Songs rated on a phone or the website arrive with no title or recording, so a copy can't be
 * recognized from the saved details alone: Tagify asks Spotify (the same-song check's own
 * read, budget and cache) before adding, and remembers the answer on the song.
 */
export class SmartPlaylistSongCopies {
  /** When each song started waiting, by account and song. */
  private readonly waitingSince = new Map<string, number>();
  /** Songs already in a playlist that Spotify couldn't describe, asked about once per session. */
  private readonly unknownMembers = new Set<string>();
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly recheck: (uris: string[], account: string) => Promise<void>) {}

  /** One key per song for the given tracks, and the additions that must wait for the next check. */
  async check(saved: Record<string, TrackData>, playlists: PlaylistSongs[], validTagIds?: ReadonlySet<string>) {
    const account = getTagifyDatabaseName();
    const tracks = { ...saved };
    const found: Record<string, RecordingIdentity> = {};
    const deferred = new Map<string, number>();
    let checksLeft = CHECKS_PER_PASS;

    const canAsk = (uri: string) => !!tracks[uri] && isSpotifySong(uri) && !tracks[uri].recordingReuseDisabled;
    const title = (uri: string) => baseRecordingName(tracks[uri].recordingIdentity?.name || tracks[uri].name || "");
    /** False when Spotify's answer is still to come. */
    const identify = async (uri: string): Promise<boolean> => {
      if (tracks[uri].recordingIdentity) return true;
      if (deferred.has(uri)) return false;
      if (checksLeft <= 0) { deferred.set(uri, Date.now() + MINUTE); return false; }
      checksLeft -= 1;
      try {
        const identity = await recordingIdentityFor(uri, undefined, { priority: "background", isCurrent: () => account === getTagifyDatabaseName() });
        if (identity) { found[uri] = identity; tracks[uri] = { ...tracks[uri], recordingIdentity: identity }; }
        return true;
      } catch (error) {
        deferred.set(uri, recordingLookupRetryAt(error) ?? Date.now() + MINUTE);
        return false;
      }
    };

    const waiting = new Set<string>();
    const shared = playlists.filter(({ members, additions }) => additions.length > 0 && members.length + additions.length > 1);
    // Songs with no title first: nothing else says what they are.
    for (const uri of new Set(shared.flatMap(({ additions }) => additions))) {
      if (canAsk(uri) && !title(uri) && !(await identify(uri))) waiting.add(uri);
    }
    let memberChecks = MEMBER_CHECKS_PER_PASS;
    const unidentified = new Set<string>();
    for (const uri of new Set(shared.flatMap(({ members }) => members))) {
      if (!canAsk(uri) || title(uri) || tracks[uri].recordingIdentity || this.unknownMembers.has(`${account}:${uri}`)) continue;
      if (memberChecks <= 0) deferred.set(uri, deferred.get(uri) ?? Date.now() + MINUTE);
      memberChecks -= 1;
      if (!(await identify(uri))) unidentified.add(uri);
      else if (!tracks[uri].recordingIdentity) this.unknownMembers.add(`${account}:${uri}`);
    }
    // A song already there that Spotify hasn't described yet could be any of the new ones.
    for (const { members, additions } of shared) {
      if (members.some(uri => unidentified.has(uri))) additions.filter(canAsk).forEach(uri => waiting.add(uri));
    }
    // Then songs that share a title with another song in the playlist.
    for (const { members, additions } of shared) {
      const byTitle = new Map<string, string[]>();
      for (const uri of [...members, ...additions]) {
        const name = canAsk(uri) ? title(uri) : "";
        if (!name) continue;
        const copies = byTitle.get(name);
        if (copies) copies.push(uri); else byTitle.set(name, [uri]);
      }
      for (const uri of additions) {
        if (waiting.size > MOST_WAITING) break;
        const copies = canAsk(uri) && title(uri) ? byTitle.get(title(uri))!.filter(other => other !== uri && !keptApart(uri, tracks[uri], other, tracks[other])) : [];
        for (const candidate of copies.length ? [uri, ...copies] : []) if (!(await identify(candidate))) waiting.add(uri);
      }
    }

    if (Object.keys(found).length && account === getTagifyDatabaseName()) {
      await indexedDBStorage.rememberRecordingIdentities(found, account)
        .catch(error => console.warn("Tagify: a song's recording could not be saved for next time", error));
    }
    return { keys: playlistSongKeys(tracks, validTagIds), waiting: this.hold(account, waiting, deferred) };
  }

  /** Songs still inside their wait; the rest join now, so Spotify being unavailable never keeps a song out. */
  private hold(account: string, waiting: Set<string>, deferred: Map<string, number>): ReadonlySet<string> {
    const now = Date.now();
    const held = new Set<string>();
    for (const [key, since] of this.waitingSince) {
      if (now - since > 2 * SONG_CHECK_WAIT_MS) this.waitingSince.delete(key);
    }
    if (waiting.size > MOST_WAITING) return held;
    for (const uri of waiting) {
      const key = `${account}:${uri}`;
      const since = this.waitingSince.get(key) ?? now;
      this.waitingSince.set(key, since);
      if (now - since < SONG_CHECK_WAIT_MS) held.add(uri);
    }
    if (held.size && !this.retryTimer) {
      const retryAt = Math.min(...deferred.values(), now + SONG_CHECK_WAIT_MS);
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        const prefix = `${account}:`;
        const uris = [...this.waitingSince.keys()].filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
        void this.recheck(uris, account).catch(error => console.error("Tagify: Smart Playlists could not add songs that were waiting", error));
      }, Math.max(retryAt - now, MINUTE));
    }
    return held;
  }
}
