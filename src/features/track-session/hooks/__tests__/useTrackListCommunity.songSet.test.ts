import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaggedByOthersItem } from "@/features/community/taggedByOthers/taggedByOthersScan";
import * as scan from "@/features/community/taggedByOthers/taggedByOthersScan";
import { forgetTrackListCommunity, listedSongIds, sameListedSongIds, sortedListedSongIds, spotifyIdOf, useTrackListCommunity } from "../useTrackListCommunity";

vi.mock("@/features/community/taggedByOthers/taggedByOthersScan", async (original) => {
  const actual = await original<typeof import("@/features/community/taggedByOthers/taggedByOthersScan")>();
  return { ...actual, savedLookupLimit: vi.fn(() => 500), lookupTaggedByOthers: vi.fn() };
});

const item = (providerId: string): TaggedByOthersItem => ({ providerId, people: providerId.charCodeAt(0) % 5 + 1, peopleCapped: false, sample: [], tags: [] });
const session = () => ({ apiBaseUrl: "https://community.test", deviceId: "device" }) as ReturnType<typeof scan.currentLookupSession>;
const id = (index: number) => `S${index.toString(36).padStart(9, "0")}${index % 3 ? "a" : "B"}`;
const uri = (index: number) => `spotify:track:${id(index)}`;
/** The key the lookup used to restart on. */
const previousKey = (uris: string[]) => uris.map(spotifyIdOf).filter((value): value is string => !!value).sort().join(",");

beforeEach(() => {
  forgetTrackListCommunity();
  vi.mocked(scan.lookupTaggedByOthers).mockImplementation(async (songs) => songs.filter((_, index) => index % 4 === 0).map(item));
});
afterEach(() => { vi.restoreAllMocks(); vi.mocked(scan.lookupTaggedByOthers).mockReset(); });

it("treats two song lists as the same exactly when their sorted ID lists match, and asks in that sorted order", () => {
  let seed = 11;
  const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const pool = [...Array.from({ length: 12 }, (_, index) => uri(index)), "spotify:local:a:b:c:1", "spotify:track:bad id", "spotify:episode:abcdefghij"];
  const lists = Array.from({ length: 300 }, () => Array.from({ length: Math.floor(next() * 8) }, () => pool[Math.floor(next() * pool.length)]));
  for (const a of lists) {
    const key = previousKey(a);
    expect(listedSongIds(a).total === 0).toBe(key === "");
    if (key) expect(sortedListedSongIds(listedSongIds(a))).toEqual(key.split(","));
    for (const b of lists.slice(0, 60)) expect(sameListedSongIds(listedSongIds(a), listedSongIds(b))).toBe(key === previousKey(b));
  }
});

it("keeps the lookup running across edits that keep the same songs, without sorting them, and asks for the same batches", async () => {
  const songs = Array.from({ length: 1200 }, (_, index) => uri(index));
  const hook = renderHook(({ list }) => useTrackListCommunity(list, { session }), { initialProps: { list: songs } });
  await waitFor(() => expect(hook.result.current.status).toBe("done"));
  const sorted = songs.map(spotifyIdOf).sort() as string[];
  expect(vi.mocked(scan.lookupTaggedByOthers).mock.calls.map(([batch]) => batch)).toEqual([sorted.slice(0, 500), sorted.slice(500, 1000), sorted.slice(1000)]);

  const sort = vi.spyOn(Array.prototype, "sort");
  hook.rerender({ list: [...songs] });
  hook.rerender({ list: [...songs].reverse() });
  hook.rerender({ list: [...songs, "spotify:local:a:b:c:1"] });
  expect(sort).not.toHaveBeenCalled();
  sort.mockRestore();
  expect(scan.lookupTaggedByOthers).toHaveBeenCalledTimes(3);
  expect(hook.result.current.status).toBe("done");

  hook.rerender({ list: [...songs, uri(5000)] });
  await waitFor(() => expect(scan.lookupTaggedByOthers).toHaveBeenCalledTimes(4));
  expect(vi.mocked(scan.lookupTaggedByOthers).mock.calls[3][0]).toEqual([id(5000)]);
  hook.unmount();
});

it("reads other members' tags only for the songs asked about, with the same answers", async () => {
  const songs = Array.from({ length: 1200 }, (_, index) => uri(index));
  const hook = renderHook(({ list }) => useTrackListCommunity(list, { session }), { initialProps: { list: songs } });
  await waitFor(() => expect(hook.result.current.status).toBe("done"));
  const shown = songs.slice(0, 30);
  const reads = vi.spyOn(Map.prototype, "get");
  const visible = hook.result.current.othersFor!(shown);
  expect(reads.mock.calls.length).toBeLessThan(100);
  reads.mockRestore();
  const all = hook.result.current.others;
  expect(all.size).toBe(300);
  expect(visible).toEqual(new Map([...all].filter(([key]) => shown.includes(key))));
  expect(hook.result.current.people).toEqual(new Map([...all].map(([key, value]) => [key, value.people])));
  await act(async () => { hook.rerender({ list: songs }); });
  hook.unmount();
});
