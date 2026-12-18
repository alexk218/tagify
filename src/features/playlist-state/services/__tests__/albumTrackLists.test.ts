import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SpotifyAlbumTrack } from "@/services/SpotifyApiService";
import { AlbumTrackListsStore } from "../albumTrackLists";

const albumTracks = (album: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({ uri: `spotify:track:${album}${index}`, name: `${album} ${index}` }) as SpotifyAlbumTrack);

// What the membership hook used to derive from the lists on every change.
function membershipFromLists(store: AlbumTrackListsStore) {
  return Object.fromEntries(Object.entries(store.getSnapshot())
    .filter(([, state]) => state.status === "loaded")
    .map(([uri, state]) => [uri, state.tracks.map((track) => track.uri)]));
}

describe("AlbumTrackListsStore membership", () => {
  beforeEach(() => { window.localStorage.clear(); });

  it("matches the loaded tracklists, in request order, and changes only when one loads", async () => {
    const answers: Record<string, SpotifyAlbumTrack[] | null> = {
      "spotify:album:a": albumTracks("a", 3),
      "spotify:album:b": albumTracks("b", 2),
      "spotify:album:missing": null,
    };
    const store = new AlbumTrackListsStore(vi.fn(async (uri: string) => answers[uri] ?? null));
    const seen: object[] = [];
    const check = () => {
      const membership = store.getMembership();
      expect(membership).toEqual(membershipFromLists(store));
      // The same object while nothing changed, as useSyncExternalStore requires.
      expect(store.getMembership()).toBe(membership);
      if (seen.at(-1) !== membership) seen.push(membership);
      return membership;
    };

    const empty = check();
    const loadingA = store.request("spotify:album:a");
    expect(store.getSnapshot()["spotify:album:a"].status).toBe("loading");
    expect(check()).toBe(empty);
    await loadingA;
    const withA = check();
    expect(Object.keys(withA)).toEqual(["spotify:album:a"]);

    // Starting to load and failing leave it unchanged, so album summaries aren't rebuilt.
    const loadingMissing = store.request("spotify:album:missing");
    expect(check()).toBe(withA);
    await loadingMissing;
    expect(store.getSnapshot()["spotify:album:missing"].status).toBe("failed");
    expect(check()).toBe(withA);

    await store.request("spotify:album:b");
    expect(Object.keys(check())).toEqual(["spotify:album:a", "spotify:album:b"]);

    // Loading an album again removes it until the new tracklist arrives, then keeps its first place.
    answers["spotify:album:a"] = albumTracks("a", 4);
    const reloading = store.request("spotify:album:a", true);
    expect(Object.keys(check())).toEqual(["spotify:album:b"]);
    await reloading;
    expect(check()["spotify:album:a"]).toHaveLength(4);
    expect(Object.keys(check())).toEqual(["spotify:album:a", "spotify:album:b"]);

    store.clear();
    expect(check()).toEqual({});
    // Empty, A, A+B, B, A+B again, empty: one object per real change.
    expect(seen).toHaveLength(6);
  });
});
