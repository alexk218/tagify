import { PRIVATE_SYNC_PROTOCOL_VERSION } from "@tagify/sync-contracts";
import { isOnboardingPreviewActive } from "@/features/onboarding/preview/onboardingPreview";
import packageJson from "@/package";
import {
  getDesktopSyncConfiguration,
  sessionNeedsRefresh,
  setDesktopSyncConfiguration,
  type DesktopSyncConfiguration,
} from "./SyncLocalState";
import { backoffDelayMs, retryAfterSeconds, type BackoffPolicy } from "./SyncRetryAfter";
import { SYNC_STATUS_EVENT, type SyncStatusDetail } from "@/constants/windowEvents";

const COMMUNITY_ORIGIN = "https://community.tagify.fm";
/** Per device: which proof Community holds, and when a failed enrollment may be tried again. */
export const RECOVERY_ENROLLMENT_PREFIX = "tagify:sync:recovery-enrollment-v3:";
const INSTALL_RECOVERY_SECRET_PATTERN = /^tgfy_install_[A-Za-z0-9_-]{43}$/;
const SYNC_CLIENT_GENERATION = "event-driven-v1";
/**
 * Set when Community could not answer a reconnection: until then no start
 * asks again. A 503 or 429 names the wait in Retry-After; other failures
 * double it from a minute up to an hour.
 */
export const RECOVERY_RETRY_KEY = "tagify:sync:recovery-retry";
export const RECOVERY_BACKOFF: BackoffPolicy = { baseMs: 60_000, maxMs: 60 * 60_000, maxRetryAfterMs: 6 * 60 * 60_000 };
/** Enrollment matters only if this device later loses its link, so failed attempts wait longer. */
export const ENROLLMENT_BACKOFF: BackoffPolicy = { baseMs: 60 * 60_000, maxMs: 24 * 60 * 60_000, maxRetryAfterMs: 24 * 60 * 60_000 };

declare global {
  interface Window {
    __tagifyInstallRecoveryKey?: string;
    __tagifyInstallRecoveryPromise?: Promise<DesktopSyncConfiguration | null>;
    /** Community said this installation has nothing to recover; set for the rest of this Spotify session. */
    __tagifyInstallRecoveryRejected?: boolean;
    /** Enrollments in progress, by device, shared by Tagify's page and background bundles. */
    __tagifyRecoveryEnrollments?: Map<string, Promise<boolean>>;
  }
}

interface RetryRecord { until: number; failures: number }

interface EnrollmentRecord {
  /** Fingerprint of the installer proof Community holds for this device. */
  installation?: string;
  /** After `failures` failed attempts in a row, no automatic enrollment before this time. */
  retryAt?: number;
  failures?: number;
}

export function getInstallRecoverySecret(): string | null {
  const value = window.__tagifyInstallRecoveryKey;
  return typeof value === "string" && INSTALL_RECOVERY_SECRET_PATTERN.test(value)
    ? value
    : null;
}

function readRetry(): RetryRecord | null {
  try {
    const value = JSON.parse(localStorage.getItem(RECOVERY_RETRY_KEY) || "null") as Partial<RetryRecord> | null;
    if (!value || !Number.isFinite(value.until) || !Number.isSafeInteger(value.failures)) return null;
    return { until: Number(value.until), failures: Math.max(0, Number(value.failures)) };
  } catch {
    return null;
  }
}

/** Whether an earlier answer still says to wait. A clock moved backwards can't extend the wait. */
function recoveryRetryPending(now = Date.now()): boolean {
  const retry = readRetry();
  return Boolean(retry) && retry!.until > now && retry!.until - now <= RECOVERY_BACKOFF.maxRetryAfterMs;
}

function noteRecoveryFailure(retryAfter: number | null): void {
  const failures = (readRetry()?.failures ?? 0) + 1;
  try {
    localStorage.setItem(RECOVERY_RETRY_KEY, JSON.stringify({ until: Date.now() + backoffDelayMs(failures, retryAfter, RECOVERY_BACKOFF), failures }));
  } catch {
    // This Spotify session still stops asking: the next request needs a new start.
  }
}

