// What is actually saved in a Tagify profile, read straight from IndexedDB and localStorage.
// Deliberately shares no code with Tagify's export, import or storage services, so it can judge them.

/** Runs in a page on the profile's origin that doesn't load Tagify. */
async function readSavedData() {
  const databases = (await indexedDB.databases()).filter(({ name }) => /tagify/i.test(name));
  const stores = {};
  for (const { name } of databases) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const names = [...db.objectStoreNames];
    if (names.length) {
      const tx = db.transaction(names, "readonly");
      stores[name] = Object.fromEntries(await Promise.all(names.map(async (store) => [store, await new Promise((resolve, reject) => {
        const request = tx.objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })])));
    }
    db.close();
  }
  return JSON.stringify({ stores, localStorage: { ...localStorage } });
}

const byKey = (records, key) => Object.fromEntries((records ?? []).map((record) => [record[key], record]));

/** Most recently changed first, ties by address: what "Last Updated" has to go on. */
export const lastUpdatedOrder = (records) => Object.entries(records)
  .sort(([a, left], [b, right]) => (right.dateModified ?? 0) - (left.dateModified ?? 0) || (a < b ? -1 : a > b ? 1 : 0))
  .map(([uri]) => uri);

// The settings a backup promises to carry. Written out here on purpose, not imported from Tagify.
const BACKED_UP_SETTINGS = new Set(["extensionSettings", "keyboardShortcutSettings", "tagCombinations", "automaticTagRules", "toTagList", "toTagEnabled",
  "autoFileBackupFrequency", "trackListSortBy", "trackListSortOrder", "playlistListSortBy", "playlistListSortOrder", "albumListSortBy", "albumListSortOrder",
  "artistListSortBy", "artistListSortOrder", "tagSelectorSortMode", "colorThemeSortMode", "tagFilterEditorMode", "advancedFilters", "basicTagFilterOperator",
  "showDefaultColorPalette", "playlistSettings", "filterState:tracks", "filterState:albums", "filterState:playlists", "filterState:artists"].map((key) => `tagify:${key}`));

export async function readInventory(page) {
  const { stores, localStorage: settings } = JSON.parse(await page.evaluate(readSavedData));
  const names = Object.keys(stores);
  if (names.length > 1) throw new Error(`Expected one Tagify database, found ${names.length}`);
  const raw = stores[names[0]] ?? {};
  const taxonomy = (raw.categories ?? []).find((record) => record.id === "taxonomy")?.data ?? null;
  return {
    raw, settings,
    songs: byKey(raw.tracks, "uri"), playlists: byKey(raw.playlists, "uri"), artists: byKey(raw.artists, "uri"),
    smartPlaylists: byKey(raw.smartPlaylists, "id"), taxonomy,
    notes: byKey(raw[Object.keys(raw).find((name) => /note/i.test(name) && raw[name][0]?.uri)] ?? [], "uri"),
  };
}

const same = (left, right) => {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || !left || !right || Array.isArray(left) !== Array.isArray(right)) return false;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => same(left[key], right[key]));
};
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** Follows nested objects down to the values that differ. */
function* changes(path, before, after) {
  if (same(before, after)) return;
  if (!isObject(before) || !isObject(after)) { yield `${path}: ${show(before)} -> ${show(after)}`; return; }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) yield* changes(`${path}.${key}`, before[key], after[key]);
}
const show = (value) => { const text = JSON.stringify(value) ?? "missing"; return text.length > 70 ? `${text.slice(0, 67)}…` : text; };

function diffRecords(section, before, after, { ignoreFields = [] } = {}) {
  const lines = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!(id in after)) { lines.push(`${section} ${id}: missing`); continue; }
    if (!(id in before)) { lines.push(`${section} ${id}: added`); continue; }
    for (const field of new Set([...Object.keys(before[id]), ...Object.keys(after[id])])) {
      if (ignoreFields.includes(field) || same(before[id][field], after[id][field])) continue;
      lines.push(...changes(`${section} ${id} ${field}`, before[id][field], after[id][field]));
    }
  }
  return lines;
}

/** One readable line per difference; empty when `after` holds everything `before` does. */
export function diffInventories(before, after, { settings = true, smartPlaylistIgnore = [] } = {}) {
  const lines = [
    ...diffRecords("song", before.songs, after.songs),
    ...diffRecords("playlist", before.playlists, after.playlists),
    ...diffRecords("artist", before.artists, after.artists),
    ...diffRecords("smart playlist", before.smartPlaylists, after.smartPlaylists, { ignoreFields: smartPlaylistIgnore }),
    ...diffRecords("tag list", { all: before.taxonomy ?? {} }, { all: after.taxonomy ?? {} }),
    // Sync bookkeeping on a note belongs to the device, not to the person.
    ...diffRecords("note", textOf(before.notes), textOf(after.notes)),
  ];
  for (const section of ["songs", "playlists", "artists"]) {
    if (!same(lastUpdatedOrder(before[section]), lastUpdatedOrder(after[section]))) lines.push(`${section}: Last Updated order changed`);
  }
  if (settings) lines.push(...diffRecords("setting", settingsOf(before), settingsOf(after)));
  return lines;
}
const textOf = (notes) => Object.fromEntries(Object.entries(notes).filter(([, note]) => note.text || note.conflict)
  .map(([uri, note]) => [uri, { text: note.text, conflict: note.conflict?.text }]));
const settingsOf = ({ settings }) => Object.fromEntries(Object.entries(settings).filter(([key]) => BACKED_UP_SETTINGS.has(key)).map(([key, value]) => [key, { value: parsed(value) }]));
const parsed = (value) => { try { return JSON.parse(value); } catch { return value; } };

/** Songs, playlists or artists whose tag isn't in the tag list. */
export function orphanReferences(inventory) {
  const tags = new Set(Object.keys(inventory.taxonomy?.tagsById ?? {}));
  return ["songs", "playlists", "artists"].flatMap((section) => Object.entries(inventory[section])
    .flatMap(([uri, record]) => (record.tagIds ?? []).filter((id) => !tags.has(id)).map((id) => `${uri} ${id}`)));
}
export const counts = (inventory) => Object.fromEntries([...["songs", "playlists", "artists", "smartPlaylists"].map((key) => [key, Object.keys(inventory[key]).length]),
  ["tags", Object.keys(inventory.taxonomy?.tagsById ?? {}).length], ["notes", Object.keys(textOf(inventory.notes)).length]]);
