import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { TrackData } from "@/types/tagData";
import { createEmptyTaxonomy } from "@/utils/tagTaxonomy";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { trackArtistIdentitiesStore } from "@/services/trackArtistIdentities";
import { playlistMembershipStore } from "../../services/playlistMembership";
import { useArtistTrackInsights } from "../useArtistTrackInsights";
import { usePlaylistTrackInsights } from "../usePlaylistTrackInsights";
import * as artistSummaries from "../../utils/artistTrackSummaries";
import * as playlistState from "@/features/playlist-state";

vi.mock("../../utils/artistTrackSummaries", async (original) => {
  const actual = await original<typeof import("../../utils/artistTrackSummaries")>();
  return { ...actual, buildArtistTrackSummaries: vi.fn(actual.buildArtistTrackSummaries) };
});
vi.mock("@/features/playlist-state", async (original) => {
  const actual = await original<typeof import("@/features/playlist-state")>();
  return { ...actual, summarizeTrackUris: vi.fn(actual.summarizeTrackUris) };
});
afterEach(() => { vi.restoreAllMocks(); vi.mocked(artistSummaries.buildArtistTrackSummaries).mockClear(); vi.mocked(playlistState.summarizeTrackUris).mockClear(); });

const song = (index: number, rating: number): [string, TrackData] => [`spotify:track:${String(index).padStart(22, "0")}`, { name: `Song ${index}`, rating, energy: 0, bpm: null, tagIds: [], dateModified: index }];
const tracks = Object.fromEntries(Array.from({ length: 30 }, (_, index) => song(index, index % 4)));

it("summarizes artists only while the Artists view is open, with the same results as before", () => {
  vi.spyOn(trackArtistIdentitiesStore, "check").mockResolvedValue();
  const identities = Object.fromEntries(Object.keys(tracks).slice(0, 15).map((uri, index) => [uri, { artists: [{ uri: `spotify:artist:${index % 3}`, name: `Artist ${index % 3}` }], checkedAt: 1 }]));
  vi.spyOn(trackArtistIdentitiesStore, "getSnapshot").mockReturnValue(identities);
  const taxonomy = createEmptyTaxonomy();
  const closed = renderHook(({ library, enabled }) => useArtistTrackInsights(library, taxonomy, enabled), { initialProps: { library: tracks, enabled: false } });
  closed.rerender({ library: { ...tracks, [song(99, 5)[0]]: song(99, 5)[1] }, enabled: false });
  expect(artistSummaries.buildArtistTrackSummaries).not.toHaveBeenCalled();
  expect(trackArtistIdentitiesStore.check).not.toHaveBeenCalled();
  closed.rerender({ library: tracks, enabled: true });
  const open = renderHook(() => useArtistTrackInsights(tracks, taxonomy, true));
  expect(closed.result.current.summaries.size).toBeGreaterThan(0);
  expect(closed.result.current.summaries).toEqual(open.result.current.summaries);
  expect(closed.result.current.pendingCount).toBe(open.result.current.pendingCount);
  expect(closed.result.current.pendingCount).toBeGreaterThan(0);
  expect(vi.mocked(trackArtistIdentitiesStore.check).mock.calls[0][0]).toEqual(vi.mocked(trackArtistIdentitiesStore.check).mock.calls[1][0]);
});

it("summarizes playlist songs only while the Playlists view is open, and keeps listed counts for the Albums view", async () => {
  vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockResolvedValue(Object.keys(tracks).slice(0, 12));
  vi.spyOn(spotifyApiService, "getPlaylistVersion").mockResolvedValue(null);
  await playlistMembershipStore.request("spotify:playlist:closed-view", "rev");
  const taxonomy = createEmptyTaxonomy();
  const closed = renderHook(({ library, enabled }) => usePlaylistTrackInsights({}, library, taxonomy, enabled, null), { initialProps: { library: tracks, enabled: false } });
  closed.rerender({ library: { ...tracks }, enabled: false });
  expect(playlistState.summarizeTrackUris).not.toHaveBeenCalled();
  expect(closed.result.current["spotify:playlist:closed-view"]).toMatchObject({ status: "loaded", listedTrackCount: 12 });
  await act(async () => { closed.rerender({ library: tracks, enabled: true }); });
  const open = renderHook(() => usePlaylistTrackInsights({}, tracks, taxonomy, true, null));
  expect(closed.result.current["spotify:playlist:closed-view"].summary).toBeDefined();
  expect(closed.result.current).toEqual(open.result.current);
});
