import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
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

const track = { uri: "spotify:track:cccccccccccccccccccccc", name: "Paper Lanterns", artists: [{ name: "The Quiet Ferns", uri: "spotify:artist:dddddddddddddddddddddd" }] } as unknown as SpotifyTrack;

function RatedDetails() {
  const [rating, setRating] = useState(5);
  return (
    <TrackDetails displayedTrack={track} currentlyPlayingTrack={track} taxonomy={defaultTagData.taxonomy}
      trackData={{ rating, energy: 6, bpm: null, tagIds: [], dateCreated: 10, dateModified: 20 } as never}
      onSetRating={setRating} onSetEnergy={vi.fn()} onSetBpm={vi.fn()} onSetCamelotKey={vi.fn()} onFillMissingAudioFeatures={vi.fn()}
      onRemoveTag={vi.fn()} onClearTags={vi.fn()} activeTagFilters={[]} excludedTagFilters={[]} onToggleTagIncludeOff={vi.fn()}
      onPlayTrack={vi.fn()} isLocked={false} onToggleLock={vi.fn()} onSwitchToCurrentTrack={vi.fn()} onUpdateBpm={vi.fn()} />
  );
}

const starStates = (stars: HTMLElement[]) => stars.map((star) => star.getAttribute("data-state"));

describe("Track Details rating stars", () => {
  it("keeps every star on screen while the rating changes from 5 to 4", () => {
    const { container } = render(<RatedDetails />);
    const starsBefore = Array.from(container.querySelectorAll<HTMLElement>("[data-index]"));
    expect(starsBefore).toHaveLength(5);

    // Record every DOM change: the old control unmounted and painted an empty row first.
    const emptied: number[] = [];
    const observer = new MutationObserver(() => {
      emptied.push(container.querySelectorAll("[data-index]").length);
    });
    observer.observe(container, { childList: true, subtree: true });

    // Right half of the 4th star picks a whole 4.
    fireEvent.click(starsBefore[3], { clientX: 10 });
    observer.disconnect();

    expect(screen.getByText("Rating: 4")).toBeTruthy();
    expect(emptied.filter((count) => count !== 5)).toEqual([]);
    const starsAfter = Array.from(container.querySelectorAll<HTMLElement>("[data-index]"));
    // The same star elements stay mounted and switch straight to the new value.
    expect(starsAfter).toEqual(starsBefore);
    starsAfter.forEach((star) => expect(star.isConnected).toBe(true));
    fireEvent.mouseLeave(starsAfter[3].parentElement!);
    expect(starStates(starsAfter)).toEqual(["full", "full", "full", "full", "empty"]);
  });
});
