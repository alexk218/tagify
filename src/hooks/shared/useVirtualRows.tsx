import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

/**
 * Long lists (Tagged Tracks, Albums, Artists) draw only the rows near the screen. Spacers before
 * and after the drawn rows stand in for the rest, so the list keeps its full height: the scroll
 * bar is full length and every row is where it would be if all of them were drawn.
 *
 * Rows keep their own markup. Each drawn row is measured, and rows not drawn yet count as the
 * average measured height. A list's children must be its rows (one element per key, in order)
 * and the spacers, nothing else.
 */

/** Marks the spacers, so measuring skips them. */
const SPACER_ATTRIBUTE = "data-virtual-spacer";
/** Never draw more rows than this at once, whatever the measurements say. */
const MAX_DRAWN_ROWS = 400;
/** Rows drawn beyond each edge of the screen, at least (px); one screen height when that's more. */
const MIN_OVERSCAN_PX = 600;

export interface RowRange {
  start: number;
  end: number;
}

/**
 * Where each row starts, from the list's top: `offsets[i]`, each row's height plus the gap after
 * it. A height of 0 is a row not measured yet, which counts as `fallbackHeight`.
 */
export function buildRowOffsets(heights: Float64Array, fallbackHeight: number, gap: number): Float64Array {
  const offsets = new Float64Array(heights.length + 1);
  for (let index = 0; index < heights.length; index++) {
    offsets[index + 1] = offsets[index] + (heights[index] || fallbackHeight) + gap;
  }
  return offsets;
}

/** The row at `position` px from the list's top. */
function rowAt(offsets: Float64Array, position: number): number {
  let low = 0;
  let high = offsets.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] <= position) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

/**
 * The rows to draw while the screen shows `viewTop` to `viewBottom` px of the list. Keeps `drawn`
 * while it still reaches half the overscan past both edges, so scrolling redraws the list only
 * every so often; otherwise draws `overscan` px past each edge.
 */
export function pickRowRange(
  offsets: Float64Array,
  drawn: RowRange,
  viewTop: number,
  viewBottom: number,
  overscan: number,
): RowRange {
  const count = offsets.length - 1;
  if (count <= 0) return { start: 0, end: 0 };
  const total = offsets[count];
  const top = Math.min(Math.max(viewTop, 0), total);
  const bottom = Math.min(Math.max(viewBottom, top), total);
  const drawnEnd = Math.min(drawn.end, count);
  if (drawn.start < drawnEnd && drawnEnd - drawn.start <= MAX_DRAWN_ROWS) {
    const margin = overscan / 2;
    const reachesTop = offsets[drawn.start] <= Math.max(0, top - margin);
    const reachesBottom = drawnEnd === count || offsets[drawnEnd] >= Math.min(total, bottom + margin);
    if (reachesTop && reachesBottom) return { start: drawn.start, end: drawnEnd };
  }
  const start = rowAt(offsets, Math.max(0, top - overscan));
  const end = Math.min(count, start + MAX_DRAWN_ROWS, Math.max(start + 1, rowAt(offsets, Math.min(total, bottom + overscan)) + 1));
  return { start, end };
}

/** Rows to draw before the list has been measured: enough for two window heights. */
function initialRowCount(estimatedRowHeight: number): number {
  const windowHeight = typeof window === "undefined" ? 900 : window.innerHeight || 900;
  return Math.max(10, Math.ceil((windowHeight * 2) / Math.max(1, estimatedRowHeight)));
}

/** Measured row heights by key, with their running average for rows not measured yet. */
class RowHeights {
  private heights = new Map<string, number>();
  private sum = 0;
  version = 0;
  gap = 0;
  width = 0;
  /** The heights in the order of one list's keys, so a redraw doesn't look up every key again. */
  private aligned: { keys: readonly string[]; heights: Float64Array } | null = null;
  private cached: { keys: readonly string[]; version: number; offsets: Float64Array } | null = null;

  constructor(private readonly estimate: number) {}

  average(): number {
    return this.heights.size ? this.sum / this.heights.size : this.estimate;
  }

  /** Records row `index` of `keys`; whether its height changed. */
  set(keys: readonly string[], index: number, height: number): boolean {
    const key = keys[index];
    const previous = this.heights.get(key);
    if (previous !== undefined && Math.abs(previous - height) < 0.5) return false;
    this.sum += height - (previous ?? 0);
    this.heights.set(key, height);
    if (this.aligned?.keys === keys) this.aligned.heights[index] = height;
    else this.aligned = null;
    this.version++;
    return true;
  }

  clear(): void {
    this.heights.clear();
    this.sum = 0;
    this.aligned = null;
    this.version++;
  }

  offsets(keys: readonly string[]): Float64Array {
    if (this.cached && this.cached.keys === keys && this.cached.version === this.version) return this.cached.offsets;
    if (this.aligned?.keys !== keys) {
      const heights = new Float64Array(keys.length);
      keys.forEach((key, index) => { heights[index] = this.heights.get(key) ?? 0; });
      this.aligned = { keys, heights };
    }
    const offsets = buildRowOffsets(this.aligned.heights, this.average(), this.gap);
    this.cached = { keys, version: this.version, offsets };
    return offsets;
  }
}

