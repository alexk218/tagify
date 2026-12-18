import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  artworkUrl, canReportNowPlaying, DesktopNowPlayingReporter, NOW_PLAYING_END_GRACE_MS, NOW_PLAYING_SETTLE_MS, nowPlayingRetryMs, readPlayingSong,
} from "../DesktopNowPlaying";

const HEX = "ab67616d0000b273" + "0".repeat(24);

function fakePlayer(overrides: { playing?: boolean; uri?: string; progress?: number; item?: Record<string, unknown> } = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const state = { playing: overrides.playing ?? true, uri: overrides.uri ?? "spotify:track:4uLU6hMCjMI75M1A2tKUQC", progress: overrides.progress ?? 20_000 };
  const player = {
    isPlaying: () => state.playing,
    getProgress: () => state.progress,
    get data() {
      return {
        duration: 200_000,
        item: {
          uri: state.uri, name: "Harbor Lights", duration: { milliseconds: 200_000 },
          artists: [{ name: "Glass Choir" }, { name: " Second " }],
          album: { name: "Tides", images: [{ url: `spotify:image:${HEX}`, label: "standard" }] },
          metadata: { title: "Harbor Lights", artist_name: "Glass Choir", album_title: "Tides" },
          ...overrides.item,
        },
      };
    },
    addEventListener: (type: string, callback: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(callback); },
    removeEventListener: (type: string, callback: () => void) => { listeners.get(type)?.delete(callback); },
    emit: (type: string) => listeners.get(type)?.forEach((callback) => callback()),
    listeners,
    state,
  };
  return player;
}

const asPlayer = (player: ReturnType<typeof fakePlayer>) => player as unknown as typeof Spicetify.Player;

describe("readPlayingSong", () => {
  it("reads the Spotify song playing, with its cover on Spotify's image host", () => {
    expect(readPlayingSong(asPlayer(fakePlayer()))).toEqual({
      spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC", title: "Harbor Lights", artistNames: ["Glass Choir", "Second"], album: "Tides",
      artworkUrl: `https://i.scdn.co/image/${HEX}`, durationMs: 200_000, progressMs: 20_000,
    });
  });

  it("is null while paused, and for local files, episodes and ads", () => {
    expect(readPlayingSong(asPlayer(fakePlayer({ playing: false })))).toBeNull();
    expect(readPlayingSong(asPlayer(fakePlayer({ uri: "spotify:local:Artist:Album:Song:180" })))).toBeNull();
    expect(readPlayingSong(asPlayer(fakePlayer({ uri: "spotify:episode:4uLU6hMCjMI75M1A2tKUQC" })))).toBeNull();
    expect(readPlayingSong(asPlayer(fakePlayer({ uri: "spotify:ad:123" })))).toBeNull();
  });

  it("cuts long names, keeps at most 20 artists and falls back to the player's metadata", () => {
    const many = Array.from({ length: 25 }, (_, index) => ({ name: `Artist ${index}` }));
    const long = readPlayingSong(asPlayer(fakePlayer({ item: { name: "x".repeat(900), artists: many } })))!;
    expect(long.title).toHaveLength(500);
    expect(long.artistNames).toHaveLength(20);
    const fallback = readPlayingSong(asPlayer(fakePlayer({ item: { name: "", artists: [], album: undefined, metadata: { title: "Meta", artist_name: "Meta Artist", album_title: "Meta Album" } } })))!;
    expect(fallback).toMatchObject({ title: "Meta", artistNames: ["Meta Artist"], album: "Meta Album", artworkUrl: null });
  });

  it("never reports progress past the song's end", () => {
    expect(readPlayingSong(asPlayer(fakePlayer({ progress: 999_999 })))?.progressMs).toBe(200_000);
  });

  it("is null when Spotify's player throws", () => {
    expect(readPlayingSong({ isPlaying: () => { throw new Error("closing"); } } as unknown as typeof Spicetify.Player)).toBeNull();
  });
});

