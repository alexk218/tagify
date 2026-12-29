import { describe, expect, it } from "vitest";
import type { TagCategory, TagTaxonomy } from "@/types/tagData";
import { createEmptyTaxonomy } from "@/utils/tagTaxonomy";
import {
  MAX_PASTED_TAGS,
  applyPastedTermChanges,
  matchPastedTags,
  parsePastedTagList,
  rememberedPastedTerms,
} from "../pastedTagList";

describe("parsePastedTagList", () => {
  it("leaves an ordinary search alone", () => {
    expect(parsePastedTagList("dream pop")).toBeNull();
    expect(parsePastedTagList("  ")).toBeNull();
  });

  it("splits commas, semicolons, tabs and line breaks, and drops brackets", () => {
    expect(parsePastedTagList("[longing, love; noisy]")).toEqual(["longing", "love", "noisy"]);
    expect(parsePastedTagList("{lonely,\nintrospective\tsentimental}")).toEqual(["lonely", "introspective", "sentimental"]);
  });

  it("drops headings copied with the lists, stray marks and repeats", () => {
    expect(
      parsePastedTagList("Genres\tBubblegum Bass, Dance-Pop ✓\nDescriptors\tplayful, • quirky, #party, dance pop, PLAYFUL"),
    ).toEqual(["Bubblegum Bass", "Dance-Pop", "playful", "quirky", "party"]);
  });

  it("keeps symbols inside names", () => {
    expect(parsePastedTagList("R&B, post-rock, 80s")).toEqual(["R&B", "post-rock", "80s"]);
  });

  it("stops at the most a list can hold", () => {
    const text = Array.from({ length: MAX_PASTED_TAGS + 20 }, (_, i) => `tag ${i}`).join(", ");
    expect(parsePastedTagList(text)).toHaveLength(MAX_PASTED_TAGS);
  });
});

const categories: TagCategory[] = [
  {
    id: "genre",
    name: "Genre",
    tags: [{ id: "bubblegum", name: "bubblegum-bass" }],
    subcategories: [{ id: "pop", name: "Pop", tags: [{ id: "dancepop", name: "dance pop" }] }],
  },
  {
    id: "descriptors",
    name: "Descriptors",
    subcategories: [
      {
        id: "theme",
        name: "Theme",
        tags: [{ id: "love-theme", name: "Love" }],
        subcategories: [{ id: "vocals", name: "Vocals", tags: [{ id: "female-vocals", name: "Female Vocals" }] }],
      },
    ],
  },
  { id: "mood", name: "Mood", subcategories: [], tags: [{ id: "love-mood", name: "love" }] },
];

describe("matchPastedTags", () => {
  it("finds tags whatever their capitals or joins, and marks those already on", () => {
    const matches = matchPastedTags(categories, ["Bubblegum Bass", "Dance-Pop"], (id) => id === "dancepop");
    expect(matches).toEqual([
      { term: "Bubblegum Bass", status: "found", tag: { id: "bubblegum", name: "bubblegum-bass", path: "Genre" }, applied: false },
      { term: "Dance-Pop", status: "found", tag: { id: "dancepop", name: "dance pop", path: "Genre / Pop" }, applied: true },
    ]);
  });

  it("asks which tag is meant when several share the name", () => {
    const [match] = matchPastedTags(categories, ["love"], () => false);
    expect(match).toMatchObject({ status: "choose", near: false });
    expect(match.status === "choose" && match.options.map((o) => o.path)).toEqual(["Descriptors / Theme", "Mood"]);
  });

  it("takes the one already on the music when several share the name", () => {
    const [match] = matchPastedTags(categories, ["love"], (id) => id === "love-mood");
    expect(match).toMatchObject({ status: "found", applied: true, tag: { id: "love-mood" } });
  });

  it("offers differently spelled tags, and lists the rest as missing", () => {
    const matches = matchPastedTags(categories, ["female vocalist", "surreal"], () => false);
    expect(matches[0]).toMatchObject({ status: "choose", near: true, options: [{ id: "female-vocals", path: "Descriptors / Theme / Vocals" }] });
    expect(matches[1]).toEqual({ term: "surreal", status: "missing" });
  });
});

describe("remembered pasted terms", () => {
  it("finds a term the person matched before, unless that tag is gone", () => {
    const remembered = new Map([["femvox", "female-vocals"], ["lovesong", "deleted-tag"], ["love", "love-mood"]]);
    const matches = matchPastedTags(categories, ["fem vox", "love song", "Love"], () => false, remembered);
    expect(matches).toEqual([
      {
        term: "fem vox",
        status: "found",
        tag: { id: "female-vocals", name: "Female Vocals", path: "Descriptors / Theme / Vocals" },
        applied: false,
        remembered: true,
      },
      { term: "love song", status: "missing" },
      { term: "Love", status: "found", tag: { id: "love-mood", name: "love", path: "Mood" }, applied: false, remembered: true },
    ]);
  });

  function taxonomyWith(tags: Record<string, string[] | undefined>): TagTaxonomy {
    const taxonomy = createEmptyTaxonomy();
    Object.entries(tags).forEach(([id, pastedTerms]) => {
      taxonomy.tagsById[id] = { id, name: id, subcategoryId: "folder", ...(pastedTerms ? { pastedTerms } : {}) };
    });
    return taxonomy;
  }

  it("reads each tag's terms by match key, and drops a term two tags claim", () => {
    const remembered = rememberedPastedTerms(
      taxonomyWith({ glimmer: ["Glim-Mer Pop", "both"], fizz: ["fizz wave", "BOTH"] }).tagsById,
    );
    expect([...remembered]).toEqual([["glimmerpop", "glimmer"], ["fizzwave", "fizz"]]);
  });

  it("gives a term to one tag at a time, and forgets it", () => {
    const start = taxonomyWith({ glimmer: ["fizz wave"], fizz: undefined });
    const moved = applyPastedTermChanges(start, { remember: [{ term: "Fizz-Wave", tagId: "fizz" }, { term: "x", tagId: "gone" }] });
    expect(moved.tagsById.glimmer.pastedTerms).toBeUndefined();
    expect(moved.tagsById.fizz.pastedTerms).toEqual(["Fizz-Wave"]);
    expect(start.tagsById.glimmer.pastedTerms).toEqual(["fizz wave"]);

    const forgotten = applyPastedTermChanges(moved, { forget: ["fizzwave"] });
    expect(forgotten.tagsById.fizz).toEqual({ id: "fizz", name: "fizz", subcategoryId: "folder" });
    expect(applyPastedTermChanges(forgotten, { forget: ["fizzwave"] })).toBe(forgotten);
  });
});
