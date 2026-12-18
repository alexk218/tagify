import { afterEach, expect, it, vi } from "vitest";
import type { TrackData } from "@/types/tagData";
import { automaticRecordingCandidates, nearRecordingCandidates } from "../automaticRecordingReuse";
import { baseRecordingName, notSameRecording } from "../../utils/recordingReuse";

afterEach(() => { vi.restoreAllMocks(); });

const isSong = (uri: string) => /^spotify:track:[A-Za-z0-9]{22}$/.test(uri);
/** automaticRecordingCandidates as it was, indexing the whole library on every call. */
function previousAutomaticCandidates(track: { uri: string; name: string }, tracks: Record<string, TrackData>) {
  if (!isSong(track.uri) || !track.name || tracks[track.uri]?.recordingReuseDisabled) return [];
  const titles = new Map<string, [string, TrackData][]>(), isrcs = new Map<string, [string, TrackData][]>();
  for (const [otherUri, data] of Object.entries(tracks)) {
    if (!isSong(otherUri) || data.recordingReuseDisabled) continue;
    const title = baseRecordingName(data.recordingIdentity?.name || data.name || "");
    for (const [map, key] of [[titles, title], [isrcs, data.recordingIdentity?.isrc]] as const) {
      if (!key) continue;
      const members = map.get(key) || []; members.push([otherUri, data]); map.set(key, members);
    }
  }
  const isrc = tracks[track.uri]?.recordingIdentity?.isrc;
  const found = new Map([...(titles.get(baseRecordingName(track.name)) || []), ...(isrc && isrcs.get(isrc) || [])]);
  found.delete(track.uri);
  return [...found];
}
/** nearRecordingCandidates as it was, with its own title index. */
function previousNearCandidates(track: { uri: string; name: string }, tracks: Record<string, TrackData>) {
  const { uri, name } = track;
  if (!isSong(uri) || !name || tracks[uri]?.recordingReuseDisabled) return [];
  const titles = new Map<string, [string, TrackData][]>();
  for (const [otherUri, data] of Object.entries(tracks)) {
    if (!isSong(otherUri) || data.recordingReuseDisabled) continue;
    const title = baseRecordingName(data.recordingIdentity?.name || data.name || "");
    if (!title) continue;
    const members = titles.get(title) || []; members.push([otherUri, data]); titles.set(title, members);
  }
  const group = tracks[uri]?.recordingGroupId;
  return (titles.get(baseRecordingName(name)) || []).filter(([otherUri, data]) => otherUri !== uri &&
    (!group || data.recordingGroupId !== group) && !notSameRecording(uri, tracks[uri], otherUri, data)).slice(0, 4);
}

it("finds the same same-song candidates after every kind of edit, and re-indexes only when titles or codes change", () => {
  let seed = 3;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const id = () => Array.from({ length: 22 }, () => pick("abcdefghijKLMNOP0123456789".split(""))).join("");
  const names = ["Song", "Song (feat. Guest)", "Other", "Other [From \"Film\"]", "Third"];
  const make = (): TrackData => ({ name: pick(names), rating: 0, energy: 0, bpm: null, tagIds: [], dateModified: 1,
    ...(next() < 0.4 ? { recordingIdentity: { isrc: pick(["USABC2400001", "USABC2400002"]), artistIds: ["a".repeat(22)], durationMs: 1, name: pick(names) } } : {}),
    ...(next() < 0.2 ? { recordingGroupId: pick(["g1", "g2"]) } : {}) });
  let tracks: Record<string, TrackData> = Object.fromEntries(Array.from({ length: 80 }, (_, index) => [index % 9 ? `spotify:track:${id()}` : `spotify:local:x:${index}`, make()]));
  const first = Object.keys(tracks).find(isSong)!;
  automaticRecordingCandidates({ uri: first, name: tracks[first].name || "" }, tracks);
  const entries = vi.spyOn(Object, "entries");
  for (let step = 0; step < 150; step += 1) {
    const uri = pick(Object.keys(tracks));
    const kind = Math.floor(next() * 6);
    if (kind === 0) tracks = { ...tracks, [uri]: { ...tracks[uri], tagIds: [`t${step}`], rating: step % 6 } };
    else if (kind === 1) tracks = { ...tracks, [uri]: { ...tracks[uri], name: pick(names) } };
    else if (kind === 2) tracks = { ...tracks, [uri]: { ...tracks[uri], recordingReuseDisabled: !tracks[uri].recordingReuseDisabled, recordingNotSameAs: [pick(Object.keys(tracks))] } };
    else if (kind === 3) tracks = { ...tracks, [`spotify:track:${id()}`]: make() };
    else if (kind === 4) { const { [uri]: _removed, ...rest } = tracks; tracks = rest; }
    else tracks = { ...tracks, [uri]: { ...tracks[uri], recordingGroupId: pick(["g1", "g2", undefined]) } };
    entries.mockClear();
    for (const viewed of Object.keys(tracks).slice(0, 12)) {
      const track = { uri: viewed, name: tracks[viewed].name || "" };
      const automatic = automaticRecordingCandidates(track, tracks), near = nearRecordingCandidates(track, tracks);
      if (kind === 0 || kind === 5) expect(entries).not.toHaveBeenCalled();
      expect(automatic).toEqual(previousAutomaticCandidates(track, tracks));
      expect(near).toEqual(previousNearCandidates(track, tracks));
      entries.mockClear();
    }
  }
});
