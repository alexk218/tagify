import type { ImportChanges, ImportDetails, NoteContent, RecordChange } from "@/types/importPlan.types";
import type { TagDataStructure, TagTaxonomy } from "@/types/tagData";
import { importChangesNothing, isRecord, sameCommunityRecords, sameImportValue, sameNote, sameSmartPlaylists } from "@/utils/tagData.importCompare";
import { extractTagDataFromBackup, findDamagedBackupDetails, isNewerTagData, NEWER_BACKUP_MESSAGE } from "./tagData.backup";

/**
 * Import guardrails: check a backup file before importing it, and work out exactly what it
 * would change so the person can confirm it and Tagify writes only the differences.
 */

// Moved to src/utils/tagData.importCompare.ts, so shared code can use them without importing a feature.
export { importChangesNothing, sameCommunityRecords, sameImportValue, sameNote, sameSmartPlaylists };
// Moved to src/types/importPlan.types.ts, so shared code can use them without importing a feature.
export type { CommunityRecords, ImportChanges, ImportDetails, ImportUndoPoint, NoteContent, RecordChange } from "@/types/importPlan.types";

export interface ImportSummary {
  tagsRenamed: number;
  tagsAdded: number;
  tagsRemoved: number;
  groupsAdded: number;
  groupsRemoved: number;
  groupsRenamed: number;
  /** Other changes to the tag list: moved tags or groups, colors, order. */
  otherTagListChanges: boolean;
  songsAdded: number;
  songsRemoved: number;
  songsGainingTags: number;
  songsLosingTags: number;
  /** Songs whose rating, energy, BPM, key or details change but not their tags. */
  songsOtherChanges: number;
  songsUnchanged: number;
  playlistsChanged: number;
  artistsChanged: number;
  smartPlaylistsChanged: number;
  notesAdded?: number;
  notesChanged?: number;
  notesRemoved?: number;
  settingsChanged?: boolean;
  communityChanged?: boolean;
  /** Many tags or songs would lose data: the preview asks more firmly. */
  strongWarning: boolean;
}

export interface ImportPlan extends ImportChanges {
  summary: ImportSummary;
}

export interface ImportFileCheck {
  /** Reasons the file can't be imported. Empty when it can. */
  problems: string[];
  /** Things worth knowing that don't stop the import. */
  notes: string[];
}

export const IMPORT_LIMITS = { songs: 200_000, tags: 20_000, tagNameLength: 200, shownProblems: 8 } as const;

/** Strong-warning thresholds; see `planImport`. */
export const STRONG_WARNING = { tagsRemoved: 10, notesRemoved: 10, songsLosingData: 50, taggedShare: 0.2, minTaggedSongs: 20 } as const;

const CURRENT_KEYS = new Set(["schemaVersion", "taxonomy", "tracks", "playlists", "artists", "smartPlaylists"]);
const LEGACY_KEYS = new Set(["categories", "tracks", "playlists", "artists", "smartPlaylists", "version", "schemaVersion"]);

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Collects one line per kind of problem with how many places it occurs, so long lists stay short. */
class Findings {
  private readonly counts = new Map<string, { count: number; noun: string }>();

  add(message: string, noun = "") {
    const entry = this.counts.get(message);
    if (entry) entry.count++;
    else this.counts.set(message, { count: 1, noun });
  }

  get size() { return this.counts.size; }

  lines(): string[] {
    const lines = [...this.counts].map(([message, { count, noun }]) =>
      noun && count > 1 ? `${message} (${plural(count, noun)})` : message);
    if (lines.length <= IMPORT_LIMITS.shownProblems) return lines;
    const hidden = lines.length - IMPORT_LIMITS.shownProblems;
    return [...lines.slice(0, IMPORT_LIMITS.shownProblems), `And ${plural(hidden, "more problem")}.`];
  }
}

const NOT_A_BACKUP = "This file isn't a Tagify backup. Choose a file you exported from Tagify.";

/**
 * Checks a backup file before anything is imported. Problems are written for the person who
 * chose the file; any problem stops the import with nothing changed.
 */
