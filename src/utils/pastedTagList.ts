import { isNearDuplicateTagName, isSameTagName, sameTagNameKey, tagMatchKey } from "@tagify/community-contracts";
import type { TagCategory, TagSubcategory, TagTaxonomy } from "@/types/tagData";

/** More terms than this are left out, so a pasted page can't flood the tag picker. */
export const MAX_PASTED_TAGS = 100;

// Labels that come along when someone copies a whole block from a music site, such as the
// "Genres" and "Descriptors" headings beside the lists.
const LABEL = /^(?:(?:primary|secondary)\s+)?(?:genres?|descriptors?|tags?|moods?|styles?)\s*:?$/i;
// Bullets, quotes, check marks and hashtags around a term. Letters, digits and symbols such as
// & or + inside a name stay.
const EDGES = /^[\s"'“”‘’`•·*#✓✔☑\-–—]+|[\s"'“”‘’`•·*✓✔☑\-–—.]+$/g;

/**
 * The terms of a pasted list, or null when the text is an ordinary search. A list has a comma,
 * semicolon, tab or line break, and may be wrapped in [ ] or { }.
 */
export function parsePastedTagList(text: string): string[] | null {
  const trimmed = text.trim();
  const unwrapped = trimmed.replace(/^[[{(]\s*/, "").replace(/\s*[\]})]$/, "");
  if (!/[,;\t\r\n]/.test(unwrapped)) return null;
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const part of unwrapped.split(/[,;\t\r\n]+/)) {
    const term = part.replace(EDGES, "").replace(/\s+/g, " ");
    if (!term || LABEL.test(term)) continue;
    const key = tagMatchKey(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length === MAX_PASTED_TAGS) break;
  }
  return terms;
}

export interface PastedTagOption {
  id: string;
  name: string;
  /** Where the tag lives, such as "Descriptors / Theme". */
  path: string;
}

export type PastedTagMatch =
  /** remembered: the person chose this tag for the term on an earlier paste. */
  | { term: string; status: "found"; tag: PastedTagOption; applied: boolean; remembered?: boolean }
  /** Several tags answer to the term, or (near) only tags spelled a little differently do. */
  | { term: string; status: "choose"; options: PastedTagOption[]; near: boolean }
  | { term: string; status: "missing" };

/** Every tag with the category and folders it sits in, in the order the picker shows them. */
function listTagsWithPaths(categories: TagCategory[]): PastedTagOption[] {
  const tags: PastedTagOption[] = [];
  const seen = new Set<string>();
  const visit = (node: TagCategory | TagSubcategory, path: string) => {
    node.tags?.forEach((tag) => {
      if (seen.has(tag.id)) return;
      seen.add(tag.id);
      tags.push({ id: tag.id, name: tag.name, path });
    });
    node.subcategories?.forEach((child) => visit(child, `${path} / ${child.name}`));
  };
  categories.forEach((category) => visit(category, category.name));
  return tags;
}

/**
 * Matches each pasted term to the person's tags, ignoring capitals and how words are joined, so
 * "Dance-Pop" finds "dance pop". A term several tags answer to, or only a differently spelled tag
 * ("female vocals" for "female vocalist"), is left for the person to choose.
 */
export function matchPastedTags(
  categories: TagCategory[],
  terms: readonly string[],
  isApplied: (tagId: string) => boolean,
  remembered: ReadonlyMap<string, string> = new Map(),
): PastedTagMatch[] {
  const tags = listTagsWithPaths(categories);
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  return terms.map((term): PastedTagMatch => {
    // A term the person matched before goes to the tag they chose, while that tag exists.
    const rememberedTag = byId.get(remembered.get(sameTagNameKey(term)) ?? "");
    if (rememberedTag) {
      return { term, status: "found", tag: rememberedTag, applied: isApplied(rememberedTag.id), remembered: true };
    }
    const options = tags.filter((tag) => isSameTagName(tag.name, term));
    if (options.length === 0) {
      const near = tags.filter((tag) => isNearDuplicateTagName(tag.name, term));
      return near.length ? { term, status: "choose", options: near, near: true } : { term, status: "missing" };
    }
    if (options.length === 1) return { term, status: "found", tag: options[0], applied: isApplied(options[0].id) };
    const appliedOption = options.find((option) => isApplied(option.id));
    // One of them is already on the music: that is the one the person meant.
    if (appliedOption) return { term, status: "found", tag: appliedOption, applied: true };
    return { term, status: "choose", options, near: false };
  });
}

/**
 * The pasted terms each tag remembers, by name key. A term two tags claim (possible after
 * restoring an older backup) is left out, so the person is asked again.
 */
export function rememberedPastedTerms(tagsById: TagTaxonomy["tagsById"]): Map<string, string> {
  const remembered = new Map<string, string>();
  const claimedTwice = new Set<string>();
  Object.values(tagsById).forEach((tag) => {
    tag.pastedTerms?.forEach((term) => {
      const key = sameTagNameKey(term);
      if (!key) return;
      if (remembered.has(key) && remembered.get(key) !== tag.id) claimedTwice.add(key);
      else remembered.set(key, tag.id);
    });
  });
  claimedTwice.forEach((key) => remembered.delete(key));
  return remembered;
}

export interface PastedTermChanges {
  /** Terms the person matched to a tag on this paste. */
  remember?: ReadonlyArray<{ term: string; tagId: string }>;
  /** Terms whose earlier match the person forgot. */
  forget?: readonly string[];
}

/**
 * The taxonomy with these pasted terms remembered or forgotten. A term belongs to one tag at a
 * time; a term remembered for a deleted tag is dropped. Returns the same taxonomy when nothing
 * changes.
 */
export function applyPastedTermChanges(taxonomy: TagTaxonomy, changes: PastedTermChanges): TagTaxonomy {
  const remember = (changes.remember ?? []).filter(({ term, tagId }) => sameTagNameKey(term) && taxonomy.tagsById[tagId]);
  const dropKeys = new Set([...(changes.forget ?? []), ...remember.map(({ term }) => term)].map(sameTagNameKey).filter(Boolean));
  if (dropKeys.size === 0) return taxonomy;
  const additions = new Map<string, string[]>();
  remember.forEach(({ term, tagId }) => additions.set(tagId, [...(additions.get(tagId) ?? []), term]));

  let tagsById: TagTaxonomy["tagsById"] | null = null;
  Object.values(taxonomy.tagsById).forEach((tag) => {
    const before = tag.pastedTerms ?? [];
    const kept = before.filter((term) => !dropKeys.has(sameTagNameKey(term)));
    const next = [...kept, ...(additions.get(tag.id) ?? [])];
    if (next.length === before.length && next.every((term, index) => term === before[index])) return;
    tagsById ??= { ...taxonomy.tagsById };
    const { pastedTerms: _previous, ...rest } = tag;
    tagsById[tag.id] = next.length ? { ...rest, pastedTerms: next } : rest;
  });
  return tagsById ? { ...taxonomy, tagsById } : taxonomy;
}
