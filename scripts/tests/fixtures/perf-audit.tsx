// Performance-audit page: boots the REAL Tagify app and its extension bundles the way Spicetify
// does, against a recording Spicetify mock and a fake Community server. Nothing leaves the page:
// Spotify answers come from the local perf server (/__fixture/spotify), Community answers are
// stubbed here, and the Playwright driver also blocks every non-localhost request.
// Served by scripts/tests/perf-audit.mjs; driven by scripts/tests/perf-audit.run.mjs.
//
// Query: ?songs=50000&seed=1  library size and seed (the library must have been seeded first)
//        &sync=1                 connected to (fake) Community; one sync cycle runs at start
//        &others=1               Tagged by others available, with stub answers
//        &nowplaying=0           no song playing (default: a library song is playing)
//        &view=tracks            Tagify's last view (tracks|albums|playlists|artists)
//        &noapp=1                extension bundles only, Tagify's page is never opened
import React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
import packageJson from "@/package";

type CallKind = "spotify" | "local";
interface CallRecord { path: string; kind: CallKind; t: number }
const params = new URLSearchParams(location.search);
const SONGS = Number(params.get("songs") || 50_000);
const SEED = Number(params.get("seed") || 1);
const SYNC = params.get("sync") === "1";
const OTHERS = params.get("others") === "1";
const NOW_PLAYING = params.get("nowplaying") !== "0";
const ACCOUNT_ID = `perf-audit-${SONGS}-${SEED}`;
const COMMUNITY = "https://community.tagify.fm";
const SUPABASE = "https://perf-fixture.supabase.co";
const LIBRARY_ID = "perf-library";
const DEVICE_ID = "c61cb594-ae81-4977-9a10-fdca576e4939";
const fixtureQuery = `songs=${SONGS}&seed=${SEED}${params.get("smartAdd") === "1" ? "&smartAdd=1" : ""}`;
const originalFetch = window.fetch.bind(window);
performance.mark("fixture:start");

// ---------------------------------------------------------------------------------------------
// Instrumentation. Everything is counted from page load; the driver calls __perf.reset() at the
// start of each action and __perf.snapshot() at its end.
// ---------------------------------------------------------------------------------------------
const state = {
  calls: [] as CallRecord[],
  unknown: new Map<string, number>(),
  idb: { transactions: 0, byStoreMode: new Map<string, number>(), ops: new Map<string, number>(), opens: 0, writesCommitted: 0, lastWriteAt: new Map<string, number>(), lastTransactionAt: 0 },
  timers: { timeoutsScheduled: 0, timeoutsFired: 0, intervalsScheduled: 0, intervalsFired: 0, animationFrames: 0, idleCallbacks: 0 },
  longTasks: [] as Array<{ start: number; duration: number }>,
  community: [] as Array<{ method: string; path: string; status: number; t: number }>,
  blocked: [] as Array<{ kind: string; url: string; t: number }>,
  fixtureRequests: 0,
  errors: [] as string[],
  syncStatus: [] as Array<{ status: string; t: number }>,
  since: 0,
};
const bump = (map: Map<string, number>, key: string, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

// IndexedDB: count transactions by store and mode, and request-level operations. The fixture's
// own reads are not counted (it never opens a database on the measured page).
{
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (this: IDBDatabase, stores: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
    state.idb.transactions++;
    state.idb.lastTransactionAt = performance.now();
    const names = Array.isArray(stores) ? stores : [stores];
    for (const name of names) bump(state.idb.byStoreMode, `${this.name.replace(/:.*/, "")}/${name}:${mode ?? "readonly"}`);
    const tx = transaction.call(this, stores, mode, options);
    if (mode === "readwrite") {
      // When a write is on disk: the driver waits for this, not for a guess.
      tx.addEventListener("complete", () => {
        state.idb.writesCommitted++;
        const at = performance.now();
        for (const name of names) state.idb.lastWriteAt.set(name, at);
      });
    }
    return tx;
  } as typeof IDBDatabase.prototype.transaction;
  for (const op of ["get", "getAll", "getAllKeys", "getKey", "count", "put", "add", "delete", "clear", "openCursor", "openKeyCursor"] as const) {
    for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype] as Array<Record<string, unknown>>) {
      const original = proto[op] as ((...args: unknown[]) => unknown) | undefined;
      if (typeof original !== "function") continue;
      const label = `${proto === IDBIndex.prototype ? "index." : ""}${op}`;
      proto[op] = function (this: unknown, ...args: unknown[]) { bump(state.idb.ops, label); return original.apply(this, args); };
    }
  }
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) { state.idb.opens++; return open.call(this, name, version); };
}

