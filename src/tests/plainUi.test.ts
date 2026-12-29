import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// AGENTS.md, "No AI-looking UI": no gradient backgrounds or uppercase labels. These files had some
// before the check existed. Lower a number when you clean a file up; never raise one or add a file.
const ALREADY_THERE: Record<string, number> = {
  "src/features/community-updates/CommunityUpdates.module.css": 1,
  "src/features/community/CloudRecoveryModal.module.css": 1,
  "src/features/community/CloudSyncModal.module.css": 3,
  "src/features/entity-views/components/EntityDetailsCard.module.css": 1,
  "src/features/filter-state/components/BasicTagFilterBar.module.css": 1,
  "src/features/multi-track-tagging/components/MultiTrackDetails.module.css": 1,
  "src/features/playlist-state/components/AlbumTrackList.module.css": 1,
  "src/features/playlist-state/components/ApplyToTracksDialog.module.css": 1,
  "src/features/smart-playlists/components/SmartPlaylistModal.module.css": 4,
  "src/features/smart-playlists/components/SmartPlaylistSharingDialog.module.css": 1,
  "src/features/tag-data/components/DataManager.module.css": 1,
  "src/features/tag-data/components/TagManager.module.css": 2,
  "src/features/track-session/components/TrackCommunityPanel.module.css": 1,
  "src/features/track-session/components/TrackDetailsCommunity.module.css": 1,
  "src/features/track-session/components/TrackList.module.css": 14,
};

const root = join(__dirname, "../..");
const styles = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? styles(path) : entry.name.endsWith(".css") ? [path] : [];
});

describe("plain Tagify styling", () => {
  it("adds no gradients or uppercase labels", () => {
    const counts = Object.fromEntries(styles(join(root, "src")).map((path) => {
      const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      const found = css.match(/(?:linear|radial|conic)-gradient\(|text-transform:\s*uppercase/g) ?? [];
      return [relative(root, path).split("\\").join("/"), found.length] as const;
    }).filter(([, count]) => count > 0));
    expect(counts).toEqual(ALREADY_THERE);
  });
});
