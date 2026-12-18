// Performance-audit server: the real Tagify app and extension bundles, built like the shipped
// Spicetify build, behind a recording Spicetify mock (fixtures/perf-audit.tsx) and a fake Spotify
// that answers from a generated library (fixtures/perf-library.ts). No Spotify, Community or user
// data is touched, and nothing is written into the installed Spotify.
//
// Run:  node scripts/tests/perf-audit.mjs [port] [--minify] [--dev]
//       then open /?seed-library=1&songs=50000 once (seeds IndexedDB), then /?songs=50000.
// The driver (perf-audit.run.mjs) imports startPerfServer() instead.
//
// Build settings mirror spicetify-creator (node_modules/spicetify-creator/dist/scripts.js):
// platform browser, bundle, globalName "tagify", react/react-dom read from Spicetify.React and
// Spicetify.ReactDOM, not minified, and esbuild's own process.env.NODE_ENV default (which is
// "development" for an unminified browser build, exactly what ships). React itself is Spotify's
// production build, so the fixture bundles React with NODE_ENV=production unless --dev is given.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const require = createRequire(import.meta.url);
const { build } = createRequire(createRequire(require.resolve("vitest")).resolve("vite"))("esbuild");
const project = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const fixtures = resolve(project, "scripts/tests/fixtures");
// TAGIFY_PERF_SOURCE=<another checkout's packages/tagify-secret> measures that checkout's app and
// extensions with this checkout's harness, fixtures and seed (for before/after comparisons).
const source = process.env.TAGIFY_PERF_SOURCE ? resolve(process.env.TAGIFY_PERF_SOURCE) : project;
const tsconfig = resolve(source, "tsconfig.json");

// Every file directly in src/extensions is its own extension bundle, in the order Spicetify's
// manifest lists them (spicetify-creator buildCustomApp.js: glob extensions/*(*.ts|*.tsx|*.js|*.jsx)).
const extensionEntries = readdirSync(resolve(source, "src/extensions"))
  .filter((name) => /\.(ts|tsx|js|jsx)$/.test(name) && !name.endsWith(".d.ts"))
  .sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));

const spicetifyGlobals = {
  name: "spicetify-react-globals",
  setup(builder) {
    builder.onResolve({ filter: /^react(-dom)?$/ }, ({ path }) => ({ path, namespace: "spicetify-global" }));
    builder.onLoad({ filter: /.*/, namespace: "spicetify-global" }, ({ path }) => ({
      contents: `module.exports = Spicetify.${path === "react" ? "React" : "ReactDOM"};`, loader: "js",
    }));
  },
};

