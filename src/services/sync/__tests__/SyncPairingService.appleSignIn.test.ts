import { afterEach, describe, expect, it, vi } from "vitest";
import { syncPairingService } from "../SyncPairingService";

const start = async (answer: Record<string, unknown>) => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
    deviceCode: "device-code", userCode: "ABCD-EFGH", verificationUri: "https://community.test/device?code=ABCD-EFGH",
    expiresIn: 600, interval: 5, ...answer,
  }));
  return syncPairingService.begin("https://community.test", "Tagify", "macos");
};

describe("whether the website offers Continue with Apple", () => {
  afterEach(() => {
    syncPairingService.cancelPending();
    vi.restoreAllMocks();
  });

  it.each([[true, true], [false, false], [undefined, false]])("reads %s as %s and keeps it with the waiting code", async (answered, offered) => {
    const pending = await start(answered === undefined ? {} : { appleSignIn: answered });
    expect(pending.appleSignIn).toBe(offered);
    expect(syncPairingService.getPending()?.appleSignIn).toBe(offered);
  });
});