export function checkImportFile(file: unknown): ImportFileCheck {
  let data: unknown;
  try {
    data = extractTagDataFromBackup(file);
  } catch {
    return { problems: [NEWER_BACKUP_MESSAGE], notes: [] };
  }
  if (isNewerTagData(data)) return { problems: [NEWER_BACKUP_MESSAGE], notes: [] };
  if (!isRecord(data) || !isRecord(data.tracks)) return { problems: [NOT_A_BACKUP], notes: [] };

  const problems = new Findings();
  const notes = new Findings();
  const legacy = !("taxonomy" in data) && Array.isArray(data.categories);
  if (!legacy && !isRecord(data.taxonomy)) return { problems: [NOT_A_BACKUP], notes: [] };

  const unknownSections = Object.keys(data).filter((key) => !(legacy ? LEGACY_KEYS : CURRENT_KEYS).has(key));
  if (unknownSections.length) {
    problems.add("The file has parts Tagify doesn't recognize. It may have been changed outside Tagify.");
  }

  const tagIds = legacy ? null : checkTagList(data.taxonomy as Record<string, unknown>, problems);

  const songs = Object.entries(data.tracks);
  if (songs.length > IMPORT_LIMITS.songs) {
    problems.add(`The file lists more than ${IMPORT_LIMITS.songs.toLocaleString()} songs, which is more than Tagify can import at once.`);
  }
  checkRecords(songs, "song", tagIds, problems, notes);
  for (const [section, noun] of [["playlists", "playlist"], ["artists", "artist"]] as const) {
    const records = data[section];
    if (records === undefined) continue;
    if (!isRecord(records)) problems.add(`The file's ${noun} list is damaged.`);
    else checkRecords(Object.entries(records), noun, tagIds, problems, notes);
  }
  if (data.smartPlaylists !== undefined && !Array.isArray(data.smartPlaylists)) {
    problems.add("The file's Smart Playlists are damaged.");
  }
  for (const problem of findDamagedBackupDetails(file)) problems.add(problem);

  return { problems: problems.lines(), notes: problems.size ? [] : notes.lines() };
}

/** Returns the tag IDs the file defines. */
function checkTagList(taxonomy: Record<string, unknown>, problems: Findings): Set<string> {
  const tags = isRecord(taxonomy.tagsById) ? taxonomy.tagsById : null;
  const categories = isRecord(taxonomy.categoriesById) ? taxonomy.categoriesById : null;
  if (!tags || !categories || !Array.isArray(taxonomy.categoryOrder)) {
    problems.add("The file's tag list is damaged.");
    return new Set();
  }
  const folders: Record<string, unknown> = {
    ...(isRecord(taxonomy.subcategoriesById) ? taxonomy.subcategoriesById : {}),
    ...(isRecord(taxonomy.foldersById) ? taxonomy.foldersById : {}),
  };
  const tagEntries = Object.entries(tags);
  if (tagEntries.length > IMPORT_LIMITS.tags) {
    problems.add(`The file lists more than ${IMPORT_LIMITS.tags.toLocaleString()} tags, which is more than Tagify can import at once.`);
  }

  const sameId = (key: string, value: unknown): value is Record<string, unknown> => isRecord(value) && value.id === key;
  for (const [key, category] of Object.entries(categories)) {
    if (!sameId(key, category)) problems.add("Some tag categories are listed under the wrong ID.", "category");
    else if (typeof category.name !== "string") problems.add("Some tag categories have no name.", "category");
  }
  const isParent = (id: unknown) => typeof id === "string" && (id in folders || id in categories);
  for (const [key, folder] of Object.entries(folders)) {
    if (!sameId(key, folder)) { problems.add("Some tag groups are listed under the wrong ID.", "group"); continue; }
    if (typeof folder.name !== "string") problems.add("Some tag groups have no name.", "group");
    if (folder.tagIds !== undefined && !Array.isArray(folder.tagIds)) problems.add("Some tag groups are damaged.", "group");
    const parent = folder.parentId ?? folder.categoryId;
    if (parent !== undefined && !isParent(parent)) problems.add("Some tag groups belong to a category that isn't in the file.", "group");
  }
  for (const [key, tag] of tagEntries) {
    if (!sameId(key, tag)) { problems.add("Some tags are listed under the wrong ID.", "tag"); continue; }
    if (key in folders || key in categories) problems.add("Some tags use the same ID as a tag group.", "tag");
    const name = typeof tag.name === "string" ? tag.name.trim() : "";
    if (!name) problems.add("Some tags have no name.", "tag");
    else if (name.length > IMPORT_LIMITS.tagNameLength) problems.add(`Some tag names are longer than ${IMPORT_LIMITS.tagNameLength} characters.`, "tag");
    if (!isParent(tag.parentId ?? tag.subcategoryId)) problems.add("Some tags belong to a group that isn't in the file.", "tag");
  }
  return new Set(tagEntries.map(([key]) => key));
}

