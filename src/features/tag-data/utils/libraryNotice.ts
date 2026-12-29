import type { OrchestratorResult } from "@/services/MigrationOrchestrator";

/** Upkeep Tagify does on its own at startup. It asks nothing of anyone, so it isn't announced. */
const QUIET_UPKEEP = new Set([
  "cleanupEmptyTracks",
  "cleanupInlineEditorEmptyTracks",
  "addTrackMetadata",
  "removeTrackInfoCache",
]);

/** Whether opening the library ended in something the person needs to know or decide. */
export function needsLibraryNotice(result: OrchestratorResult): boolean {
  if (result.isFreshInstall) return false;
  if (result.fallbackMode) return true;
  if (!result.success) return result.migrationsRun.length > 0;
  return Boolean(result.olderCopyNotRestored) || result.migrationsRun.some((name) => !QUIET_UPKEEP.has(name));
}