async function bundleAll({ minify = false, dev = false } = {}) {
  const started = performance.now();
  // External source maps (never referenced by the page) let the driver name hot functions by source file.
  const shared = { bundle: true, write: false, platform: "browser", tsconfig, minify, logLevel: "silent", sourcemap: "external", sourcesContent: false, loader: { ".svg": "text", ".png": "dataurl" } };
  const appEntry = resolve(fixtures, ".perf-app-entry.tsx");
  const [fixture, seed, app, extensions] = await Promise.all([
    build({ ...shared, entryPoints: [resolve(fixtures, "perf-audit.tsx")], format: "iife", outdir: "/out", minify: false,
      define: { "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production") } }),
    build({ ...shared, entryPoints: [resolve(fixtures, "perf-seed.ts")], format: "iife", outdir: "/out", minify: false }),
    build({ ...shared, stdin: { contents: `import App from ${JSON.stringify(resolve(source, "src/app.tsx"))};\nimport React from "react";\nexport default function render() { return <App />; }`, loader: "tsx", resolveDir: source, sourcefile: basename(appEntry) },
      format: "iife", globalName: "tagify", outdir: "/out", plugins: [spicetifyGlobals] }),
    build({ ...shared, entryPoints: extensionEntries.map((name) => resolve(source, "src/extensions", name)), format: "iife", globalName: "tagify", outdir: "/out/ext", plugins: [spicetifyGlobals] }),
  ]);
  const files = new Map();
  const sourceMaps = new Map();
  const put = (path, text, type) => files.set(path, { text, type });
  const maps = new Map();
  const mapFor = (outputPath) => sourceMaps.get(`${outputPath}.map`);
  for (const result of [fixture, seed, app, extensions]) result.outputFiles = result.outputFiles.filter((file) => !file.path.endsWith(".map") || (sourceMaps.set(file.path, file.text), false));
  for (const file of fixture.outputFiles) {
    put(file.path.endsWith(".css") ? "/fixture.css" : "/fixture.js", file.text, file.path.endsWith(".css") ? "text/css" : "text/javascript");
    if (file.path.endsWith(".js")) maps.set("/fixture.js", { map: mapFor(file.path), lineOffset: 0 });
  }
  for (const file of seed.outputFiles) if (file.path.endsWith(".js")) put("/seed.js", file.text, "text/javascript");
  for (const file of app.outputFiles) {
    if (file.path.endsWith(".css")) put("/app.css", file.text, "text/css");
    // What spicetify-creator appends to index.js.
    else { put("/app.js", `${file.text}const render=()=>tagify.default();\n`, "text/javascript"); maps.set("/app.js", { map: mapFor(file.path), lineOffset: 0 }); }
  }
  const extensionNames = [];
  for (const file of extensions.outputFiles) {
    const name = basename(file.path);
    if (name.endsWith(".css")) { put(`/ext/${name}`, file.text, "text/css"); continue; }
    extensionNames.push(name);
    maps.set(`/ext/${name}`, { map: mapFor(file.path), lineOffset: 4 });
    // spicetify-creator wraps every extension so it waits for Spotify's React.
    put(`/ext/${name}`, `(async function() {\n  while (!Spicetify.React || !Spicetify.ReactDOM) {\n    await new Promise(resolve => setTimeout(resolve, 10));\n  }\n  ${file.text}\n})();`, "text/javascript");
  }
  const order = extensionEntries.map((name) => name.replace(/\.(ts|tsx|jsx)$/, ".js"));
  extensionNames.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  put("/manifest.json", JSON.stringify({ extensions: extensionNames }), "application/json");
  const sizes = Object.fromEntries([...files].map(([path, file]) => [path, file.text.length]));
  return { files, maps, sizes, buildMs: Math.round(performance.now() - started) };
}

