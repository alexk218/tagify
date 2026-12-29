import "fake-indexeddb/auto";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../app";
import { FIRST_RUN_TIPS_KEY } from "@/features/onboarding/firstRunTips";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists";
import type { TagTaxonomy, TrackData } from "@/types/tagData";
import { normalizeTaxonomyTree } from "@/utils/tagTaxonomy";

// The whole app over a real (in-memory) database: what Tag Manager says a deletion removes has to
// match what is gone from the saved library, filters and Smart Playlists afterwards.

const tag = (id: string, name: string, parentId: string) => ({ id, name, parentId, subcategoryId: parentId });
const folder = (id: string, name: string, parentId: string, tagIds: string[], categoryId = parentId) => ({
  id, name, parentId, categoryId, tagIds,
});

// Weather holds Storm (with Deep storm inside it) and Calm.
const taxonomy: TagTaxonomy = normalizeTaxonomyTree({
  ...defaultTagData.taxonomy,
  categoryOrder: ["cat-weather", "cat-fire"],
  categoriesById: {
    "cat-weather": { id: "cat-weather", name: "Weather", subcategoryIds: ["folder-storm", "folder-calm"] },
    "cat-fire": { id: "cat-fire", name: "Fire", subcategoryIds: ["folder-glow", "folder-empty"] },
  },
  foldersById: undefined,
  childrenByParentId: undefined,
  subcategoriesById: {
    "folder-storm": folder("folder-storm", "Storm", "cat-weather", ["gale"]),
    "folder-deep": folder("folder-deep", "Deep storm", "folder-storm", ["squall"], "cat-weather"),
    "folder-calm": folder("folder-calm", "Calm", "cat-weather", ["breeze"]),
    "folder-glow": folder("folder-glow", "Glow", "cat-fire", ["ember"]),
    "folder-empty": folder("folder-empty", "Hollow", "cat-fire", []),
  },
  tagsById: {
    gale: tag("gale", "Gale", "folder-storm"),
    squall: tag("squall", "Squall", "folder-deep"),
    breeze: tag("breeze", "Breeze", "folder-calm"),
    ember: tag("ember", "Ember", "folder-glow"),
  },
});

const track = (name: string, dateModified: number, ...tagIds: string[]): TrackData => ({
  rating: 0, energy: 0, bpm: null, tagIds, name, artists: "Made-Up Artist", dateCreated: 1, dateModified,
});

type Clause = { tagIds: string[]; excludedTagIds: string[]; operator: "AND" | "OR" };
const clause = (tagIds: string[], excludedTagIds: string[] = []): Clause => ({ tagIds, excludedTagIds, operator: "OR" });

const smartPlaylist = (includeTagClauses: Clause[]): SmartPlaylistCriteria => ({
  playlistId: "invented-smart",
  playlistName: "Invented smart playlist",
  isActive: false,
  createdAt: 1,
  lastSyncAt: 1,
  smartPlaylistTrackUris: [],
  criteria: {
    includeTagClauses,
    clauseConnectors: includeTagClauses.slice(1).map(() => "AND" as const),
    ratingFilters: [],
    energyMinFilter: null,
    energyMaxFilter: null,
    bpmMinFilter: null,
    bpmMaxFilter: null,
  },
});

type View = "tracks" | "albums" | "playlists" | "artists";
const filterKey = (view: View) => `tagify:filterState:${view}`;
const savedFilterClauses = (view: View) => JSON.parse(localStorage.getItem(filterKey(view)) ?? "{}").includeTagClauses;
const savedSmartPlaylistClauses = async () =>
  (await indexedDBStorage.getAllSmartPlaylists())[0].criteria.includeTagClauses;

