// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import type { TrackData } from "@/types/tagData";
import { confirmedRecordingSets, createRecordingLibraryTracker, hasRecordingConflict, recordingCandidates, recordingCheckSignature, type RecordingSet } from "../recordingLibrary";
import { baseRecordingName, normalizeRecordingIdentity, recordingAnnotations, recordingName, sameRecording } from "../recordingReuse";

afterEach(() => { vi.restoreAllMocks(); });

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const TITLES = ["Song", "song (feat. Guest)", "SONG [From \"Film\"]", "Café", "Café", "Ünïcødé – Title", "Song (Live)", "Track 10", "Track 9", "Other"];
const ISRCS = ["USABC2400001", "USABC2400002", "GBXYZ1900003"];
const ARTISTS = ["a".repeat(22), "b".repeat(22), "C".repeat(22)];

function library(seed: number, size: number) {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const id = () => Array.from({ length: 22 }, () => pick(ALPHABET.split(""))).join("");
  const tracks: Record<string, TrackData> = {};
  for (let index = 0; index < size; index += 1) {
    const uri = next() < 0.08 ? `spotify:local:Artist:Álbum:${pick(TITLES)}:${index}` : `spotify:track:${id()}`;
    tracks[uri] = song(next, pick);
  }
  return { tracks, next, pick, id };
}
function song(next: () => number, pick: <T>(items: readonly T[]) => T): TrackData {
  const name = pick(TITLES);
  const identity = next() < 0.5 ? { isrc: pick(ISRCS), artistIds: [pick(ARTISTS)], durationMs: 180000 + Math.floor(next() * 3) * 600, name } : undefined;
  return {
    name, rating: Math.floor(next() * 3), energy: Math.floor(next() * 2), bpm: null, tagIds: next() < 0.5 ? ["b", "a"] : [], dateModified: 1,
    ...(identity ? { recordingIdentity: identity } : {}),
    ...(next() < 0.2 ? { recordingGroupId: "group" } : {}),
    ...(next() < 0.05 ? { recordingReuseDisabled: true } : {}),
  };
}

/** confirmedRecordingSets as it was before it sorted only confirmed songs. */
function previousConfirmedRecordingSets(tracks: Record<string, TrackData>): RecordingSet[] {
  const buckets = new Map<string, RecordingSet[]>();
  const sets: RecordingSet[] = [];
  for (const [uri, data] of Object.entries(tracks).sort(([a], [b]) => a.localeCompare(b))) {
    const identity = normalizeRecordingIdentity(data.recordingIdentity);
    if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(uri) || data.recordingReuseDisabled || !identity) continue;
    const keys = [`isrc:${identity.isrc}`, JSON.stringify([identity.artistIds, recordingName(identity.name)])];
    let set = keys.flatMap(key => buckets.get(key) || []).find(candidate => candidate.entries.every(([, member]) => sameRecording(identity, member.recordingIdentity)));
    if (!set) { set = { key: uri, entries: [] }; sets.push(set); }
    set.entries.push([uri, data]);
    for (const key of keys) { const bucket = buckets.get(key) || []; if (!bucket.includes(set)) bucket.push(set); buckets.set(key, bucket); }
  }
  return sets.filter(set => set.entries.length > 1);
}
/** recordingCandidates as it was before it numbered songs instead of keying a map by text. */
function previousRecordingCandidates(tracks: Record<string, TrackData>) {
  const parent = new Map<string, string>();
  const root = (key: string): string => { const up = parent.get(key) ?? key; if (up === key) return key; const top = root(up); parent.set(key, top); return top; };
  const join = (a: string, b: string) => { parent.set(a, parent.get(a) ?? a); parent.set(b, parent.get(b) ?? b); parent.set(root(a), root(b)); };
  for (const [uri, data] of Object.entries(tracks)) {
    if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(uri) || data.recordingReuseDisabled) continue;
    const title = baseRecordingName(data.recordingIdentity?.name || data.name || "");
    if (title) join(uri, `title:${title}`);
    if (data.recordingIdentity?.isrc) join(uri, `isrc:${data.recordingIdentity.isrc}`);
  }
  const groups = new Map<string, string[]>();
  for (const key of parent.keys()) {
    if (!key.startsWith("spotify:")) continue;
    const members = groups.get(root(key)) || []; members.push(key); groups.set(root(key), members);
  }
  return [...groups.values()].filter(members => members.length > 1).map(members => members.sort());
}
const previousSignature = (account: string, candidates: string[][], tracks: Record<string, TrackData>) =>
  JSON.stringify([account, candidates.map(members => members.map(uri => [uri, tracks[uri].recordingIdentity, tracks[uri].recordingGroupId, recordingAnnotations(tracks[uri])]))]);

