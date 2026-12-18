import { getQuickTagTags } from "@/features/tag-data/utils/quickTag";
import type { TagCategory } from "@/types/tagData";

/** How many one-click tags the first-tag tip offers. */
export const FIRST_TAG_CHOICES = 5;

/**
 * The tags the first-tag tip offers: the first tag of each category in the order the tag picker
 * shows them (so a mood, a genre and so on, not five moods), then the next tags in order to fill up.
 */
export function firstTagChoices(categories: TagCategory[], limit = FIRST_TAG_CHOICES): Array<{ id: string; name: string }> {
  const perCategory = categories.map((category) => getQuickTagTags([category]));
  const chosen = new Map<string, { id: string; name: string }>();
  for (let round = 0; chosen.size < limit && perCategory.some((tags) => tags.length > round); round += 1) {
    for (const tags of perCategory) {
      const tag = tags[round];
      if (tag && !chosen.has(tag.id)) chosen.set(tag.id, { id: tag.id, name: tag.name });
      if (chosen.size >= limit) break;
    }
  }
  return [...chosen.values()];
}
