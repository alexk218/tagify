import { useSyncExternalStore } from "react";
import { readToTagList, subscribeToTag } from "./toTagStore";
import { SETTINGS_CHANGED_EVENT, SYNC_OUTBOX_CHANGED_EVENT } from "@/constants/windowEvents";

/**
 * The Settings switch for the To Tag list. Off hides the To Tag tab, the row icon in
 * playlists, the right-click items and the Track Details button; the list itself is kept.
 * Kept with the other saved settings on this computer and carried in file backups.
 *
 * Starts off, like Advanced Filters. Someone who already has songs on the list when they
 * update keeps it on: the first time Tagify sees saved songs with no choice stored, it
 * stores "on" once. An empty list never stores "off", so a list that hasn't arrived from
 * saved settings yet (a backup being restored, an account switch) can't switch the feature off.
 */
export const TO_TAG_ENABLED_KEY = "tagify:toTagEnabled";
export const TO_TAG_ENABLED_EVENT = "tagify:toTagEnabledChanged";

function readStored(): boolean | null {
  try {
    const stored = window.localStorage.getItem(TO_TAG_ENABLED_KEY);
    return stored === "true" ? true : stored === "false" ? false : null;
  } catch {
    return null;
  }
}

export function readToTagEnabled(): boolean {
  return readStored() ?? readToTagList().length > 0;
}

function store(enabled: boolean): void {
  try {
    window.localStorage.setItem(TO_TAG_ENABLED_KEY, String(enabled));
  } catch { /* Applies until Spotify restarts when storage is unavailable. */ }
  window.dispatchEvent(new Event(TO_TAG_ENABLED_EVENT));
  window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT));
  window.dispatchEvent(new Event(SYNC_OUTBOX_CHANGED_EVENT));
}

export function setToTagEnabled(enabled: boolean): void {
  store(enabled);
}

/**
 * The update step: stores "on" for someone who has songs on the list and hasn't chosen yet.
 * Runs whenever the list or saved settings change, and does nothing once a choice is stored.
 * Only touches this setting; songs, tags and their dates are never written.
 */
export function migrateToTagEnabled(): boolean {
  if (readStored() !== null || readToTagList().length === 0) return false;
  store(true);
  return true;
}

let migrationWatched = false;
/** Called once at startup by the app and the playlist extension. */
export function startToTagEnabledMigration(): void {
  migrateToTagEnabled();
  if (migrationWatched) return;
  migrationWatched = true;
  subscribeToTag(() => { migrateToTagEnabled(); });
}

export function subscribeToTagEnabled(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === TO_TAG_ENABLED_KEY) onChange();
  };
  window.addEventListener(TO_TAG_ENABLED_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  // The list decides the default while no choice is stored, so its changes count too.
  const stopList = subscribeToTag(onChange);
  return () => {
    window.removeEventListener(TO_TAG_ENABLED_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    stopList();
  };
}

export function useToTagEnabled(): boolean {
  return useSyncExternalStore(subscribeToTagEnabled, readToTagEnabled, readToTagEnabled);
}