// Timers: how many callbacks actually ran (idle background work shows up here).
{
  const setTimeoutOriginal = window.setTimeout.bind(window);
  const setIntervalOriginal = window.setInterval.bind(window);
  const rafOriginal = window.requestAnimationFrame.bind(window);
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    state.timers.timeoutsScheduled++;
    if (typeof handler !== "function") return setTimeoutOriginal(handler, timeout, ...args);
    return setTimeoutOriginal((...inner: unknown[]) => { state.timers.timeoutsFired++; (handler as (...a: unknown[]) => void)(...inner); }, timeout, ...args);
  }) as typeof window.setTimeout;
  window.setInterval = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    state.timers.intervalsScheduled++;
    if (typeof handler !== "function") return setIntervalOriginal(handler, timeout, ...args);
    return setIntervalOriginal((...inner: unknown[]) => { state.timers.intervalsFired++; (handler as (...a: unknown[]) => void)(...inner); }, timeout, ...args);
  }) as typeof window.setInterval;
  window.requestAnimationFrame = (callback) => rafOriginal((time) => { state.timers.animationFrames++; callback(time); });
  if (window.requestIdleCallback) {
    const ricOriginal = window.requestIdleCallback.bind(window);
    window.requestIdleCallback = (callback, options) => ricOriginal((deadline) => { state.timers.idleCallbacks++; callback(deadline); }, options);
  }
}

try {
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) state.longTasks.push({ start: entry.startTime, duration: entry.duration });
  }).observe({ type: "longtask", buffered: true });
} catch { /* Long tasks are unsupported; the driver reports zero. */ }

window.addEventListener("error", (event) => { state.errors.push(`error: ${event.message}`.slice(0, 400)); });
window.addEventListener("unhandledrejection", (event) => { state.errors.push(`unhandled: ${String((event.reason as Error)?.stack ?? event.reason)}`.slice(0, 400)); });
{
  const consoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    state.errors.push(`console.error: ${args.map((arg) => arg instanceof Error ? arg.message : typeof arg === "string" ? arg : (() => { try { return JSON.stringify(arg); } catch { return String(arg); } })()).join(" ")}`.slice(0, 400));
    consoleError(...args);
  };
}
window.addEventListener("tagify:syncStatus", (event) => {
  state.syncStatus.push({ status: String((event as CustomEvent).detail?.status ?? "?"), t: performance.now() });
});

const recordCall = (path: string, kind: CallKind) => { state.calls.push({ path, kind, t: performance.now() }); };

// ---------------------------------------------------------------------------------------------
// Network boundary: Spotify, Community, Supabase, PostHog and every other host are answered here.
// ---------------------------------------------------------------------------------------------
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const syncConfiguration = {
  accountId: "9ca88f9f-1ff9-4f1f-8dad-fbd7191d78e7", libraryId: LIBRARY_ID, deviceId: DEVICE_ID, apiBaseUrl: COMMUNITY,
  supabaseUrl: SUPABASE, supabasePublishableKey: "perf-publishable-key", accessToken: "perf-token", refreshToken: "perf-refresh",
  expiresAt: Math.floor(Date.now() / 1000) + 7 * 86_400, profile: { handle: "perf", displayName: "Perf Fixture" },
};
const capabilities = {
  protocolVersion: 2, supportedProtocolVersions: [1, 2], minimumStorageSchemaVersion: 1, maximumStorageSchemaVersion: 99,
  pairingEnabled: true, writesEnabled: true, projectionEnabled: true, webAnnotationEditingEnabled: true, webTaxonomyEditingEnabled: true,
  maxBatchOperations: 500, maxSnapshotChunkBytes: 1_000_000, retentionDays: 30,
  ...(OTHERS ? { taggedByOthersLookup: { maxSongs: 500 } } : {}),
};
// The fake Community server's log of committed batches, so pulls confirm what pushes sent.
const community = { head: 0, batches: [] as Array<{ cursor: number; batchId: string; operations: unknown[]; committedAt: string }> };
const OTHER_TAGS = [
  { label: "Chill", people: 14, path: "Mood / Chill" }, { label: "Late night", people: 9, path: "Vibes / Late night" },
  { label: "Electronic", people: 7, path: "Genre & Style / Electronic" }, { label: "Dreamy", people: 4, path: "Mood / Dreamy" },
  { label: "Focus", people: 2, path: "Mood / Focus" }, { label: "Driving", people: 2, path: "Activity / Driving" },
];
const hash = (value: string) => { let h = 2166136261; for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619); return h >>> 0; };

