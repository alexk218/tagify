import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const record = vi.hoisted(() => vi.fn());
vi.mock("@/features/product-analytics/productAnalytics", () => ({ recordProductInteraction: record }));

import { MANAGE_TIP_SONGS, RATE_TIP_SONGS, TAGGED_TIP_SONGS, useFirstRunTips, type FirstRunTipsInput } from "../useFirstRunTips";
import { FIRST_RUN_TIPS_KEY, NOT_NOW_LIMIT, showFirstRunTipsAgain, startNewTipsOpen } from "../../firstRunTips";

const input = (overrides: Partial<FirstRunTipsInput> = {}): FirstRunTipsInput => ({
  enabled: true, songShowing: false, songLocked: false, taggedSongs: 0, ratedSongs: 0, tagManagerOpen: false, othersTab: true, ...overrides,
});

afterEach(() => {
  localStorage.clear();
  record.mockReset();
});

it("asks for a song first, then only the tag buttons; the first tag brings Tagged by others", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), { initialProps: input() });
  expect(result.current.tip).toBe("play");
  act(() => result.current.shown("play"));

  rerender(input({ songShowing: true }));
  expect(result.current.tip).toBe("tag");
  expect(record).toHaveBeenCalledWith("first_run_tip_done", { tip: "play", how: "action" });
  act(() => result.current.shown("tag"));

  rerender(input({ songShowing: true, taggedSongs: 1 }));
  expect(result.current.tip).toBe("others");
  expect(record).toHaveBeenCalledWith("first_run_tip_done", { tip: "tag", how: "action" });
});

it("Not now hides the tag tip until the next open, and the third one ends it", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), { initialProps: input({ songShowing: true }) });
  for (let open = 1; open <= NOT_NOW_LIMIT; open += 1) {
    expect(result.current.tip).toBe("tag");
    act(() => result.current.shown("tag"));
    act(() => result.current.notNow("tag"));
    // Nothing else steps in while the tag tip waits for the next open.
    expect(result.current.tip).toBe(open < NOT_NOW_LIMIT ? null : "others");
    act(() => startNewTipsOpen());
    rerender(input({ songShowing: true }));
  }
  expect(record).toHaveBeenCalledTimes(2);
  expect(record).toHaveBeenLastCalledWith("first_run_tip_done", { tip: "tag", how: "got_it" });
});

it("Not now on Play any song keeps the tag tip away for this open too", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), { initialProps: input() });
  act(() => result.current.shown("play"));
  act(() => result.current.notNow("play"));
  expect(result.current.tip).toBeNull();
  rerender(input({ songShowing: true }));
  expect(result.current.tip).toBeNull();
  act(() => startNewTipsOpen());
  rerender(input({ songShowing: true }));
  expect(result.current.tip).toBe("tag");
});

it("after the first tag: Tagged by others, then Tagged Tracks, rating and Manage Tags as songs get tagged", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), { initialProps: input({ songShowing: true }) });
  act(() => result.current.shown("tag"));
  rerender(input({ songShowing: true, taggedSongs: 1 }));
  expect(result.current.tip).toBe("others");
  act(() => result.current.gotIt("others"));
  expect(result.current.tip).toBeNull();

  rerender(input({ songShowing: true, taggedSongs: TAGGED_TIP_SONGS }));
  expect(result.current.tip).toBe("tagged");
  rerender(input({ songShowing: true, taggedSongs: TAGGED_TIP_SONGS, songLocked: true }));
  expect(result.current.tip).toBeNull();

  rerender(input({ songShowing: true, taggedSongs: RATE_TIP_SONGS }));
  expect(result.current.tip).toBe("rate");
  rerender(input({ songShowing: true, taggedSongs: RATE_TIP_SONGS, ratedSongs: 1 }));
  expect(result.current.tip).toBeNull();

  rerender(input({ songShowing: true, taggedSongs: MANAGE_TIP_SONGS, ratedSongs: 1 }));
  expect(result.current.tip).toBe("manage");
  rerender(input({ songShowing: true, taggedSongs: MANAGE_TIP_SONGS, ratedSongs: 1, tagManagerOpen: true }));
  expect(result.current.tip).toBeNull();
});

it("skips Tagged by others when there is no such tab", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), { initialProps: input({ songShowing: true, othersTab: false }) });
  act(() => result.current.shown("tag"));
  rerender(input({ songShowing: true, othersTab: false, taggedSongs: 1 }));
  expect(result.current.tip).toBeNull();
  rerender(input({ songShowing: true, othersTab: false, taggedSongs: TAGGED_TIP_SONGS }));
  expect(result.current.tip).toBe("tagged");
});

it("Skip tips ends every tip on this device, and nothing shows while prompts are held back", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), {
    initialProps: input({ songShowing: true }),
  });
  rerender(input({ enabled: false, songShowing: true }));
  expect(result.current.tip).toBeNull();
  rerender(input({ songShowing: true }));
  act(() => result.current.shown("tag"));
  act(() => result.current.skip("tag"));
  expect(result.current.tip).toBeNull();
  expect(JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}").skipped).toBe(true);
  expect(record).toHaveBeenCalledWith("first_run_tip_done", { tip: "tag", how: "skipped" });
});

it("never runs the tour for a library from before the tips, even with a song showing", () => {
  const before = renderHook(() => useFirstRunTips(input({ taggedSongs: 30 })));
  expect(before.result.current.tip).toBeNull();
  localStorage.clear();
  // A song in track details on the very first render: no tag tip flashes up for an existing library.
  const playing = renderHook(() => useFirstRunTips(input({ taggedSongs: 30, songShowing: true })));
  expect(playing.result.current.tip).toBeNull();
  expect(JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}").shown ?? []).toEqual([]);
  expect(record).not.toHaveBeenCalled();
});

it("Show tips again starts over, and songs tagged before it don't finish the tag tip", () => {
  const { result, rerender } = renderHook((props: FirstRunTipsInput) => useFirstRunTips(props), {
    initialProps: input({ songShowing: true, taggedSongs: 30 }),
  });
  expect(result.current.tip).toBeNull();

  act(() => showFirstRunTipsAgain());
  rerender(input({ songShowing: true, taggedSongs: 30 }));
  expect(result.current.tip).toBe("tag");
  expect(JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}").baseline).toBe(30);

  rerender(input({ songShowing: true, taggedSongs: 31 }));
  expect(result.current.tip).toBe("others");
});
