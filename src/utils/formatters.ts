const TIMESTAMP_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};
// A plain annotation, not `satisfies`: the esbuild that builds Tagify parses no `satisfies`.
type DateOptionSet = "timestamp" | "timestampWithSeconds" | "short" | "shortWithYear" | "numeric" | "numericWithYear";
const DATE_OPTIONS: Record<DateOptionSet, Intl.DateTimeFormatOptions> = {
  timestamp: TIMESTAMP_OPTIONS,
  timestampWithSeconds: { ...TIMESTAMP_OPTIONS, second: "2-digit" },
  short: { month: "short", day: "numeric" },
  shortWithYear: { month: "short", day: "numeric", year: "numeric" },
  numeric: { month: "numeric", day: "numeric" },
  numericWithYear: { month: "numeric", day: "numeric", year: "2-digit" },
};

// `toLocaleDateString` with options builds a new Intl.DateTimeFormat on every
// call, which dominated long lists (two dates per row). Each option set gets one
// formatter with the same default locale. A change of the device's time zone
// clears them, so dates still follow it like `toLocaleDateString` does.
const formatterCache = new Map<DateOptionSet, Intl.DateTimeFormat>();
let cachedTimeZoneOffset: number | null = null;

function formatDate(date: Date, optionSet: DateOptionSet): string {
  // `toLocaleDateString` says "Invalid Date" where `format` would throw.
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const timeZoneOffset = new Date().getTimezoneOffset();
  if (timeZoneOffset !== cachedTimeZoneOffset) {
    formatterCache.clear();
    cachedTimeZoneOffset = timeZoneOffset;
  }
  let formatter = formatterCache.get(optionSet);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat([], DATE_OPTIONS[optionSet]);
    formatterCache.set(optionSet, formatter);
  }
  return formatter.format(date);
}

export const formatTimestamp = (
  timestamp: number | undefined,
  includeSeconds: boolean = false
): string => {
  if (!timestamp) return "Unknown";
  const date = new Date(timestamp);

  return formatDate(date, includeSeconds ? "timestampWithSeconds" : "timestamp");
};

/**
 * Format timestamp into a condensed, readable format
 * Examples: "Dec 15", "Jan 3, 2023" (if different year), "12/15/24"
 */
export const formatCondensedDate = (
  timestamp: number | undefined,
  style: "short" | "numeric" | "relative" = "short"
): string => {
  if (!timestamp) return "Unknown";

  const date = new Date(timestamp);
  const now = new Date();
  const currentYear = now.getFullYear();
  const dateYear = date.getFullYear();

  switch (style) {
    case "short":
      // "Dec 15" or "Dec 15, 2023" if different year
      return formatDate(date, dateYear !== currentYear ? "shortWithYear" : "short");

    case "numeric":
      // "12/15" or "12/15/23" if different year
      return formatDate(date, dateYear === currentYear ? "numeric" : "numericWithYear");

    case "relative":
      // "2 days ago", "3 weeks ago", "Dec 15" (if > 30 days)
      { const diffMs = now.getTime() - date.getTime();
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (diffDays === 0) return "Today";
      if (diffDays === 1) return "Yesterday";
      if (diffDays < 7) return `${diffDays} days ago`;
      if (diffDays < 30) {
        const weeks = Math.floor(diffDays / 7);
        return weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
      }

      // Fall back to short format for older dates
      return formatCondensedDate(timestamp, "short"); }

    default:
      return formatCondensedDate(timestamp, "short");
  }
};
