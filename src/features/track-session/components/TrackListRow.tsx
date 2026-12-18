import React, { memo } from "react";
import { RatingStars } from "@/components/ui";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCheck, faUserGroup } from "@fortawesome/free-solid-svg-icons";
import { ChevronDown } from "lucide-react";
import { sameTagNameKey } from "@tagify/community-contracts";
import styles from "./TrackList.module.css";
import type { TagTaxonomy } from "@/types/tagData";
import { parseLocalFileUri } from "@/utils/LocalFileParser";
import { normalizeCamelotKey } from "@/utils/camelotKey";
import { spotifyService } from "@/services/SpotifyService";
import { openSpotifyArtist } from "@/services/spotifyNavigation";
import { CoverPlay } from "@/components/ui";
import { buildTagAccentCssVars } from "@/features/tag-data";
import { removeFromToTag } from "@/features/to-tag/toTagStore";
import { recordProductInteraction } from "@/features/product-analytics/productAnalytics";
import type { CommunityMatchTag } from "@/features/onboarding/services/communityMatches";
import { communityTagDestination } from "@/features/onboarding/services/communityTagPlacement";
import type { TaggedByOthersItem } from "@/features/community/taggedByOthers/taggedByOthersScan";
import { PrivateNotePreview } from "@/features/private-notes/components/PrivateNotePreview";
import { COMMUNITY_ROW_TAGS, formatCommunityPeople, communityPeopleTitle } from "@/features/track-session/utils/communityPeople";
import { getResolvedTrackTags, hasIncompleteTags, sortResolvedTags } from "@/features/track-session/utils/trackList.logic";
import type { TagDisplayInfo, TrackListTrackData, TrackListTrackInfo } from "@/features/track-session/model/trackList.types";
import { TrackCommunityPanel } from "./TrackCommunityPanel";
import { OthersTagsGate } from "./OthersTagsGate";
import { RowTimestamps } from "./TimestampIcon";
import { TrackCover } from "./TrackCover";

/** What a row's controls do. The list passes one object that keeps its identity across renders. */
export interface TrackListRowActions {
  tagTrack: (uri: string) => void;
  playTrack: (uri: string) => void;
  toggleTagIncludeOff: (fullTagId: string) => void;
  toggleCommunityRow: (uri: string) => void;
  shareTags: () => void;
  addCommunityTags: (uri: string, tags: CommunityMatchTag[]) => Promise<void>;
}

export interface TrackListRowProps {
  uri: string;
  data: TrackListTrackData;
  info: TrackListTrackInfo | undefined;
  /** The song in the editor above, or another copy of the same recording. */
  isActiveTrack: boolean;
  /** Spotify has this song loaded, and whether it is playing. */
  isCurrent: boolean;
  isPlaying: boolean;
  toTagActive: boolean;
  /** Tags are listed in taxonomy order (the taxonomy has categories) rather than as saved. */
  orderTagsByTaxonomy: boolean;
  tagDisplayLookup: Map<string, TagDisplayInfo>;
  tagPositionLookup: Map<string, string>;
  activeTagFilters: string[];
  excludedTagFilters: string[];
  customAccentsById: TagTaxonomy["customAccentsById"];
  /** Other members' tags on this song, when connected. */
  communityOthers: TaggedByOthersItem | undefined;
  /** Other members' tags shown before connecting. */
  teaserOthers: TaggedByOthersItem | undefined;
  communityOpen: boolean;
  othersTagsLocked: boolean;
  allTagsHidden: boolean;
  teaser: { onConnect: () => void } | null;
  canAddCommunityTags: boolean;
  libraryTagKeys: ReadonlySet<string>;
  taxonomy: TagTaxonomy;
  ownCommunityHandle: string | null;
  /** The songs whose private notes show under this row, with each note's text. */
  noteUris: readonly string[];
  noteTexts: readonly (string | undefined)[];
  actions: TrackListRowActions;
}

/** Tagged Tracks covers (with their play bar), a little larger than a list thumbnail. */
const TRACK_COVER_SIZE = 64;

/** A click on one of a row's own controls (Play, tag chips, links, stars), which must not lock the row. */
function isRowControl(target: EventTarget, row: Element): boolean {
  const control = target instanceof Element ? target.closest("button, a, input, select, textarea, label, [role='button'], [role='slider'], [data-row-control], [class*='clickable']") : null;
  return !!control && control !== row && row.contains(control);
}

