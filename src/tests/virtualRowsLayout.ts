import { act } from "@testing-library/react";
import { vi } from "vitest";

const box = (top: number, height: number, width = 1000) =>
  ({ top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

/**
 * Just enough layout in jsdom for lists that draw only the rows near the screen: a scroll
 * container (`id="scroller"`, 800 px tall in a 768 px window) with the list `listTop` px into its
 * content, and rows `rowHeight` px tall. Everything else is one large box, so it never hides the list.
 */
export function stubListLayout({ isRow, rowHeight, listTop = 100 }: {
  isRow: (element: Element) => boolean;
  rowHeight: number;
  listTop?: number;
}) {
  const scroll = { top: 0 };
  const globals = globalThis as { ResizeObserver?: unknown };
  const hadResizeObserver = "ResizeObserver" in globals;
  const previousResizeObserver = globals.ResizeObserver;
  globals.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  const isList = (element: Element) =>
    Array.from(element.children).some((child) => child.hasAttribute("data-virtual-spacer") || isRow(child));
  const layout = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.id === "scroller") return box(0, 800);
    if (isRow(this)) return box(0, rowHeight);
    if (isList(this)) return box(listTop - scroll.top, 1000);
    return box(0, 1_000_000);
  });
  const scroller = () => document.getElementById("scroller")!;
  return {
    /** Call once the scroller is in the document. */
    attach() {
      Object.defineProperty(scroller(), "scrollTop", { configurable: true, get: () => scroll.top, set: (value: number) => { scroll.top = value; } });
      Object.defineProperty(scroller(), "scrollHeight", { configurable: true, get: () => 10_000_000 });
      Object.defineProperty(scroller(), "clientHeight", { configurable: true, get: () => 800 });
    },
    scrollTop: () => scroll.top,
    scrollTo(top: number) {
      scroll.top = top;
      act(() => { scroller().dispatchEvent(new Event("scroll")); });
    },
    restore() {
      layout.mockRestore();
      if (hadResizeObserver) globals.ResizeObserver = previousResizeObserver;
      else delete globals.ResizeObserver;
    },
  };
}

/** The spacers standing in for rows that aren't drawn, by height in px. */
export const spacerHeights = (list: Element) =>
  Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-virtual-spacer]")).map((spacer) => parseFloat(spacer.style.height));
