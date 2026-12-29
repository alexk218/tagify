import type { RecordingIdentity, TrackData } from "@/types/tagData";
import { baseRecordingName, compatibleRecordingLinks, normalizeRecordingIdentity, notSameRecording, recordingAnnotations, recordingConflict, recordingName, sameRecording, visibleRecordingAnnotations } from "./recordingReuse";

export type RecordingSet = { key: string; entries: [string, TrackData][] };
export type RecordingChoices = Pick<TrackData, "tagIds" | "rating" | "energy">;
export const isSpotifySong = (uri: string) => /^spotify:track:[A-Za-z0-9]{22}$/.test(uri);

/**
 * Songs that might be copies of one recording: the same title once "(feat. …)" and
 * "[From …]" credits are removed, or the same ISRC when it is already known. Only a lookup
 * optimization, never evidence for combining music.
 */
export function recordingCandidates(tracks: Record<string, TrackData>) {
  // Songs are numbered in library order; songs sharing a title or an ISRC are joined.
  const uris: string[] = [];
  const titles = new Map<string, number[]>();
  const isrcs = new Map<string, number[]>();
  const add = (map: Map<string, number[]>, key: string, index: number) => { const members = map.get(key); if (members) members.push(index); else map.set(key, [index]); };
  for (const uri of Object.keys(tracks)) {
    const data = tracks[uri];
    if (!isSpotifySong(uri) || data.recordingReuseDisabled) continue;
    const title = baseRecordingName(data.recordingIdentity?.name || data.name || "");
    const isrc = data.recordingIdentity?.isrc ? `${data.recordingIdentity.isrc}` : "";
    if (!title && !isrc) continue;
    const index = uris.push(uri) - 1;
    if (title) add(titles, title, index);
    if (isrc) add(isrcs, isrc, index);
  }
  const parent = new Int32Array(uris.length).fill(-1);
  const root = (index: number) => { let top = index; while (parent[top] !== top) top = parent[top]; while (parent[index] !== top) { const up = parent[index]; parent[index] = top; index = up; } return top; };
  for (const members of [...titles.values(), ...isrcs.values()]) {
    if (members.length < 2) continue;
    for (const index of members) if (parent[index] < 0) parent[index] = index;
    for (let next = 1; next < members.length; next += 1) { const a = root(members[0]), b = root(members[next]); if (a !== b) parent[a] = b; }
  }
  // Groups come out in the order of their first song in the library, each sorted by URI.
  const groups = new Map<number, string[]>();
  for (let index = 0; index < uris.length; index += 1) {
    if (parent[index] < 0) continue;
    const top = root(index);
    const members = groups.get(top);
    if (members) members.push(uris[index]); else groups.set(top, [uris[index]]);
  }
  return [...groups.values()].map(members => members.sort());
}

const confirmedIdentity = (uri: string, data: TrackData) =>
  data.recordingIdentity && !data.recordingReuseDisabled && isSpotifySong(uri) ? normalizeRecordingIdentity(data.recordingIdentity) : undefined;

export function confirmedRecordingSets(tracks: Record<string, TrackData>): RecordingSet[] {
  const buckets = new Map<string, RecordingSet[]>();
  const sets: RecordingSet[] = [];
  // Only songs with a confirmed identity can join a set, so only they are sorted. Sorting is
  // stable and leaving songs out keeps the others' order, so the sets come out the same.
  const confirmed: [string, TrackData, RecordingIdentity][] = [];
  for (const uri of Object.keys(tracks)) {
    const data = tracks[uri];
    const identity = confirmedIdentity(uri, data);
    if (identity) confirmed.push([uri, data, identity]);
  }
  for (const [uri, data, identity] of confirmed.sort(([a], [b]) => a.localeCompare(b))) {
    // Copies share an ISRC, or (for reissues under a new ISRC) the same artists and title.
    const keys = [`isrc:${identity.isrc}`, JSON.stringify([identity.artistIds, recordingName(identity.name)])];
    // Every pair must match; a chain of near matches is unsafe.
    let set = keys.flatMap(key => buckets.get(key) || []).find(candidate => candidate.entries.every(([, member]) => sameRecording(identity, member.recordingIdentity)));
    if (!set) { set = { key: uri, entries: [] }; sets.push(set); }
    set.entries.push([uri, data]);
    for (const key of keys) { const bucket = buckets.get(key) || []; if (!bucket.includes(set)) bucket.push(set); buckets.set(key, bucket); }
  }
  return sets.filter(set => set.entries.length > 1);
}

