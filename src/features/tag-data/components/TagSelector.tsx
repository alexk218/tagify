import { getQuickTagMatches } from "../utils/quickTag";
import { parsePastedTagList, type PastedTermChanges } from "../utils/pastedTagList";
import PastedTagsPanel from "./PastedTagsPanel";
import React, { useEffect, useMemo, useRef, useState } from "react";
// eslint-disable-next-line css-modules/no-unused-class -- the paste-a-list panel uses the paste classes
import styles from "./TagSelector.module.css";
import { CustomTagAccent, Tag as TagNode, TagCategory, TagSubcategory } from "@/types/tagData";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import { Lightbulb, Lock, Tag } from "lucide-react";
import {
  DEFAULT_TAG_SELECTOR_SORT_MODE,
  filterTagSelectorCategories,
  isTagSelectorSortMode,
  sortTagSelectorCategories,
  TAG_SELECTOR_SORT_MODE_OPTIONS,
  type TagSelectorSortMode,
} from "@/features/tag-data/utils/tagSelector.sorting";
import { buildTagAccentCssVars } from "@/features/tag-data/utils/tagAccent";
import { isTastePackFolderId } from "@/utils/tastePackTaxonomy";

// The taste pack folders a new library's picker has shown. Kept across closing the picker and
// reloading Spotify, so packs added while the picker was hidden still open when it comes back.
const SHOWN_PACK_FOLDERS_KEY = "tagify:shownTastePackFolders";

function readShownPackFolders(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SHOWN_PACK_FOLDERS_KEY) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

function writeShownPackFolders(keys: string[]): void {
  try {
    localStorage.setItem(SHOWN_PACK_FOLDERS_KEY, JSON.stringify(keys));
  } catch { /* The picker may then open these folders again next time. */ }
}

// How many tags a group shows in search results, its nested folders included.
function countTags(group: { tags?: readonly TagNode[]; subcategories?: readonly TagSubcategory[] }): number {
  return (group.tags?.length ?? 0)
    + (group.subcategories ?? []).reduce((sum, child) => sum + countTags(child), 0);
}

// Takes the categories and target only so callers recount when either changes.
function countUsesFor(
  _categories: TagCategory[],
  _usageTarget: string,
  getTagUses: (() => ReadonlyMap<string, number>) | undefined,
): ReadonlyMap<string, number> | undefined {
  return getTagUses?.();
}

interface TagSelectorProps {
  categories: TagCategory[];
  customAccentsById: Record<string, CustomTagAccent>;
  selectedTagIds?: string[];
  trackTagIds?: string[];
  onToggleTag: (tagId: string) => void;
  /** Adds a pasted list of tags in one step. Without it, pasting a list searches as before. */
  onAddTags?: (tagIds: string[]) => void;
  /** Creates tags a pasted list named that the library lacks, returning their IDs. */
  onCreateTags?: (names: string[], parentId: string) => Promise<string[]>;
  /** Which tag each pasted term means, from the person's earlier choices (by sameTagNameKey). */
  rememberedPastedTerms?: ReadonlyMap<string, string>;
  /** Remembers or forgets which tag a pasted term means. */
  onSavePastedTerms?: (changes: PastedTermChanges) => Promise<void>;
  onOpenTagManager: () => void;
  targetType?: "track" | "tracks" | "playlist" | "album" | "artist";
  isMultiTagging: boolean;
  isLockedTrack: boolean;
  // A library with no tags yet opens every group, unless the person already chose what's open.
  expandForFirstRun?: boolean;
  /** Counts how much music carries each tag, for the "Most Used" sort. */
  getTagUses?: () => ReadonlyMap<string, number>;
  /** What is being tagged. "Most Used" recounts when it changes, so tags hold still while tagging. */
  usageTarget?: string;
}