/** Ancestors that can cut the list off (scroll containers and anything else that clips). */
function clippingAncestors(element: Element): Element[] {
  const ancestors: Element[] = [];
  for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowY !== "visible" || style.overflowX !== "visible") ancestors.push(node);
  }
  return ancestors;
}

/** The part of the window where the list can show, in window coordinates. */
function visibleArea(clippers: readonly Element[]): { top: number; bottom: number } {
  let top = 0;
  let bottom = window.innerHeight;
  for (const clipper of clippers) {
    const box = clipper.getBoundingClientRect();
    const clipTop = box.top + clipper.clientTop;
    top = Math.max(top, clipTop);
    bottom = Math.min(bottom, clipTop + (clipper.clientHeight || box.height));
  }
  return { top, bottom: Math.max(top, bottom) };
}

function spacerHeights(offsets: Float64Array, range: RowRange, gap: number): { before: number | null; after: number | null } {
  const count = offsets.length - 1;
  return {
    before: range.start > 0 ? Math.max(0, offsets[range.start] - gap) : null,
    after: range.end < count ? Math.max(0, offsets[count] - offsets[range.end] - gap) : null,
  };
}

export interface VirtualRows<E extends HTMLElement> {
  /** Attach to the list element whose children are the rows. */
  listRef: (element: E | null) => void;
  /** Draw keys[start] up to, not including, keys[end]. */
  start: number;
  end: number;
  /** The spacers' heights before and after the drawn rows; null when there's no row to stand in for. */
  spaceBefore: number | null;
  spaceAfter: number | null;
  /**
   * Scrolls up, if the screen ends further down, so it ends `extraPx` below the first `rowCount`
   * rows: where a list showing only those rows would have stopped scrolling.
   */
  scrollBackToFirstRows: (rowCount: number, extraPx: number) => void;
}

/**
 * Draws only the rows of `keys` near the screen. Without ResizeObserver (tests without layout)
 * nothing can be measured, so every row is drawn.
 */
