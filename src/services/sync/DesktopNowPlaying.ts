// Now playing on Tagify Community from this Spotify (Community's docs/NOW_PLAYING_DESKTOP_2026-12.md).
//
// Members with Tagify on their computer needn't connect Last.fm for Community's Now playing: Tagify
// tells Community which Spotify song plays here, read from Spotify's own player (no Spotify Web API
// request). It reports when the song changes or playback pauses or resumes, and again when the song
// should have ended. Community keeps only the song playing now, deletes it when the song ends and
// shows it only to the member. Tagify reports only while Community's capabilities list
// `desktopNowPlaying`, and stops for this run when Community answers `keep: false` (its switch is off).

/** What this Tagify tells Community it can do when it starts (with SPOTIFY_LISTS_FEATURE). */
export const NOW_PLAYING_FEATURE = "nowPlaying";

/** The song as Community's PUT /api/v2/sync/now-playing takes it (Community's lib/now-playing/desktop-song.ts). */
export interface DesktopNowPlayingSong {
  spotifyTrackId: string;
  title: string;
  artistNames: string[];
  album: string | null;
  artworkUrl: string | null;
  durationMs: number | null;
  progressMs: number | null;
}

/** Waits this long after a player event, so skipping through songs sends only the one that stays. */
export const NOW_PLAYING_SETTLE_MS = 1_000;
/** Reports again this long after the song should have ended, in case Spotify plays it again without a song change. */
export const NOW_PLAYING_END_GRACE_MS = 2_000;
const LONGEST_NAME = 500;
const MOST_ARTISTS = 20;
const TRACK_URI = /^spotify:track:([0-9A-Za-z]{22})$/;
const IMAGE_ID = /^(?:spotify:image:|https:\/\/i\.scdn\.co\/image\/)([0-9a-f]{40})$/;

type Player = typeof Spicetify.Player;

/** Whether this Spotify lets Tagify read what plays and hear when it changes. */
export function canReportNowPlaying(player: unknown = typeof Spicetify === "undefined" ? undefined : Spicetify.Player): boolean {
  const value = player as { addEventListener?: unknown; isPlaying?: unknown } | undefined;
  return typeof value?.addEventListener === "function" && typeof value?.isPlaying === "function";
}

function clip(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, LONGEST_NAME) : null;
}

/** Spotify's cover on i.scdn.co, from either form Spotify's player gives it. */
export function artworkUrl(value: unknown): string | null {
  const match = typeof value === "string" ? IMAGE_ID.exec(value) : null;
  return match ? `https://i.scdn.co/image/${match[1]}` : null;
}

function bestImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  const typed = images as Array<{ url?: unknown; label?: unknown }>;
  const ordered = [...typed.filter((image) => image?.label === "large"), ...typed.filter((image) => image?.label === "standard"), ...typed];
  for (const image of ordered) {
    const url = artworkUrl(image?.url);
    if (url) return url;
  }
  return null;
}

function milliseconds(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

/** The Spotify song playing in this Spotify, or null when it's paused or isn't a Spotify song (a local file, an episode, an ad). */
export function readPlayingSong(player: Player = Spicetify.Player): DesktopNowPlayingSong | null {
  try {
    if (!player.isPlaying()) return null;
    const data = player.data;
    const item = data?.item;
    const id = typeof item?.uri === "string" ? TRACK_URI.exec(item.uri)?.[1] : undefined;
    if (!item || !id) return null;
    const metadata = (item.metadata ?? {}) as unknown as Record<string, unknown>;
    const title = clip(item.name) ?? clip(metadata.title);
    const listed = (item.artists ?? []).map((artist) => clip(artist?.name)).filter((name): name is string => name !== null);
    const artistNames = (listed.length ? listed : [clip(metadata.artist_name)].filter((name): name is string => name !== null)).slice(0, MOST_ARTISTS);
    if (!title || !artistNames.length) return null;
    const durationMs = milliseconds(item.duration?.milliseconds) || milliseconds(data.duration) || null;
    let progressMs: number | null = null;
    try { progressMs = milliseconds(player.getProgress()); } catch { progressMs = null; }
    return {
      spotifyTrackId: id,
      title,
      artistNames,
      album: clip(item.album?.name) ?? clip(metadata.album_title),
      artworkUrl: bestImage(item.images) ?? bestImage(item.album?.images) ?? artworkUrl(metadata.image_large_url) ?? artworkUrl(metadata.image_url),
      durationMs,
      progressMs: durationMs === null || progressMs === null ? null : Math.min(progressMs, durationMs),
    };
  } catch {
    return null;
  }
}

/** Waits before trying again after `failures` failed reports in a row: 30 s, doubling to 15 minutes. */
export function nowPlayingRetryMs(failures: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, failures - 1), 15 * 60_000);
}

