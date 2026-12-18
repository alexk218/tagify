import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ENROLLMENT_BACKOFF,
  enrollDesktopRecovery,
  RECOVERY_ENROLLMENT_PREFIX,
  RECOVERY_RETRY_KEY,
  restoreDesktopSyncConfiguration,
} from "../SyncInstallRecovery";
import {
  getDesktopSyncConfiguration,
  getTagifyDatabaseName,
  setDesktopSyncConfiguration,
  type DesktopSyncConfiguration,
} from "../SyncLocalState";

const recoverySecret = `tgfy_install_${"a".repeat(43)}`;
const spotifyAccessToken = "spotify-access-token-for-current-user";
const spotifyUsername = "invented-spotify-user";
const recoveryAccessToken = `header.${btoa(JSON.stringify({ sub: "account-a" })).replace(/=+$/, "")}.signature`;
const configuration: DesktopSyncConfiguration = {
  accountId: "account-a",
  libraryId: "library-a",
  deviceId: "device-a",
  apiBaseUrl: "https://community.tagify.fm",
  supabaseUrl: "https://example.supabase.co",
  supabasePublishableKey: "publishable-key",
  accessToken: recoveryAccessToken,
  refreshToken: "refresh-token",
  expiresAt: 1_800_000_000,
};
const TOKEN_URL = "https://community.tagify.fm/api/v2/device-recovery/token";

/** What a later Spotify start sees: a new page with the same local storage. */
function newSpotifyStart() {
  delete window.__tagifyInstallRecoveryRejected;
  delete window.__tagifyInstallRecoveryPromise;
  delete window.__tagifyRecoveryEnrollments;
}

function sentBody(request: { mock: { calls: unknown[][] } }, call = 0) {
  return JSON.parse(String((request.mock.calls[call][1] as RequestInit).body));
}

/** Everything sent to Community, headers and bodies, as one string. */
function everythingSent(request: { mock: { calls: unknown[][] } }): string {
  return request.mock.calls.map(([url, init]) => JSON.stringify({ url, init })).join("\n");
}

