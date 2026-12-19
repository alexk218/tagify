import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWindowsRange, applyRelease } from "./sync-spotify-compatibility.mjs";

test("reads the Windows range from Spicetify's release notes", () => {
  const body = "### Compatibility\n- Spotify for **Windows/Microsoft Store**: `1.2.14` -> `1.3.9`\n- Spotify for **macOS**: `1.2.14` -> `1.3.9`";
  assert.deepEqual(parseWindowsRange(body), { min: "1.2.14", max: "1.3.9" });
});

test("returns null when the notes have no Windows range", () => {
  assert.equal(parseWindowsRange("Bug fixes only"), null);
  assert.equal(parseWindowsRange(undefined), null);
});

test("keeps the override switch and updates the range and Spicetify version", () => {
  const config = { useOverride: false, spicetifyVersion: "2.38.4", spotify: { windows: { min: "1.2.14", max: "1.2.80" } } };
  const next = applyRelease(config, { tag: "v2.46.7", range: { min: "1.2.14", max: "1.3.9" } });
  assert.deepEqual(next, { useOverride: false, spicetifyVersion: "2.46.7", spotify: { windows: { min: "1.2.14", max: "1.3.9" } } });
  assert.equal(config.spotify.windows.max, "1.2.80");
});
