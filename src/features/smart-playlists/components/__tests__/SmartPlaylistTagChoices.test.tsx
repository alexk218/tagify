import React from "react";
import { IDBFactory } from "fake-indexeddb";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import type { SmartPlaylistCriteria } from "../../model/smartPlaylist.types";
import { loadTagChoiceData } from "../../utils/smartPlaylist.tagChoiceData";
import SmartPlaylistTagChoices from "../SmartPlaylistTagChoices";

// While a Smart Playlist song waited for a tag choice, every edit on the page
// read the whole library (about 0.4 s with 50,000 songs) to show this dialog.
// It now reads the waiting songs and the saved tags only.

const tagId = (name: string) => Object.values(defaultTagData.taxonomy.tagsById).find((tag) => tag.name === name)!.id;
const [rock, pop] = [tagId("Rock"), tagId("Pop")];
const waiting = `spotify:track:${"w".repeat(22)}`;
const other = `spotify:track:${"o".repeat(22)}`;
const playlist: SmartPlaylistCriteria = {
  id: "rule", playlistId: "spotify-playlist", playlistName: "Guitars", isActive: true, createdAt: 10, lastSyncAt: 20,
  smartPlaylistTrackUris: [waiting], pendingTagChoices: [waiting],
  criteria: {
    includeTagClauses: [{ tagIds: [rock, pop], excludedTagIds: [], operator: "OR" }], clauseConnectors: [],
    ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
  },
};

beforeEach(async () => {
  indexedDBStorage.resetConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:sync:account-id", "tag-choices");
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({
    ...JSON.parse(JSON.stringify(defaultTagData)),
    schemaVersion: TAG_DATA_SCHEMA_VERSION,
    tracks: {
      [waiting]: { name: "Slide", artists: "Tidewell", rating: 3, energy: 0, bpm: null, camelotKey: null, tagIds: [tagId("Jazz")], dateCreated: 1, dateModified: 2 },
      [other]: { name: "Other", artists: "Band", rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [rock], dateCreated: 1, dateModified: 2 },
    },
    smartPlaylists: [playlist],
  });
  expect((await storageService.initialize()).status).toBe("ready");
});

afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("reads the waiting songs exactly as a whole-library read shows them", async () => {
  const whole = await indexedDBStorage.loadAllStrict();
  const shown = (await loadTagChoiceData())!;
  expect(Object.keys(shown.tracks)).toEqual([waiting]);
  expect(shown.tracks[waiting]).toStrictEqual(whole.tracks[waiting]);
  expect(shown.taxonomy).toStrictEqual(whole.taxonomy);
  expect(shown.smartPlaylists).toStrictEqual(whole.smartPlaylists);

  await indexedDBStorage.saveSmartPlaylists([{ ...playlist, pendingTagChoices: [] }]);
  expect(await loadTagChoiceData()).toBeNull();
});

it("shows the waiting song without reading the whole library, and reads once for events sent together", async () => {
  const wholeRead = vi.spyOn(indexedDBStorage, "loadAllStrict");
  const reads = vi.spyOn(indexedDBStorage, "getTaxonomy");
  render(<SmartPlaylistTagChoices enabled />);
  await waitFor(() => expect(screen.getByRole("dialog", { name: "How would you like to tag this song?" })).toBeTruthy());
  expect(screen.getByText("Slide")).toBeTruthy();
  expect(screen.getByText("Add Rock")).toBeTruthy();
  expect(reads).toHaveBeenCalledTimes(1);

  act(() => {
    window.dispatchEvent(new CustomEvent("tagify:dataUpdated", { detail: { type: "save" } }));
    window.dispatchEvent(new CustomEvent("tagify:smartPlaylistsUpdated"));
    window.dispatchEvent(new CustomEvent("tagify:dataUpdated", { detail: { type: "smartPlaylistSync" } }));
  });
  await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(reads).toHaveBeenCalledTimes(2);
  expect(wholeRead).not.toHaveBeenCalled();
});