describe("Spotify update Community recovery", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    newSpotifyStart();
    window.__tagifyInstallRecoveryKey = recoverySecret;
    // A signed-in Spotify session is available; recovery must never use it.
    Spicetify.Platform.username = spotifyUsername;
    vi.spyOn(Spicetify.Platform.AuthorizationAPI, "getState").mockReturnValue({
      token: { accessToken: spotifyAccessToken },
    } as ReturnType<typeof Spicetify.Platform.AuthorizationAPI.getState>);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("restores the approved account with the installer proof alone, before opening its local database", async () => {
    expect(getDesktopSyncConfiguration()).toBeNull();
    expect(getTagifyDatabaseName()).toBe("tagify-db");
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ status: "recovered", ...configuration }))
      .mockResolvedValueOnce(Response.json({ enrolled: true, methods: { installation: true, spotify: false } }));

    await expect(restoreDesktopSyncConfiguration()).resolves.toEqual(configuration);

    expect(getDesktopSyncConfiguration()).toEqual(configuration);
    expect(getTagifyDatabaseName()).toBe("tagify-db:account-a");
    expect(request).toHaveBeenCalledWith(TOKEN_URL, expect.objectContaining({ method: "POST" }));
    expect(Object.keys(sentBody(request)).sort()).toEqual(["name", "platform", "recoverySecret"]);
  });

  it("never sends Spotify's session, account name or a digest of either to Community", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ status: "recovered", ...configuration }))
      .mockResolvedValue(Response.json({ enrolled: true, methods: { installation: true, spotify: false } }));

    await restoreDesktopSyncConfiguration();
    // A new installer proof and a newly linked device enroll again.
    window.__tagifyInstallRecoveryKey = `tgfy_install_${"b".repeat(43)}`;
    await enrollDesktopRecovery(configuration);
    await enrollDesktopRecovery({ ...configuration, deviceId: "device-b" });

    expect(request).toHaveBeenCalledTimes(4);
    const sent = everythingSent(request);
    expect(sent).not.toContain(spotifyAccessToken);
    expect(sent).not.toContain(spotifyUsername);
    expect(sent).not.toMatch(/spotify(AccessToken|Account)/i);
    expect(Spicetify.Platform.AuthorizationAPI.getState).not.toHaveBeenCalled();
  });

  it("asks nothing and waits for nothing without an installer proof: linking again from Cloud Sync reconnects", async () => {
    delete window.__tagifyInstallRecoveryKey;
    const request = vi.spyOn(globalThis, "fetch");

    // With the clock stopped, any wait for Spotify's session would never settle.
    vi.useFakeTimers();
    await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(Spicetify.Platform.AuthorizationAPI.getState).not.toHaveBeenCalled();
  });

  it("asks nothing while offline", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const request = vi.spyOn(globalThis, "fetch");

    await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  describe("an installer proof Community doesn't recognize", () => {
    const rejected = () => Response.json({ error: { code: "invalid_grant", details: { approval: "website" } } }, { status: 401 });

    it("leaves the installation disconnected", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => rejected());

      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      expect(getDesktopSyncConfiguration()).toBeNull();
      expect(getTagifyDatabaseName()).toBe("tagify-db");
    });

    it("is checked once per start, and again on the next start", async () => {
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => rejected());

      await restoreDesktopSyncConfiguration();
      // Opening Tagify during the same start asks nothing more.
      await restoreDesktopSyncConfiguration();
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(1);

      newSpotifyStart();
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem(RECOVERY_RETRY_KEY)).toBeNull();
    });
  });

  describe("when Community can't answer a reconnection", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(1_800_000_000_000);
      vi.spyOn(Math, "random").mockReturnValue(0);
    });

    const busy = (status: number, retryAfter?: string) => () => new Response(JSON.stringify({ error: { code: "sync_unavailable" } }), {
      status,
      headers: { "content-type": "application/json", ...(retryAfter ? { "retry-after": retryAfter } : {}) },
    });

    it.each([
      ["503", 503],
      ["429", 429],
    ])("waits out Retry-After after a %s, across starts and openings of Tagify", async (_label, status) => {
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => busy(status, "600")());

      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      vi.setSystemTime(Date.now() + 599_000);
      newSpotifyStart();
      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      expect(request).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 1_000);
      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      expect(request).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["a Community error without a time", () => Response.json({ error: { code: "sync_unavailable" } }, { status: 500 })],
      ["a rejected request", () => Response.json({ error: { code: "invalid_request" } }, { status: 400 })],
      ["a network failure", () => { throw new TypeError("Failed to fetch"); }],
    ])("backs off from a minute, doubling, after %s", async (_label, response) => {
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());

      await restoreDesktopSyncConfiguration();
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 60_000);
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(2);

      // The second failure in a row waits two minutes.
      vi.setSystemTime(Date.now() + 119_000);
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(2);
      vi.setSystemTime(Date.now() + 1_000);
      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(3);
    });

    it("reconnects once Community answers again, and forgets the wait", async () => {
      const request = vi.spyOn(globalThis, "fetch")
        .mockImplementationOnce(async () => busy(503, "60")())
        .mockResolvedValueOnce(Response.json({ status: "recovered", ...configuration }))
        .mockResolvedValue(Response.json({ enrolled: true, methods: { installation: true, spotify: false } }));

      await expect(restoreDesktopSyncConfiguration()).resolves.toBeNull();
      vi.setSystemTime(Date.now() + 60_000);
      await expect(restoreDesktopSyncConfiguration()).resolves.toEqual(configuration);

      expect(request.mock.calls.filter(([url]) => url === TOKEN_URL)).toHaveLength(2);
      expect(localStorage.getItem(RECOVERY_RETRY_KEY)).toBeNull();
    });

    it("never waits longer than six hours, even when a moved clock says so", async () => {
      localStorage.setItem(RECOVERY_RETRY_KEY, JSON.stringify({ until: Date.now() + 7 * 60 * 60_000, failures: 1 }));
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => busy(503, "600")());

      await restoreDesktopSyncConfiguration();
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe("enrollment", () => {
    const saved = (installation = true) => Response.json({ enrolled: true, methods: { installation, spotify: false } });

    beforeEach(() => {
      setDesktopSyncConfiguration(configuration);
      vi.spyOn(Math, "random").mockReturnValue(0);
    });

    it("sends only the device and installer proof, and keeps the proof out of saved state", async () => {
      const request = vi.fn().mockImplementation(async () => saved());

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);

      expect(sentBody(request)).toEqual({ deviceId: configuration.deviceId, recoverySecret });
      expect(JSON.stringify(getDesktopSyncConfiguration())).not.toContain(recoverySecret);
      const record = Object.keys(localStorage)
        .filter((key) => key.startsWith(RECOVERY_ENROLLMENT_PREFIX))
        .map((key) => localStorage.getItem(key))
        .join();
      expect(record).not.toContain(recoverySecret);
      expect(record).not.toContain(spotifyUsername);
    });

    it("sends nothing for an installation without an installer proof", async () => {
      delete window.__tagifyInstallRecoveryKey;
      const request = vi.fn();

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      expect(request).not.toHaveBeenCalled();
    });

    it("starts an existing connection at once and enrolls in the background", async () => {
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => saved());

      await expect(restoreDesktopSyncConfiguration()).resolves.toEqual(configuration);
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      expect(sentBody(request)).toEqual({ deviceId: configuration.deviceId, recoverySecret });
    });

    it("sends nothing once Community holds this device's proof, on every later start and refresh", async () => {
      const request = vi.fn().mockImplementation(async () => saved());

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      for (let start = 0; start < 5; start++) {
        newSpotifyStart();
        await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      }
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("sends a new installer proof, and enrolls a newly linked device", async () => {
      const request = vi.fn().mockImplementation(async () => saved());
      await enrollDesktopRecovery(configuration, request);

      const newSecret = `tgfy_install_${"b".repeat(43)}`;
      window.__tagifyInstallRecoveryKey = newSecret;
      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      expect(sentBody(request, 1)).toEqual({ deviceId: configuration.deviceId, recoverySecret: newSecret });

      const relinked = { ...configuration, deviceId: "device-b" };
      setDesktopSyncConfiguration(relinked);
      await expect(enrollDesktopRecovery(relinked, request)).resolves.toBe(true);
      expect(sentBody(request, 2)).toEqual({ deviceId: "device-b", recoverySecret: newSecret });
    });

    it("keeps the installer proof an earlier version saved, ignoring what it noted about Spotify", async () => {
      const request = vi.fn().mockImplementation(async () => saved());
      await enrollDesktopRecovery(configuration, request);
      const key = `${RECOVERY_ENROLLMENT_PREFIX}${configuration.deviceId}`;
      const { installation } = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(key, JSON.stringify({ installation, spotify: "0123456789abcdef" }));
      newSpotifyStart();

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("waits out Retry-After, then backs off from an hour", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_790_000_000_000);
      const request = vi.fn().mockImplementation(async () => Response.json(
        { error: { code: "sync_unavailable" } },
        { status: 503, headers: { "retry-after": "600" } },
      ));

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(false);
      // Starts and hourly session refreshes during the wait send nothing.
      for (let minute = 10; minute < 60; minute += 10) {
        vi.setSystemTime(Date.now() + 10 * 60_000);
        newSpotifyStart();
        await enrollDesktopRecovery(configuration, request);
      }
      expect(request).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + 10 * 60_000);
      await enrollDesktopRecovery(configuration, request);
      expect(request).toHaveBeenCalledTimes(2);
      // A second failure in a row waits two hours.
      vi.setSystemTime(Date.now() + ENROLLMENT_BACKOFF.baseMs * 2 - 1);
      await enrollDesktopRecovery(configuration, request);
      expect(request).toHaveBeenCalledTimes(2);
      vi.setSystemTime(Date.now() + 1);
      await enrollDesktopRecovery(configuration, request);
      expect(request).toHaveBeenCalledTimes(3);
    });

    it("backs off when Community answers without saving the proof", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(1_790_000_000_000);
      const request = vi.fn()
        .mockImplementationOnce(async () => saved(false))
        .mockImplementation(async () => saved());

      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(false);
      newSpotifyStart();
      await enrollDesktopRecovery(configuration, request);
      expect(request).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + ENROLLMENT_BACKOFF.baseMs);
      await expect(enrollDesktopRecovery(configuration, request)).resolves.toBe(true);
      expect(request).toHaveBeenCalledTimes(2);
    });

    it("waits for normal sync to refresh an expired Community token", async () => {
      const expired = { ...configuration, expiresAt: Math.floor(Date.now() / 1_000) - 1 };
      setDesktopSyncConfiguration(expired);
      const request = vi.fn();

      await expect(enrollDesktopRecovery(expired, request)).resolves.toBe(false);
      expect(request).not.toHaveBeenCalled();
      // Nothing failed, so the enrollment after the refresh goes out at once.
      const refreshed = { ...configuration, accessToken: "refreshed-community-token" };
      setDesktopSyncConfiguration(refreshed);
      request.mockResolvedValue(saved());
      await expect(enrollDesktopRecovery(refreshed, request)).resolves.toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("waits until a session about to expire has been refreshed", async () => {
      const expiring = { ...configuration, expiresAt: Math.floor(Date.now() / 1_000) + 4 * 60 };
      setDesktopSyncConfiguration(expiring);
      const request = vi.fn();

      await expect(enrollDesktopRecovery(expiring, request)).resolves.toBe(false);
      expect(request).not.toHaveBeenCalled();
    });

    it("uses the refreshed token if sync updated the same device during startup", async () => {
      setDesktopSyncConfiguration({ ...configuration, accessToken: "refreshed-community-token" });
      const request = vi.fn().mockResolvedValue(saved());

      await expect(enrollDesktopRecovery({ ...configuration, accessToken: "old-token" }, request)).resolves.toBe(true);

      const [, init] = request.mock.calls[0] as [string, RequestInit];
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer refreshed-community-token");
    });

    it("shares one request between Tagify's page and background", async () => {
      let answer!: (response: Response) => void;
      const request = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));

      const first = enrollDesktopRecovery(configuration, request);
      const second = enrollDesktopRecovery(configuration, request);
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      answer(saved());

      await expect(first).resolves.toBe(true);
      await expect(second).resolves.toBe(true);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });
});
