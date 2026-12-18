import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilterState } from "@/features/filter-state";
import { TagTaxonomy } from "@/types/tagData";
import type { TrackListCommunity } from "@/features/track-session/hooks/useTrackListCommunity";
import TrackList from "../TrackList";

const community = vi.hoisted(() => ({ current: null as unknown as TrackListCommunity }));
vi.mock("@/features/track-session/hooks/useTrackListCommunity", () => ({
  useTrackListCommunity: () => community.current,
}));
vi.mock("@/features/community/communityEntityCache", () => ({
  lookupCommunityEntity: vi.fn(async () => ({ found: true, entity: { contributors: [] } })),
  peekCommunityEntity: () => undefined,
}));
vi.mock("@/features/product-analytics/productAnalytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/product-analytics/productAnalytics")>()),
  recordProductInteraction: vi.fn(),
}));
vi.mock("@/services/sync/SyncLocalState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/sync/SyncLocalState")>()),
  getDesktopSyncConfiguration: () => ({ profile: { handle: "me" } }),
}));

const taxonomy = {
  categoryOrder: [], categoriesById: {}, subcategoriesById: {}, tagsById: {}, customAccentsById: {}, colorThemesById: {}, ungroupedColorIds: [],
} as unknown as TagTaxonomy;
const SONG = "spotify:track:rated0";
const RATED = { [SONG]: { name: "What A Gentle Morning", artists: "Otis Marlowe", rating: 5, energy: 0, bpm: null, tagIds: [], dateModified: 1 } };

function Harness(props: Partial<React.ComponentProps<typeof TrackList>>) {
  const filters = useFilterState("tracks");
  return (
    <TrackList
      tracks={{}}
      taxonomy={taxonomy}
      includeTagClauses={filters.includeTagClauses} clauseConnectors={filters.clauseConnectors} activeTagFilters={filters.activeTagFilters}
      excludedTagFilters={filters.excludedTagFilters} selectedClauseIndex={filters.selectedClauseIndex} activeTrackUri={null}
      onAddIncludeClause={filters.addIncludeClause} onRemoveIncludeClause={filters.removeIncludeClause} onSelectClause={filters.setSelectedClauseIndex}
      onSetIncludeClauseOperator={filters.setIncludeClauseOperator} onSetClauseConnector={filters.setClauseConnector} onRemoveTagFilter={filters.removeTagFilter}
      onToggleTagIncludeOff={filters.toggleTagIncludeOff} onMoveTagToClauseLane={filters.moveTagToClauseLane} onReplaceTagFilterFormula={filters.replaceTagFilterFormula}
      onPlayTrack={vi.fn()} onTagTrack={vi.fn()} onClearTagFilters={filters.clearTagFilters} onCreatePlaylist={vi.fn().mockResolvedValue(null)}
      onCreateSmartPlaylist={vi.fn()} smartPlaylists={[]} onSetSmartPlaylists={vi.fn()} onSyncPlaylist={vi.fn().mockResolvedValue(undefined)}
      onExportSmartPlaylists={vi.fn()} onImportSmartPlaylists={vi.fn()} onAddCommunityTags={vi.fn().mockResolvedValue(undefined)}
      {...props}
    />
  );
}

beforeAll(() => {
  vi.stubGlobal("IntersectionObserver", class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
});
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("tagify:lastSeenVersion", "3.3.6");
  community.current = { others: new Map(), people: new Map(), available: true, status: "done" };
});

const LINE = "Tag a song and its tags, rating, energy and BPM become filters here.";

describe("TrackList: Filters before the first tagged song", () => {
  it("opens to one line saying what fills it, with a way to the songs others tagged", async () => {
    const user = userEvent.setup();
    render(<Harness taggedByOthersView={<p>Songs others tagged</p>} />);
    const filters = screen.getByRole("button", { name: /^Filters/ });
    expect(filters).toBeEnabled();
    await user.click(filters);
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Tags" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "See what others tagged in your library" }));
    expect(screen.getByRole("tab", { name: /^Tagged by others/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Songs others tagged");
  });

  it("has no link when the Tagged by others tab isn't offered", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(screen.getByText(LINE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /See what others tagged/ })).toBeNull();
  });

  it("gives way to the real filters once a song is rated or tagged", async () => {
    const user = userEvent.setup();
    render(<Harness tracks={RATED} taggedByOthersView={<p>Songs others tagged</p>} />);
    await user.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(screen.queryByText(LINE)).toBeNull();
    expect(screen.getByRole("heading", { name: "Rating" })).toBeInTheDocument();
  });
});
