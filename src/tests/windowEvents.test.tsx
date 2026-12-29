import React from "react";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { writeRules, subscribeRules } from "@/features/automatic-tags/store";
import { CloudRecoveryModal } from "@/features/community/CloudRecoveryModal";
import { CloudSyncModal } from "@/features/community/CloudSyncModal";
import { CommunityOnboardingModal } from "@/features/community/CommunityOnboardingModal";
import { policyFixture, sharingStub, taxonomyFixture, tracksFixture } from "@/features/community/__tests__/sharingFixtures";
import { useAdvancedFilters } from "@/features/filter-state/advancedFiltersSetting";
import { useFilterState } from "@/features/filter-state/hooks/useFilterState";
import { useMetadataBackfill } from "@/features/metadata-backfill/hooks/useMetadataBackfill";
import { BulkUndoNotice } from "@/features/multi-track-tagging/components/BulkUndoNotice";
import { useMultiTrackKeyboardShortcuts } from "@/features/multi-track-tagging/hooks/useMultiTrackKeyboardShortcuts";
import { usePhoneConnection } from "@/features/phone-app/phoneConnection";
import { usePrivateNotePreviews } from "@/features/private-notes/hooks/usePrivateNotePreviews";
import { usePrivateNotesShown } from "@/features/private-notes/privateNotesSetting";
import { useRecordingLibrary } from "@/features/recording-reuse/hooks/useRecordingLibrary";
import SmartPlaylistModal from "@/features/smart-playlists/components/SmartPlaylistModal";
import SmartPlaylistTagChoices from "@/features/smart-playlists/components/SmartPlaylistTagChoices";
import { useSmartPlaylistActions } from "@/features/smart-playlists/hooks/useSmartPlaylistActions";
import { useSmartPlaylistState } from "@/features/smart-playlists/hooks/useSmartPlaylistState";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { connectExistingSmartPlaylist } from "@/features/smart-playlists/utils/smartPlaylist.connectExisting";
import { createSharedSmartPlaylist } from "@/features/smart-playlists/utils/smartPlaylist.createShared";
import { clearConfirmedMembershipBaselines } from "@/features/smart-playlists/utils/smartPlaylist.storage";
import MainSettingsModal from "@/features/tag-data/components/MainSettingsModal";
import { useTagDataPersistence } from "@/features/tag-data/hooks/useTagDataPersistence";
import { announceSavedTracks, dispatchTagDataUpdatedEvent } from "@/features/tag-data/utils/tagData.events";
import { setToTagEnabled } from "@/features/to-tag/toTagSetting";
import { addToTag, subscribeToTag } from "@/features/to-tag/toTagStore";
import { useTrackEditHistory } from "@/features/track-session/history/useTrackEditHistory";
import { useTrackListControls } from "@/features/track-session/hooks/useTrackListControls";
import { useGlobalKeyboardShortcuts } from "@/hooks/shared/useGlobalKeyboardShortcuts";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import { keyboardShortcutService } from "@/services/KeyboardShortcutService";
import { SmartPlaylistSyncService, smartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { restoreDesktopSyncConfiguration } from "@/services/sync/SyncInstallRecovery";
import { setLocalPersistencePaused, SYNC_OUTBOX_CHANGED_EVENT } from "@/services/sync/SyncLocalState";
import { PENDING_PAIRING_STORAGE_KEY, syncPairingService } from "@/services/sync/SyncPairingService";
import type { TagDataStructure, TrackData } from "@/types/tagData";

// The Tagify page and the extension are separate bundles that only meet through these
// window events, so the names and what each event carries are written out by hand here.
// Never replace a name below with a constant from the app.

const songUri = `spotify:track:${"a".repeat(22)}`;
const playlistUri = `spotify:playlist:${"c".repeat(22)}`;
const artistUri = `spotify:artist:${"d".repeat(22)}`;
const song: TrackData = {
  name: "Slide", artists: "Tidewell", rating: 5, energy: 0, bpm: 120, camelotKey: "8A",
  tagIds: [], dateCreated: 1_000, dateModified: 1_000,
};
const setup: SmartPlaylistCriteria = {
  id: "setup", playlistId: "", playlistName: "Evening mix", isActive: false, createdAt: 1, lastSyncAt: 0, smartPlaylistTrackUris: [],
  criteria: {
    includeTagClauses: [], clauseConnectors: [], ratingFilters: [5],
    energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
  },
};
const connected: SmartPlaylistCriteria = { ...setup, playlistId: "playlist-1", isActive: true };
const syncSummary = { addedCount: 0, removedCount: 0, metadataUpdatedCount: 0, duplicatesRemovedCount: 0, failedPlaylistNames: [] };

type Sent = { type: string; custom: boolean; detail: unknown };
let sent: Sent[] = [];
/** Every Tagify event sent on `window`, whatever its name is. */
const watchSent = () => {
  const dispatch = window.dispatchEvent.bind(window);
  vi.spyOn(window, "dispatchEvent").mockImplementation((event) => {
    if (event.type.startsWith("tagify:")) {
      sent.push({ type: event.type, custom: event instanceof CustomEvent, detail: (event as CustomEvent).detail });
    }
    return dispatch(event);
  });
};
const sentNamed = (type: string) => sent.filter((event) => event.type === type);
/** A listener registered under the written-out name. */
const listenFor = (type: string) => {
  const listener = vi.fn();
  window.addEventListener(type, listener);
  stopListening.push(() => window.removeEventListener(type, listener));
  return listener;
};
const stopListening: (() => void)[] = [];

const saveLibrary = async (extra: Partial<TagDataStructure> = {}) => {
  expect(await indexedDBStorage.saveAll({ ...JSON.parse(JSON.stringify(defaultTagData)), ...extra })).toBe(true);
};

vi.setConfig({ testTimeout: 30_000 });

beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  sent = [];
  vi.stubGlobal("indexedDB", new IDBFactory());
  indexedDBStorage.resetConnection();
  expect(await indexedDBStorage.init()).toBe(true);
  vi.spyOn(storageService, "isReady").mockReturnValue(true);
  clearConfirmedMembershipBaselines();
  watchSent();
});

