import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackInfo } from "@/services/SpotifyService";

const { mockSpotifyService } = vi.hoisted(() => ({
  mockSpotifyService: {
    getBatchTracks: vi.fn(),
    getTrack: vi.fn(),
  },
}));

vi.mock("@/services/SpotifyService", () => ({
  spotifyService: mockSpotifyService,
}));

import { useSpicetifyHistory } from "@/features/track-session/hooks/useSpicetifyHistory";
import { useTrackState } from "@/features/track-session/hooks/useTrackState";
import type { TrackData } from "@/types/tagData";

const trackInfo: TrackInfo = {
  name: "Track",
  artists: "Artist",
  albumName: "Album",
  albumImageUrl: null,
  albumUri: "spotify:album:album",
  artistsData: [{ name: "Artist", uri: "spotify:artist:artist" }],
  duration_ms: 180000,
  release_date: "2025-01-01",
};

const playingSong = `spotify:track:${"p".repeat(22)}`;

/** Tagify's editor wired to Spotify navigation as in app.tsx, with a song playing. */
function renderTagify(savedTracks: Record<string, TrackData> = {}, libraryLoaded = true) {
  let listener: (...update: unknown[]) => void = () => {};
  vi.mocked(Spicetify.Platform.History.listen).mockImplementation((callback: (...update: unknown[]) => void) => {
    listener = callback;
    return vi.fn();
  });
  const view = renderHook((library: { savedTracks: Record<string, TrackData>; libraryLoaded: boolean }) => {
    const editor = useTrackState(library.savedTracks, library.libraryLoaded);
    const [isMultiTagging, setIsMultiTagging] = useState(false);
    const [multiTagTracks, setMultiTagTracks] = useState<unknown[]>([]);
    useSpicetifyHistory({
      setIsMultiTagging,
      setMultiTagTracks,
      setIsLocked: editor.setIsLocked,
      setLockedMultiTrackUri: vi.fn(),
      selectTrack: editor.handleSelectTrackForTagging,
    });
    return { ...editor, isMultiTagging, multiTagTracks };
  }, { initialProps: { savedTracks, libraryLoaded } });
  /** Spotify telling listeners about the current location, as it does after a navigation. */
  const navigate = (action?: string) => act(() => listener(Spicetify.Platform.History.location, action));
  /** `Spicetify.Platform.History.push("/tagify" + search)`. */
  const push = (search: string) => {
    Spicetify.Platform.History.location = { pathname: "/tagify", search, state: {} };
    navigate("PUSH");
  };
  return { ...view, navigate, push };
}

