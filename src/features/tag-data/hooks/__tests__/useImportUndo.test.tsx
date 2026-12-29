import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import * as localState from "@/services/sync/SyncLocalState";
import { announceSavedTracks, dispatchTagDataUpdatedEvent } from "../../utils/tagData.events";
import { useImportUndo } from "../useImportUndo";

const january = { id: "january", createdAt: 1 };
let read: MockInstance<[], ReturnType<typeof indexedDBStorage.getImportUndo>>;
let account: string;

beforeEach(() => {
  account = "library-one";
  vi.spyOn(localState, "getTagifyDatabaseName").mockImplementation(() => account);
  read = vi.spyOn(indexedDBStorage, "getImportUndo").mockResolvedValue(january);
});
afterEach(() => { vi.restoreAllMocks(); });

const libraryChanged = () => act(async () => { dispatchTagDataUpdatedEvent("import"); });

it("waits for the library before looking for an import to undo", async () => {
  const hook = renderHook(({ ready }) => useImportUndo(ready), { initialProps: { ready: false } });
  await libraryChanged();
  expect(read).not.toHaveBeenCalled();
  expect(hook.result.current).toBeNull();
  hook.rerender({ ready: true });
  await waitFor(() => expect(hook.result.current).toEqual(january));
});

it("looks again after an import, an undo or a reset", async () => {
  const hook = renderHook(() => useImportUndo(true));
  await waitFor(() => expect(hook.result.current).toEqual(january));
  read.mockResolvedValue(null);
  await libraryChanged();
  await waitFor(() => expect(hook.result.current).toBeNull());
});

it("doesn't read the saved import again when a song, a bulk edit or background details are saved", async () => {
  const hook = renderHook(() => useImportUndo(true));
  await waitFor(() => expect(hook.result.current).toEqual(january));
  await act(async () => {
    announceSavedTracks({ "spotify:track:one": null });
    for (const type of ["save", "batchUpdate", "smartPlaylistSync", "songDetails"] as const) dispatchTagDataUpdatedEvent(type);
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(hook.result.current).toEqual(january);
});

it("never shows one account's import in another account", async () => {
  const hook = renderHook(() => useImportUndo(true));
  await waitFor(() => expect(hook.result.current).toEqual(january));
  let answer: (value: typeof january | null) => void = () => {};
  read.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  account = "library-two";
  hook.rerender();
  expect(hook.result.current).toBeNull();
  await act(async () => { answer(null); });
  expect(hook.result.current).toBeNull();
});

it("ignores an older answer that arrives late", async () => {
  const answers: Array<(value: typeof january | null) => void> = [];
  read.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  const hook = renderHook(() => useImportUndo(true));
  await libraryChanged();
  await act(async () => { answers[1](null); answers[0](january); });
  expect(hook.result.current).toBeNull();
});
