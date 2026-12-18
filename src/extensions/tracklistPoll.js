import "../features/onboarding/preview/installSandbox";
/**
 * Re-checks Spotify's track lists on a timer, as a fallback for changes the DOM observers miss:
 * every second just after the user did something, every 3 seconds for the next half minute,
 * then every 10 seconds.
 *
 * It pauses while Spotify is hidden (minimized, or on another desktop), where no rows are on
 * screen, and checks once as soon as Spotify shows again. Losing focus doesn't pause it: a
 * visible window behind another app still shows rows that must stay decorated.
 */
export const TRACKLIST_POLL_INTERVALS = Object.freeze({ active: 1_000, recent: 3_000, idle: 10_000 });

const ACTIVE_FOR_MS = 5_000;
const RECENT_FOR_MS = 30_000;
const ACTIVITY_EVENTS = ["click", "scroll", "keydown", "mousemove"];

export function createTracklistPoll({ update, log = () => {}, lastActivityTime = Date.now(), doc = document }) {
  let timer = null;
  let running = false;
  let listening = false;
  let idle = false;
  let lastActivity = lastActivityTime;

  const hidden = () => doc.visibilityState === "hidden";

  const schedule = () => {
    const sinceActivity = Date.now() - lastActivity;
    let interval;
    if (sinceActivity < ACTIVE_FOR_MS) {
      interval = TRACKLIST_POLL_INTERVALS.active;
      idle = false;
    } else if (sinceActivity < RECENT_FOR_MS) {
      interval = TRACKLIST_POLL_INTERVALS.recent;
      idle = false;
    } else {
      interval = TRACKLIST_POLL_INTERVALS.idle;
      idle = true;
    }

    timer = setTimeout(() => {
      timer = null;
      // Paused until Spotify shows again.
      if (hidden()) return;
      if (idle) log("Idle update check");
      update();
      schedule();
    }, interval);
  };

  const onVisibilityChange = () => {
    if (!running) return;
    if (hidden()) {
      clearTimeout(timer);
      timer = null;
      return;
    }
    // Already checking on schedule.
    if (timer) return;
    update();
    schedule();
  };

  const noteActivity = () => {
    lastActivity = Date.now();
    if (idle) {
      log("👆 User activity detected, exiting idle mode");
      idle = false;
    }
  };

  // Mouse moves count at most once a second.
  let movesPaused = false;
  const noteMouseMove = () => {
    if (movesPaused) return;
    noteActivity();
    movesPaused = true;
    setTimeout(() => { movesPaused = false; }, 1_000);
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    ACTIVITY_EVENTS.forEach((event) => {
      doc.addEventListener(event, event === "mousemove" ? noteMouseMove : noteActivity, { passive: true });
    });
    doc.addEventListener("visibilitychange", onVisibilityChange);
  };

  return {
    start() {
      clearTimeout(timer);
      running = true;
      schedule();
      listen();
    },
    stop() {
      running = false;
      clearTimeout(timer);
      timer = null;
    },
    get running() { return running; },
  };
}
