import React from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TaggedPlaylistsList from "../TaggedPlaylistsList";
import type { PlaylistData, TagTaxonomy } from "@/types/tagData";
import { spacerHeights, stubListLayout } from "@/tests/virtualRowsLayout";

const lookups = vi.hoisted(() => ({ last: [] as string[] }));
vi.mock("../../hooks/useAlbumTracks", () => {
  const membership = {};
  return { useAlbumMembership: () => membership, useAlbumTrackListLookups: (uris: string[]) => { lookups.last = uris; } };
});
vi.mock("../../hooks/useAlbumTrackTotals", () => {
  const totals = {};
  return { useKnownAlbumTrackTotals: () => totals, useAlbumTrackTotalLookups: () => {} };
});

const taxonomy: TagTaxonomy = {
  categoryOrder: [],
  categoriesById: {},
  subcategoriesById: {},
  tagsById: {},
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

const ALBUMS = 2_000;
const ROW = 80;
// Listed newest first: list position p is "Album (1999 - p)".
const playlists: Record<string, PlaylistData> = Object.fromEntries(Array.from({ length: ALBUMS }, (_, index) => [
  `spotify:album:${index}`,
  { name: `Album ${index}`, ownerName: "Someone", imageUrl: null, rating: 4, energy: 0, tagIds: [], dateModified: 1_700_000_000_000 + index, trackCount: 10 },
]));
const none: never[] = [];

const isRow = (element: Element) => element.tagName === "LI" && !element.hasAttribute("data-virtual-spacer");
let layout: ReturnType<typeof stubListLayout>;
beforeEach(() => {
  window.localStorage.clear();
  layout = stubListLayout({ isRow, rowHeight: ROW });
});
afterEach(() => layout.restore());

it("draws only the albums near the screen and looks up only their tracks", () => {
  render(
    <div id="scroller" style={{ overflowY: "auto" }}>
      <TaggedPlaylistsList
        playlists={playlists}
        tracks={{}}
        albumTrackSummaries={new Map()}
        entityType="album"
        taxonomy={taxonomy}
        includeTagClauses={none}
        clauseConnectors={none}
        activeTagFilters={none}
        excludedTagFilters={none}
        activePlaylistUri={null}
        onSelectPlaylist={vi.fn()}
        onOpenPlaylist={vi.fn()}
        onCycleTagFilter={vi.fn()}
        onToggleTagFilter={vi.fn()}
        onRemoveTagFilter={vi.fn()}
        onSetTagFilterOperator={vi.fn()}
        onClearTagFilters={vi.fn()}
      />
    </div>,
  );
  layout.attach();
  const list = document.querySelector("ul")!;
  const rows = () => Array.from(list.children).filter(isRow);

  expect(rows()).toHaveLength(20);
  expect(rows()[0]).toHaveAttribute("data-entity-uri", "spotify:album:1999");
  expect(spacerHeights(list)).toEqual([(ALBUMS - 20) * ROW]);
  expect(lookups.last[0]).toBe("spotify:album:1999");

  layout.scrollTo(80_000);
  const first = 989; // (80,000 - 100 - 768 px of overscan) / 80 px per row
  expect(rows()[0]).toHaveAttribute("data-entity-uri", `spotify:album:${ALBUMS - 1 - first}`);
  expect(screen.getByRole("button", { name: `Album ${ALBUMS - 1 - 1000}` })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Album 1999" })).not.toBeInTheDocument();
  const [before, after] = spacerHeights(list);
  expect(before + rows().length * ROW + after).toBe(ALBUMS * ROW);
  // Album tracklists are looked up for the rows drawn there, not for the top of the list.
  expect(lookups.last).toContain(`spotify:album:${ALBUMS - 1 - first}`);
  expect(lookups.last).not.toContain("spotify:album:1999");
});
