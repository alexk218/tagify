import { describe, expect, it } from "vitest";
import { buildRowOffsets, pickRowRange } from "../useVirtualRows";

const rows = (count: number, height: number) => buildRowOffsets(new Float64Array(count).fill(height), height, 0);

describe("buildRowOffsets", () => {
  it("adds each row's height and the gap after it, counting rows not measured yet as the fallback", () => {
    expect(Array.from(buildRowOffsets(Float64Array.from([10, 0, 30]), 20, 2))).toEqual([0, 12, 34, 66]);
  });
});

describe("pickRowRange", () => {
  const offsets = rows(1000, 50);

  it("draws the rows on screen and an overscan past each edge", () => {
    expect(pickRowRange(offsets, { start: 0, end: 0 }, 0, 800, 800)).toEqual({ start: 0, end: 33 });
  });

  it("keeps the drawn rows while they still reach well past the screen", () => {
    expect(pickRowRange(offsets, { start: 0, end: 33 }, 100, 900, 800)).toEqual({ start: 0, end: 33 });
  });

  it("moves on as the screen nears the end of the drawn rows", () => {
    expect(pickRowRange(offsets, { start: 0, end: 33 }, 500, 1300, 800)).toEqual({ start: 0, end: 43 });
  });

  it("draws the rows at a far jump without the ones in between", () => {
    expect(pickRowRange(offsets, { start: 0, end: 33 }, 25_000, 25_800, 800)).toEqual({ start: 484, end: 533 });
  });

  it("stops at the end of the list", () => {
    expect(pickRowRange(offsets, { start: 0, end: 33 }, 49_500, 50_300, 800)).toEqual({ start: 974, end: 1000 });
  });

  it("draws the first rows while the list is still below the screen", () => {
    expect(pickRowRange(offsets, { start: 0, end: 0 }, -2_000, -1_200, 800)).toEqual({ start: 0, end: 17 });
  });

  it("never draws more than 400 rows at once", () => {
    expect(pickRowRange(rows(10_000, 1), { start: 0, end: 0 }, 0, 800, 800)).toEqual({ start: 0, end: 400 });
  });

  it("draws nothing for an empty list", () => {
    expect(pickRowRange(new Float64Array(1), { start: 0, end: 30 }, 0, 800, 800)).toEqual({ start: 0, end: 0 });
  });
});
