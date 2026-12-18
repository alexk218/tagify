#!/usr/bin/env node
// Performance and memory audit of the Tagify desktop client in headless Chromium.
// Starts the perf server (perf-audit.mjs) in-process, seeds a generated library into a template
// browser profile once, then runs each scenario on a fresh copy of that profile and prints one
// JSON object. No Spotify, Community, network or real Tagify library is touched: the page answers
// every boundary itself and every non-localhost request is blocked here (and counted).
//
//   node scripts/tests/perf-audit.run.mjs [--songs 50000] [--seed 1] [--only startup,filters]
//     [--runs 3] [--out result.json] [--profiles <dir>] [--port 4390] [--idle-seconds 60]
//     [--memory-iterations 200] [--view-timeout 120] [--keep-heap-snapshots] [--profile-root <dir>] [--headed] [--minify] [--dev]
//
// Scenarios: startup openTagManager tagOne bulkTag scrollTrackList filters views taggedByOthers sync idle memory
// Opt-in (only with --only): smartAdd, which uses the library with two extra Smart Playlists
// (seeded as already checked).
// What each one measures (start and stop points) is described next to its function below and in
// the audit notes. Times are milliseconds unless a field says otherwise.
import { execFileSync } from "node:child_process";
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cpus, freemem, loadavg, tmpdir, totalmem } from "node:os";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { startPerfServer } from "./perf-audit.mjs";

const PLAYWRIGHT_CORE = "/Users/alexkepekci/VSCodeProjects/tagify-monorepo/packages/tagify-community/node_modules/@playwright/test/node_modules/playwright/node_modules/playwright-core/index.mjs";
const ALL_SCENARIOS = ["startup", "openTagManager", "tagOne", "bulkTag", "scrollTrackList", "filters", "views", "taggedByOthers", "sync", "idle", "memory"];
// Run only when named: they change the library every other scenario measures.
const OPT_IN_SCENARIOS = ["smartAdd"];
const ROW = '[id^="track-item-spotify:"]';

function parseArgs(argv) {
  const options = { songs: 50_000, seed: 1, runs: 3, port: 4390, only: ALL_SCENARIOS, out: null, profiles: null, idleSeconds: 60, memoryIterations: 200, viewTimeout: 120, keepHeapSnapshots: false, profileRoot: join(tmpdir(), "tagify-perf-audit"), headed: false, minify: false, dev: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i], next = () => argv[++i];
    if (arg === "--songs") options.songs = Number(next());
    else if (arg === "--seed") options.seed = Number(next());
    else if (arg === "--runs") options.runs = Number(next());
    else if (arg === "--port") options.port = Number(next());
    else if (arg === "--only") options.only = next().split(",").map((name) => name.trim()).filter(Boolean);
    else if (arg === "--out") options.out = resolve(next());
    else if (arg === "--profiles") options.profiles = resolve(next());
    else if (arg === "--idle-seconds") options.idleSeconds = Number(next());
    else if (arg === "--view-timeout") options.viewTimeout = Number(next());
    else if (arg === "--keep-heap-snapshots") options.keepHeapSnapshots = true;
    else if (arg === "--memory-iterations") options.memoryIterations = Number(next());
    else if (arg === "--profile-root") options.profileRoot = resolve(next());
    else if (arg === "--headed") options.headed = true;
    else if (arg === "--minify") options.minify = true;
    else if (arg === "--dev") options.dev = true;
    else throw new Error(`Unknown option ${arg}`);
  }
  for (const name of options.only) if (!ALL_SCENARIOS.includes(name) && !OPT_IN_SCENARIOS.includes(name)) throw new Error(`Unknown scenario ${name}`);
  return options;
}

const log = (...args) => console.error(`[perf ${new Date().toISOString().slice(11, 19)}]`, ...args);
const median = (values) => { const sorted = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null; };
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms).unref())]);
/** False when the renderer is stuck in JavaScript (it does not answer an evaluate within 10 s). */
const responsive = (page) => withTimeout(page.evaluate(() => 1), 10_000).then(() => true, () => false);
const round = (value, digits = 0) => typeof value === "number" ? Number(value.toFixed(digits)) : value;
const mb = (bytes) => bytes == null ? null : round(bytes / 1048576, 1);

// ---------------------------------------------------------------------------------------------
// CPU profiles: name hot functions by their source file and line through the bundles' source maps.
// ---------------------------------------------------------------------------------------------
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeMappings(mappings) {
  const lines = []; let source = 0, originalLine = 0;
  for (const lineText of mappings.split(";")) {
    const segments = []; let column = 0;
    for (const segmentText of lineText.split(",")) {
      if (!segmentText) continue;
      const values = []; let value = 0, shift = 0;
      for (const char of segmentText) {
        const digit = BASE64.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) { shift += 5; continue; }
        values.push(value & 1 ? -(value >>> 1) : value >>> 1); value = 0; shift = 0;
      }
      column += values[0];
      if (values.length >= 4) { source += values[1]; originalLine += values[2]; segments.push([column, source, originalLine]); }
    }
    lines.push(segments);
  }
  return lines;
}
function createLocator(server) {
  const decoded = new Map();
  return (url, line, column) => {
    let path; try { path = new URL(url).pathname; } catch { return null; }
    const entry = server.sourceMaps().get(path);
    if (!entry?.map) return null;
    if (!decoded.has(path)) { const map = JSON.parse(entry.map); decoded.set(path, { sources: map.sources, lines: decodeMappings(map.mappings) }); }
    const { sources, lines } = decoded.get(path);
    const segments = lines[line - entry.lineOffset];
    if (!segments?.length) return null;
    let found = segments[0];
    for (const segment of segments) { if (segment[0] <= column) found = segment; else break; }
    const file = String(sources[found[1]] ?? "").replace(/^(\.\.\/)+/, "").replace(/^.*?(?=(src|node_modules|scripts)\/)/, "");
    return `${file}:${found[2] + 1}`;
  };
}
function summarizeProfile(profile, locate, top = 15) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const keyOf = (node) => {
    const frame = node.callFrame;
    if (!frame.url) return frame.functionName || "(anonymous)";
    const where = locate(frame.url, frame.lineNumber, frame.columnNumber) ?? `${frame.url.replace(/^https?:\/\/[^/]+/, "")}:${frame.lineNumber + 1}`;
    return `${frame.functionName || "(anonymous)"} ${where}`;
  };
  const self = new Map(), total = new Map(); let busy = 0, gc = 0, idle = 0, program = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const delta = (profile.timeDeltas[i + 1] ?? profile.timeDeltas[i] ?? 0) / 1000;
    const node = byId.get(profile.samples[i]);
    const name = node.callFrame.functionName;
    if (name === "(idle)") { idle += delta; continue; }
    if (name === "(garbage collector)") gc += delta;
    if (name === "(program)") program += delta;
    busy += delta;
    const key = keyOf(node);
    self.set(key, (self.get(key) ?? 0) + delta);
    const seen = new Set();
    for (let id = node.id; id !== undefined; id = parent.get(id)) {
      const stackKey = keyOf(byId.get(id));
      if (seen.has(stackKey) || stackKey === "(root)") continue;
      seen.add(stackKey);
      total.set(stackKey, (total.get(stackKey) ?? 0) + delta);
    }
  }
  const topSelf = [...self].filter(([key]) => !key.startsWith("(")).sort((a, b) => b[1] - a[1]).slice(0, top).map(([fn, ms]) => ({ fn, selfMs: round(ms, 1), totalMs: round(total.get(fn) ?? 0, 1) }));
  const topTotal = [...total].filter(([key]) => !key.startsWith("(") && !/^(anonymous|\(anonymous\)) \/?(fixture|ext|app)/.test(key)).sort((a, b) => b[1] - a[1]).slice(0, top).map(([fn, ms]) => ({ fn, totalMs: round(ms, 1), selfMs: round(self.get(fn) ?? 0, 1) }));
  return { busyMs: round(busy), gcMs: round(gc), programMs: round(program), idleMs: round(idle), topSelf, topTotal };
}

