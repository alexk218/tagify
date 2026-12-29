import { describe, expect, it } from "vitest";
import { isTrackEmpty } from "@/features/tag-data";
import type { TrackData } from "@/types/tagData";
import type { SmartPlaylistFilterCriteria } from "../../model/smartPlaylist.types";
import { applySmartPlaylistCriteriaToTrack } from "../smartPlaylist.syncUtils";

/**
 * How a Smart Playlist's own edits to a song compare with the edits the person makes (see tag-data's
 * tagData.annotationRules tests). This records existing behaviour; it doesn't say it is right.
 */
const NOW = 50_000;
const SONG: TrackData = {
  name: "Velvet Harbor", artists: "Paper Lanterns", rating: 3, energy: 4, bpm: 120, tagIds: ["tag_calm"], dateCreated: 1_000, dateModified: 2_000,
};
const NO_RULES: SmartPlaylistFilterCriteria = {
  includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
};
const apply = (song: TrackData, rules: Partial<SmartPlaylistFilterCriteria>) => applySmartPlaylistCriteriaToTrack(song, { ...NO_RULES, ...rules }, NOW, null);

describe("edits a Smart Playlist makes (existing behaviour, not endorsed)", () => {
  it("move the song in Last Updated, unlike an automatic tag rule", () => {
    const needsNight = { includeTagClauses: [{ operator: "AND" as const, tagIds: ["tag_night"], excludedTagIds: [] }] };
    expect(apply(SONG, needsNight)).toEqual({ ...SONG, tagIds: ["tag_calm", "tag_night"], dateModified: NOW });
  });

  it("leave a blank song after taking off its last tag, which every edit by the person removes", () => {
    const onlyTagged = { ...SONG, rating: 0, energy: 0 };
    const left = apply(onlyTagged, { includeTagClauses: [{ operator: "AND", tagIds: [], excludedTagIds: ["tag_calm"] }] });
    expect(left).toEqual({ ...onlyTagged, tagIds: [], dateModified: NOW });
    expect(isTrackEmpty(left)).toBe(true);
  });
});