async function openTagManager(filters: Partial<Record<View, Clause[]>>, smartPlaylistClauses: Clause[]) {
  Object.entries(filters).forEach(([view, includeTagClauses]) =>
    localStorage.setItem(filterKey(view as View), JSON.stringify({
      includeTagClauses, clauseConnectors: includeTagClauses.slice(1).map(() => "AND"),
    })));
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({
    ...defaultTagData,
    taxonomy,
    tracks: {
      "spotify:track:one": track("Lantern Weather", 1000, "gale", "ember"),
      "spotify:track:two": track("Slow Kindling", 2000, "ember"),
    },
  });
  await indexedDBStorage.saveSmartPlaylists([smartPlaylist(smartPlaylistClauses)]);
  indexedDBStorage.resetConnection();
  render(<App />);
  await waitFor(() => expect(screen.queryByText("Loading tag data...")).not.toBeInTheDocument(), { timeout: 8000 });
  fireEvent.click((await screen.findAllByText("Manage Tags", undefined, { timeout: 8000 }))[0]);
  await screen.findByLabelText("Delete category Weather", undefined, { timeout: 8000 });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("tagify:taste-question:v1", "skipped");
  localStorage.setItem(FIRST_RUN_TIPS_KEY, JSON.stringify({ shown: [], done: {}, skipped: true }));
  vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("ResizeObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    Player: {
      ...Spicetify.Player,
      data: { item: { uri: "spotify:track:one", name: "Lantern Weather", artists: [{ name: "Made-Up Artist" }], album: { name: "Pretend Album" } } },
    },
    Platform: {
      ...Spicetify.Platform,
      AuthorizationAPI: { getState: () => ({ token: { accessToken: "deletion-token" } }) },
      UserAPI: { getUser: async () => ({ username: "deletion-listener" }) },
    },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/updates") ? { schemaVersion: 1, releases: [] } : { tag_name: "v3.0.0" },
  ), { headers: { "Content-Type": "application/json" } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const save = () => fireEvent.click(screen.getByText("Save Changes"));

it("counts every \"Any Storm\" and \"No Deep storm\" term that deleting Storm takes out of filters and Smart Playlists", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await openTagManager(
    { tracks: [clause(["group:folder-storm", "ember"], ["group:folder-deep"])] },
    [clause(["ember"], ["group:folder-storm"])],
  );

  fireEvent.click(screen.getByLabelText("Delete subcategory Storm"));
  expect(confirm.mock.calls).toEqual([[
    'Delete folder "Storm"?\n\n' +
      "This removes 2 tags and 1 track tag assignment, 0 playlist tag assignments, " +
      "0 artist tag assignments, 2 saved filter references, and 1 smart playlist criteria reference.",
  ]]);

  save();
  await waitFor(async () => expect(await savedSmartPlaylistClauses()).toEqual([clause(["ember"])]), { timeout: 5000 });
  await waitFor(() => expect(savedFilterClauses("tracks")).toEqual([clause(["ember"])]));
  await waitFor(async () => {
    const saved = (await indexedDBStorage.loadAll())!;
    expect(Object.keys(saved.taxonomy.tagsById)).toEqual(["breeze", "ember"]);
    // The song loses its tag but keeps its place in Last Updated order.
    expect(saved.tracks["spotify:track:one"]).toMatchObject({ tagIds: ["ember"], dateModified: 1000 });
    expect(saved.tracks["spotify:track:two"]).toMatchObject({ tagIds: ["ember"], dateModified: 2000 });
  }, { timeout: 5000 });
}, 30_000);

it("says how many filter terms deleting an empty folder really takes out", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await openTagManager(
    { tracks: [clause(["group:folder-empty", "ember"])] },
    [clause(["ember"], ["group:folder-empty"])],
  );

  fireEvent.click(screen.getByLabelText("Expand Fire"));
  fireEvent.click(await screen.findByLabelText("Delete subcategory Hollow"));
  const [, savedFilters, smartPlaylists] =
    /(\d+) saved filter references, and (\d+) smart playlist criteria references/.exec(String(confirm.mock.calls[0][0]))!;

  save();
  await waitFor(async () =>
    expect((await indexedDBStorage.loadAll())!.taxonomy.subcategoriesById["folder-empty"]).toBeUndefined(), { timeout: 5000 });
  const termsLeft = (clauses: Clause[]) => clauses.flatMap((left) => [...left.tagIds, ...left.excludedTagIds]).length;
  expect(Number(savedFilters)).toBe(2 - termsLeft(savedFilterClauses("tracks")));
  expect(Number(smartPlaylists)).toBe(2 - termsLeft(await savedSmartPlaylistClauses()));
}, 30_000);

it("counts the folder inside Storm when deleting the category Weather", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await openTagManager({}, [clause(["ember"])]);
  const foldersBefore = Object.keys(taxonomy.subcategoriesById).length;

  fireEvent.click(screen.getByLabelText("Delete category Weather"));
  expect(String(confirm.mock.calls[0][0])).toContain("This removes 3 folders, 3 tags, and 1 track tag assignment, ");

  save();
  await waitFor(async () => {
    const saved = (await indexedDBStorage.loadAll())!;
    expect(foldersBefore - Object.keys(saved.taxonomy.subcategoriesById).length).toBe(3);
  }, { timeout: 5000 });
}, 30_000);