// ---------------------------------------------------------------------------------------------
// Heap snapshots (memory scenario, only when the heap grows).
// ---------------------------------------------------------------------------------------------
async function takeHeapSnapshot(cdp, file) {
  const out = createWriteStream(file);
  const onChunk = ({ chunk }) => out.write(chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await new Promise((resolveEnd) => out.end(resolveEnd));
}
// Streams over the .heapsnapshot bytes instead of JSON.parse: a large page's snapshot has more
// numbers in "nodes" than one JavaScript array may hold. Groups nodes by type and constructor.
function aggregateSnapshot(file) {
  const bytes = readFileSync(file);
  // Top-level keys start a line; a newline inside a JSON string is always escaped.
  const header = bytes.indexOf('\n"nodes":[') + 1;
  const meta = JSON.parse(`${bytes.toString("utf8", 0, header).replace(/,\s*$/, "")}}`).snapshot.meta;
  const fields = meta.node_fields, types = meta.node_types[0], width = fields.length;
  const typeAt = fields.indexOf("type"), nameAt = fields.indexOf("name"), sizeAt = fields.indexOf("self_size");
  // Strings first (they come last in the file), one JSON string at a time.
  const strings = [];
  let at = bytes.lastIndexOf('\n"strings":[') + '\n"strings":['.length;
  for (;;) {
    while (bytes[at] !== 0x22 && bytes[at] !== 0x5d) at++;
    if (bytes[at] === 0x5d) break;
    let end = at + 1;
    while (bytes[end] !== 0x22) end += bytes[end] === 0x5c ? 2 : 1;
    strings.push(JSON.parse(bytes.toString("utf8", at, end + 1)));
    at = end + 1;
  }
  const named = new Set(["object", "closure", "native", "array", "regexp"]);
  const groups = new Map(), byIds = new Map();
  const node = new Array(width).fill(0);
  let field = 0, value = 0, inNumber = false;
  for (at = header + '"nodes":['.length; ; at++) {
    const byte = bytes[at];
    if (byte >= 0x30 && byte <= 0x39) { value = value * 10 + (byte - 0x30); inNumber = true; continue; }
    if (inNumber) {
      node[field++] = value; value = 0; inNumber = false;
      if (field === width) {
        field = 0;
        const type = node[typeAt], idKey = type * 2 ** 32 + (named.has(types[type]) ? node[nameAt] : 0xffffffff);
        let group = byIds.get(idKey);
        if (!group) {
          const key = named.has(types[type]) ? `${types[type]}:${strings[node[nameAt]]}`.slice(0, 120) : `(${types[type]})`;
          group = groups.get(key) ?? { count: 0, size: 0 };
          groups.set(key, group); byIds.set(idKey, group);
        }
        group.count++; group.size += node[sizeAt];
      }
    }
    if (byte === 0x5d) break;
  }
  return groups;
}
export function diffSnapshots(before, after, top = 15) {
  const a = aggregateSnapshot(before), b = aggregateSnapshot(after);
  const rows = [];
  for (const [key, value] of b) {
    const old = a.get(key) ?? { count: 0, size: 0 };
    if (value.size > old.size || value.count > old.count) rows.push({ constructor: key, countDelta: value.count - old.count, selfSizeDeltaKB: round((value.size - old.size) / 1024, 1), count: value.count });
  }
  return rows.sort((x, y) => y.selfSizeDeltaKB - x.selfSizeDeltaKB).slice(0, top);
}

// ---------------------------------------------------------------------------------------------
// Browser sessions on copies of a seeded template profile.
// ---------------------------------------------------------------------------------------------
async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { chromium } = await import(PLAYWRIGHT_CORE);
  mkdirSync(options.profileRoot, { recursive: true });
  if (options.profiles) mkdirSync(options.profiles, { recursive: true });
  const server = await startPerfServer({ port: options.port, minify: options.minify, dev: options.dev, quiet: true });
  log(`server ${server.url} (bundles built in ${server.buildMs} ms)`);
  const locate = createLocator(server);
  // smartAdd's library adds two Smart Playlists (fixtures/perf-library.ts, largeSmartPlaylists).
  const query = `songs=${options.songs}&seed=${options.seed}${options.only.includes("smartAdd") ? "&smartAdd=1" : ""}`;
  const fixtureGet = async (path) => (await fetch(`${server.url}${path}${path.includes("?") ? "&" : "?"}${query}`)).text();
  const fingerprint = await fixtureGet("/__fixture/fingerprint");
  const summary = JSON.parse(await fixtureGet("/__fixture/summary"));
  const template = join(options.profileRoot, `template-${options.songs}-${options.seed}-${options.port}-${fingerprint}`);
  const results = {
    meta: {
      startedAt: new Date().toISOString(), songs: options.songs, seed: options.seed, runs: options.runs, fixture: summary, fingerprint,
      build: { minify: options.minify, react: options.dev ? "development" : "production", bundleKB: Object.fromEntries(Object.entries(server.sizes).filter(([path]) => path.endsWith(".js")).map(([path, size]) => [path, Math.round(size / 1024)])) },
      browser: null, viewport: "1440x900", node: process.version,
      // Other work on the machine skews timings; recorded so runs can be compared fairly.
      machine: { cpu: cpus()[0]?.model, cores: cpus().length, totalGB: round(totalmem() / 2 ** 30, 1), freeGBAtStart: round(freemem() / 2 ** 30, 1), loadAverageAtStart: loadavg().map((value) => round(value, 2)) },
    },
    scenarios: {},
  };

  const launch = async (dir) => {
    const context = await chromium.launchPersistentContext(dir, {
      headless: !options.headed, viewport: { width: 1440, height: 900 },
      args: ["--enable-precise-memory-info", "--js-flags=--expose-gc", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
    });
    const blocked = {};
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return route.continue();
      const key = `${url.origin}${url.pathname}`;
      blocked[key] = (blocked[key] ?? 0) + 1;
      return route.abort("blockedbyclient");
    });
    const page = context.pages()[0] ?? await context.newPage();
    const consoleErrors = [];
    page.on("pageerror", (error) => consoleErrors.push(String(error).slice(0, 300)));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    results.meta.browser ??= context.browser()?.version() ?? null;
    return { context, page, cdp, blocked, consoleErrors };
  };

  // Seed once per library: write it with the production storage service, then let the real app run
  // once like a first launch (migrations, prompts) and dismiss what a long-time user has dismissed.
  if (!existsSync(template)) {
    for (const name of readdirSync(options.profileRoot)) if (name.startsWith(`template-${options.songs}-${options.seed}-${options.port}-`)) rmSync(join(options.profileRoot, name), { recursive: true, force: true });
    log(`seeding ${options.songs} songs into ${template}`);
    const session = await launch(template);
    try {
      await session.page.goto(`${server.url}/?seed-library=1&${query}`);
      await session.page.waitForFunction(() => window.__seedResult, null, { timeout: 600_000 });
      const seeded = await session.page.evaluate(() => window.__seedResult);
      if (seeded.error) throw new Error(seeded.error);
      log(`seeded: ${JSON.stringify(seeded)}`);
      await session.page.goto(`${server.url}/?${query}`);
      await session.page.waitForSelector(ROW, { timeout: 300_000 });
      for (const name of ["Got it", "Not now"]) {
        const button = session.page.getByRole("button", { name, exact: true });
        if (await button.count()) { await button.first().click().catch(() => {}); log(`warm-up: dismissed "${name}"`); }
      }
      await waitQuiet(session.page, 3_000, 90_000);
      results.meta.seed = { ...seeded, warmUpDismissed: true };
    } finally { await session.context.close(); }
  }

  const sessions = [];
  async function openSession(name) {
    await fixtureGet("/__fixture/reset");
    const dir = join(options.profileRoot, `run-${process.pid}-${name}-${sessions.length}`);
    rmSync(dir, { recursive: true, force: true });
    // APFS clone when available: instant and nearly free on disk.
    try { execFileSync("cp", ["-cR", template, dir]); } catch { cpSync(template, dir, { recursive: true }); }
    const session = { ...(await launch(dir)), dir };
    sessions.push(session);
    return session;
  }
  async function closeSession(session) {
    if (session.closed) return;
    session.closed = true;
    await withTimeout(session.context.close(), 30_000).catch(() => {});
    rmSync(session.dir, { recursive: true, force: true });
  }

  async function cdpMetrics(cdp) {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map((metric) => [metric.name, metric.value]));
  }
  const cpuDelta = (before, after) => ({
    taskMs: round((after.TaskDuration - before.TaskDuration) * 1000), scriptMs: round((after.ScriptDuration - before.ScriptDuration) * 1000),
    layoutMs: round((after.LayoutDuration - before.LayoutDuration) * 1000), styleMs: round((after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000),
  });
  const compact = (snap) => ({
    longTasks: { count: snap.longTasks.count, totalMs: snap.longTasks.totalMs, maxMs: snap.longTasks.maxMs },
    spotifyCalls: snap.spotifyCalls, spotifyCallsByMethod: snap.spotifyCallsByMethod,
    idb: { transactions: snap.idb.transactions, writesCommitted: snap.idb.writesCommitted, byStoreMode: snap.idb.byStoreMode, ops: snap.idb.ops },
    community: snap.community, heapMB: mb(snap.heap?.used), domNodes: snap.domNodes, trackRows: snap.trackRows,
    ...(Object.keys(snap.unknownSpicetifyPaths).length ? { unknownSpicetifyPaths: snap.unknownSpicetifyPaths } : {}),
    ...(Object.keys(snap.blocked).length ? { pageBlocked: snap.blocked } : {}),
    ...(snap.errors.length ? { errors: snap.errors.slice(0, 10) } : {}),
  });

  // One measured action: counters reset, optional CPU profile, the action (which returns its own
  // timing), then the counters for exactly that window.
  async function measure(session, label, action) {
    const { page, cdp } = session;
    await page.evaluate(() => window.__perf.reset());
    const before = await cdpMetrics(cdp);
    if (options.profiles) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    let timing, error = null;
    try { timing = await action(); } catch (caught) {
      error = String(caught?.message ?? caught).split("\n")[0].slice(0, 300);
      // A renderer stuck in JavaScript answers nothing (CDP included): report it and stop here;
      // the caller closes the session.
      if (!(await responsive(page))) return { error, frozen: true, note: "the page was still busy and did not answer for 10 s after the time limit" };
      const shots = join(options.profiles ?? options.profileRoot, "errors");
      mkdirSync(shots, { recursive: true });
      await withTimeout(page.screenshot({ path: join(shots, `${options.songs}-${label}.png`) }), 20_000).catch(() => {});
      error += ` (screenshot ${join(shots, `${options.songs}-${label}.png`)})`;
    }
    let hot = null;
    if (options.profiles) {
      const { profile } = await cdp.send("Profiler.stop");
      writeFileSync(join(options.profiles, `${options.songs}-${label}.cpuprofile`), JSON.stringify(profile));
      hot = summarizeProfile(profile, locate);
    }
    const after = await cdpMetrics(cdp);
    const snap = await page.evaluate(() => window.__perf.snapshot());
    return { ...(error ? { error } : {}), ...timing, cpu: cpuDelta(before, after), ...compact(snap), ...(hot ? { profile: hot } : {}) };
  }

  // Waits in the page, on animation frames, for `predicate(arg)`; returns the page time it held.
  const until = (page, predicate, arg, timeout = 60_000) =>
    page.waitForFunction(predicate, arg, { polling: "raf", timeout }).then(() => page.evaluate(() => performance.now()));
  const sinceInput = async (page, doneAt) => round(doneAt - await page.evaluate(() => window.__perf.lastInputAt()), 1);

  async function openApp(session, extra = "", { settle = true } = {}) {
    await session.page.goto(`${server.url}/?${query}${extra}`);
    await session.page.waitForSelector(ROW, { timeout: 300_000 });
    if (settle) return waitQuiet(session.page, 3_000, 60_000);
    return null;
  }

  // ---- UI helpers shared by scenarios and the memory loop --------------------------------------
  const ui = {
    async lockFirstRow(page) {
      const row = page.locator(`${ROW}:not([aria-current="true"])`).first();
      const id = await row.getAttribute("id");
      await row.click({ position: { x: 300, y: 12 } });
      await until(page, (rowId) => document.getElementById(rowId)?.getAttribute("aria-current") === "true", id);
      return id.replace("track-item-", "");
    },
    async expandTagFolder(page) {
      // The first category's first folder, so its tag buttons are visible.
      const category = page.locator('[class*="TagSelector_categoryHeader"]').first();
      if ((await category.textContent())?.includes("►")) await category.click();
      const folder = page.locator('[class*="TagSelector_subcategoryHeader"]').first();
      if (await folder.count() && (await folder.textContent())?.includes("►")) await folder.click();
      await page.locator('[class*="TagSelector_tagButton"]').first().waitFor();
    },
    /** Toggles the n-th visible tag button in the tag selector; resolves when the tracks store write is committed. */
    async toggleTag(page, n = 0) {
      const button = page.locator('[class*="TagSelector_tagButton"]').nth(n);
      const pressed = await button.getAttribute("aria-pressed");
      const label = (await button.textContent())?.trim();
      const writes = await page.evaluate(() => window.__perf.writesCommitted());
      await button.click();
      // Found again by its label: applied tags can move within the selector.
      const uiAt = await until(page, ([name, wasPressed]) => [...document.querySelectorAll('[class*="TagSelector_tagButton"]')].some((element) => element.textContent?.trim() === name && element.getAttribute("aria-pressed") !== wasPressed), [label, pressed]);
      const savedAt = await until(page, (count) => window.__perf.writesCommitted() > count && window.__perf.lastWriteAt("tracks") > window.__perf.lastInputAt(), writes);
      return { tag: label, added: pressed !== "true", uiMs: await sinceInput(page, uiAt), savedMs: await sinceInput(page, savedAt) };
    },
    async openTagManager(page) {
      await page.locator('[class*="TagSelector_manageButton"]').first().click();
      const doneAt = await until(page, () => !!document.querySelector('[class*="TagManager_viewTab"]') && document.querySelectorAll('[class*="TagManager_expandButton"]').length > 0);
      return sinceInput(page, doneAt);
    },
    async closeTagManager(page) {
      await page.getByRole("button", { name: "Cancel", exact: true }).last().click();
      const doneAt = await until(page, () => !document.querySelector('[class*="TagManager_viewTab"]'));
      return sinceInput(page, doneAt);
    },
    playAllCount: (page) => page.evaluate(() => ((button) => !button ? NaN : button.disabled ? 0 : Number(button.getAttribute("title")?.match(/([\d,]+)/)?.[1]?.replace(/,/g, "") ?? NaN))(document.querySelector('[class*="TrackList_playAllButton"]'))),
    /** Clicks `locator` and waits until the track list's song count differs from `before` (or equals `expect`). */
    async clickAndWaitForList(page, locator, { expect } = {}) {
      const before = await ui.playAllCount(page);
      await locator.click();
      const doneAt = await until(page, ([previous, wanted]) => {
        const count = ((button) => !button ? NaN : button.disabled ? 0 : Number(button.getAttribute("title")?.match(/([\d,]+)/)?.[1]?.replace(/,/g, "") ?? NaN))(document.querySelector('[class*="TrackList_playAllButton"]'));
        return wanted != null ? count === wanted : Number.isFinite(count) && count !== previous;
      }, [before, expect ?? null]);
      return { ms: await sinceInput(page, doneAt), songs: await ui.playAllCount(page) };
    },
    async openFilters(page) {
      if (!(await page.locator('[class*="TrackList_tagFilter"]').count())) await page.getByRole("button", { name: "Filters", exact: true }).first().click();
      await page.locator('[class*="TrackList_tagFilter"]').first().waitFor();
    },
    /**
     * Makes `uri` the playing song (so the tag panel shows it) and finds `tagName` with the tag
     * search, then waits until the page is quiet. Not timed: the measured part is the click.
     */
    async prepareSongTag(page, uri, tagName) {
      const song = await (await fetch(`${server.url}/__fixture/spotify?${query}`, { method: "POST", body: JSON.stringify({ op: "Fixture.track", args: [uri] }) })).json();
      await page.evaluate((target) => window.__perf.songChange(target), uri);
      await until(page, (name) => document.querySelector('[class*="TrackDetails_trackTitle"]')?.textContent?.trim() === name, song.name, 30_000);
      const search = page.locator('input[placeholder="Search tags..."]').first();
      await search.fill(tagName);
      const button = page.locator(`[class*="TagSelector_tagButton"][title=${JSON.stringify(tagName)}]`).first();
      await button.waitFor();
      if ((await button.getAttribute("aria-pressed")) === "true") throw new Error(`${song.name} already has ${tagName}`);
      await waitQuiet(page, 1_000, 30_000);
      return { song: song.name, button };
    },
    /**
     * Clicks the prepared tag. uiMs: the tag shows as applied; tagSavedMs: the song's tags are saved;
     * inSpotifyMs: Tagify's PlaylistAPI.add call; savedMs: the Smart Playlist's saved songs include
     * it (tagify:smartPlaylistsUpdated); quietMs: start of the first 1 s without work.
     */
    async clickTagIntoSmartPlaylist(page, button, playlistId, uri, { expectAdd = true } = {}) {
      const writes = await page.evaluate(([id, target]) => {
        window.__smartSavedAt = 0;
        window.removeEventListener("tagify:smartPlaylistsUpdated", window.__smartSavedListener ?? (() => {}));
        window.__smartSavedListener = (event) => {
          if (event.detail?.playlists?.find((playlist) => playlist.playlistId === id)?.smartPlaylistTrackUris?.includes(target)) window.__smartSavedAt ||= performance.now();
        };
        window.addEventListener("tagify:smartPlaylistsUpdated", window.__smartSavedListener);
        return window.__perf.writesCommitted();
      }, [playlistId, uri]);
      await button.click();
      const inputAt = await page.evaluate(() => window.__perf.lastInputAt());
      const uiAt = await until(page, (label) => [...document.querySelectorAll('[class*="TagSelector_tagButton"]')].some((element) => element.getAttribute("title") === label && element.getAttribute("aria-pressed") === "true"), await button.getAttribute("title"));
      const tagSavedAt = await until(page, (count) => window.__perf.writesCommitted() > count && window.__perf.lastWriteAt("tracks") > window.__perf.lastInputAt(), writes);
      // The call's own time, not when the check saw it.
      const inSpotifyAt = expectAdd ? await until(page, (since) => window.__perf.lastCallAt("PlaylistAPI.add") > since, inputAt, 120_000).then(() => page.evaluate(() => window.__perf.lastCallAt("PlaylistAPI.add"))) : null;
      const savedAt = expectAdd ? await until(page, () => window.__smartSavedAt > 0, undefined, 120_000).then(() => page.evaluate(() => window.__smartSavedAt)) : null;
      const quiet = await waitQuiet(page, 1_000, 120_000);
      const ms = (at) => at == null ? null : round(at - inputAt, 1);
      // When each playlist call started, after the click: where the time before the add goes.
      const playlistCalls = (await page.evaluate(() => window.__perf.snapshot().spotifyCallTimes))
        .filter(([path, at]) => path.includes("PlaylistAPI.") && at >= inputAt).map(([path, at]) => `${path.split(".").pop()}@${Math.round(at - inputAt)}`);
      return { uiMs: ms(uiAt), tagSavedMs: ms(tagSavedAt), inSpotifyMs: ms(inSpotifyAt), savedMs: ms(savedAt), quietMs: quiet.quiet ? ms(quiet.at) : null, playlistCalls };
    },
    async switchView(page, name) {
      await page.getByRole("tab", { name, exact: true }).first().click();
      const doneAt = await until(page, (tab) => [...document.querySelectorAll('[role="tab"]')].some((element) => element.textContent?.trim() === tab && element.getAttribute("aria-selected") === "true") || [...document.querySelectorAll('[class*="app_viewTabActive"]')].some((element) => element.textContent?.trim() === tab), name);
      return sinceInput(page, doneAt);
    },
  };

  // ---- Scenarios ---------------------------------------------------------------------------------
  const scenarios = {
    // Navigation start (page time origin) -> first song row in the track list -> a click on a row
    // is handled (the row becomes the locked song). "settled" is the first 3 s with no long task,
    // Spotify call or IndexedDB transaction after that (60 s cap). Fresh profile copy per run.
    async startup() {
      const runs = [];
      for (let run = 0; run < options.runs; run++) {
        const session = await openSession("startup");
        try {
          await session.page.goto(`${server.url}/__sizes`);
          const before = await cdpMetrics(session.cdp);
          if (options.profiles && run === 0) { await session.cdp.send("Profiler.enable"); await session.cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await session.cdp.send("Profiler.start"); }
          await session.page.goto(`${server.url}/?${query}`, { waitUntil: "commit" });
          await session.page.waitForSelector(ROW, { timeout: 300_000 });
          const row = session.page.locator(`${ROW}:not([aria-current="true"])`).first();
          const rowId = await row.getAttribute("id");
          await row.click({ position: { x: 300, y: 12 } });
          const usableAt = await until(session.page, (id) => document.getElementById(id)?.getAttribute("aria-current") === "true", rowId);
          const atUsable = await session.page.evaluate(() => window.__perf.snapshot());
          const settledAt = await waitQuiet(session.page, 3_000, 60_000);
          let hot = null;
          if (options.profiles && run === 0) { const { profile } = await session.cdp.send("Profiler.stop"); writeFileSync(join(options.profiles, `${options.songs}-startup.cpuprofile`), JSON.stringify(profile)); hot = summarizeProfile(profile, locate); }
          const after = await cdpMetrics(session.cdp);
          await session.page.evaluate(() => window.gc?.());
          const settled = await session.page.evaluate(() => window.__perf.snapshot());
          const usableLongTasks = atUsable.longTasks.list.filter(([start]) => start <= usableAt);
          runs.push({
            firstRowsMs: settled.marks["app:firstRows"], usableMs: round(usableAt), settledMs: round(settledAt.at), settledWithinCap: settledAt.quiet,
            marks: settled.marks,
            longTasksUntilUsable: { count: usableLongTasks.length, totalMs: usableLongTasks.reduce((sum, [, duration]) => sum + duration, 0), maxMs: Math.max(0, ...usableLongTasks.map(([, duration]) => duration)) },
            spotifyCallsUntilUsable: atUsable.spotifyCalls, spotifyCallsUntilUsableByMethod: atUsable.spotifyCallsByMethod,
            cpu: cpuDelta(before, after), ...compact(settled), heapAfterGcMB: mb(settled.heap?.used),
            routeBlocked: { ...session.blocked }, ...(hot ? { profile: hot } : {}),
          });
          log(`startup run ${run + 1}: rows ${runs.at(-1).firstRowsMs} ms, usable ${runs.at(-1).usableMs} ms, settled ${runs.at(-1).settledMs} ms`);
        } finally { await closeSession(session); }
      }
      return { median: { firstRowsMs: median(runs.map((run) => run.firstRowsMs)), usableMs: median(runs.map((run) => run.usableMs)), settledMs: median(runs.map((run) => run.settledMs)), longTasksUntilSettledMs: median(runs.map((run) => run.longTasks.totalMs)), heapAfterGcMB: median(runs.map((run) => run.heapAfterGcMB)), spotifyCalls: median(runs.map((run) => run.spotifyCalls)), idbTransactions: median(runs.map((run) => run.idb.transactions)) }, runs };
    },

    // Click "Manage Tags" -> Tag Manager's tabs and category tree are rendered. Then Cancel -> gone.
    async openTagManager() {
      const session = await openSession("tagmanager");
      try {
        await openApp(session);
        const runs = [];
        for (let run = 0; run < options.runs; run++) {
          runs.push(await measure(session, `openTagManager-${run}`, async () => ({ openMs: await ui.openTagManager(session.page) })));
          runs.at(-1).closeMs = await ui.closeTagManager(session.page);
        }
        return { median: { openFirstMs: runs[0]?.openMs ?? null, openMs: median(runs.map((run) => run.openMs)), closeMs: median(runs.map((run) => run.closeMs)) }, runs };
      } finally { await closeSession(session); }
    },

    // Lock a song (row click, not timed), then click one tag button in the tag selector ->
    // uiMs: the button shows the new state; savedMs: the tracks-store write is committed.
    async tagOne() {
      const session = await openSession("tagone");
      try {
        await openApp(session);
        await ui.lockFirstRow(session.page);
        await ui.expandTagFolder(session.page);
        await waitQuiet(session.page, 2_000, 30_000);
        const runs = [];
        for (let run = 0; run < options.runs; run++) {
          runs.push(await measure(session, `tagOne-${run}`, () => ui.toggleTag(session.page, run % 3)));
          await waitQuiet(session.page, 1_000, 15_000);
        }
        return { median: { uiMs: median(runs.map((run) => run.uiMs)), savedMs: median(runs.map((run) => run.savedMs)) }, runs };
      } finally { await closeSession(session); }
    },

    // 500 songs spread across the library are sent to Bulk Tag through the extension's registered
    // context-menu item (what Spotify calls on right-click of a multi-selection):
    // openMs: until "500 tracks selected" shows; tagMs: click a tag -> the draft shows it;
    // saveMs: click Save Changes -> tracks-store write committed and the draft is cleared.
    async bulkTag() {
      const session = await openSession("bulktag");
      try {
        await openApp(session);
        const runs = [];
        for (let run = 0; run < Math.min(options.runs, 3); run++) {
          const uris = JSON.parse(await fixtureGet(`/__fixture/uris?count=500&offset=${run * 7}`));
          const result = await measure(session, `bulkTag-${run}`, async () => {
            const page = session.page;
            const openAt = await page.evaluate(async (list) => { const start = performance.now(); window.__perf.contextMenu("Bulk Tag", list); return start; }, uris);
            const shownAt = await until(page, () => /500 tracks selected/.test(document.querySelector('[class*="MultiTrackDetails_"]')?.closest("section, div")?.textContent ?? document.body.textContent ?? ""));
            await ui.expandTagFolder(page);
            const tag = page.locator('[class*="TagSelector_tagButton"][aria-pressed="false"]').first();
            const tagName = (await tag.textContent())?.trim();
            await tag.click();
            const draftAt = await until(page, () => !document.querySelector('[class*="MultiTrackDetails_saveButton"]')?.disabled);
            const tagMs = await sinceInput(page, draftAt);
            const writes = await page.evaluate(() => window.__perf.writesCommitted());
            await page.locator('[class*="MultiTrackDetails_saveButton"]').click();
            const savedAt = await until(page, (count) => window.__perf.writesCommitted() > count && window.__perf.lastWriteAt("tracks") > window.__perf.lastInputAt() && !!document.querySelector('[class*="MultiTrackDetails_saveButton"]')?.disabled, writes, 120_000);
            const saveMs = await sinceInput(page, savedAt);
            const namesLoaded = await page.evaluate(() => document.querySelectorAll('[class*="MultiTrackDetails_"]').length && !/Loading\.\.\./.test(document.body.textContent ?? ""));
            return { songs: uris.length, tag: tagName, openMs: round(shownAt - openAt, 1), tagMs, saveMs, allNamesShownAtSave: !!namesLoaded };
          });
          runs.push(result);
          await session.page.getByRole("button", { name: "Cancel Bulk Tagging" }).click().catch(() => {});
          await waitQuiet(session.page, 2_000, 60_000);
        }
        return { median: { openMs: median(runs.map((run) => run.openMs)), tagMs: median(runs.map((run) => run.tagMs)), saveMs: median(runs.map((run) => run.saveMs)) }, runs };
      } finally { await closeSession(session); }
    },

    // Mouse-wheel scrolling of Spotify's main view (the track list's scroll container) in 300 px
    // steps every 16 ms until the end or the step cap, recording every animation frame's interval.
    async scrollTrackList() {
      const session = await openSession("scroll");
      try {
        await openApp(session);
        const page = session.page;
        await page.locator(ROW).first().scrollIntoViewIfNeeded();
        await page.mouse.move(900, 600);
        const steps = 400;
        const result = await measure(session, "scrollTrackList", async () => {
          await page.evaluate(() => {
            const frames = []; let last = performance.now(), running = true;
            const tick = (now) => { frames.push(now - last); last = now; if (running) requestAnimationFrame(tick); };
            requestAnimationFrame(tick);
            window.__scrollRecorder = { frames, stop: () => { running = false; } };
          });
          const startedAt = await page.evaluate(() => performance.now());
          for (let step = 0; step < steps; step++) {
            await page.mouse.wheel(0, 300);
            await page.waitForTimeout(16);
            if (step % 25 === 24 && await page.evaluate(() => { const node = document.querySelector(".main-view-container__scroll-node"); return node.scrollTop + node.clientHeight >= node.scrollHeight - 2 && !document.querySelector('[class*="TrackList_loadMoreButton"]'); })) break;
          }
          await page.waitForTimeout(500);
          return page.evaluate((start) => {
            window.__scrollRecorder.stop();
            const frames = window.__scrollRecorder.frames.slice(1);
            const node = document.querySelector(".main-view-container__scroll-node");
            const over = (ms) => frames.filter((frame) => frame > ms).length;
            return {
              durationMs: Math.round(performance.now() - start), frames: frames.length,
              framesOver25: over(25), framesOver50: over(50), maxFrameMs: Math.round(Math.max(...frames)),
              droppedFrames: frames.reduce((sum, frame) => sum + Math.max(0, Math.round(frame / 16.667) - 1), 0),
              p95FrameMs: Math.round(frames.slice().sort((a, b) => a - b)[Math.floor(frames.length * 0.95)]),
              scrolledPx: Math.round(node.scrollTop), rowsInDom: document.querySelectorAll('[id^="track-item-spotify:"]').length,
              domNodes: document.getElementsByTagName("*").length,
            };
          }, startedAt);
        });
        return { median: { droppedFrames: result.droppedFrames, framesOver50: result.framesOver50, maxFrameMs: result.maxFrameMs, rowsInDom: result.rowsInDom }, runs: [result] };
      } finally { await closeSession(session); }
    },

    // Filters panel open (not timed). Each step: click -> the track list's song count changes.
    // include: one tag; exclude: click a second tag twice (match, then exclude); rating: 5 stars;
    // clear: Clear All -> back to every song. Then Smart Playlists: open -> every playlist checked
    // against (fake) Spotify; edit: "Edit Filters" on the largest playlist -> the list shows its songs.
    async filters() {
      const session = await openSession("filters");
      try {
        await openApp(session);
        const page = session.page;
        await ui.openFilters(page);
        await waitQuiet(page, 2_000, 30_000);
        const all = await ui.playAllCount(page);
        const runs = [];
        for (let run = 0; run < options.runs; run++) {
          const tags = page.locator('[class*="TrackList_tagFilter"]');
          const steps = {};
          steps.include = await measure(session, `filters-include-${run}`, () => ui.clickAndWaitForList(page, tags.nth(10 + run)));
          steps.exclude = await measure(session, `filters-exclude-${run}`, async () => {
            const target = page.locator('[class*="TrackList_tagFilter"]').nth(30 + run);
            const first = await ui.clickAndWaitForList(page, target);
            const second = await ui.clickAndWaitForList(page, page.locator('[class*="TrackList_tagFilter"]').nth(30 + run));
            return { ms: second.ms, matchMs: first.ms, songs: second.songs };
          });
          steps.rating = await measure(session, `filters-rating-${run}`, () => ui.clickAndWaitForList(page, page.locator('[class*="TrackList_ratingFilter"]').first()));
          steps.clear = await measure(session, `filters-clear-${run}`, () => ui.clickAndWaitForList(page, page.getByRole("button", { name: "Clear All", exact: true }), { expect: all }));
          runs.push(steps);
          await waitQuiet(page, 1_000, 15_000);
        }
        const smart = {};
        smart.open = await measure(session, "smartPlaylists-open", async () => {
          await page.getByRole("button", { name: /^Smart Playlists \(/ }).first().click();
          const doneAt = await until(page, () => {
            const text = document.querySelector('[class*="SmartPlaylistModal_"]')?.closest('[role="dialog"], [class*="modal"]')?.textContent ?? document.body.textContent ?? "";
            return /IN SYNC|NEEDS SYNC/i.test(text) && !/NOT CHECKED|CHECKING/i.test(text);
          }, undefined, 120_000);
          return { ms: await sinceInput(page, doneAt) };
        });
        smart.editFilters = await measure(session, "smartPlaylists-editFilters", async () => {
          const card = page.locator('[class*="SmartPlaylistModal_"]', { hasText: "Tagify: Favorites" }).filter({ has: page.getByRole("button", { name: "Edit Filters" }) }).last();
          const tracked = Number((await card.textContent())?.match(/([\d,]+)\s*TRACKED/i)?.[1]?.replace(/,/g, "") ?? NaN);
          const result = await ui.clickAndWaitForList(page, card.getByRole("button", { name: "Edit Filters" }).first());
          return { ...result, trackedInPlaylist: tracked };
        });
        return {
          songsBefore: all,
          median: { includeFirstMs: runs[0]?.include.ms ?? null, includeMs: median(runs.map((run) => run.include.ms)), excludeMs: median(runs.map((run) => run.exclude.ms)), ratingMs: median(runs.map((run) => run.rating.ms)), clearMs: median(runs.map((run) => run.clear.ms)), smartOpenMs: smart.open.ms, smartEditMs: smart.editFilters.ms },
          runs, smartPlaylists: smart,
        };
      } finally { await closeSession(session); }
    },

    // Each library view in a fresh session started on Tracks: click the Albums, Playlists or
    // Artists tab. selectedMs: input -> the tab shows as selected; quietMs: input -> start of the
    // first 1 s with no long task, Spotify call or IndexedDB transaction (how long the page stays
    // busy). Then the Tracks tab -> selected again (backMs). --view-timeout caps each wait; a page
    // that is still busy then is reported as frozen and its session closed.
    async views() {
      const runs = {};
      for (const name of ["Albums", "Playlists", "Artists"]) {
        const session = await openSession(`views-${name}`);
        try {
          await openApp(session);
          const page = session.page;
          const cap = options.viewTimeout * 1000;
          let clickedAt = Date.now();
          runs[name] = await measure(session, `views-${name}`, async () => {
            clickedAt = Date.now();
            // The click itself can hang: a view that renders synchronously blocks the input event.
            await page.getByRole("tab", { name, exact: true }).first().click({ timeout: cap });
            const selectedAt = await until(page, (tab) => [...document.querySelectorAll('[role="tab"]')].some((element) => element.textContent?.trim() === tab && element.getAttribute("aria-selected") === "true"), name, cap);
            const selectedMs = await sinceInput(page, selectedAt);
            const quiet = await waitQuiet(page, 1_000, cap);
            return { selectedMs, quietMs: await sinceInput(page, quiet.at), quietWithinCap: quiet.quiet };
          });
          if (runs[name].frozen) runs[name].busyForAtLeastMs = Date.now() - clickedAt;
          else runs[name].backMs = await ui.switchView(page, "Tracks").catch(() => null);
          log(`views ${name}: ${runs[name].frozen ? `page frozen, still busy ${round(runs[name].busyForAtLeastMs / 1000)} s after the click` : `selected ${runs[name].selectedMs} ms, quiet ${runs[name].quietMs} ms`}`);
        } finally { await closeSession(session); }
      }
      return {
        median: Object.fromEntries(Object.entries(runs).flatMap(([name, run]) => run.frozen
          ? [[`${name.toLowerCase()}FrozenForAtLeastMs`, run.busyForAtLeastMs]]
          : [[`${name.toLowerCase()}SelectedMs`, run.selectedMs ?? null], [`${name.toLowerCase()}QuietMs`, run.quietMs ?? null]])),
        runs,
      };
    },

    // Connected (&others=1&sync=1). Click the "Tagged by others" tab -> "Checked your N Liked Songs"
    // and at least one song from others are shown (the scan of Liked Songs through the stub included).
    async taggedByOthers() {
      const session = await openSession("others");
      try {
        await openApp(session, "&others=1&sync=1");
        const page = session.page;
        const runs = [];
        const result = await measure(session, "taggedByOthers", async () => {
          await page.getByRole("tab", { name: "Tagged by others" }).first().click();
          const shownAt = await until(page, () => /Checked your [\d,]+ Liked Songs/.test(document.querySelector('[role="tabpanel"]')?.textContent ?? ""), undefined, 120_000);
          const text = await page.evaluate(() => document.querySelector('[role="tabpanel"]')?.textContent?.match(/Checked your [\d,]+ Liked Songs[^A-Z]*?found/)?.[0] ?? null);
          return { ms: await sinceInput(page, shownAt), status: text };
        });
        runs.push(result);
        // Back to the user's own songs and in again: what a returning visit costs.
        await page.getByRole("tab", { name: "Tagged Tracks" }).first().click();
        await waitQuiet(page, 1_000, 15_000);
        runs.push(await measure(session, "taggedByOthers-again", async () => {
          await page.getByRole("tab", { name: "Tagged by others" }).first().click();
          const shownAt = await until(page, () => /Checked your [\d,]+ Liked Songs/.test(document.querySelector('[role="tabpanel"]')?.textContent ?? ""), undefined, 120_000);
          return { ms: await sinceInput(page, shownAt) };
        }));
        return { median: { firstMs: runs[0].ms, againMs: runs[1].ms }, runs };
      } finally { await closeSession(session); }
    },

    // Connected (&sync=1). startupCycle: the cycle sync starts by itself at launch (first "syncing"
    // -> next "idle"). editCycle: tag one song in the UI -> the debounced cycle that sends it
    // (input -> "idle" after the push). manualCycle: TagifySync.syncNow() -> "idle".
    async sync() {
      const session = await openSession("sync");
      try {
        const page = session.page;
        await openApp(session, "&sync=1", { settle: false });
        const startupCycle = await page.evaluate(async () => {
          const deadline = performance.now() + 60_000;
          while (performance.now() < deadline) {
            const statuses = window.__perf.snapshot().syncStatus;
            const start = statuses.find(([status]) => status === "syncing");
            const end = start && statuses.find(([status, at]) => at > start[1] && status !== "syncing" && status !== "publishing");
            if (end) return { startedAt: start[1], ms: end[1] - start[1], ended: end[0], statuses };
            await new Promise((done) => setTimeout(done, 100));
          }
          return { error: "no completed sync cycle within 60 s", statuses: window.__perf.snapshot().syncStatus };
        });
        await waitQuiet(page, 3_000, 60_000);
        await ui.lockFirstRow(page);
        await ui.expandTagFolder(page);
        await waitQuiet(page, 2_000, 30_000);
        const cycle = (label, trigger) => measure(session, label, async () => {
          const startedAt = await trigger();
          const ended = await page.waitForFunction((since) => {
            const statuses = window.__perf.snapshot().syncStatus.filter(([, at]) => at >= since);
            const start = statuses.find(([status]) => status === "syncing");
            const end = start && statuses.find(([status, at]) => at > start[1] && status !== "syncing" && status !== "publishing");
            return end ? { syncingAt: start[1], endedAt: end[1], status: end[0] } : null;
          }, startedAt, { timeout: 90_000, polling: 50 }).then((handle) => handle.jsonValue());
          return { msFromTrigger: round(ended.endedAt - startedAt, 1), cycleMs: round(ended.endedAt - ended.syncingAt, 1), endStatus: ended.status };
        });
        const editCycle = await cycle("sync-edit", async () => { await ui.toggleTag(page, 0); return page.evaluate(() => window.__perf.lastInputAt()); });
        await waitQuiet(page, 2_000, 30_000);
        const manualCycle = await cycle("sync-manual", () => page.evaluate(() => { const at = performance.now(); void window.__perf.syncNow(); return at; }));
        return { median: { startupCycleMs: round(startupCycle.ms, 1), editCycleMs: editCycle.cycleMs, editToSyncedMs: editCycle.msFromTrigger, manualCycleMs: manualCycle.cycleMs }, startupCycle, editCycle, manualCycle };
      } finally { await closeSession(session); }
    },

    // After startup settles: N s visible and focused, then N s hidden (visibilityState "hidden",
    // visibilitychange + blur), counting everything that ran.
    // Adding one song to a Smart Playlist by tagging it (smartAdd library): "Tagify: All tagged
    // songs" holds nearly every song, the other about 1,000. One fresh session per playlist, after
    // startup settles. Each run tags another song that joins only that playlist (ui.prepareSongTag,
    // not timed, then ui.clickTagIntoSmartPlaylist). Run 1 is the first addition since launch.
    // Then two edits made in Spotify itself, outside Tagify (fixture /__fixture/hand-edit):
    // handAdded: a song is added there first, then tagged in Tagify (it must not be added twice);
    // handRemoved: a member is removed there, then another song is tagged (it must stay removed).
    async smartAdd() {
      const info = JSON.parse(await fixtureGet("/__fixture/smart-add"));
      if (!info) throw new Error("The smartAdd library has no Smart Playlists for this scenario");
      const playlistNow = async (id) => JSON.parse(await fixtureGet(`/__fixture/playlist?playlist=${id}`));
      const out = {};
      for (const which of ["large", "small"]) {
        const playlist = info[which];
        const session = await openSession(`smartAdd-${which}`);
        try {
          await openApp(session);
          const page = session.page;
          const add = async (label, uri, extra) => {
            const { song, button } = await ui.prepareSongTag(page, uri, playlist.tagName);
            return { song, ...(await measure(session, `smartAdd-${which}-${label}`, () => ui.clickTagIntoSmartPlaylist(page, button, playlist.playlistId, uri, extra))) };
          };
          const runs = [];
          for (let run = 0; run < options.runs; run++) runs.push(await add(`run${run}`, playlist.targets[run]));
          const handAddedUri = playlist.targets[options.runs];
          await fixtureGet(`/__fixture/hand-edit?op=add&playlist=${playlist.playlistId}&uri=${encodeURIComponent(handAddedUri)}`);
          const handAdded = await add("handAdded", handAddedUri, { expectAdd: false });
          handAdded.copiesInSpotify = (await playlistNow(playlist.playlistId)).filter((uri) => uri === handAddedUri).length;
          const removedUri = (await playlistNow(playlist.playlistId))[0];
          await fixtureGet(`/__fixture/hand-edit?op=remove&playlist=${playlist.playlistId}&uri=${encodeURIComponent(removedUri)}`);
          const handRemoved = await add("handRemoved", playlist.targets[options.runs + 1]);
          const after = await playlistNow(playlist.playlistId);
          handRemoved.removedSongBack = after.includes(removedUri);
          handRemoved.taggedSongCopies = after.filter((uri) => uri === playlist.targets[options.runs + 1]).length;
          const later = runs.slice(1);
          out[which] = {
            playlistName: playlist.playlistName, songsInSpotify: playlist.size,
            median: {
              firstInSpotifyMs: runs[0]?.inSpotifyMs ?? null, firstSavedMs: runs[0]?.savedMs ?? null,
              laterInSpotifyMs: median(later.map((run) => run.inSpotifyMs)), laterSavedMs: median(later.map((run) => run.savedMs)),
              laterLongTaskMaxMs: median(later.map((run) => run.longTasks.maxMs)), laterSpotifyCalls: median(later.map((run) => run.spotifyCalls)),
            },
            runs, handAdded, handRemoved,
          };
        } finally { await closeSession(session); }
      }
      return out;
    },

    async idle() {
      const session = await openSession("idle");
      try {
        await openApp(session);
        const page = session.page, seconds = options.idleSeconds;
        const phase = (label, hidden) => measure(session, label, async () => {
          if (hidden !== null) await page.evaluate((value) => window.__perf.setHidden(value), hidden);
          await page.waitForTimeout(seconds * 1000);
          const snap = await page.evaluate(() => window.__perf.snapshot());
          return { seconds, timers: snap.timers };
        });
        const visible = await phase("idle-visible", null);
        const hidden = await phase("idle-hidden", true);
        await page.evaluate(() => window.__perf.setHidden(false));
        const perMinute = (value) => round(value * 60 / seconds, 1);
        return {
          median: { visibleCpuMsPerMin: perMinute(visible.cpu.taskMs), hiddenCpuMsPerMin: perMinute(hidden.cpu.taskMs), visibleSpotifyCalls: visible.spotifyCalls, hiddenSpotifyCalls: hidden.spotifyCalls, visibleIdbTx: visible.idb.transactions, hiddenIdbTx: hidden.idb.transactions, visibleTimersFired: visible.timers.timeoutsFired + visible.timers.intervalsFired, hiddenTimersFired: hidden.timers.timeoutsFired + hidden.timers.intervalsFired },
          visible, hidden,
        };
      } finally { await closeSession(session); }
    },

    // A loop of realistic actions; every 20 iterations: garbage collection, then JS heap and DOM
    // counters. Growth slope by least squares over the samples after the first. When the heap
    // grows, two heap snapshots (at the second sample and at the end) are compared by constructor.
    async memory() {
      const session = await openSession("memory");
      try {
        await openApp(session);
        const { page, cdp } = session;
        await ui.lockFirstRow(page);
        await ui.expandTagFolder(page);
        await waitQuiet(page, 2_000, 30_000);
        const snapshotDir = options.profiles ?? join(options.profileRoot, "heap");
        mkdirSync(snapshotDir, { recursive: true });
        const firstSnapshot = join(snapshotDir, `${options.songs}-memory-early.heapsnapshot`);
        const lastSnapshot = join(snapshotDir, `${options.songs}-memory-late.heapsnapshot`);
        const sample = async (iteration) => {
          await cdp.send("HeapProfiler.collectGarbage"); await page.evaluate(() => window.gc?.()); await cdp.send("HeapProfiler.collectGarbage");
          const { usedSize } = await cdp.send("Runtime.getHeapUsage");
          const counters = await cdp.send("Memory.getDOMCounters");
          return { iteration, heapMB: mb(usedSize), nodes: counters.nodes, listeners: counters.jsEventListeners, documents: counters.documents };
        };
        // Albums and Artists are left out: with a large library they keep the page busy for
        // seconds to minutes (see the views scenario), which would swamp the loop.
        const views = ["Playlists"];
        const actionErrors = {};
        const actions = [
          async (i) => { await ui.switchView(page, views[i % views.length]); await ui.switchView(page, "Tracks"); await page.locator(ROW).first().waitFor(); },
          async () => { await ui.openTagManager(page); await ui.closeTagManager(page); },
          async () => { await ui.expandTagFolder(page); await ui.toggleTag(page, 1); },
          async () => { await ui.openFilters(page); await ui.clickAndWaitForList(page, page.locator('[class*="TrackList_tagFilter"]').nth(5)); await ui.clickAndWaitForList(page, page.getByRole("button", { name: "Clear All", exact: true })); },
          async () => { await page.evaluate(() => window.__perf.songChange()); await page.waitForTimeout(150); },
        ];
        const samples = [await sample(0)];
        const startedAt = Date.now();
        let tookEarly = false, stoppedAt = null;
        for (let i = 1; i <= options.memoryIterations; i++) {
          const index = (i - 1) % actions.length;
          try { await actions[index](i); } catch (error) {
            actionErrors[index] = (actionErrors[index] ?? 0) + 1;
            if (!(await responsive(page))) { stoppedAt = { iteration: i, action: index, reason: "the page stopped answering (busy in JavaScript)" }; log(`memory: page stopped answering at iteration ${i}`); break; }
            if (actionErrors[index] <= 2) { const shot = join(snapshotDir, `${options.songs}-memory-action${index}-${i}.png`); await withTimeout(page.screenshot({ path: shot }), 20_000).catch(() => {}); log(`memory action ${index} failed at iteration ${i}: ${String(error?.message ?? error).split("\n")[0]} (screenshot ${shot})`); } await page.keyboard.press("Escape").catch(() => {}); }
          if (i % 20 === 0) {
            samples.push(await sample(i));
            if (!tookEarly && i >= 20) { await takeHeapSnapshot(cdp, firstSnapshot); tookEarly = true; }
            log(`memory ${i}/${options.memoryIterations}: ${samples.at(-1).heapMB} MB, ${samples.at(-1).nodes} nodes`);
          }
        }
        if (stoppedAt) return { error: `stopped: ${stoppedAt.reason}`, stoppedAt, samples, actionErrors, minutes: round((Date.now() - startedAt) / 60_000, 1) };
        if (samples.at(-1).iteration !== options.memoryIterations) samples.push(await sample(options.memoryIterations));
        const fit = samples.length > 2 ? samples.slice(1) : samples;
        const n = fit.length, meanX = fit.reduce((sum, s) => sum + s.iteration, 0) / n;
        const slope = (key) => { const meanY = fit.reduce((sum, s) => sum + s[key], 0) / n; const num = fit.reduce((sum, s) => sum + (s.iteration - meanX) * (s[key] - meanY), 0); const den = fit.reduce((sum, s) => sum + (s.iteration - meanX) ** 2, 0); return den ? num / den : 0; };
        const heapSlopeKBPerIteration = round(slope("heapMB") * 1024, 1);
        const nodesSlopePerIteration = round(slope("nodes"), 2);
        const growthMB = round(samples.at(-1).heapMB - fit[0].heapMB, 1);
        let grewBy = null;
        if (tookEarly && (growthMB > 2 || heapSlopeKBPerIteration > 10)) {
          await takeHeapSnapshot(cdp, lastSnapshot);
          try { grewBy = diffSnapshots(firstSnapshot, lastSnapshot); } catch (error) { grewBy = { error: String(error) }; }
        }
        if (!options.keepHeapSnapshots) { rmSync(firstSnapshot, { force: true }); rmSync(lastSnapshot, { force: true }); }
        const snap = await page.evaluate(() => window.__perf.snapshot());
        return {
          median: { heapSlopeKBPerIteration, nodesSlopePerIteration, growthMB, finalHeapMB: samples.at(-1).heapMB },
          iterations: options.memoryIterations, minutes: round((Date.now() - startedAt) / 60_000, 1), samples, actionErrors,
          snapshots: grewBy ? { ...(options.keepHeapSnapshots ? { early: firstSnapshot, late: lastSnapshot } : {}), grewMostBySelfSize: grewBy } : null,
          errors: snap.errors.slice(0, 10),
        };
      } finally { await closeSession(session); }
    },
  };

  try {
    for (const name of options.only) {
      log(`scenario ${name}`);
      const started = Date.now();
      try { results.scenarios[name] = await scenarios[name](); }
      catch (error) { results.scenarios[name] = { error: String(error?.stack ?? error).slice(0, 1500) }; log(`scenario ${name} failed: ${String(error?.message ?? error).split("\n")[0]}`); }
      results.scenarios[name].wallSeconds = round((Date.now() - started) / 1000, 1);
      if (options.out) writeFileSync(options.out, JSON.stringify(results, null, 2));
    }
    results.meta.unknownSpotifyOps = JSON.parse(await fixtureGet("/__fixture/unknown-spotify-ops"));
    results.meta.finishedAt = new Date().toISOString();
    results.meta.machine.loadAverageAtEnd = loadavg().map((value) => round(value, 2));
  } finally {
    for (const session of sessions) await closeSession(session);
    await server.close();
  }
  const text = JSON.stringify(results, null, 2);
  if (options.out) writeFileSync(options.out, text);
  console.log(text);
}

// Resolves when the page has been quiet for `quietMs` (no long task, Spotify call or IndexedDB
// transaction), or after `maxMs`; returns the page time and whether it really went quiet.
async function waitQuiet(page, quietMs, maxMs) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const quietFor = await page.evaluate(() => window.__perf.quietFor());
    if (quietFor >= quietMs) return { at: await page.evaluate((ms) => performance.now() - ms, quietMs), quiet: true };
    await page.waitForTimeout(Math.min(500, Math.max(100, quietMs - quietFor)));
  }
  return { at: await page.evaluate(() => performance.now()), quiet: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