it("finds the same candidate groups, in the same order, as before", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = random(seed);
    const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
    const tracks: Record<string, TrackData> = {};
    for (let index = 0; index < 400; index += 1) {
      const uri = next() < 0.05 ? `spotify:local:a:b:Song ${index}` : `spotify:track:${Array.from({ length: 22 }, () => pick(ALPHABET.split(""))).join("")}`;
      const name = `${pick(["Song", "Track", "Café", "Ünï"])} ${Math.floor(next() * 150)}${pick(["", " (feat. Guest)", " - From \"Film\"", " (Live)", " [with Friend]"])}`;
      const isrc = next() < 0.3 ? `US${Math.floor(next() * 40)}` : next() < 0.05 ? "" : undefined;
      tracks[uri] = { name: next() < 0.03 ? "" : name, rating: 0, energy: 0, bpm: null, tagIds: [], dateModified: 1,
        ...(isrc !== undefined ? { recordingIdentity: { isrc, artistIds: [], durationMs: 1, name: next() < 0.5 ? name : "" } } : {}),
        ...(next() < 0.05 ? { recordingReuseDisabled: true } : {}) };
    }
    const expected = previousRecordingCandidates(tracks);
    expect(expected.length).toBeGreaterThan(10);
    expect(recordingCandidates(tracks)).toEqual(expected);
  }
});

it("finds the same confirmed sets, in the same order, as sorting every song", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const { tracks } = library(seed, 300);
    expect(confirmedRecordingSets(tracks)).toEqual(previousConfirmedRecordingSets(tracks));
  }
});

it("builds the same duplicate-check signature text, and reuses each unchanged song's part", () => {
  const { tracks } = library(7, 400);
  tracks[`spotify:track:${"q".repeat(22)}`] = { ...tracks[Object.keys(tracks)[0]], name: "Quote \" and \\ slash", recordingIdentity: { isrc: "USABC2400001", artistIds: [ARTISTS[0]], durationMs: 180000, name: "Quote \" and \\ slash  " } };
  const candidates = recordingCandidates(tracks);
  expect(candidates.flat().length).toBeGreaterThan(100);
  for (const account of ["tagify-db", "tagify-db:acc\"ount"]) expect(recordingCheckSignature(account, candidates, tracks)).toBe(previousSignature(account, candidates, tracks));
  const stringify = vi.spyOn(JSON, "stringify");
  recordingCheckSignature("tagify-db", candidates, tracks);
  expect(stringify).toHaveBeenCalledTimes(1); // only the account; every song's part is reused
});

it("keeps candidates and conflicts identical to a full pass across many kinds of edits, and reuses them for tag edits", () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const { tracks: initial, next, pick, id } = library(seed, 250);
    const track = createRecordingLibraryTracker();
    let tracks = initial;
    let result = track(tracks);
    for (let step = 0; step < 60; step += 1) {
      const uris = Object.keys(tracks);
      const uri = pick(uris);
      const kind = Math.floor(next() * 9);
      const previous = result;
      if (kind === 0) tracks = { ...tracks, [uri]: { ...tracks[uri], tagIds: [...tracks[uri].tagIds, `tag-${step}`] } };
      else if (kind === 1) tracks = { ...tracks, [uri]: { ...tracks[uri], rating: (tracks[uri].rating + 1) % 6, energy: 3 } };
      else if (kind === 2) tracks = { ...tracks, [uri]: { ...tracks[uri], name: pick(TITLES) } };
      else if (kind === 3) tracks = { ...tracks, [uri]: { ...tracks[uri], recordingIdentity: next() < 0.5 ? undefined : { isrc: pick(ISRCS), artistIds: [pick(ARTISTS)], durationMs: 180000, name: pick(TITLES) } } };
      else if (kind === 4) tracks = { ...tracks, [uri]: { ...tracks[uri], recordingReuseDisabled: !tracks[uri].recordingReuseDisabled } };
      else if (kind === 5) tracks = { ...tracks, [`spotify:track:${id()}`]: song(next, pick) };
      else if (kind === 6) { const { [uri]: _removed, ...rest } = tracks; tracks = rest; }
      else if (kind === 7) tracks = Object.fromEntries(Object.entries(tracks).reverse());
      else tracks = { ...tracks, [uri]: { ...tracks[uri] } };
      result = track(tracks);
      expect(result.candidates).toEqual(previousRecordingCandidates(tracks));
      expect(result.conflicts).toEqual(previousConfirmedRecordingSets(tracks).filter(hasRecordingConflict));
      const confirmed = (data: TrackData) => /^spotify:track:/.test(uri) && !data.recordingReuseDisabled && normalizeRecordingIdentity(data.recordingIdentity);
      if (kind === 0 || kind === 8) expect(result.candidates).toBe(previous.candidates);
      if ((kind === 0 || kind === 1 || kind === 8) && !confirmed(tracks[uri])) expect(result.conflicts).toBe(previous.conflicts);
    }
  }
});

it("works out each title's base name once", () => {
  expect(baseRecordingName("Fresh Title (feat. Someone) [From \"A Film\"]")).toBe("fresh title");
  const normalize = vi.spyOn(String.prototype, "normalize");
  expect(baseRecordingName("Fresh Title (feat. Someone) [From \"A Film\"]")).toBe("fresh title");
  expect(normalize).not.toHaveBeenCalled();
});