async function communityAnswer(url: URL, init: RequestInit | undefined): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;
  const body = (() => { try { return init?.body ? JSON.parse(String(init.body)) : null; } catch { return null; } })();
  let response: Response;
  if (path === "/api/v2/sync/capabilities") response = json(capabilities);
  else if (path === "/api/v2/library") response = json({ library: { counts: { annotations: 0, taxonomy: 0, appState: 0 }, devices: 1, lastCommittedAt: null, backupHealth: { protectedDomains: [] } } });
  else if (path === "/api/v2/sync/push") {
    const operations = Array.isArray(body?.operations) ? body.operations : [];
    community.head++;
    community.batches.push({ cursor: community.head, batchId: String(body?.batchId ?? community.head), operations, committedAt: new Date().toISOString() });
    response = json({ changes: operations, batchId: body?.batchId, projection: { complete: true } });
  } else if (path === "/api/v2/sync/pull") {
    const after = Number((body?.after ?? url.searchParams.get("after")) || 0);
    response = json({ headCursor: community.head, batches: community.batches.filter((batch) => batch.cursor > after).slice(0, 200) });
  } else if (path === "/api/v2/sync/ack") response = json({});
  else if (path === "/api/v2/sync/device-features") response = json({});
  else if (path === "/api/v2/sync/song-details") response = json({ items: [], hasMore: false });
  else if (path === "/api/v2/sync/now-playing-lookups") response = json({ filler: false, lookups: [] });
  else if (path === "/api/v2/sync/spotify-search-lookups") response = json({ filler: false, searches: [] });
  else if (path === "/api/v2/device-recovery/enroll") response = json({ methods: {} });
  else if (path === "/api/v2/sync/tagged-by-others" && OTHERS) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const items = (Array.isArray(body?.songs) ? body.songs as string[] : []).flatMap((id) => {
      const h = hash(id);
      if (h % 3 !== 0) return [];
      return [{ providerId: id, others: { people: 1 + (h % 30), peopleCapped: false, sample: ["ana", "sam", "lena"].slice(0, 1 + (h % 3)), tags: OTHER_TAGS.slice(h % 3, (h % 3) + 2 + (h % 4)) } }];
    });
    response = json({ items });
  } else if (path === "/api/v2/public/tagged-by-others-preview") response = json({ found: 0, songs: [] });
  else response = json({ error: "not_found" }, 404);
  state.community.push({ method, path, status: response.status, t: performance.now() });
  return response;
}

const SPOTIFY_HOST = /(^|\.)(spotify\.com|spotifycdn\.com|scdn\.co|spclient\.wg\.spotify\.com)$/;
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = input instanceof Request ? input.url : String(input);
  const url = new URL(raw, location.href);
  const merged: RequestInit | undefined = input instanceof Request ? { method: input.method, body: init?.body ?? (input.method !== "GET" ? await input.clone().text() : undefined), ...init } : init;
  if (url.origin === location.origin) {
    if (url.pathname.startsWith("/__fixture/")) state.fixtureRequests++;
    return originalFetch(input, init);
  }
  if (url.origin === COMMUNITY) return communityAnswer(url, merged);
  if (SPOTIFY_HOST.test(url.hostname)) {
    recordCall(`fetch:${url.hostname}${url.pathname.replace(/[A-Za-z0-9]{22}/g, ":id")}`, "spotify");
    return json({ error: { status: 404, message: "perf fixture" } }, 404);
  }
  state.blocked.push({ kind: "fetch", url: `${url.origin}${url.pathname}`, t: performance.now() });
  if (url.hostname.endsWith("posthog.com")) return json({ status: 1 });
  return json({ error: "blocked by perf fixture" }, 404);
};
// XMLHttpRequest (the Community tag catalog uses it): other origins are sent to a local 404 instead.
const originalXhrOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function open(this: XMLHttpRequest, method: string, target: string | URL, ...rest: unknown[]) {
  const url = new URL(String(target), location.href);
  if (url.origin !== location.origin) {
    state.blocked.push({ kind: "xhr", url: `${url.origin}${url.pathname}`, t: performance.now() });
    target = "/__fixture/xhr-blocked";
  }
  return (originalXhrOpen as (...args: unknown[]) => void).call(this, method, target, ...(rest.length ? rest : [true]));
} as typeof XMLHttpRequest.prototype.open;
navigator.sendBeacon = (url: string | URL) => { state.blocked.push({ kind: "beacon", url: String(url), t: performance.now() }); return true; };
class FixtureWebSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  readyState = 0; url: string; protocol = ""; extensions = ""; binaryType: BinaryType = "blob"; bufferedAmount = 0;
  onopen = null; onclose = null; onerror = null; onmessage = null;
  constructor(url: string | URL) { super(); this.url = String(url); state.blocked.push({ kind: "websocket", url: this.url, t: performance.now() }); }
  send() {}
  close() { this.readyState = 3; }
}
(window as unknown as { WebSocket: unknown }).WebSocket = FixtureWebSocket;
(window as unknown as { EventSource: unknown }).EventSource = class extends EventTarget {
  readyState = 0; constructor(url: string) { super(); state.blocked.push({ kind: "eventsource", url, t: performance.now() }); } close() {}
};

