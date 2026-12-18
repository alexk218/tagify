import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TO_TAG_KEY, addToTag, removeFromToTag } from "../toTagStore";
import {
  TO_TAG_ENABLED_KEY,
  migrateToTagEnabled,
  readToTagEnabled,
  setToTagEnabled,
  startToTagEnabledMigration,
} from "../toTagSetting";
import { readLocalDurableAppState, restoreLocalDurableAppState } from "@/services/sync/DurableAppState";

const song = (n: number) => ({ uri: `spotify:track:song${n}`, name: `Song ${n}`, artists: "Artist", album: "", image: "", addedAt: 1 });
const TAGGED = "tagify:tagData";

describe("To Tag setting", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  describe("update step", () => {
    it("keeps To Tag on for someone who already has songs on the list", () => {
      localStorage.setItem(TO_TAG_KEY, JSON.stringify([song(1), song(2)]));
      const tagged = JSON.stringify({ tracks: { "spotify:track:song1": { rating: 4, dateModified: 1234 } } });
      localStorage.setItem(TAGGED, tagged);

      expect(migrateToTagEnabled()).toBe(true);
      expect(localStorage.getItem(TO_TAG_ENABLED_KEY)).toBe("true");
      expect(readToTagEnabled()).toBe(true);
      // Only the setting is written: the list and saved songs (and their dates) are untouched.
      expect(JSON.parse(localStorage.getItem(TO_TAG_KEY)!)).toHaveLength(2);
      expect(localStorage.getItem(TAGGED)).toBe(tagged);

      // Runs once: ticking every song off afterwards doesn't hide the feature.
      removeFromToTag(["spotify:track:song1", "spotify:track:song2"]);
      expect(migrateToTagEnabled()).toBe(false);
      expect(readToTagEnabled()).toBe(true);
    });

    it("turns To Tag off for someone whose list is empty, without storing a choice", () => {
      localStorage.setItem(TAGGED, JSON.stringify({ tracks: { "spotify:track:a": { rating: 3 } } }));
      expect(migrateToTagEnabled()).toBe(false);
      expect(readToTagEnabled()).toBe(false);
      expect(localStorage.getItem(TO_TAG_ENABLED_KEY)).toBeNull();
    });

    it("starts off for someone new", () => {
      startToTagEnabledMigration();
      expect(readToTagEnabled()).toBe(false);
      expect(localStorage.getItem(TO_TAG_ENABLED_KEY)).toBeNull();
    });

    it("turns on when a list arrives from saved settings after startup", async () => {
      // Restoring a backup onto a computer with no list yet: nothing is here when Tagify starts.
      startToTagEnabledMigration();
      expect(readToTagEnabled()).toBe(false);

      await restoreLocalDurableAppState({ preferences: { [TO_TAG_KEY]: [song(1)] } });
      expect(localStorage.getItem(TO_TAG_ENABLED_KEY)).toBe("true");
      expect(readToTagEnabled()).toBe(true);
    });

    it("never overrides a choice made in Settings", () => {
      setToTagEnabled(false);
      localStorage.setItem(TO_TAG_KEY, JSON.stringify([song(1)]));
      expect(migrateToTagEnabled()).toBe(false);
      expect(readToTagEnabled()).toBe(false);
    });
  });

  describe("Settings switch", () => {
    it("stores the choice and carries it in saved settings", () => {
      setToTagEnabled(true);
      expect(readToTagEnabled()).toBe(true);
      expect(readLocalDurableAppState().preferences).toMatchObject({ [TO_TAG_ENABLED_KEY]: true });

      setToTagEnabled(false);
      expect(readToTagEnabled()).toBe(false);
      expect(readLocalDurableAppState().preferences).toMatchObject({ [TO_TAG_ENABLED_KEY]: false });
    });

    it("keeps the list when turned off", () => {
      setToTagEnabled(true);
      addToTag([{ uri: "spotify:track:keep", name: "Keep" }]);
      setToTagEnabled(false);
      expect(JSON.parse(localStorage.getItem(TO_TAG_KEY)!)).toEqual([expect.objectContaining({ uri: "spotify:track:keep" })]);
      setToTagEnabled(true);
      expect(readToTagEnabled()).toBe(true);
    });
  });
});
