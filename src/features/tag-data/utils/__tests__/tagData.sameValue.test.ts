// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { defaultTagData } from "@/constants/defaultTagData";
import { reuseUnchanged, sameValue } from "../tagData.rebase";

// The comparison reloads used before: every record was written out as JSON twice.
const jsonSame = (left: unknown, right: unknown) => left === right || JSON.stringify(left) === JSON.stringify(right);

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const next = random(262);
const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)];
const KEYS = ["rating", "energy", "bpm", "camelotKey", "tagIds", "name", "artists", "dateModified", "1", "10", "2", "recordingIdentity", "toJSON", "__proto__x", ""];
const STRINGS = ["", "a", "Rock", "\"quoted\"", "line\nbreak", "é", "é", "🎵", "\ud800", "spotify:track:6rqhFgbbKwnb9MLmUQDhG6"];

function leaf(): unknown {
  return pick([
    () => undefined, () => null, () => NaN, () => Infinity, () => -Infinity, () => 0, () => -0,
    () => Math.floor(next() * 5), () => next() * 200, () => 1e21, () => pick(STRINGS), () => next() < 0.5,
    () => () => 1, () => Symbol("s"), () => new Date(1_700_000_000_000), () => "2023-11-14T22:13:20.000Z",
    () => new Map([["a", 1]]), () => new Set([1]), () => ({}), () => [], () => Object.create(null),
    () => ({ toJSON: () => "custom" }), () => ({ toJSON: 5 }), () => new Number(3), () => new String("x"), () => new Boolean(false),
  ])();
}

function value(depth: number): unknown {
  if (depth > 3 || next() < 0.35) return leaf();
  if (next() < 0.4) {
    const items: unknown[] = Array.from({ length: Math.floor(next() * 4) }, () => value(depth + 1));
    if (next() < 0.15) items.length += 1; // a hole
    return items;
  }
  const record: Record<string, unknown> = next() < 0.1 ? Object.create(null) : {};
  for (let count = Math.floor(next() * 5); count > 0; count -= 1) record[pick(KEYS)] = value(depth + 1);
  return record;
}

/** A copy changed in one of the ways a reload can differ: or not changed at all. */
function variant(original: unknown, depth = 0): unknown {
  const roll = next();
  if (Array.isArray(original)) {
    const copy = [...original];
    if (copy.length && roll < 0.5) copy[Math.floor(next() * copy.length)] = variant(copy[Math.floor(next() * copy.length)], depth + 1);
    else if (roll < 0.6) copy.reverse();
    else if (roll < 0.7) copy.push(undefined);
    return copy;
  }
  if (original && typeof original === "object" && (Object.getPrototypeOf(original) === Object.prototype || Object.getPrototypeOf(original) === null)) {
    const entries = Object.entries(original);
    if (roll < 0.2) return Object.fromEntries([...entries].reverse()); // same fields, other order
    if (roll < 0.3) return { ...original, extra: undefined }; // a field JSON leaves out
    if (roll < 0.4) return { ...original, [pick(KEYS)]: leaf() };
    if (entries.length && roll < 0.8) {
      const [key, item] = pick(entries);
      return { ...original, [key]: variant(item, depth + 1) };
    }
    return { ...original };
  }
  if (roll < 0.3) return leaf();
  if (Object.is(original, 0)) return -0;
  if (typeof original === "number" && !Number.isFinite(original)) return null;
  if (original instanceof Date) return original.toISOString();
  return original;
}

const track = (extra: Partial<TrackData> = {}): TrackData => ({
  rating: 3, energy: 5, bpm: 120, camelotKey: "8A", tagIds: ["rock", "pop"], dateCreated: 1, dateModified: 2,
  name: "Slide", artists: "Tidewell", albumName: "Ones", durationMs: 200_000, releaseDate: "1999-01-02", ...extra,
});