// ---------------------------------------------------------------------------------------------
// Recording Spicetify mock.
// ---------------------------------------------------------------------------------------------
async function spotify<T = unknown>(op: string, args: unknown[]): Promise<T> {
  const response = await originalFetch(`/__fixture/spotify?${fixtureQuery}`, { method: "POST", body: JSON.stringify({ op, args }) });
  state.fixtureRequests++;
  if (!response.ok) throw Object.assign(new Error(`Spotify fixture: ${op} failed`), { status: response.status });
  return response.json() as Promise<T>;
}
// Methods answered by the fake Spotify (counted as Spotify calls). Anything else is logged as unknown.
const remote = (api: string, methods: string[]) => Object.fromEntries(methods.map((method) => [method, (...args: unknown[]) => spotify(`${api}.${method}`, args)]));

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const hexToId = (hex: string) => { let n = BigInt(`0x${hex}`); let out = ""; while (n > 0n) { out = BASE62[Number(n % 62n)] + out; n /= 62n; } return out.padStart(22, "0"); };
const idToHex = (id: string) => { let n = 0n; for (const char of id) n = n * 62n + BigInt(BASE62.indexOf(char)); return n.toString(16).padStart(32, "0"); };
const uriParts = (uri: string) => { const parts = String(uri).split(":"); return { type: parts[1] ?? "", id: parts[parts.length - 1] ?? "" }; };
const URI = {
  Type: new Proxy({}, { get: (_target, key) => String(key).toLowerCase() }),
  fromString: (uri: string) => { const { type, id } = uriParts(uri); return { type, id, toURI: () => uri, toString: () => uri, getPath: () => `/${type}/${id}` }; },
  from: (uri: string) => URI.fromString(uri),
  hexToId, idToHex,
  isTrack: (uri: string) => String(uri).startsWith("spotify:track:"),
  isAlbum: (uri: string) => String(uri).startsWith("spotify:album:"),
  isArtist: (uri: string) => String(uri).startsWith("spotify:artist:"),
  isPlaylistV1OrV2: (uri: string) => /^spotify:(user:[^:]+:)?playlist:/.test(String(uri)),
  isLocal: (uri: string) => String(uri).startsWith("spotify:local:"),
  isLocalTrack: (uri: string) => String(uri).startsWith("spotify:local:"),
  isShow: () => false, isEpisode: () => false, isFolder: (uri: string) => String(uri).includes(":folder:"),
  trackURI: (id: string) => ({ toURI: () => `spotify:track:${id}`, toString: () => `spotify:track:${id}` }),
};

// History: Spotify's memory history (push/replace/listen/location).
const historyListeners = new Set<(location: unknown, action: string) => void>();
let historyLocation: { pathname: string; search: string; hash: string; state: unknown; key: string } = { pathname: "/tagify", search: "", hash: "", state: undefined, key: "initial" };
const historyEntries = [historyLocation];
const toLocation = (to: unknown, nextState?: unknown) => {
  if (typeof to === "string") { const url = new URL(to, "https://open.spotify.com"); return { pathname: url.pathname, search: url.search, hash: url.hash, state: nextState, key: Math.random().toString(36).slice(2) }; }
  const value = (to ?? {}) as { pathname?: string; search?: string; hash?: string; state?: unknown };
  return { pathname: value.pathname ?? historyLocation.pathname, search: value.search ?? "", hash: value.hash ?? "", state: value.state ?? nextState, key: Math.random().toString(36).slice(2) };
};
const History = {
  get location() { return historyLocation; },
  get entries() { return historyEntries; },
  get length() { return historyEntries.length; },
  action: "POP",
  listen(listener: (location: unknown, action: string) => void) { historyListeners.add(listener); return () => historyListeners.delete(listener); },
  push(to: unknown, nextState?: unknown) { historyLocation = toLocation(to, nextState); historyEntries.push(historyLocation); historyListeners.forEach((listener) => listener(historyLocation, "PUSH")); },
  replace(to: unknown, nextState?: unknown) { historyLocation = toLocation(to, nextState); historyEntries[historyEntries.length - 1] = historyLocation; historyListeners.forEach((listener) => listener(historyLocation, "REPLACE")); },
  goBack() { if (historyEntries.length > 1) { historyEntries.pop(); historyLocation = historyEntries[historyEntries.length - 1]; historyListeners.forEach((listener) => listener(historyLocation, "POP")); } },
  go() {}, block: () => () => {},
  createHref: (location: { pathname?: string }) => location?.pathname ?? "/",
};