function clearRecoveryRetry(): void {
  try {
    localStorage.removeItem(RECOVERY_RETRY_KEY);
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/**
 * Restores only the device session. Library data remains in its account-scoped
 * IndexedDB database or is recovered through the normal confirmed cloud flow.
 */
export function restoreDesktopSyncConfiguration(): Promise<DesktopSyncConfiguration | null> {
  // A brand-new user in the onboarding preview has no Community connection to restore.
  if (isOnboardingPreviewActive()) return Promise.resolve(null);
  const existing = window.__tagifyInstallRecoveryPromise;
  if (existing) return existing;

  const pending = restoreOrEnroll().finally(() => {
    delete window.__tagifyInstallRecoveryPromise;
  });
  window.__tagifyInstallRecoveryPromise = pending;
  return pending;
}

/** Resolves once any automatic reconnection started at launch has finished, whatever its outcome. */
export function startupRecoverySettled(): Promise<void> {
  const pending = window.__tagifyInstallRecoveryPromise;
  return pending ? pending.then(() => undefined, () => undefined) : Promise.resolve();
}

/**
 * Saves this installation's recovery proof, the one the official installer
 * keeps outside Spotify, with Community. It is sent only when Community doesn't
 * hold it for this device yet (a new device or proof), and a failed attempt
 * waits as Community asked or backs off. Nothing from the Spotify account
 * (its session, name or a digest of either) is ever sent: a computer without
 * the installer's proof reconnects by linking again from Cloud Sync.
 */
export function enrollDesktopRecovery(
  configuration: DesktopSyncConfiguration,
  request: typeof fetch = fetch,
): Promise<boolean> {
  const enrollments = (window.__tagifyRecoveryEnrollments ??= new Map());
  const existing = enrollments.get(configuration.deviceId);
  if (existing) return existing;
  const pending = enroll(configuration, request).finally(() => {
    enrollments.delete(configuration.deviceId);
  });
  enrollments.set(configuration.deviceId, pending);
  return pending;
}

async function enroll(configuration: DesktopSyncConfiguration, request: typeof fetch): Promise<boolean> {
  const recoverySecret = getInstallRecoverySecret();
  // A manual installation has no proof to save; it reconnects from Cloud Sync.
  if (!recoverySecret) return true;
  const installation = await fingerprint(`installation:${recoverySecret}`);
  const key = `${RECOVERY_ENROLLMENT_PREFIX}${configuration.deviceId}`;
  const record = readEnrollment(key) ?? {};
  if (record.installation === installation) return true;
  const now = Date.now();
  if (record.retryAt && record.retryAt > now && record.retryAt - now <= ENROLLMENT_BACKOFF.maxRetryAfterMs) return false;

  // Startup may still hold yesterday's Community token. Sync refreshes it and
  // enrolls again; enrolling with the stale token only creates a misleading 401.
  const storedConfiguration = getDesktopSyncConfiguration();
  const activeConfiguration = storedConfiguration?.deviceId === configuration.deviceId
    ? storedConfiguration
    : configuration;
  if (sessionNeedsRefresh(activeConfiguration)) return false;

  let response: Response;
  try {
    response = await request(
      `${configuration.apiBaseUrl}/api/v2/device-recovery/enroll`,
      {
        method: "POST",
        headers: {
          ...syncRecoveryHeaders(activeConfiguration.accessToken),
          "content-type": "application/json",
        },
        body: JSON.stringify({ deviceId: configuration.deviceId, recoverySecret }),
      },
    );
  } catch {
    writeEnrollment(key, failedEnrollment(record, null));
    return false;
  }
  if (!response.ok) {
    writeEnrollment(key, failedEnrollment(record, retryAfterSeconds(response.headers.get("retry-after"))));
    return false;
  }
  const body = (await response.json().catch(() => null)) as { methods?: { installation?: unknown } } | null;
  if (body?.methods?.installation !== true) {
    writeEnrollment(key, failedEnrollment(record, null));
    return false;
  }
  writeEnrollment(key, { installation });
  return true;
}

function failedEnrollment(record: EnrollmentRecord, retryAfter: number | null): EnrollmentRecord {
  const failures = (record.failures ?? 0) + 1;
  return {
    ...(record.installation ? { installation: record.installation } : {}),
    failures,
    retryAt: Date.now() + backoffDelayMs(failures, retryAfter, ENROLLMENT_BACKOFF),
  };
}

function readEnrollment(key: string): EnrollmentRecord | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null") as EnrollmentRecord | null;
    if (!value || typeof value !== "object") return null;
    return {
      ...(typeof value.installation === "string" ? { installation: value.installation } : {}),
      ...(Number.isFinite(value.retryAt) ? { retryAt: Number(value.retryAt) } : {}),
      ...(Number.isSafeInteger(value.failures) ? { failures: Number(value.failures) } : {}),
    };
  } catch {
    return null;
  }
}

