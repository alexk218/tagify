import { afterEach, expect, it, vi } from "vitest";
import { createRecordingCheckCache } from "../recordingCheckCache";

// Rows and the now-playing bar check each song for a saved release of the same recording, and
// skip the check when nothing changed. Remembering that must not keep rows Spotify removed (its
// lists redraw rows as you scroll) in memory.

const uri = (index) => `spotify:track:${String(index).padStart(22, "0")}`;
const shows = () => true;

/** What a row or the now-playing bar does: true when it would check the song now. */
function check(cache, song, signature, target, isCurrent = shows) {
  if (cache.isFresh(song, signature, target, isCurrent)) return false;
  cache.remember(song, signature, target);
  return true;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("skips a song just checked for the same element with the same saved songs", () => {
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  expect(check(cache, uri(1), "a", row)).toBe(true);
  expect(check(cache, uri(1), "a", row)).toBe(false);
});

it("checks again when the saved songs, the element or what it shows changed", () => {
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  check(cache, uri(1), "a", row);
  expect(check(cache, uri(1), "b", row)).toBe(true);
  expect(check(cache, uri(1), "b", document.createElement("div"))).toBe(true);
  const redrawn = document.createElement("div");
  check(cache, uri(2), "a", redrawn);
  expect(check(cache, uri(2), "a", redrawn, () => false)).toBe(true);
});

it("asks the element's current owner whether it still shows the song", () => {
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  const first = vi.fn(() => true);
  const second = vi.fn(() => true);
  check(cache, uri(1), "a", row, first);
  expect(check(cache, uri(1), "a", row, second)).toBe(false);
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});

it("checks again after five minutes, or once a retry clears the song", () => {
  vi.useFakeTimers();
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  check(cache, uri(1), "a", row);
  vi.advanceTimersByTime(5 * 60_000 - 1);
  expect(check(cache, uri(1), "a", row)).toBe(false);
  vi.advanceTimersByTime(1);
  expect(check(cache, uri(1), "a", row)).toBe(true);
  cache.delete(uri(1));
  expect(check(cache, uri(1), "a", row)).toBe(true);
});

it("keeps the latest 500 songs", () => {
  const cache = createRecordingCheckCache();
  const rows = Array.from({ length: 501 }, () => document.createElement("div"));
  rows.forEach((row, index) => check(cache, uri(index), "a", row));
  expect(cache.size).toBe(500);
  expect(check(cache, uri(1), "a", rows[1])).toBe(false);
  expect(check(cache, uri(0), "a", rows[0])).toBe(true);
  expect(cache.size).toBe(500);
});

it("holds the elements it remembers only weakly", () => {
  const refs = [];
  vi.stubGlobal("WeakRef", class {
    constructor(target) { this.target = target; refs.push(this); }
    deref() { return this.target; }
  });
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  check(cache, uri(1), "a", row);
  expect(refs.map((ref) => ref.target)).toEqual([row]);
  // Once the element is collected, nothing else in the cache can reach it.
  refs.forEach((ref) => { ref.target = undefined; });
  expect(check(cache, uri(1), "a", row)).toBe(true);
});

it.runIf(typeof globalThis.gc === "function")("lets removed rows be collected (run with NODE_OPTIONS=--expose-gc)", async () => {
  const cache = createRecordingCheckCache();
  const alive = [];
  for (let index = 0; index < 1_000; index++) {
    const row = document.createElement("div");
    for (let cell = 0; cell < 20; cell++) row.appendChild(document.createElement("span")).textContent = `Song ${index}`;
    alive.push(new WeakRef(row));
    check(cache, uri(index), "a", row, () => row.isConnected);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  globalThis.gc();
  await new Promise((resolve) => setTimeout(resolve, 0));
  globalThis.gc();
  const kept = alive.filter((ref) => ref.deref()).length;
  if (process.env.TAGIFY_PERF) console.log("removed rows still in memory after 1,000 checks", kept, "of 1,000; cache size", cache.size);
  expect(kept).toBe(0);
});

it("skips a song shown in two elements at once instead of checking it on every redraw", () => {
  // Each check redraws the song's editors, which asks every element showing it again. Two
  // elements that replaced each other's entry made that a check on every frame (2026-12-19).
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  const wrapper = document.createElement("div");
  const playbar = document.createElement("div");
  expect(check(cache, uri(1), "a", row)).toBe(true);
  expect(check(cache, uri(1), "a", wrapper)).toBe(true);
  expect(check(cache, uri(1), "a", playbar)).toBe(true);
  for (let frame = 0; frame < 10; frame++) {
    expect(check(cache, uri(1), "a", row)).toBe(false);
    expect(check(cache, uri(1), "a", wrapper)).toBe(false);
    expect(check(cache, uri(1), "a", playbar)).toBe(false);
  }
  // New saved songs start over with only the element that saw them.
  expect(check(cache, uri(1), "b", row)).toBe(true);
  expect(check(cache, uri(1), "b", wrapper)).toBe(true);
});

it("keeps the first deadline when another element shows the same song", () => {
  vi.useFakeTimers();
  const cache = createRecordingCheckCache();
  const row = document.createElement("div");
  check(cache, uri(1), "a", row);
  vi.advanceTimersByTime(4 * 60_000);
  check(cache, uri(1), "a", document.createElement("div"));
  vi.advanceTimersByTime(60_000);
  expect(check(cache, uri(1), "a", row)).toBe(true);
});