// Player: a library song playing, songchange/onplaypause events.
const playerListeners = new Map<string, Set<(event?: unknown) => void>>();
const playerState: { data: Record<string, unknown> | null; playing: boolean } = { data: null, playing: false };
const setNowPlaying = (track: { uri: string; name?: string; artists?: string; albumName?: string; albumUri?: string; imageUrl?: string; durationMs?: number } | null) => {
  playerState.data = track ? {
    item: {
      uri: track.uri, type: "track", name: track.name ?? "", duration: { milliseconds: track.durationMs ?? 200_000 },
      album: { uri: track.albumUri ?? "", name: track.albumName ?? "", images: track.imageUrl ? [{ url: track.imageUrl }] : [] },
      artists: (track.artists ?? "").split(", ").map((name) => ({ name, uri: `spotify:artist:${hexToId(hash(name).toString(16).padStart(32, "0"))}` })),
      metadata: { title: track.name ?? "", artist_name: track.artists ?? "", album_title: track.albumName ?? "", album_uri: track.albumUri ?? "", image_url: track.imageUrl ?? "", duration: String(track.durationMs ?? 200_000) },
    },
    context: { uri: "spotify:collection:tracks", url: "", metadata: {} },
    isPaused: !playerState.playing, isBuffering: false, position: 0, duration: track.durationMs ?? 200_000,
    restrictions: {}, repeat: 0, shuffle: false, hasContext: true,
  } : null;
};
const firePlayer = (type: string) => playerListeners.get(type)?.forEach((listener) => listener({ type, data: playerState.data }));
const Player = {
  get data() { return playerState.data; },
  addEventListener(type: string, listener: (event?: unknown) => void) { if (!playerListeners.has(type)) playerListeners.set(type, new Set()); playerListeners.get(type)!.add(listener); },
  removeEventListener(type: string, listener: (event?: unknown) => void) { playerListeners.get(type)?.delete(listener); },
  isPlaying: () => playerState.playing,
  togglePlay: () => { playerState.playing = !playerState.playing; firePlayer("onplaypause"); },
  play: () => { playerState.playing = true; firePlayer("onplaypause"); },
  pause: () => { playerState.playing = false; firePlayer("onplaypause"); },
  playUri: (...args: unknown[]) => spotify("Player.playUri", args),
  getProgress: () => 0, getDuration: () => 200_000, getProgressPercent: () => 0,
  getVolume: () => 1, getMute: () => false, getRepeat: () => 0, getShuffle: () => false, getHeart: () => false,
  next: () => {}, back: () => {}, seek: () => {}, origin: {},
};

// Registered right-click items, so the driver can use them as Spotify's context menu would.
const contextMenuItems = new Set<ContextMenuItem>();
class ContextMenuItem {
  constructor(public name: unknown, public onClick: (uris: string[], uids?: string[], contextUri?: string) => unknown, public shouldAdd?: (uris: string[], uids?: string[], contextUri?: string) => boolean, public icon?: unknown, public disabled?: boolean) {}
  register() { contextMenuItems.add(this); } deregister() { contextMenuItems.delete(this); }
}
class TopbarButton { element = document.createElement("button"); constructor(public label: string) {} register() {} deregister() {} }
const localStorageApi = {
  get: (key: string) => localStorage.getItem(key),
  set: (key: string, value: string) => localStorage.setItem(key, value),
  remove: (key: string) => localStorage.removeItem(key),
  clear: () => localStorage.clear(),
};

