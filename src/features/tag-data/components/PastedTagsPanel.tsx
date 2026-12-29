import React, { useMemo, useState } from "react";
// eslint-disable-next-line css-modules/no-unused-class -- shared with the tag picker
import styles from "./TagSelector.module.css";
import type { TagCategory } from "@/types/tagData";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import { getQuickTagNameError, getQuickTagTargets } from "../utils/quickTag";
import { sameTagNameKey } from "@tagify/community-contracts";
import { matchPastedTags, type PastedTagMatch, type PastedTermChanges } from "../utils/pastedTagList";

interface PastedTagsPanelProps {
  categories: TagCategory[];
  terms: readonly string[];
  isTagApplied: (tagId: string) => boolean;
  /** "album", "track", "selected tracks"…: what the tags go on, for the wording. */
  targetLabel: string;
  onAddTags: (tagIds: string[]) => void;
  onCreateTags?: (names: string[], parentId: string) => Promise<string[]>;
  /** Which tag each pasted term means, from the person's earlier choices (by sameTagNameKey). */
  rememberedTerms?: ReadonlyMap<string, string>;
  /** Saves the choices made here, and earlier choices the person forgets. */
  onSavePastedTerms?: (changes: PastedTermChanges) => Promise<void>;
  onDone: () => void;
  /** Set to this panel's Add, so Enter in the search box adds the list. */
  submitRef?: React.MutableRefObject<(() => void) | null>;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * A pasted list of tags in the tag search: which of them the library has, which are already on
 * the music, which need a choice, and one button that adds them all.
 */
const PastedTagsPanel: React.FC<PastedTagsPanelProps> = ({
  categories,
  terms,
  isTagApplied,
  targetLabel,
  onAddTags,
  onCreateTags,
  rememberedTerms,
  onSavePastedTerms,
  onDone,
  submitRef,
}) => {
  // Earlier choices forgotten in this panel, by name key: asked again straight away.
  const [forgotten, setForgotten] = useState<ReadonlySet<string>>(() => new Set());
  const remembered = useMemo(() => {
    const kept = new Map(rememberedTerms ?? []);
    forgotten.forEach((key) => kept.delete(key));
    return kept;
  }, [rememberedTerms, forgotten]);
  // Matched once per list (isTagApplied is read only then), so a tag doesn't move between groups the moment it is added.
  const matches = useMemo(() => matchPastedTags(categories, terms, isTagApplied, remembered),
    [categories, terms, remembered]);
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set());
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const [createMissing, setCreateMissing] = useState(false);
  const folders = useMemo(() => getQuickTagTargets(categories), [categories]);
  const [storedFolderId, setStoredFolderId] = useLocalStorage<string>("tagify:pastedTagsFolder", "");
  const folderId = folders.some((folder) => folder.id === storedFolderId) ? storedFolderId : folders[0]?.id ?? "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const found = matches.filter((match): match is Extract<PastedTagMatch, { status: "found" }> => match.status === "found");
  const toAdd = found.filter((match) => !match.applied);
  const alreadyOn = found.filter((match) => match.applied);
  const rememberedMatches = found.filter((match) => match.remembered);
  const choices = matches.filter((match): match is Extract<PastedTagMatch, { status: "choose" }> => match.status === "choose");
  const missing = matches.filter((match) => match.status === "missing").map((match) => match.term);
  const creatable = missing.filter((term) => getQuickTagNameError(term) === null);

  const pickedIds = [
    ...toAdd.filter((match) => !leftOut.has(match.tag.id)).map((match) => match.tag.id),
    ...choices.flatMap((match) => (chosen[match.term] ? [chosen[match.term]] : [])),
  ].filter((tagId, index, all) => all.indexOf(tagId) === index && !isTagApplied(tagId));
  const creating = Boolean(onCreateTags) && createMissing && creatable.length > 0 && folderId !== "";
  const total = pickedIds.length + (creating ? creatable.length : 0);

  const toggleLeftOut = (tagId: string) =>
    setLeftOut((previous) => {
      const next = new Set(previous);
      if (next.has(tagId)) next.delete(tagId);
      else next.add(tagId);
      return next;
    });

