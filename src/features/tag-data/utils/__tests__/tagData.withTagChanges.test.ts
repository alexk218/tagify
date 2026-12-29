import { describe, expect, it } from "vitest";
import { withTagChanges } from "../tagData.helpers";

describe("withTagChanges", () => {
  it.each([
    ["adds at the end", ["calm", "late"], [], ["warm", "slow"], ["calm", "late", "warm", "slow"]],
    ["doesn't add a tag that is already there", ["calm", "late"], [], ["calm"], ["calm", "late"]],
    ["adds a tag asked for twice once", ["calm"], [], ["warm", "warm"], ["calm", "warm"]],
    ["removes and keeps the order of the rest", ["calm", "late", "warm"], ["late"], [], ["calm", "warm"]],
    ["ignores a removed tag that isn't there", ["calm"], ["late"], [], ["calm"]],
    ["removes every copy of a tag listed twice", ["calm", "late", "calm"], ["calm"], [], ["late"]],
    ["leaves other duplicates alone", ["calm", "calm"], ["late"], ["warm"], ["calm", "calm", "warm"]],
    ["moves a tag both removed and added to the end", ["calm", "late"], ["calm"], ["calm"], ["late", "calm"]],
  ])("%s", (_name, tagIds, toRemove, toAdd, expected) => {
    expect(withTagChanges(tagIds, toRemove, toAdd)).toEqual(expected);
  });

  it("returns a new list and leaves the ones passed in alone", () => {
    const tagIds = Object.freeze(["calm"]);
    const result = withTagChanges(tagIds, Object.freeze([]), Object.freeze([]));
    expect(result).toEqual(["calm"]);
    expect(result).not.toBe(tagIds);
  });
});