const mock = {
  React, ReactDOM,
  ReactComponent: {},
  showNotification: (message: unknown, isError?: boolean) => {
    const notice = document.getElementById("notification");
    if (notice) { notice.textContent = String(message); notice.hidden = false; notice.dataset.error = String(!!isError); }
  },
  Locale: { getLocale: () => "en", getSmartlingLocale: () => "en-US", get: (key: string) => key },
  URI,
  Player,
  ContextMenu: { Item: ContextMenuItem, SubMenu: ContextMenuItem },
  Topbar: { Button: TopbarButton },
  Playbar: { Button: TopbarButton, Widget: TopbarButton },
  PopupModal: { display: () => {}, hide: () => {} },
  LocalStorage: localStorageApi,
  Keyboard: { registerShortcut: () => {}, _deregisterShortcut: () => {}, KEYS: {} },
  Mousetrap: Object.assign(() => ({ bind: () => {}, unbind: () => {} }), { bind: () => {}, unbind: () => {} }),
  SVGIcons: {},
  Config: { version: "2.40.0", current_theme: "", color_scheme: "", extensions: [], custom_apps: ["tagify"] },
  CosmosAsync: remote("CosmosAsync", ["get", "post", "put", "del", "patch", "head", "sub", "postSub", "request", "resolve"]),
  GraphQL: {
    Request: (definition: { name?: string }, variables?: unknown, context?: unknown) => spotify(`GraphQL.${definition?.name ?? "unknown"}`, [variables, context]),
    Definitions: new Proxy({} as Record<string, unknown>, {
      get: (target, key) => typeof key === "string" ? (target[key] ??= { name: key, operation: "query", operationName: key, sha256Hash: "perf" }) : undefined,
      has: (_target, key) => typeof key === "string",
    }),
    Context: {},
  },
  Platform: {
    username: "perf-fixture-user",
    version: "1.2.92.0",
    PlatformData: { app_platform: "OSX_ARM64", client_version_triple: "1.2.92", os_name: "osx", is_developer_mode: false },
    History,
    AuthorizationAPI: { getState: () => ({ token: { accessToken: "perf-access-token", accessTokenExpirationTimestampMs: Date.now() + 3_600_000 }, isAuthorized: true }) },
    UserAPI: { _user: { username: "perf-fixture-user", displayName: "Perf Fixture" }, ...remote("UserAPI", ["getUser"]) },
    ProductStateAPI: remote("ProductStateAPI", ["getValues"]),
    PlaylistAPI: remote("PlaylistAPI", ["getContents", "getMetadata", "add", "remove", "move", "updateDetails", "clearAttributes", "setAttributes", "getPlaylist", "resolvePlaylistFormatURI"]),
    RootlistAPI: remote("RootlistAPI", ["getContents", "createPlaylist", "remove", "add", "move", "createFolder", "renameFolder", "getPlaylists"]),
    LibraryAPI: remote("LibraryAPI", ["getTracks", "contains", "add", "remove", "getContents", "getAlbums", "getArtists", "getEpisodes", "getShows"]),
    PlaylistPermissionsAPI: remote("PlaylistPermissionsAPI", ["getBasePermission", "setBasePermission", "getMembers"]),
    PlayerAPI: { _state: {}, ...remote("PlayerAPI", ["play", "pause", "resume", "skipToNext", "skipToPrevious", "addToQueue", "getState"]) },
    LocalFilesAPI: remote("LocalFilesAPI", ["getTracks", "getIsEnabled"]),
    ClipboardAPI: { copy: async () => {} },
    Translations: {},
  },
};

const RAW_PATHS = new Set(["Spicetify.React", "Spicetify.ReactDOM", "Spicetify.GraphQL.Definitions", "Spicetify.Platform.History.location", "Spicetify.Player.data", "Spicetify.Platform.History.entries"]);
const IGNORED_KEYS = new Set(["then", "toJSON", "$$typeof", "constructor", "prototype", "__esModule", "valueOf", "toString", "length", "name", "nodeType", "asymmetricMatch"]);
const LOCAL_ROOTS = ["Spicetify.Platform.History", "Spicetify.Player.addEventListener", "Spicetify.Player.removeEventListener", "Spicetify.Player.data", "Spicetify.Player.isPlaying", "Spicetify.Player.get", "Spicetify.URI", "Spicetify.Locale", "Spicetify.showNotification", "Spicetify.LocalStorage", "Spicetify.ContextMenu", "Spicetify.Topbar", "Spicetify.Playbar", "Spicetify.PopupModal", "Spicetify.Keyboard", "Spicetify.Mousetrap", "Spicetify.Platform.AuthorizationAPI.getState", "Spicetify.GraphQL.Definitions"];
const kindOf = (path: string): CallKind => LOCAL_ROOTS.some((root) => path.startsWith(root)) ? "local" : "spotify";
const proxies = new WeakMap<object, unknown>();
function instrument<T extends object>(path: string, target: T): T {
  if (proxies.has(target)) return proxies.get(target) as T;
  const proxy = new Proxy(target, {
    get(object, key, receiver) {
      if (typeof key === "symbol" || IGNORED_KEYS.has(key)) return Reflect.get(object, key, receiver);
      const childPath = `${path}.${key}`;
      if (!(key in object)) { bump(state.unknown, childPath); return undefined; }
      const value = Reflect.get(object, key, receiver);
      if (RAW_PATHS.has(childPath) || value === null || (typeof value !== "object" && typeof value !== "function")) return value;
      if (typeof value === "function") {
        if (proxies.has(value)) return proxies.get(value);
        const wrapped = new Proxy(value, {
          apply(fn, thisArg, args) { recordCall(childPath, kindOf(childPath)); return Reflect.apply(fn, thisArg === proxy ? object : thisArg, args); },
          construct(fn, args, newTarget) { recordCall(`new ${childPath}`, "local"); return Reflect.construct(fn, args, newTarget === wrapped ? fn : newTarget); },
        });
        proxies.set(value, wrapped);
        return wrapped;
      }
      if (Array.isArray(value) || value instanceof Node) return value;
      return instrument(childPath, value);
    },
    has: (object, key) => { if (typeof key === "string" && !(key in object)) bump(state.unknown, `${path}.${key} (in)`); return key in object; },
  });
  proxies.set(target, proxy);
  return proxy;
}

