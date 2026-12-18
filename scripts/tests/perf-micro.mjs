// Times the page's per-edit library computations at a given size, in Node.
// Run: SONGS=50000 node scripts/tests/perf-micro.mjs   (RUNS=7 by default; prints median ms per case)
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
const require = createRequire(import.meta.url);
const { build } = createRequire(createRequire(require.resolve("vitest")).resolve("vite"))("esbuild");
const project = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const result = await build({
  entryPoints: [resolve(project, "scripts/tests/fixtures/perf-micro.ts")], bundle: true, write: false, platform: "node", format: "esm",
  tsconfig: resolve(project, "tsconfig.json"), define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
  // Some imported modules touch browser globals when they load; give them inert stand-ins.
  banner: { js: "const __store = new Map(); globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.removeEventListener ??= () => {}; globalThis.localStorage ??= { getItem: (k) => __store.get(k) ?? null, setItem: (k, v) => __store.set(k, String(v)), removeItem: (k) => __store.delete(k), key: () => null, length: 0 }; globalThis.document ??= { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible', hasFocus: () => true };" },
  // Browser-only modules the measured functions import but never call here.
  loader: { ".css": "empty", ".module.css": "empty", ".png": "empty", ".gif": "empty", ".svg": "empty" },
});
const directory = mkdtempSync(resolve(tmpdir(), "tagify-perf-micro-"));
const file = resolve(directory, "bundle.mjs");
writeFileSync(file, result.outputFiles[0].text);
try { await import(pathToFileURL(file).href); } finally { rmSync(directory, { recursive: true, force: true }); }
