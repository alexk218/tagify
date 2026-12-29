// Runs the real Tagify page in throwaway Chromium profiles with every outside request blocked and recorded.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPerfServer } from "../perf-audit.mjs";
import { installFaults } from "./faults.mjs";
import { readInventory } from "./inventory.mjs";

function loadPlaywright() {
  for (const load of [
    () => createRequire(import.meta.url)("playwright"),
    () => createRequire(new URL("../../../../tagify-community/package.json", import.meta.url))("@playwright/test"),
    () => createRequire(`${process.env.NODE_PATH || "/usr/local/lib/node_modules"}/`)("playwright"),
  ]) try { return load(); } catch { /* try the next place it can live */ }
  throw new Error("Playwright isn't installed.");
}

export async function startDrill({ port = 4395 } = {}) {
  const { chromium } = loadPlaywright();
  const server = await startPerfServer({ port, quiet: true });
  const root = mkdtempSync(join(tmpdir(), "tagify-restore-drill-"));
  const outside = [];
  const profiles = new Set();
  let files = 0, made = 0;

  /** A new, empty profile. `songs` picks the invented Spotify account it signs in to. */
  async function profile(name, { songs = 10, seed = 1 } = {}) {
    const dir = join(root, `${name}-${++made}`);
    mkdirSync(dir);
    let context, stopped, page;
    const errors = [];
    const self = {
      name, dir, errors, downloads: [], get page() { return page; }, get context() { return context; },
      async start() {
        context = await chromium.launchPersistentContext(dir, { headless: true, acceptDownloads: true, viewport: { width: 1280, height: 900 } });
        await context.addInitScript(installFaults);
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== server.url && !["blob:", "data:"].includes(url.protocol)) {
            outside.push({ url: url.href, body: route.request().postData() ?? "" });
            return route.abort();
          }
          if (url.pathname === "/__drill/blank") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Drill</title>" });
          if (url.pathname === "/__drill/stopped") { stopped?.(url.searchParams.get("label")); return undefined; }
          return route.continue();
        });
      },
      /** Opens a page that shares the profile's storage but doesn't run Tagify. */
      async blank(work) {
        const blank = await context.newPage();
        try { await blank.goto(`${server.url}/__drill/blank`); return await work(blank); } finally { await blank.close(); }
      },
      inventory: () => self.blank(readInventory),
      async open() {
        page = await context.newPage();
        page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
        page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 300)); });
        page.on("download", (download) => { self.downloads.push(download); });
        await page.goto(`${server.url}/?songs=${songs}&seed=${seed}`);
        await page.locator('button[aria-label="Import your tag data"]').waitFor({ timeout: 60_000 });
        await page.getByText("Loading tag data...").waitFor({ state: "detached", timeout: 60_000 });
        await page.waitForTimeout(700);
        // First-run questions and one-time notices cover the page. Answer them as a person would.
        for (let round = 0; round < 5; round++) {
          const notice = page.locator(".tagify-portal, [role=dialog]").getByRole("button", { name: /^(Got it|Skip|Close|Not now)$/ }).first();
          if (!(await notice.isVisible())) break;
          await notice.click();
          await page.waitForTimeout(400);
        }
        return page;
      },
      async closePage() { await page?.close(); page = null; },
      /** Quits the browser, even with a page stuck mid-save, and starts it again on the same profile. */
      async restart() { await context.close(); page = null; self.downloads.length = 0; await self.start(); },
      /**
       * Samples the browser's memory (its whole process tree; Linux only) and the profile's size on disk
       * four times a second while `work` runs. Sizes are in MB, time in seconds.
       */
      async measure(work) {
        const command = (name, args) => spawnSync(name, args, { encoding: "utf8" }).stdout;
        const memory = () => {
          const processes = command("ps", ["-eo", "pid=,ppid=,args="]).split("\n").map((line) => line.trim().split(/\s+/)).filter((line) => line.length > 2);
          const ours = new Set(processes.filter((line) => line.some((word) => word.includes(dir))).map(([pid]) => pid));
          for (let grew = true; grew;) { grew = false; for (const [pid, parent] of processes) if (ours.has(parent) && !ours.has(pid)) { ours.add(pid); grew = true; } }
          // Proportional size, so memory shared between the browser's processes is counted once.
          return [...ours].reduce((sum, pid) => { try { return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))[1]); } catch { return sum; } }, 0) / 1024;
        };
        const disk = () => Number.parseInt(command("du", ["-sk", dir]), 10) / 1024;
        const at = { memory: memory(), disk: disk() }; const peak = { ...at };
        const timer = setInterval(() => { peak.memory = Math.max(peak.memory, memory()); peak.disk = Math.max(peak.disk, disk()); }, 250);
        const started = performance.now();
        try { const result = await work(); const seconds = (performance.now() - started) / 1000; return { result, cost: { seconds: +seconds.toFixed(1), memoryBefore: Math.round(at.memory), memoryPeak: Math.round(peak.memory), diskBefore: Math.round(at.disk), diskPeak: Math.round(peak.disk), diskAfter: Math.round(disk()) } }; } finally { clearInterval(timer); }
      },
      /** Kills the browser with no chance to finish saving, as a crash or power button would, then starts it again. */
      async kill() {
        spawnSync("pkill", ["-9", "-f", "--", `--user-data-dir=${dir}`]);
        await context.close().catch(() => {}); page = null; self.downloads.length = 0;
        rmSync(join(dir, "SingletonLock"), { force: true });
        await self.start();
      },
      seed: () => self.blank(async (blank) => {
        await blank.goto(`${server.url}/?seed-library=1&songs=${songs}&seed=${seed}`);
        await blank.waitForFunction(() => window.__seedResult, null, { timeout: 180_000 });
        const result = await blank.evaluate(() => window.__seedResult);
        if (result.error) throw new Error(result.error);
        return result;
      }),
      /** Changes saved records directly, without Tagify. `edit` runs in the page. */
      edit: (edit, argument) => self.blank((blank) => blank.evaluate(async ([source, value]) => {
        const name = (await indexedDB.databases()).find((entry) => /tagify/i.test(entry.name)).name;
        const db = await new Promise((resolve, reject) => { const r = indexedDB.open(name); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        const tx = db.transaction([...db.objectStoreNames], "readwrite");
        const done = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
        (0, eval)(`(${source})`)(tx, value);
        await done; db.close();
      }, [edit.toString(), argument])),
      async export() {
        const path = join(root, `export-${++files}.json`);
        const [download] = await Promise.all([
          page.waitForEvent("download", { timeout: 120_000 }),
          page.locator('button[title="Backup your tag data"]').click(),
        ]);
        await download.saveAs(path);
        return path;
      },
      /** The newest file Tagify put in Downloads, kept past the browser that downloaded it. */
      async lastDownload() { const path = join(root, `download-${++files}.json`); await self.downloads.at(-1).saveAs(path); return path; },
      /** Picks a file with the real import button and waits for what Tagify says about it. */
      async choose(path) {
        await page.evaluate(() => { const old = document.getElementById("notification"); if (old) old.hidden = true; });
        const [chooser] = await Promise.all([
          page.waitForEvent("filechooser"),
          page.locator('button[aria-label="Import your tag data"]').click(),
        ]);
        await chooser.setFiles(path);
        const dialog = page.getByRole("dialog").filter({ has: page.locator("#import-preview-title") });
        const toast = page.waitForFunction(() => { const n = document.getElementById("notification"); return n && !n.hidden && n.textContent; }, null, { timeout: 120_000 }).then((h) => h.jsonValue());
        const seen = await Promise.race([dialog.waitFor({ timeout: 120_000 }).then(() => null), toast.catch(() => null)]);
        if (seen) return { toast: seen };
        return { dialog, title: await page.locator("#import-preview-title").innerText(), text: await dialog.innerText() };
      },
      /** Presses Import. Resolves to the stopped boundary, or to what the dialog says at the end. */
      async confirm({ stopAt = null, stopInside = null, failAt = null } = {}) {
        const halted = new Promise((resolve) => { stopped = resolve; });
        await page.evaluate(([stop, inside, fail]) => Object.assign(window.__drill, { armed: true, stopAt: stop, stopInside: inside, failAt: fail, log: [], attempts: 0, failed: null }), [stopAt, stopInside, failAt]);
        const dialog = page.getByRole("dialog").filter({ has: page.locator("#import-preview-title") });
        const button = dialog.getByRole("button", { name: /^(Import|Import anyway|Finish restoring)$/ });
        // The preview can already hold a warning, so only a new one means the import ended badly.
        const warnings = await dialog.getByRole("alert").allInnerTexts();
        const pressed = button.click({ noWaitAfter: true }).catch(() => {});
        const finished = page.waitForFunction((known) => {
          const title = document.getElementById("import-preview-title")?.textContent;
          return title === "Backup imported" || [...document.querySelectorAll('[role="dialog"] [role="alert"]')].some((alert) => !known.includes(alert.innerText));
        }, warnings, { timeout: 180_000 }).then(() => null, () => null);
        // A save can also be stopped just after the dialog appears, which freezes the page while it is being read.
        const read = async () => {
          await finished; await pressed;
          await page.waitForTimeout(300);
          return { text: await dialog.innerText(), ...(await page.evaluate(() => { window.__drill.armed = false; return { log: window.__drill.log, failed: window.__drill.failed }; })) };
        };
        const reading = read();
        reading.catch(() => {});
        return Promise.race([halted.then((label) => ({ stopped: label })), reading]);
      },
      async stop() { await context?.close().catch(() => {}); profiles.delete(self); },
    };
    profiles.add(self);
    await self.start();
    return self;
  }
  return {
    server, root, outside, profile,
    file(contents) { const path = join(root, `file-${++files}.json`); writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents)); return path; },
    async close() { for (const item of [...profiles]) await item.stop(); await server.close(); rmSync(root, { recursive: true, force: true }); },
  };
}