describe("sameValue", () => {
  it("answers exactly as comparing JSON text did, for every value shape a record can hold", () => {
    let checked = 0, same = 0;
    for (let round = 0; round < 20_000; round += 1) {
      const left = value(0);
      const right = next() < 0.5 ? variant(left) : value(0);
      let expected: boolean;
      try { expected = jsonSame(left, right); } catch { continue; }
      expect(sameValue(left, right), `${String(JSON.stringify(left))} vs ${String(JSON.stringify(right))}`).toBe(expected);
      expect(sameValue(right, left)).toBe(expected);
      checked += 1;
      if (expected) same += 1;
    }
    expect(checked).toBeGreaterThan(19_000);
    // Both answers come up often, so neither side of the comparison goes untested.
    expect(same).toBeGreaterThan(3_000);
    expect(checked - same).toBeGreaterThan(3_000);
  });

  it("treats fields in another order as different, as JSON text does", () => {
    const loaded = track();
    const { rating, ...rest } = loaded;
    const reordered = { ...rest, rating } as TrackData;
    expect(JSON.stringify(loaded) === JSON.stringify(reordered)).toBe(false);
    expect(sameValue(loaded, reordered)).toBe(false);
    expect(sameValue(["a", "b"], ["b", "a"])).toBe(false);
  });

  it("matches JSON text for the edge cases it is easy to get wrong", () => {
    const pairs: Array<[unknown, unknown]> = [
      [undefined, () => 1], [undefined, null], [NaN, null], [Infinity, -Infinity], [0, -0], [[undefined], [null]], [Array(2).fill(1, 1), [null, 1]],
      [{ a: undefined, b: 1 }, { b: 1 }], [{ a: () => 1 }, {}], [new Date(0), new Date(0).toISOString()], [new Map(), {}],
      [{ toJSON: () => 1 }, 1], [Object.create(null), {}], [{ 2: "x", 1: "y" }, { 1: "y", 2: "x" }], [new Number(1), 1], ["1", 1], [true, "true"],
      [{ a: [1, { b: undefined }] }, { a: [1, {}] }], [[1, 2], { 0: 1, 1: 2 }], [[], {}],
    ];
    for (const [left, right] of pairs) expect(sameValue(left, right), String(JSON.stringify(left))).toBe(jsonSame(left, right));
  });

  it("still throws for values JSON can't write, as before", () => {
    const circular: Record<string, unknown> = {}; circular.self = circular;
    const copy: Record<string, unknown> = {}; copy.self = copy;
    expect(() => sameValue(circular, copy)).toThrow(TypeError);
    expect(() => sameValue({ big: BigInt(1) }, { big: BigInt(1) })).toThrow(TypeError);
  });
});

describe("reuseUnchanged", () => {
  it("keeps the same records it kept when comparing JSON text, and nothing else", () => {
    const base: TagDataStructure = { ...defaultTagData, tracks: {}, playlists: {}, artists: {} };
    const incoming: TagDataStructure = { ...defaultTagData, tracks: {}, playlists: {}, artists: {} };
    for (let index = 0; index < 400; index += 1) {
      const uri = `spotify:track:${String(index).padStart(22, "0")}`;
      const before = track({ rating: index % 6, tagIds: index % 3 ? ["rock"] : [] });
      base.tracks[uri] = before;
      const roll = next();
      incoming.tracks[uri] = roll < 0.4 ? structuredClone(before)
        : roll < 0.6 ? (Object.fromEntries(Object.entries(before).reverse()) as unknown as TrackData)
          : roll < 0.8 ? { ...before, bpm: null }
            : { ...before, tagIds: [...before.tagIds, "pop"] };
    }
    const shown = reuseUnchanged(base, incoming);
    for (const [uri, record] of Object.entries(shown.tracks)) {
      expect(record === base.tracks[uri]).toBe(jsonSame(base.tracks[uri], incoming.tracks[uri]));
    }
  });
});