// ---------------------------------------------------------------------------------------------
// Driver API (window.__perf).
// ---------------------------------------------------------------------------------------------
const countsBy = <T,>(items: T[], key: (item: T) => string) => { const out: Record<string, number> = {}; for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1; return out; };
const mapObject = (map: Map<string, number>) => Object.fromEntries([...map].sort((a, b) => b[1] - a[1]));
function snapshot() {
  const since = state.since;
  const calls = state.calls.filter((call) => call.t >= since);
  const spotifyCalls = calls.filter((call) => call.kind === "spotify");
  const longTasks = state.longTasks.filter((task) => task.start >= since);
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
  const app = globalThis as typeof globalThis & { tagifyRequestStats?: () => unknown; __TAGIFY_DEBUG__?: unknown };
  let requestStats: unknown = null;
  try { requestStats = app.tagifyRequestStats?.() ?? null; } catch (error) { requestStats = String(error); }
  return {
    now: performance.now(), since,
    spotifyCalls: spotifyCalls.length,
    spotifyCallsByMethod: countsBy(spotifyCalls, (call) => call.path.replace(/^Spicetify\./, "")),
    spotifyCallTimes: spotifyCalls.slice(0, 200).map((call) => [call.path.replace(/^Spicetify\./, ""), Math.round(call.t)]),
    localCalls: calls.length - spotifyCalls.length,
    localCallsByMethod: countsBy(calls.filter((call) => call.kind === "local"), (call) => call.path.replace(/^Spicetify\./, "")),
    unknownSpicetifyPaths: mapObject(state.unknown),
    idb: { transactions: state.idb.transactions, writesCommitted: state.idb.writesCommitted, opens: state.idb.opens, byStoreMode: mapObject(state.idb.byStoreMode), ops: mapObject(state.idb.ops) },
    timers: { ...state.timers },
    longTasks: { count: longTasks.length, totalMs: Math.round(longTasks.reduce((sum, task) => sum + task.duration, 0)), maxMs: Math.round(Math.max(0, ...longTasks.map((task) => task.duration))), list: longTasks.slice(0, 50).map((task) => [Math.round(task.start), Math.round(task.duration)]) },
    community: { count: state.community.filter((request) => request.t >= since).length, byPath: countsBy(state.community.filter((request) => request.t >= since), (request) => `${request.method} ${request.path} ${request.status}`) },
    blocked: countsBy(state.blocked.filter((entry) => entry.t >= since), (entry) => `${entry.kind} ${entry.url}`),
    fixtureRequests: state.fixtureRequests,
    syncStatus: state.syncStatus.filter((entry) => entry.t >= since).map((entry) => [entry.status, Math.round(entry.t)]),
    errors: state.errors.slice(0, 40),
    heap: memory ? { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize } : null,
    domNodes: document.getElementsByTagName("*").length,
    trackRows: document.querySelectorAll('[id^="track-item-spotify:"]').length,
    marks: Object.fromEntries(performance.getEntriesByType("mark").map((mark) => [mark.name, Math.round(mark.startTime)])),
    requestStats,
    debugAvailable: !!app.__TAGIFY_DEBUG__,
  };
}
function reset() {
  // Counters that are maps restart from zero; time-stamped lists are filtered by `since`.
  state.since = performance.now();
  state.unknown.clear();
  state.idb.transactions = 0; state.idb.opens = 0; state.idb.writesCommitted = 0; state.idb.byStoreMode.clear(); state.idb.ops.clear();
  for (const key of Object.keys(state.timers) as Array<keyof typeof state.timers>) state.timers[key] = 0;
  state.fixtureRequests = 0;
  state.errors.length = 0;
}
let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
Object.defineProperty(document, "hidden", { configurable: true, get: () => visibility === "hidden" });
let focused = true;
Object.defineProperty(document, "hasFocus", { configurable: true, value: () => focused });
async function songChange(uri?: string) {
  const next = uri ?? (await spotify<{ uri: string }>("Fixture.randomTrack", [])).uri;
  const track = await spotify<Parameters<typeof setNowPlaying>[0]>("Fixture.track", [next]);
  setNowPlaying(track);
  firePlayer("songchange");
  return next;
}
// Input timing: when the browser created the last trusted input event (Playwright's click/keys).
let lastInputAt = 0;
for (const type of ["pointerdown", "keydown", "wheel"]) window.addEventListener(type, (event) => { if (event.isTrusted) lastInputAt = event.timeStamp; }, { capture: true, passive: true });
const perf = {
  snapshot, reset, songChange,
  lastInputAt: () => lastInputAt,
  /** Milliseconds since the page last did visible background work (long task, Spotify call, IndexedDB transaction). */
  quietFor() {
    const lastTask = state.longTasks.reduce((latest, task) => Math.max(latest, task.start + task.duration), 0);
    const lastCall = state.calls.length ? state.calls[state.calls.length - 1].t : 0;
    return performance.now() - Math.max(lastTask, lastCall, state.idb.lastTransactionAt);
  },
  lastWriteAt: (store: string) => state.idb.lastWriteAt.get(store) ?? 0,
  writesCommitted: () => state.idb.writesCommitted,
  /** Page time of the latest recorded call whose path ends with `suffix` (0 when none). */
  lastCallAt(suffix: string) {
    for (let index = state.calls.length - 1; index >= 0; index--) if (state.calls[index].path.endsWith(suffix)) return state.calls[index].t;
    return 0;
  },
  /** Uses a registered context-menu item the way Spotify does on right-click. */
  contextMenu(name: string, uris: string[], contextUri?: string) {
    const item = [...contextMenuItems].find((entry) => entry.name === name);
    if (!item) throw new Error(`No context menu item named ${name}`);
    if (item.shouldAdd && !item.shouldAdd(uris, [], contextUri)) throw new Error(`${name} is not offered for these items`);
    return item.onClick(uris, [], contextUri);
  },
  contextMenuNames: () => [...contextMenuItems].map((item) => String(item.name)),
  setHidden(hidden: boolean) {
    visibility = hidden ? "hidden" : "visible"; focused = !hidden;
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event(hidden ? "blur" : "focus"));
  },
  syncNow: () => (window as unknown as { TagifySync?: { syncNow: () => Promise<unknown> } }).TagifySync?.syncNow(),
  syncStatusNow: () => (window as unknown as { TagifySync?: { getStatus: () => unknown } }).TagifySync?.getStatus() ?? null,
  history: History,
  mounted: false,
};
Object.assign(window, { __perf: perf });

