import "fake-indexeddb/auto";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../app";
import { defaultTagData } from "@/constants/defaultTagData";
import { FIRST_RUN_TIPS_KEY } from "@/features/onboarding/firstRunTips";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { setDesktopSyncConfiguration, type EntityReplaceIntent } from "@/services/sync/SyncLocalState";
import type { TrackData } from "@/types/tagData";

// The whole app over a real (in-memory) database, connected to Tagify Community: typing a BPM in
// song details, then Undo and Redo, and what is saved and queued for Community. Invented music only.

const SONG = `spotify:track:${"a".repeat(22)}`;
const OTHER = `spotify:track:${"b".repeat(22)}`;
const slow = { timeout: 8000 };
const track = (name: string, extra: Partial<TrackData>): TrackData => ({
  rating: 3, energy: 0, bpm: null, tagIds: [], name, artists: "Made-Up Artist", dateCreated: 1, dateModified: 1000, ...extra,
});

async function openApp(song: Partial<TrackData>) {
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { [SONG]: track("Lantern Weather", song), [OTHER]: track("Slow Kindling", { dateModified: 2000 }) } });
  indexedDBStorage.resetConnection();
  render(<App />);
  await screen.findByText("Rating: 3", undefined, slow);
}
const savedTracks = async () => (await indexedDBStorage.loadAllStrict()).tracks;
/** The changes to the song waiting to be sent to Community, oldest first. */
const queued = async () => (await indexedDBStorage.runSyncTransaction({}, ({ outbox }) => ({ result: outbox })))
  .filter((intent): intent is EntityReplaceIntent => intent.type === "entity.replace" && SONG.endsWith(intent.entity.providerId));

/** Types a BPM in song details and waits for the page to save it. */
async function typeBpm(bpm: number) {
  fireEvent.click(await screen.findByTitle("Click to edit BPM"));
  const input = screen.getByPlaceholderText("Enter BPM");
  fireEvent.change(input, { target: { value: String(bpm) } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(async () => expect((await savedTracks())[SONG].bpm).toBe(bpm), slow);
}
async function press(name: "Undo" | "Redo", bpm: number) {
  fireEvent.click(screen.getByLabelText(name, { selector: "button" }));
  await waitFor(() => expect(screen.getByTitle("Click to edit BPM")).toHaveTextContent(String(bpm)), slow);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("tagify:taste-question:v1", "skipped");
  localStorage.setItem("tagify:autoFileBackupFrequency", "never");
  localStorage.setItem(FIRST_RUN_TIPS_KEY, JSON.stringify({ shown: [], done: {}, skipped: true }));
});

beforeEach(() => {
  setDesktopSyncConfiguration({
    accountId: "undo-listener", libraryId: "123e4567-e89b-42d3-a456-426614174004", deviceId: "123e4567-e89b-42d3-a456-426614174005",
    apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example", supabasePublishableKey: "key",
    accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000,
  });
  vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("ResizeObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    showNotification: vi.fn(),
    Player: { ...Spicetify.Player, data: { item: { uri: SONG, name: "Lantern Weather", artists: [{ name: "Made-Up Artist" }], album: { name: "Pretend Album" } } } },
    Platform: {
      ...Spicetify.Platform,
      AuthorizationAPI: { getState: () => ({ token: { accessToken: "undo-token" } }) },
      UserAPI: { getUser: async () => ({ username: "undo-listener" }) },
    },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/updates") ? { schemaVersion: 1, releases: [] } : { tag_name: "v3.0.0" },
  ), { headers: { "Content-Type": "application/json" } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("Undo of a second typed BPM saves and queues the first one, and Redo the second", async () => {
  await openApp({});
  await typeBpm(96);
  const first = (await savedTracks())[SONG];
  await typeBpm(140);
  const second = (await savedTracks())[SONG];
  // The first queued change is the starting library.
  expect((await queued()).map(({ desired }) => desired.bpm).slice(1)).toEqual([96, 140]);

  await press("Undo", 96);
  expect((await queued()).at(-1)).toMatchObject({ base: { bpm: 140 }, desired: { bpm: 96 } });
  expect((await savedTracks())[SONG]).toEqual(first);

  await press("Redo", 140);
  expect((await queued()).at(-1)).toMatchObject({ base: { bpm: 96 }, desired: { bpm: 140 } });
  expect((await savedTracks())[SONG]).toEqual(second);
  expect((await savedTracks())[OTHER].dateModified).toBe(2000);
}, 40_000);

it("Undo back to a BPM the person didn't type clears the typed one from Community", async () => {
  await openApp({ bpm: 120 });
  await typeBpm(140);
  await press("Undo", 120);
  expect((await queued()).at(-1)).toMatchObject({ base: { bpm: 140 }, desired: { bpm: null } });
  const saved = (await savedTracks())[SONG];
  expect(saved).toMatchObject({ bpm: 120, dateModified: 1000 });
  expect(saved).not.toHaveProperty("memberAudio");
}, 40_000);
