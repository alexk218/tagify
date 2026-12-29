import React from "react";
import styles from "./MainSettingsModal.module.css";
import { Portal } from "@/components/ui";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import {
  migrationOrchestrator,
  type OrchestratorResult,
} from "@/services/MigrationOrchestrator";
import {
  AUTO_FILE_BACKUP_FREQUENCY_OPTIONS,
  AutoFileBackupFrequency,
  DEFAULT_AUTO_FILE_BACKUP_FREQUENCY,
  isAutoFileBackupFrequency,
  TAG_DATA_AUTO_FILE_BACKUP_FREQUENCY_KEY,
} from "../utils/tagData.backup";
import { getDesktopSyncConfiguration } from "@/services/sync/SyncLocalState";
import { syncRuntime } from "@/services/sync/SyncRuntime";
import { startOnboardingPreview } from "@/features/onboarding/preview/onboardingPreview";
import { useOnboardingPreviewAccess } from "@/features/onboarding/preview/onboardingPreviewAccess";
import { setPrivateNotesShown, usePrivateNotesShown } from "@/features/private-notes/privateNotesSetting";
import { setAdvancedFilters, useAdvancedFilters } from "@/features/filter-state";
import { setToTagEnabled, useToTagEnabled } from "@/features/to-tag/toTagSetting";
import {
  SETTINGS_CHANGED_EVENT,
  KEYBOARD_SETTINGS_CHANGED_EVENT,
  type KeyboardSettingsChangedDetail,
  type SettingsChangedDetail,
} from "@/constants/windowEvents";

interface MainSettingsModalProps {
  onClose: () => void;
  showOptionalButtons: boolean;
  onToggleOptionalButtons: (showOptionalButtons: boolean) => void;
  showPhoneButton: boolean;
  onTogglePhoneButton: (show: boolean) => void;
  onOpenInfoModal?: (section: string) => void;
  onRetryMigration?: () => Promise<OrchestratorResult>;
  onResetTagifyData?: () => Promise<void>;
}

type DisplayMode = "combined" | "stars" | "energy" | "tags" | "disabled";

interface ExtensionSettings {
  enableTracklistEnhancer: boolean;
  enablePlaybarEnhancer: boolean;
  tracklistDisplayMode: DisplayMode;
  playbarDisplayMode: DisplayMode;
}

const DEFAULT_EXTENSION_SETTINGS: ExtensionSettings = {
  enableTracklistEnhancer: true,
  enablePlaybarEnhancer: true,
  tracklistDisplayMode: "combined",
  playbarDisplayMode: "combined",
};

const isDisplayMode = (value: unknown): value is DisplayMode =>
  value === "combined" ||
  value === "stars" ||
  value === "energy" ||
  value === "tags" ||
  value === "disabled";

const resolveDisplayMode = (
  value: unknown,
  legacyEnabled: boolean | undefined,
): DisplayMode => {
  if (isDisplayMode(value)) return value;
  return legacyEnabled === false ? "disabled" : "combined";
};