afterEach(() => {
  cleanup();
  stopListening.splice(0).forEach((stop) => stop());
  keyboardShortcutService.destroy();
  syncPairingService.cancelPending();
  delete window.__tagifyLocalPersistencePaused;
  delete window.TagifySync;
  indexedDBStorage.resetConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("what each window event is called and carries", () => {
  it("tagify:dataUpdated and tagify:trackChanged, for saved songs", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_000);
    const dataUpdated = listenFor("tagify:dataUpdated");
    const trackChanged = listenFor("tagify:trackChanged");

    dispatchTagDataUpdatedEvent("import");
    const { sourceId } = sent[0].detail as { sourceId: string };
    expect(sourceId).toMatch(/.{8,}/);
    announceSavedTracks({ [songUri]: song }, "batchUpdate", { smartPlaylistsSynced: true, shownHere: true });
    announceSavedTracks({ [songUri]: null });

    expect(sent).toStrictEqual([
      { type: "tagify:dataUpdated", custom: true, detail: { type: "import", sourceId } },
      { type: "tagify:dataUpdated", custom: true, detail: { type: "batchUpdate", sourceId, recordsAnnounced: true } },
      { type: "tagify:trackChanged", custom: true, detail: { trackUri: songUri, trackData: song, timestamp: 5_000, smartPlaylistsSynced: true, shownBy: sourceId } },
      { type: "tagify:dataUpdated", custom: true, detail: { type: "save", sourceId, recordsAnnounced: true } },
      { type: "tagify:trackChanged", custom: true, detail: { trackUri: songUri, trackData: null, timestamp: 5_000 } },
    ]);
    expect(dataUpdated).toHaveBeenCalledTimes(3);
    expect(trackChanged).toHaveBeenCalledTimes(2);
  });

  it("tagify:playlistChanged and tagify:artistChanged, for a rating shortcut", async () => {
    const annotation = { rating: 0, energy: 0, tagIds: [], dateCreated: 1_000, dateModified: 1_000 };
    await saveLibrary({
      playlists: { [playlistUri]: { ...annotation, name: "Evening" } },
      artists: { [artistUri]: { ...annotation, name: "Tidewell" } },
    } as unknown as Partial<TagDataStructure>);
    localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
    expect((await storageService.initialize()).status).toBe("ready");
    localStorage.setItem("tagify:appMounted", "true");
    await keyboardShortcutService.initialize();
    const playlistChanged = listenFor("tagify:playlistChanged");
    const artistChanged = listenFor("tagify:artistChanged");
    const press = () => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit6", bubbles: true, cancelable: true }));

    localStorage.setItem("tagify:shortcutTarget", JSON.stringify({ view: "playlists", playlistUri }));
    press();
    await vi.waitFor(() => expect(playlistChanged).toHaveBeenCalledTimes(1));
    localStorage.setItem("tagify:shortcutTarget", JSON.stringify({ view: "artists", artistUri }));
    press();
    await vi.waitFor(() => expect(artistChanged).toHaveBeenCalledTimes(1));

    const saved = await indexedDBStorage.loadAllStrict();
    expect(saved.playlists[playlistUri].rating).toBe(3);
    expect(saved.artists[artistUri].rating).toBe(3);
    expect(sent.map(({ type }) => type)).toEqual([
      "tagify:dataUpdated", "tagify:playlistChanged", "tagify:dataUpdated", "tagify:artistChanged",
    ]);
    expect(sent[1]).toStrictEqual({ type: "tagify:playlistChanged", custom: true, detail: { playlistUri, playlistData: saved.playlists[playlistUri], timestamp: expect.any(Number) } });
    expect(sent[3]).toStrictEqual({ type: "tagify:artistChanged", custom: true, detail: { artistUri, artistData: saved.artists[artistUri], timestamp: expect.any(Number) } });
  });

  it("tagify:smartPlaylistsUpdated, when the Tagify page saves its list", async () => {
    await saveLibrary();
    const updated = listenFor("tagify:smartPlaylistsUpdated");
    const { result } = renderHook(() => useSmartPlaylistState());
    await act(async () => { await result.current.replaceSmartPlaylists([connected]); });
    const saved = (updated.mock.calls[0][0] as CustomEvent).detail.playlists;
    expect(saved).toMatchObject([{ id: "setup", playlistId: "playlist-1" }]);
    expect(sentNamed("tagify:smartPlaylistsUpdated")).toStrictEqual([
      { type: "tagify:smartPlaylistsUpdated", custom: true, detail: { count: 1, playlistIds: ["playlist-1"], playlists: saved } },
    ]);
  });

  it("tagify:smartPlaylistsUpdated, when the sync service saves the list or a song's membership", async () => {
    await saveLibrary({ tracks: { [songUri]: song }, smartPlaylists: [connected] });
    vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockResolvedValue([]);
    vi.spyOn(spotifyApiService, "updatePlaylistTracks").mockResolvedValue({ added: [songUri], removed: [], alreadyPresent: [], success: true });
    vi.spyOn(spotifyApiService, "addTrackToSpotifyPlaylist").mockResolvedValue({ success: true, wasAdded: true } as never);
    const service = new SmartPlaylistSyncService();

    await service.syncTrack(songUri, song);
    // Sent once for the song's new membership, and once by the direct save below.
    await (service as unknown as { updateSmartPlaylists: (update: (current: SmartPlaylistCriteria[]) => SmartPlaylistCriteria[]) => Promise<unknown> })
      .updateSmartPlaylists((current) => current.map((playlist) => ({ ...playlist, playlistName: "Late evening mix" })));
    const events = sentNamed("tagify:smartPlaylistsUpdated");
    expect(events).toHaveLength(2);
    for (const { custom, detail } of events) {
      const { playlists } = detail as { playlists: SmartPlaylistCriteria[] };
      expect(custom).toBe(true);
      expect(playlists).toMatchObject([{ id: "setup", playlistId: "playlist-1" }]);
      expect(detail).toStrictEqual({ count: 1, playlistIds: ["playlist-1"], playlists });
    }
  });

  it("tagify:smartPlaylistsUpdated with only the playlists, after restoring a backup", async () => {
    await saveLibrary();
    vi.spyOn(spotifyApiService, "getAllUserPlaylistReferencesStrict").mockResolvedValue([{ playlistId: "playlist-1", playlistName: "Evening mix" }]);
    const { result } = renderHook(() => useSmartPlaylistActions({
      smartPlaylists: [], updateSmartPlaylistsImmediate: vi.fn(), replaceSmartPlaylists: vi.fn(), refreshSmartPlaylists: vi.fn(),
    }));
    await act(async () => { await result.current.importSmartPlaylists([connected]); });
    const events = sentNamed("tagify:smartPlaylistsUpdated");
    expect(events).toHaveLength(1);
    expect(events[0].custom).toBe(true);
    expect(Object.keys(events[0].detail as object)).toEqual(["playlists"]);
    expect((events[0].detail as { playlists: unknown }).playlists).toMatchObject([{ playlistName: "Evening mix" }]);
  });

  it.each([
    ["finishes", false],
    ["can't be filled yet", true],
  ])("tagify:smartPlaylistsUpdated with nothing in it, when a new shared playlist %s", async (_name, fails) => {
    await saveLibrary({ smartPlaylists: [setup] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(spotifyApiService, "createPrivatePlaylist").mockResolvedValue("new-spotify");
    const reconcile = vi.spyOn(smartPlaylistSyncService, "reconcilePlaylist");
    if (fails) reconcile.mockRejectedValue(new Error("offline")); else reconcile.mockResolvedValue(syncSummary);
    await createSharedSmartPlaylist("setup");
    expect(sentNamed("tagify:smartPlaylistsUpdated")).toStrictEqual([{ type: "tagify:smartPlaylistsUpdated", custom: true, detail: null }]);
  });

  it("tagify:smartPlaylistsUpdated with nothing in it, twice, when shared rules join an existing playlist", async () => {
    await saveLibrary({ smartPlaylists: [setup] });
    const reference = { playlistId: "existing", playlistName: "My favourites" };
    vi.spyOn(spotifyApiService, "getAllUserPlaylistReferencesStrict").mockResolvedValue([reference]);
    vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockResolvedValue([]);
    vi.spyOn(smartPlaylistSyncService, "reconcilePlaylist").mockResolvedValue(syncSummary);
    await connectExistingSmartPlaylist("setup", reference);
    const event = { type: "tagify:smartPlaylistsUpdated", custom: true, detail: null };
    expect(sentNamed("tagify:smartPlaylistsUpdated")).toStrictEqual([event, event]);
  });

  it("tagify:settingsChanged and tagify:keyboardSettingsChanged, from Settings", async () => {
    localStorage.setItem("tagify:extensionSettings", JSON.stringify({
      enableTracklistEnhancer: true, enablePlaybarEnhancer: true, tracklistDisplayMode: "combined", playbarDisplayMode: "combined",
    }));
    render(<MainSettingsModal onClose={vi.fn()} showOptionalButtons onToggleOptionalButtons={vi.fn()} showPhoneButton onTogglePhoneButton={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Tagify Column Display"), { target: { value: "disabled" } });
    const [settings] = sentNamed("tagify:settingsChanged");
    expect(settings.custom).toBe(true);
    expect(settings.detail).toEqual(JSON.parse(localStorage.getItem("tagify:extensionSettings")!));
    expect(settings.detail).toMatchObject({
      enableTracklistEnhancer: false, enablePlaybarEnhancer: true, tracklistDisplayMode: "disabled", playbarDisplayMode: "combined",
    });

    fireEvent.click(screen.getByRole("checkbox", { name: "Enable keyboard shortcuts" }));
    expect(sentNamed("tagify:keyboardSettingsChanged")).toStrictEqual([
      { type: "tagify:keyboardSettingsChanged", custom: true, detail: { enableKeyboardShortcuts: false } },
    ]);
  });

  it("tagify:settingsChanged and tagify:syncOutboxChanged as plain events, from the To Tag list and automatic tags", () => {
    const plain = (type: string) => ({ type, custom: false, detail: undefined });
    addToTag([{ uri: songUri }], 1);
    expect(sent).toStrictEqual([plain("tagify:toTagChanged"), plain("tagify:settingsChanged"), plain("tagify:syncOutboxChanged")]);
    sent = [];
    setToTagEnabled(true);
    expect(sent).toStrictEqual([plain("tagify:toTagEnabledChanged"), plain("tagify:settingsChanged"), plain("tagify:syncOutboxChanged")]);
    sent = [];
    writeRules([]);
    expect(sent).toStrictEqual([plain("tagify:automaticTagRulesChanged"), plain("tagify:settingsChanged"), plain("tagify:syncOutboxChanged")]);
    expect(SYNC_OUTBOX_CHANGED_EVENT).toBe("tagify:syncOutboxChanged");
  });

  it("tagify:localPersistence, when local saves pause and resume", () => {
    setLocalPersistencePaused(true);
    setLocalPersistencePaused(false);
    expect(sent).toStrictEqual([
      { type: "tagify:localPersistence", custom: true, detail: { paused: true } },
      { type: "tagify:localPersistence", custom: true, detail: { paused: false } },
    ]);
  });

  const account = {
    accountId: "account-a", libraryId: "library-a", deviceId: "device-a", apiBaseUrl: "https://community.tagify.fm",
    supabaseUrl: "https://example.supabase.co", supabasePublishableKey: "key", refreshToken: "refresh", expiresAt: 1_800_000_000,
    accessToken: `header.${btoa(JSON.stringify({ sub: "account-a", iss: "https://example.supabase.co/auth/v1" })).replace(/=+$/, "")}.signature`,
  };

  it("tagify:syncStatus, after a Spotify update brings the account back", async () => {
    window.__tagifyInstallRecoveryKey = `tgfy_install_${"a".repeat(43)}`;
    delete window.__tagifyInstallRecoveryRejected;
    delete window.__tagifyInstallRecoveryPromise;
    delete window.__tagifyRecoveryEnrollments;
    try {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json({ status: "recovered", ...account }))
        .mockResolvedValue(Response.json({ enrolled: true, methods: { installation: true, spotify: false } }));
      expect(await restoreDesktopSyncConfiguration()).not.toBeNull();
      expect(sentNamed("tagify:syncStatus")).toStrictEqual([{ type: "tagify:syncStatus", custom: true, detail: { status: "idle" } }]);
    } finally {
      delete window.__tagifyInstallRecoveryKey;
      delete window.__tagifyInstallRecoveryPromise;
      delete window.__tagifyRecoveryEnrollments;
    }
  });

  it("tagify:syncStatus, after connecting to Community", async () => {
    localStorage.setItem(PENDING_PAIRING_STORAGE_KEY, JSON.stringify({
      apiBaseUrl: account.apiBaseUrl, deviceCode: "device-code", verifier: "verifier", userCode: "ABCD-EFGH",
      verificationUri: "https://community.tagify.fm/device?code=ABCD-EFGH", expiresAt: Date.now() + 60_000, interval: 5,
    }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ...account, expiresAt: Date.now() + 60_000 }));
    const approval = await syncPairingService.poll();
    if (approval.status !== "approved") throw new Error("Pairing was not approved");
    await syncPairingService.complete(approval.approval);
    expect(sentNamed("tagify:syncStatus")).toStrictEqual([{ type: "tagify:syncStatus", custom: true, detail: { status: "unlinked" } }]);
  });
});

/** The Tagify events a piece of the app starts and stops listening to, in order. */
async function listened(start: () => (() => void) | Promise<() => void>) {
  const add = vi.spyOn(window, "addEventListener");
  const remove = vi.spyOn(window, "removeEventListener");
  const stop = await start();
  const names = (calls: unknown[][]) => calls.map(([type]) => String(type)).filter((type) => type.startsWith("tagify:"));
  const added = names(add.mock.calls);
  remove.mockClear();
  stop();
  return { added, removed: names(remove.mock.calls) };
}
const hook = (use: () => unknown) => () => renderHook(use).unmount;
const element = (node: React.ReactElement) => () => render(node).unmount;
const both = (...names: string[]) => ({ added: names, removed: names });
const tracks = {};
const ignore = () => {};

describe("which window events each part of the app listens to", () => {
  const smartPlaylistModal = {
    smartPlaylists: [], taxonomy: defaultTagData.taxonomy, onEditPlaylist: vi.fn(), onUpdateSmartPlaylists: vi.fn(), onSyncPlaylist: vi.fn(),
    onExportSmartPlaylists: vi.fn(), onImportSmartPlaylists: vi.fn(), onClose: vi.fn(),
  };
  it.each<[string, () => (() => void) | Promise<() => void>, ReturnType<typeof both>]>([
    ["a saved setting", hook(() => useLocalStorage("setting", "")), both("tagify:durableStateRestored")],
    ["changes saved outside the page",
      hook(() => useGlobalKeyboardShortcuts({ onShortcutTrackUpdate: ignore, onShortcutPlaylistUpdate: ignore, onShortcutArtistUpdate: ignore })),
      both("tagify:trackChanged", "tagify:playlistChanged", "tagify:artistChanged")],
    ["bulk tagging shortcuts",
      hook(() => useMultiTrackKeyboardShortcuts({ hasUnsavedChanges: false, onSaveChanges: vi.fn(), onToggleStarRatingDraft: vi.fn(), onToggleEnergyRatingDraft: vi.fn() })),
      both("tagify:keyboardSettingsChanged")],
    ["the shortcut service", async () => { await keyboardShortcutService.initialize(); return () => keyboardShortcutService.destroy(); }, both("tagify:keyboardSettingsChanged")],
    ["Advanced Filters", hook(() => useAdvancedFilters()), both("tagify:advancedFiltersChanged", "tagify:durableStateRestored")],
    ["the private notes setting", hook(() => usePrivateNotesShown()), both("tagify:privateNotesShownChanged", "tagify:durableStateRestored")],
    ["the To Tag list", () => subscribeToTag(vi.fn()), both("tagify:toTagChanged", "tagify:durableStateRestored")],
    ["automatic tag rules", () => subscribeRules(vi.fn()), both("tagify:automaticTagRulesChanged", "tagify:durableStateRestored")],
    ["the phone connection", hook(() => usePhoneConnection()), both("tagify:syncStatus")],
    ["bulk edit undo", element(<BulkUndoNotice onUndo={vi.fn()} onRedo={vi.fn()} />), both("tagify:dataUpdated")],
    ["missing song details", hook(() => useMetadataBackfill({ enabled: true })), both("tagify:dataUpdated")],
    ["undo in Track Details", hook(() => useTrackEditHistory("single", [songUri], { draft: null, replaceDraft: vi.fn(), onSaved: vi.fn() })), both("tagify:dataUpdated")],
    ["tag choices", element(<SmartPlaylistTagChoices enabled />), both("tagify:smartPlaylistsUpdated", "tagify:durableStateRestored", "tagify:dataUpdated")],
    ["Smart Playlists", hook(() => useSmartPlaylistState()), both("tagify:durableStateRestored", "tagify:smartPlaylistsUpdated", "tagify:dataUpdated")],
    ["linked copies of songs", hook(() => useRecordingLibrary(tracks, false, vi.fn())), both("tagify:localPersistence")],
    ["library saves", hook(() => useTagDataPersistence({
      tagData: defaultTagData, isLoading: true, initRef: { current: false }, latestTagDataRef: { current: defaultTagData }, setTagData: vi.fn(), setLastSaved: vi.fn(),
      saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef: { current: defaultTagData },
    })), both("tagify:privateNotesChanged", "tagify:localPersistence")],
    ["account recovery", element(<CloudRecoveryModal onClose={vi.fn()} />), both("tagify:syncStatus")],
    ["the Smart Playlists window", element(<SmartPlaylistModal {...smartPlaylistModal} />), both("tagify:syncStatus", "tagify:communityOnlySmartPlaylists", "tagify:dataUpdated")],
  ])("%s", async (_name, start, expected) => {
    const result = await listened(start);
    expect(result).toEqual(expected);
  });

  it("Cloud Sync and Community setup", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    vi.spyOn(syncPairingService, "begin").mockRejectedValue(new Error("Community is unavailable"));
    const windows = [
      <CloudSyncModal key="sync" sharing={sharingStub(policyFixture())} onOpenSharing={vi.fn()} onConnect={vi.fn()} onClose={vi.fn()} />,
      <CommunityOnboardingModal key="setup" entry="community" sharing={sharingStub(null, { phase: "idle" })} tracks={tracksFixture()} taxonomy={taxonomyFixture()} onClose={vi.fn()} />,
    ];
    for (const window of windows) {
      const { added, removed } = await listened(element(window));
      expect(added).toContain("tagify:syncStatus");
      expect(removed).toEqual(added);
      vi.mocked(globalThis.window.addEventListener).mockClear();
    }
  });

  it("song changes held back while local saves are paused", async () => {
    await saveLibrary();
    setLocalPersistencePaused(true);
    const add = vi.spyOn(window, "addEventListener");
    await new SmartPlaylistSyncService().syncTrack(songUri, song);
    expect(add.mock.calls.map(([type]) => type)).toEqual(["tagify:localPersistence"]);
    setLocalPersistencePaused(false);
  });

  it("filters and the song list", async () => {
    const filters = await listened(hook(() => useFilterState("tracks")));
    expect(new Set(filters.added)).toEqual(new Set(["tagify:durableStateRestored"]));
    expect(filters.removed).toEqual(filters.added);
    vi.restoreAllMocks();
    const list = await listened(hook(() => useTrackListControls({
      includeTagClauses: [], clauseConnectors: [], activeTagFilters: [], excludedTagFilters: [], onClearTagFilters: vi.fn(),
    })));
    expect(new Set(list.added)).toEqual(new Set(["tagify:durableStateRestored"]));
    expect(list.removed).toEqual(list.added);
  });

  it("private note previews", async () => {
    const previews = await listened(hook(() => usePrivateNotePreviews([songUri])));
    expect(previews.added).toContain("tagify:syncStatus");
    expect(previews.removed).toEqual(previews.added);
  });
});
