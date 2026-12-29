import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { recordProductEvent, setAnalyticsSharing, isAnalyticsSharing, flushProductEvents, canLinkInstallation, presenceRecordedToday, savedSongsBucket, taggedSongsBucket, songsBucket, spotifyReleaseVersion, recordTastePacksAdded, sortDetail } from "../productAnalytics";
import { STARTER_PACKS, TASTE_PACKS } from "@tagify/community-contracts";
import config from "../config.json";
import { SORT_OPTIONS } from "@/constants/trackList";
const account = "0".repeat(64);
const key = "tagify:product-analytics:v1:" + account;
const installationId = "ad824ac0-c441-4f56-85a7-ff1434d865bc";
const queue = () => JSON.parse(localStorage.getItem(key) || "{}");
const usageInstallationKey = "tagify:usage:installation:" + account;

describe("automatic Tagify product analytics", () => {
  beforeEach(() => {
    const runtime = (window as any).__tagifyProductAnalyticsV1;
    for (const timer of runtime.timers.values()) clearTimeout(timer);
    for (const request of runtime.requests.values()) request.abort();
    runtime.blockedAccounts?.clear(); runtime.timers.clear(); runtime.requests.clear(); runtime.openedDays.clear(); runtime.pausedUntil = 0;
    delete (window as any).__tagifyInstallerAnalyticsV1;
    vi.stubGlobal("crypto", { randomUUID: () => webcrypto.randomUUID(), subtle: { digest: async () => new Uint8Array(32).buffer } });
    vi.stubGlobal("Spicetify", { Platform: { UserAPI: { getUser: async () => ({ username: "private-spotify-name" }) } } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 1 }) }));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  function handoff(expiresAt = new Date(Date.now() + 3600000).toISOString()) {
    (window as any).__tagifyInstallerAnalyticsV1 = { schemaVersion: 2, enabled: true, installationId, expiresAt, token: "phc_test", host: "https://us.i.posthog.com" };
  }
  it("collects automatically for an unset choice without fabricating consent", async () => {
    recordProductEvent(account, "tagify_opened");
    expect(isAnalyticsSharing(account)).toBe(true);
    expect(queue().schemaVersion).toBe(2);
    expect(queue()).not.toHaveProperty("consentVersion");
    expect(await flushProductEvents(account)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([{ consentVersion: 1 }, { schemaVersion: 2 }])("ignores unpublished disabled client preferences (%j) without sending their queue", async (version) => {
    handoff();
    localStorage.setItem(key, JSON.stringify({ ...version, enabled: false, events: [{ event: "rating_completed", uuid: "prototype-event" }] }));
    recordProductEvent(account, "tagify_opened");
    expect(isAnalyticsSharing(account)).toBe(true);
    expect(queue()).toMatchObject({ schemaVersion: 2, enabled: true });
    expect(queue().events.map((event: any) => event.event)).toEqual(["tagify_opened"]);
    expect(queue().events[0].properties.installation_id).toBe(installationId);
    expect(await flushProductEvents(account)).toBe(true);
    expect(JSON.stringify(vi.mocked(fetch).mock.calls[0])).not.toContain("prototype-event");
  });
  it("does not reinterpret an older enabled record's linking scope", () => {
    handoff();
    localStorage.setItem(key, JSON.stringify({ consentVersion: 1, enabled: true, events: [] }));
    recordProductEvent(account, "tagging_completed");
    expect(queue().events[0].properties).not.toHaveProperty("installation_id");
  });
  it("uses a valid setup offer automatically only for an unset account", () => {
    handoff(); recordProductEvent(account, "tagging_completed");
    expect(queue().events[0].properties.installation_id).toBe(installationId);
  });
  it("accepts the live Ok acknowledgement without aliasing identities", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ status: "Ok" }) } as Response);
    localStorage.setItem(key, JSON.stringify({ consentVersion: 1, enabled: true, events: [] }));
    handoff(); setAnalyticsSharing(account, true);
    recordProductEvent(account, "tagging_completed");
    await flushProductEvents(account);
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(body.batch[0].distinct_id).toBe(`tagify-installation-${JSON.parse(localStorage.getItem(usageInstallationKey)!).id}`);
    expect(body.batch[0].properties).toMatchObject({ $process_person_profile: false, $geoip_disable: true, $ip: null });
    expect(JSON.stringify(body)).not.toMatch(/private-spotify-name|installation_id|\$create_alias|\$identify/);
    expect(queue().events).toEqual([]);
  });
  it("preserves legacy linking scope and expires a link without affecting analytics", () => {
    vi.useFakeTimers(); handoff();
    localStorage.setItem(key, JSON.stringify({ consentVersion: 1, enabled: true, events: [] }));
    setAnalyticsSharing(account, true);
    recordProductEvent(account, "tagging_completed");
    expect(queue().events[0].properties).not.toHaveProperty("installation_id");
    setAnalyticsSharing(account, false); setAnalyticsSharing(account, true, true);
    recordProductEvent(account, "rating_completed");
    expect(queue().events[0].properties.installation_id).toBe(installationId);
    vi.setSystemTime(Date.now() + 2 * 3600000);
    expect(canLinkInstallation()).toBe(false);
    recordProductEvent(account, "tagging_completed");
    expect(queue().events[1].properties).not.toHaveProperty("installation_id");
    expect(isAnalyticsSharing(account)).toBe(true);
  });
  it("rejects absent, corrupt, expired and unbounded historical offers", () => {
    expect(canLinkInstallation()).toBe(false);
    (window as any).__tagifyInstallerAnalyticsV1 = "corrupt"; expect(canLinkInstallation()).toBe(false);
    handoff(new Date(Date.now() - 1).toISOString()); expect(canLinkInstallation()).toBe(false);
    handoff(new Date(Date.now() + 8 * 86400000).toISOString()); expect(canLinkInstallation()).toBe(false);
    setAnalyticsSharing(account, true, true); recordProductEvent(account, "rating_completed");
    expect(queue().events[0].properties).not.toHaveProperty("installation_id");
  });
  it("never transfers link permission to another account and requires fresh permission after opt-out", () => {
    handoff(); setAnalyticsSharing(account, true, true);
    const other = "1".repeat(64);
    localStorage.setItem("tagify:product-analytics:v1:" + other, JSON.stringify({ consentVersion: 1, enabled: true, events: [] }));
    setAnalyticsSharing(other, true); recordProductEvent(other, "rating_completed");
    expect(JSON.parse(localStorage.getItem("tagify:product-analytics:v1:" + other)!).events[0].properties).not.toHaveProperty("installation_id");
    setAnalyticsSharing(account, false);
    (window as any).__tagifyInstallerAnalyticsV1.installationId = "eccdcfce-4e1d-4abf-94b8-c77d03613f26";
    setAnalyticsSharing(account, true); recordProductEvent(account, "rating_completed");
    expect(queue().events[0].properties).not.toHaveProperty("installation_id");
    setAnalyticsSharing(account, false); setAnalyticsSharing(account, true, true); recordProductEvent(account, "rating_completed");
    expect(queue().events[0].properties.installation_id).toBe("eccdcfce-4e1d-4abf-94b8-c77d03613f26");
  });
  it("does not automatically link a legacy offer that promised another permission step", () => {
    handoff(); (window as any).__tagifyInstallerAnalyticsV1.schemaVersion = 1;
    recordProductEvent(account, "tagging_completed");
    expect(queue().events[0].properties).not.toHaveProperty("installation_id");
  });
  it("retries the same UUID and timestamp, preserving edits added in flight", async () => {
    setAnalyticsSharing(account, true); recordProductEvent(account, "tagging_completed");
    const original = queue().events[0];
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 503 } as Response);
    expect(await flushProductEvents(account)).toBe(false);
    expect(queue().events[0]).toEqual(original);
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }) as Promise<Response>);
    const pending = flushProductEvents(account);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    recordProductEvent(account, "rating_completed");
    finish({ ok: true, json: async () => ({ status: 1 }) } as Response);
    expect(await pending).toBe(true);
    expect(queue().events.map((event: any) => event.event)).toEqual(["rating_completed"]);
  });
  it("revokes in-flight requests and clears PostHog and aggregate activity queues", async () => {
    setAnalyticsSharing(account, true); recordProductEvent(account, "tagging_completed");
    localStorage.setItem("tagify:usage:activity:" + account, "queued counters");
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise(resolve => { finish = resolve; }) as Promise<Response>);
    const pending = flushProductEvents(account);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    expect(setAnalyticsSharing(account, false)).toBe(true);
    expect(signal?.aborted).toBe(true);
    expect(queue().events).toEqual([]);
    expect(localStorage.getItem("tagify:usage:activity:" + account)).toBeNull();
    finish({ ok: true, json: async () => ({ status: 1 }) } as Response);
    expect(await pending).toBe(false);
    recordProductEvent(account, "rating_completed");
    expect(queue().events).toEqual([]);
  });
  it("keeps accounts separate and refuses to send an old account's queue", async () => {
    setAnalyticsSharing(account, true); recordProductEvent(account, "tagging_completed");
    vi.stubGlobal("crypto", { randomUUID: () => webcrypto.randomUUID(), subtle: { digest: async () => new Uint8Array(32).fill(1).buffer } });
    expect(await flushProductEvents(account)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(isAnalyticsSharing("invalid-account")).toBe(false);
    expect(queue().events).toHaveLength(1);
  });
  it("does not double-count repeated open checks, but records a new active day", () => {
    vi.useFakeTimers(); setAnalyticsSharing(account, true);
    recordProductEvent(account, "tagify_opened"); recordProductEvent(account, "tagify_opened");
    expect(queue().events).toHaveLength(1);
    vi.setSystemTime(Date.now() + 86400000); recordProductEvent(account, "tagify_opened");
    expect(queue().events).toHaveLength(2);
  });
  it("bounds offline queues and drops events older than seven days", () => {
    vi.useFakeTimers(); setAnalyticsSharing(account, true);
    for (let i = 0; i < 220; i++) recordProductEvent(account, "tagging_completed");
    expect(queue().events).toHaveLength(200);
    vi.setSystemTime(Date.now() + 8 * 86400000); recordProductEvent(account, "rating_completed");
    expect(queue().events).toHaveLength(1);
  });
  it("fails closed on corrupted storage and unsuccessful preference saves", () => {
    localStorage.setItem(key, "broken"); recordProductEvent(account, "tagging_completed");
    expect(isAnalyticsSharing(account)).toBe(false);
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(setAnalyticsSharing(account, true)).toBe(false);
    expect(isAnalyticsSharing(account)).toBe(false);
  });
  it("honors Retry-After and rejects quota-limited or malformed acknowledgements", async () => {
    setAnalyticsSharing(account, true); recordProductEvent(account, "tagging_completed");
    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ status: 1, quota_limited: ["events"] }) } as Response);
    expect(await flushProductEvents(account)).toBe(false);
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 429, headers: { get: () => "3600" } } as unknown as Response);
    expect(await flushProductEvents(account)).toBe(false);
    expect(await flushProductEvents(account)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(queue().events).toHaveLength(1);
  });
  it("sends the fixed update-banner details and nothing else", async () => {
    recordProductEvent(account, "update_download_clicked", { method: "release_page" });
    expect(queue().events[0].properties).toMatchObject({ method: "release_page" });
    expect(await flushProductEvents(account)).toBe(true);
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    expect(Object.keys(body.batch[0].properties).sort()).toEqual(["$geoip_disable", "$ip", "$process_person_profile", "app_version", "method"]);
  });
  it("sends the fixed connection details and nothing else", async () => {
    recordProductEvent(account, "tagify_opened", { sync_state: "not_connected" });
    recordProductEvent(account, "community_connect_completed", { entry: "prompt", relationship: "first_link" });
    expect(await flushProductEvents(account)).toBe(true);
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    const details = body.batch.map(({ event, properties: { app_version: _version, $geoip_disable: _geo, $ip: _ip, $process_person_profile: _person, ...rest } }: any) => [event, rest]);
    expect(details).toEqual([
      ["tagify_opened", { sync_state: "not_connected" }],
      ["community_connect_completed", { entry: "prompt", relationship: "first_link" }],
    ]);
  });
  it("records presence once per day across restarts, with Spotify's release number only", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Spicetify", { Platform: { version: "1.2.74.477.g8bc3e1a9", UserAPI: { getUser: async () => ({ username: "private-spotify-name" }) } } });
    recordProductEvent(account, "tagify_present", { saved_songs: "100-999" });
    (window as any).__tagifyProductAnalyticsV1.openedDays.clear();
    recordProductEvent(account, "tagify_present", { saved_songs: "100-999" });
    expect(queue().events).toHaveLength(1);
    expect(presenceRecordedToday(account)).toBe(true);
    expect(queue().events[0].properties).toMatchObject({ spotify_version: "1.2.74.477", saved_songs: "100-999" });
    vi.setSystemTime(Date.now() + 86400000);
    expect(presenceRecordedToday(account)).toBe(false);
    recordProductEvent(account, "tagify_present");
    expect(queue().events).toHaveLength(2);
  });
  it("sends the Spotify version only with presence, and edit surfaces from the fixed list", async () => {
    vi.stubGlobal("Spicetify", { Platform: { version: "1.2.74.477", UserAPI: { getUser: async () => ({ username: "private-spotify-name" }) } } });
    recordProductEvent(account, "tagify_opened", { sync_state: "connected", saved_songs: "0" });
    recordProductEvent(account, "rating_completed", { edit_surface: "spotify_views" });
    recordProductEvent(account, "tagging_completed", { edit_surface: "keyboard" });
    expect(await flushProductEvents(account)).toBe(true);
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0][1]!.body as string);
    const details = body.batch.map(({ event, properties: { app_version: _version, $geoip_disable: _geo, $ip: _ip, $process_person_profile: _person, ...rest } }: any) => [event, rest]);
    expect(details).toEqual([
      ["tagify_opened", { sync_state: "connected", saved_songs: "0" }],
      ["rating_completed", { edit_surface: "spotify_views" }],
      ["tagging_completed", { edit_surface: "keyboard" }],
    ]);
  });
  it("discards a stored Spotify version that was altered or moved to another event", () => {
    recordProductEvent(account, "tagify_present");
    const stored = queue();
    stored.events[0].properties.spotify_version = "1.2.74 private";
    stored.events.push({ ...stored.events[0], uuid: webcrypto.randomUUID(), event: "tagify_opened", properties: { ...stored.events[0].properties, spotify_version: "1.2.74.477" } });
    localStorage.setItem(key, JSON.stringify(stored));
    recordProductEvent(account, "settings_opened");
    expect(queue().events.map((event: any) => event.event)).toEqual(["settings_opened"]);
  });
  it("buckets library size and keeps only Spotify's release number", () => {
    expect([0, 1, 9, 10, 99, 100, 999, 1000, 25000].map(savedSongsBucket)).toEqual(["0", "1-9", "1-9", "10-99", "10-99", "100-999", "100-999", "1000+", "1000+"]);
    expect([0, 999, 1000, 2499, 2500, 4999, 5000, 9999, 10000, 250000].map(taggedSongsBucket)).toEqual(["0", "100-999", "1000-2499", "1000-2499", "2500-4999", "2500-4999", "5000-9999", "5000-9999", "10000+", "10000+"]);
    expect(taggedSongsBucket(-1)).toBeUndefined();
    expect(savedSongsBucket(-1)).toBeUndefined();
    expect(savedSongsBucket(Number.NaN)).toBeUndefined();
    expect(spotifyReleaseVersion("1.2.74.477.g8bc3e1a9")).toBe("1.2.74.477");
    expect(spotifyReleaseVersion("1.2.74")).toBe("1.2.74");
    expect(spotifyReleaseVersion("unknown")).toBeUndefined();
    expect(spotifyReleaseVersion(undefined)).toBeUndefined();
  });
  it("sends songs per tagging edit exactly up to 5, then as ranges", () => {
    expect([1, 2, 5, 6, 9, 10, 24, 25, 49, 50, 99, 100, 5000].map(songsBucket)).toEqual(["1", "2", "5", "6-9", "6-9", "10-24", "10-24", "25-49", "25-49", "50-99", "50-99", "100+", "100+"]);
    expect([0, -1, 1.5, Number.NaN].map(songsBucket)).toEqual([undefined, undefined, undefined, undefined]);
    recordProductEvent(account, "tagging_completed", { edit_surface: "tagify_page", songs: "10-24" });
    expect(queue().events[0].properties).toMatchObject({ edit_surface: "tagify_page", songs: "10-24" });
  });
  it.each([
    ["an edit surface outside the fixed list", "tagging_completed", { edit_surface: "context_menu" }],
    ["a library size outside the fixed list", "tagify_opened", { saved_songs: "1234" }],
    ["an exact song count above 5", "tagging_completed", { songs: "12" }],
    ["a song count on a rating", "rating_completed", { songs: "1" }],
    ["an edit surface on presence", "tagify_present", { edit_surface: "keyboard" }],
    ["an unknown detail", "update_banner_shown", { update_kind: "minor", latest_version: "3.3.0" }],
    ["a sync state outside the fixed list", "tagify_opened", { sync_state: "paused" }],
    ["a connection detail on another event", "community_connect_started", { relationship: "reconnect" }],
    ["a value outside the fixed list", "update_banner_shown", { update_kind: "3.3.0" }],
    ["a detail that belongs to another event", "tagify_opened", { method: "direct" }],
  ])("drops an event with %s", (_label, event, details) => {
    recordProductEvent(account, event as any, details as any);
    expect(queue().events ?? []).toEqual([]);
  });
  it("discards stored events whose details were altered", () => {
    recordProductEvent(account, "update_banner_shown", { update_kind: "patch" });
    const stored = queue();
    stored.events[0].properties.update_kind = "https://example.com/private";
    localStorage.setItem(key, JSON.stringify(stored));
    recordProductEvent(account, "update_banner_dismissed");
    expect(queue().events.map((event: any) => event.event)).toEqual(["update_banner_dismissed"]);
  });
  it("accepts every taste and starter pack Community offers, and nothing else", () => {
    const packs = [...TASTE_PACKS, ...STARTER_PACKS];
    for (const pack of packs) recordProductEvent(account, "taste_pack_added", { taste_pack: pack.key as any, surface: "tag_manager" });
    recordProductEvent(account, "taste_pack_added", { taste_pack: "my-private-tag" as any, surface: "tag_manager" });
    recordProductEvent(account, "taste_pack_added", { taste_pack: "metal", surface: "workspace" as any });
    expect(queue().events.map((event: any) => event.properties.taste_pack)).toEqual(packs.map(pack => pack.key));
  });
  it("keeps the tagged-tracks Community details and drops values outside them", () => {
    recordProductEvent(account, "track_list_others_opened");
    recordProductEvent(account, "track_list_members_tag_added", { members_add: "all", new_to_library: "yes" });
    recordProductEvent(account, "track_list_community_link_opened", { target: "member" });
    recordProductEvent(account, "track_list_sort_changed", { sort: "community_people", after_highlight: "no" });
    recordProductEvent(account, "track_list_community_link_opened", { target: "https://tagify.fm/@ana" as any });
    recordProductEvent(account, "track_list_others_opened", { target: "song" });
    expect(queue().events.map((event: any) => ({ event: event.event, ...Object.fromEntries(Object.entries(event.properties).filter(([key]) => ["members_add", "new_to_library", "target", "sort", "after_highlight"].includes(key))) }))).toEqual([
      { event: "track_list_others_opened" },
      { event: "track_list_members_tag_added", members_add: "all", new_to_library: "yes" },
      { event: "track_list_community_link_opened", target: "member" },
      { event: "track_list_sort_changed", sort: "community_people", after_highlight: "no" },
    ]);
  });
  it("keeps sharing and taste pack surfaces apart", () => {
    recordProductEvent(account, "community_share_opened", { surface: "first_run" });
    recordProductEvent(account, "community_share_opened", { surface: "workspace" });
    expect(queue().events.map((event: any) => event.properties.surface)).toEqual(["workspace"]);
  });
  it("accepts rating sharing questions only from their own surfaces, with a yes or no answer", () => {
    recordProductEvent(account, "community_rating_sharing_asked", { surface: "desktop_question" });
    recordProductEvent(account, "community_rating_sharing_answered", { answer: "yes", surface: "notice" });
    recordProductEvent(account, "community_rating_sharing_answered", { answer: "no", surface: "desktop_publish" });
    recordProductEvent(account, "community_rating_sharing_asked", { surface: "workspace" });
    recordProductEvent(account, "community_rating_sharing_asked", { answer: "yes", surface: "notice" });
    recordProductEvent(account, "community_rating_sharing_answered", { answer: "maybe" as any, surface: "notice" });
    recordProductEvent(account, "community_share_opened", { surface: "notice" });
    expect(queue().events.map((event: any) => [event.event, event.properties.answer, event.properties.surface])).toEqual([
      ["community_rating_sharing_asked", undefined, "desktop_question"],
      ["community_rating_sharing_answered", "yes", "notice"],
      ["community_rating_sharing_answered", "no", "desktop_publish"],
    ]);
  });
  it("accepts every track list sort on tag_filter_used, and nothing else", () => {
    const sorts = Object.values(SORT_OPTIONS).map(sortDetail);
    expect(sorts).not.toContain(undefined);
    for (const sort of sorts) recordProductEvent(account, "tag_filter_used", { sort });
    recordProductEvent(account, "tag_filter_used", { sort: "title" as any });
    recordProductEvent(account, "tag_filter_used", { songs: "1" });
    recordProductEvent(account, "track_list_sort_changed", { sort: "rating", after_highlight: "no" });
    expect(queue().events.map((event: any) => event.properties.sort)).toEqual(sorts);
  });
  it("sends feature-use events with only their fixed details", () => {
    for (const event of ["smart_playlist_created", "smart_playlist_refreshed", "note_saved", "suggested_tag_used", "auto_tags_applied", "album_apply_to_tracks"] as const) recordProductEvent(account, event);
    recordProductEvent(account, "bulk_tag_applied", { songs: "25-49" });
    recordProductEvent(account, "energy_set", { edit_surface: "spotify_views" });
    recordProductEvent(account, "note_saved", { songs: "1" });
    recordProductEvent(account, "bulk_tag_applied", { songs: "37" as any });
    recordProductEvent(account, "energy_set", { sort: "energy" } as any);
    const { events } = queue();
    expect(events.map((event: any) => event.event)).toEqual(["smart_playlist_created", "smart_playlist_refreshed", "note_saved", "suggested_tag_used", "auto_tags_applied", "album_apply_to_tracks", "bulk_tag_applied", "energy_set"]);
    expect(events.slice(-2).map((event: any) => ({ songs: event.properties.songs, edit_surface: event.properties.edit_surface }))).toEqual([{ songs: "25-49", edit_surface: undefined }, { songs: undefined, edit_surface: "spotify_views" }]);
  });
  it("records one taste_pack_added per pack with the surface it was added from", async () => {
    recordTastePacksAdded(["metal", "jazz-soul", "metal"], "tag_manager");
    await vi.waitFor(() => expect(queue().events ?? []).toHaveLength(2));
    expect(queue().events.map((event: any) => detailsOf(event.properties))).toEqual([
      { taste_pack: "metal", surface: "tag_manager" },
      { taste_pack: "jazz-soul", surface: "tag_manager" },
    ]);
  });
  describe("who an event belongs to", () => {
    const sentBody = (call = 0) => JSON.stringify(JSON.parse(String(vi.mocked(fetch).mock.calls[call][1]?.body)));
    const installationOf = () => JSON.parse(localStorage.getItem(usageInstallationKey)!).id as string;
    it("sends events under the computer's random installation ID, never the Spotify account digest", async () => {
      recordProductEvent(account, "tagify_opened");
      expect(await flushProductEvents(account)).toBe(true);
      const body = JSON.parse(sentBody());
      expect(body.batch[0].distinct_id).toBe(`tagify-installation-${installationOf()}`);
      expect(sentBody()).not.toContain(account);
      expect(body.batch[0].properties).not.toHaveProperty("continued_install");
    });
    it("uses the same ID as usage reports and keeps it across restarts", () => {
      localStorage.setItem(usageInstallationKey, JSON.stringify({ id: "5b2d1f0e-8c3a-4e6b-9f10-2a3b4c5d6e7f", continued: false }));
      recordProductEvent(account, "tagify_opened");
      recordProductEvent(account, "settings_opened");
      expect(queue().events.map((event: any) => event.distinct_id)).toEqual(Array(2).fill("tagify-installation-5b2d1f0e-8c3a-4e6b-9f10-2a3b4c5d6e7f"));
    });
    it("sends events queued before the switch under the installation ID, and marks the upgraded computer's opens", async () => {
      const legacy = { uuid: webcrypto.randomUUID(), event: "tagging_completed", timestamp: new Date().toISOString(), distinct_id: "tagify-account-" + account,
        properties: { app_version: "3.4.2", $process_person_profile: false, $geoip_disable: true, $ip: null } };
      localStorage.setItem(key, JSON.stringify({ schemaVersion: 2, enabled: true, events: [legacy], projectToken: config.token }));
      recordProductEvent(account, "tagify_opened");
      recordProductEvent(account, "tagify_present");
      recordProductEvent(account, "rating_completed");
      expect(queue().events.map((event: any) => [event.event, event.properties.continued_install])).toEqual([
        ["tagging_completed", undefined], ["tagify_opened", true], ["tagify_present", true], ["rating_completed", undefined],
      ]);
      expect(await flushProductEvents(account)).toBe(true);
      expect(sentBody()).not.toContain(account);
      expect(JSON.parse(sentBody()).batch.map((event: any) => event.uuid)).toContain(legacy.uuid);
      expect(new Set(JSON.parse(sentBody()).batch.map((event: any) => event.distinct_id))).toEqual(new Set([`tagify-installation-${installationOf()}`]));
      vi.useFakeTimers(); vi.setSystemTime(Date.now() + 86400000);
      recordProductEvent(account, "tagify_opened");
      expect(queue().events.at(-1).properties.continued_install).toBe(true);
    });
    it("never marks a new computer as continued", () => {
      recordProductEvent(account, "tagify_opened");
      vi.useFakeTimers(); vi.setSystemTime(Date.now() + 86400000);
      recordProductEvent(account, "tagify_opened");
      expect(queue().events.map((event: any) => event.properties.continued_install)).toEqual([undefined, undefined]);
    });
    it("drops stored events with another identity or a moved continued marker", () => {
      localStorage.setItem(key, JSON.stringify({ schemaVersion: 2, enabled: true, events: [] }));
      recordProductEvent(account, "tagify_opened");
      const stored = queue();
      const base = stored.events[0];
      stored.events.push({ ...base, uuid: webcrypto.randomUUID(), distinct_id: "tagify-account-" + "1".repeat(64) });
      stored.events.push({ ...base, uuid: webcrypto.randomUUID(), event: "settings_opened" });
      stored.events.push({ ...base, uuid: webcrypto.randomUUID(), properties: { ...base.properties, continued_install: "yes" } });
      localStorage.setItem(key, JSON.stringify(stored));
      recordProductEvent(account, "tagging_completed");
      expect(queue().events.map((event: any) => event.event)).toEqual(["tagify_opened", "tagging_completed"]);
    });
    it("keeps another Spotify account's events on its own installation ID", () => {
      const other = "1".repeat(64);
      recordProductEvent(account, "tagging_completed"); recordProductEvent(other, "tagging_completed");
      const otherQueue = JSON.parse(localStorage.getItem("tagify:product-analytics:v1:" + other)!);
      expect(otherQueue.events[0].distinct_id).not.toBe(queue().events[0].distinct_id);
      expect(otherQueue.events[0].distinct_id).toMatch(/^tagify-installation-[0-9a-f-]{36}$/);
    });
    it("records nothing when the installation ID can't be stored", () => {
      vi.mocked(localStorage.setItem).mockImplementationOnce(() => { throw new Error("disk full"); });
      recordProductEvent(account, "tagging_completed");
      expect(localStorage.getItem(key)).toBeNull();
    });
  });
});
const detailsOf = ({ taste_pack, surface }: Record<string, unknown>) => ({ taste_pack, surface });
