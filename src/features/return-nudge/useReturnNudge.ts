import { useCallback, useEffect, useState } from "react";
import { getUsageAccountDigest } from "@/features/discovery-survey/services/tagifyUsage";
import { isAnotherDialogOpen } from "@/utils/openDialogs";
import { answerReturnNudge, firstSeenAt, isReturnNudgeAnswered, isReturnNudgeDue, RETURN_NUDGE_COPY_APPROVED } from "./returnNudgeRules";

/** Delay after other dialogs close, so the nudge never flashes between two of them. */
const SETTLE_MS = 1000;

export interface ReturnNudgeState {
  shown: boolean;
  /** "Got it": never shown again for this account on this device. */
  dismiss: () => void;
}

/** The day-3 nudge for an account with no tagged song. Always off until the wording is approved. */
export function useReturnNudge({ enabled, taggedSongs, copyApproved = RETURN_NUDGE_COPY_APPROVED }: {
  enabled: boolean;
  taggedSongs: number;
  copyApproved?: boolean;
}): ReturnNudgeState {
  const [accountDigest, setAccountDigest] = useState<string | null>(null);
  const [firstSeen, setFirstSeen] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let active = true;
    void getUsageAccountDigest().then((digest) => {
      if (!active || !digest) return;
      setAccountDigest(digest);
      setAnswered(isReturnNudgeAnswered(digest));
      setFirstSeen(firstSeenAt(digest, Date.now()));
    });
    return () => { active = false; };
  }, []);

  const waiting = copyApproved && enabled && !answered && firstSeen !== null && isReturnNudgeDue(firstSeen, taggedSongs, Date.now());

  useEffect(() => {
    if (!waiting) { setVisible(false); return; }
    if (visible) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tryShowing = () => {
      if (document.visibilityState !== "visible" || isAnotherDialogOpen()) {
        clearTimeout(timer);
        timer = undefined;
        return;
      }
      if (!timer) timer = setTimeout(() => setVisible(true), SETTLE_MS);
    };
    const observer = new MutationObserver(tryShowing);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("visibilitychange", tryShowing);
    tryShowing();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", tryShowing);
    };
  }, [waiting, visible]);

  const dismiss = useCallback(() => {
    if (accountDigest) answerReturnNudge(accountDigest);
    setAnswered(true);
  }, [accountDigest]);

  return { shown: waiting && visible, dismiss };
}
