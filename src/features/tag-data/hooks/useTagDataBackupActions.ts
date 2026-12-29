import { notifyPrivateNotesChanged, restorePrivateNotesBackup } from "@/services/sync/PrivateNotes";
import { extractPrivateNotesFromBackup } from "../utils/tagData.backup";
import { useCallback } from "react";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { flushLocalPersistence, getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import { restoreLocalDurableAppState } from "@/services/sync/DurableAppState";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { smartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import { prepareSmartPlaylistImport } from "@/features/smart-playlists";
import { TagDataStructure } from "@/types/tagData";
import { buildExportData } from "../utils/tagData.export";
import {
  keepPartsMissingFromBackup,
  downloadSafetyTagDataBackup,
  downloadTagDataBackup,
  extractAppStateFromBackup,
  extractCommunityStateFromBackup,
  extractTagDataFromBackup,
  hasCommunityBackupState,
  validateTagDataBackup,
} from "../utils/tagData.backup";
import { readCompleteBackupContents } from "../utils/tagData.backupContents";
import { dispatchTagDataUpdatedEvent } from "../utils/tagData.events";
import { normalizeTagDataStructure } from "../utils/tagData.schema";
import { checkImportFile, planImport, withImportDetails, type ImportPlan } from "../utils/tagData.importPlan";
import { finishImportSettings, planImportDetails, planImportSettings } from "../utils/tagData.importDetails";

const SETTINGS_WAITING_MESSAGE =
  "Everything is saved except your settings, because Tagify couldn't save them right now. It will try again the next time you open Tagify.";

/** A backup file checked for import: refused with reasons, or ready to preview. */
export type PreparedImport =
  | { kind: "rejected"; problems: string[] }
  | ReadyImport;

export interface ReadyImport {
  kind: "ready";
  plan: ImportPlan;
  /** Things worth knowing that don't stop the import. */
  notes: string[];
  backupData: unknown;
  databaseName: string;
}

interface UseTagDataBackupActionsOptions {
  tagData: TagDataStructure;
  /** Shows a library that is already saved. */
  applyPersistedSnapshot: (data: TagDataStructure) => void;
  /** Whether an edit on screen isn't saved yet. */
  hasUnsavedEdits: () => boolean;
}

export function useTagDataBackupActions({
  tagData,
  applyPersistedSnapshot,
  hasUnsavedEdits,
}: UseTagDataBackupActionsOptions) {
  /** Downloads the current library before it is replaced, and stops if that fails. */
  const saveSafetyBackup = useCallback(async (reason: "before-import" | "before-reset") => {
    await flushLocalPersistence();
    const current = await indexedDBStorage.loadAllStrict();
    try {
      if (downloadSafetyTagDataBackup(current, await readCompleteBackupContents(), reason)) {
        Spicetify.showNotification("Your current library was saved to Downloads first");
      }
    } catch (error) {
      console.error("Tagify: Could not save a copy of the current library", error);
      throw new Error("Tagify couldn't save a copy of your current library first, so nothing was changed. Please try again.");
    }
  }, []);

  const exportTagData = useCallback(async () => {
    try {
      // An edit made just before pressing Backup may still be waiting to be saved. When it can't be
      // (a full disk, or a restore in progress), the library saved so far is still worth backing up.
      const editsSaved = await flushLocalPersistence().then(() => !hasUnsavedEdits(), (error) => {
        console.error("Tagify: Could not save a recent edit before the backup", error);
        return false;
      });
      const data = await indexedDBStorage.loadAll();

      if (!data) {
        throw new Error("No tag data found");
      }

      downloadTagDataBackup(data, await readCompleteBackupContents());
      if (editsSaved) Spicetify.showNotification("Backup saved to Downloads folder");
      else Spicetify.showNotification("Backup saved to Downloads folder, but your latest changes couldn't be saved first and may be missing from the file.", true);
    } catch (error) {
      console.error("Failed to export tag data:", error);
      Spicetify.showNotification("Failed to export backup", true);
    }
  }, [hasUnsavedEdits]);

  const importTagData = useCallback(
    async (backupData: unknown) => {
      try {
        const { result: normalizedBackupData, failedPlaylistNames } = await smartPlaylistSyncService.restoreLibrary(async () => {
          const databaseName = getTagifyDatabaseName();
          const checkAccount = () => {
            if (getTagifyDatabaseName() !== databaseName) throw new Error("Your Spotify account changed. Return to the account where you started importing your backup.");
          };
          validateTagDataBackup(backupData);
          await flushLocalPersistence();
          const checked = keepPartsMissingFromBackup(
            backupData,
            normalizeTagDataStructure(extractTagDataFromBackup(backupData)),
            await indexedDBStorage.loadAllStrict(),
          );

          if ((checked.smartPlaylists?.length ?? 0) > 0) {
            try {
              const currentPlaylists =
                await spotifyApiService.getAllUserPlaylistReferencesStrict();
              checked.smartPlaylists = prepareSmartPlaylistImport(
                checked.smartPlaylists ?? [],
                currentPlaylists,
                { keepSavedMembership: true },
              ).playlists;
            } catch (error) {
              console.warn(
                "Could not verify imported smart-playlist bindings; membership will be re-confirmed later",
                error,
              );
            }
          }

          checkAccount();
          // Edits made while Spotify answered above belong in the copy, and stay where the file has nothing to replace them.
          await saveSafetyBackup("before-import");
          const normalizedBackupData = {
            ...keepPartsMissingFromBackup(backupData, checked, await indexedDBStorage.loadAllStrict()),
            smartPlaylists: checked.smartPlaylists,
          };

          checkAccount();
          const success = await indexedDBStorage.saveAll(normalizedBackupData);
          checkAccount();
          if (!success) {
            throw new Error("Failed to save imported data to storage");
          }
          // Show the imported library as soon as it is saved, even if restoring
          // the remaining details below fails.
          applyPersistedSnapshot(normalizedBackupData);

          return normalizedBackupData;
        });
        applyPersistedSnapshot(await indexedDBStorage.loadAllStrict());
        const privateNotes = extractPrivateNotesFromBackup(backupData);
        const communityState = extractCommunityStateFromBackup(backupData);
        // The library is already replaced, so the rest of the file still has to be put in place.
        const communityRestored = !communityState || !hasCommunityBackupState(communityState) ||
          await indexedDBStorage.restoreCommunityBackupState(communityState);
        if (privateNotes) await restorePrivateNotesBackup(privateNotes);
        const appState = extractAppStateFromBackup(backupData);
        if (appState) await restoreLocalDurableAppState(appState);

        dispatchTagDataUpdatedEvent("import");
        if (!communityRestored) throw new Error("Tag data imported, but Community provenance could not be restored");

        Spicetify.showNotification(
          `Imported ${Object.keys(normalizedBackupData.tracks).length} tracks and ${
            Object.keys(normalizedBackupData.playlists).length
          } playlists, ${Object.keys(normalizedBackupData.artists).length} artists, and ${
            normalizedBackupData.smartPlaylists?.length ?? 0
          } smart playlists successfully!`,
        );
        if (failedPlaylistNames.length) {
          Spicetify.showNotification("Your backup is imported and your Smart Playlist connections are kept. Spotify couldn’t check every playlist yet; enabled playlists will be checked again automatically.", true);
        }
      } catch (error) {
        console.error("Failed to import tag data:", error);
        Spicetify.showNotification(
          error instanceof Error ? error.message : "Failed to import backup",
          true,
        );
        throw error;
      }
    },
    [applyPersistedSnapshot],
  );

  /**
   * Checks a backup file and works out what importing it would change, without saving anything.
   * The result goes to the import preview; `confirmImport` saves it.
   */
  const prepareImport = useCallback(async (backupData: unknown): Promise<PreparedImport> => {
    const check = checkImportFile(backupData);
    if (check.problems.length) return { kind: "rejected", problems: check.problems };
    try {
      validateTagDataBackup(backupData);
    } catch (error) {
      return { kind: "rejected", problems: [error instanceof Error ? error.message : "This file can't be imported."] };
    }
    const databaseName = getTagifyDatabaseName();
    await flushLocalPersistence();
    const saved = await indexedDBStorage.loadAllStrict();
    let incoming = keepPartsMissingFromBackup(
      backupData,
      normalizeTagDataStructure(extractTagDataFromBackup(backupData)),
      saved,
    );
    if ((incoming.smartPlaylists?.length ?? 0) > 0) {
      try {
        incoming.smartPlaylists = prepareSmartPlaylistImport(
          incoming.smartPlaylists ?? [],
          await spotifyApiService.getAllUserPlaylistReferencesStrict(),
          { keepSavedMembership: true, saved: saved.smartPlaylists },
        ).playlists;
      } catch (error) {
        console.warn("Could not verify imported smart-playlist bindings; membership will be re-confirmed later", error);
      }
    }
    await flushLocalPersistence();
    // Edits made while Spotify answered above are part of what the preview compares against.
    const current = await indexedDBStorage.loadAllStrict();
    const checkedSmartPlaylists = incoming.smartPlaylists;
    incoming = { ...keepPartsMissingFromBackup(backupData, incoming, current), smartPlaylists: checkedSmartPlaylists };
    const plan = withImportDetails(planImport(current, incoming), await planImportDetails(backupData));
    return { kind: "ready", plan, notes: check.notes, backupData, databaseName };
  }, []);

  /**
   * Saves a prepared import: a copy of the library goes to Downloads first, then only the
   * differences are saved together, with an undo point: the library, private notes, Community
   * details and settings. Stops if anything but the settings changed since the preview.
   */
  const confirmImport = useCallback(async (prepared: ReadyImport): Promise<{ undoId: string }> => {
    try {
      const { result: undo, failedPlaylistNames } = await smartPlaylistSyncService.restoreLibrary(async () => {
        if (getTagifyDatabaseName() !== prepared.databaseName) {
          throw new Error("Your Spotify account changed. Return to the account where you started importing your backup.");
        }
        await saveSafetyBackup("before-import");
        const details = prepared.plan.details && {
          ...prepared.plan.details, settings: await planImportSettings(prepared.backupData),
        };
        const undo = await indexedDBStorage.applyImportPlan({ ...prepared.plan, details }, prepared.databaseName);
        applyPersistedSnapshot(await indexedDBStorage.loadAllStrict());
        return undo;
      });
      applyPersistedSnapshot(await indexedDBStorage.loadAllStrict());
      // Everything is saved by now, so a problem here must not read as a failed import.
      const settingsSaved = await finishImportSettings().then(() => true, (error) => {
        console.error("Tagify: Could not put the imported settings in place", error);
        return false;
      });
      if (Object.keys(prepared.plan.details?.notes ?? {}).length) notifyPrivateNotesChanged(true);
      dispatchTagDataUpdatedEvent("import");
      if (!settingsSaved) Spicetify.showNotification(SETTINGS_WAITING_MESSAGE, true);
      if (failedPlaylistNames.length) {
        Spicetify.showNotification("Your backup is imported and your Smart Playlist connections are kept. Spotify couldn’t check every playlist yet; enabled playlists will be checked again automatically.", true);
      }
      return { undoId: undo.id };
    } catch (error) {
      console.error("Failed to import tag data:", error);
      throw error;
    }
  }, [applyPersistedSnapshot, saveSafetyBackup]);

  /** Puts back what the last import changed, keeping anything edited since. */
  const undoLastImport = useCallback(async (undoId: string) => {
    // Checked in Spotify again, as after an import, so songs missing from an older list aren't taken for removals.
    const { result: saved } = await smartPlaylistSyncService.restoreLibrary(async () => {
      const undone = await indexedDBStorage.undoImport(undoId, getTagifyDatabaseName());
      applyPersistedSnapshot(await indexedDBStorage.loadAllStrict());
      return undone;
    });
    applyPersistedSnapshot(await indexedDBStorage.loadAllStrict());
    let kept = saved.kept;
    let settingsSaved = true;
    try {
      kept += await finishImportSettings();
    } catch (error) {
      console.error("Tagify: Could not put the earlier settings back", error);
      settingsSaved = false;
    }
    notifyPrivateNotesChanged(true);
    dispatchTagDataUpdatedEvent("import");
    if (!settingsSaved) Spicetify.showNotification(SETTINGS_WAITING_MESSAGE, true);
    Spicetify.showNotification(kept
      ? `Import undone. ${kept} ${kept === 1 ? "item you changed" : "items you changed"} since the import kept your newer edits.`
      : "Import undone");
  }, [applyPersistedSnapshot]);

  const resetTagData = useCallback(async () => {
    try {
      const resetData = JSON.parse(JSON.stringify(defaultTagData)) as TagDataStructure;
      await saveSafetyBackup("before-reset");

      const success = await indexedDBStorage.saveAll(resetData, "reset");
      if (!success) {
        throw new Error("Failed to reset tag data in storage");
      }

      applyPersistedSnapshot(resetData);
      dispatchTagDataUpdatedEvent("import");
    } catch (error) {
      console.error("Failed to reset tag data:", error);
      throw error;
    }
  }, [applyPersistedSnapshot]);

  const exportData = useCallback(
    () => buildExportData(tagData),
    [tagData],
  );

  return {
    exportData,
    exportTagData,
    importTagData,
    prepareImport,
    confirmImport,
    undoLastImport,
    resetTagData,
  };
}