function checkRecords(
  records: Array<[string, unknown]>,
  noun: "song" | "playlist" | "artist",
  tagIds: Set<string> | null,
  problems: Findings,
  notes: Findings,
) {
  const many = `${noun}s`;
  for (const [uri, record] of records) {
    if (!uri.startsWith("spotify:")) { problems.add(`Some ${many} aren't Spotify links.`, noun); continue; }
    if (!isRecord(record)) { problems.add(`Some ${many} are damaged.`, noun); continue; }
    if (record.rating !== undefined && !(typeof record.rating === "number" && record.rating >= 0 && record.rating <= 5)) {
      problems.add(`Some ${many} have a rating outside 0 to 5 stars.`, noun);
    }
    if (record.energy !== undefined && !(typeof record.energy === "number" && record.energy >= 0 && record.energy <= 10)) {
      problems.add(`Some ${many} have an energy level outside 0 to 10.`, noun);
    }
    if (noun === "song" && record.bpm !== undefined && record.bpm !== null && !(typeof record.bpm === "number" && record.bpm >= 0)) {
      problems.add("Some songs have a BPM that isn't a number.", noun);
    }
    if (record.tagIds === undefined) continue;
    if (!Array.isArray(record.tagIds) || record.tagIds.some((id) => typeof id !== "string")) {
      problems.add(`Some ${many} have a damaged tag list.`, noun);
    } else if (tagIds && record.tagIds.some((id) => !tagIds.has(id))) {
      // Older libraries can hold these; they never stopped an import before.
      notes.add(`Some ${many} have a tag that isn't in the file's tag list. Those tags won't show on them.`, noun);
    }
  }
}

type Annotated = { tagIds: string[]; dateCreated?: number; dateModified?: number };

/**
 * The record the import would save: the file's version, keeping the existing record's dates so
 * Last Updated sorting stays stable, and its tag order when the tags themselves are the same.
 */
function importedRecord<T extends Annotated>(current: T | undefined, incoming: T): T {
  if (!current) return incoming;
  const next = { ...incoming };
  if (current.dateCreated !== undefined) next.dateCreated = current.dateCreated;
  else delete next.dateCreated;
  if (current.dateModified !== undefined) next.dateModified = current.dateModified;
  else delete next.dateModified;
  const incomingTags = new Set(incoming.tagIds ?? []);
  if ((current.tagIds ?? []).length === incomingTags.size && (current.tagIds ?? []).every((id) => incomingTags.has(id))) {
    next.tagIds = current.tagIds;
  }
  return next;
}

function diffRecords<T extends Annotated>(current: Record<string, T>, incoming: Record<string, T>): Record<string, RecordChange<T>> {
  const changes: Record<string, RecordChange<T>> = {};
  for (const [uri, record] of Object.entries(incoming)) {
    const before = current[uri];
    const after = importedRecord(before, record);
    if (!before || !sameImportValue(before, after)) changes[uri] = { before: before ?? null, after };
  }
  for (const [uri, record] of Object.entries(current)) {
    if (!(uri in incoming)) changes[uri] = { before: record, after: null };
  }
  return changes;
}