describe("artworkUrl and capability", () => {
  it("accepts only Spotify image ids", () => {
    expect(artworkUrl(`https://i.scdn.co/image/${HEX}`)).toBe(`https://i.scdn.co/image/${HEX}`);
    expect(artworkUrl("https://example.com/cover.jpg")).toBeNull();
    expect(artworkUrl(undefined)).toBeNull();
  });

  it("reports the feature only where Spotify's player can be read and heard", () => {
    expect(canReportNowPlaying(fakePlayer())).toBe(true);
    expect(canReportNowPlaying({})).toBe(false);
    expect(canReportNowPlaying(null)).toBe(false);
  });

  it("backs off from 30 seconds to 15 minutes", () => {
    expect(nowPlayingRetryMs(1)).toBe(30_000);
    expect(nowPlayingRetryMs(2)).toBe(60_000);
    expect(nowPlayingRetryMs(20)).toBe(15 * 60_000);
  });
});

describe("DesktopNowPlayingReporter", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function reporter(player: ReturnType<typeof fakePlayer>, options: { path?: string | null; keep?: boolean; fail?: number } = {}) {
    let failures = options.fail ?? 0;
    const send = vi.fn(async (_path: string, _song: unknown) => {
      if (failures > 0) { failures -= 1; throw new Error("offline"); }
      return { keep: options.keep ?? true };
    });
    const path = vi.fn(async () => (options.path === undefined ? "/api/v2/sync/now-playing" : options.path));
    const instance = new DesktopNowPlayingReporter({ path, send, player: () => asPlayer(player) });
    return { instance, send, path };
  }

  it("reports the song at start, then only when the song changes or playback pauses", async () => {
    const player = fakePlayer();
    const { instance, send } = reporter(player);
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual(["/api/v2/sync/now-playing", expect.objectContaining({ spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC" })]);

    player.emit("onplaypause");
    await vi.advanceTimersByTimeAsync(NOW_PLAYING_SETTLE_MS);
    expect(send).toHaveBeenCalledTimes(1);

    player.state.playing = false;
    player.emit("onplaypause");
    await vi.advanceTimersByTimeAsync(NOW_PLAYING_SETTLE_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toBeNull();
    instance.stop();
  });

  it("sends only the song that stays when skipping quickly", async () => {
    const player = fakePlayer();
    const { instance, send } = reporter(player);
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    for (const id of ["1111111111111111111111", "2222222222222222222222", "3333333333333333333333"]) {
      player.state.uri = `spotify:track:${id}`;
      player.emit("songchange");
      await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(NOW_PLAYING_SETTLE_MS);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toMatchObject({ spotifyTrackId: "3333333333333333333333" });
    instance.stop();
  });

  it("reports again once the song should have ended, so a repeated song stays on Community", async () => {
    const player = fakePlayer({ progress: 190_000 });
    const { instance, send } = reporter(player);
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    player.state.progress = 1_000;
    await vi.advanceTimersByTimeAsync(10_000 + NOW_PLAYING_END_GRACE_MS);
    expect(send).toHaveBeenCalledTimes(2);
    instance.stop();
  });

  it("sends nothing while Community offers no route, and starts when nudged", async () => {
    const player = fakePlayer();
    let route: string | null = null;
    const send = vi.fn(async () => ({ keep: true }));
    const instance = new DesktopNowPlayingReporter({ path: async () => route, send, player: () => asPlayer(player) });
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).not.toHaveBeenCalled();
    route = "/api/v2/sync/now-playing";
    instance.nudge();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    instance.stop();
  });

  it("stops for this run when Community says keep: false", async () => {
    const player = fakePlayer();
    const { instance, send } = reporter(player, { keep: false });
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(player.listeners.get("songchange")?.size ?? 0).toBe(0);
    player.state.uri = "spotify:track:1111111111111111111111";
    player.emit("songchange");
    instance.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failure, waiting longer each time", async () => {
    const player = fakePlayer();
    const { instance, send } = reporter(player, { fail: 2 });
    instance.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(send).toHaveBeenCalledTimes(3);
    instance.stop();
  });

  it("stops listening to Spotify when stopped", async () => {
    const player = fakePlayer();
    const { instance } = reporter(player);
    instance.start();
    expect(player.listeners.get("songchange")?.size).toBe(1);
    instance.stop();
    expect(player.listeners.get("songchange")?.size).toBe(0);
    expect(player.listeners.get("onplaypause")?.size).toBe(0);
  });
});
