// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spotifyApiService } from "../SpotifyApiService";
import { graphqlRateLimiter } from "@/utils/RateLimiter";

// A Smart Playlist's Spotify copy as the desktop PlaylistAPI shows it: an unpaged getContents
// returns every song, getMetadata gives the song count and (when `versions`) a version that changes
// with every edit, Tagify's or one made by hand in Spotify.
const track = (n: number) => `spotify:track:T${String(n).padStart(21, "0")}`;
const LARGE = Array.from({ length: 1_000 }, (_, index) => track(index));
const options = { feature: "smart-playlists" as const, knownSize: LARGE.length };

function spotifyPlaylist(initial: string[], { versions = true } = {}) {
  let items = [...initial];
  let revision = 1;
  const api = {
    getContents: vi.fn(async () => ({ items: items.map((uri) => ({ uri })), totalLength: items.length })),
    getMetadata: vi.fn(async () => ({ totalLength: items.length, ...(versions ? { snapshotId: `rev-${revision}` } : {}) })),
    add: vi.fn(async (_uri: string, uris: string[]) => { items = [...items, ...uris]; revision++; }),
  };
  Object.assign(Spicetify.Platform.PlaylistAPI, api);
  return {
    api,
    uris: () => items,
    byHand: {
      add: (uri: string) => { items = [...items, uri]; revision++; },
      remove: (uri: string) => { items = items.filter((item) => item !== uri); revision++; },
    },
  };
}

const add = async (playlistId: string, uris: string[], extra: Record<string, unknown> = {}) => {
  const operation = spotifyApiService.updatePlaylistTracks(playlistId, uris, [], undefined, { ...options, ...extra });
  await vi.runAllTimersAsync();
  return operation;
};
const copies = (uris: string[], uri: string) => uris.filter((item) => item === uri).length;

describe("Adding a song to a large Smart Playlist", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { graphqlRateLimiter.reset(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it("reads the whole playlist once, then only checks Spotify's version while nothing else changed it", async () => {
    const playlist = spotifyPlaylist(LARGE);
    for (let n = 0; n < 4; n++) expect(await add("unchanged", [track(5_000 + n)])).toEqual({ success: true, added: [track(5_000 + n)], removed: [], alreadyPresent: [] });
    // Before, every addition read all 1,000+ songs again.
    expect(playlist.api.getContents).toHaveBeenCalledTimes(1);
    // A version check before and after each addition.
    expect(playlist.api.getMetadata).toHaveBeenCalledTimes(8);
    expect(playlist.uris()).toEqual([...LARGE, track(5_000), track(5_001), track(5_002), track(5_003)]);
  });

  it("never adds a song twice that was added by hand in Spotify, even when another was removed", async () => {
    const playlist = spotifyPlaylist(LARGE);
    await add("by-hand", [track(5_000)]);
    // Same song count as before, but Spotify's version moved.
    playlist.byHand.remove(track(3));
    playlist.byHand.add(track(6_000));
    expect(await add("by-hand", [track(6_000)])).toEqual({ success: true, added: [], removed: [], alreadyPresent: [track(6_000)] });
    expect(copies(playlist.uris(), track(6_000))).toBe(1);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
  });

  it("reads the playlist again after a song was removed by hand, and doesn't put it back", async () => {
    const playlist = spotifyPlaylist(LARGE);
    await add("removed-by-hand", [track(5_000)]);
    playlist.byHand.remove(track(7));
    await add("removed-by-hand", [track(5_001)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
    expect(playlist.uris()).not.toContain(track(7));
  });

  it("reads again when a change elsewhere landed while Tagify was adding", async () => {
    const playlist = spotifyPlaylist(LARGE);
    playlist.api.add.mockImplementationOnce(async (_uri: string, uris: string[]) => {
      playlist.byHand.add(track(8_000));
      for (const uri of uris) playlist.byHand.add(uri);
    });
    await add("racing", [track(5_000)]);
    expect(await add("racing", [track(8_000)])).toEqual({ success: true, added: [], removed: [], alreadyPresent: [track(8_000)] });
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
    expect(copies(playlist.uris(), track(8_000))).toBe(1);
  });

  it("reads again after an addition that failed", async () => {
    const playlist = spotifyPlaylist(LARGE);
    await add("failing", [track(5_000)]);
    playlist.api.add.mockRejectedValueOnce(new Error("Spotify didn't answer"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await add("failing", [track(5_001)])).success).toBe(false);
    await add("failing", [track(5_002)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
  });

  it("keeps the background check reading Spotify, so songs changed by hand are still found", async () => {
    const playlist = spotifyPlaylist(LARGE);
    await add("background", [track(5_000)]);
    await add("background", [track(5_001)]);
    playlist.byHand.add(track(9_000));
    const check = spotifyApiService.getTrackUrisForBackgroundSync("background", { feature: "smart-playlists", priority: "background" }, LARGE.length + 2);
    await vi.runAllTimersAsync();
    expect(await check).toContain(track(9_000));
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
  });

  it("uses the background check's confirmed copy for the next addition", async () => {
    const playlist = spotifyPlaylist(LARGE);
    const check = spotifyApiService.getTrackUrisForBackgroundSync("checked", { feature: "smart-playlists", priority: "background" }, LARGE.length);
    await vi.runAllTimersAsync();
    await check;
    await add("checked", [track(5_000)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(1);
  });

  it("without versions from Spotify, compares the song count and reads again after 10 minutes", async () => {
    const playlist = spotifyPlaylist(LARGE, { versions: false });
    await add("counted", [track(5_000)]);
    await add("counted", [track(5_001)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(1);
    playlist.byHand.add(track(9_000));
    expect(await add("counted", [track(9_000)])).toEqual({ success: true, added: [], removed: [], alreadyPresent: [track(9_000)] });
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await add("counted", [track(5_002)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(3);
  });

  it("just reads small playlists, as before", async () => {
    const playlist = spotifyPlaylist([track(1), track(2)]);
    await add("small", [track(3)], { knownSize: 2 });
    await add("small", [track(4)], { knownSize: 3 });
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
    expect(playlist.api.getMetadata).not.toHaveBeenCalled();
  });

  it("reads the playlist when Spotify's details can't be read", async () => {
    const playlist = spotifyPlaylist(LARGE);
    playlist.api.getMetadata.mockRejectedValue(new Error("not loaded"));
    await add("no-details", [track(5_000)]);
    await add("no-details", [track(5_001)]);
    expect(playlist.api.getContents).toHaveBeenCalledTimes(2);
    expect(playlist.uris().slice(-2)).toEqual([track(5_000), track(5_001)]);
  });
});