async function loadFixtureModule() {
  const result = await build({ entryPoints: [resolve(fixtures, "perf-library.ts")], bundle: true, write: false, format: "esm", platform: "node", tsconfig, logLevel: "silent" });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

// ---------------------------------------------------------------------------------------------
// Fake Spotify, answered from the generated library.
// ---------------------------------------------------------------------------------------------
function createSpotifyWorld(fixture) {
  const { library } = fixture;
  // Playlist contents change when Tagify writes to them; each run starts from the generated copy.
  const spotify = { ...fixture.spotify, playlistTracks: Object.fromEntries(Object.entries(fixture.spotify.playlistTracks).map(([id, uris]) => [id, [...uris]])) };
  const writes = [];
  // Spotify's playlist version changes with every edit, also one that keeps the song count.
  const revisions = new Map();
  const edited = (id) => revisions.set(id, (revisions.get(id) ?? 0) + 1);
  const artistByName = new Map();
  for (const [uri, name] of Object.entries(spotify.artistNames)) if (!artistByName.has(name)) artistByName.set(name, uri);
  const artistUri = (name) => artistByName.get(name) ?? `spotify:artist:${Buffer.from(name).toString("hex").padEnd(22, "0").slice(0, 22)}`;
  const trackUris = Object.keys(library.tracks);
  const liked = new Set(spotify.likedSongs);
  const image = (track) => track.albumImageUrl ? [{ url: track.albumImageUrl, width: 300, height: 300 }] : [];
  const artistsOf = (track) => (track.artists ?? "").split(", ").filter(Boolean);
  const item = (uri) => {
    const track = library.tracks[uri] ?? { name: "Unknown", artists: "Unknown", albumName: "Unknown", albumUri: null, durationMs: 200_000 };
    return {
      uri, link: uri, type: "track", name: track.name, isPlayable: true, isLocal: false,
      artists: artistsOf(track).map((name) => ({ name, uri: artistUri(name), type: "artist" })),
      album: { name: track.albumName, uri: track.albumUri, type: "album", images: image(track) },
      duration: { milliseconds: track.durationMs ?? 200_000 }, addedAt: { isoString: new Date(track.dateCreated ?? 0).toISOString() },
    };
  };
  const page = (uris, options = {}) => {
    const offset = Number(options.offset ?? 0), limit = Number(options.limit ?? uris.length);
    return { items: uris.slice(offset, offset + limit).map(item), offset, limit, totalLength: uris.length };
  };
  const playlistIdOf = (uri) => String(uri).split(":").pop();
  const playlistName = (id) => library.playlists[`spotify:playlist:${id}`]?.name ?? library.smartPlaylists.find((playlist) => playlist.playlistId === id)?.playlistName ?? "Playlist";
  const trackUnion = (uri) => {
    const track = library.tracks[uri];
    if (!track) return null;
    const artists = artistsOf(track).map((name) => ({ uri: artistUri(name), profile: { name } }));
    return {
      __typename: "Track", uri, name: track.name, playcount: "123456", duration: { totalMilliseconds: track.durationMs ?? 200_000 },
      albumOfTrack: { uri: track.albumUri, name: track.albumName, date: { isoString: `${track.releaseDate ?? "2020"}${String(track.releaseDate ?? "2020").length === 4 ? "-01-01" : ""}T00:00:00Z`, precision: "DAY" }, coverArt: { sources: image(track) } },
      firstArtist: { items: artists.slice(0, 1) }, otherArtists: { items: artists.slice(1) }, artists: { items: artists },
    };
  };
  const nowPlaying = (uri) => {
    const track = library.tracks[uri];
    return { uri, name: track?.name, artists: track?.artists, albumName: track?.albumName, albumUri: track?.albumUri, imageUrl: track?.albumImageUrl, durationMs: track?.durationMs };
  };
  const albumTracks = new Map();
  for (const uri of trackUris) {
    const albumUri = library.tracks[uri].albumUri;
    if (!albumTracks.has(albumUri)) albumTracks.set(albumUri, []);
    albumTracks.get(albumUri).push(uri);
  }
  const albumUnion = (uri) => {
    const tracks = albumTracks.get(uri) ?? [];
    const first = library.tracks[tracks[0]];
    const saved = library.playlists[uri];
    const name = first?.albumName ?? saved?.name ?? "Album";
    const artistName = artistsOf(first ?? { artists: saved?.ownerName ?? "" })[0] ?? "Artist";
    return {
      __typename: "Album", uri, name, type: "ALBUM", date: { isoString: `${String(first?.releaseDate ?? "2020").slice(0, 4)}-01-01T00:00:00Z`, precision: "YEAR" },
      coverArt: { sources: first ? image(first) : [] }, artists: { items: [{ uri: artistUri(artistName), profile: { name: artistName } }] },
      tracksV2: { totalCount: tracks.length, items: tracks.map((trackUri, index) => { const trackUnionValue = trackUnion(trackUri); return { uid: String(index), track: { ...trackUnionValue, trackNumber: index + 1, discNumber: 1, artists: trackUnionValue.artists } }; }) },
      discs: { items: [{ number: 1, tracks: { totalCount: tracks.length } }] },
    };
  };
  let random = 7;
  const unknown = new Map();
  const handlers = {
    "Fixture.nowPlaying": () => nowPlaying(spotify.nowPlaying),
    "Fixture.track": (uri) => nowPlaying(uri),
    "Fixture.randomTrack": () => { random = (random * 48271) % 2147483647; return { uri: trackUris[random % trackUris.length] }; },
    "LibraryAPI.getTracks": (options) => page(spotify.likedSongs, options),
    "LibraryAPI.contains": (...uris) => uris.flat().map((uri) => liked.has(uri)),
    "LibraryAPI.add": () => ({}), "LibraryAPI.remove": () => ({}),
    "PlaylistAPI.getContents": (uri, options) => page(spotify.playlistTracks[playlistIdOf(uri)] ?? [], options),
    "PlaylistAPI.getMetadata": (uri) => {
      const id = playlistIdOf(uri), tracks = spotify.playlistTracks[id] ?? [];
      return { uri: `spotify:playlist:${id}`, name: playlistName(id), description: "", owner: { displayName: spotify.owner, username: spotify.owner, uri: `spotify:user:${spotify.owner}` }, images: [], totalLength: tracks.length, snapshotId: `perf-snapshot-${id}-r${revisions.get(id) ?? 0}`, permissions: { canEdit: true } };
    },
    "PlaylistAPI.add": (uri, uris) => {
      const id = playlistIdOf(uri), list = (spotify.playlistTracks[id] ??= []);
      list.push(...(Array.isArray(uris) ? uris : [uris]).map(String));
      edited(id);
      writes.push({ op: "add", id, count: Array.isArray(uris) ? uris.length : 1 });
      return {};
    },
    "PlaylistAPI.remove": (uri, items) => {
      const id = playlistIdOf(uri), gone = new Set((Array.isArray(items) ? items : [items]).map((entry) => typeof entry === "string" ? entry : entry?.uri));
      spotify.playlistTracks[id] = (spotify.playlistTracks[id] ?? []).filter((trackUri) => !gone.has(trackUri));
      edited(id);
      writes.push({ op: "remove", id, count: gone.size });
      return {};
    },
    "PlaylistAPI.updateDetails": () => ({}), "PlaylistAPI.move": () => ({}),
    "RootlistAPI.getContents": () => ({ items: Object.keys(spotify.playlistTracks).map((id) => ({ type: "playlist", uri: `spotify:playlist:${id}`, name: playlistName(id), owner: { username: spotify.owner, displayName: spotify.owner }, totalLength: spotify.playlistTracks[id].length })), totalLength: Object.keys(spotify.playlistTracks).length }),
    "RootlistAPI.createPlaylist": () => `spotify:playlist:perfnew${Date.now().toString(36).padStart(15, "0")}`,
    "PlaylistPermissionsAPI.getBasePermission": () => ({ permissionLevel: "BLOCKED" }), "PlaylistPermissionsAPI.setBasePermission": () => ({}),
    "UserAPI.getUser": () => ({ username: spotify.owner, displayName: "Perf Fixture", uri: `spotify:user:${spotify.owner}` }),
    "ProductStateAPI.getValues": () => ({ catalogue: "premium", type: "premium" }),
    "Player.playUri": () => ({}),
    "GraphQL.getTrack": (variables) => ({ data: { trackUnion: trackUnion(variables?.uri) } }),
    "GraphQL.getAlbum": (variables) => ({ data: { albumUnion: albumUnion(variables?.uri) } }),
    "GraphQL.getAlbumNameAndTracks": (variables) => ({ data: { albumUnion: albumUnion(variables?.uri) } }),
    "GraphQL.albumMetadata": (variables) => ({ data: { albumUnion: albumUnion(variables?.uri) } }),
    "GraphQL.queryAlbumTracks": (variables) => ({ data: { albumUnion: albumUnion(variables?.uri) } }),
    "GraphQL.queryAlbumTrackUris": (variables) => ({ data: { albumUnion: albumUnion(variables?.uri) } }),
    "CosmosAsync.get": (url) => {
      const path = new URL(url, "https://api.spotify.com").pathname;
      if (path === "/v1/me") return { id: spotify.owner, display_name: "Perf Fixture" };
      if (path === "/v1/me/playlists") return { items: Object.keys(spotify.playlistTracks).map((id) => ({ id, name: playlistName(id), owner: { id: spotify.owner }, snapshot_id: `perf-${id}`, description: "", items: { total: spotify.playlistTracks[id].length } })), next: null };
      const match = path.match(/^\/v1\/playlists\/([^/]+)\/(items|tracks)$/);
      if (match) return { items: (spotify.playlistTracks[match[1]] ?? []).slice(0, 100).map((uri) => ({ item: { uri }, track: { uri } })), next: null };
      if (path === "/v1/me/tracks") return { items: spotify.likedSongs.slice(0, 50).map((uri) => ({ added_at: "2026-01-01T00:00:00Z", track: { uri } })), next: null };
      return {};
    },
  };
  return {
    answer(op, args) {
      const handler = handlers[op];
      if (handler) return { status: 200, body: handler(...(args ?? [])) };
      unknown.set(op, (unknown.get(op) ?? 0) + 1);
      // GraphQL operations Tagify uses rarely (album/artist pages) get an empty answer.
      if (op.startsWith("GraphQL.")) return { status: 200, body: { data: {} } };
      return { status: 200, body: {} };
    },
    unknown,
    writes,
    playlistTracks: (id) => spotify.playlistTracks[id] ? [...spotify.playlistTracks[id]] : null,
    /** A change made in Spotify itself (by hand, or on a phone): Tagify's page makes no call for it. */
    handEdit({ op, playlistId, uri }) {
      const list = spotify.playlistTracks[playlistId];
      if (!list || typeof uri !== "string") return { error: "unknown playlist or song" };
      if (op === "add") list.push(uri);
      else if (op === "remove") spotify.playlistTracks[playlistId] = list.filter((item) => item !== uri);
      else return { error: "op must be add or remove" };
      edited(playlistId);
      writes.push({ op: `hand-${op}`, id: playlistId, count: 1 });
      return { size: spotify.playlistTracks[playlistId].length, revision: revisions.get(playlistId) };
    },
  };
}

const PAGE_STYLE = `:root{--spice-text:#fff;--spice-subtext:#b3b3b3;--spice-main:#121212;--spice-main-elevated:#242424;--spice-highlight:#1a1a1a;--spice-highlight-elevated:#2a2a2a;--spice-card:#282828;--spice-button:#1db954;--spice-button-active:#1ed760;--spice-button-disabled:#535353;--spice-tab-active:#333;--spice-misc:#7f7f7f;--spice-notification:#4687d6;--spice-notification-error:#e22134;--spice-shadow:#000;--spice-selected-row:#fff;--spice-player:#181818;--spice-sidebar:#000;--spice-rgb-text:255,255,255;--spice-rgb-subtext:179,179,179;--spice-rgb-main:18,18,18;--spice-rgb-button:29,185,84;--spice-font:-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif}
*,*::before,*::after{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;background:#000;color:#fff;font:14px var(--spice-font)}button,input,select,textarea{font-family:inherit}
.Root__top-container{display:grid;grid-template-columns:280px 1fr;grid-template-rows:1fr 72px;height:100vh;gap:8px;padding:8px}
.Root__nav-bar{background:#121212;border-radius:8px}.Root__now-playing-bar{grid-column:1/3;background:#000}
.Root__main-view{background:#121212;border-radius:8px;overflow:hidden;position:relative}
.main-view-container__scroll-node{height:100%;overflow-y:auto;overflow-x:hidden}
#notification{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#4687d6;color:#fff;padding:10px 16px;border-radius:8px;font-weight:600;z-index:100000}#notification[data-error=true]{background:#e22134}`;
const coverColors = ["#3a506b", "#5c2a9d", "#1d7874", "#9c3d54", "#b8860b", "#2f4f4f"];

export async function startPerfServer({ port = 4390, minify = false, dev = false, quiet = false } = {}) {
  const fixtureModule = await loadFixtureModule();
  let bundles = await bundleAll({ minify, dev });
  if (!quiet) console.error(`Built app + ${bundles.files.size} files in ${bundles.buildMs} ms (minify=${minify}, react=${dev ? "development" : "production"})`);
  const fixtures = new Map();
  const fixtureFor = (url) => {
    const songs = Number(url.searchParams.get("songs") || 50_000), seed = Number(url.searchParams.get("seed") || 1);
    const largeSmartPlaylists = url.searchParams.get("smartAdd") === "1";
    const key = `${songs}:${seed}:${largeSmartPlaylists}`;
    if (!fixtures.has(key)) {
      const fixture = fixtureModule.createPerfFixture({ songs, seed, largeSmartPlaylists });
      fixtures.set(key, { fixture, world: createSpotifyWorld(fixture), libraryJson: null });
    }
    return fixtures.get(key);
  };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", "http://localhost");
      const send = (status, type, body) => { response.writeHead(status, { "content-type": type, "cache-control": "no-store" }); response.end(body); };
      if (url.pathname === "/__fixture/library") {
        const entry = fixtureFor(url);
        entry.libraryJson ??= JSON.stringify({ library: entry.fixture.library, notes: entry.fixture.notes, summary: entry.fixture.summary });
        return send(200, "application/json", entry.libraryJson);
      }
      if (url.pathname === "/__fixture/spotify") {
        let body = "";
        for await (const chunk of request) body += chunk;
        const { op, args } = JSON.parse(body || "{}");
        const answer = fixtureFor(url).world.answer(op, args);
        return send(answer.status, "application/json", JSON.stringify(answer.body ?? null));
      }
      if (url.pathname === "/__fixture/unknown-spotify-ops") {
        return send(200, "application/json", JSON.stringify(Object.fromEntries(fixtureFor(url).world.unknown)));
      }
      if (url.pathname === "/__fixture/summary") return send(200, "application/json", JSON.stringify(fixtureFor(url).fixture.summary));
      if (url.pathname === "/__fixture/fingerprint") {
        const entry = fixtureFor(url);
        entry.libraryJson ??= JSON.stringify({ library: entry.fixture.library, notes: entry.fixture.notes, summary: entry.fixture.summary });
        return send(200, "text/plain", createHash("sha1").update(entry.libraryJson).digest("hex").slice(0, 12));
      }
      if (url.pathname === "/__fixture/reset") {
        const entry = fixtureFor(url);
        entry.world = createSpotifyWorld(entry.fixture);
        return send(200, "application/json", "{}");
      }
      if (url.pathname === "/__fixture/uris") {
        // Library songs for bulk actions: `count` songs starting at `offset`, spread across the library.
        const uris = Object.keys(fixtureFor(url).fixture.library.tracks);
        const count = Number(url.searchParams.get("count") || 500), step = Math.max(1, Math.floor(uris.length / count));
        const offset = Number(url.searchParams.get("offset") || 0);
        return send(200, "application/json", JSON.stringify(Array.from({ length: Math.min(count, uris.length) }, (_, i) => uris[(offset + i * step) % uris.length])));
      }
      if (url.pathname === "/__fixture/spotify-writes") return send(200, "application/json", JSON.stringify(fixtureFor(url).world.writes));
      if (url.pathname === "/__fixture/smart-add") return send(200, "application/json", JSON.stringify(fixtureFor(url).fixture.smartAdd ?? null));
      if (url.pathname === "/__fixture/hand-edit") {
        // ?op=add|remove&playlist=<id>&uri=<song>: changes the fake Spotify playlist the way an edit
        // in Spotify itself would, without the page knowing.
        const result = fixtureFor(url).world.handEdit({ op: url.searchParams.get("op"), playlistId: url.searchParams.get("playlist"), uri: url.searchParams.get("uri") });
        return send(result.error ? 400 : 200, "application/json", JSON.stringify(result));
      }
      if (url.pathname === "/__fixture/playlist") {
        const list = fixtureFor(url).world.playlistTracks(url.searchParams.get("playlist"));
        return send(list ? 200 : 404, "application/json", JSON.stringify(list));
      }
      if (url.pathname === "/__rebuild") { bundles = await bundleAll({ minify, dev }); return send(200, "application/json", JSON.stringify({ buildMs: bundles.buildMs, sizes: bundles.sizes })); }
      if (url.pathname === "/__sizes") return send(200, "application/json", JSON.stringify(bundles.sizes));
      if (url.pathname.startsWith("/cover/")) {
        const id = url.pathname.slice(7).replace(/\.svg$/, "");
        const color = coverColors[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % coverColors.length];
        response.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
        return response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${color}"/><text x="20" y="160" font-size="28" fill="#fff">${id.slice(0, 6)}</text></svg>`);
      }
      const file = bundles.files.get(url.pathname);
      if (file) return send(200, file.type, file.text);
      if (url.pathname !== "/") return send(404, "text/plain", "not found");
      if (url.searchParams.get("seed-library") === "1") {
        return send(200, "text/html", `<!doctype html><meta charset="utf-8"><title>Seeding perf library</title><pre id="status">Starting…</pre><script src="/seed.js"></script>`);
      }
      // Spicetify loads the custom app's style.css; extension bundles' CSS files are not loaded.
      const css = ["/app.css"].filter((path) => bundles.files.has(path));
      return send(200, "text/html", `<!doctype html><html><head><meta charset="utf-8"><title>Tagify performance audit</title>
${css.map((path) => `<link rel="stylesheet" href="${path}">`).join("\n")}<style>${PAGE_STYLE}</style></head>
<body><div class="Root__top-container"><nav class="Root__nav-bar" aria-label="Your Library"></nav><main class="Root__main-view"><div class="main-view-container__scroll-node"><div class="main-view-container__scroll-node-child"><div id="app-root"></div></div></div></main><footer class="Root__now-playing-bar"><div class="main-nowPlayingBar-container"></div></footer></div>
<div id="notification" role="status" hidden></div><script src="/fixture.js"></script></body></html>`);
    } catch (error) {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end(String(error?.stack ?? error));
    }
  });
  await new Promise((resolveListen) => server.listen(port, "127.0.0.1", resolveListen));
  const address = `http://127.0.0.1:${server.address().port}`;
  return { url: address, sizes: bundles.sizes, buildMs: bundles.buildMs, sourceMaps: () => bundles.maps, close: () => new Promise((resolveClose) => server.close(resolveClose)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const port = Number(args.find((arg) => /^\d+$/.test(arg)) ?? 4390);
  const server = await startPerfServer({ port, minify: args.includes("--minify"), dev: args.includes("--dev") });
  console.log(server.url);
}
