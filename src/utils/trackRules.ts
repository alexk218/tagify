import type { TagTaxonomy, TrackData } from "@/types/tagData";
import { normalizeCamelotKey } from "@/utils/camelotKey";
import { matchesSongDetailFilters, type SongDetailFilterCriteria } from "@/utils/songDetails";
import { compileTagFilterFormula, type TagFilterClause, type TagFilterOperator } from "@/utils/tagFilterGroups";

/**
 * The rules that decide whether a song matches, shared by the track list's filters and Smart
 * Playlists. Add a rule both should have here. What only one of them does (search and missing song
 * info, or an older playlist's key range) stays in that matcher.
 */
export interface TrackRuleFilters extends SongDetailFilterCriteria {
  includeTagClauses: TagFilterClause[];
  clauseConnectors: TagFilterOperator[];
  ratingFilters: number[];
  energyMinFilter: number | null;
  energyMaxFilter: number | null;
  bpmMinFilter: number | null;
  bpmMaxFilter: number | null;
}

export type TrackRuleSong = Pick<
  TrackData,
  "rating" | "energy" | "bpm" | "camelotKey" | "durationMs" | "releaseDate" | "originalReleaseDate"
>;

/** What each matcher decides for itself. */
export interface TrackRuleChoices {
  /** Checks the song's key; null leaves the key unread. */
  matchesCamelotKey: CamelotKeyRule | null;
  /** Whether a rating filter is in use. Only matters for a saved filter that isn't a list. */
  filtersRatings: (ratingFilters: number[]) => boolean;
  /**
   * Whether later rules are still asked after a no. The answer is the same, except that a damaged
   * song record (a key that isn't text, an energy or BPM that can't be compared with a number)
   * makes its rule throw when it is asked.
   */
  asksEveryRule: boolean;
}

export type CamelotKeyRule = (camelotKey: string | null | undefined) => boolean;

/** The song's key is one of `wantedKeys`, which must already be written the usual way ("8A"). */
export function camelotKeyListRule(wantedKeys: string[]): CamelotKeyRule {
  return (camelotKey) => {
    const normalizedTrackCamelotKey = normalizeCamelotKey(camelotKey);
    return normalizedTrackCamelotKey !== null && wantedKeys.includes(normalizedTrackCamelotKey);
  };
}

/**
 * Prepares the rules once, so checking a large library does no setup per song. `tagIds` is passed
 * separately because the two matchers read a song without a tag list differently.
 */
export function compileTrackRules(
  filters: TrackRuleFilters,
  { matchesCamelotKey, filtersRatings, asksEveryRule }: TrackRuleChoices,
  taxonomy: TagTaxonomy | null,
): (song: TrackRuleSong, tagIds: string[]) => boolean {
  const includeTagClauses = filters.includeTagClauses ?? [];
  const clauseConnectors = filters.clauseConnectors ?? [];
  const matchesIncludeTags =
    includeTagClauses.length === 0
      ? null
      : compileTagFilterFormula({
          clauses: includeTagClauses,
          connectors: clauseConnectors,
        }, taxonomy);

  return (song, tagIds) => {
    let matches = matchesIncludeTags === null || matchesIncludeTags(tagIds);
    if (!matches && !asksEveryRule) return false;

    // From here on, with `asksEveryRule`, every rule runs even after a no: a damaged record (an
    // energy or BPM that can't be compared with a number, a key that isn't text) throws when read.
    const { ratingFilters } = filters;
    if (filtersRatings(ratingFilters) && !(song.rating > 0 && ratingFilters.includes(song.rating))) {
      if (!asksEveryRule) return false;
      matches = false;
    }

    if (filters.energyMinFilter !== null && !(song.energy >= filters.energyMinFilter)) {
      if (!asksEveryRule) return false;
      matches = false;
    }
    if (filters.energyMaxFilter !== null && !(song.energy <= filters.energyMaxFilter)) {
      if (!asksEveryRule) return false;
      matches = false;
    }

    if (filters.bpmMinFilter !== null && !(song.bpm !== null && song.bpm >= filters.bpmMinFilter)) {
      if (!asksEveryRule) return false;
      matches = false;
    }
    if (filters.bpmMaxFilter !== null && !(song.bpm !== null && song.bpm <= filters.bpmMaxFilter)) {
      if (!asksEveryRule) return false;
      matches = false;
    }

    if (matchesCamelotKey !== null && !matchesCamelotKey(song.camelotKey)) {
      if (!asksEveryRule) return false;
      matches = false;
    }

    return matches && matchesSongDetailFilters(song, filters);
  };
}
