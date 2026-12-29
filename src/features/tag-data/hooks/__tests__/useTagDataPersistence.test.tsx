import { act, createRef } from "react";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { flushLocalPersistence, setLocalPersistencePaused } from "@/services/sync/SyncLocalState";
import { syncRuntime } from "@/services/sync/SyncRuntime";
import { useTagDataPersistence } from "../useTagDataPersistence";
import { isAutomaticFileBackupDue } from "../../utils/tagData.backup";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";

const { persistTagDataDiffMock } = vi.hoisted(() => ({
  persistTagDataDiffMock: vi.fn(),
}));

vi.mock("../../utils/tagData.persistence", () => ({
  persistTagDataDiff: persistTagDataDiffMock,
}));

vi.mock("../../utils/tagData.backup", () => ({
  isAutomaticFileBackupDue: vi.fn(() => true),
  maybeDownloadAutomaticTagDataFileBackup: vi.fn(() => ({ status: "skipped" })),
}));

vi.mock("../../utils/tagData.backupContents", () => ({ readCompleteBackupContents: vi.fn().mockResolvedValue({}) }));

vi.mock("@/services/storage/IndexedDBStorageService", () => ({
  indexedDBStorage: { loadAll: vi.fn().mockResolvedValue(null) },
}));

describe("useTagDataPersistence recovery gate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    persistTagDataDiffMock.mockResolvedValue({ tracks: {}, otherRecords: false });
    setLocalPersistencePaused(false);
  });

  afterEach(() => {
    setLocalPersistencePaused(false);
    (syncRuntime as unknown as { setStatus(status: "unlinked"): void }).setStatus("unlinked");
    vi.useRealTimers();
  });

  // Reading and packing the whole library made every tag click lag; it only
  // runs when a backup file is actually due.
  it("does not read the library for a backup file after each save unless one is due", async () => {
    vi.mocked(isAutomaticFileBackupDue).mockReturnValue(false);
    const latestTagDataRef = { current: defaultTagData };
    const changed = { ...defaultTagData, tracks: { first: { rating: 4, energy: 0, bpm: null, tagIds: [] } } };
    renderHook(() => useTagDataPersistence({ tagData: defaultTagData, isLoading: false, initRef: { current: true }, latestTagDataRef, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef: { current: defaultTagData } }));
    latestTagDataRef.current = changed;
    await act(async () => { await flushLocalPersistence(); });
    expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);
    expect(indexedDBStorage.loadAll).not.toHaveBeenCalled();
    vi.mocked(isAutomaticFileBackupDue).mockReturnValue(true);
  });

  // When the saved library couldn't be opened, edits can't be saved. The user
  // is told instead of the change silently disappearing later.
  it("says an edit wasn't saved while the library can't be opened", async () => {
    const changed = { ...defaultTagData, tracks: { first: { rating: 4, energy: 0, bpm: null, tagIds: [] } } };
    const options = { isLoading: false, initRef: { current: true }, latestTagDataRef: { current: defaultTagData }, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef: { current: null } };
    const { rerender } = renderHook(({ data }) => useTagDataPersistence({ ...options, tagData: data }), { initialProps: { data: defaultTagData } });
    expect(Spicetify.showNotification).not.toHaveBeenCalled();
    rerender({ data: changed });
    expect(Spicetify.showNotification).toHaveBeenCalledWith(expect.stringContaining("that change wasn't saved"), true);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(persistTagDataDiffMock).not.toHaveBeenCalled();
  });

  it("flushes the latest optimistic edit before React schedules its persistence effect", async () => {
    const latestTagDataRef = { current: defaultTagData };
    const changed = { ...defaultTagData, tracks: { first: { rating: 4, energy: 0, bpm: null, tagIds: [] } } };
    const persistedDataRef = { current: defaultTagData };
    renderHook(() => useTagDataPersistence({ tagData: defaultTagData, isLoading: false, initRef: { current: true }, latestTagDataRef, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef }));
    latestTagDataRef.current = changed;
    await act(async () => { await flushLocalPersistence(); });
    expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);
    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changed);
    expect(persistedDataRef.current).toBe(changed);
  });

  it("persists an edit batched with a refreshed taxonomy snapshot", async () => {
    const changed = { ...defaultTagData, tracks: { "spotify:track:new": { rating: 0, energy: 0, bpm: null, tagIds: ["created-tag"] } } };
    const persistedDataRef = { current: defaultTagData };
    renderHook(() => useTagDataPersistence({
      tagData: changed, isLoading: false, initRef: { current: true },
      latestTagDataRef: { current: changed }, setTagData: vi.fn(), setLastSaved: vi.fn(),
      saveTimeoutRef: { current: null }, pendingSaveRef: { current: null },
      skipNextAutoSaveRef: { current: true }, persistedDataRef,
    }));
    await act(async () => { await flushLocalPersistence(); });
    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changed);
  });

  it("does not replace a newer optimistic edit with an older render's pending snapshot", async () => {
    const latestTagDataRef = { current: defaultTagData };
    const older = { ...defaultTagData, tracks: { first: { rating: 4, energy: 0, bpm: null, tagIds: [] } } };
    const newest = { ...older, tracks: { first: { ...older.tracks.first, energy: 7 } } };
    const persistedDataRef = { current: defaultTagData };
    const options = { isLoading: false, initRef: { current: true }, latestTagDataRef, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef };
    const { rerender } = renderHook(({ data }) => useTagDataPersistence({ ...options, tagData: data }), { initialProps: { data: defaultTagData } });
    latestTagDataRef.current = newest;
    rerender({ data: older });
    await act(async () => { await flushLocalPersistence(); });
    expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);
    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, newest);
  });

  it("saves a new tag after Community connects but waits for a library choice", async () => {
    const initRef = { current: true };
    const latestTagDataRef = { current: defaultTagData };
    const saveTimeoutRef = { current: null as ReturnType<typeof setTimeout> | null };
    const pendingSaveRef = { current: null as typeof defaultTagData | null };
    const skipNextAutoSaveRef = { current: true };
    const persistedDataRef = { current: defaultTagData };
    const changed = {
      ...defaultTagData,
      tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [] } },
    };
    const { rerender, unmount } = renderHook(
      ({ data }) => useTagDataPersistence({
        tagData: data, isLoading: false, initRef, latestTagDataRef,
        setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef, pendingSaveRef,
        skipNextAutoSaveRef, persistedDataRef,
      }),
      { initialProps: { data: defaultTagData } },
    );

    (syncRuntime as unknown as { setStatus(status: "recovery-available"): void }).setStatus("recovery-available");
    rerender({ data: changed });
    await act(async () => { unmount(); });

    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changed);
    expect(persistedDataRef.current).toBe(changed);
  });

  it("does not discard an edit during an atomic restore and saves it when storage resumes", async () => {
    const initRef = { current: true };
    const latestTagDataRef = { current: defaultTagData };
    const saveTimeoutRef = createRef<ReturnType<typeof setTimeout>>();
    saveTimeoutRef.current = null;
    const pendingSaveRef = { current: null };
    const skipNextAutoSaveRef = { current: true };
    const persistedDataRef = { current: defaultTagData };
    const changedOnce = { ...defaultTagData, tracks: { "spotify:track:blocked": { rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [] } } };
    const changedTwice = { ...changedOnce, tracks: { ...changedOnce.tracks, "spotify:track:allowed": { rating: 4, energy: 0, bpm: null, camelotKey: null, tagIds: [] } } };

    const { rerender } = renderHook(
      ({ data }) => useTagDataPersistence({
        tagData: data,
        isLoading: false,
        initRef,
        latestTagDataRef,
        setTagData: vi.fn(),
        setLastSaved: vi.fn(),
        saveTimeoutRef,
        pendingSaveRef,
        skipNextAutoSaveRef,
        persistedDataRef,
      }),
      { initialProps: { data: defaultTagData } },
    );

    setLocalPersistencePaused(true);
    rerender({ data: changedOnce });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(persistTagDataDiffMock).not.toHaveBeenCalled();
    expect(pendingSaveRef.current).toBe(changedOnce);

    await act(async () => { setLocalPersistencePaused(false); await Promise.resolve(); });
    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changedOnce);
    rerender({ data: changedTwice });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(persistTagDataDiffMock).toHaveBeenCalledWith(changedOnce, changedTwice);
  });

  it("flushes a debounced edit before Sync Now reads the outbox", async () => {
    const initRef = { current: true };
    const latestTagDataRef = { current: defaultTagData };
    const saveTimeoutRef = createRef<ReturnType<typeof setTimeout>>();
    saveTimeoutRef.current = null;
    const pendingSaveRef = { current: null };
    const skipNextAutoSaveRef = { current: true };
    const persistedDataRef = { current: defaultTagData };
    const changed = {
      ...defaultTagData,
      tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 0, energy: 0, bpm: null, camelotKey: null, tagIds: ["tag_recovery3"] } },
    };

    const { rerender } = renderHook(
      ({ data }) => useTagDataPersistence({
        tagData: data,
        isLoading: false,
        initRef,
        latestTagDataRef,
        setTagData: vi.fn(),
        setLastSaved: vi.fn(),
        saveTimeoutRef,
        pendingSaveRef,
        skipNextAutoSaveRef,
        persistedDataRef,
      }),
      { initialProps: { data: defaultTagData } },
    );

    rerender({ data: changed });
    expect(persistTagDataDiffMock).not.toHaveBeenCalled();

    await act(async () => { await flushLocalPersistence(); });

    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changed);
    expect(persistedDataRef.current).toBe(changed);
  });

  it("saves a recent edit when Spotify navigates away from Tagify", async () => {
    const initRef = { current: true };
    const latestTagDataRef = { current: defaultTagData };
    const saveTimeoutRef = { current: null as ReturnType<typeof setTimeout> | null };
    const pendingSaveRef = { current: null as typeof defaultTagData | null };
    const skipNextAutoSaveRef = { current: true };
    const persistedDataRef = { current: defaultTagData };
    const changed = {
      ...defaultTagData,
      tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [] } },
    };
    const { rerender, unmount } = renderHook(
      ({ data }) => useTagDataPersistence({
        tagData: data,
        isLoading: false,
        initRef,
        latestTagDataRef,
        setTagData: vi.fn(),
        setLastSaved: vi.fn(),
        saveTimeoutRef,
        pendingSaveRef,
        skipNextAutoSaveRef,
        persistedDataRef,
      }),
      { initialProps: { data: defaultTagData } },
    );

    rerender({ data: changed });
    expect(persistTagDataDiffMock).not.toHaveBeenCalled();

    await act(async () => { unmount(); });

    expect(persistTagDataDiffMock).toHaveBeenCalledWith(defaultTagData, changed);
  });

  it("rejects the persistence barrier when a pending edit cannot be saved", async () => {
    persistTagDataDiffMock.mockResolvedValueOnce(false);
    const initRef = { current: true };
    const latestTagDataRef = { current: defaultTagData };
    const saveTimeoutRef = createRef<ReturnType<typeof setTimeout>>();
    saveTimeoutRef.current = null;
    const pendingSaveRef = { current: null };
    const skipNextAutoSaveRef = { current: true };
    const persistedDataRef = { current: defaultTagData };
    const changed = { ...defaultTagData, tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [] } } };

    const { rerender } = renderHook(
      ({ data }) => useTagDataPersistence({
        tagData: data,
        isLoading: false,
        initRef,
        latestTagDataRef,
        setTagData: vi.fn(),
        setLastSaved: vi.fn(),
        saveTimeoutRef,
        pendingSaveRef,
        skipNextAutoSaveRef,
        persistedDataRef,
      }),
      { initialProps: { data: defaultTagData } },
    );

    rerender({ data: changed });

    await expect(act(async () => { await flushLocalPersistence(); })).rejects.toThrow("Failed to save pending changes");
    expect(persistedDataRef.current).toBe(defaultTagData);
    expect(pendingSaveRef.current).toBe(changed);
  });

  // Spotify's views used to read the whole library after every page save.
  describe("a flush (Backup, import, reset, sync) that also fails", () => {
    const changed = { ...defaultTagData, tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 5, energy: 0, bpm: null, camelotKey: null, tagIds: [] } } };
    const editOnce = () => {
      const options = { isLoading: false, initRef: { current: true }, latestTagDataRef: { current: defaultTagData }, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: true }, persistedDataRef: { current: defaultTagData } };
      const page = renderHook(({ data }) => useTagDataPersistence({ ...options, tagData: data }), { initialProps: { data: defaultTagData } });
      options.latestTagDataRef.current = changed as never;
      page.rerender({ data: changed as never });
      return page;
    };
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const failedFlush = async () => {
      let message = "";
      await act(async () => { await flushLocalPersistence().catch((error: Error) => { message = error.message; }); });
      expect(message).toContain("Failed to save pending changes");
    };

    it("keeps the automatic retry going until the edit is saved", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      persistTagDataDiffMock.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
      editOnce();
      await wait(100);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);

      await failedFlush();
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(2);

      await wait(1_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(3);
      expect(persistTagDataDiffMock).toHaveBeenLastCalledWith(defaultTagData, changed);
      expect(vi.mocked(Spicetify.showNotification).mock.calls.map(([message]) => message)).toEqual([
        "Tagify couldn't save your latest changes yet. Keep Spotify open while it tries again.",
        "Your latest changes are saved",
      ]);
      await wait(60_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(3);
    });

    it("retries an edit whose first save was the flush", async () => {
      persistTagDataDiffMock.mockResolvedValueOnce(false);
      editOnce();
      await failedFlush();
      await wait(1_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(2);
    });

    it("doesn't start retrying after the page closes", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      persistTagDataDiffMock.mockResolvedValue(false);
      const page = editOnce();
      await wait(100);
      page.unmount();
      await wait(60_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(2);
    });

    // A retry left behind by a closed page could write its old edit over a file imported since.
    it.each([
      ["a scheduled save", async () => { const page = editOnce(); await wait(100); return page; }],
      ["the save after a restore", async () => {
        setLocalPersistencePaused(true);
        const page = editOnce();
        await act(async () => { setLocalPersistencePaused(false); await Promise.resolve(); });
        return page;
      }],
    ])("tries once more, and never again, when the page closes while %s is failing", async (_name, startSaving) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      let fail = () => {};
      persistTagDataDiffMock.mockResolvedValue(false).mockImplementationOnce(() => new Promise((resolve) => { fail = () => resolve(false); }));
      const page = await startSaving();
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);
      page.unmount();
      await act(async () => { fail(); });
      await wait(0);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(2);
      expect(persistTagDataDiffMock).toHaveBeenLastCalledWith(defaultTagData, changed);
      await wait(120_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(2);
    });

    const messages = () => vi.mocked(Spicetify.showNotification).mock.calls.map(([message]) => message);
    const COULD_NOT_SAVE = "Tagify couldn't save your latest changes yet. Keep Spotify open while it tries again.";

    it("says the changes are saved as soon as a flush saves them, and only once", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      persistTagDataDiffMock.mockResolvedValueOnce(false);
      editOnce();
      await wait(100);
      expect(messages()).toEqual([COULD_NOT_SAVE]);
      await act(async () => { await flushLocalPersistence(); });
      expect(messages()).toEqual([COULD_NOT_SAVE, "Your latest changes are saved"]);
      await wait(60_000);
      expect(messages()).toHaveLength(2);
    });

    it("waits for an edit made during the retry before it says the changes are saved", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const newer = { ...changed, tracks: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { rating: 4, energy: 0, bpm: null, camelotKey: null, tagIds: [] } } };
      let finishRetry = (): void => {};
      persistTagDataDiffMock
        .mockResolvedValueOnce(false)
        .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = () => resolve({ tracks: {}, otherRecords: false }); }))
        .mockResolvedValueOnce(false);
      const page = editOnce();
      await wait(100);
      let flush = Promise.resolve();
      act(() => { flush = flushLocalPersistence().catch(() => {}); });
      page.rerender({ data: newer as never });
      await act(async () => { finishRetry(); await flush; });
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(3);
      expect(messages()).toEqual([COULD_NOT_SAVE]);
      await wait(60_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(4);
      expect(messages()).toEqual([COULD_NOT_SAVE, "Your latest changes are saved"]);
    });

    it("doesn't say the changes are saved while saving is paused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      persistTagDataDiffMock.mockResolvedValueOnce(false);
      editOnce();
      await wait(100);
      setLocalPersistencePaused(true);
      await wait(60_000);
      expect(persistTagDataDiffMock).toHaveBeenCalledTimes(1);
      expect(messages()).toEqual([COULD_NOT_SAVE]);
      await act(async () => { setLocalPersistencePaused(false); });
      await wait(0);
      expect(messages()).toEqual([COULD_NOT_SAVE, "Your latest changes are saved"]);
    });
  });

  it("sends the songs a save wrote so Spotify's views show them without reading the library", async () => {
    const savedRecord = { rating: 4, energy: 0, bpm: null, tagIds: [], dateModified: 5 };
    persistTagDataDiffMock.mockResolvedValueOnce({ tracks: { first: savedRecord, linked: savedRecord }, otherRecords: false });
    const events: { type: string; detail: Record<string, unknown> }[] = [];
    const listener = (event: Event) => { events.push({ type: event.type, detail: (event as CustomEvent).detail }); };
    window.addEventListener("tagify:dataUpdated", listener);
    window.addEventListener("tagify:trackChanged", listener);
    try {
      const latestTagDataRef = { current: defaultTagData };
      renderHook(() => useTagDataPersistence({ tagData: defaultTagData, isLoading: false, initRef: { current: true }, latestTagDataRef, setTagData: vi.fn(), setLastSaved: vi.fn(), saveTimeoutRef: { current: null }, pendingSaveRef: { current: null }, skipNextAutoSaveRef: { current: false }, persistedDataRef: { current: defaultTagData } }));
      latestTagDataRef.current = { ...defaultTagData, tracks: { first: { rating: 4, energy: 0, bpm: null, tagIds: [] } } };
      await act(async () => { await flushLocalPersistence(); });
    } finally {
      window.removeEventListener("tagify:dataUpdated", listener);
      window.removeEventListener("tagify:trackChanged", listener);
    }
    expect(events.map(({ type, detail }) => [type, detail.type ?? detail.trackUri])).toEqual([
      ["tagify:dataUpdated", "save"], ["tagify:trackChanged", "first"], ["tagify:trackChanged", "linked"],
    ]);
    expect(events[0].detail.recordsAnnounced).toBe(true);
    // The page already synced Smart Playlists for its own edit; the extension must not sync again.
    expect(events.slice(1).map(({ detail }) => [detail.trackData, detail.smartPlaylistsSynced])).toEqual([[savedRecord, true], [savedRecord, true]]);
  });
});
