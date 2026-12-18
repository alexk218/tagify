import { describe, expect, it } from "vitest";
import type { SpotifyTrackSearchResult } from "@/services/SpotifyTrackSearch";
import { lookupSearchTerm, lookupTitle, pickSameSong } from "../NowPlayingLookupMatching";

const result = (id: string, name: string, artists: string[], album: string | null = null, playable = true): SpotifyTrackSearchResult => ({
  id: id.padEnd(22, "0"), name, artists, album, playable,
});
const lookup = (title: string, artists: string[], version: string | null = null, album: string | null = null) =>
  ({ requestId: "req-1", title, version, artists, album });

// Spotify's answer to "Darling Remy Castel Remix Bright Ferry", 2026-10-28 (first five results).
const darling = [
  result("remix", "Darling - Remy Castel Remix", ["Six Rooms", "Remy Castel"], "Sweet Lullaby Days"),
  result("single", "Darling (feat. CORALIE & Mateo Rivas)", ["Bright Ferry", "CORALIE", "Mateo Rivas"], "Darling (feat. CORALIE & Mateo Rivas)"),
  result("deluxe", "Darling (feat. CORALIE & Mateo Rivas)", ["Bright Ferry", "CORALIE", "Mateo Rivas"], "What Is Home? (Deluxe Edition)"),
  result("gunlean", "Gun Lean Remix", ["Russ Millions", "Ms Banks"]),
  result("live", "Max Styler - Live at Portola Music Festival", ["Max Styler"]),
];

describe("Now playing lookup matching", () => {
  it("a remix is never the original, and the original is never the remix", () => {
    expect(pickSameSong(lookup("Darling", ["Six Rooms"]), darling)).toBeNull();
    expect(pickSameSong(lookup("Darling", ["Six Rooms"], "Remy Castel Remix"), darling)).toBe(darling[0].id);
    expect(pickSameSong(lookup("Darling - Remy Castel Remix", ["Six Rooms"]), darling)).toBe(darling[0].id);
    expect(pickSameSong(lookup("Darling", ["Bright Ferry"], "Remy Castel Remix"), darling)).toBeNull();
  });

  it("featured artists and remasters name the same recording", () => {
    expect(pickSameSong(lookup("Darling", ["Bright Ferry"]), darling)).toBe(darling[1].id);
    expect(pickSameSong(lookup("Darling", ["Bright Ferry"], "Remastered 2011"), darling)).toBe(darling[1].id);
    expect(pickSameSong(lookup("Song", ["Band"]), [result("x", "Song - 2011 Remaster", ["Band"])])).toBe("x".padEnd(22, "0"));
  });

  it("needs an artist in common, and splits a lookup's joined artists", () => {
    expect(pickSameSong(lookup("Darling", ["Someone Else"]), darling)).toBeNull();
    expect(pickSameSong(lookup("Darling", ["Bright Ferry & CORALIE"]), darling)).toBe(darling[1].id);
    expect(pickSameSong(lookup("Darling", ["The Bright Ferry"]), darling)).toBe(darling[1].id);
  });

  it("prefers the title written the same, then the lookup's album, then a playable song", () => {
    expect(pickSameSong(lookup("Darling", ["Bright Ferry"], null, "What Is Home? (Deluxe Edition)"), darling)).toBe(darling[2].id);
    const written = [result("feat", "Song (feat. X)", ["Band"]), result("plain", "Song", ["Band"])];
    expect(pickSameSong(lookup("Song", ["Band"]), written)).toBe(written[1].id);
    const playable = [result("blocked", "Song", ["Band"], null, false), result("open", "Song", ["Band"])];
    expect(pickSameSong(lookup("Song", ["Band"]), playable)).toBe(playable[1].id);
    expect(pickSameSong(lookup("Song", ["Band"]), [playable[0]])).toBe(playable[0].id);
  });

  it("other versions stay apart: live, edits, sped up", () => {
    const versions = [result("live", "Song - Live", ["Band"]), result("edit", "Song (Radio Edit)", ["Band"]), result("sped", "Song - Sped Up", ["Band"])];
    expect(pickSameSong(lookup("Song", ["Band"]), versions)).toBeNull();
    expect(pickSameSong(lookup("Song", ["Band"], "Radio Edit"), versions)).toBe(versions[1].id);
    expect(pickSameSong(lookup("Song", ["Band"], "Live"), versions)).toBe(versions[0].id);
  });

  it("writes the version once and searches for title, version and first artist", () => {
    expect(lookupTitle({ title: "Darling", version: "Remy Castel Remix" })).toBe("Darling (Remy Castel Remix)");
    expect(lookupTitle({ title: "Darling - Remy Castel Remix", version: "remy castel remix" })).toBe("Darling - Remy Castel Remix");
    expect(lookupTitle({ title: "darling remy castel remix", version: "remy castel remix" })).toBe("darling remy castel remix");
    expect(lookupTitle({ title: "Darling", version: null })).toBe("Darling");
    expect(lookupSearchTerm({ title: "Darling (feat. CORALIE)", version: "Remy Castel Remix", artists: ["Six Rooms", "Remy Castel"] }))
      .toBe("Darling Remy Castel Remix Six Rooms");
  });
});
