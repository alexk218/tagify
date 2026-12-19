#!/usr/bin/env node
// Keeps config/spotify-compatibility.json in step with Spicetify's latest release.
// Tagify Manager on Windows reads this file when it can't reach Spicetify's release
// notes itself, so a stale range here tells people to downgrade Spotify for no reason.
import { readFileSync, writeFileSync } from "node:fs";

const CONFIG_PATH = new URL("../../config/spotify-compatibility.json", import.meta.url);

// Same pattern Tagify Manager uses (InstallationState.cs), e.g.
// Spotify for **Windows/Microsoft Store**: `1.2.14` -> `1.3.9`
const WINDOWS_RANGE = /Spotify\s+for\s+[*]*Windows[^:`]*[*]*:\s*`([\d.]+)`\s*->\s*`([\d.]+)`/i;
const VERSION = /^\d+(\.\d+){1,3}$/;

export function parseWindowsRange(body) {
  const match = WINDOWS_RANGE.exec(body ?? "");
  if (!match) return null;
  const [, min, max] = match;
  if (!VERSION.test(min) || !VERSION.test(max)) return null;
  return { min, max };
}

export function applyRelease(config, { tag, range }) {
  const next = structuredClone(config);
  next.spicetifyVersion = tag.replace(/^v/, "");
  next.spotify = { ...(next.spotify ?? {}), windows: { min: range.min, max: range.max } };
  return next;
}

async function main() {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "tagify-compat-sync" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch("https://api.github.com/repos/spicetify/cli/releases/latest", { headers });
  if (!response.ok) throw new Error(`Spicetify release lookup failed: HTTP ${response.status}`);
  const release = await response.json();

  const range = parseWindowsRange(release.body);
  if (!range) throw new Error(`Couldn't find the Windows Spotify range in Spicetify ${release.tag_name}'s notes`);

  const current = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  const next = applyRelease(current, { tag: release.tag_name, range });
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (text === readFileSync(CONFIG_PATH, "utf8")) {
    console.log(`Up to date: Spicetify ${release.tag_name}, Windows ${range.min} -> ${range.max}`);
    return;
  }
  writeFileSync(CONFIG_PATH, text);
  const old = current.spotify?.windows ?? {};
  console.log(`Updated: Windows ${old.min} -> ${old.max} became ${range.min} -> ${range.max} (Spicetify ${release.tag_name})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
