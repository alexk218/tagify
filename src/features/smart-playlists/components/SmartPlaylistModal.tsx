import { songDetailFilterParts } from "@/utils/songDetails";
import { addableHere } from "@/services/localFilesOnThisComputer";
import { spotifyRead, throwIfSpotifyRequestStopped } from "@/services/SpotifyRequests";
import React, { useEffect, useMemo, useRef, useState } from "react";
import styles from "./SmartPlaylistModal.module.css";
import { Portal } from "@/components/ui";
import { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { TagTaxonomy, TrackData } from "@/types/tagData";
import { formatCondensedDate, formatTimestamp } from "@/utils/formatters";
import { normalizeCamelotKey, sortCamelotKeys } from "@/utils/camelotKey";
import { storageService } from "@/services/storage/StorageService";
import { compileTrackCriteria } from "@/utils/smartPlaylist.criteria";
import { collectMatchingTrackUris } from "../utils/smartPlaylist.syncUtils";
import { playlistSongKeys } from "@/features/recording-reuse/utils/recordingLibrary";
import { hasConfirmedMembershipBaseline } from "../utils/smartPlaylist.storage";
import { describeSmartPlaylistCheckFailure, formatCheckRetryWait, mostActionableCheckFailure, type SmartPlaylistCheckFailure } from "../utils/smartPlaylist.checkFailure";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { usePromptHistory } from "@/features/onboarding/hooks/usePromptHistory";
import { MOBILE_TAGGING_INTRO_KEY } from "@/features/onboarding/services/promptHistory";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare,
  faInfo,
  faMagnifyingGlass,
  faMobileScreenButton,
  faMusic,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { createDisplayTagNameResolver } from "@/utils/tagTaxonomy";
import { formatTagFilterFormula } from "@/utils/tagFilterGroups";
import {
  parsePersonalSmartPlaylistBackup,
  SMART_PLAYLIST_BACKUP_MAX_BYTES,
  SmartPlaylistImportSummary,
  SpotifyPlaylistReference,
} from "@/features/smart-playlists/utils/smartPlaylist.import";
import { parseSmartPlaylistShare, type SmartPlaylistRecipeSelection } from "@/features/smart-playlists/utils/smartPlaylist.recipes";
import type { SmartPlaylistRecipeBundle } from "../model/smartPlaylist.types";
import SmartPlaylistSharingDialog from "./SmartPlaylistSharingDialog";
import {
  COMMUNITY_MADE_ID_PREFIX,
  communityPlaylistCriteria,
  CommunitySmartPlaylistRow,
  minPeopleLabel,
  NewFromCommunityBadge,
  sourceLabel,
  useCommunityOnlySmartPlaylists,
  useNewFromCommunity,
} from "./CommunitySmartPlaylists";
import {
  removeCommunitySmartPlaylist,
  requestSmartPlaylistRefresh,
  type CommunityOnlySmartPlaylist,
} from "@/services/sync/SmartPlaylistCommunityList";
import { openPhoneStore, requestConnectForPhone, usePhoneConnection } from "@/features/phone-app";
import {
  clearExplicitSmartPlaylistClear,
  markSmartPlaylistsExplicitlyCleared,
} from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { TAG_DATA_UPDATED_EVENT } from "@/constants/windowEvents";

const PLAYLIST_SORT_OPTIONS = {
  ALPHABETICAL: "alphabetical",
  DATE_CREATED: "dateCreated",
  NEEDS_SYNC: "needsSync",
} as const;

const SORT_ORDERS = {
  ASC: "asc",
  DESC: "desc",
} as const;

export const SMART_PLAYLIST_MOBILE_TAGGING_INTRO_KEY = MOBILE_TAGGING_INTRO_KEY;

type PlaylistSortOption =
  (typeof PLAYLIST_SORT_OPTIONS)[keyof typeof PLAYLIST_SORT_OPTIONS];
type SortOrder = (typeof SORT_ORDERS)[keyof typeof SORT_ORDERS];

/** One row of the list: Tagify's own playlist, or one Community fills. */
type ListedPlaylist =
  | { kind: "local"; playlist: SmartPlaylistCriteria; name: string; createdAt: number }
  | { kind: "community"; playlist: CommunityOnlySmartPlaylist; name: string; createdAt: number };

const DATA_UPDATE_RECHECK_DELAY_MS = 2_000;

/** Lets clicks, hovers and typing through between pieces of a long check. */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Identifies a setup's rules, so a count is reused only while the rules are the same. */
const matchCountKey = (playlist: SmartPlaylistCriteria) =>
  `${playlist.id ?? playlist.createdAt}:${JSON.stringify(playlist.criteria)}`;

interface SmartPlaylistModalProps {
  smartPlaylists: SmartPlaylistCriteria[];
  taxonomy: TagTaxonomy;
  tracks?: Record<string, TrackData>;
  onEditPlaylist: (playlist: SmartPlaylistCriteria) => void;
  onUpdateSmartPlaylists: (value: React.SetStateAction<SmartPlaylistCriteria[]>) => Promise<void>;
  onSyncPlaylist: (playlist: SmartPlaylistCriteria, trigger?: "manual") => Promise<void>;
  onExportSmartPlaylists: (selected?: SmartPlaylistCriteria[], personalBackup?: boolean) => Promise<void> | void;
  onImportSmartPlaylists: (
    data: unknown,
    selections?: SmartPlaylistRecipeSelection[],
  ) => Promise<SmartPlaylistImportSummary>;
  onBindRecipe?: (
    playlist: SmartPlaylistCriteria,
    existingPlaylist?: SpotifyPlaylistReference,
  ) => Promise<void>;
  onClose: () => void;
}

const SmartPlaylistModal: React.FC<SmartPlaylistModalProps> = ({
  smartPlaylists,
  taxonomy,
  tracks,
  onEditPlaylist,
  onUpdateSmartPlaylists,
  onSyncPlaylist,
  onExportSmartPlaylists,
  onImportSmartPlaylists,
  onBindRecipe,
  onClose,
}) => {
  const mainDialog = useRef<HTMLDivElement>(null);
  const [sharing, setSharing] = useState<{ mode: "share" } | { mode: "restore"; playlists: SmartPlaylistCriteria[] } | { mode: "import"; bundle: SmartPlaylistRecipeBundle } | { mode: "create"; setup: SmartPlaylistCriteria; useExisting?: boolean } | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [importError, setImportError] = useState("");
  const [readingFile, setReadingFile] = useState(false);
  const [syncingPlaylists, setSyncingPlaylists] = useState<Set<string>>(
    new Set(),
  );
  const [playlistTrackCounts, setPlaylistTrackCounts] = useState<
    Record<string, number>
  >({});
  const [isLoadingCounts, setIsLoadingCounts] = useState(false);
  const promptHistory = usePromptHistory();
  const [manualMobileTaggingIntro, setManualMobileTaggingIntro] = useState(false);
  const phoneConnection = usePhoneConnection();
  const [introDismissed, setIntroDismissed] = useState(false);
  const showMobileTaggingIntro = manualMobileTaggingIntro ||
    (!introDismissed && promptHistory.ready && !promptHistory.mobileTaggingIntroSeen);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortBy, setSortBy] = useState<PlaylistSortOption>(
    PLAYLIST_SORT_OPTIONS.ALPHABETICAL,
  );
  const [sortOrder, setSortOrder] = useState<SortOrder>(SORT_ORDERS.ASC);
  const [verifiedStatuses, setVerifiedStatuses] = useState<Record<string, "synced" | "needsSync" | "unknown">>({});
  const [checkFailures, setCheckFailures] = useState<Record<string, SmartPlaylistCheckFailure>>({});
  const [reconnecting, setReconnecting] = useState<Set<string>>(new Set());
  useEffect(() => { if (!sharing) mainDialog.current?.focus(); }, [sharing]);
  // Smart playlists are one list with Community: read it again whenever the window opens.
  useEffect(() => { void requestSmartPlaylistRefresh(); }, []);
  // Playlists Community fills (everyone's tags, one person's tag, Community-only rules) sit in the same list.
  const communityPlaylists = useCommunityOnlySmartPlaylists();
  const newFromCommunity = useNewFromCommunity(useMemo(() => [
    ...communityPlaylists.map((playlist) => playlist.id),
    ...smartPlaylists.flatMap((playlist) => playlist.id?.startsWith(COMMUNITY_MADE_ID_PREFIX) ? [playlist.id] : []),
  ], [communityPlaylists, smartPlaylists]));
  const getSyncStatus = (
    playlist: SmartPlaylistCriteria,
  ): "synced" | "needsSync" | "unknown" => {
    if (!playlist.isActive || !playlist.lastSyncAt || !hasConfirmedMembershipBaseline(playlist)) return "unknown";
    if (playlist.pendingTagChoices?.length) return "needsSync";
    return verifiedStatuses[playlist.playlistId] ?? "unknown";
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const dismissMobileTaggingIntro = () => {
    promptHistory.markSeen("mobileTaggingIntroSeen");
    setIntroDismissed(true);
    setManualMobileTaggingIntro(false);
  };

  const handleExportClick = () => setSharing({ mode: "share" });
  const handleBackupClick = async () => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      await onExportSmartPlaylists(smartPlaylists, true);
    } catch (error) {
      console.error("Smart Playlist backup failed", error);
      Spicetify.showNotification("Your Smart Playlists couldn’t be backed up. Please try again.", true);
    } finally {
      setBackingUp(false);
    }
  };
  const handleImportClick = () => fileInputRef.current?.click();
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError("");
    // Shared setups keep their own 2 MB limit, checked once the file is known to be one (parseSmartPlaylistShare).
    if (file.size > SMART_PLAYLIST_BACKUP_MAX_BYTES) {
      setImportError("This file is too large to be a Tagify backup. Choose the backup file Tagify saved."); return;
    }
    setReadingFile(true);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const content = String(reader.result);
        const backup = parsePersonalSmartPlaylistBackup(JSON.parse(content));
        setSharing(backup ? { mode: "restore", playlists: backup } : { mode: "import", bundle: parseSmartPlaylistShare(content) });
      }
      catch (error) { setImportError(error instanceof SyntaxError ? "This file couldn’t be read. Choose the original backup or share file from Tagify." : error instanceof Error ? error.message : "This file couldn’t be read. Choose the original backup or share file from Tagify."); }
      finally { setReadingFile(false); }
    };
    reader.onerror = () => { setReadingFile(false); setImportError("This file couldn’t be opened. Choose it again, or ask the sender for a new copy."); };
    reader.readAsText(file);
  };

  // "N songs match" is shown only on setups that aren't connected to a Spotify
  // playlist. Matching against a large library takes a while, so count only
  // those, a piece at a time, and keep the last counts on screen meanwhile.
  const [matchingSongCounts, setMatchingSongCounts] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    const unconnected = smartPlaylists.filter((playlist) => !playlist.playlistId);
    if (!tracks || unconnected.length === 0) return;
    let active = true;
    void (async () => {
      await yieldToBrowser();
      if (!active) return;
      const recordingKeys = playlistSongKeys(tracks, taxonomy?.tagsById && new Set(Object.keys(taxonomy.tagsById)));
      const counts = new Map<string, number>();
      for (const playlist of unconnected) {
        await yieldToBrowser();
        if (!active) return;
        counts.set(matchCountKey(playlist), (await addableHere(collectMatchingTrackUris(tracks, playlist.criteria, taxonomy ?? null, [], recordingKeys))).addable.length);
      }
      setMatchingSongCounts(counts);
    })();
    return () => { active = false; };
  }, [tracks, smartPlaylists, taxonomy]);
  const displayTagName = useMemo(
    () => createDisplayTagNameResolver(taxonomy, { disambiguate: true }),
    [taxonomy],
  );

  const filteredAndSortedPlaylists = useMemo(() => {
    const query = searchQuery.toLowerCase();
    const items: ListedPlaylist[] = [
      ...smartPlaylists.map((playlist) => ({ kind: "local" as const, playlist, name: playlist.playlistName, createdAt: playlist.createdAt || 0 })),
      ...communityPlaylists.map((playlist) => ({ kind: "community" as const, playlist, name: playlist.name, createdAt: Date.parse(playlist.createdAt) || 0 })),
    ];
    const filtered = items.filter((item) => item.name.toLowerCase().includes(query));
    const statusOf = (item: ListedPlaylist) => item.kind === "local" ? getSyncStatus(item.playlist) : "synced";

    return [...filtered].sort((a, b) => {
      let comparison = 0;

      switch (sortBy) {
        case PLAYLIST_SORT_OPTIONS.ALPHABETICAL: {
          comparison = a.name.localeCompare(b.name);
          break;
        }

        case PLAYLIST_SORT_OPTIONS.DATE_CREATED: {
          comparison = a.createdAt - b.createdAt;
          break;
        }

        case PLAYLIST_SORT_OPTIONS.NEEDS_SYNC: {
          const syncStatusA = statusOf(a);
          const syncStatusB = statusOf(b);

          if (syncStatusA === "needsSync" && syncStatusB !== "needsSync") {
            comparison = -1;
          } else if (
            syncStatusA !== "needsSync" &&
            syncStatusB === "needsSync"
          ) {
            comparison = 1;
          } else {
            comparison = a.name.localeCompare(b.name);
          }
          break;
        }

        default:
          return 0;
      }

      if (sortBy !== PLAYLIST_SORT_OPTIONS.NEEDS_SYNC) {
        return sortOrder === SORT_ORDERS.DESC ? -comparison : comparison;
      }

      return comparison;
    });
  }, [smartPlaylists, communityPlaylists, searchQuery, sortBy, sortOrder, playlistTrackCounts, verifiedStatuses]);

  useEffect(() => {
    return () => {
      setSearchQuery("");
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const syncPlaylistNames = async () => {
      const names = new Map<string, string>();
      for (const playlist of smartPlaylists) {
        if (controller.signal.aborted) return;
        if (!playlist.playlistId) continue;
        const uri = `spotify:playlist:${playlist.playlistId}`;
        try {
          const metadata = await spotifyRead<{ name?: string }>(`desktop:playlist:getMetadata:${JSON.stringify([uri])}`,
            () => (Spicetify.Platform.PlaylistAPI as { getMetadata: (uri: string) => Promise<{ name?: string }> }).getMetadata(uri),
            { signal: controller.signal, priority: "background", feature: "playlist-details" });
          if (metadata?.name && metadata.name !== playlist.playlistName) names.set(playlist.playlistId, metadata.name);
        } catch (error) {
          throwIfSpotifyRequestStopped(error);
          console.error("Could not check a smart playlist name:", error);
        }
      }
      if (!controller.signal.aborted && names.size) await onUpdateSmartPlaylists(current => current.map(playlist => {
        const name = names.get(playlist.playlistId);
        return name ? { ...playlist, playlistName: name } : playlist;
      }));
    };
    void syncPlaylistNames().catch(error => {
      if (!controller.signal.aborted) console.error("Could not check smart playlist names:", error);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let active = true;
    let recheck: ReturnType<typeof setTimeout> | undefined;
    type PlaylistRead = { playlist: SmartPlaylistCriteria; actual?: string[]; failure?: SmartPlaylistCheckFailure };
    // Spotify's copies change only when a sync writes them, and a sync updates
    // the saved playlists, which restarts this check. Other library saves
    // compare against the copies already read instead of reading every
    // playlist from Spotify again.
    let lastReads: PlaylistRead[] | null = null;
    const fetchCounts = async (readSpotify = true) => {
      clearTimeout(recheck);
      const reuseReads = !readSpotify && lastReads !== null;
      if (!reuseReads) {
        setIsLoadingCounts(true);
        setVerifiedStatuses({});
      }
      const connected = smartPlaylists.filter((p) => p.playlistId);
      let failures: Record<string, SmartPlaylistCheckFailure> = {};
      try {
        const data = await storageService.loadAllStrict();
        if (!active) return;
        const reads: PlaylistRead[] = reuseReads && lastReads ? lastReads : await Promise.all(connected.map(async (playlist) => {
          try {
            return { playlist, actual: await spotifyApiService.getAllTrackUrisInPlaylistStrict(playlist.playlistId) };
          } catch (error) {
            return { playlist, failure: describeSmartPlaylistCheckFailure(error) };
          }
        }));
        if (!active) return;
        // Only complete reads are reused; a failed one is read again next time.
        lastReads = reads.every((read) => read.actual) ? reads : null;
        const recordingKeys = playlistSongKeys(data.tracks, data.taxonomy?.tagsById && new Set(Object.keys(data.taxonomy.tagsById)));
        const results: Array<{ id: string; count?: number; status: "synced" | "needsSync" | "unknown"; failure?: SmartPlaylistCheckFailure }> = [];
        // Compare one playlist at a time so the window stays responsive.
        for (const { playlist, actual, failure } of reads) {
          await yieldToBrowser();
          if (!active) return;
          if (!actual) {
            results.push({ id: playlist.playlistId, status: "unknown", failure });
            continue;
          }
          const actualSet = new Set(actual);
          // Sync adds local files only on the computer whose Spotify lists them, so one saved
          // elsewhere being absent here isn't a sync failure.
          const matching = collectMatchingTrackUris(data.tracks, playlist.criteria, data.taxonomy ?? null, actual, recordingKeys);
          const { localElsewhere } = await addableHere(matching);
          const elsewhere = new Set(localElsewhere);
          const expected = new Set(matching.filter((uri) => !elsewhere.has(uri) || actualSet.has(uri)));
          // Sync keeps every copy of a song already in the playlist, so a second one isn't out of sync.
          const songs = new Set([...expected].map((uri) => recordingKeys.get(uri)));
          const matchesRules = compileTrackCriteria(playlist.criteria, data.taxonomy ?? null);
          const matches = actualSet.size === actual.length && [...expected].every((uri) => actualSet.has(uri)) &&
            actual.every((uri) => expected.has(uri) || (!!recordingKeys.get(uri) && songs.has(recordingKeys.get(uri)) && matchesRules(data.tracks[uri])));
          results.push({ id: playlist.playlistId, count: actual.length, status: matches ? "synced" : "needsSync" });
        }
        if (active) {
          failures = Object.fromEntries(results.flatMap((result) => result.failure ? [[result.id, result.failure]] : []));
          setPlaylistTrackCounts(Object.fromEntries(results.flatMap((result) => result.count === undefined ? [] : [[result.id, result.count]])));
          setVerifiedStatuses(Object.fromEntries(results.map((result) => [result.id, result.status])));
        }
      } catch (error) {
        if (!active) return;
        const failure = describeSmartPlaylistCheckFailure(error);
        failures = Object.fromEntries(connected.map((playlist) => [playlist.playlistId, failure]));
        setPlaylistTrackCounts({});
        setVerifiedStatuses({});
      }
      finally { if (active) setIsLoadingCounts(false); }
      if (!active) return;
      setCheckFailures(failures);
      // Check again once Spotify's pause ends, or while Spotify is still catching up.
      const reason = mostActionableCheckFailure(Object.values(failures));
      const delay = reason?.kind === "paused" ? Math.max(1_000, reason.retryAt - Date.now() + 1_000)
        : reason?.kind === "notResponding" ? 30_000 : undefined;
      if (delay !== undefined) recheck = setTimeout(() => { void fetchCounts(); }, Math.min(delay, 2 ** 31 - 1));
    };
    void fetchCounts();
    // Saves arrive in bursts, so re-check once they pause.
    let pendingRefresh: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(pendingRefresh);
      pendingRefresh = setTimeout(() => { void fetchCounts(false); }, DATA_UPDATE_RECHECK_DELAY_MS);
    };
    window.addEventListener(TAG_DATA_UPDATED_EVENT, refresh);
    return () => { active = false; clearTimeout(recheck); clearTimeout(pendingRefresh); window.removeEventListener(TAG_DATA_UPDATED_EVENT, refresh); };
  }, [smartPlaylists]);
  const checkFailure = mostActionableCheckFailure(Object.values(checkFailures));

  const toggleSmartPlaylistActive = async (playlistId: string) => {
    const playlist = smartPlaylists.find((p) => p.playlistId === playlistId);
    if (!playlist) return;

    const willBeActive = !playlist.isActive;

    const updatedPlaylists = smartPlaylists.map((p) => {
      if (p.playlistId === playlistId) {
        return {
          ...p,
          isActive: willBeActive,
        };
      }
      return p;
    });

    try {
      await onUpdateSmartPlaylists(updatedPlaylists);
    } catch (error) {
      console.error("Could not change smart playlist activation:", error);
      Spicetify.showNotification("Tagify couldn't save this Smart Playlist change. Please try again.", true);
      return;
    }

    if (willBeActive) {
      setSyncingPlaylists((prev) => new Set(prev).add(playlistId));

      try {
        const updatedPlaylist = updatedPlaylists.find(
          (p) => p.playlistId === playlistId,
        )!;
        await onSyncPlaylist(updatedPlaylist);
      } catch (error) {
        console.error("Failed to sync playlist after activation:", error);
        Spicetify.showNotification("Failed to sync playlist", true);
        const revertedPlaylists = smartPlaylists.map((p) =>
          p.playlistId === playlistId ? { ...p, isActive: false } : p,
        );
        try {
          await onUpdateSmartPlaylists(revertedPlaylists);
        } catch (restoreError) {
          console.error("Could not restore smart playlist activation:", restoreError);
        }
      } finally {
        setSyncingPlaylists((prev) => {
          const newSet = new Set(prev);
          newSet.delete(playlistId);
          return newSet;
        });
      }
    }
  };

  const handleManualSync = async (playlist: SmartPlaylistCriteria) => {
    if (!playlist.isActive) return;

    setSyncingPlaylists((prev) => new Set(prev).add(playlist.playlistId));

    try {
      await onSyncPlaylist(playlist, "manual");
    } catch (error) {
      console.error("Manual sync failed:", error);
      Spicetify.showNotification("Sync failed", true);
    } finally {
      setSyncingPlaylists((prev) => {
        const newSet = new Set(prev);
        newSet.delete(playlist.playlistId);
        return newSet;
      });
    }
  };

  const confirmStopTracking = (): boolean => {
    const isJsdomEnvironment =
      typeof navigator !== "undefined" &&
      /jsdom/i.test(navigator.userAgent || "");

    // Only an explicit "false" should cancel removal.
    // In test/jsdom environments confirm may return undefined.
    if (typeof window.confirm === "function" && !isJsdomEnvironment) {
      try {
        const confirmationResult = window.confirm(
          "Are you sure you want to stop tracking this smart playlist? This action cannot be undone.",
        );
        if (typeof confirmationResult === "boolean") {
          return confirmationResult;
        }
      } catch {
        return true;
      }
    }
    return true;
  };

  /** Remove Tracking on a playlist Community fills: it leaves the list here and on Community; the Spotify playlist stays. */
  const handleRemoveCommunityPlaylist = (target: CommunityOnlySmartPlaylist) => {
    if (!confirmStopTracking()) return;
    void removeCommunitySmartPlaylist(target.id);
  };

  const handleRemoveSmartPlaylistTracking = async (target: SmartPlaylistCriteria) => {
    const playlistId = target.playlistId;
    const samePlaylist = (item: SmartPlaylistCriteria) => target.id ? item.id === target.id : item === target;

    if (!confirmStopTracking()) {
      return;
    }

    const playlist = smartPlaylists.find(
      samePlaylist,
    );
    if (!playlist) {
      return;
    }

    // This only removes Tagify smart-playlist tracking metadata.
    // The Spotify playlist itself is intentionally left untouched.
    const updatedPlaylists = smartPlaylists.filter(
      (item) => !samePlaylist(item),
    );
    if (updatedPlaylists.length === 0) markSmartPlaylistsExplicitlyCleared();

    try {
      await onUpdateSmartPlaylists(updatedPlaylists);
    } catch (error) {
      if (updatedPlaylists.length === 0) clearExplicitSmartPlaylistClear();
      console.error("Could not stop smart playlist tracking:", error);
      Spicetify.showNotification("Tagify couldn't stop tracking this Smart Playlist. Please try again.", true);
      return;
    }

    setSyncingPlaylists((prev) => {
      const next = new Set(prev);
      next.delete(playlistId);
      return next;
    });

    setPlaylistTrackCounts((prev) => {
      if (!(playlistId in prev)) {
        return prev;
      }

      const next = { ...prev };
      delete next[playlistId];
      return next;
    });

    Spicetify.showNotification(
      `Stopped tracking "${playlist.playlistName}" as a smart playlist`,
    );
  };

  const formatRatingFilters = (ratingFilters: number[]): string => {
    if (ratingFilters.length === 0) return "";
    return `${ratingFilters.sort((a, b) => a - b).join(", ")} ★`;
  };

  const formatEnergyRange = (
    min: number | null,
    max: number | null,
  ): string => {
    if (min === null && max === null) return "";
    if (min !== null && max !== null) {
      return min === max ? `Energy: ${min}` : `Energy: ${min} - ${max}`;
    }
    if (min !== null) return `Energy: ≥${min}`;
    return `Energy: ≤${max}`;
  };

  const formatBpmRange = (min: number | null, max: number | null): string => {
    if (min === null && max === null) return "";
    if (min !== null && max !== null) {
      return min === max ? `${min} BPM` : `${min} - ${max} BPM`;
    }
    if (min !== null) return `≥${min} BPM`;
    return `≤${max} BPM`;
  };

  const formatCamelotKeyFilters = (keys: string[] | undefined): string => {
    const normalizedKeys = sortCamelotKeys(keys || []);
    if (normalizedKeys.length === 0) return "";
    return normalizedKeys.join(", ");
  };

  const formatCamelotRange = (
    min: string | null | undefined,
    max: string | null | undefined,
  ): string => {
    const normalizedMin = normalizeCamelotKey(min);
    const normalizedMax = normalizeCamelotKey(max);

    if (normalizedMin === null && normalizedMax === null) return "";
    if (normalizedMin !== null && normalizedMax !== null) {
      return normalizedMin === normalizedMax
        ? normalizedMin
        : `${normalizedMin} - ${normalizedMax}`;
    }
    if (normalizedMin !== null) return `≥${normalizedMin}`;
    return `≤${normalizedMax}`;
  };

  const navigateToPlaylist = (playlistId: string) => {
    Spicetify.Platform.History.push(`/playlist/${playlistId}`);
    onClose();
  };

  if (sharing) return <SmartPlaylistSharingDialog mode={sharing.mode} taxonomy={taxonomy} playlists={smartPlaylists} tracks={tracks}
    bundle={sharing.mode === "import" ? sharing.bundle : undefined} backup={sharing.mode === "restore" ? sharing.playlists : undefined} useExisting={sharing.mode === "create" && !!sharing.useExisting} setup={sharing.mode === "create" ? sharing.setup : undefined}
    onShare={onExportSmartPlaylists} onImport={onImportSmartPlaylists}
    onCreate={onBindRecipe ? async (setup, existingPlaylist) => { if (existingPlaylist) await onBindRecipe(setup, existingPlaylist); else await onBindRecipe(setup); setSharing(null); } : undefined} onClose={() => setSharing(null)} />;

  return (
    <>
      <Portal>
        <div className={styles.modalOverlay} onClick={onClose}>
          <div ref={mainDialog} tabIndex={-1} className={styles.modal} role="dialog" aria-modal="true" aria-label="Smart playlists" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.titleBlock}>
                <h2 className={styles.modalTitle}>
                  Smart Playlists ({smartPlaylists.length + communityPlaylists.length})
                </h2>
                <p className={styles.modalSubtitle}>
                  Create, organize, and share playlists that stay up to date automatically.
                </p>
              </div>

              <div className={styles.headerActions}>
                <button
                  type="button"
                  className={styles.headerButton}
                  onClick={() => setManualMobileTaggingIntro(true)}
                  title="Tag songs from your phone, with the iPhone app or playlist shortcuts"
                >
                  <FontAwesomeIcon icon={faMobileScreenButton} size="sm" />
                  Mobile tagging
                </button>
                <div className={styles.shareInfoTooltip}>
                  <button
                    type="button"
                    className={styles.shareInfoButton}
                    aria-label="About sharing smart playlists"
                    aria-describedby="smart-playlist-share-info"
                  >
                    <FontAwesomeIcon icon={faInfo} size="xs" />
                  </button>
                  <div
                    id="smart-playlist-share-info"
                    className={styles.shareInfoPanel}
                    role="tooltip"
                  >
                    <strong>What does Share include?</strong>
                    <p>
                      Share saves how your smart playlists are set up—their names,
                      filters, and tags. It does not include the songs in your
                      playlists or give anyone access to your Spotify account.
                      Someone who imports it can create their own Spotify playlists
                      using the same rules.
                    </p>
                  </div>
                </div>

                <button
                  className={`${styles.headerButton} ${styles.exportButton}`}
                  onClick={handleExportClick}
                  title="Save your smart playlist setups to share with someone"
                >
                  <FontAwesomeIcon icon={faArrowUpRightFromSquare} size="sm" />
                  Share
                </button>

                <button
                  className={`${styles.headerButton} ${styles.exportButton}`}
                  onClick={() => void handleBackupClick()}
                  disabled={backingUp}
                  title="Save all your Smart Playlists to reconnect them later"
                >
                  {backingUp ? "Saving…" : "Backup"}
                </button>

                <button
                  className={`${styles.headerButton} ${styles.importButton}`}
                  onClick={handleImportClick}
                  disabled={readingFile}
                  title="Restore your Smart Playlists or add shared setups"
                >
                  <FontAwesomeIcon
                    icon={faArrowUpRightFromSquare}
                    rotation={180}
                    size="sm"
                  />
                  {readingFile ? "Reading…" : "Import"}
                </button>

                <button
                  className={`modal-close-button ${styles.closeButton}`}
                  onClick={onClose}
                  aria-label="Close"
                >
                  <FontAwesomeIcon icon={faXmark} />
                </button>
              </div>

            </div>

            {importError ? <p role="alert" style={{ padding: "0 24px", color: "#ffb8b8" }}>{importError}</p> : null}
            {checkFailure && !isLoadingCounts ? (
              <p role="status" className={styles.checkNotice}>
                {checkFailure.kind === "paused"
                  ? `Spotify asked Tagify to wait. Checking your playlists again in ${formatCheckRetryWait(checkFailure.retryAt)}.`
                  : checkFailure.kind === "notResponding"
                    ? "Spotify is taking too long to respond. Restart Spotify if your playlists still can’t be checked."
                    : "Some playlists couldn’t be checked. Close and reopen Smart Playlists to try again."}
              </p>
            ) : null}
            <div className={styles.controlsSection}>
              <div className={styles.searchSection}>
                <FontAwesomeIcon
                  icon={faMagnifyingGlass}
                  className={styles.searchIcon}
                />
                <input
                  type="text"
                  placeholder="Search playlists..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={styles.searchInput}
                />
                {searchQuery && (
                  <button
                    className={styles.clearSearchButton}
                    onClick={() => setSearchQuery("")}
                    title="Clear search"
                  >
                    <FontAwesomeIcon icon={faXmark} />
                  </button>
                )}
              </div>

              <div className={styles.sortSection}>
                <label className={styles.sortLabel}>Sort</label>
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as PlaylistSortOption)
                  }
                  className={styles.sortSelect}
                >
                  <option value={PLAYLIST_SORT_OPTIONS.ALPHABETICAL}>Name</option>
                  <option value={PLAYLIST_SORT_OPTIONS.DATE_CREATED}>
                    Date Created
                  </option>
                  <option value={PLAYLIST_SORT_OPTIONS.NEEDS_SYNC}>
                    Needs Sync
                  </option>
                </select>

                {sortBy !== PLAYLIST_SORT_OPTIONS.NEEDS_SYNC && (
                  <button
                    className={styles.sortOrderButton}
                    onClick={() =>
                      setSortOrder(
                        sortOrder === SORT_ORDERS.ASC
                          ? SORT_ORDERS.DESC
                          : SORT_ORDERS.ASC,
                      )
                    }
                    title={`Sort ${
                      sortOrder === SORT_ORDERS.ASC ? "descending" : "ascending"
                    }`}
                  >
                    {sortOrder === SORT_ORDERS.ASC ? "↑" : "↓"}
                  </button>
                )}
              </div>
            </div>

            <div className={styles.modalBody}>
              {filteredAndSortedPlaylists.length === 0 ? (
                <div className={styles.emptyState}>
                  <div className={styles.emptyIcon}>
                    <FontAwesomeIcon
                      icon={searchQuery ? faMagnifyingGlass : faMusic}
                    />
                  </div>
                  {searchQuery ? (
                    <>
                      <h3>No playlists found</h3>
                      <p>No playlists match "{searchQuery}"</p>
                    </>
                  ) : (
                    <>
                      <h3>No Smart Playlists Yet</h3>
                      <p>
                        Create a playlist with filters and enable "Smart
                        Playlist" to get started!
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <div className={styles.playlistList}>
                  {filteredAndSortedPlaylists.map((item) => {
                    const criteria = item.kind === "local" ? item.playlist.criteria : communityPlaylistCriteria(item.playlist);
                    const includeTagFormula = formatTagFilterFormula(
                      {
                        clauses: criteria.includeTagClauses,
                        connectors: criteria.clauseConnectors,
                      },
                      displayTagName,
                      taxonomy,
                    );
                    const ratingText = formatRatingFilters(
                      criteria.ratingFilters,
                    );
                    const energyText = formatEnergyRange(
                      criteria.energyMinFilter,
                      criteria.energyMaxFilter,
                    );
                    const bpmText = formatBpmRange(
                      criteria.bpmMinFilter,
                      criteria.bpmMaxFilter,
                    );
                    const camelotFilterText = formatCamelotKeyFilters(
                      criteria.camelotKeyFilters,
                    );
                    const camelotText =
                      camelotFilterText ||
                      formatCamelotRange(
                        criteria.camelotMinFilter ?? null,
                        criteria.camelotMaxFilter ?? null,
                      );
                    // Keep all criteria text compact while preserving exact wording.
                    const criteriaTokens: string[] = [];
                    if (ratingText) criteriaTokens.push(ratingText);
                    if (energyText) criteriaTokens.push(energyText);
                    if (bpmText) criteriaTokens.push(bpmText);
                    if (camelotText) criteriaTokens.push(`Key: ${camelotText}`);
                    criteriaTokens.push(...songDetailFilterParts(criteria).map(({ label, value }) => `${label}: ${value}`));

                    if (item.kind === "community") {
                      const from = sourceLabel(item.playlist);
                      const people = minPeopleLabel(item.playlist);
                      return (
                        <CommunitySmartPlaylistRow
                          key={item.playlist.id}
                          playlist={item.playlist}
                          isNew={newFromCommunity.has(item.playlist.id)}
                          includeTagFormula={includeTagFormula}
                          criteriaTokens={[...(from ? [`From: ${from}`] : []), ...(people ? [people] : []), ...criteriaTokens]}
                          onOpenInSpotify={navigateToPlaylist}
                          onRemove={handleRemoveCommunityPlaylist}
                        />
                      );
                    }
                    const playlist = item.playlist;
                    const syncStatus = getSyncStatus(playlist);
                    const notChecked = !isLoadingCounts && !!checkFailures[playlist.playlistId];
                    const currentTrackCount = !playlist.playlistId
                      ? 0
                      : isLoadingCounts
                      ? "..."
                      : (playlistTrackCounts[playlist.playlistId] ?? "—");

                    const matchingCount = tracks && !playlist.playlistId ? matchingSongCounts.get(matchCountKey(playlist)) ?? null : null;

                    return (
                      <div
                        key={playlist.id ?? playlist.playlistId}
                        className={`${styles.playlistItem} ${
                          !playlist.isActive ? styles.inactive : ""
                        }`}
                      >
                        <div className={styles.playlistHeader}>
                          <div className={styles.playlistTitleSection}>
                            <h3
                              className={styles.playlistName}
                              onClick={() =>
                                playlist.playlistId &&
                                navigateToPlaylist(playlist.playlistId)
                              }
                            >
                              {playlist.playlistName}
                            </h3>
                            {playlist.id && newFromCommunity.has(playlist.id) ? <NewFromCommunityBadge /> : null}
                            {!playlist.isActive && (
                              <span className={styles.inactiveLabel}>
                                {playlist.playlistId ? "Inactive" : playlist.source ? "Saved setup" : "Not Connected"}
                              </span>
                            )}
                          </div>

                          <div className={styles.playlistMetadata}>
                            <span
                              className={styles.timeStamp}
                              title={`Created: ${formatTimestamp(
                                playlist.createdAt,
                              )}`}
                            >
                              Created {formatCondensedDate(playlist.createdAt, "short")}
                            </span>
                          </div>
                        </div>

                        {playlist.playlistId ? <div className={styles.playlistStatsRow}>
                          <div className={styles.trackRowItem}>
                            <div className={styles.trackCountNumber}>
                              {currentTrackCount}
                            </div>
                            <div className={styles.trackCountLabel}>
                              In Playlist
                            </div>
                          </div>

                          <div className={styles.trackRowItem}>
                            <div className={styles.trackCountNumber}>
                              {playlist.smartPlaylistTrackUris.length}
                            </div>
                            <div className={styles.trackCountLabel}>Tracked</div>
                          </div>

                          <span
                            className={`${styles.syncIndicator} ${
                              styles[syncStatus]
                            }`}
                          >
                            {syncStatus === "synced" && "In Sync"}
                            {syncStatus === "needsSync" && (playlist.pendingTagChoices?.length ? "Needs Tag Choices" : "Needs Sync")}
                            {syncStatus === "unknown" && (notChecked ? "Not Checked" : "Unknown")}
                          </span>
                        </div> : <p className={styles.noCriteria}>{matchingCount !== null ? `${matchingCount} Spotify ${matchingCount === 1 ? "song matches" : "songs match"}. ` : ""}Saved setup — preview your songs before creating a playlist.</p>}

                        {criteriaTokens.length > 0 ? (
                          <div className={styles.criteriaSection}>
                            <div className={styles.criteriaList}>
                              {includeTagFormula ? (
                                <div className={styles.criteriaItem}>
                                  <span className={styles.criteriaLabel}>Match</span>
                                  <span className={styles.criteriaValue}>
                                    {includeTagFormula}
                                  </span>
                                </div>
                              ) : null}
                              {criteriaTokens.map((token, index) => (
                                <div
                                  key={`${playlist.playlistId}-${index}`}
                                  className={styles.criteriaItem}
                                >
                                  <span className={styles.criteriaValue}>
                                    {token}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : includeTagFormula ? (
                          <div className={styles.criteriaSection}>
                            <div className={styles.criteriaList}>
                              {includeTagFormula ? (
                                <div className={styles.criteriaItem}>
                                  <span className={styles.criteriaLabel}>Match</span>
                                  <span className={styles.criteriaValue}>
                                    {includeTagFormula}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ) : (
                          <div className={styles.noCriteria}>
                            <span>No filters set</span>
                          </div>
                        )}

                        <div className={styles.playlistActions}>
                          {(!playlist.playlistId || reconnecting.has(playlist.id ?? playlist.playlistId)) && onBindRecipe ? (
                            <>
                              <button
                                className={`${styles.actionButton} ${styles.syncButton}`}
                                onClick={() => setSharing({ mode: "create", setup: playlist })}
                              >
                                Create Spotify Playlist
                              </button>
                              <button className={styles.actionButton} onClick={() => setSharing({ mode: "create", setup: playlist, useExisting: true })}>Use Existing Playlist</button>
                            </>
                          ) : null}
                          <button
                            className={styles.actionButton}
                            onClick={() => onEditPlaylist(playlist)}
                            disabled={syncingPlaylists.has(playlist.playlistId)}
                          >
                            Edit Filters
                          </button>
                          {<button
                            className={`${styles.actionButton} ${styles.removeTrackingButton}`}
                            onClick={() =>
                              handleRemoveSmartPlaylistTracking(
                                playlist,
                              )
                            }
                            disabled={syncingPlaylists.has(playlist.playlistId)}
                            title="Remove smart-playlist tracking (does not delete the Spotify playlist)"
                          >
                            {playlist.playlistId ? "Remove Tracking" : "Remove Setup"}
                          </button>}
                          {playlist.playlistId && !playlist.source && onBindRecipe ? <button className={styles.actionButton} onClick={() => setReconnecting((current) => new Set(current).add(playlist.id ?? playlist.playlistId))}>Change Spotify Playlist</button> : null}

                          {playlist.playlistId ? <button
                            className={`${styles.actionButton} ${
                              styles.syncToggleButton
                            } ${!playlist.isActive ? styles.inactive : ""}`}
                            onClick={() =>
                              toggleSmartPlaylistActive(playlist.playlistId)
                            }
                            disabled={syncingPlaylists.has(playlist.playlistId)}
                          >
                            {playlist.isActive ? "Disable Sync" : "Enable Sync"}
                          </button> : null}

                          {playlist.playlistId && playlist.isActive && (
                            <button
                              className={`${styles.actionButton} ${
                                styles.syncButton
                              } ${
                                syncStatus === "needsSync"
                                  ? styles.syncButtonUrgent
                                  : ""
                              } ${
                                syncingPlaylists.has(playlist.playlistId)
                                  ? styles.syncing
                                  : ""
                              }`}
                              onClick={() => handleManualSync(playlist)}
                              disabled={syncingPlaylists.has(
                                playlist.playlistId,
                              )}
                            >
                              {syncingPlaylists.has(playlist.playlistId)
                                ? "Syncing..."
                                : "Sync Now"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </Portal>
      {showMobileTaggingIntro ? (
        <Portal>
          <div
            className={styles.mobileTaggingOverlay}
            onClick={dismissMobileTaggingIntro}
          >
            <section
              className={styles.mobileTaggingIntro}
              role="dialog"
              aria-modal="true"
              aria-labelledby="mobile-tagging-intro-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className={styles.mobileTaggingIntroHeader}>
                <div>
                  <h2 id="mobile-tagging-intro-title">
                    <FontAwesomeIcon icon={faMobileScreenButton} />
                    Tag songs from your phone
                  </h2>
                </div>
                <button
                  type="button"
                  className={styles.mobileTaggingCloseButton}
                  onClick={dismissMobileTaggingIntro}
                  aria-label="Close mobile tagging introduction"
                >
                  <FontAwesomeIcon icon={faXmark} />
                </button>
              </div>

              <p className={styles.mobileTaggingLead}>
                Tagify still runs on your computer, but Smart Playlists now work
                as mobile tagging shortcuts.
              </p>

              <ol className={styles.mobileTaggingSteps}>
                <li>
                  Choose an active Smart Playlist whose rules match how you want
                  to tag a song.
                </li>
                <li>
                  In Spotify on your phone, add the song to that playlist.
                </li>
                <li>
                  When Tagify is running on your computer, it applies the
                  playlist's tags, rating, and energy, then tells you exactly
                  what changed.
                </li>
              </ol>

              <p className={styles.mobileTaggingNote}>
                BPM and key stay unchanged because they belong to the recording.
              </p>

              <p className={styles.mobileTaggingAppNote}>
                On iPhone? Tagify for iPhone lets you tag and rate songs straight
                from Spotify&apos;s Share button.{" "}
                {phoneConnection.connected ? (
                  <>
                    Sign in with the same Tagify account as this computer.{" "}
                    <button
                      type="button"
                      className={styles.mobileTaggingAppLink}
                      onClick={() => openPhoneStore("app_store")}
                    >
                      Get the app
                    </button>
                  </>
                ) : (
                  <>
                    It works with your Tagify account, so connect this computer first.{" "}
                    <button
                      type="button"
                      className={styles.mobileTaggingAppLink}
                      onClick={() => {
                        // Community setup opens in place of Smart Playlists.
                        dismissMobileTaggingIntro();
                        onClose();
                        requestConnectForPhone();
                      }}
                    >
                      Connect this computer
                    </button>
                    {" · "}
                    <button
                      type="button"
                      className={styles.mobileTaggingAppLink}
                      onClick={() => openPhoneStore("app_store")}
                    >
                      Get the app
                    </button>
                  </>
                )}
              </p>

              <button
                type="button"
                className={styles.mobileTaggingPrimaryButton}
                onClick={dismissMobileTaggingIntro}
              >
                Got it
              </button>
            </section>
          </div>
        </Portal>
      ) : null}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleFileChange}
        style={{ display: "none" }}
      />
    </>
  );
};

export default SmartPlaylistModal;
