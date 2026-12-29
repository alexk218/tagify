// The recovery drill: restores invented libraries through the real import button in throwaway browser
// profiles, breaks the restore on purpose, and judges the result with inventory.mjs.
//   node scripts/tests/backup-restore/drill.mjs [scenario ...]
import { readFileSync, statSync } from "node:fs";
import { startDrill } from "./harness.mjs";
import { diffInventories } from "./inventory.mjs";
import { CREATED, MODIFIED, NOTE, SONG, smallestBackup } from "./smallest.mjs";

const OTHER = "spotify:track:4dri11Song000000000002";
const PLAYLIST = "spotify:playlist:4dri11List000000000001";
const ARTIST = "spotify:artist:4dri11Artist0000000001";
const drill = await startDrill({ port: Number(process.env.DRILL_PORT ?? 4395) });
const results = [];
let scenario = "";
const oneLine = (value) => (typeof value === "string" ? value : JSON.stringify(value) ?? "").replace(/\s*\n+\s*/g, " | ").slice(0, 1500);
function check(name, ok, detail = "") {
  results.push({ scenario, name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${scenario}: ${name}${ok ? "" : `\n     ${oneLine(detail)}`}`);
}
const nothing = (lines) => lines.length === 0;

/** What the person has before the restore: another song, playlist and artist, their own note and settings. */
function workingBackup() {
  const backup = structuredClone(smallestBackup());
  const [song] = Object.values(backup.tagData.tracks);
  backup.tagData.tracks = { [OTHER]: { ...song, name: "Working Copy", rating: 2, dateCreated: CREATED + 5, dateModified: MODIFIED + 5 } };
  backup.tagData.playlists = { [PLAYLIST]: { rating: 3, energy: 0, tagIds: ["tag_drill"], dateCreated: CREATED, dateModified: MODIFIED, name: "Working List" } };
  backup.tagData.artists = { [ARTIST]: { rating: 5, energy: 0, tagIds: ["tag_drill"], dateCreated: CREATED, dateModified: MODIFIED, name: "The Invented Few" } };
  backup.privateNotes = { [OTHER]: { text: "Working note" } };
  backup.appState.preferences["tagify:extensionSettings"].enableTracklistEnhancer = true;
  return backup;
}
async function restored(name, backup) {
  const profile = await drill.profile(name);
  await profile.open();
  const seen = await profile.choose(drill.file(backup));
  if (!seen.dialog) throw new Error(`Setup import failed: ${seen.toast}`);
  await profile.confirm();
  await profile.page.waitForTimeout(500);
  // Leave with everything on disk, then come back once so Tagify's own upkeep has settled.
  await profile.restart(); await profile.open(); await profile.page.waitForTimeout(1500); await profile.closePage();
  return profile;
}
/** The import's own save: the only one that covers both the library and private notes. */
const IMPORT_SAVE = "history, metadata, playlists, private-notes";
/** Opened and closed twice, so Tagify's own upkeep (removing blank songs, adding details) is finished. */
const settled = async (profile) => { await reopened(profile); return reopened(profile); };
const reopened = async (profile) => { await profile.restart(); await profile.open(); await profile.page.waitForTimeout(1500); const now = await profile.inventory(); await profile.closePage(); return now; };

const scenarios = {
  /** One edited song, one tag, one note, one time: exported, restored, compared, restored again. */
  async smallest() {
    const source = await restored("source", smallestBackup());
    const before = await source.inventory();
    await source.open(); const file = await source.export(); await source.closePage();
    const target = await drill.profile("target");
    await target.open(); await target.choose(file); await target.confirm();
    const after = await reopened(target);
    check("everything comes back", nothing(diffInventories(before, after)), diffInventories(before, after));
    check("times are exact", after.songs[SONG]?.dateModified === MODIFIED && after.songs[SONG]?.dateCreated === CREATED, after.songs[SONG]);
    check("the note comes back", after.notes[SONG]?.text === NOTE, after.notes);
    await target.open();
    const again = await target.choose(file);
    check("restoring twice changes nothing", again.title === "Nothing to import", again.text ?? again.toast);
  },
  /** Stops at every save the restore makes. The library must be all old or all new, never a mix. */
  async interrupted() {
    const file = drill.file(smallestBackup());
    const complete = await (await restored("complete", smallestBackup())).inventory();
    for (let stopAt = 1; stopAt <= 40; stopAt++) {
      const target = await restored(`stop-${stopAt}`, workingBackup());
      const before = await target.inventory();
      await target.open(); await target.choose(file);
      const outcome = await target.confirm({ stopAt });
      if (!outcome.stopped) { check(`${stopAt - 1} boundaries covered`, stopAt > 1); await target.stop(); break; }
      const after = await reopened(target);
      const [old, fresh] = [diffInventories(before, after), diffInventories(complete, after)];
      check(`stopped after ${stopAt} (${outcome.stopped})`, nothing(old) || nothing(fresh), fresh.length < old.length ? fresh : old);
      await target.open();
      const again = await target.choose(file);
      if (again.title === "Import this backup?") await target.confirm();
      const retried = diffInventories(complete, await reopened(target));
      check(`stopped after ${stopAt}, then retried with the same file`, nothing(retried), [again.title ?? again.toast, ...retried]);
      await target.stop();
    }
  },
  /** A disk that fills up at every attempt to save. */
  async fullDisk() {
    const file = drill.file(smallestBackup());
    const complete = await (await restored("complete", smallestBackup())).inventory();
    for (let failAt = 1; failAt <= 40; failAt++) {
      const target = await restored(`full-${failAt}`, workingBackup());
      const before = await target.inventory();
      await target.open(); await target.choose(file);
      const outcome = await target.confirm({ failAt });
      if (!outcome.failed) { check(`${failAt - 1} attempts covered`, failAt > 1); await target.stop(); break; }
      const after = await reopened(target);
      const [old, fresh] = [diffInventories(before, after), diffInventories(complete, after)];
      check(`full at ${failAt} (${outcome.failed})`, nothing(old) || nothing(fresh), fresh.length < old.length ? fresh : old);
      check(`full at ${failAt}: says so only when nothing was restored`, /Backup imported/.test(outcome.text) ? nothing(fresh) : nothing(old), outcome.text);
      await target.open();
      const again = await target.choose(file);
      if (again.title === "Import this backup?") await target.confirm();
      const retried = diffInventories(complete, await reopened(target));
      check(`full at ${failAt}, then retried once there is room`, nothing(retried), [again.title ?? again.toast, ...retried]);
      await target.stop();
    }
  },
  /** Someone edits a song while the preview is open. Their edit must survive until they import again. */
  async conflict() {
    const file = drill.file(smallestBackup());
    const complete = await (await restored("complete", smallestBackup())).inventory();
    const target = await restored("conflict", workingBackup());
    await target.open(); await target.choose(file);
    await target.edit((tx, uri) => {
      const store = tx.objectStore("tracks"); const get = store.get(uri);
      get.onsuccess = () => store.put({ ...get.result, rating: 1, dateModified: get.result.dateModified + 1 });
    }, OTHER);
    const edited = await target.inventory();
    check("the edit is in place", edited.songs[OTHER].rating === 1, edited.songs[OTHER]);
    const outcome = await target.confirm();
    check("the import stops and says to import the file again", /Import the file again/.test(outcome.text), outcome.text);
    check("nothing else was changed", nothing(diffInventories(edited, await target.inventory())), diffInventories(edited, await target.inventory()));
    await target.page.getByRole("button", { name: "Cancel" }).click();
    const again = await target.choose(file);
    check("the same file can be imported again", again.title === "Import this backup?", again.title ?? again.toast);
    await target.confirm();
    const lines = diffInventories(complete, await reopened(target));
    check("the second import is complete", nothing(lines), lines);
  },
  /** Closing the preview changes nothing. */
  async cancelled() {
    const target = await restored("cancelled", workingBackup());
    const before = await target.inventory();
    await target.open(); await target.choose(drill.file(smallestBackup()));
    await target.page.getByRole("button", { name: "Cancel" }).click();
    const lines = diffInventories(before, await reopened(target));
    check("nothing changed", nothing(lines), lines);
  },
  /** Records without dates or optional fields settle: importing the same file again finds nothing to do. */
  async undated() {
    const backup = smallestBackup();
    const song = Object.values(backup.tagData.tracks)[0];
    backup.tagData.tracks[OTHER] = { rating: 3, energy: 0, bpm: null, tags: [], tagIds: song.tagIds };
    backup.tagData.playlists = { [PLAYLIST]: { rating: 3, energy: 0, tagIds: song.tagIds } };
    backup.tagData.artists = { [ARTIST]: { rating: 4, energy: 0, tagIds: song.tagIds } };
    backup.tagData.smartPlaylists = [{ id: "smart-drill", playlistId: "", playlistName: "Drill Smart List", isActive: false, criteria: {} }];
    const target = await drill.profile("undated");
    await target.open(); const file = drill.file(backup);
    await target.choose(file); await target.confirm();
    const before = await reopened(target);
    await target.open(); const again = await target.choose(file);
    // Tagify looks up missing names and song details itself, so those may differ. Dates must not.
    check("the Smart Playlist isn't listed as changed", Boolean(again.title) && !/Smart Playlist/.test(again.text), again.text ?? again.toast);
    if (again.title === "Import this backup?") await target.confirm();
    const dates = ({ songs, playlists, artists, smartPlaylists }) => Object.entries({ songs, playlists, artists, smartPlaylists })
      .flatMap(([kind, records]) => Object.entries(records).map(([id, r]) => `${kind} ${id} ${r.dateCreated ?? r.createdAt} ${r.dateModified ?? r.updatedAt}`)).join("\n");
    const [first, second] = [dates(before), dates(await reopened(target))];
    check("dates stay as they were", first === second, [first, second]);
  },
  /** The browser is killed as soon as Tagify says the backup is imported. */
  async killed() {
    const complete = await (await restored("complete", smallestBackup())).inventory();
    const target = await restored("killed", workingBackup());
    await target.open(); await target.choose(drill.file(smallestBackup()));
    const outcome = await target.confirm();
    check("Tagify said the backup was imported", /Backup imported/.test(outcome.text), outcome.text);
    await target.kill();
    const lines = diffInventories(complete, await reopened(target));
    check("everything it promised is still there", nothing(lines), lines);
  },
  /**
   * A generated library (DRILL_SONGS, 10,000 unless set) with awkward records added, restored over a
   * different one: killed halfway through the import's save and again just after it, retried, and compared field by field.
   */
  async large() {
    const songs = Number(process.env.DRILL_SONGS ?? 10_000);
    const source = await drill.profile("large-source", { songs });
    const made = await source.seed();
    await settled(source); await source.open();
    const path = await source.export(); await source.stop();
    const backup = JSON.parse(readFileSync(path, "utf8"));
    backup.privateNotes ??= {};
    const { tracks, artists, playlists } = backup.tagData;
    const model = Object.values(tracks).find((track) => track.tagIds?.length);
    const awkward = {
      sameNameA: { ...model, name: "Same Name", dateModified: MODIFIED }, sameNameB: { ...model, name: "Same Name", dateModified: MODIFIED },
      unicode: { ...model, name: "Ночь 夜 🌙 e\u0301 \u200fשיר", dateModified: MODIFIED },
      bare: { rating: 3, energy: 0, bpm: null, tags: [], tagIds: [] },
      orphanTag: { ...model, name: "Points at a tag that's gone", tagIds: [...model.tagIds, "tag_gone"], dateModified: MODIFIED },
    };
    const uris = Object.fromEntries(Object.keys(awkward).map((key, i) => [key, `spotify:track:4dri11Awkward000000000${i}`]));
    for (const [key, uri] of Object.entries(uris)) tracks[uri] = awkward[key];
    artists["spotify:artist:4dri11Orphan0000000001"] = { rating: 5, energy: 0, tagIds: model.tagIds, dateCreated: CREATED, dateModified: MODIFIED, name: "Artist without songs" };
    backup.privateNotes[uris.unicode] = { text: "Drill note 夜 🌙\nsecond line" };
    backup.privateNotes["spotify:track:4dri11NoteOnly00000001"] = { text: "Drill note on a song that isn't tagged" };
    const file = drill.file(backup);
    console.log(`     ${JSON.stringify(made).slice(0, 300)}; file ${(statSync(file).size / 1048576).toFixed(1)} MB`);

    const differences = (after) => {
      const wrong = [];
      const compare = (kind, expected, actual, fields) => {
        if (Object.keys(expected).length !== Object.keys(actual).length) wrong.push(`${kind}: ${Object.keys(expected).length} in the file, ${Object.keys(actual).length} saved`);
        for (const [uri, record] of Object.entries(expected)) for (const field of fields) {
          const [want, got] = [record[field], actual[uri]?.[field]].map((value) => JSON.stringify(value ?? null));
          if (want !== got) wrong.push(`${kind} ${uri} ${field}: ${want} -> ${got}`);
        }
      };
      const fields = ["name", "rating", "energy", "tagIds", "dateCreated", "dateModified"];
      compare("song", tracks, after.songs, [...fields, "bpm"]); compare("artist", artists, after.artists, fields); compare("playlist", playlists, after.playlists, fields);
      return wrong;
    };
    let target = await drill.profile("large-target", { songs, seed: 2 });
    await target.seed();
    const before = await settled(target);
    await target.open();
    const preview = await target.measure(() => target.choose(file));
    console.log(`     preview ${JSON.stringify(preview.cost)}`);
    check("the preview opens", preview.result.title === "Import this backup?", preview.result.text ?? preview.result.toast);
    const halfway = await target.confirm({ stopInside: { save: IMPORT_SAVE, writes: Math.ceil(songs / 2) } });
    await target.kill();
    // On a big library Tagify's own Smart Playlist check is still running when the import starts, and notes when it looked.
    const upkeep = /^smart playlist \S+ (lastSyncAt|smartPlaylistTrackUris|criteria\.camelotM(in|ax)Filter: missing -> null)/;
    const untouched = diffInventories(before, await target.inventory()).filter((line) => !upkeep.test(line));
    check("killed halfway through the save: the library is as it was", Boolean(halfway.stopped) && nothing(untouched), [halfway.stopped, ...untouched]);
    await target.open(); await target.choose(file);
    const saved = await target.confirm({ stopAt: IMPORT_SAVE });
    await target.kill();
    const matches = differences(await target.inventory());
    check("killed just after the save: the whole backup is there", Boolean(saved.stopped) && nothing(matches), [saved.stopped, ...matches]);
    // Back to the first library, so the timed restore has everything to do.
    await target.stop();
    target = await drill.profile("large-target", { songs, seed: 2 });
    await target.seed(); await settled(target); await target.open(); await target.choose(file);
    const restore = await target.measure(() => target.confirm());
    console.log(`     restore ${JSON.stringify(restore.cost)}`);
    check("Tagify says it's imported", /Backup imported/.test(restore.result.text), restore.result.text);
    // Compared before Tagify's upkeep adds song details, and against the file rather than Tagify's reading of it.
    await target.closePage();
    const after = await target.inventory();
    const wrong = differences(after);
    check("every song, artist and playlist matches the file", nothing(wrong), wrong);
    const order = (records) => Object.entries(records).sort(([a, x], [b, y]) => (y.dateModified ?? 0) - (x.dateModified ?? 0) || (a < b ? -1 : 1)).map(([uri]) => uri).join();
    check("Last Updated order matches the file", order(tracks) === order(after.songs));
    const text = (notes) => JSON.stringify(Object.entries(notes).map(([uri, note]) => [uri, note.text ?? note]).filter(([, value]) => value).sort());
    check("every private note matches the file", text(backup.privateNotes) === text(after.notes), [text(backup.privateNotes).length, text(after.notes).length]);
    const again = await (await target.open(), target.choose(file));
    check("importing it again is offered nothing but Tagify's own upkeep", !/note|removed/.test(again.text ?? "removed"), again.text ?? again.toast);
    const undo = await target.page.getByRole("button", { name: /^(Cancel|Close)$/ }).click().then(() => true);
    check("the preview closes", undo);
  },
  /** Files that must be refused before anything is saved. */
  async refused() {
    const target = await restored("refused", workingBackup());
    const before = await target.inventory();
    const text = JSON.stringify(smallestBackup());
    const but = (change) => { const backup = structuredClone(smallestBackup()); change(backup); return JSON.stringify(backup); };
    const files = {
      "cut off": text.slice(0, text.length / 2), empty: "", "not a backup": "{}", list: "[]", "null": "null",
      "newer envelope": but((b) => { b.envelopeVersion = 3; }),
      "newer library": but((b) => { b.tagData.schemaVersion = 999; }),
      "damaged notes": but((b) => { b.privateNotes = { [SONG]: { text: 7 } }; }),
      "notes as a list": but((b) => { b.privateNotes = [1]; }),
      "damaged settings": but((b) => { b.appState = "broken"; }),
      "damaged preferences": but((b) => { b.appState.preferences = [3]; }),
      "damaged Community details": but((b) => { b.community.installations = [null]; }),
      "songs as a list": but((b) => { b.tagData.tracks = []; }),
      "damaged song": but((b) => { b.tagData.tracks[SONG] = null; }),
    };
    for (const [name, contents] of Object.entries(files)) {
      await target.open();
      const seen = await target.choose(drill.file(contents));
      let said = seen.title ?? seen.toast;
      if (seen.title === "Import this backup?") said = `accepted, then: ${(await target.confirm()).text}`;
      await target.closePage();
      const lines = diffInventories(before, await target.inventory());
      check(`${name} is refused`, !said.startsWith("accepted") && nothing(lines), `${said} ${lines.join(" | ")}`);
      if (!nothing(lines)) { console.log("     (the library changed; later files start from there)"); Object.assign(before, await target.inventory()); }
    }
    await target.open();
    const broken = drill.file(text.slice(0, 50));
    await target.choose(broken);
    const again = await Promise.race([target.choose(broken).then(() => true), target.page.waitForTimeout(6000).then(() => false)]);
    check("the same file can be picked again after a failure", again);
  },
  async undo() {
    const target = await restored("undo", workingBackup());
    const before = await target.inventory();
    await target.open(); const preview = await target.choose(drill.file(smallestBackup()));
    check("the preview mentions notes", /note/i.test(preview.text), preview.text);
    check("the preview mentions settings", /setting/i.test(preview.text), preview.text);
    await target.confirm();
    const copy = await target.lastDownload();
    await target.page.getByRole("button", { name: "Undo import" }).click();
    await target.page.locator("#import-preview-title").waitFor({ state: "detached" });
    const undone = await reopened(target);
    check("Undo puts everything back", nothing(diffInventories(before, undone)), diffInventories(before, undone));
    await target.open(); await target.choose(drill.file(smallestBackup())); await target.confirm(); await target.restart();
    await target.open(); await target.choose(copy); await target.confirm();
    const rolledBack = await reopened(target);
    const lines = diffInventories(before, rolledBack);
    check("the copy in Downloads puts everything back after a restart", nothing(lines), lines);
  },
  /** Noticed only later: the box is closed and Tagify has restarted, looked up song details and seen an edit. */
  async undoLater() {
    const target = await restored("undoLater", workingBackup());
    const before = await target.inventory();
    const button = () => target.page.getByRole("button", { name: "Undo last import" });
    await target.open();
    await button().click(); await target.page.getByRole("button", { name: "Cancel" }).click();
    await target.choose(drill.file(smallestBackup())); await target.confirm();
    await target.page.getByRole("button", { name: "Done" }).click();
    const imported = await settled(target);
    check("the import is there after a restart", Boolean(imported.songs[SONG]) && !imported.songs[OTHER], Object.keys(imported.songs));
    // As the background lookup saves it: details only, no date.
    await target.edit((tx, uri) => {
      const songs = tx.objectStore("tracks");
      songs.get(uri).onsuccess = ({ target: { result } }) => songs.put({ ...result, albumName: "Looked-Up Album", durationMs: 201_000, backfillAttempts: 1 });
    }, SONG);
    await target.open(); await button().click();
    const box = target.page.getByRole("dialog", { name: "Undo your last import?" });
    check("it asks first, with the import's date", (await box.innerText()).includes(String(new Date().getFullYear())), await box.innerText());
    await box.getByRole("button", { name: "Undo import" }).click();
    await box.waitFor({ state: "detached" });
    const said = await target.page.locator("#notification").innerText();
    check("nothing is called the person's own edit", said.trim() === "Import undone", said);
    await button().waitFor({ state: "detached" });
    const undone = await reopened(target);
    const lines = diffInventories(before, undone);
    check("Undo last import puts everything back after a restart", nothing(lines), lines);
    await target.open(); await target.page.waitForTimeout(1500);
    check("the button is gone once the import is undone", !(await button().isVisible()));
    // An edit made after the import stays, and everything else goes back.
    await target.choose(drill.file(smallestBackup())); await target.confirm(); await target.closePage();
    await target.edit((tx, uri) => {
      const songs = tx.objectStore("tracks");
      songs.get(uri).onsuccess = ({ target: { result } }) => songs.put({ ...result, rating: 1, dateModified: result.dateModified + 1 });
    }, SONG);
    await target.open(); await button().click();
    await target.page.getByRole("button", { name: "Undo import" }).click();
    await target.page.locator("#undo-import-title").waitFor({ state: "detached" });
    const partly = await reopened(target);
    check("a song edited since the import keeps the edit", partly.songs[SONG]?.rating === 1 && partly.songs[SONG]?.dateModified === MODIFIED + 1, partly.songs[SONG]);
    check("the songs the import took away are back", Boolean(partly.songs[OTHER]), Object.keys(partly.songs));
  },
  /** Older files say nothing about some sections. Saying nothing must not clear them. */
  async olderFiles() {
    const bare = smallestBackup().tagData; delete bare.playlists; delete bare.artists; delete bare.smartPlaylists;
    const legacy = (tag) => ({ categories: [{ name: "Mood", id: "mood", subcategories: [{ name: "Night", id: "night", tags: [{ name: "Late drive", id: tag }] }] }],
      tracks: { [SONG]: { rating: 4, energy: 7, bpm: 121, tags: [{ categoryId: "mood", subcategoryId: "night", tagId: tag }], dateCreated: CREATED, dateModified: MODIFIED } } });
    // What each past version of Tagify wrote, from the code at that date.
    const march = { ...bare, schemaVersion: 2, taxonomy: {
      categoryOrder: ["cat_drill"],
      categoriesById: { cat_drill: { id: "cat_drill", name: "Mood", subcategoryIds: ["sub_drill"] } },
      subcategoriesById: { sub_drill: { id: "sub_drill", name: "Night", categoryId: "cat_drill", tagIds: ["tag_drill"] } },
      tagsById: { tag_drill: { id: "tag_drill", name: "Late drive", subcategoryId: "sub_drill" } } } };
    const { playlists, artists } = workingBackup().tagData;
    const june = { ...march, schemaVersion: 7, playlists, artists };
    const august = { format: "tagify-backup", envelopeVersion: 2, exportedAt: "2026-08-15T12:00:00.000Z", tagifyVersion: "3.0.0",
      tagData: { ...june, schemaVersion: 8 }, community: { publicationPolicy: null, ownerIdentityMapping: null, installations: [] } };
    for (const [name, file] of Object.entries({ "library only": bare, "first format": legacy("late-drive"), "first format, tag_ address": legacy("tag_drive"),
      "March 2026 file": march, "June 2026 file": june, "August 2026 file": august })) {
      const target = await restored(name, workingBackup());
      const before = await target.inventory();
      await target.open(); const seen = await target.choose(drill.file(file));
      if (!seen.dialog || seen.title !== "Import this backup?") { check(`${name} is accepted`, false, seen.text ?? seen.toast); continue; }
      await target.confirm();
      const after = await reopened(target);
      check(`${name}: the song comes back with its tag and time`, after.songs[SONG]?.dateModified === MODIFIED && after.songs[SONG]?.tagIds.length === 1 && Boolean(after.taxonomy.tagsById[after.songs[SONG].tagIds[0]]), after.songs[SONG]);
      const kept = diffInventories({ ...before, songs: {}, taxonomy: null }, { ...after, songs: {}, taxonomy: null });
      check(`${name}: playlists, artists, notes and settings it doesn't mention stay`, nothing(kept), kept);
      await target.stop();
    }
  },
  /** A generated library with Smart Playlists, exported and offered straight back. */
  async unchanged() {
    const target = await drill.profile("unchanged", { songs: 200 });
    await target.seed(); await target.open(); await target.page.waitForTimeout(3000);
    const seen = await target.choose(await target.export());
    check("an export that was just made matches the library", seen.title === "Nothing to import", seen.text ?? seen.toast);
  },
  /** One Smart Playlist's Spotify playlist is gone and another was renamed: the person's own backup still changes neither. */
  async ownBackup() {
    const target = await drill.profile("own-backup", { songs: 200 });
    await target.seed();
    await target.edit((tx) => {
      const name = [...tx.objectStoreNames].find((store) => /smart/i.test(store));
      const store = tx.objectStore(name);
      const all = store.getAll(), keys = store.getAllKeys();
      keys.onsuccess = () => {
        const save = (index, changes) => {
          const record = { ...all.result[index], ...changes };
          if (store.keyPath) store.put(record); else store.put(record, keys.result[index]);
        };
        save(0, { playlistId: "drillplaylistgone00001", playlistName: "Drill Gone List", isActive: true });
        save(1, { playlistName: "Drill Old Name" });
      };
    });
    await target.open(); await target.page.waitForTimeout(3000);
    const file = await target.export();
    const seen = await target.choose(file);
    check("importing it again finds nothing to do", seen.title === "Nothing to import", seen.text ?? seen.toast);
  },
};

const wanted = process.argv.slice(2);
try {
  for (const [name, run] of Object.entries(scenarios)) {
    if (wanted.length && !wanted.includes(name)) continue;
    scenario = name;
    try { await run(); } catch (error) { check("ran to the end", false, error.message); }
  }
  scenario = "privacy";
  const leaks = drill.outside.filter(({ url, body }) => /Drill note|Working note/.test(decodeURIComponent(url) + body));
  check("no note text left the test", nothing(leaks), leaks.map(({ url }) => url));
  console.log(`Blocked outside requests: ${[...new Set(drill.outside.map(({ url }) => new URL(url).host))].join(", ") || "none"}`);
} finally { await drill.close(); }
const failed = results.filter(({ ok }) => !ok).length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
