import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReturnNudge } from "../ReturnNudge";
import { useReturnNudge } from "../useReturnNudge";
import { isReturnNudgeDue, RETURN_NUDGE_COPY_APPROVED } from "../returnNudgeRules";
import { getUsageAccountDigest } from "@/features/discovery-survey/services/tagifyUsage";

vi.mock("@/features/discovery-survey/services/tagifyUsage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/discovery-survey/services/tagifyUsage")>()),
  getUsageAccountDigest: vi.fn(),
}));

const DAY = 24 * 60 * 60 * 1000;
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

function Harness(props: { taggedSongs: number; copyApproved?: boolean }) {
  const nudge = useReturnNudge({ enabled: true, ...props });
  return nudge.shown ? <ReturnNudge onDismiss={nudge.dismiss} /> : null;
}

describe("return nudge", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 20, 12).getTime() });
    localStorage.clear();
    vi.mocked(getUsageAccountDigest).mockResolvedValue("a".repeat(64));
  });
  afterEach(() => { vi.useRealTimers(); });

  it("is on with the approved wording", () => {
    expect(RETURN_NUDGE_COPY_APPROVED).toBe(true);
  });

  it("is due three days after first seen, only with no tagged song", () => {
    const now = Date.now();
    expect(isReturnNudgeDue(now - 2 * DAY, 0, now)).toBe(false);
    expect(isReturnNudgeDue(now - 3 * DAY, 0, now)).toBe(true);
    expect(isReturnNudgeDue(now - 9 * DAY, 1, now)).toBe(false);
  });

  it("shows nothing on a first open, even with approved wording", async () => {
    render(<Harness taggedSongs={0} copyApproved />);
    await advance(0); await advance(1100);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows once on the open after day 3, then never again once dismissed", async () => {
    render(<Harness taggedSongs={0} copyApproved />)
    await advance(0);
    cleanup();
    vi.setSystemTime(Date.now() + 3 * DAY);
    const view = render(<Harness taggedSongs={0} copyApproved />);
    await advance(0); await advance(1100);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region")).toBeNull();
    view.unmount();
    render(<Harness taggedSongs={0} copyApproved />);
    await advance(0); await advance(1100);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("stays hidden while unapproved and for people who tagged", async () => {
    render(<Harness taggedSongs={0} copyApproved={false} />);
    await advance(0);
    cleanup();
    vi.setSystemTime(Date.now() + 4 * DAY);
    render(<Harness taggedSongs={0} copyApproved={false} />);
    await advance(0); await advance(1100);
    expect(screen.queryByRole("region")).toBeNull();
    render(<Harness taggedSongs={5} copyApproved />);
    await advance(0); await advance(1100);
    expect(screen.queryByRole("region")).toBeNull();
  });
});
