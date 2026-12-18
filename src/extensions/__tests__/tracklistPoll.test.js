import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTracklistPoll, TRACKLIST_POLL_INTERVALS } from "../tracklistPoll";

// The timer that re-checks Spotify's track lists stops while Spotify is hidden (minimized, or on
// another desktop), where no rows are on screen, and checks once as soon as it shows again. A
// window that is visible but not focused keeps its rows decorated, so it keeps checking.

const FIVE_MINUTES = 5 * 60_000;
let visibility = "visible";
let poll;

function show(state) {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});

afterEach(() => {
  poll?.stop();
  poll = undefined;
  delete document.visibilityState;
  vi.useRealTimers();
});

function startPoll() {
  const update = vi.fn();
  poll = createTracklistPoll({ update });
  poll.start();
  return update;
}

it("checks every second after activity, then every 3 seconds, then every 10 seconds", () => {
  const update = startPoll();
  vi.advanceTimersByTime(5_000);
  expect(update).toHaveBeenCalledTimes(5);
  vi.advanceTimersByTime(25_000);
  expect(update).toHaveBeenCalledTimes(5 + 8);
  vi.advanceTimersByTime(60_000);
  expect(update.mock.calls.length).toBeGreaterThanOrEqual(5 + 8 + 5);

  document.dispatchEvent(new Event("keydown"));
  const before = update.mock.calls.length;
  vi.advanceTimersByTime(TRACKLIST_POLL_INTERVALS.idle + 5 * TRACKLIST_POLL_INTERVALS.active);
  expect(update.mock.calls.length - before).toBeGreaterThanOrEqual(5);
});

it("doesn't check while Spotify is hidden, and checks once as soon as it shows again", () => {
  const update = startPoll();
  vi.advanceTimersByTime(60_000);
  const beforeHidden = update.mock.calls.length;

  show("hidden");
  vi.advanceTimersByTime(FIVE_MINUTES);
  const whileHidden = update.mock.calls.length - beforeHidden;
  if (process.env.TAGIFY_PERF) console.log("track-list checks over 5 hidden minutes", whileHidden);
  expect(whileHidden).toBe(0);

  show("visible");
  expect(update).toHaveBeenCalledTimes(beforeHidden + 1);
  // Then the usual schedule again.
  vi.advanceTimersByTime(60_000);
  expect(update).toHaveBeenCalledTimes(beforeHidden + 1 + 6);
});

it("keeps checking while Spotify is visible but another app is focused", () => {
  const update = startPoll();
  vi.advanceTimersByTime(60_000);
  const before = update.mock.calls.length;
  window.dispatchEvent(new Event("blur"));
  vi.advanceTimersByTime(FIVE_MINUTES);
  expect(update.mock.calls.length - before).toBe(30);
});

it("stops when hidden even if the hide event was missed, and doesn't double up on return", () => {
  const update = startPoll();
  vi.advanceTimersByTime(60_000);
  const beforeHidden = update.mock.calls.length;
  visibility = "hidden";
  vi.advanceTimersByTime(FIVE_MINUTES);
  expect(update).toHaveBeenCalledTimes(beforeHidden);

  show("visible");
  show("visible");
  expect(update).toHaveBeenCalledTimes(beforeHidden + 1);
  vi.advanceTimersByTime(TRACKLIST_POLL_INTERVALS.idle);
  expect(update).toHaveBeenCalledTimes(beforeHidden + 2);
});

it("stays stopped when the track-list display is turned off, whatever Spotify's visibility", () => {
  const update = startPoll();
  vi.advanceTimersByTime(5_000);
  poll.stop();
  const stopped = update.mock.calls.length;
  show("hidden");
  show("visible");
  vi.advanceTimersByTime(FIVE_MINUTES);
  expect(update).toHaveBeenCalledTimes(stopped);
  expect(poll.running).toBe(false);
});

it("starting again while hidden waits for Spotify to show", () => {
  visibility = "hidden";
  const update = startPoll();
  vi.advanceTimersByTime(FIVE_MINUTES);
  expect(update).not.toHaveBeenCalled();
  show("visible");
  expect(update).toHaveBeenCalledTimes(1);
});