describe("useSpicetifyHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    Spicetify.Platform.History.location = {
      pathname: "/tagify",
      search: "",
      state: {},
    };
    vi.stubGlobal("Spicetify", { ...Spicetify, Player: { ...Spicetify.Player, data: { item: { uri: playingSong, name: "Playing", artists: [{ name: "Artist" }] } } } });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads every track in a large Bulk Tag selection through the batch loader", async () => {
    const trackUris = Array.from(
      { length: 250 },
      (_, index) => `spotify:track:${index}`,
    );
    const batchTracks = Object.fromEntries(
      trackUris.map((uri) => [uri, { ...trackInfo, name: `Track ${uri}` }]),
    );
    Spicetify.Platform.History.location.state = { trackUris };
    mockSpotifyService.getBatchTracks.mockResolvedValue(batchTracks);

    const setMultiTagTracks = vi.fn();

    renderHook(() =>
      useSpicetifyHistory({
        setIsMultiTagging: vi.fn(),
        setMultiTagTracks,
        setIsLocked: vi.fn(),
        setLockedMultiTrackUri: vi.fn(),
        selectTrack: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(mockSpotifyService.getBatchTracks).toHaveBeenCalledWith(trackUris, 2, expect.any(AbortSignal));
      expect(setMultiTagTracks).toHaveBeenLastCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ uri: trackUris[0], name: `Track ${trackUris[0]}` }),
          expect.objectContaining({
            uri: trackUris[trackUris.length - 1],
            name: `Track ${trackUris[trackUris.length - 1]}`,
          }),
        ]),
      );
    });

    expect(setMultiTagTracks.mock.calls.at(-1)?.[0]).toHaveLength(250);
  });

  it.each([
    ["a Spotify song", "spotify:track:single"],
    ["a local file", "spotify:local:Artist:Album:Song:180"],
  ])("opening %s while Bulk Tag is open leaves Bulk Tag", async (_, trackUri) => {
    Spicetify.Platform.History.location.state = { trackUris: ["spotify:track:a", "spotify:track:b"] };
    mockSpotifyService.getBatchTracks.mockResolvedValue({});
    mockSpotifyService.getTrack.mockResolvedValue(trackInfo);
    const { result, navigate } = renderTagify();
    await waitFor(() => expect(result.current.isMultiTagging).toBe(true));

    Spicetify.Platform.History.location.state = { trackUri };
    navigate("PUSH");

    await waitFor(() => expect(result.current.activeTrack).toEqual(expect.objectContaining({ uri: trackUri })));
    expect(result.current.isMultiTagging).toBe(false);
    expect(result.current.multiTagTracks).toEqual([]);
  });

  describe("a /tagify?uri= link", () => {
    const songA = `spotify:track:${"a".repeat(22)}`;
    const songB = `spotify:track:${"b".repeat(22)}`;
    const unknownSong = `spotify:track:${"u".repeat(22)}`;
    const saved = {
      [songA]: { name: "Song A", artists: "Artist A", albumName: "Album A", rating: 0, energy: 0, bpm: null, tagIds: [], dateModified: 1 },
      [songB]: { name: "Song B", artists: "Artist B", albumName: "Album B", rating: 0, energy: 0, bpm: null, tagIds: [], dateModified: 2 },
    };

    it("shows a song from the library right away, even while Spotify is paused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockSpotifyService.getTrack.mockRejectedValue(Object.assign(new Error("Spotify is paused"), { spotifyRequestStopped: true }));
      const { result, push } = renderTagify(saved);
      await waitFor(() => expect(result.current.activeTrack?.uri).toBe(playingSong));

      push(`?uri=${songA}`);

      await waitFor(() => expect(result.current.activeTrack).toEqual(expect.objectContaining({ uri: songA, name: "Song A" })));
      expect(result.current.isLocked).toBe(true);
    });

    it("shows a song from the library once the library is read when the link opened Tagify, even while Spotify is paused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockSpotifyService.getTrack.mockRejectedValue(Object.assign(new Error("Spotify is paused"), { spotifyRequestStopped: true }));
      Spicetify.Platform.History.location = { pathname: "/tagify", search: `?uri=${songA}`, state: {} };
      const { result, rerender } = renderTagify({}, false);
      await waitFor(() => expect(mockSpotifyService.getTrack).toHaveBeenCalled());
      await act(async () => {});
      expect(result.current.activeTrack?.uri).toBe(playingSong);
      expect(Spicetify.showNotification).not.toHaveBeenCalled();

      rerender({ savedTracks: saved, libraryLoaded: true });

      await waitFor(() => expect(result.current.activeTrack).toEqual(expect.objectContaining({ uri: songA, name: "Song A" })));
      expect(Spicetify.showNotification).toHaveBeenCalledTimes(1);
    });

    it("changes nothing when the same link is read twice", async () => {
      mockSpotifyService.getTrack.mockResolvedValue(trackInfo);
      const { result, push, navigate } = renderTagify(saved);
      push(`?uri=${songA}`);
      await waitFor(() => expect(result.current.activeTrack).toEqual(expect.objectContaining({ uri: songA, name: "Track" })));
      const shown = result.current.activeTrack;

      navigate();

      await act(async () => {});
      expect(result.current.activeTrack).toBe(shown);
      expect(mockSpotifyService.getTrack).toHaveBeenCalledTimes(1);
    });

    it("changes nothing when a link opens the song already on screen", async () => {
      mockSpotifyService.getTrack.mockResolvedValue(trackInfo);
      const { result, push } = renderTagify(saved);
      await act(async () => { await result.current.handleSelectTrackForTagging(songA); });
      const shown = result.current.activeTrack;
      expect(shown).toEqual(expect.objectContaining({ uri: songA, name: "Track" }));

      push(`?uri=${songA}`);

      await act(async () => {});
      expect(result.current.activeTrack).toBe(shown);
      expect(mockSpotifyService.getTrack).toHaveBeenCalledTimes(1);
    });

    it("keeps the current song on screen until Spotify answers for a song Tagify doesn't know", async () => {
      let answer!: (info: TrackInfo) => void;
      mockSpotifyService.getTrack.mockImplementation(() => new Promise((done) => { answer = done; }));
      const { result, push } = renderTagify(saved);
      await waitFor(() => expect(result.current.activeTrack?.uri).toBe(playingSong));

      push(`?uri=${unknownSong}`);
      expect(result.current.activeTrack?.uri).toBe(playingSong);

      await act(async () => answer(trackInfo));
      expect(result.current.activeTrack).toEqual(expect.objectContaining({ uri: unknownSong, name: "Track" }));
    });

    it("stays on the current song and says so when Spotify can't load a song Tagify doesn't know", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockSpotifyService.getTrack.mockResolvedValue(null);
      const { result, push } = renderTagify(saved);
      await waitFor(() => expect(result.current.activeTrack?.uri).toBe(playingSong));

      push(`?uri=${unknownSong}`);

      await waitFor(() => expect(Spicetify.showNotification).toHaveBeenCalledWith("Error loading track for tagging", true));
      expect(result.current.activeTrack?.uri).toBe(playingSong);
    });

    it("lets a newer link replace one still waiting for Spotify", async () => {
      let answer!: (info: TrackInfo) => void;
      mockSpotifyService.getTrack.mockImplementationOnce(() => new Promise((done) => { answer = done; })).mockResolvedValue(trackInfo);
      const { result, push } = renderTagify(saved);
      push(`?uri=${unknownSong}`);
      push(`?uri=${songA}`);
      await waitFor(() => expect(result.current.activeTrack?.uri).toBe(songA));

      await act(async () => answer({ ...trackInfo, name: "Late answer" }));

      expect(result.current.activeTrack?.uri).toBe(songA);
    });
  });
});