async function navigateToAlbum(uri: string) {
  try {
    if (uri.startsWith("spotify:local:")) {
      Spicetify.Platform.History.push("/collection/local-files");
      return;
    }

    const albumUri = await spotifyService.getTrackAlbumUri(uri);
    if (albumUri) {
      const albumId = albumUri.split(":").pop();
      if (albumId) {
        Spicetify.Platform.History.push(`/album/${albumId}`);
      }
    }
  } catch (error) {
    console.error("Error navigating to album:", error);
  }
}

const sameItems = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/** A row re-renders only when something it shows changed; note lists arrive as new arrays on every edit. */
function sameRowProps(previous: TrackListRowProps, next: TrackListRowProps): boolean {
  for (const key of Object.keys(next) as (keyof TrackListRowProps)[]) {
    if (key === "noteUris" || key === "noteTexts") {
      if (!sameItems(previous[key], next[key])) return false;
    } else if (previous[key] !== next[key]) {
      return false;
    }
  }
  return true;
}

/** One song in Tagged Tracks or To Tag. */
export const TrackListRow = memo(function TrackListRow({
  uri,
  data,
  info,
  isActiveTrack,
  isCurrent,
  isPlaying,
  toTagActive,
  orderTagsByTaxonomy,
  tagDisplayLookup,
  tagPositionLookup,
  activeTagFilters,
  excludedTagFilters,
  customAccentsById,
  communityOthers,
  teaserOthers,
  communityOpen,
  othersTagsLocked,
  allTagsHidden,
  teaser,
  canAddCommunityTags,
  libraryTagKeys,
  taxonomy,
  ownCommunityHandle,
  noteUris,
  noteTexts,
  actions,
}: TrackListRowProps) {
  const trackData = data;
  // Handle case when info isn't available yet (especially for local files)
  const isLocalFile = uri.startsWith("spotify:local:");

  // For local files without info yet, create temporary display info
  let displayInfo;
  if (!info && isLocalFile) {
    // Use our parser to get better display information
    const parsedLocalFile = parseLocalFileUri(uri);
    displayInfo = {
      name: parsedLocalFile.title,
      artists: parsedLocalFile.artist,
      albumName: parsedLocalFile.album,
    };
  } else {
    displayInfo = info || {
      name: "Unknown Track",
      artists: "Unknown Artist",
      albumName: "Unknown Album",
    };
  }

  // Sort tags based on their position in the category hierarchy (not alphabetically)
  const sortedTagsArray =
    orderTagsByTaxonomy
      ? sortResolvedTags(
          getResolvedTrackTags(data, tagDisplayLookup),
          tagPositionLookup,
        )
      : getResolvedTrackTags(data, tagDisplayLookup);
  const displayCamelotKey = normalizeCamelotKey(data.camelotKey);

  return (
    <div
      id={`track-item-${uri}`}
      className={`${styles.trackItem} ${
        isActiveTrack ? styles.activeTrackItem : styles.trackItemLockable
      } ${toTagActive ? styles.trackItemWithDone : ""}`}
      // Clicking a song locks it in the editor above, as in "Tagged by others"; its own
      // controls (Play, tags, links, ratings) keep their own clicks.
      tabIndex={isActiveTrack ? undefined : 0}
      aria-current={isActiveTrack ? "true" : undefined}
      aria-label={isActiveTrack ? undefined : `Edit ${displayInfo.name}`}
      onClick={(event) => {
        if (isActiveTrack || isRowControl(event.target, event.currentTarget)) return;
        actions.tagTrack(uri);
      }}
      onKeyDown={(event) => {
        if (isActiveTrack || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        actions.tagTrack(uri);
      }}
    >
      {/* Cover with Play under it on the left; title, artist and everything else in one column beside it,
          so the stars line up with the title (Alex, 2026-11-17). */}
      <CoverPlay name={displayInfo.name} current={isCurrent} playing={isPlaying} onPlay={() => actions.playTrack(uri)} size={TRACK_COVER_SIZE}>
        <TrackCover imageUrl={isLocalFile ? null : trackData.albumImageUrl} />
      </CoverPlay>
      {/* Done sits in the card's top right (Alex's pick C, 2026-11-22). */}
      {toTagActive ? (
        <button
          type="button"
          className={styles.toTagDone}
          onClick={() => removeFromToTag([uri])}
          title="Done: take this song off your To Tag list"
          aria-label={`Done: take ${displayInfo.name} off your To Tag list`}
        >
          <FontAwesomeIcon icon={faCheck} aria-hidden="true" />
        </button>
      ) : null}
      <div className={styles.trackItemBody}>
      <div className={styles.trackItemInfo}>
        <div className={styles.trackItemIdentity}>
          <div className={styles.trackItemTextInfo}>
            <span
              className={`${styles.trackItemTitle} ${
                !isLocalFile ? styles.clickable : ""
              } ${isActiveTrack ? styles.activeTrackTitle : ""}`}
              data-row-control={!isLocalFile ? "" : undefined}
              onClick={(event) => {
                if (isLocalFile) return;
                event.stopPropagation();
                navigateToAlbum(uri);
              }}
              title={!isLocalFile ? "Go to album" : undefined}
            >
              {hasIncompleteTags(trackData) && (
                <span
                  className={styles.incompleteBullet}
                  title="This track has incomplete tags (missing rating, energy, or tags)"
                >
                  ●
                </span>
              )}
              {displayInfo.name}
              {isLocalFile && (
                <span
                  style={{
                    fontSize: "0.8em",
                    marginLeft: "6px",
                    opacity: 0.7,
                  }}
                >
                  (Local)
                </span>
              )}
            </span>
            {displayInfo.artists &&
              displayInfo.artists !== "Local Artist" && (
                <span className={styles.trackItemArtist}>
                  {/* Split artists and make each clickable */}
                  {!isLocalFile
                    ? displayInfo.artists
                        .split(", ")
                        .map((artist, idx, arr) => (
                          <React.Fragment key={idx}>
                            <span
                              className={styles.clickableArtist}
                              onClick={(e) => {
                                e.stopPropagation();
                                openSpotifyArtist(artist, uri);
                              }}
                              title={`Go to ${artist}`}
                            >
                              {artist}
                            </span>
                            {idx < arr.length - 1 && ", "}
                          </React.Fragment>
                        ))
                    : displayInfo.artists}
                </span>
              )}
          </div>
        </div>
      </div>

      {/* TWO-ROW METADATA SECTION */}
      <div className={styles.trackItemMetaContainer}>
        {/* TOP ROW - STAR RATING/ENERGY/BPM + TIMESTAMP */}
        <div className={styles.trackItemMetaTop}>
          <div className={styles.trackItemFixedMeta}>
            {data.rating > 0 && (
              <div className={styles.trackItemRating}>
                <RatingStars
                  count={5}
                  value={data.rating}
                  size={16}
                  isHalf={true}
                  activeColor="#ffd700"
                  color="var(--tagify-rating-control-muted, var(--spice-button-disabled))"
                />
              </div>
            )}

            {data.energy > 0 && (
              <div className={styles.trackItemEnergy}>
                <span title="Energy">{data.energy}</span>
              </div>
            )}

            {data.bpm !== null && data.bpm > 0 && (
              <div className={styles.trackItemBpm}>
                <span title="BPM">{data.bpm}</span>
              </div>
            )}

            {displayCamelotKey !== null && (
              <div className={styles.trackItemCamelotKey}>
                <span title="Camelot Key">{displayCamelotKey}</span>
              </div>
            )}

            {(communityOthers || teaserOthers) && (() => {
              const others = communityOthers ?? teaserOthers!;
              const teased = !communityOthers;
              const own = new Set(sortedTagsArray.map((tag) => sameTagNameKey(tag.displayName)));
              const shown = others.tags.slice(0, COMMUNITY_ROW_TAGS);
              const open = communityOpen;
              return (
                <button
                  type="button"
                  className={`${styles.trackItemCommunityToggle} ${open ? styles.trackItemCommunityToggleOpen : ""}`}
                  aria-expanded={open}
                  aria-controls={`track-community-${uri}`}
                  title={open ? "Hide other members' tags"
                    : teased ? `${communityPeopleTitle(others)}\nCreate account or sign in to add the ones you like`
                    : othersTagsLocked ? `${communityPeopleTitle(others)}\n${allTagsHidden ? "All your tags are hidden. Show some of them" : "Share your tags on Community"} to see them all and add the ones you like`
                    : `${communityPeopleTitle(others)}\nClick to see them all and add the ones you like`}
                  onClick={() => {
                    if (!open && !othersTagsLocked && !teased) recordProductInteraction("track_list_others_opened");
                    actions.toggleCommunityRow(uri);
                  }}
                >
                  <span className={styles.trackItemCommunityPeople}>
                    <FontAwesomeIcon icon={faUserGroup} />
                    <span>{formatCommunityPeople(others)}</span>
                  </span>
                  <span className={styles.trackItemCommunityTags}>
                    {shown.map((tag) => (
                      <span
                        key={tag.label}
                        className={`${styles.trackItemCommunityTag} ${own.has(sameTagNameKey(tag.label)) ? styles.trackItemCommunityTagOwned : ""}`}
                      >
                        {tag.label}
                      </span>
                    ))}
                    {others.tags.length > shown.length && (
                      <span className={styles.trackItemCommunityMore}>+{others.tags.length - shown.length}</span>
                    )}
                  </span>
                  <ChevronDown size={14} aria-hidden="true" className={styles.trackItemCommunityChevron} />
                </button>
              );
            })()}

            <RowTimestamps created={trackData.dateCreated} modified={trackData.dateModified} />
          </div>
        </div>

        {/* BOTTOM ROW - TRACK TAGS */}
        {sortedTagsArray.length > 0 ? (
          <div className={styles.trackItemTags}>
            {sortedTagsArray.map((tag, i) => (
              <span
                key={i}
                className={`${styles.trackItemTag} ${
                  tag.accentId ? styles.trackItemTagAccented : ""
                } ${
                  activeTagFilters.includes(tag.tagId)
                    ? styles.activeTagFilter
                    : ""
                } ${
                  excludedTagFilters.includes(tag.tagId)
                    ? styles.excludedTagFilter
                    : ""
                }`}
                style={buildTagAccentCssVars(
                  tag.accentId,
                  customAccentsById,
                )}
                onClick={(e) => {
                  e.stopPropagation(); // Prevent track item click
                  actions.toggleTagIncludeOff(tag.tagId);
                }}
                title={
                  activeTagFilters.includes(tag.tagId)
                    ? `Click to remove "${tag.displayName}" from filters`
                    : excludedTagFilters.includes(tag.tagId)
                      ? `Click to move "${tag.displayName}" into the selected include group`
                      : `Click to filter by "${tag.displayName}"`
                }
              >
                <span className={styles.trackItemTagLabel}>{tag.displayName}</span>
              </span>
            ))}
          </div>
        ) : (
          <div className={styles.trackItemTags}>
            <span className={styles.noTags}>No tags</span>
          </div>
        )}
        {noteUris.map((noteUri, index) => (
          <PrivateNotePreview key={noteUri} text={noteTexts[index]} trackName={displayInfo.name} onOpen={() => actions.tagTrack(noteUri)} />
        ))}
        {communityOpen && !communityOthers && teaserOthers && teaser && (
          <div id={`track-community-${uri}`}>
            <OthersTagsGate
              ask="connect"
              onShare={teaser.onConnect}
              onClose={() => actions.toggleCommunityRow(uri)}
            />
          </div>
        )}
        {communityOpen && communityOthers && othersTagsLocked && (
          <div id={`track-community-${uri}`}>
            <OthersTagsGate
              onShare={actions.shareTags}
              onClose={() => actions.toggleCommunityRow(uri)}
            />
          </div>
        )}
        {communityOpen && communityOthers && !othersTagsLocked && canAddCommunityTags && (
          <div id={`track-community-${uri}`}>
            <TrackCommunityPanel
              uri={uri}
              songName={displayInfo.name}
              others={communityOthers}
              songTagKeys={new Set(sortedTagsArray.map((tag) => sameTagNameKey(tag.displayName)))}
              libraryTagKeys={libraryTagKeys}
              destinationOf={(tag) => communityTagDestination(taxonomy, tag.paths)}
              ownHandle={ownCommunityHandle}
              onAdd={(tags) => actions.addCommunityTags(uri, tags)}
            />
          </div>
        )}
      </div>
      </div>
    </div>
  );
}, sameRowProps);