// ---------------------------------------------------------------------------------------------
// Boot like Spicetify: Spotify's globals exist, every extension bundle starts (each waits for
// Spicetify.React), then Tagify's page renders the app's default export.
// ---------------------------------------------------------------------------------------------
localStorage.setItem("tagify:sync:account-id", ACCOUNT_ID);
// A long-time user with thousands of tagged songs has already seen and closed the one-time
// "power user" thank-you modal (it opens when a save crosses 300 tagged songs).
if (!localStorage.getItem("tagify:powerUserModal")) localStorage.setItem("tagify:powerUserModal", JSON.stringify({ hasDismissed: true, dismissedAt: "2026-06-01T00:00:00.000Z" }));
if (SYNC || OTHERS) {
  localStorage.setItem("tagify:sync:configuration", JSON.stringify(syncConfiguration));
  localStorage.setItem(`tagify:sync-capabilities:${packageJson.version}:notes-v1:merge-v2:${COMMUNITY}`, JSON.stringify({ cachedAt: Date.now(), value: capabilities }));
  // One device, so Supabase Realtime is not wanted (the socket is stubbed either way).
  localStorage.setItem(`tagify:sync:live-sync:${LIBRARY_ID}`, JSON.stringify({ realtime: false, at: Date.now() }));
} else {
  localStorage.removeItem("tagify:sync:configuration");
}
if (params.get("view")) localStorage.setItem("tagify:lastActiveView", String(params.get("view")));

async function loadScript(src: string) {
  const script = document.createElement("script");
  script.src = src;
  const loaded = new Promise((resolve, reject) => { script.onload = resolve; script.onerror = () => reject(new Error(`Could not load ${src}`)); });
  document.head.append(script);
  return loaded;
}
async function boot() {
  const manifest = await originalFetch("/manifest.json").then((response) => response.json()) as { extensions: string[] };
  if (NOW_PLAYING) {
    const track = await spotify<Parameters<typeof setNowPlaying>[0]>("Fixture.nowPlaying", []);
    setNowPlaying(track);
    playerState.playing = true;
  }
  (window as unknown as { Spicetify: unknown }).Spicetify = instrument("Spicetify", mock);
  performance.mark("extensions:start");
  for (const name of manifest.extensions) await loadScript(`/ext/${name}`);
  performance.mark("extensions:loaded");
  if (params.get("noapp") === "1") return;
  await loadScript("/app.js");
  performance.mark("app:script");
  // app.js ends with `const render=()=>tagify.default();`, a global lexical binding like Spotify sees.
  const render = (0, eval)("render") as () => React.ReactElement;
  const container = document.getElementById("app-root")!;
  // Spotify renders a custom app's render() inside its own main view.
  function SpicetifyCustomAppRoute() { return render(); }
  const firstRows = new MutationObserver(() => {
    if (document.querySelector('[id^="track-item-spotify:"]')) { performance.mark("app:firstRows"); firstRows.disconnect(); }
  });
  firstRows.observe(container, { childList: true, subtree: true });
  createRoot(container).render(React.createElement(SpicetifyCustomAppRoute));
  performance.mark("app:mount");
  perf.mounted = true;
}
boot().catch((error) => { state.errors.push(`boot: ${String(error?.stack ?? error)}`); performance.mark("boot:failed"); });