export const hasRecordingConflict = (set: RecordingSet) => set.entries.some(([, a]) => set.entries.some(([, b]) => recordingConflict(a, b)));

export interface RecordingLibrary { candidates: string[][]; conflicts: RecordingSet[] }
/** Whether a change to one song can move it between candidate groups. */
function sameCandidateInputs(uri: string, a: TrackData, b: TrackData) {
  if (!isSpotifySong(uri)) return true;
  if (!!a.recordingReuseDisabled !== !!b.recordingReuseDisabled) return false;
  if (a.recordingReuseDisabled) return true;
  const isrc = (data: TrackData) => data.recordingIdentity?.isrc ? `${data.recordingIdentity.isrc}` : "";
  return isrc(a) === isrc(b) &&
    baseRecordingName(a.recordingIdentity?.name || a.name || "") === baseRecordingName(b.recordingIdentity?.name || b.name || "");
}
/**
 * recordingCandidates(tracks) and confirmedRecordingSets(tracks).filter(hasRecordingConflict),
 * kept up to date across edits. When the same songs are listed in the same order and the
 * changed ones don't change their title, ISRC, opt-out or confirmed identity (a tag, rating
 * or energy edit on an unchecked song, for example), the previous results still hold and are
 * reused instead of going over the whole library again.
 */
export function createRecordingLibraryTracker() {
  let last: TrackedLibrary | undefined;
  return (tracks: Record<string, TrackData>): RecordingLibrary => {
    if (last?.tracks === tracks) return last;
    const previous = last;
    const uris = Object.keys(tracks);
    const changed = previous && changedUris(previous.tracks, previous.uris, tracks, uris);
    last = {
      tracks,
      uris,
      candidates: previous && changed?.every(uri => sameCandidateInputs(uri, previous.tracks[uri], tracks[uri]))
        ? previous.candidates : recordingCandidates(tracks),
      conflicts: previous && changed?.every(uri => !confirmedIdentity(uri, previous.tracks[uri]) && !confirmedIdentity(uri, tracks[uri]))
        ? previous.conflicts : confirmedRecordingSets(tracks).filter(hasRecordingConflict),
    };
    return last;
  };
}
type TrackedLibrary = RecordingLibrary & { tracks: Record<string, TrackData>; uris: string[] };
/**
 * The songs whose saved record was replaced between two versions of the library (`uris` are
 * each version's Object.keys), or undefined when songs were added, removed or reordered.
 */
export function changedUris(previous: Record<string, TrackData>, previousUris: string[], tracks: Record<string, TrackData>, uris: string[]) {
  if (uris.length !== previousUris.length) return;
  const changed: string[] = [];
  for (let index = 0; index < uris.length; index += 1) {
    const uri = uris[index];
    if (uri !== previousUris[index]) return;
    if (tracks[uri] !== previous[uri]) changed.push(uri);
  }
  return changed;
}

const memberSignatures = new WeakMap<TrackData, { uri: string; text: string }>();
function memberSignature(uri: string, data: TrackData) {
  const cached = memberSignatures.get(data);
  if (cached?.uri === uri) return cached.text;
  const text = JSON.stringify([uri, data.recordingIdentity, data.recordingGroupId, recordingAnnotations(data)]);
  memberSignatures.set(data, { uri, text });
  return text;
}
/**
 * The same text as JSON.stringify([account, candidates.map(members => members.map(uri =>
 * [uri, identity, groupId, recordingAnnotations(track)]))]), built from per-song pieces that
 * are reused while a song's saved record is unchanged.
 */
export function recordingCheckSignature(account: string, candidates: string[][], tracks: Record<string, TrackData>) {
  return `[${JSON.stringify(account)},[${candidates.map(members => `[${members.map(uri => memberSignature(uri, tracks[uri])).join(",")}]`).join(",")}]]`;
}

