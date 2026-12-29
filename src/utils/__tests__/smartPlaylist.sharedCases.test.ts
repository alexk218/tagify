// The shared smart playlist cases (@tagify/sync-contracts fixtures/smart-playlist-match/cases.v1.json),
// run through the app's own matcher. Community's database runs the same file
// (packages/tagify-community/supabase/tests/smart_playlist_match_cases.sql). A case this app answers
// differently from `expect.desktop` fails here unless the file lists it under knownFailures.desktop.
import { describe, expect, it } from "vitest";
import fixture from "@tagify/sync-contracts/fixtures/smart-playlist-match/cases.v1.json";
import type { TrackData } from "@/types/tagData";
import type { SmartPlaylistFilterCriteria } from "@/types/smartPlaylist.types";
import { evaluateTrackMatchesCriteria } from "@/utils/smartPlaylist.criteria";

const known: Record<string, string> = fixture.knownFailures.desktop;

describe("shared smart playlist cases", () => {
  it.each(fixture.holds.map((item) => [item.id, item] as const))("%s", (id, item) => {
    // The app stores "not rated" and "no energy" as 0.
    const track = {
      tagIds: item.song.tagIds, rating: item.song.rating ?? 0, energy: item.song.energy ?? 0,
      bpm: item.song.bpm, camelotKey: null,
    } as unknown as TrackData;
    const held = evaluateTrackMatchesCriteria(track, item.criteria as unknown as SmartPlaylistFilterCriteria, null);
    if (id in known) expect(held, `${id} is listed as a known failure but passes: remove it from the list`).not.toBe(item.expect.desktop);
    else expect(held, item.what).toBe(item.expect.desktop);
  });
});