const foldersOf = (taxonomy: TagTaxonomy) => ({ ...taxonomy.subcategoriesById, ...(taxonomy.foldersById ?? {}) });

function countRenames<T extends { name: string }>(before: Record<string, T>, after: Record<string, T>) {
  let added = 0, removed = 0, renamed = 0;
  for (const [id, item] of Object.entries(after)) {
    if (!before[id]) added++;
    else if (before[id].name !== item.name) renamed++;
  }
  for (const id of Object.keys(before)) if (!after[id]) removed++;
  return { added, removed, renamed };
}

/**
 * Everything importing `incoming` over `current` would change, record by record. Both must be
 * normalized libraries (`normalizeTagDataStructure`); records the file leaves unchanged are not
 * part of the plan, so they are never rewritten.
 */
export function planImport(current: TagDataStructure, incoming: TagDataStructure): ImportPlan {
  const tracks = diffRecords(current.tracks, incoming.tracks);
  const playlists = diffRecords(current.playlists, incoming.playlists);
  const artists = diffRecords(current.artists, incoming.artists);
  const taxonomy = sameImportValue(current.taxonomy, incoming.taxonomy) ? null : { before: current.taxonomy, after: incoming.taxonomy };

  const currentSmart = current.smartPlaylists ?? [];
  const incomingSmart = incoming.smartPlaylists ?? [];
  const currentSmartById = new Map(currentSmart.map((playlist) => [playlist.id, playlist]));
  const incomingSmartIds = new Set(incomingSmart.map((playlist) => playlist.id));
  const smartPlaylistsChanged = incomingSmart.filter((playlist) => {
    const existing = currentSmartById.get(playlist.id);
    return !existing || !sameSmartPlaylists([existing], [playlist]);
  }).length
    + currentSmart.filter((playlist) => !incomingSmartIds.has(playlist.id)).length;
  const smartPlaylists = sameSmartPlaylists(currentSmart, incomingSmart) ? null : { before: currentSmart, after: incomingSmart };

  const tagCounts = countRenames(current.taxonomy.tagsById, incoming.taxonomy.tagsById);
  const groupCounts = countRenames(
    { ...current.taxonomy.categoriesById, ...foldersOf(current.taxonomy) },
    { ...incoming.taxonomy.categoriesById, ...foldersOf(incoming.taxonomy) },
  );

  let songsAdded = 0, songsRemoved = 0, songsGainingTags = 0, songsLosingTags = 0, songsOtherChanges = 0;
  for (const { before, after } of Object.values(tracks)) {
    if (!before) { songsAdded++; continue; }
    if (!after) { songsRemoved++; continue; }
    const had = new Set(before.tagIds);
    const has = new Set(after.tagIds);
    const gains = after.tagIds.some((id) => !had.has(id));
    const loses = before.tagIds.some((id) => !has.has(id));
    if (gains) songsGainingTags++;
    if (loses) songsLosingTags++;
    if (!gains && !loses) songsOtherChanges++;
  }

  const taggedSongs = Object.values(current.tracks).filter((track) => track.tagIds.length > 0).length;
  const songsLosingData = songsLosingTags + songsRemoved;
  const strongWarning = tagCounts.removed >= STRONG_WARNING.tagsRemoved
    || songsLosingData >= STRONG_WARNING.songsLosingData
    || (taggedSongs >= STRONG_WARNING.minTaggedSongs && songsLosingData >= taggedSongs * STRONG_WARNING.taggedShare);

  const summary: ImportSummary = {
    tagsRenamed: tagCounts.renamed,
    tagsAdded: tagCounts.added,
    tagsRemoved: tagCounts.removed,
    groupsAdded: groupCounts.added,
    groupsRemoved: groupCounts.removed,
    groupsRenamed: groupCounts.renamed,
    otherTagListChanges: Boolean(taxonomy) && tagCounts.added + tagCounts.removed + tagCounts.renamed
      + groupCounts.added + groupCounts.removed + groupCounts.renamed === 0,
    songsAdded,
    songsRemoved,
    songsGainingTags,
    songsLosingTags,
    songsOtherChanges,
    songsUnchanged: Object.keys(current.tracks).length - songsRemoved - (Object.keys(tracks).length - songsAdded - songsRemoved),
    playlistsChanged: Object.keys(playlists).length,
    artistsChanged: Object.keys(artists).length,
    smartPlaylistsChanged,
    strongWarning,
  };
  return { tracks, playlists, artists, taxonomy, smartPlaylists, summary };
}