export function useVirtualRows<E extends HTMLElement>(keys: readonly string[], estimatedRowHeight: number): VirtualRows<E> {
  const measurable = typeof ResizeObserver === "function";
  const [range, setRange] = useState<RowRange>(() => ({
    start: 0,
    end: measurable ? initialRowCount(estimatedRowHeight) : Number.MAX_SAFE_INTEGER,
  }));
  const [, setMeasuredVersion] = useState(0);
  const rows = useRef<RowHeights | null>(null);
  rows.current ??= new RowHeights(estimatedRowHeight);
  const list = useRef<E | null>(null);
  const clippers = useRef<Element[]>([]);
  const resizeObserver = useRef<ResizeObserver | null>(null);
  const updatesInFrame = useRef(0);

  const count = keys.length;
  const end = Math.min(range.end, count);
  const start = Math.min(range.start, end);
  const offsets = measurable ? rows.current.offsets(keys) : null;
  const spacers = offsets ? spacerHeights(offsets, { start, end }, rows.current.gap) : { before: null, after: null };
  const drawn = useRef({ keys, start, end, before: spacers.before, after: spacers.after });

  /**
   * Measures the drawn rows and moves the drawn range to what's near the screen. `cause` is what
   * asked: a redraw or resize ("layout"), a scroll, or focus moving into the list.
   */
  const sync = useCallback((cause: "layout" | "scroll" | "focus") => {
    const element = list.current;
    const heights = rows.current!;
    if (!element || !element.isConnected) return;
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return; // Not laid out (hidden).
    if (Math.abs(box.width - heights.width) >= 1) {
      // Rows wrap differently at another width: measure them again as they're drawn.
      if (heights.width > 0) heights.clear();
      heights.width = box.width;
      heights.gap = parseFloat(getComputedStyle(element).rowGap) || 0;
      heights.version++;
    }
    const current = drawn.current;
    const rowElements: Element[] = [];
    for (const child of Array.from(element.children)) {
      if (!child.hasAttribute(SPACER_ATTRIBUTE)) rowElements.push(child);
    }
    if (rowElements.length === current.end - current.start) {
      rowElements.forEach((row, index) => {
        const height = row.getBoundingClientRect().height;
        if (height > 0) heights.set(current.keys, current.start + index, height);
      });
    }
    const rowOffsets = heights.offsets(current.keys);
    const area = visibleArea(clippers.current);
    let viewTop = area.top - box.top;
    let viewBottom = area.bottom - box.top;
    const overscan = Math.max(MIN_OVERSCAN_PX, area.bottom - area.top);
    // The row with keyboard focus counts as on screen, with rows drawn past it, so Tab and
    // Shift+Tab always have a next row to move to, even before the browser scrolls to it. A row
    // scrolled far away is let go.
    const active = document.activeElement;
    const focused = active && active !== element && element.contains(active) && rowElements.length === current.end - current.start
      ? rowElements.findIndex((row) => row.contains(active))
      : -1;
    if (focused >= 0) {
      const rowTop = rowOffsets[current.start + focused];
      const rowBottom = rowOffsets[current.start + focused + 1];
      if (rowBottom >= viewTop - 2 * overscan && rowTop <= viewBottom + 2 * overscan) {
        viewTop = Math.min(viewTop, rowTop);
        viewBottom = Math.max(viewBottom, rowBottom);
      }
    }
    const next = pickRowRange(rowOffsets, current, viewTop, viewBottom, overscan);
    const rangeChanged = next.start !== current.start || next.end !== current.end;
    const nextSpacers = spacerHeights(rowOffsets, next, heights.gap);
    const differs = (a: number | null, b: number | null, tolerance: number) =>
      (a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) >= tolerance);
    // The space after only sets where the list ends; small corrections wait for the next redraw.
    const spacersChanged = differs(nextSpacers.before, current.before, 1) || differs(nextSpacers.after, current.after, heights.average());
    if (!rangeChanged && !spacersChanged) return;
    if (cause === "layout") {
      // Measurements that keep changing after every redraw: stop until the next frame.
      if (updatesInFrame.current === 0) requestAnimationFrame(() => { updatesInFrame.current = 0; });
      if (++updatesInFrame.current > 8) return;
    }
    const apply = () => {
      if (rangeChanged) setRange(next);
      if (spacersChanged) setMeasuredVersion((value) => value + 1);
    };
    const total = rowOffsets[rowOffsets.length - 1];
    const blank = rowOffsets[current.start] > Math.max(0, viewTop) || (current.end < current.keys.length && rowOffsets[current.end] < Math.min(total, viewBottom));
    // A jump the drawn rows don't cover (the scroll bar, End) is drawn before the next paint.
    if (cause === "scroll" && blank) flushSync(apply);
    else apply();
  }, []);

  const onResize = useRef<() => void>(() => {});
  const listRef = useCallback((element: E | null) => {
    if (list.current === element) return;
    if (list.current) resizeObserver.current?.unobserve(list.current);
    list.current = element;
    clippers.current = element ? clippingAncestors(element) : [];
    if (!element || typeof ResizeObserver !== "function") return;
    // A new width rewraps the rows; a new height can bring other rows near the screen.
    resizeObserver.current ??= new ResizeObserver(() => onResize.current());
    resizeObserver.current.observe(element);
  }, []);

  useLayoutEffect(() => {
    drawn.current = { keys, start, end, before: spacers.before, after: spacers.after };
    if (!measurable) return;
    sync("layout");
  });

  useLayoutEffect(() => {
    if (!measurable) return;
    let frame = 0;
    const onScroll = (event: Event) => {
      const target = event.target;
      const element = list.current;
      if (!element || !(target === document || (target instanceof Node && target.contains(element)))) return;
      sync("scroll");
    };
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && list.current?.contains(event.target)) sync("focus");
    };
    const resized = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (list.current) clippers.current = clippingAncestors(list.current);
        sync("layout");
      });
    };
    onResize.current = resized;
    if (list.current) {
      resizeObserver.current ??= new ResizeObserver(() => onResize.current());
      resizeObserver.current.observe(list.current);
    }
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    document.addEventListener("focusin", onFocus, true);
    window.addEventListener("resize", resized);
    return () => {
      cancelAnimationFrame(frame);
      onResize.current = () => {};
      document.removeEventListener("scroll", onScroll, { capture: true });
      document.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("resize", resized);
      resizeObserver.current?.disconnect();
      resizeObserver.current = null;
    };
  }, [measurable, sync]);

  const scrollBackToFirstRows = useCallback((rowCount: number, extraPx: number) => {
    const element = list.current;
    if (!element || !measurable) return;
    const rowOffsets = rows.current!.offsets(drawn.current.keys);
    if (rowCount >= rowOffsets.length - 1) return; // The list ends there anyway.
    const scroller = clippers.current.find((clipper): clipper is HTMLElement =>
      clipper instanceof HTMLElement && clipper.scrollHeight > clipper.clientHeight && /auto|scroll|overlay/.test(getComputedStyle(clipper).overflowY));
    if (!scroller) return;
    const rowsEnd = element.getBoundingClientRect().top + rowOffsets[rowCount] - rows.current!.gap + extraPx;
    const beyond = visibleArea(clippers.current).bottom - rowsEnd;
    if (beyond > 0) scroller.scrollTop = Math.max(0, scroller.scrollTop - beyond);
  }, [measurable]);

  return { listRef, start, end, spaceBefore: spacers.before, spaceAfter: spacers.after, scrollBackToFirstRows };
}

/** Stands in for rows that aren't drawn. Never the anchor the browser keeps in place while content above changes. */
export function VirtualRowsSpacer({ as: Tag = "div", height }: { as?: "div" | "li"; height: number }) {
  return (
    <Tag
      aria-hidden="true"
      {...{ [SPACER_ATTRIBUTE]: "" }}
      style={{ height, flexShrink: 0, margin: 0, padding: 0, listStyle: "none", overflowAnchor: "none", pointerEvents: "none" }}
    />
  );
}