const TagSelector: React.FC<TagSelectorProps> = ({
  categories,
  customAccentsById,
  selectedTagIds,
  trackTagIds,
  onToggleTag,
  onAddTags,
  onCreateTags,
  rememberedPastedTerms,
  onSavePastedTerms,
  onOpenTagManager,
  targetType = "track",
  isMultiTagging = false,
  isLockedTrack = false,
  expandForFirstRun = false,
  getTagUses,
  usageTarget = "",
}) => {
  const [expandedCategoryIds, setExpandedCategoryIds] = useLocalStorage<string[]>(
    "tagify:expandedCategories",
    [],
  );
  const [expandedSubcategoryKeys, setExpandedSubcategoryKeys] = useLocalStorage<string[]>(
    "tagify:expandedSubcategories",
    [],
  );
  const [areAllExpanded, setAreAllExpanded] = useLocalStorage<boolean>(
    "tagify:areAllExpanded",
    false,
  );
  const [searchTerm, setSearchTerm] = useLocalStorage<string>(
    "tagify:tagSearchTerm",
    "",
  );
  const [storedSortMode, setStoredSortMode] = useLocalStorage<TagSelectorSortMode>(
    "tagify:tagSelectorSortMode",
    DEFAULT_TAG_SELECTOR_SORT_MODE,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const sortMode = isTagSelectorSortMode(storedSortMode)
    ? storedSortMode
    : DEFAULT_TAG_SELECTOR_SORT_MODE;
  // Counted when "Most Used" is chosen, the tags change or another song is opened, and kept while
  // tagging, so a tag doesn't jump away from the pointer right after it is clicked.
  const getTagUsesRef = useRef(getTagUses);
  getTagUsesRef.current = getTagUses;
  const tagUses = useMemo(
    () => (sortMode === "most-used" ? countUsesFor(categories, usageTarget, getTagUsesRef.current) : undefined),
    [categories, sortMode, usageTarget],
  );
  const sortedCategories = useMemo(
    () => sortTagSelectorCategories(categories, sortMode, tagUses),
    [categories, sortMode, tagUses],
  );
  const visibleCategories = useMemo(
    () => filterTagSelectorCategories(sortedCategories, searchTerm),
    [sortedCategories, searchTerm],
  );

  const matches = useMemo(() => getQuickTagMatches(categories, searchTerm), [categories, searchTerm]);
  const exactMatches = matches.filter((tag) => tag.name.toLocaleLowerCase() === searchTerm.trim().toLocaleLowerCase());
  // A pasted list ("dream pop, shoegaze, ethereal") shows the paste panel instead of search results,
  // unless the whole text is the name of one of the person's tags.
  const pastedTerms = useMemo(
    () => (onAddTags ? parsePastedTagList(searchTerm) : null),
    [onAddTags, searchTerm],
  );
  const isPastedList = pastedTerms !== null && pastedTerms.length > 0 && exactMatches.length === 0;
  const submitPasteRef = useRef<(() => void) | null>(null);
  const enterMatch = exactMatches.length === 1 ? exactMatches[0] : exactMatches.length === 0 && matches.length === 1 ? matches[0] : null;

  const expandedCategories = new Set(expandedCategoryIds);
  const expandedSubcategories = new Set(expandedSubcategoryKeys);

  // Search results open every group with matches, and the person can still close any of them. What
  // they close lasts until the search is cleared and is never saved, so searching leaves the groups
  // they had open while browsing as they were.
  const isSearching = searchTerm.trim() !== "";
  const [closedWhileSearching, setClosedWhileSearching] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (!isSearching) setClosedWhileSearching((prev) => (prev.size === 0 ? prev : new Set()));
  }, [isSearching]);
  const searchCategoryKey = (categoryId: string) => `category:${categoryId}`;
  const searchFolderKey = (subcategoryKey: string) => `folder:${subcategoryKey}`;
  const isCategoryOpen = (categoryId: string) =>
    isSearching
      ? !closedWhileSearching.has(searchCategoryKey(categoryId))
      : expandedCategories.has(categoryId);
  const isSubcategoryOpen = (subcategoryKey: string) =>
    isSearching
      ? !closedWhileSearching.has(searchFolderKey(subcategoryKey))
      : expandedSubcategories.has(subcategoryKey);
  const toggleClosedWhileSearching = (key: string) =>
    setClosedWhileSearching((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const buildSubcategoryKey = (categoryId: string, subcategoryId: string) =>
    `${categoryId}:${subcategoryId}`;
  const collectSubcategoryKeys = (category: TagCategory) => {
    const keys: string[] = [];
    const visit = (subcategory: TagSubcategory) => {
      keys.push(buildSubcategoryKey(category.id, subcategory.id));
      (subcategory.subcategories || []).forEach(visit);
    };
    category.subcategories.forEach(visit);
    return keys;
  };

  const toggleCategory = (categoryId: string) => {
    if (isSearching) {
      toggleClosedWhileSearching(searchCategoryKey(categoryId));
      return;
    }
    setExpandedCategoryIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId],
    );
  };

  const toggleSubcategory = (subcategoryKey: string) => {
    if (isSearching) {
      toggleClosedWhileSearching(searchFolderKey(subcategoryKey));
      return;
    }
    setExpandedSubcategoryKeys((prev) =>
      prev.includes(subcategoryKey)
        ? prev.filter((id) => id !== subcategoryKey)
        : [...prev, subcategoryKey],
    );
  };

  const expandAll = () => {
    const allCategoryIds = sortedCategories.map((category) => category.id);
    const allSubcategoryIds = sortedCategories.flatMap(collectSubcategoryKeys);

    setExpandedCategoryIds(allCategoryIds);
    setExpandedSubcategoryKeys(allSubcategoryIds);
    setAreAllExpanded(true);
  };

  const collapseAll = () => {
    setExpandedCategoryIds([]);
    setExpandedSubcategoryKeys([]);
    setAreAllExpanded(false);
  };

  // Set when the effect below opens everything, which taste pack folders included.
  const openedAllForFirstRun = useRef(false);
  useEffect(() => {
    if (!expandForFirstRun || sortedCategories.length === 0) return;
    try {
      if (localStorage.getItem("tagify:expandedCategories") !== null) return;
    } catch { return; }
    expandAll();
    openedAllForFirstRun.current = true;
    // Only the first render of a new library decides this.
  }, [expandForFirstRun, sortedCategories.length]);

  // In a new library, taste packs open the first time the picker shows them, whether they were added
  // while it was open or hidden. Folders it has already shown keep whatever the person chose.
  useEffect(() => {
    if (!expandForFirstRun) return;
    const openedAll = openedAllForFirstRun.current;
    openedAllForFirstRun.current = false;
    const packFolders = sortedCategories.flatMap((category) => category.subcategories
      .filter((folder) => isTastePackFolderId(folder.id))
      .map((folder) => ({ categoryId: category.id, key: buildSubcategoryKey(category.id, folder.id) })));
    const shown = readShownPackFolders();
    const added = packFolders.filter((folder) => !shown.has(folder.key));
    if (added.length === 0) return;
    writeShownPackFolders([...shown, ...added.map((folder) => folder.key)]);
    // The local storage setters update from this render's value, so they would undo opening everything.
    if (openedAll) return;
    setExpandedCategoryIds((prev) => [...new Set([...prev, ...added.map((folder) => folder.categoryId)])]);
    setExpandedSubcategoryKeys((prev) => [...new Set([...prev, ...added.map((folder) => folder.key)])]);
    // The setters change identity on every render; the folders decide this.
  }, [expandForFirstRun, sortedCategories]);

  // While searching, Expand and Collapse act on the search results only.
  const searchGroupKeys = isSearching
    ? visibleCategories.flatMap((category) => [
      searchCategoryKey(category.id),
      ...collectSubcategoryKeys(category).map(searchFolderKey),
    ])
    : [];
  const showsAllOpen = isSearching
    ? searchGroupKeys.length > 0 && searchGroupKeys.every((key) => !closedWhileSearching.has(key))
    : areAllExpanded;

  const toggleExpandAll = () => {
    if (isSearching) {
      setClosedWhileSearching(showsAllOpen ? new Set(searchGroupKeys) : new Set());
      return;
    }
    if (areAllExpanded) {
      collapseAll();
    } else {
      expandAll();
    }
  };

  const appliedTagIds = selectedTagIds ?? trackTagIds ?? [];
  const isTagApplied = (tagId: string) => appliedTagIds.includes(tagId);
  const selectorTitle =
    targetType === "artist"
      ? "Tag this artist"
      : targetType === "album"
        ? "Tag this album"
      : targetType === "playlist"
        ? "Tag this playlist"
      : isMultiTagging || targetType === "tracks"
        ? "Add tags to all selected tracks"
        : "Tag your tracks";

  const pasteTargetLabel =
    isMultiTagging || targetType === "tracks"
      ? isLockedTrack ? "track" : "selection"
      : targetType;

  const renderMatchCount = (count: number, isOpen: boolean) =>
    isSearching && !isOpen && count > 0 ? (
      <span className={styles.matchCount} title={count === 1 ? "1 matching tag" : `${count} matching tags`}>
        {count}
        <span className={styles.visuallyHidden}>{count === 1 ? " matching tag" : " matching tags"}</span>
      </span>
    ) : null;

  const renderTagGrid = (tags: TagNode[]) => (
    <div className={styles.tagGrid}>
      {tags.map((tag, index) => (
        <button
          key={tag.id}
          data-tip={index === 0 ? "tag-button" : undefined}
          className={`${styles.tagButton} ${
            tag.accentId ? styles.tagButtonAccented : ""
          } ${isTagApplied(tag.id) ? styles.tagApplied : ""}`}
          style={buildTagAccentCssVars(tag.accentId, customAccentsById)}
          title={tag.name}
          aria-pressed={isTagApplied(tag.id)}
          onClick={() => onToggleTag(tag.id)}
        >
          <span className={styles.tagButtonLabel}>
            {tag.name}
          </span>
        </button>
      ))}
    </div>
  );

  const renderSubcategory = (categoryId: string, subcategory: TagSubcategory) => {
    const subcategoryKey = buildSubcategoryKey(categoryId, subcategory.id);
    const isSubcategoryExpanded = isSubcategoryOpen(subcategoryKey);
    const childSubcategories = subcategory.subcategories || [];

    return (
      <div key={subcategory.id} className={styles.subcategory}>
        <h4 className={styles.headerHeading}>
          <button
            type="button"
            className={styles.subcategoryHeader}
            aria-expanded={isSubcategoryExpanded}
            onClick={() => toggleSubcategory(subcategoryKey)}
          >
            <span className={styles.subcategoryToggle} aria-hidden="true">
              {isSubcategoryExpanded ? "▼" : "►"}
            </span>
            <span className={styles.subcategoryTitle}>
              {subcategory.name}
            </span>
            {renderMatchCount(countTags(subcategory), isSubcategoryExpanded)}
          </button>
        </h4>

        {isSubcategoryExpanded && (
          <>
            {subcategory.tags.length > 0 && renderTagGrid(subcategory.tags)}
            {childSubcategories.length > 0 && (
              <div className={styles.nestedSubcategoryList}>
                {childSubcategories.map((child) =>
                  renderSubcategory(categoryId, child),
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <div className={styles.container} ref={containerRef} data-tagify-tag-selector="">
      <div className={styles.header} data-tip="tag-picker">
        <div className={styles.titleContainer}>
          <h2 className={styles.title}>
            {selectorTitle}
          </h2>

          {targetType !== "playlist" && (
            <div className={styles.helpTooltip}>
              ?
              <div className={styles.tooltipContent}>
                <Lightbulb size={16} /> <strong>Pro tip:</strong> Select multiple
                tracks, right-click, and choose "Bulk Tag" to tag multiple tracks at
                once!
              </div>
            </div>
          )}
        </div>
        <div className={styles.controls}>
          <label className={styles.sortControl}>
            <select
              aria-label="Tag sort order"
              className={styles.sortSelect}
              value={sortMode}
              onChange={(event) =>
                setStoredSortMode(event.target.value as TagSelectorSortMode)
              }
            >
              {TAG_SELECTOR_SORT_MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className={styles.expandCollapseButton}
            onClick={toggleExpandAll}
            aria-label={
              showsAllOpen
                ? "Collapse all categories"
                : "Expand all categories"
            }
            title={
              showsAllOpen
                ? "Collapse all categories"
                : "Expand all categories"
            }
          >
            <span className={styles.expandCollapseIcon}>
              {showsAllOpen ? "▼" : "►"}
            </span>
            {showsAllOpen ? "Collapse" : "Expand"}
          </button>

          <button
            className={styles.manageButton}
            data-tip="manage-tags"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTagManager();
            }}
          >
            Manage Tags
          </button>
          <div className={styles.searchBox}>
            <input
              type="text"
              placeholder={onAddTags ? "Search or paste tags..." : "Search tags..."}
              value={searchTerm}
              aria-label={onAddTags ? "Search tags, or paste a list of tags" : "Search tags"}
              onChange={(e) => setSearchTerm(e.target.value)}
              onPaste={(event) => {
                // A text box drops line breaks, which would join the last tag of one line to the
                // first of the next. Keep them apart as commas.
                const text = event.clipboardData.getData("text");
                if (!onAddTags || !/[\r\n]/.test(text.trim())) return;
                event.preventDefault();
                const input = event.currentTarget;
                const start = input.selectionStart ?? input.value.length;
                const end = input.selectionEnd ?? input.value.length;
                const pasted = text.trim().replace(/\s*[\r\n]+\s*/g, ", ");
                setSearchTerm(input.value.slice(0, start) + pasted + input.value.slice(end));
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (isPastedList) submitPasteRef.current?.();
                  else if (enterMatch && !isTagApplied(enterMatch.id)) onToggleTag(enterMatch.id);
                }
                if (event.key === "Escape") setSearchTerm("");
              }}
              className={styles.searchInput}
            />
            {searchTerm && <button className={styles.clearSearch} aria-label="Clear tag search" onClick={() => setSearchTerm("")}>×</button>}
          </div>
        </div>
      </div>
      {isMultiTagging && (
        <div
          className={`${styles.multiTaggingBanner} ${
            isLockedTrack ? styles.locked : ""
          }`}
        >
          <span className={styles.multiTaggingIcon}>
            {isLockedTrack ? <Lock size={16} /> : <Tag size={16} />}
          </span>
          <span className={styles.multiTaggingText}>
            {isLockedTrack
              ? "Tags will be applied to the locked track only"
              : "Tags will be applied to all selected tracks"}
          </span>
        </div>
      )}

      {isPastedList && onAddTags ? (
        <PastedTagsPanel
          key={pastedTerms.join("\n")}
          categories={categories}
          terms={pastedTerms}
          isTagApplied={isTagApplied}
          targetLabel={pasteTargetLabel}
          onAddTags={onAddTags}
          onCreateTags={onCreateTags}
          rememberedTerms={rememberedPastedTerms}
          onSavePastedTerms={onSavePastedTerms}
          onDone={() => setSearchTerm("")}
          submitRef={submitPasteRef}
        />
      ) : (
      <div className={styles.categoryList}>
        {visibleCategories.map((category) => {
          const isCategoryExpanded = isCategoryOpen(category.id);

          return (
            <div key={category.id} className={styles.category}>
              <h3 className={styles.headerHeading}>
                <button
                  type="button"
                  className={styles.categoryHeader}
                  aria-expanded={isCategoryExpanded}
                  onClick={() => toggleCategory(category.id)}
                >
                  <span className={styles.categoryToggle} aria-hidden="true">
                    {isCategoryExpanded ? "▼" : "►"}
                  </span>
                  <span className={styles.categoryTitle}>{category.name}</span>
                  {renderMatchCount(countTags(category), isCategoryExpanded)}
                </button>
              </h3>

              {isCategoryExpanded && (
                <div className={styles.subcategoryList}>
                  {category.tags && category.tags.length > 0 && renderTagGrid(category.tags)}
                  {category.subcategories.map((subcategory) =>
                    renderSubcategory(category.id, subcategory),
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}
    </div>
  );
};

export default TagSelector;