/** Changes that make the saved notes match the backup's; a note the backup lacks is removed. */
export function planNoteChanges(
  current: Record<string, NoteContent>,
  incoming: Record<string, { text: string; conflictText?: string }>,
): ImportDetails["notes"] {
  const present = (note: NoteContent | undefined) => (note && (note.text || note.conflict) ? note : null);
  const changes: ImportDetails["notes"] = {};
  for (const uri of new Set([...Object.keys(current), ...Object.keys(incoming)])) {
    const before = present(current[uri]);
    const note = incoming[uri];
    const after = present(note && {
      text: note.text,
      ...(note.conflictText === undefined ? {} : { conflict: { uri, text: note.conflictText, revision: 0, updatedAt: "" } }),
    });
    if (!sameNote(before, after)) changes[uri] = { before, after };
  }
  return changes;
}

/** Adds the notes, Community and settings changes to a library plan and its summary. */
export function withImportDetails(plan: ImportPlan, details: ImportDetails): ImportPlan {
  const notes = Object.values(details.notes);
  const notesRemoved = notes.filter((change) => !change.after).length;
  return {
    ...plan,
    details,
    summary: {
      ...plan.summary,
      notesAdded: notes.filter((change) => !change.before).length,
      notesChanged: notes.filter((change) => change.before && change.after).length,
      notesRemoved,
      settingsChanged: Object.keys(details.settings).length > 0,
      communityChanged: details.community !== null,
      strongWarning: plan.summary.strongWarning || notesRemoved >= STRONG_WARNING.notesRemoved,
    },
  };
}

/** One plain line per kind of change, in the order people care about. */
export function describeImportSummary(summary: ImportSummary): string[] {
  const lines: string[] = [];
  const push = (count: number, text: (n: string) => string, one: string, many?: string) => {
    if (count > 0) lines.push(text(plural(count, one, many)));
  };
  push(summary.tagsRenamed, (n) => `${n} renamed`, "tag");
  push(summary.tagsAdded, (n) => `${n} added`, "tag");
  push(summary.tagsRemoved, (n) => `${n} removed`, "tag");
  push(summary.groupsRenamed, (n) => `${n} renamed`, "tag group");
  push(summary.groupsAdded, (n) => `${n} added`, "tag group");
  push(summary.groupsRemoved, (n) => `${n} removed`, "tag group");
  if (summary.otherTagListChanges) lines.push("Tags moved, reordered or recolored");
  push(summary.songsGainingTags, (n) => `${n} gain a tag`, "song");
  push(summary.songsLosingTags, (n) => `${n} lose a tag`, "song");
  push(summary.songsOtherChanges, (n) => `${n} with other changes, like rating or energy`, "song");
  push(summary.songsAdded, (n) => `${n} added`, "song");
  push(summary.songsRemoved, (n) => `${n} removed from your library`, "song");
  push(summary.playlistsChanged, (n) => `${n} changed`, "playlist");
  push(summary.artistsChanged, (n) => `${n} changed`, "artist");
  push(summary.smartPlaylistsChanged, (n) => `${n} changed`, "Smart Playlist");
  push(summary.notesAdded ?? 0, (n) => `${n} added`, "private note");
  push(summary.notesChanged ?? 0, (n) => `${n} changed`, "private note");
  push(summary.notesRemoved ?? 0, (n) => `${n} removed`, "private note");
  if (summary.settingsChanged) lines.push("Your settings change to the ones in this backup");
  if (summary.communityChanged) lines.push("Your Community details change to the ones in this backup");
  return lines;
}
