import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TaggedArtistsList from "../TaggedArtistsList";
import type { ArtistData, TagTaxonomy } from "@/types/tagData";
import { spacerHeights, stubListLayout } from "@/tests/virtualRowsLayout";

const taxonomy: TagTaxonomy = {
  categoryOrder: [],
  categoriesById: {},
  subcategoriesById: {},
  tagsById: {},
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

const ARTISTS = 2_000;
const ROW = 80;
// Listed newest first: list position p is "Artist (1999 - p)".
const artists: Record<string, ArtistData> = Object.fromEntries(Array.from({ length: ARTISTS }, (_, index) => [
  `spotify:artist:${index}`,
  { name: `Artist ${index}`, rating: 3, energy: 0, tagIds: [], genres: [], dateModified: 1_700_000_000_000 + index },
]));
const none: never[] = [];

const isRow = (element: Element) => element.tagName === "LI" && !element.hasAttribute("data-virtual-spacer");
let layout: ReturnType<typeof stubListLayout>;
beforeEach(() => {
  window.localStorage.clear();
  layout = stubListLayout({ isRow, rowHeight: ROW });
});
afterEach(() => layout.restore());

it("draws only the artists near the screen, with spacers keeping the list's full height", () => {
  render(
    <div id="scroller" style={{ overflowY: "auto" }}>
      <TaggedArtistsList
        artists={artists}
        taxonomy={taxonomy}
        includeTagClauses={none}
        clauseConnectors={none}
        activeTagFilters={none}
        excludedTagFilters={none}
        activeArtistUri={null}
        onSelectArtist={vi.fn()}
        onOpenArtist={vi.fn()}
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

  // Two window heights of rows (2 × 768 px): the screen shows the list's first 668 px, and that
  // reaches well past it.
  expect(rows()).toHaveLength(20);
  expect(screen.getByRole("button", { name: "Artist 1999" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Artist 1979" })).not.toBeInTheDocument();
  expect(spacerHeights(list)).toEqual([(ARTISTS - 20) * ROW]);
  expect(screen.getByText(`${ARTISTS} artists`)).toBeInTheDocument();

  // A jump far down the list draws the rows there, with the rows above standing in as space.
  layout.scrollTo(80_000);
  const first = 989; // (80,000 - 100 - 768 px of overscan) / 80 px per row
  expect(rows()[0]).toHaveTextContent(`Artist ${ARTISTS - 1 - first}`);
  expect(screen.getByRole("button", { name: `Artist ${ARTISTS - 1 - 1000}` })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Artist 1999" })).not.toBeInTheDocument();
  const [before, after] = spacerHeights(list);
  expect(before).toBe(first * ROW);
  expect(before + rows().length * ROW + after).toBe(ARTISTS * ROW);
  expect(rows().length).toBeLessThan(40);
});

it("draws the rows past the one Tab moved to, so Tab can keep going down the list", () => {
  render(
    <div id="scroller" style={{ overflowY: "auto" }}>
      <TaggedArtistsList
        artists={artists}
        taxonomy={taxonomy}
        includeTagClauses={none}
        clauseConnectors={none}
        activeTagFilters={none}
        excludedTagFilters={none}
        activeArtistUri={null}
        onSelectArtist={vi.fn()}
        onOpenArtist={vi.fn()}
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
  expect(screen.queryByRole("button", { name: "Artist 1979" })).not.toBeInTheDocument();

  // Focus lands on the last drawn row (list position 19), below the screen. The browser hasn't
  // scrolled to it yet, but the rows after it are already there for the next Tab.
  act(() => screen.getByRole("button", { name: "Artist 1980" }).focus());
  expect(screen.getByRole("button", { name: "Artist 1980" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Artist 1979" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Artist 1975" })).toBeInTheDocument();
  const [after] = spacerHeights(list);
  expect(rows().length * ROW + after).toBe(ARTISTS * ROW);
});
