import { describe, expect, it } from "vitest";
import {
  CURRENT_STARTER_TAG_VERSION,
  STARTER_TAG_SEEDS,
  STARTER_TAG_VERSIONS,
  type StarterTagVersion,
} from "@tagify/sync-contracts";
import { normalizeColorLibrary } from "@/features/tag-data/utils/tagColorThemes";
import type { TagCategory, TagTaxonomy } from "@/types/tagData";
import { buildTaxonomyFromCategoryTree } from "@/utils/tagTaxonomy";
import { hasCustomTaxonomy } from "@/features/tag-data/utils/tagData.schema";
import { buildMoodsStarterTaxonomy, buildStarterTaxonomy, defaultTagData, KNOWN_STARTER_TAXONOMIES } from "../defaultTagData";

/** A version's tree under the readable IDs Tagify's own starter list used before the shared seed. */
function readableIdTree(version: StarterTagVersion): TagCategory[] {
  const rows = STARTER_TAG_SEEDS[version];
  const children = (parentId: string) => rows.filter((row) => row.parentId === parentId).sort((left, right) => left.position - right.position);
  return rows
    .filter((row) => row.kind === "category")
    .sort((left, right) => left.position - right.position)
    .map((category) => ({
      id: category.legacyId,
      name: category.name,
      subcategories: children(category.id).map((folder) => ({
        id: folder.legacyId,
        name: folder.name,
        tags: children(folder.id).map((tag) => ({ id: tag.legacyId, name: tag.name })),
      })),
    }));
}

/** How Tagify 3.3.3 and earlier built a new library's tags from readable IDs. */
function builtFromReadableIds(version: StarterTagVersion): TagTaxonomy {
  const taxonomy = buildTaxonomyFromCategoryTree(readableIdTree(version));
  return { ...taxonomy, ...normalizeColorLibrary({ ...taxonomy, colorThemesById: undefined, ungroupedColorIds: undefined }) };
}

const tagNames = (taxonomy: TagTaxonomy) => Object.values(taxonomy.tagsById).map((tag) => tag.name);

describe("starter tags", () => {
  it("start a new library with the current version, under the shared seed's IDs and order", () => {
    const rows = STARTER_TAG_SEEDS[CURRENT_STARTER_TAG_VERSION];
    const { taxonomy } = defaultTagData;

    expect(CURRENT_STARTER_TAG_VERSION).toBe(4);
    expect(taxonomy.categoryOrder).toEqual(rows.filter((row) => row.kind === "category").map((row) => row.id));
    expect([
      ...Object.keys(taxonomy.categoriesById),
      ...Object.keys(taxonomy.subcategoriesById),
      ...Object.keys(taxonomy.tagsById),
    ].sort()).toEqual(rows.map((row) => row.id).sort());
    for (const row of rows) {
      if (row.kind === "category") {
        expect(taxonomy.categoriesById[row.id].name).toBe(row.name);
        continue;
      }
      const node = row.kind === "folder" ? taxonomy.subcategoriesById[row.id] : taxonomy.tagsById[row.id];
      expect(node).toMatchObject({ name: row.name, parentId: row.parentId });
      expect(taxonomy.childrenByParentId?.[row.parentId!]?.[row.position]).toBe(row.id);
    }
    expect(Object.keys(taxonomy.tagsById)).toHaveLength(86);
  });

  it("keep the IDs Tagify has always given each starter tag", () => {
    for (const version of STARTER_TAG_VERSIONS) {
      expect(buildStarterTaxonomy(version)).toEqual(builtFromReadableIds(version));
    }
  });

  it("recognise every version: the 73 tags new libraries got until 3.3.3, the refreshed 82, Era & Feel's 78 and the mood words' 86", () => {
    // Then Moods and moments, what "What do you listen to?" starts a new library from, as each version since 3 gave it.
    expect(KNOWN_STARTER_TAXONOMIES).toHaveLength(6);
    const [version1, version2, version3, version4, moods3, moods4] = KNOWN_STARTER_TAXONOMIES;
    expect(Object.keys(moods3.tagsById)).toHaveLength(40);
    expect(Object.keys(moods4.tagsById)).toHaveLength(48);
    expect(version4).toEqual(defaultTagData.taxonomy);
    expect(Object.keys(version3.tagsById)).toHaveLength(78);
    expect(Object.keys(version1.tagsById)).toHaveLength(73);
    expect(Object.keys(version2.tagsById)).toHaveLength(82);
    expect(JSON.stringify(version1)).toBe(JSON.stringify(builtFromReadableIds(1)));
    expect(JSON.stringify(version2)).toBe(JSON.stringify(builtFromReadableIds(2)));

    const removed = tagNames(version1).filter((name) => !tagNames(version2).includes(name)).sort();
    const added = tagNames(version2).filter((name) => !tagNames(version1).includes(name)).sort();
    expect(removed).toEqual(["Blues", "Country", "Holiday", "Live Recording", "Lo-fi", "Polished", "Reggae", "Studio", "Vintage"]);
    expect(added).toEqual([
      "2010s", "2020s", "Ambient", "Autumn", "Bittersweet", "English", "Epic", "French", "German",
      "Hopeful", "Japanese", "Korean", "Melancholic", "Metal", "Punk", "Soul", "Spanish", "Spring",
    ]);
    expect(Object.values(version2.subcategoriesById).map((folder) => folder.name)).toContain("Language");

    // Version 3: Era & Decade becomes Era & Feel, with Retro and Modern; the decade tags go.
    const folders = (taxonomy: TagTaxonomy) => Object.values(taxonomy.subcategoriesById).map((folder) => folder.name);
    expect(folders(version3)).toContain("Era & Feel");
    expect(folders(version3)).not.toContain("Era & Decade");
    expect(tagNames(version2).filter((name) => !tagNames(version3).includes(name)).sort()).toEqual(["2000s", "2010s", "2020s", "80s", "90s"]);
    expect(tagNames(version3).filter((name) => !tagNames(version2).includes(name))).toEqual(["Retro"]);

    // Version 4: eight mood words, nothing removed.
    expect(tagNames(version3).filter((name) => !tagNames(version4).includes(name))).toEqual([]);
    expect(tagNames(version4).filter((name) => !tagNames(version3).includes(name)).sort()).toEqual([
      "Aggressive", "Ethereal", "Hypnotic", "Introspective", "Lonely", "Longing", "Uplifting", "Warm",
    ]);
  });

  it("still count a library that started from version 3's Moods and moments as untouched", () => {
    const untouched = (taxonomy: TagTaxonomy) => !hasCustomTaxonomy(taxonomy);
    expect(untouched(buildMoodsStarterTaxonomy(3))).toBe(true);
    expect(untouched(buildMoodsStarterTaxonomy())).toBe(true);
    expect(untouched(buildStarterTaxonomy(3))).toBe(true);
    expect(untouched(buildStarterTaxonomy(4))).toBe(true);
    // Version 4's Moods and moments without one of its new words is the member's own.
    const moods4 = buildMoodsStarterTaxonomy(4);
    const lonely = Object.values(moods4.tagsById).find((tag) => tag.name === "Lonely")!;
    expect(untouched({ ...moods4, tagsById: { ...moods4.tagsById, [lonely.id]: { ...lonely, name: "Alone" } } })).toBe(false);
  });
});
