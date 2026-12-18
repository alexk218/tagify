import { useCallback, useEffect, useRef } from "react";
import {
  currentTipsOpen,
  markTipDone,
  markTipNotNow,
  markTipShown,
  updateFirstRunTips,
  useFirstRunTipsState,
  type CoreTipId,
  type FirstRunTipId,
} from "../firstRunTips";

export interface FirstRunTipsInput {
  /** Tips wait for loading and every other prompt (`canShowOptionalPrompts`) and for the song list. */
  enabled: boolean;
  /** A song is in track details (playing or locked), so the tag picker and Manage Tags are on screen. */
  songShowing: boolean;
  /** A song is locked in track details: someone clicked one in the list. */
  songLocked: boolean;
  /** Songs with tags in the library. */
  taggedSongs: number;
  /** Songs with a rating or an energy in the library. */
  ratedSongs: number;
  /** Manage Tags is open. */
  tagManagerOpen: boolean;
  /** The Tagged by others tab is part of the song list. */
  othersTab: boolean;
}

export interface FirstRunTips {
  /** The one tour tip to show now, if any. */
  tip: CoreTipId | null;
  shown: (tip: FirstRunTipId) => void;
  gotIt: (tip: FirstRunTipId) => void;
  /** "Not now" on a tip that waits for a first tag: it comes back on the next open. */
  notNow: (tip: FirstRunTipId) => void;
  skip: (tip: FirstRunTipId) => void;
  /** The person did what the tip asks. */
  acted: (tip: FirstRunTipId) => void;
}

/** Tagged songs before each later tour tip shows: the list needs a few songs, rating and Manage Tags a few more. */
export const TAGGED_TIP_SONGS = 2;
export const RATE_TIP_SONGS = 3;
export const MANAGE_TIP_SONGS = 5;

/** Tips that wait for the first tag: "Not now" instead of "Got it", and they come back on the next open. */
export function isFirstTagTip(tip: FirstRunTipId): boolean {
  return tip === "play" || tip === "tag";
}

/**
 * The first-run tour (docs/ONBOARDING_FIRST_RUN_PLAN_2026-11.md, section 11). Until the first tag there
 * is one tip: tag the playing song ("Play any song to start" while nothing plays). Only tagging
 * finishes it; "Not now" hides it until the next open, up to three opens. After the first tag,
 * Tagged by others is the payoff, then the Tagged Tracks list, rating and Manage Tags once the
 * library has a few songs. Each shows once per device, one at a time.
 */
export function useFirstRunTips({ enabled, songShowing, songLocked, taggedSongs, ratedSongs, tagManagerOpen, othersTab }: FirstRunTipsInput): FirstRunTips {
  const state = useFirstRunTipsState();
  // After "Show tips again", songs tagged before it don't count as doing the thing.
  const newlyTagged = Math.max(0, taggedSongs - (state.baseline ?? 0));

  useEffect(() => {
    if (state.again && state.baseline === undefined) updateFirstRunTips((current) => ({ ...current, baseline: taggedSongs }));
  }, [state.again, state.baseline, taggedSongs]);
  const waitingForBaseline = state.again && state.baseline === undefined;

  // Doing the thing finishes the tip, whether or not it was on screen.
  useEffect(() => {
    if (songShowing) updateFirstRunTips((current) => markTipDone(current, "play", "action"));
  }, [songShowing]);
  useEffect(() => {
    if (!waitingForBaseline && newlyTagged > 0) updateFirstRunTips((current) => markTipDone(markTipDone(current, "play", "action"), "tag", "action"));
  }, [waitingForBaseline, newlyTagged]);
  // Rating or energy given while the app is open finishes the rating tip.
  const ratedAtStart = useRef(ratedSongs);
  useEffect(() => {
    if (ratedSongs > ratedAtStart.current) updateFirstRunTips((current) => markTipDone(current, "rate", "action"));
  }, [ratedSongs]);
  useEffect(() => {
    if (tagManagerOpen) updateFirstRunTips((current) => markTipDone(current, "manage", "action"));
  }, [tagManagerOpen]);
  useEffect(() => {
    if (songLocked) updateFirstRunTips((current) => markTipDone(current, "tagged", "action"));
  }, [songLocked]);

  // The tips after the first tag follow only where tips started (or were asked for again), so a
  // library from before the tips never gets them.
  const started = state.again || state.shown.includes("play") || state.shown.includes("rate") || state.shown.includes("tag");
  let tip: CoreTipId | null = null;
  if (!state.skipped && !waitingForBaseline) {
    // A library that already has tagged songs (from before the tips) skips the first-tag tip, even for
    // the one render before the effect above marks it done.
    const nothingTagged = newlyTagged === 0;
    if (!state.done.tag && nothingTagged) {
      // Alex, 2026-12-10: "Tag tip only". "Not now" keeps it away for the rest of this open.
      if (state.notNowIn !== currentTipsOpen()) {
        if (songShowing) tip = "tag";
        else if (!state.done.play) tip = "play";
      }
    } else if (started) {
      const tour: Array<[CoreTipId, boolean]> = [
        ["others", othersTab],
        ["tagged", newlyTagged >= TAGGED_TIP_SONGS],
        ["rate", newlyTagged >= RATE_TIP_SONGS && songShowing],
        ["manage", newlyTagged >= MANAGE_TIP_SONGS && songShowing],
      ];
      tip = tour.find(([id, ready]) => ready && !state.done[id])?.[0] ?? null;
    }
  }

  const shown = useCallback((id: FirstRunTipId) => updateFirstRunTips((current) => markTipShown(current, id)), []);
  const gotIt = useCallback((id: FirstRunTipId) => updateFirstRunTips((current) => markTipDone(current, id, "got_it")), []);
  const notNow = useCallback((id: FirstRunTipId) => updateFirstRunTips((current) => markTipNotNow(current, id)), []);
  const skip = useCallback((id: FirstRunTipId) => updateFirstRunTips((current) => markTipDone(current, id, "skipped")), []);
  const acted = useCallback((id: FirstRunTipId) => updateFirstRunTips((current) => markTipDone(current, id, "action")), []);

  return { tip: enabled ? tip : null, shown, gotIt, notNow, skip, acted };
}

