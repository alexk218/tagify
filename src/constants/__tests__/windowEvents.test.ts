// @vitest-environment node
import { expect, it } from "vitest";
import * as tagDataEvents from "@/features/tag-data/utils/tagData.events";
import * as syncLocalState from "@/services/sync/SyncLocalState";
import * as windowEvents from "../windowEvents";

// The Tagify page and the extension only hear each other by these exact names, and some files
// still write a name out themselves. Written out by hand on purpose.
it("keeps every window event's name", () => {
  expect({ ...windowEvents }).toEqual({
    TAG_DATA_UPDATED_EVENT: "tagify:dataUpdated",
    TRACK_CHANGED_EVENT: "tagify:trackChanged",
    PLAYLIST_CHANGED_EVENT: "tagify:playlistChanged",
    ARTIST_CHANGED_EVENT: "tagify:artistChanged",
    SMART_PLAYLISTS_UPDATED_EVENT: "tagify:smartPlaylistsUpdated",
    SYNC_STATUS_EVENT: "tagify:syncStatus",
    DURABLE_STATE_RESTORED_EVENT: "tagify:durableStateRestored",
    SETTINGS_CHANGED_EVENT: "tagify:settingsChanged",
    KEYBOARD_SETTINGS_CHANGED_EVENT: "tagify:keyboardSettingsChanged",
    SYNC_OUTBOX_CHANGED_EVENT: "tagify:syncOutboxChanged",
    LOCAL_PERSISTENCE_EVENT: "tagify:localPersistence",
  });
});

it("still offers the two names their earlier homes exported", () => {
  expect(tagDataEvents.TAG_DATA_UPDATED_EVENT).toBe("tagify:dataUpdated");
  expect(syncLocalState.SYNC_OUTBOX_CHANGED_EVENT).toBe("tagify:syncOutboxChanged");
});
