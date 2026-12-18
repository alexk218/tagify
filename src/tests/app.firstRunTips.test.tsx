import "fake-indexeddb/auto";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "../app";
import { FIRST_RUN_TIPS_KEY } from "@/features/onboarding/firstRunTips";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";

const song = (uri: string, name: string) => ({
  track: { uri, name, artists: [{ name: "Artist" }], album: { name: "Album", images: [] }, duration_ms: 1 },
  tags: [{ label: "Dark", paths: [], people: 2 }],
  people: 2,
  peopleCapped: false,
});

vi.mock("@/features/community/taggedByOthers/communityTeaserPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/community/taggedByOthers/communityTeaserPreview")>()),
  communityTeaserPreview: vi.fn(async () => ({ total: 42, asked: 500, songs: [song("spotify:track:a", "Paper Lanterns Over Nowhere")] })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

function stubFreshInstall() {
  vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("ResizeObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  // jsdom lays nothing out; give every control a size so the tip has something to point at.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 100, y: 100, top: 100, left: 100, bottom: 120, right: 300, width: 200, height: 20, toJSON: () => ({}),
  } as DOMRect);
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    Player: {
      ...Spicetify.Player,
      data: { item: { uri: "spotify:track:playing", name: "Invented Song", artists: [{ name: "Made-Up Artist" }], album: { name: "Pretend Album" } } },
    },
    Platform: {
      ...Spicetify.Platform,
      AuthorizationAPI: { getState: () => ({ token: { accessToken: "tips-token" } }) },
      UserAPI: { getUser: async () => ({ username: "tips-listener" }) },
    },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.includes("/updates") ? { schemaVersion: 1, releases: [] } : { tag_name: "v3.0.0" },
  ), { headers: { "Content-Type": "application/json" } })));
  sessionStorage.clear();
  // "What do you listen to?" comes before the tips; it has its own test (app.tasteQuestion.test.tsx).
  localStorage.setItem("tagify:taste-question:v1", "skipped");
  localStorage.setItem("tagify:switch:communityTeasers", "on");

}

// Runs before the chip test: that one saves a tag in the shared test database.
it("Not now hides the tag tip without starting the rest of the tour", async () => {
  stubFreshInstall();
  render(<App />);
  const tagTip = await screen.findByRole("dialog", { name: "Tag the song that's playing" }, { timeout: 8000 });
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await waitFor(() => expect(tagTip).not.toBeInTheDocument());
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const saved = JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}");
  expect(saved.notNow).toEqual({ tag: 1 });
  expect(saved.done.tag).toBeUndefined();
}, 30_000);

it("a fresh install gets only the tag tip; one click on a tag in it tags the song and brings Tagged by others", async () => {
  stubFreshInstall();
  render(<App />);
  const tagTip = await screen.findByRole("dialog", { name: "Tag the song that's playing" }, { timeout: 8000 });
  expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Got it" })).not.toBeInTheDocument();

  // The person's own tags, one click each.
  const choices = within(screen.getByRole("group", { name: "Tags" })).getAllByRole("button");
  expect(choices.length).toBeGreaterThan(0);
  expect(choices.length).toBeLessThanOrEqual(5);
  fireEvent.click(choices[0]);
  await waitFor(() => expect(tagTip).not.toBeInTheDocument());

  // Tagged by others is the payoff right after the first tag, and opening the tab finishes it.
  await screen.findByRole("dialog", { name: "People already tagged 42 of your songs" }, { timeout: 8000 });
  fireEvent.click(screen.getByRole("tab", { name: /Tagged by others/ }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /People already tagged/ })).not.toBeInTheDocument());

  // Rating, Manage Tags and Tagged Tracks wait for more tagged songs.
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const saved = JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}");
  expect(saved.shown).toEqual(["tag", "others"]);
  expect(saved.done).toMatchObject({ play: "action", tag: "action", others: "action" });
  expect(saved.done.rate).toBeUndefined();
}, 30_000);

it("after the core tips, a playlist made from the filters is followed by the Smart Playlists tip", async () => {
  vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.stubGlobal("ResizeObserver", vi.fn(() => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() })));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 100, y: 100, top: 100, left: 100, bottom: 120, right: 140, width: 40, height: 20, toJSON: () => ({}),
  } as DOMRect);
  vi.stubGlobal("Spicetify", {
    ...Spicetify,
    Platform: {
      ...Spicetify.Platform,
      AuthorizationAPI: { getState: () => ({ token: { accessToken: "how-to-token" } }) },
      UserAPI: { getUser: async () => ({ username: "how-to-listener" }) },
    },
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.includes("/updates") ? { schemaVersion: 1, releases: [] } : { tag_name: "v3.0.0" },
  ), { headers: { "Content-Type": "application/json" } })));
  sessionStorage.clear();
  // Two tagged songs, so the song list and its Smart Playlists button are on screen.
  const tag = Object.keys(defaultTagData.taxonomy.tagsById)[0];
  const tagged = { rating: 0, energy: 0, bpm: null, tagIds: [tag], name: "Homemaker", artists: "Lena Marsh", dateModified: 1 };
  indexedDBStorage.resetConnection();
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { "spotify:track:one": tagged, "spotify:track:two": { ...tagged, name: "Hungry" } } });
  indexedDBStorage.resetConnection();
  // The tour ran on this device more than a minute ago, and a playlist was made from the filters since.
  localStorage.setItem(FIRST_RUN_TIPS_KEY, JSON.stringify({ shown: ["tag"], done: { play: "action", tag: "got_it", rate: "got_it", manage: "got_it", tagged: "got_it", others: "got_it", playlist: "action" }, skipped: false }));
  localStorage.setItem("tagify:first-run-tips:started-at", String(Date.now() - 5 * 60_000));
  localStorage.setItem("tagify:first-run-tips:playlist-made", "1");

  render(<App />);
  const tip = await screen.findByRole("dialog", { name: "Keep it updated" }, { timeout: 8000 });
  expect(tip).toHaveTextContent("A smart playlist adds new songs you tag.");

  // Opening Smart Playlists is what the tip asks for.
  fireEvent.click(screen.getByTitle(/^Smart Playlists \(/));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keep it updated" })).not.toBeInTheDocument());
  const saved = JSON.parse(localStorage.getItem(FIRST_RUN_TIPS_KEY) ?? "{}");
  expect(saved.shown).toEqual(["tag", "smart"]);
  expect(saved.done).toMatchObject({ smart: "action" });
}, 30_000);
