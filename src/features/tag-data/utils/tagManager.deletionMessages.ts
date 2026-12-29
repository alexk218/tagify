import type { SmartPlaylistCriteria } from "@/features/smart-playlists";
import type { ArtistData, PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";
import { countTagFilterFormulaReferences, toTagGroupFilterId } from "@/utils/tagFilterGroups";
import { collectTagIdsForParent, normalizeTaxonomyTree } from "@/utils/tagTaxonomy";

/** Everything outside the taxonomy that can refer to a tag. */
export interface TagReferenceSources {
  tracks: Record<string, TrackData>;
  playlists: Record<string, PlaylistData>;
  artists: Record<string, ArtistData>;
  activeTagFilters: string[];
  excludedTagFilters: string[];
  smartPlaylists: SmartPlaylistCriteria[];
}

interface TagReferenceType {
  /** Follows a count of exactly one in the message: "1 track tag assignment". */
  singularLabel: string;
  /** Follows any other count: "3 track tag assignments". */
  label: string;
  count: (sources: TagReferenceSources, deletedTagIds: string[]) => number;
}

/** What a deletion says it removes, in message order. Add a new kind of reference here. */
const TAG_REFERENCE_TYPES: TagReferenceType[] = [
  {
    singularLabel: "track tag assignment",
    label: "track tag assignments",
    count: ({ tracks }, deletedTagIds) => countTagUses(Object.values(tracks), deletedTagIds),
  },
  {
    singularLabel: "playlist tag assignment",
    label: "playlist tag assignments",
    count: ({ playlists }, deletedTagIds) => countTagUses(Object.values(playlists), deletedTagIds),
  },
  {
    singularLabel: "artist tag assignment",
    label: "artist tag assignments",
    count: ({ artists }, deletedTagIds) => countTagUses(Object.values(artists), deletedTagIds),
  },
  {
    singularLabel: "saved filter reference",
    label: "saved filter references",
    count: ({ activeTagFilters, excludedTagFilters }, deletedTagIds) =>
      countTagUses([{ tagIds: activeTagFilters }, { tagIds: excludedTagFilters }], deletedTagIds),
  },
  {
    singularLabel: "smart playlist criteria reference",
    label: "smart playlist criteria references",
    count: ({ smartPlaylists }, deletedTagIds) =>
      smartPlaylists.reduce(
        (total, { criteria }) =>
          total +
          countTagFilterFormulaReferences(
            { clauses: criteria.includeTagClauses, connectors: criteria.clauseConnectors },
            deletedTagIds,
          ),
        0,
      ),
  },
];

/** Counts uses, not items: an item with two deleted tags counts twice. */
function countTagUses(items: { tagIds: string[] }[], deletedTagIds: string[]): number {
  const targetIds = new Set(deletedTagIds);
  return items.reduce(
    (total, { tagIds }) => total + tagIds.filter((tagId) => targetIds.has(tagId)).length,
    0,
  );
}

/** Every folder inside a category or folder, nested ones included. */
function collectFolderIdsForParent(taxonomy: TagTaxonomy, parentId: string): string[] {
  const { childrenByParentId = {}, subcategoriesById } = normalizeTaxonomyTree(taxonomy);
  const collect = (id: string): string[] =>
    (childrenByParentId[id] ?? [])
      .filter((childId) => subcategoriesById[childId])
      .flatMap((folderId) => [folderId, ...collect(folderId)]);
  return collect(parentId);
}

/**
 * Everything other data drops when a category or folder is deleted: its tags, and "Any Storm" or
 * "No Storm" filter terms for it and the folders inside it. Saving cleans up filters only when the
 * edit removes a tag that was already saved, so until then those terms stay and aren't counted.
 */
function collectDeletedTerms(
  taxonomy: TagTaxonomy,
  groupId: string,
  tagIds: string[],
  savedTaxonomy: TagTaxonomy,
): string[] {
  const deleted = new Set(tagIds);
  const removesSavedTag = Object.keys(savedTaxonomy.tagsById).some(
    (tagId) => deleted.has(tagId) || !(tagId in taxonomy.tagsById),
  );
  if (!removesSavedTag) return tagIds;
  const groupIds = [groupId, ...collectFolderIdsForParent(taxonomy, groupId)];
  return [...tagIds, ...groupIds.map(toTagGroupFilterId)];
}

/** "1 tag", but "0 tags" and "2 tags". */
function describeCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function describeReferences(sources: TagReferenceSources, deletedTagIds: string[]): string {
  const parts = TAG_REFERENCE_TYPES.map(({ singularLabel, label, count }) =>
    describeCount(count(sources, deletedTagIds), singularLabel, label),
  );
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

export function buildCategoryDeletionMessage(
  taxonomy: TagTaxonomy,
  categoryId: string,
  sources: TagReferenceSources,
  /** The tags as last saved; `taxonomy` is the unsaved edit. Without it, the edit counts as saved. */
  savedTaxonomy: TagTaxonomy = taxonomy,
): string {
  const category = taxonomy.categoriesById[categoryId];
  const tagIds = collectTagIdsForParent(taxonomy, categoryId);
  const references = describeReferences(sources, collectDeletedTerms(taxonomy, categoryId, tagIds, savedTaxonomy));
  return (
    `Delete category "${category.name}"?\n\n` +
    `This removes ${describeCount(collectFolderIdsForParent(taxonomy, categoryId).length, "folder", "folders")}, ` +
    `${describeCount(tagIds.length, "tag", "tags")}, and ${references}.`
  );
}

export function buildFolderDeletionMessage(
  taxonomy: TagTaxonomy,
  folderId: string,
  sources: TagReferenceSources,
  /** The tags as last saved; `taxonomy` is the unsaved edit. Without it, the edit counts as saved. */
  savedTaxonomy: TagTaxonomy = taxonomy,
): string {
  const folder = taxonomy.subcategoriesById[folderId];
  const tagIds = collectTagIdsForParent(taxonomy, folderId);
  const references = describeReferences(sources, collectDeletedTerms(taxonomy, folderId, tagIds, savedTaxonomy));
  return (
    `Delete folder "${folder.name}"?\n\n` +
    `This removes ${describeCount(tagIds.length, "tag", "tags")} and ${references}.`
  );
}

export function buildTagDeletionMessage(
  taxonomy: TagTaxonomy,
  tagId: string,
  sources: TagReferenceSources,
): string {
  return `Delete tag "${taxonomy.tagsById[tagId].name}"?\n\nThis removes ${describeReferences(sources, [tagId])}.`;
}

/** One selected tag reads the same as deleting that tag on its own. */
export function buildSelectedTagsDeletionMessage(
  taxonomy: TagTaxonomy,
  tagIds: string[],
  sources: TagReferenceSources,
): string {
  if (tagIds.length === 1) {
    return buildTagDeletionMessage(taxonomy, tagIds[0], sources);
  }
  return `Delete ${tagIds.length} tags?\n\nThis removes ${describeReferences(sources, tagIds)}.`;
}