  const add = async () => {
    if (!total || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = creating && onCreateTags ? await onCreateTags(creatable, folderId) : [];
      onAddTags([...pickedIds, ...created]);
      const remember = choices.flatMap(({ term }) => (chosen[term] ? [{ term, tagId: chosen[term] }] : []));
      if (remember.length && onSavePastedTerms) {
        // The tags are added either way; a choice that isn't saved is simply asked again next time.
        void onSavePastedTerms({ remember }).catch((cause) => console.warn("Tagify: couldn't remember pasted tag choices", cause));
      }
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Tagify couldn't add these tags. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const forget = async (term: string) => {
    if (!onSavePastedTerms) return;
    const key = sameTagNameKey(term);
    setForgotten((previous) => new Set(previous).add(key));
    setError(null);
    try {
      await onSavePastedTerms({ forget: [term] });
    } catch {
      setForgotten((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      setError(`Tagify couldn't forget your choice for “${term}”. Please try again.`);
    }
  };

  if (submitRef) submitRef.current = () => void add();

  return (
    <section className={styles.pastePanel} aria-label="Pasted tags">
      <div className={styles.pasteSummary}>
        <span className={styles.pasteTitle}>Pasted list</span>
        <span>
          {[
            `${plural(toAdd.length, "tag")} to add`,
            alreadyOn.length ? `${alreadyOn.length} already on this ${targetLabel}` : "",
            choices.length ? `${choices.length} to choose` : "",
            missing.length ? `${missing.length} not in your tags` : "",
          ].filter(Boolean).join(" · ")}
        </span>
      </div>

      {toAdd.length > 0 && (
        <div className={styles.pasteGroup}>
          <h4 className={styles.pasteGroupTitle}>Will add</h4>
          <p className={styles.pasteHint}>Click a tag to leave it out.</p>
          <div className={styles.tagGrid}>
            {toAdd.map(({ term, tag }) => {
              const included = !leftOut.has(tag.id);
              return (
                <button
                  key={term}
                  type="button"
                  className={`${styles.tagButton} ${included ? styles.tagApplied : ""}`}
                  aria-pressed={included}
                  title={`${tag.name} (${tag.path})`}
                  onClick={() => toggleLeftOut(tag.id)}
                >
                  <span className={styles.tagButtonLabel}>{tag.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {choices.map(({ term, options, near }, index) => (
        <div key={term} className={styles.pasteGroup}>
          <h4 className={styles.pasteGroupTitle}>
            {near ? `No tag called “${term}”. Did you mean:` : `Which “${term}”?`}
          </h4>
          {index === 0 && onSavePastedTerms && (
            <p className={styles.pasteHint}>Tagify remembers what you choose for your next paste.</p>
          )}
          <div className={styles.tagGrid}>
            {options.map((option) => {
              const selected = chosen[term] === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={`${styles.tagButton} ${selected ? styles.tagApplied : ""}`}
                  aria-pressed={selected}
                  title={`${option.name} (${option.path})`}
                  onClick={() =>
                    setChosen((previous) => {
                      const next = { ...previous };
                      if (selected) delete next[term];
                      else next[term] = option.id;
                      return next;
                    })
                  }
                >
                  <span className={styles.tagButtonLabel}>
                    {option.name}
                    <span className={styles.pastePath}> · {option.path}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      {alreadyOn.length > 0 && (
        <div className={styles.pasteGroup}>
          <h4 className={styles.pasteGroupTitle}>Already on this {targetLabel}</h4>
          <p className={styles.pasteList}>{alreadyOn.map((match) => match.tag.name).join(", ")}</p>
        </div>
      )}

      {rememberedMatches.length > 0 && (
        <div className={styles.pasteGroup}>
          <h4 className={styles.pasteGroupTitle}>Matched from your earlier choices</h4>
          <ul className={styles.pasteRemembered}>
            {rememberedMatches.map(({ term, tag }) => (
              <li key={term}>
                “{term}” → {tag.name}
                {onSavePastedTerms && (
                  <button
                    type="button"
                    className={styles.pasteForget}
                    aria-label={`Forget “${term}” → ${tag.name}`}
                    onClick={() => void forget(term)}
                  >
                    Forget
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {missing.length > 0 && (
        <div className={styles.pasteGroup}>
          <h4 className={styles.pasteGroupTitle}>Not in your tags</h4>
          <p className={styles.pasteList}>{missing.join(", ")}</p>
          {onCreateTags && creatable.length > 0 && folders.length > 0 && (
            <div className={styles.pasteCreate}>
              <label className={styles.pasteCheckbox}>
                <input
                  type="checkbox"
                  checked={createMissing}
                  onChange={(event) => setCreateMissing(event.target.checked)}
                />
                {creatable.length === 1 ? "Create it in" : `Create these ${creatable.length} in`}
              </label>
              <select
                aria-label="Folder for new tags"
                className={styles.sortSelect}
                value={folderId}
                onChange={(event) => {
                  setStoredFolderId(event.target.value);
                  setCreateMissing(true);
                }}
              >
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>{folder.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {error && <p className={styles.pasteError} role="alert">{error}</p>}

      <div className={styles.pasteActions}>
        <button type="button" className={styles.pasteAddButton} disabled={!total || busy} onClick={() => void add()}>
          {total ? `Add ${plural(total, "tag")}` : "Nothing to add"}
        </button>
        <button type="button" className={styles.manageButton} onClick={onDone}>
          Cancel
        </button>
      </div>
    </section>
  );
};

export default PastedTagsPanel;
