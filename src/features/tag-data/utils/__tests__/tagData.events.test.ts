import { afterEach, expect, it, vi } from "vitest";
import {
  announcePageSave, dispatchTagDataUpdatedEvent, isOtherBundleTagDataUpdate, isShownInThisBundle, isUnshownTagDataUpdate, noteUnannouncedPageWrites,
} from "../tagData.events";

afterEach(() => { vi.restoreAllMocks(); });

function lastDetail(type: Parameters<typeof dispatchTagDataUpdatedEvent>[0], options?: Parameters<typeof dispatchTagDataUpdatedEvent>[1]) {
  let detail: unknown;
  const listener = (event: Event) => { detail = (event as CustomEvent).detail; };
  window.addEventListener("tagify:dataUpdated", listener);
  dispatchTagDataUpdatedEvent(type, options);
  window.removeEventListener("tagify:dataUpdated", listener);
  return detail as Parameters<typeof isUnshownTagDataUpdate>[0];
}

it("shows saves from other parts of Tagify, but not ones whose records were already sent", () => {
  expect(isUnshownTagDataUpdate({ type: "save", sourceId: "other-bundle" })).toBe(true);
  expect(isUnshownTagDataUpdate({ type: "save", sourceId: "other-bundle", recordsAnnounced: true })).toBe(false);
  expect(isUnshownTagDataUpdate(lastDetail("save"))).toBe(false);
  expect(isUnshownTagDataUpdate(lastDetail("smartPlaylistSync"))).toBe(true);
  expect(isUnshownTagDataUpdate({ type: "sync", origin: "remote" })).toBe(true);
  expect(isUnshownTagDataUpdate({ type: "sync", origin: "local" })).toBe(false);
});

function recordEvents(send: () => void) {
  const events: { type: string; detail: Record<string, unknown> }[] = [];
  const listener = (event: Event) => { events.push({ type: event.type, detail: (event as CustomEvent).detail }); };
  window.addEventListener("tagify:dataUpdated", listener);
  window.addEventListener("tagify:trackChanged", listener);
  try { send(); } finally {
    window.removeEventListener("tagify:dataUpdated", listener);
    window.removeEventListener("tagify:trackChanged", listener);
  }
  return events;
}

it("sends each song a page save wrote, marked as already shown and synced to Smart Playlists", () => {
  const saved = { rating: 4, energy: 0, bpm: null, tagIds: [], dateModified: 2 };
  const events = recordEvents(() => announcePageSave({ tracks: { a: saved, b: null }, otherRecords: false }));
  expect(events.map(({ type }) => type)).toEqual(["tagify:dataUpdated", "tagify:trackChanged", "tagify:trackChanged"]);
  expect(events[0].detail).toMatchObject({ type: "save", recordsAnnounced: true });
  expect(events[1].detail).toMatchObject({ trackUri: "a", trackData: saved, smartPlaylistsSynced: true });
  expect(events[2].detail).toMatchObject({ trackUri: "b", trackData: null, smartPlaylistsSynced: true });
  // The page skips songs it already shows; the extension, a separate bundle, shows them.
  expect(isShownInThisBundle(events[1].detail)).toBe(true);
  expect(isShownInThisBundle({ ...events[1].detail, shownBy: "other-bundle" })).toBe(false);
  expect(isOtherBundleTagDataUpdate(events[0].detail)).toBe(false);
  expect(isOtherBundleTagDataUpdate({ ...events[0].detail, sourceId: "other-bundle" })).toBe(true);
});

it("asks views to read the library when a page save also changed tags, playlists or artists, or wrote no songs", () => {
  const saves: Parameters<typeof announcePageSave>[0][] = [{ tracks: { a: null }, otherRecords: true }, { tracks: {}, otherRecords: false }];
  for (const saved of saves) {
    const events = recordEvents(() => announcePageSave(saved));
    expect(events).toHaveLength(1);
    expect(events[0].detail).toMatchObject({ type: "save" });
    expect(events[0].detail.recordsAnnounced).toBeUndefined();
    expect(isUnshownTagDataUpdate({ ...events[0].detail, sourceId: "other-bundle" })).toBe(true);
  }
});

it("after a background fill wrote songs, the next page save asks views to read the library once, as before", () => {
  const saved = { name: "Song", rating: 3, energy: 0, bpm: null, tagIds: [], dateCreated: 1, dateModified: 2 };
  noteUnannouncedPageWrites();
  const first = recordEvents(() => announcePageSave({ tracks: { a: saved }, otherRecords: false }));
  expect(first).toHaveLength(1);
  expect(first[0].type).toBe("tagify:dataUpdated");
  expect(first[0].detail.recordsAnnounced).toBeUndefined();
  expect(isUnshownTagDataUpdate({ ...first[0].detail, sourceId: "other-bundle" })).toBe(true);
  // Caught up: the next save sends its songs again.
  const second = recordEvents(() => announcePageSave({ tracks: { a: saved }, otherRecords: false }));
  expect(second.some((event) => event.type === "tagify:trackChanged")).toBe(true);
});
