import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { SpotifyTrack } from "@/types/SpotifyTypes";
import TrackDetails from "../TrackDetails";

vi.mock("@/features/track-session/hooks/useTrackDetailsMetadata", () => ({
  useTrackDetailsMetadata: () => ({ contextUri: null, isLoadingMetadata: false, albumCover: null, isLoadingCover: false, trackMetadata: { releaseDate: "2020", trackLength: "3:30", bpm: null, camelotKey: null, playCount: null, sourceContext: null, genres: [], albumCoverUrl: null }, isRefreshingAudioFeatures: false, handleRefreshAudioFeatures: vi.fn() }),
}));
vi.mock("@/features/track-session/hooks/useTrackNavigation", () => ({ useTrackNavigation: () => ({ navigateToAlbum: vi.fn(), navigateToArtist: vi.fn(), navigateToContext: vi.fn() }) }));
vi.mock("../TrackDetailsCommunity", () => ({ TrackDetailsCommunity: () => null }));
vi.mock("@/features/private-notes/components/PrivateNote", () => ({ PrivateNote: () => null }));

const taxonomy = defaultTagData.taxonomy;
const [firstTag, secondTag] = Object.keys(taxonomy.tagsById);
const track = { uri: "spotify:track:cccccccccccccccccccccc", name: "Paper Lanterns", artists: [{ name: "The Quiet Ferns", uri: "spotify:artist:dddddddddddddddddddddd" }] } as unknown as SpotifyTrack;

function renderDetails(tagIds: string[], onClearTags = vi.fn()) {
  render(
    <TrackDetails displayedTrack={track} currentlyPlayingTrack={track} taxonomy={taxonomy}
      trackData={{ rating: 4, energy: 6, bpm: null, tagIds, dateCreated: 10, dateModified: 20 } as never}
      onSetRating={vi.fn()} onSetEnergy={vi.fn()} onSetBpm={vi.fn()} onSetCamelotKey={vi.fn()} onFillMissingAudioFeatures={vi.fn()}
      onRemoveTag={vi.fn()} onClearTags={onClearTags} activeTagFilters={[]} excludedTagFilters={[]} onToggleTagIncludeOff={vi.fn()}
      onPlayTrack={vi.fn()} isLocked={false} onToggleLock={vi.fn()} onSwitchToCurrentTrack={vi.fn()} onUpdateBpm={vi.fn()} />,
  );
  return onClearTags;
}

describe("Track Details Clear tags", () => {
  it("clears every tag of the song in one click", async () => {
    const onClearTags = renderDetails([firstTag, secondTag]);
    await userEvent.click(screen.getByRole("button", { name: "Clear tags" }));
    expect(onClearTags).toHaveBeenCalledTimes(1);
  });

  it("isn't offered when the song has no tags", () => {
    renderDetails([]);
    expect(screen.queryByRole("button", { name: "Clear tags" })).toBeNull();
    expect(screen.getByText("No tags applied")).toBeTruthy();
  });
});