const MainSettingsModal: React.FC<MainSettingsModalProps> = ({
  onClose,
  showOptionalButtons,
  onToggleOptionalButtons,
  showPhoneButton,
  onTogglePhoneButton,
  onOpenInfoModal,
  onRetryMigration,
  onResetTagifyData,
}) => {
  const showOnboardingPreview = useOnboardingPreviewAccess();
  const privateNotesShown = usePrivateNotesShown();
  const advancedFilters = useAdvancedFilters();
  const toTagEnabled = useToTagEnabled();
  const [storedExtensionSettings, setExtensionSettings] =
    useLocalStorage<ExtensionSettings>(
      "tagify:extensionSettings",
      DEFAULT_EXTENSION_SETTINGS,
    );
  const tracklistDisplayMode = resolveDisplayMode(
    storedExtensionSettings.tracklistDisplayMode,
    storedExtensionSettings.enableTracklistEnhancer,
  );
  const playbarDisplayMode = resolveDisplayMode(
    storedExtensionSettings.playbarDisplayMode,
    storedExtensionSettings.enablePlaybarEnhancer,
  );
  const extensionSettings: ExtensionSettings = {
    ...DEFAULT_EXTENSION_SETTINGS,
    ...storedExtensionSettings,
    enableTracklistEnhancer: tracklistDisplayMode !== "disabled",
    enablePlaybarEnhancer: playbarDisplayMode !== "disabled",
    tracklistDisplayMode,
    playbarDisplayMode,
  };
  const [keyboardShortcutSettings, setKeyboardShortcutSettings] =
    useLocalStorage<{
      enabled: boolean;
    }>("tagify:keyboardShortcutSettings", {
      enabled: true,
    });
  const [autoBackupFrequency, setAutoBackupFrequency] =
    useLocalStorage<AutoFileBackupFrequency>(
      TAG_DATA_AUTO_FILE_BACKUP_FREQUENCY_KEY,
      DEFAULT_AUTO_FILE_BACKUP_FREQUENCY,
    );

  const [isRetryingMigration, setIsRetryingMigration] = React.useState(false);
  const [isResettingData, setIsResettingData] = React.useState(false);
  const isInFallbackMode = migrationOrchestrator.isFallbackMode();
  const resolvedAutoBackupFrequency = isAutoFileBackupFrequency(autoBackupFrequency)
    ? autoBackupFrequency
    : DEFAULT_AUTO_FILE_BACKUP_FREQUENCY;
  const selectedAutoBackupOption =
    AUTO_FILE_BACKUP_FREQUENCY_OPTIONS.find(
      (option) => option.value === resolvedAutoBackupFrequency,
    ) || AUTO_FILE_BACKUP_FREQUENCY_OPTIONS[0];

  const handleRetryMigration = async () => {
    if (!onRetryMigration) return;
    setIsRetryingMigration(true);
    try {
      const result = await onRetryMigration();
      if (result.success && !result.fallbackMode) {
        Spicetify.showNotification("Your library is open again. Changes will save.", false);
      } else if (!result.olderCopy) {
        // An older copy opens its own choice; anything else is still unavailable.
        Spicetify.showNotification("Tagify still couldn't open your library. Try again later or restart Spotify.", true);
      }
    } catch {
      Spicetify.showNotification("Tagify still couldn't open your library. Try again later or restart Spotify.", true);
    } finally {
      setIsRetryingMigration(false);
    }
  };

  const handleResetTagifyData = async () => {
    if (!onResetTagifyData || isResettingData) return;

    if (getDesktopSyncConfiguration()) {
      const confirmation = window.prompt("This replaces both the local and current cloud Tagify library. Community creates a historical recovery point first, then every linked device must fetch the reset snapshot. Type RESET TAGIFY to continue.");
      if (confirmation !== "RESET TAGIFY") return;
      (window.TagifySync || syncRuntime).armCloudReplacement();
    } else if (!window.confirm("Reset Tagify data to defaults? This removes all tagged tracks, tagged playlists, tagged artists, and smart playlists.")) return;

    setIsResettingData(true);
    try {
      await onResetTagifyData();
      Spicetify.showNotification("Tagify data reset to defaults", false);
      onClose();
    } catch (error) {
      console.error("Failed to reset Tagify data:", error);
      Spicetify.showNotification("Failed to reset Tagify data", true);
    } finally {
      setIsResettingData(false);
    }
  };

  const updateDisplayMode = (
    modeKey: "tracklistDisplayMode" | "playbarDisplayMode",
    enabledKey: "enableTracklistEnhancer" | "enablePlaybarEnhancer",
    value: DisplayMode,
  ) => {
    const newSettings = {
      ...extensionSettings,
      [modeKey]: value,
      [enabledKey]: value !== "disabled",
    };
    setExtensionSettings(newSettings);

    // Dispatch event to extension
    window.dispatchEvent(
      new CustomEvent<SettingsChangedDetail>(SETTINGS_CHANGED_EVENT, {
        detail: newSettings,
      }),
    );
  };

  const updateKeyboardShortcutSettings = (enabled: boolean) => {
    setKeyboardShortcutSettings({ enabled });

    // Dispatch event to keyboard service
    window.dispatchEvent(
      new CustomEvent<KeyboardSettingsChangedDetail>(KEYBOARD_SETTINGS_CHANGED_EVENT, {
        detail: { enableKeyboardShortcuts: enabled },
      }),
    );
  };

  const handleShortcutsLinkClick = () => {
    onClose();
    onOpenInfoModal?.("shortcuts");
  };

  const handleAutoBackupFrequencyChange = (
    event: React.ChangeEvent<HTMLSelectElement>,
  ) => {
    const nextFrequency = event.target.value;
    setAutoBackupFrequency(
      isAutoFileBackupFrequency(nextFrequency)
        ? nextFrequency
        : DEFAULT_AUTO_FILE_BACKUP_FREQUENCY,
    );
  };

  return (
    <Portal>
      <div className={styles.modalOverlay} onClick={onClose}>
        <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
          <div className={styles.modalHeader}>
            <h2 className={styles.modalTitle}>Settings</h2>
            <button className="modal-close-button" onClick={onClose}>
              ×
            </button>
          </div>

          <div className={styles.modalBodyExtensions}>
            <div className={styles.toggleGroup}>
              <div className={`${styles.toggleItem} ${styles.backupSettingItem}`}>
                <div className={styles.toggleInfo}>
                  <label
                    className={styles.toggleLabel}
                    htmlFor="tagify-auto-backup-frequency"
                  >
                    Automatic Backups
                  </label>
                  <span className={styles.toggleDescription}>
                    Download a JSON backup of your tracks, albums/playlists,
                    artists, and tag library when Tagify data changes.
                  </span>
                  <span className={styles.backupFrequencyDescription}>
                    {selectedAutoBackupOption.description}
                  </span>
                  {resolvedAutoBackupFrequency === "never" ? (
                    <span className={styles.backupWarning}>
                      Automatic backups are off. Manual exports are strongly
                      recommended.
                    </span>
                  ) : null}
                </div>
                <select
                  id="tagify-auto-backup-frequency"
                  className={styles.settingsSelect}
                  value={resolvedAutoBackupFrequency}
                  onChange={handleAutoBackupFrequencyChange}
                  aria-label="Automatic backup frequency"
                >
                  {AUTO_FILE_BACKUP_FREQUENCY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              {isInFallbackMode && (
                <div className={styles.toggleItem}>
                  <div className={styles.toggleInfo}>
                    <label className={styles.toggleLabel}>
                      Saving is paused
                    </label>
                    <span className={styles.toggleDescription}>
                      Tagify couldn&apos;t open your saved library, so changes
                      aren&apos;t being saved. Your saved tags haven&apos;t been removed.
                    </span>
                  </div>
                  <button
                    className={styles.retryButton}
                    onClick={handleRetryMigration}
                    disabled={isRetryingMigration}
                  >
                    {isRetryingMigration ? "Trying again..." : "Try again"}
                  </button>
                </div>
              )}

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>
                    Keyboard Shortcuts
                  </label>
                  <span className={styles.toggleDescription}>
                    Use number keys to set ratings (1-0 for stars, Shift+1-0 for
                    energy) and more.{" "}
                    <button
                      className={styles.inlineLink}
                      onClick={handleShortcutsLinkClick}
                    >
                      View all shortcuts
                    </button>
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Enable keyboard shortcuts"
                    type="checkbox"
                    checked={keyboardShortcutSettings.enabled}
                    onChange={(e) =>
                      updateKeyboardShortcutSettings(e.target.checked)
                    }
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={`${styles.toggleItem} ${styles.displayModeItem}`}>
                <div className={styles.toggleInfo}>
                  <label
                    className={styles.toggleLabel}
                    htmlFor="tagify-tracklist-display-mode"
                  >
                    Tagify Column Display
                  </label>
                  <span className={styles.toggleDescription}>
                    Choose what appears in the Tagify playlist column.
                  </span>
                </div>
                <select
                  id="tagify-tracklist-display-mode"
                  className={styles.settingsSelect}
                  value={extensionSettings.tracklistDisplayMode}
                  onChange={(event) =>
                    updateDisplayMode(
                      "tracklistDisplayMode",
                      "enableTracklistEnhancer",
                      event.target.value as DisplayMode,
                    )
                  }
                >
                  <option value="combined">Combined (default)</option>
                  <option value="stars">Star rating</option>
                  <option value="energy">Energy score</option>
                  <option value="tags">Assigned tags</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <div className={`${styles.toggleItem} ${styles.displayModeItem}`}>
                <div className={styles.toggleInfo}>
                  <label
                    className={styles.toggleLabel}
                    htmlFor="tagify-playbar-display-mode"
                  >
                    Playbar Display
                  </label>
                  <span className={styles.toggleDescription}>
                    Choose what appears beside the currently playing track.
                  </span>
                </div>
                <select
                  id="tagify-playbar-display-mode"
                  className={styles.settingsSelect}
                  value={extensionSettings.playbarDisplayMode}
                  onChange={(event) =>
                    updateDisplayMode(
                      "playbarDisplayMode",
                      "enablePlaybarEnhancer",
                      event.target.value as DisplayMode,
                    )
                  }
                >
                  <option value="combined">Combined (default)</option>
                  <option value="stars">Star rating</option>
                  <option value="energy">Energy score</option>
                  <option value="tags">Assigned tags</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>Optional Buttons</label>
                  <span className={styles.toggleDescription}>
                    Show Update protection, Feedback, Support, Invite a friend
                    and Discord buttons in the top menu
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Show optional buttons"
                    type="checkbox"
                    checked={showOptionalButtons}
                    onChange={(e) => onToggleOptionalButtons(e.target.checked)}
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>Phone App Button</label>
                  <span className={styles.toggleDescription}>
                    Show the button to get Tagify on your iPhone or Android phone in the top menu
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Show phone app button"
                    type="checkbox"
                    checked={showPhoneButton}
                    onChange={(e) => onTogglePhoneButton(e.target.checked)}
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>Private Notes</label>
                  <span className={styles.toggleDescription}>
                    Show your private notes on songs, albums and artists. When
                    this is off, your notes are kept but hidden
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Show private notes"
                    type="checkbox"
                    checked={privateNotesShown}
                    onChange={(e) => setPrivateNotesShown(e.target.checked)}
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>Advanced Filters</label>
                  <span className={styles.toggleDescription}>
                    Show tag groups with AND/OR logic and the Camelot key
                    filter in Filters
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Show advanced filters"
                    type="checkbox"
                    checked={advancedFilters}
                    onChange={(e) => setAdvancedFilters(e.target.checked)}
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>To Tag List</label>
                  <span className={styles.toggleDescription}>
                    Mark songs to come back to and tag later. When this is
                    off, your list is kept but hidden
                  </span>
                </div>
                <label className={styles.toggleSwitch}>
                  <input
                    aria-label="Show the To Tag list"
                    type="checkbox"
                    checked={toTagEnabled}
                    onChange={(e) => setToTagEnabled(e.target.checked)}
                  />
                  <span className={styles.slider}></span>
                </label>
              </div>

              <div className={styles.toggleItem}>
                <div className={styles.toggleInfo}>
                  <label className={styles.toggleLabel}>
                    Reset Tagify Data
                  </label>
                  <span className={styles.toggleDescription}>
                    Restore default categories and clear tagged tracks,
                    albums/playlists, artists, and smart playlists. Your private
                    notes, settings and Community details stay.
                  </span>
                </div>
                <button
                  className={`${styles.actionButton} ${styles.resetButton}`}
                  onClick={handleResetTagifyData}
                  disabled={isResettingData}
                >
                  {isResettingData ? "Resetting..." : "Reset"}
                </button>
              </div>

              {showOnboardingPreview && (
                <div className={styles.toggleItem}>
                  <div className={styles.toggleInfo}>
                    <label className={styles.toggleLabel}>Onboarding Preview</label>
                    <span className={styles.toggleDescription}>
                      Go through onboarding as a brand-new user. Your library,
                      settings and Tagify account stay as they are. Only you see this.
                    </span>
                  </div>
                  <button
                    className={styles.actionButton}
                    onClick={() => startOnboardingPreview()}
                  >
                    Start preview
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
};

export default MainSettingsModal;
