import { expect, it } from "vitest";
import type { TagCategory } from "@/types/tagData";
import { firstTagChoices } from "../firstTagChoices";

const category = (id: string, tags: string[], folderTags: string[] = []): TagCategory => ({
  id,
  name: id,
  subcategories: folderTags.length ? [{ id: `${id}-folder`, name: "Folder", tags: folderTags.map((name) => ({ id: `${id}-${name}`, name })) }] : [],
  tags: tags.map((name) => ({ id: `${id}-${name}`, name })),
}) as unknown as TagCategory;

it("takes one tag from each category before a second from any", () => {
  const choices = firstTagChoices([category("mood", ["Calm", "Restless", "Bright"]), category("genre", ["Glasswave"], ["Fernpop"]), category("place", ["Rooftop"])], 4);
  expect(choices.map((choice) => choice.name)).toEqual(["Calm", "Glasswave", "Rooftop", "Restless"]);
});

it("returns fewer when the library has fewer tags, and none for no tags", () => {
  expect(firstTagChoices([category("mood", ["Calm"])])).toEqual([{ id: "mood-Calm", name: "Calm" }]);
  expect(firstTagChoices([])).toEqual([]);
});
