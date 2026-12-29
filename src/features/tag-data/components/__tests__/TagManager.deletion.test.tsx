import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TagManager from "../TagManager";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists";
import { resetCommunityPopularTags } from "@/features/tag-data/utils/communityPopularTags";
import type { ArtistData, PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";
import { normalizeTaxonomyTree } from "@/utils/tagTaxonomy";

vi.mock("@/services/sync/SyncLocalState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/sync/SyncLocalState")>()),
  getDesktopSyncConfiguration: () => null,
}));
vi.mock("@/services/sync/SyncRuntime", () => ({ syncRuntime: { communityRequest: vi.fn() } }));

type User = ReturnType<typeof userEvent.setup>;

function createTaxonomy(): TagTaxonomy {
  const tag = (id: string, name: string, parentId: string) => ({ id, name, parentId, subcategoryId: parentId });
  const folder = (id: string, name: string, parentId: string, tagIds: string[], categoryId = parentId) => ({
    id, name, parentId, categoryId, tagIds,
  });
  // Saved taxonomies always go through this, which adds the childrenByParentId lists.
  return normalizeTaxonomyTree({
    categoryOrder: ["cat-weather", "cat-fire"],
    categoriesById: {
      "cat-weather": { id: "cat-weather", name: "Weather", subcategoryIds: ["folder-storm", "folder-calm"] },
      "cat-fire": { id: "cat-fire", name: "Fire", subcategoryIds: ["folder-glow"] },
    },
    subcategoriesById: {
      "folder-storm": folder("folder-storm", "Storm", "cat-weather", ["gale", "hail", "sleet"]),
      "folder-deep": folder("folder-deep", "Deep storm", "folder-storm", ["squall"], "cat-weather"),
      "folder-calm": folder("folder-calm", "Calm", "cat-weather", ["breeze"]),
      "folder-glow": folder("folder-glow", "Glow", "cat-fire", ["ember"]),
    },
    tagsById: {
      gale: tag("gale", "Gale", "folder-storm"),
      hail: tag("hail", "Hail", "folder-storm"),
      sleet: tag("sleet", "Sleet", "folder-storm"),
      squall: tag("squall", "Squall", "folder-deep"),
      breeze: tag("breeze", "Breeze", "folder-calm"),
      ember: tag("ember", "Ember", "folder-glow"),
    },
    customAccentsById: {},
    colorThemesById: {},
    ungroupedColorIds: [],
  });
}

const track = (...tagIds: string[]): TrackData => ({ rating: 0, energy: 0, bpm: null, tagIds });
const entity = (...tagIds: string[]): PlaylistData & ArtistData => ({ rating: 0, energy: 0, tagIds });
const smartPlaylist: SmartPlaylistCriteria = {
  playlistId: "smart-1",
  playlistName: "Invented smart playlist",
  isActive: true,
  createdAt: 1,
  lastSyncAt: 1,
  smartPlaylistTrackUris: [],
  criteria: {
    includeTagClauses: [
      { tagIds: ["gale", "ember"], excludedTagIds: ["squall"], operator: "AND" },
      { tagIds: ["breeze"], excludedTagIds: ["gale"], operator: "AND" },
    ],
    clauseConnectors: ["OR"],
    ratingFilters: [],
    energyMinFilter: null,
    energyMaxFilter: null,
    bpmMinFilter: null,
    bpmMaxFilter: null,
  },
};

function renderTagManager(activeTagFilters = ["gale", "ember"]) {
  const onReplaceTaxonomy = vi.fn();
  render(
    <TagManager
      taxonomy={createTaxonomy()}
      tracks={{ "track-1": track("gale", "hail", "ember"), "track-2": track("squall", "gale", "breeze"), "track-3": track("sleet") }}
      playlists={{ "playlist-1": entity("hail", "gale"), "playlist-2": entity("breeze") }}
      artists={{ "artist-1": entity("gale"), "artist-2": entity("ember") }}
      activeTagFilters={activeTagFilters}
      excludedTagFilters={["squall", "breeze", "hail"]}
      smartPlaylists={[smartPlaylist]}
      onClose={vi.fn()}
      onReplaceTaxonomy={onReplaceTaxonomy}
    />,
  );
  return onReplaceTaxonomy;
}

const openStorm = async (user: User) => user.click(await screen.findByLabelText("Select subcategory Storm"));
const ctrlClickTag = (name: string) => {
  const chip = screen.getAllByText(name).map((element) => element.closest('[draggable="true"]')).find(Boolean)!;
  fireEvent.click(chip, { ctrlKey: true });
};

