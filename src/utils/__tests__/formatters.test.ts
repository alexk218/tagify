import { afterEach, describe, expect, it, vi } from "vitest";
import { formatCondensedDate, formatTimestamp } from "../formatters";

// The previous implementation, which built an Intl.DateTimeFormat on every call.
const referenceTimestamp = (timestamp: number | undefined, includeSeconds = false): string => {
  if (!timestamp) return "Unknown";
  return new Date(timestamp).toLocaleDateString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds && { second: "2-digit" }),
  });
};
const referenceCondensedDate = (
  timestamp: number | undefined,
  style: "short" | "numeric" | "relative" = "short",
): string => {
  if (!timestamp) return "Unknown";
  const date = new Date(timestamp);
  const now = new Date();
  const currentYear = now.getFullYear();
  const dateYear = date.getFullYear();
  switch (style) {
    case "short":
      return date.toLocaleDateString([], {
        month: "short",
        day: "numeric",
        ...(dateYear !== currentYear && { year: "numeric" }),
      });
    case "numeric":
      return dateYear === currentYear
        ? date.toLocaleDateString([], { month: "numeric", day: "numeric" })
        : date.toLocaleDateString([], { month: "numeric", day: "numeric", year: "2-digit" });
    case "relative": {
      const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays === 0) return "Today";
      if (diffDays === 1) return "Yesterday";
      if (diffDays < 7) return `${diffDays} days ago`;
      if (diffDays < 30) {
        const weeks = Math.floor(diffDays / 7);
        return weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
      }
      return referenceCondensedDate(timestamp, "short");
    }
    default:
      return referenceCondensedDate(timestamp, "short");
  }
};

const DAY = 86_400_000;
const STYLES = ["short", "numeric", "relative"] as const;

function sampleTimestamps(now: number): Array<number | undefined> {
  let seed = 7;
  const random = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  const year = new Date(now).getFullYear();
  const spread = Array.from({ length: 600 }, () =>
    Math.round(Date.UTC(1900, 0, 1) + random() * (Date.UTC(2100, 0, 1) - Date.UTC(1900, 0, 1))));
  const recent = Array.from({ length: 45 }, (_, days) => now - days * DAY);
  const yearEdges = [year - 1, year, year + 1].flatMap((edgeYear) => [
    new Date(edgeYear, 0, 1, 0, 0, 0, 1).getTime(),
    new Date(edgeYear, 11, 31, 23, 59, 59, 999).getTime(),
    new Date(edgeYear, 2, 9, 2, 30).getTime(),
    new Date(edgeYear, 10, 2, 1, 30).getTime(),
  ]);
  return [
    ...spread, ...recent, ...yearEdges,
    now, now - 1, now + 1, now + DAY, now - 7 * DAY + 1, now - 30 * DAY - 1,
    undefined, 0, Number.NaN, -1, -Date.UTC(1950, 5, 1), 1, Number.POSITIVE_INFINITY, 8.64e15, 8.64e15 + 1,
  ];
}

// "Now" in the current year, at both ends of it, and around a daylight saving change.
const NOWS = [
  new Date(2026, 11, 6, 15, 30).getTime(),
  new Date(2027, 0, 1, 0, 0, 30).getTime(),
  new Date(2025, 11, 31, 23, 59, 30).getTime(),
  new Date(2026, 2, 8, 3, 15).getTime(),
  new Date(2031, 6, 15, 12, 0).getTime(),
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("date formatters", () => {
  it.each(NOWS)("match toLocaleDateString for every option set, now = %s", (now) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    for (const timestamp of sampleTimestamps(now)) {
      expect(formatTimestamp(timestamp)).toBe(referenceTimestamp(timestamp));
      expect(formatTimestamp(timestamp, true)).toBe(referenceTimestamp(timestamp, true));
      expect(formatCondensedDate(timestamp)).toBe(referenceCondensedDate(timestamp));
      for (const style of STYLES) {
        expect(formatCondensedDate(timestamp, style)).toBe(referenceCondensedDate(timestamp, style));
      }
    }
  });

  it("covers both year branches, every relative wording and invalid dates", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(2026, 11, 6, 15, 30).getTime();
    vi.setSystemTime(now);
    const outputs = new Set(sampleTimestamps(now).flatMap((timestamp) =>
      STYLES.map((style) => formatCondensedDate(timestamp, style))));
    for (const wording of ["Today", "Yesterday", "3 days ago", "1 week ago", "4 weeks ago", "Unknown", "Invalid Date"]) {
      expect(outputs).toContain(wording);
    }
    // A date from this year leaves the year out; other years include it.
    const thisYear = new Date(2026, 3, 2);
    const otherYear = new Date(2023, 3, 2);
    const format = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat([], options).format(date);
    expect(formatCondensedDate(thisYear.getTime())).toBe(format(thisYear, { month: "short", day: "numeric" }));
    expect(formatCondensedDate(otherYear.getTime())).toBe(format(otherYear, { month: "short", day: "numeric", year: "numeric" }));
    expect(formatCondensedDate(thisYear.getTime(), "numeric")).toBe(format(thisYear, { month: "numeric", day: "numeric" }));
    expect(formatCondensedDate(otherYear.getTime(), "numeric")).toBe(format(otherYear, { month: "numeric", day: "numeric", year: "2-digit" }));
    expect(formatCondensedDate(otherYear.getTime())).not.toBe(format(otherYear, { month: "short", day: "numeric" }));
    expect(formatTimestamp(Number.POSITIVE_INFINITY)).toBe("Invalid Date");
  });

  it("builds one formatter per option set instead of one per call", async () => {
    const formatters = await freshFormatters();
    const timestamps = sampleTimestamps(Date.now()).filter((timestamp): timestamp is number =>
      Boolean(timestamp) && Number.isFinite(timestamp) && Math.abs(timestamp!) < 8.64e15);
    for (const timestamp of timestamps) {
      formatters.formatTimestamp(timestamp);
      formatters.formatTimestamp(timestamp, true);
      for (const style of STYLES) formatters.formatCondensedDate(timestamp, style);
    }
    expect(timestamps.length * 5).toBeGreaterThan(3_000);
    // Two timestamp option sets plus "short" and "numeric", each with and without the year.
    expect(formatters.constructed()).toBe(6);
  });

  it("builds them again when the device's time zone changes", async () => {
    const formatters = await freshFormatters();
    const timestamp = Date.UTC(2024, 6, 1, 3, 30);
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(0);
    formatters.formatTimestamp(timestamp);
    formatters.formatTimestamp(timestamp);
    expect(formatters.constructed()).toBe(1);
    offset.mockReturnValue(-540);
    formatters.formatTimestamp(timestamp);
    formatters.formatTimestamp(timestamp);
    expect(formatters.constructed()).toBe(2);
    offset.mockRestore();
  });
});

/** A fresh copy of the module, with every Intl.DateTimeFormat it builds counted. */
async function freshFormatters() {
  vi.resetModules();
  let constructed = 0;
  vi.stubGlobal("Intl", {
    ...Intl,
    DateTimeFormat: new Proxy(Intl.DateTimeFormat, {
      construct(target, args) {
        constructed += 1;
        return Reflect.construct(target, args);
      },
    }),
  });
  return { ...(await import("../formatters")), constructed: () => constructed };
}
