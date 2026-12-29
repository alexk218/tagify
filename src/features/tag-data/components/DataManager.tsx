import React, { useCallback, useRef, useState } from "react";
import packageJson from "@/package";
import { initializeStatsIntroduction, dismissStatsIntroduction } from "@/features/library-stats/model/statsIntroduction";
import styles from "./DataManager.module.css";
import "../../../styles/globals.css";
import { TagDataStructure } from "@/types/tagData";
import ImportPreviewDialog from "./ImportPreviewDialog";
import UndoImportDialog from "./UndoImportDialog";
import type { LastImport } from "../hooks/useImportUndo";
import type { PreparedImport, ReadyImport } from "../hooks/useTagData";
import { isImportGuardrailsEnabled } from "../importGuardrails";
import MainSettingsModal from "./MainSettingsModal";
import InfoModal from "./InfoModal";
import SpotifyUpdateHelpModal from "./SpotifyUpdateHelpModal";
import { type OrchestratorResult } from "@/services/MigrationOrchestrator";
import { Settings } from "lucide-react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faChartSimple,
  faCoffee,
  faDownload,
  faInfo,
  faLightbulb,
  faMobileScreenButton,
  faRotateLeft,
  faShieldHalved,
  faUpload,
  faUserPlus,
} from "@fortawesome/free-solid-svg-icons";
import { faDiscord } from "@fortawesome/free-brands-svg-icons";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import { useProductAnalyticsView } from "@/features/product-analytics/useProductAnalyticsView";
import { recordProductInteraction } from "@/features/product-analytics/productAnalytics";
import { InviteFriendsPopover } from "@/features/invite";
import {
  PhoneAppPanel,
  PhoneAppPopover,
  openPhoneStore,
  recordAndroidNotifyRequested,
  recordPhoneAppButtonHidden,
  recordPhoneAppPanelOpened,
  recordPhoneAppStoreClicked,
  updatePhoneAppState,
  useAndroidReleased,
  usePhoneAppButton,
  usePhoneAppState,
  usePhoneConnection,
  requestConnectForPhone,
} from "@/features/phone-app";

interface DataManagerProps {
  onExportTagData: () => Promise<void>;
  onImportTagData: (data: unknown) => Promise<void>;
  /** Checked import: preview the changes, save only the differences, offer Undo. */
  onPrepareImport?: (data: unknown) => Promise<PreparedImport>;
  onConfirmImport?: (prepared: ReadyImport) => Promise<{ undoId: string }>;
  onUndoImport?: (undoId: string) => Promise<void>;
  /** The last import while it can still be undone; shows Undo last import beside Import. */
  lastImport?: LastImport | null;
  /** Opens or closes the full-size Stats view. */
  onOpenStats: () => void;
  statsOpen?: boolean;
  onResetTagifyData: () => Promise<void>;
  onRetryMigration: () => Promise<OrchestratorResult>;
  historyControls?: React.ReactNode;
  /** Opens Community setup from the Invite panel, so invites can carry the member's name. */
  onConnectCommunity: () => void;
  /** Opens the Sync dialog from the Invite panel, where the member makes their tags public. */
  onOpenSync: () => void;
}

const SHOW_OPTIONAL_BUTTONS_KEY = "tagify:showOptionalButtons";
// Members who hid the support or update protection buttons with the earlier
// separate toggles keep a quiet top menu.
const LEGACY_OPTIONAL_BUTTON_KEYS = [
  "tagify:showSupportButtons",
  "tagify:showUpdateProtectionButton",
];

const readLegacyShowOptionalButtons = (): boolean => {
  try {
    return !LEGACY_OPTIONAL_BUTTON_KEYS.some(
      (key) => window.localStorage.getItem(key) === "false",
    );
  } catch {
    return true;
  }
};