/**
 * Only confirmed, consistent links collapse. Unreviewed choices remain visible.
 * Pass the tag list's IDs so a tag left over on one copy doesn't show the song twice.
 */
export function recordingDisplayKeys(tracks: Record<string, TrackData>, validTagIds?: ReadonlySet<string>) {
  const keys = new Map<string, string>();
  const groups = new Map<string, [string, TrackData][]>();
  for (const entry of Object.entries(tracks)) {
    const group = entry[1].recordingGroupId;
    if (!group || entry[1].recordingReuseDisabled || !isSpotifySong(entry[0])) continue;
    const members = groups.get(group) || []; members.push(entry); groups.set(group, members);
  }
  for (const [group, members] of groups) {
    if (!members.every(([, a]) => members.every(([, b]) => compatibleRecordingLinks(a, b) && visibleRecordingAnnotations(a, validTagIds) === visibleRecordingAnnotations(b, validTagIds)))) continue;
    members.forEach(([uri]) => keys.set(uri, group));
  }
  return keys;
}

/** Two saved copies Tagify must keep as two songs, whatever Spotify says about their recordings. */
export const keptApart = (aUri: string, a: TrackData, bUri: string, b: TrackData) =>
  !!a.recordingReuseDisabled || !!b.recordingReuseDisabled || notSameRecording(aUri, a, bUri, b) || recordingConflict(a, b);

/**
 * recordingDisplayKeys for playlists, which also counts copies as one song before Tagify has
 * linked them: Spotify confirmed the same recording for each. Copies kept separate on purpose
 * or rated differently stay two songs, and so do linked copies whose tagging differs.
 */
export function playlistSongKeys(tracks: Record<string, TrackData>, validTagIds?: ReadonlySet<string>) {
  const keys = recordingDisplayKeys(tracks, validTagIds);
  const linked = new Map(keys);
  for (const set of confirmedRecordingSets(tracks)) {
    const songs: [string, TrackData][][] = [];
    for (const [uri, data] of set.entries) {
      const song = songs.find(copies => copies.every(([other, saved]) => !keptApart(uri, data, other, saved) &&
        !(data.recordingGroupId && data.recordingGroupId === saved.recordingGroupId && !linked.has(uri))));
      if (song) song.push([uri, data]); else songs.push([[uri, data]]);
    }
    for (const copies of songs) {
      if (copies.length < 2) continue;
      const key = copies.map(([uri]) => linked.get(uri)).find(Boolean) ?? `same:${copies[0][0]}`;
      for (const [uri] of copies) if (!linked.has(uri)) keys.set(uri, key);
    }
  }
  return keys;
}

export function collapseRecordingEntries<T extends TrackData>(entries: [string, T][], keys: Map<string, string>) {
  const seen = new Set<string>();
  return entries.filter(([uri]) => { const key = keys.get(uri) || uri; if (seen.has(key)) return false; seen.add(key); return true; });
}

/** Lower ranks first: a copy the person tagged, then one saved before Tagify noted how, then one saved only by linking. */
export const recordingCopyRank = (track: TrackData | null | undefined) =>
  track?.recordingCopySource === "tagged" ? 0 : track?.recordingCopySource === "linked" ? 2 : 1;

/**
 * One copy per linked song, in the order given. The first of `keep` wins; otherwise the copy
 * the person tagged themselves is chosen over one Tagify saved only because it linked it.
 */
export function preferredRecordingCopies(uris: string[], tracks: Record<string, TrackData>, keys: Map<string, string>, keep: ReadonlySet<string> = new Set()) {
  const chosen = new Map<string, string>();
  for (const uri of uris) {
    const key = keys.get(uri);
    if (!key) continue;
    const current = chosen.get(key);
    if (current === undefined || (!keep.has(current) && (keep.has(uri) || recordingCopyRank(tracks[uri]) < recordingCopyRank(tracks[current])))) chosen.set(key, uri);
  }
  return uris.filter(uri => { const key = keys.get(uri); return !key || chosen.get(key) === uri; });
}