// Counts and leftovers are worked out by hand from the library above.
const deletions = [
  {
    kind: "category",
    act: async (user: User) => user.click(await screen.findByLabelText("Delete category Weather")),
    message:
      'Delete category "Weather"?\n\n' +
      "This removes 3 folders, 5 tags, and 6 track tag assignments, 3 playlist tag assignments, " +
      "1 artist tag assignment, 4 saved filter references, and 4 smart playlist criteria references.",
    removedTagIds: ["gale", "hail", "sleet", "squall", "breeze"],
    categoryOrder: ["cat-fire"],
    folderIds: ["folder-glow"],
    children: { "cat-fire": ["folder-glow"], "folder-glow": ["ember"] },
  },
  {
    kind: "folder",
    act: async (user: User) => user.click(await screen.findByLabelText("Delete subcategory Storm")),
    message:
      'Delete folder "Storm"?\n\n' +
      "This removes 4 tags and 5 track tag assignments, 2 playlist tag assignments, " +
      "1 artist tag assignment, 3 saved filter references, and 3 smart playlist criteria references.",
    removedTagIds: ["gale", "hail", "sleet", "squall"],
    categoryOrder: ["cat-weather", "cat-fire"],
    folderIds: ["folder-calm", "folder-glow"],
    children: {
      "cat-weather": ["folder-calm"],
      "cat-fire": ["folder-glow"],
      "folder-calm": ["breeze"],
      "folder-glow": ["ember"],
    },
  },
  {
    kind: "single tag",
    act: async (user: User) => {
      await openStorm(user);
      await user.click(screen.getByLabelText("Delete tag Gale"));
    },
    message:
      'Delete tag "Gale"?\n\n' +
      "This removes 2 track tag assignments, 1 playlist tag assignment, " +
      "1 artist tag assignment, 1 saved filter reference, and 2 smart playlist criteria references.",
    removedTagIds: ["gale"],
    categoryOrder: ["cat-weather", "cat-fire"],
    folderIds: ["folder-storm", "folder-deep", "folder-calm", "folder-glow"],
    children: {
      "cat-weather": ["folder-storm", "folder-calm"],
      "cat-fire": ["folder-glow"],
      "folder-storm": ["hail", "sleet", "folder-deep"],
      "folder-deep": ["squall"],
      "folder-calm": ["breeze"],
      "folder-glow": ["ember"],
    },
  },
  {
    kind: "multi-select",
    act: async (user: User) => {
      await openStorm(user);
      ctrlClickTag("Hail");
      ctrlClickTag("Gale");
      await user.click(screen.getByRole("button", { name: "Delete" }));
    },
    message:
      "Delete 2 tags?\n\n" +
      "This removes 3 track tag assignments, 2 playlist tag assignments, " +
      "1 artist tag assignment, 2 saved filter references, and 2 smart playlist criteria references.",
    removedTagIds: ["gale", "hail"],
    categoryOrder: ["cat-weather", "cat-fire"],
    folderIds: ["folder-storm", "folder-deep", "folder-calm", "folder-glow"],
    children: {
      "cat-weather": ["folder-storm", "folder-calm"],
      "cat-fire": ["folder-glow"],
      "folder-storm": ["sleet", "folder-deep"],
      "folder-deep": ["squall"],
      "folder-calm": ["breeze"],
      "folder-glow": ["ember"],
    },
  },
];

describe("TagManager deletions", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetCommunityPopularTags();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not found", { status: 404 })));
  });

  it.each(deletions)("asks once with exact counts, then deletes only the chosen tags ($kind)", async (deletion) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    const onReplaceTaxonomy = renderTagManager();

    await deletion.act(user);
    expect(confirm.mock.calls).toEqual([[deletion.message]]);
    expect(onReplaceTaxonomy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Save Changes/i }));
    const [saved, removedTagIds] = onReplaceTaxonomy.mock.calls[0] as [TagTaxonomy, string[], TagTaxonomy];
    expect(removedTagIds).toEqual(deletion.removedTagIds);
    expect(saved.categoryOrder).toEqual(deletion.categoryOrder);
    expect(Object.keys(saved.categoriesById)).toEqual(deletion.categoryOrder);
    expect(Object.keys(saved.subcategoriesById)).toEqual(deletion.folderIds);
    expect(Object.keys(saved.tagsById)).toEqual(
      ["gale", "hail", "sleet", "squall", "breeze", "ember"].filter((id) => !deletion.removedTagIds.includes(id)),
    );
    expect(saved.childrenByParentId).toEqual(deletion.children);
  });

  it("counts an emptied folder's own filter once its tag was deleted in the same edit", async () => {
    // Saving cleans up "Any Calm" here because a saved tag (Breeze) is removed in this edit.
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderTagManager(["group:folder-calm"]);

    await user.click(await screen.findByLabelText("Select subcategory Calm"));
    await user.click(screen.getByLabelText("Delete tag Breeze"));
    await user.click(screen.getByLabelText("Delete subcategory Calm"));
    expect(confirm.mock.calls[1]).toEqual([
      'Delete folder "Calm"?\n\n' +
        "This removes 0 tags and 0 track tag assignments, 0 playlist tag assignments, " +
        "0 artist tag assignments, 1 saved filter reference, and 0 smart playlist criteria references.",
    ]);
  });

  it.each(deletions)("changes nothing when the person cancels ($kind)", async (deletion) => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    const onReplaceTaxonomy = renderTagManager();

    await deletion.act(user);
    expect(confirm.mock.calls).toEqual([[deletion.message]]);

    // With nothing changed, closing doesn't ask about unsaved changes.
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(onReplaceTaxonomy).not.toHaveBeenCalled();
  });
});
