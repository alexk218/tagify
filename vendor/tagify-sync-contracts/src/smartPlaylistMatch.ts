// Which songs a your-tags smart playlist holds, as one function (SHARED-1; Alex, 2026-12-25: "One
// authoritative definition of each shared business rule"). The shared cases are
// fixtures/smart-playlist-match/cases.v1.json; Tagify desktop and Community's database each run them.
//
// This is Tagify desktop's rule as it is today (evaluateTrackMatchesCriteria), written against the
// values a library carries: nothing set is null, not 0. Where Community's database answers
// differently, the case file names the difference and neither side is changed here. Not covered
// yet: key filters, length and released, everyone's-tags and one-person playlists.
import type { DesktopSmartPlaylistCriteriaV1, SmartPlaylistClauseV1 } from "./smartPlaylists";

export interface SmartPlaylistSongV1 {
  tagIds: readonly string[];
  /** Stars, 0.5 to 5; null when not rated. */
  rating: number | null;
  /** 1 to 10; null when not set. */
  energy: number | null;
  bpm: number | null;
}

function clauseHolds(tags: ReadonlySet<string>, clause: SmartPlaylistClauseV1): boolean {
  const wanted = clause.tagIds.length === 0
    || (clause.operator === "AND" ? clause.tagIds.every((tag) => tags.has(tag)) : clause.tagIds.some((tag) => tags.has(tag)));
  return wanted && clause.excludedTagIds.every((tag) => !tags.has(tag));
}

/** Groups joined by AND bind tighter than OR: A OR B AND C is A OR (B AND C). No groups: every song. */
function tagsHold(tagIds: readonly string[], clauses: readonly SmartPlaylistClauseV1[], connectors: readonly string[]): boolean {
  if (clauses.length === 0) return true;
  const tags = new Set(tagIds);
  let group = clauseHolds(tags, clauses[0]);
  for (let index = 1; index < clauses.length; index += 1) {
    const next = clauseHolds(tags, clauses[index]);
    if (connectors[index - 1] === "OR") {
      if (group) return true;
      group = next;
    } else {
      group = group && next;
    }
  }
  return group;
}

export function smartPlaylistHolds(song: SmartPlaylistSongV1, criteria: DesktopSmartPlaylistCriteriaV1): boolean {
  const rating = song.rating ?? 0;
  // Desktop keeps "no energy" as 0, so it passes an upper limit and fails a lower one.
  const energy = song.energy ?? 0;
  return tagsHold(song.tagIds, criteria.includeTagClauses ?? [], criteria.clauseConnectors ?? [])
    && (criteria.ratingFilters.length === 0 || (rating > 0 && criteria.ratingFilters.includes(rating)))
    && (criteria.energyMinFilter === null || energy >= criteria.energyMinFilter)
    && (criteria.energyMaxFilter === null || energy <= criteria.energyMaxFilter)
    && (criteria.bpmMinFilter === null || (song.bpm !== null && song.bpm >= criteria.bpmMinFilter))
    && (criteria.bpmMaxFilter === null || (song.bpm !== null && song.bpm <= criteria.bpmMaxFilter));
}