function writeEnrollment(key: string, record: EnrollmentRecord): void {
  try {
    localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Enrollment still worked; without the record a later start sends it again.
  }
}

/** A short digest, so the saved record can tell proofs apart without holding them. */
async function fingerprint(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`tagify-recovery-enrollment-v1:${value}`));
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Reconnects a computer whose Community session was lost (a Spotify update
 * can wipe Tagify's storage) with the installer's recovery proof. Without
 * that proof nothing is asked: the member links again from Cloud Sync, by
 * their own click.
 */
async function restoreOrEnroll(): Promise<DesktopSyncConfiguration | null> {
  const configuration = getDesktopSyncConfiguration();
  if (configuration) {
    // Existing users can start immediately while their installer proof is
    // enrolled in the background.
    void enrollDesktopRecovery(configuration);
    return configuration;
  }

  const recoverySecret = getInstallRecoverySecret();
  if (!recoverySecret || !navigator.onLine) return null;
  // Each Spotify start asks at most once: Community already answered that the
  // proof recovers nothing, or asked to wait (Retry-After), or failed and is
  // backed off. Opening Tagify again, or any timer, never repeats it.
  if (window.__tagifyInstallRecoveryRejected || recoveryRetryPending()) return null;

  try {
    const response = await fetch(`${COMMUNITY_ORIGIN}/api/v2/device-recovery/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        recoverySecret,
        name: deviceName(),
        platform: navigator.platform || "Spotify desktop",
      }),
    });
    if (!response.ok) {
      // Only an explicit rejection means no approved device holds this proof.
      // Outages, rate limits and malformed requests wait as Community asked, or back off.
      const body = response.status === 401
        ? (await response.json().catch(() => null)) as { error?: { code?: unknown } } | null
        : null;
      if (body?.error?.code === "invalid_grant") {
        clearRecoveryRetry();
        window.__tagifyInstallRecoveryRejected = true;
      } else {
        noteRecoveryFailure(retryAfterSeconds(response.headers.get("retry-after")));
      }
      return null;
    }
    const body = (await response.json()) as Record<string, unknown>;
    const next = configurationFromRecovery(body);
    if (!next) {
      noteRecoveryFailure(null);
      return null;
    }

    clearRecoveryRetry();
    setDesktopSyncConfiguration(next);
    await enrollDesktopRecovery(next);
    window.dispatchEvent(
      new CustomEvent<SyncStatusDetail>(SYNC_STATUS_EVENT, { detail: { status: "idle" } }),
    );
    return next;
  } catch {
    noteRecoveryFailure(null);
    return null;
  }
}

function configurationFromRecovery(
  body: Record<string, unknown>,
): DesktopSyncConfiguration | null {
  const required = [
    "libraryId",
    "deviceId",
    "supabaseUrl",
    "supabasePublishableKey",
    "accessToken",
    "refreshToken",
  ] as const;
  if (required.some((key) => typeof body[key] !== "string" || !body[key])) {
    return null;
  }
  if (typeof body.expiresAt !== "number" || !Number.isFinite(body.expiresAt)) {
    return null;
  }
  const accountId = decodeJwtSubject(body.accessToken as string);
  if (!accountId) return null;

  return {
    accountId,
    libraryId: body.libraryId as string,
    deviceId: body.deviceId as string,
    apiBaseUrl: COMMUNITY_ORIGIN,
    supabaseUrl: body.supabaseUrl as string,
    supabasePublishableKey: body.supabasePublishableKey as string,
    accessToken: body.accessToken as string,
    refreshToken: body.refreshToken as string,
    expiresAt: body.expiresAt,
  };
}

function decodeJwtSubject(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const normalized = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const claims = JSON.parse(atob(normalized)) as { sub?: unknown };
    return typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}

function syncRecoveryHeaders(accessToken: string): Record<string, string> {
  return {
    authorization: `Bearer ${accessToken}`,
    "x-tagify-client-version": packageJson.version,
    "x-tagify-sync-protocol": String(PRIVATE_SYNC_PROTOCOL_VERSION),
    "x-tagify-sync-generation": SYNC_CLIENT_GENERATION,
  };
}

function deviceName(): string {
  return `Tagify on ${
    navigator.userAgent.includes("Mac")
      ? "Mac"
      : navigator.userAgent.includes("Windows")
        ? "Windows"
        : "desktop"
  }`;
}
