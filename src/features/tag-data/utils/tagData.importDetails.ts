import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import { applyLocalSettingsChanges, planLocalSettingsChanges } from "@/services/sync/DurableAppState";
import {
  extractAppStateFromBackup,
  extractCommunityStateFromBackup,
  extractPrivateNotesFromBackup,
  hasCommunityBackupState,
} from "./tagData.backup";
import { planNoteChanges, sameCommunityRecords, type CommunityRecords, type ImportDetails } from "./tagData.importPlan";

/**
 * Holds the ID of the import whose settings are in place, saved right after them. localStorage
 * reaches the disk seconds later than the library does, so the pending record is only forgotten
 * once a later startup finds this mark: a crash in between loses the mark along with the settings.
 */
const settingsInPlaceKey = (account = getTagifyDatabaseName()) => `tagify:import-settings-in-place:${account}`;

/** What importing a backup would change besides the library: private notes, Community details and settings. */
export async function planImportDetails(backupData: unknown): Promise<ImportDetails> {
  const saved = await indexedDBStorage.readImportDetails();
  const notes = extractPrivateNotesFromBackup(backupData);
  const state = extractCommunityStateFromBackup(backupData);
  let community: ImportDetails["community"] = null;
  if (state && hasCommunityBackupState(state)) {
    const after: CommunityRecords = {
      policy: [
        ...(state.publicationPolicy ? [{ id: "publication-policy", ...state.publicationPolicy }] : []),
        ...(state.ownerIdentityMapping ? [{ id: "owner-identity-mapping", ...state.ownerIdentityMapping }] : []),
      ],
      installations: state.installations,
      rollbacks: [],
    };
    if (!sameCommunityRecords(saved.community, after)) community = { before: saved.community, after };
  }
  return {
    notes: notes ? planNoteChanges(saved.notes, notes) : {},
    community,
    settings: await planImportSettings(backupData),
  };
}

/** Planned again when the import is confirmed, since settings can change while the preview is open. */
export async function planImportSettings(backupData: unknown): Promise<ImportDetails["settings"]> {
  const appState = extractAppStateFromBackup(backupData);
  if (appState) return planLocalSettingsChanges(appState);
  // A backup without settings leaves an earlier import's unfinished ones waiting.
  const pending = await indexedDBStorage.getPendingImportSettings();
  return pending && localStorage.getItem(settingsInPlaceKey()) !== pending.id ? pending.changes : {};
}

/**
 * Puts the settings an import or undo saved with the library in place. Runs right after it and
 * whenever Tagify opens, which also confirms they were kept. Safe to repeat: a setting
 * changed since then keeps the newer value. Returns how many did. If they can't be saved, none
 * change and they stay waiting for the next time Tagify opens. The same goes for a change of
 * account while they are read: settings are shared by every account, so they'd land in the wrong one.
 */
export async function finishImportSettings(): Promise<number> {
  const account = getTagifyDatabaseName();
  const pending = await indexedDBStorage.getPendingImportSettings(account);
  if (!pending) return 0;
  if (account !== getTagifyDatabaseName()) throw new Error("Your Community account changed. Open the backup file again.");
  const inPlaceKey = settingsInPlaceKey(account);
  if (localStorage.getItem(inPlaceKey) === pending.id) {
    await indexedDBStorage.clearPendingImportSettings(pending.id, account);
    localStorage.removeItem(inPlaceKey);
    return 0;
  }
  const kept = applyLocalSettingsChanges(pending.changes);
  try {
    localStorage.setItem(inPlaceKey, pending.id);
  } catch {
    // No room for the mark. Without it the next startup could overwrite a newer choice.
    await indexedDBStorage.clearPendingImportSettings(pending.id, account);
  }
  return kept;
}