export interface DesktopNowPlayingDependencies {
  /** Community's route for the report, or null when this Community has none or the device isn't connected. */
  path(): Promise<string | null>;
  /** Sends the song (or null) and resolves whether Community wants more reports. */
  send(path: string, song: DesktopNowPlayingSong | null): Promise<{ keep: boolean }>;
  player?: () => Player | undefined;
}

/** Reports the song playing here to Community, from `start()` until `stop()`. */
export class DesktopNowPlayingReporter {
  private running = false;
  private stoppedByCommunity = false;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** The song (and whether one played) Community last accepted, so repeated player events send nothing. */
  private lastSent: string | null = null;
  private sending: Promise<void> | null = null;
  private again = false;
  private listening: Player | null = null;

  constructor(private readonly dependencies: DesktopNowPlayingDependencies) {}

  private player(): Player | undefined {
    if (this.dependencies.player) return this.dependencies.player();
    return typeof Spicetify === "undefined" ? undefined : Spicetify.Player;
  }

  private readonly handlePlayerEvent = () => this.schedule(NOW_PLAYING_SETTLE_MS);

  start(): void {
    if (this.running || this.stoppedByCommunity) return;
    const player = this.player();
    if (!canReportNowPlaying(player)) return;
    this.running = true;
    try {
      player!.addEventListener("songchange", this.handlePlayerEvent);
      player!.addEventListener("onplaypause", this.handlePlayerEvent);
      this.listening = player!;
    } catch { this.listening = null; }
    this.schedule(0);
  }

  stop(): void {
    this.running = false;
    for (const timer of [this.settleTimer, this.endTimer, this.retryTimer]) if (timer) clearTimeout(timer);
    this.settleTimer = this.endTimer = this.retryTimer = null;
    if (this.listening) {
      try {
        this.listening.removeEventListener("songchange", this.handlePlayerEvent);
        this.listening.removeEventListener("onplaypause", this.handlePlayerEvent);
      } catch { /* Spotify is closing. */ }
      this.listening = null;
    }
  }

  /** Reports soon, for example once this device has connected to Community. */
  nudge(): void {
    if (this.running && !this.retryTimer) this.schedule(0);
  }

  private schedule(delayMs: number): void {
    if (!this.running) return;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => { this.settleTimer = null; void this.report(false); }, delayMs);
  }

  /** Sends what plays now even when Community already has it (a retry, or the song's expected end). */
  private reportNow(): void {
    if (this.running) void this.report(true);
  }

  /** Sends what plays now, unless Community already has it. A report asked for while one is sending follows it. */
  private async report(force: boolean): Promise<void> {
    if (this.sending) { this.again = true; return this.sending; }
    this.sending = this.sendOnce(force).finally(() => { this.sending = null; });
    await this.sending;
    if (this.again && this.running) { this.again = false; await this.report(false); }
  }

  private async sendOnce(force: boolean): Promise<void> {
    if (!this.running) return;
    const player = this.player();
    const song = player ? readPlayingSong(player) : null;
    const key = song ? `${song.spotifyTrackId}:playing` : "nothing";
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    if (song?.durationMs) {
      const left = Math.max(0, song.durationMs - (song.progressMs ?? 0));
      this.endTimer = setTimeout(() => { this.endTimer = null; this.reportNow(); }, left + NOW_PLAYING_END_GRACE_MS);
    }
    if (!force && key === this.lastSent) return;
    let path: string | null;
    try { path = await this.dependencies.path(); } catch { path = null; }
    // No route (an older Community, or this device isn't connected): nothing to send until nudged.
    if (!path || !this.running) return;
    try {
      const answer = await this.dependencies.send(path, song);
      this.failures = 0;
      this.lastSent = key;
      if (!answer.keep) {
        this.stoppedByCommunity = true;
        this.stop();
      }
    } catch {
      this.failures += 1;
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => { this.retryTimer = null; this.reportNow(); }, nowPlayingRetryMs(this.failures));
    }
  }
}