const DataManager: React.FC<DataManagerProps> = ({
  onExportTagData,
  onImportTagData,
  onPrepareImport,
  onConfirmImport,
  onUndoImport,
  lastImport = null,
  onOpenStats,
  statsOpen = false,
  onResetTagifyData,
  onRetryMigration,
  historyControls,
  onConnectCommunity,
  onOpenSync,
}) => {
  const [highlightStats, setHighlightStats] = useState(() => initializeStatsIntroduction(packageJson.version));
  const openStats = () => {
    dismissStatsIntroduction();
    setHighlightStats(false);
    onOpenStats();
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importPreview, setImportPreview] = useState<PreparedImport | null>(null);
  // Held while the box is open, so it stays put when the button goes away.
  const [importToUndo, setImportToUndo] = useState<LastImport | null>(null);

  const [showMainSettings, setShowMainSettings] = useState(false);
  useProductAnalyticsView(showMainSettings ? "settings_opened" : null);
  const [showInfoModal, setShowInfoModal] = useState(false);
  const [showSpotifyUpdateHelp, setShowSpotifyUpdateHelp] = useState(false);
  const [defaultShowOptionalButtons] = useState(readLegacyShowOptionalButtons);
  const [showOptionalButtons, setShowOptionalButtons] = useLocalStorage(
    SHOW_OPTIONAL_BUTTONS_KEY,
    defaultShowOptionalButtons,
  );
  const [infoModalSection, setInfoModalSection] = useState<string>("whats-new");
  const inviteButtonRef = useRef<HTMLButtonElement>(null);
  const [showInvite, setShowInvite] = useState(false);
  const closeInvite = useCallback(() => setShowInvite(false), []);
  const phoneButton = usePhoneAppButton(showOptionalButtons);
  const phoneState = usePhoneAppState();
  const androidReleased = useAndroidReleased();
  const phoneButtonRef = useRef<HTMLButtonElement>(null);
  const [showPhone, setShowPhone] = useState(false);
  const closePhone = useCallback(() => setShowPhone(false), []);
  const phoneConnection = usePhoneConnection();
  const togglePhone = () => {
    if (!showPhone) {
      recordPhoneAppPanelOpened(!showOptionalButtons);
      phoneButton.markOpened();
    }
    setShowPhone((open) => !open);
  };

  const handleOpenInfoModal = (section: string) => {
    setInfoModalSection(section);
    setShowInfoModal(true);
  };

  // Update the export button handler to handle async
  const handleExportClick = async () => {
    recordProductInteraction("export_requested");
    try {
      await onExportTagData();
    } catch (error) {
      console.error("Export failed:", error);
    }
  };

  const handleImportClick = () => {
    recordProductInteraction("import_requested");
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    // Cleared right away so choosing the same file again always works, even after it couldn't be read.
    event.target.value = "";

    const reader = new FileReader();
    reader.onload = async (e) => {
      let data: unknown;

      try {
        const content = e.target?.result as string;
        data = JSON.parse(content);
      } catch (error) {
        console.error("Error parsing backup file:", error);
        Spicetify.showNotification("Error importing backup", true);
        return;
      }

      try {
        if (!data || typeof data !== "object") {
          console.error("Invalid backup structure:", data);
          Spicetify.showNotification("Invalid backup file format", true);
          return;
        }

        recordProductInteraction("import_submitted");
        if (onPrepareImport && onConfirmImport && onUndoImport && isImportGuardrailsEnabled()) {
          setImportPreview(await onPrepareImport(data));
          return;
        }
        await onImportTagData(data as TagDataStructure);
        // Notification is handled by the importer.
      } catch (error) {
        console.error("Error importing backup file:", error);
        if (onPrepareImport && isImportGuardrailsEnabled()) {
          Spicetify.showNotification(error instanceof Error ? error.message : "Tagify couldn't read this backup file.", true);
        }
      }
    };

    reader.onerror = () => {
      Spicetify.showNotification("Error reading backup file", true);
    };

    reader.readAsText(file);
  };

  return (
    <div className={styles.controlBar}>
      <div className={styles.actionPills}>
        <button
          className={`${styles.pillButton} ${styles.exportButton}`}
          onClick={handleExportClick}
          title="Backup your tag data"
        >
          <FontAwesomeIcon icon={faDownload} />
        </button>
        <button
          className={`${styles.pillButton} ${styles.importButton}`}
          onClick={handleImportClick}
          title="Import your tag data"
          aria-label="Import your tag data"
        >
          <FontAwesomeIcon icon={faUpload} />
        </button>
        {lastImport && onUndoImport && (
          <button
            className={`${styles.pillButton} ${styles.importButton}`}
            onClick={() => setImportToUndo(lastImport)}
            title="Undo last import"
            aria-label="Undo last import"
            aria-haspopup="dialog"
          >
            <FontAwesomeIcon icon={faRotateLeft} />
          </button>
        )}
        <button
          className={`${styles.pillButton} ${styles.statsButton} ${highlightStats && !statsOpen ? styles.statsIntroduction : ""}`}
          onClick={openStats}
          title={statsOpen ? "Close your stats" : "View your stats"}
          aria-label={statsOpen ? "Close your stats" : "View your stats"}
          aria-pressed={statsOpen}
        >
          <FontAwesomeIcon icon={faChartSimple} />
        </button>
        <button
          className={`${styles.pillButton} ${styles.infoButton}`}
          onClick={() => setShowInfoModal(true)}
          title="Help & Tutorial"
        >
          <FontAwesomeIcon icon={faInfo} />
        </button>
        {phoneButton.visible && (
          <button
            ref={phoneButtonRef}
            className={`${styles.pillButton} ${styles.phoneButton}`}
            onClick={togglePhone}
            title="Get Tagify on your phone"
            aria-label={phoneButton.showDot ? "Get Tagify on your phone (new)" : "Get Tagify on your phone"}
            aria-haspopup="dialog"
            aria-expanded={showPhone}
          >
            <FontAwesomeIcon icon={faMobileScreenButton} />
            {phoneButton.showDot && <span className={styles.newDot} aria-hidden="true" />}
          </button>
        )}
        {showOptionalButtons && (
          <>
            <button
              aria-label="Spotify update protection help"
              className={`${styles.pillButton} ${styles.updateProtectionButton}`}
              onClick={() => setShowSpotifyUpdateHelp(true)}
              title="Keep Tagify working after Spotify updates"
            >
              <FontAwesomeIcon icon={faShieldHalved} />
            </button>
            <button
              className={`${styles.pillButton} ${styles.surveyButton}`}
              onClick={() => {
                const formUrl = `https://forms.gle/H4xMyNC2zVAHowPF6`;
                window.open(formUrl, "_blank", "noopener,noreferrer");
              }}
              title="Give feedback - shape Tagify's future"
            >
              <FontAwesomeIcon icon={faLightbulb} />
            </button>
            <button
              className={`${styles.pillButton} ${styles.coffeeButton}`}
              onClick={() => {
                window.open(
                  "https://buymeacoffee.com/alexk218",
                  "_blank",
                  "noopener,noreferrer"
                );
              }}
              title="Support Tagify :)"
            >
              <FontAwesomeIcon icon={faCoffee} />
            </button>
            <button
              ref={inviteButtonRef}
              className={`${styles.pillButton} ${styles.inviteButton}`}
              onClick={() => setShowInvite((open) => !open)}
              title="Invite a friend to Tagify"
              aria-label="Invite a friend to Tagify"
              aria-haspopup="dialog"
              aria-expanded={showInvite}
            >
              <FontAwesomeIcon icon={faUserPlus} />
            </button>
            <button
              className={`${styles.pillButton} ${styles.discordButton}`}
              onClick={() => {
                const discordUrl = "https://discord.gg/C4qbPUbBKV";
                window.open(discordUrl, "_blank", "noopener,noreferrer");
              }}
              title="Join the Discord!"
            >
              <FontAwesomeIcon icon={faDiscord} />
            </button>
          </>
        )}
      </div>

      {showPhone && phoneButton.visible && (
        <PhoneAppPopover anchor={phoneButtonRef.current} onClose={closePhone}>
          <PhoneAppPanel
            connected={phoneConnection.connected}
            accountLabel={phoneConnection.accountLabel}
            onConnect={() => {
              setShowPhone(false);
              requestConnectForPhone();
            }}
            androidReleased={androidReleased}
            androidNotify={Boolean(phoneState.androidNotify)}
            onStore={(store) => {
              recordPhoneAppStoreClicked(store, "panel");
              openPhoneStore(store);
            }}
            onNotifyAndroid={() => {
              recordAndroidNotifyRequested();
              updatePhoneAppState({ androidNotify: true });
            }}
            onHide={() => {
              recordPhoneAppButtonHidden();
              setShowPhone(false);
              phoneButton.hide();
              Spicetify.showNotification("Phone app button hidden. You can bring it back in Settings.");
            }}
          />
        </PhoneAppPopover>
      )}

      {showInvite && showOptionalButtons && (
        <InviteFriendsPopover
          anchor={inviteButtonRef.current}
          onClose={closeInvite}
          onConnectCommunity={onConnectCommunity}
          onOpenSync={onOpenSync}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleFileChange}
        style={{ display: "none" }}
      />

      <div className={styles.editControls}>{historyControls}</div>
      <button
        className={styles.settingsButton}
        onClick={() => setShowMainSettings(true)}
        title="Settings"
      >
        <Settings size={20} />
      </button>
      {showMainSettings && (
        <MainSettingsModal
          onClose={() => setShowMainSettings(false)}
          showOptionalButtons={showOptionalButtons}
          onToggleOptionalButtons={setShowOptionalButtons}
          showPhoneButton={phoneButton.visible}
          onTogglePhoneButton={phoneButton.setShown}
          onOpenInfoModal={handleOpenInfoModal}
          onResetTagifyData={onResetTagifyData}
          onRetryMigration={onRetryMigration}
        />
      )}
      {showInfoModal && (
        <InfoModal
          onClose={() => {
            setShowInfoModal(false);
            setInfoModalSection("whats-new");
          }}
          initialSection={infoModalSection}
        />
      )}
      {showSpotifyUpdateHelp && (
        <SpotifyUpdateHelpModal
          onClose={() => setShowSpotifyUpdateHelp(false)}
        />
      )}
      {importPreview && onConfirmImport && onUndoImport && (
        <ImportPreviewDialog
          prepared={importPreview}
          onConfirm={onConfirmImport}
          onUndo={onUndoImport}
          onClose={() => setImportPreview(null)}
        />
      )}
      {importToUndo && onUndoImport && (
        <UndoImportDialog lastImport={importToUndo} onUndo={onUndoImport} onClose={() => setImportToUndo(null)} />
      )}
    </div>
  );
};

export default DataManager;
