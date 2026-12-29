import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SORT_OPTIONS,
  SORT_ORDERS,
  SortOption,
  SortOrder,
} from "@/constants/trackList";
import { useLocalStorage } from "@/hooks/shared/useLocalStorage";
import { normalizeCamelotKey, sortCamelotKeys } from "@/utils/camelotKey";
import type { SongDetailFilterCriteria } from "@/utils/songDetails";
import { DURABLE_STATE_RESTORED_EVENT } from "@/constants/windowEvents";

const SEARCH_TERM_STORAGE_KEY = "tagify:trackSearchTerm";

interface UseTrackListControlsOptions {
  includeTagClauses: {
    tagIds: string[];
    operator: "AND" | "OR";
  }[];
  clauseConnectors: ("AND" | "OR")[];
  activeTagFilters: string[];
  excludedTagFilters: string[];
  onClearTagFilters: () => void;
}

export function useTrackListControls({
  includeTagClauses,
  clauseConnectors,
  activeTagFilters,
  excludedTagFilters,
  onClearTagFilters,
}: UseTrackListControlsOptions) {
  // What the search box shows. It's saved on every key, so the box comes back exactly as typed.
  const [searchTerm, setSavedSearchTerm] = useLocalStorage<string>(
    SEARCH_TERM_STORAGE_KEY,
    "",
  );
  // What the list is searched by. While typing it catches up a moment after the box (a
  // transition), so a key shows at once and never waits for the list; a newer key interrupts the
  // list's catch-up. Everything that describes the list (counts, the Filters badge) reads this
  // one, so it always matches the rows on screen.
  const [listSearchTerm, setListSearchTerm] = useState(searchTerm);
  /** Clearing or setting the search from anywhere but the box: the list follows in the same frame. */
  const setSearchTerm = (value: string) => {
    setSavedSearchTerm(value);
    setListSearchTerm(value);
  };
  /** A key typed in the search box. */
  const typeSearchTerm = (value: string) => {
    setSavedSearchTerm(value);
    startTransition(() => setListSearchTerm(value));
  };
  // Restored settings bring back their own saved search; the list follows it at once.
  useEffect(() => {
    const reload = () => setListSearchTerm(window.localStorage.getItem(SEARCH_TERM_STORAGE_KEY) ?? "");
    window.addEventListener(DURABLE_STATE_RESTORED_EVENT, reload);
    return () => window.removeEventListener(DURABLE_STATE_RESTORED_EVENT, reload);
  }, []);
  // Counts filter and search changes; each one takes the list back to its first rows.
  const [listRestarts, setListRestarts] = useState(0);
  const listRestartsMounted = useRef(false);

  const [ratingFilters, setRatingFilters] = useLocalStorage<number[]>(
    "tagify:ratingFilters",
    [],
  );
  const [energyMinFilter, setEnergyMinFilter] = useLocalStorage<number | null>(
    "tagify:energyMinFilter",
    null,
  );
  const [energyMaxFilter, setEnergyMaxFilter] = useLocalStorage<number | null>(
    "tagify:energyMaxFilter",
    null,
  );
  const [showFilterOptions, setShowFilterOptions] = useLocalStorage<boolean>(
    "tagify:showFilterOptions",
    false,
  );
  const [tagSearchTerm, setTagSearchTerm] = useLocalStorage<string>(
    "tagify:tagListSearchTerm",
    "",
  );
  const [bpmMinFilter, setBpmMinFilter] = useLocalStorage<number | null>(
    "tagify:bpmMinFilter",
    null,
  );
  const [bpmMaxFilter, setBpmMaxFilter] = useLocalStorage<number | null>(
    "tagify:bpmMaxFilter",
    null,
  );
  const [camelotKeyFilters, setCamelotKeyFilters] = useLocalStorage<string[]>(
    "tagify:camelotKeyFilters",
    [],
  );
  const [lengthMinFilter, setLengthMinFilter] = useLocalStorage<number | null>("tagify:lengthMinFilter", null);
  const [lengthMaxFilter, setLengthMaxFilter] = useLocalStorage<number | null>("tagify:lengthMaxFilter", null);
  const [releaseYearMinFilter, setReleaseYearMinFilter] = useLocalStorage<number | null>("tagify:releaseYearMinFilter", null);
  const [releaseYearMaxFilter, setReleaseYearMaxFilter] = useLocalStorage<number | null>("tagify:releaseYearMaxFilter", null);
  const songDetailFilters = useMemo<Required<SongDetailFilterCriteria>>(
    () => ({ lengthMinFilter, lengthMaxFilter, releaseYearMinFilter, releaseYearMaxFilter }),
    [lengthMinFilter, lengthMaxFilter, releaseYearMinFilter, releaseYearMaxFilter],
  );
  const setSongDetailFilters = useCallback((filters: SongDetailFilterCriteria) => {
    setLengthMinFilter(filters.lengthMinFilter ?? null);
    setLengthMaxFilter(filters.lengthMaxFilter ?? null);
    setReleaseYearMinFilter(filters.releaseYearMinFilter ?? null);
    setReleaseYearMaxFilter(filters.releaseYearMaxFilter ?? null);
  }, [setLengthMaxFilter, setLengthMinFilter, setReleaseYearMaxFilter, setReleaseYearMinFilter]);
  const [sortBy, setSortBy] = useLocalStorage<SortOption>(
    "tagify:trackListSortBy",
    SORT_OPTIONS.DATE_MODIFIED,
  );
  const [sortOrder, setSortOrder] = useLocalStorage<SortOrder>(
    "tagify:trackListSortOrder",
    SORT_ORDERS.DESC,
  );

  const normalizedCamelotKeyFilters = useMemo(
    () => sortCamelotKeys(camelotKeyFilters),
    [camelotKeyFilters],
  );

  const selectedCamelotKeySet = useMemo(
    () => new Set(normalizedCamelotKeyFilters),
    [normalizedCamelotKeyFilters],
  );

  useEffect(() => {
    if (!listRestartsMounted.current) {
      listRestartsMounted.current = true;
      return;
    }
    setListRestarts((value) => value + 1);
  }, [
    includeTagClauses,
    clauseConnectors,
    listSearchTerm,
    ratingFilters,
    energyMinFilter,
    energyMaxFilter,
    bpmMinFilter,
    bpmMaxFilter,
    normalizedCamelotKeyFilters,
    songDetailFilters,
  ]);

  const toggleRatingFilter = (rating: number) => {
    setRatingFilters((previousValue) =>
      previousValue.includes(rating)
        ? previousValue.filter((existingRating) => existingRating !== rating)
        : [...previousValue, rating],
    );
  };

  const handleEnergyMinChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value === "" ? null : parseInt(event.target.value);
    setEnergyMinFilter(value);

    if (value !== null && energyMaxFilter !== null && value > energyMaxFilter) {
      setEnergyMaxFilter(value);
    }
  };

  const handleEnergyMaxChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value === "" ? null : parseInt(event.target.value);
    setEnergyMaxFilter(value);

    if (value !== null && energyMinFilter !== null && energyMinFilter > value) {
      setEnergyMinFilter(value);
    }
  };

  /** Keeps From at or below To. Values come from the list or from what was typed. */
  const handleRangeChange = (
    value: number | null,
    edge: "min" | "max",
    other: number | null,
    setValue: (next: number | null) => void,
    setOther: (next: number | null) => void,
  ) => {
    setValue(value);
    if (value !== null && other !== null && (edge === "min" ? value > other : other > value)) setOther(value);
  };
  const handleBpmMinChange = (value: number | null) =>
    handleRangeChange(value, "min", bpmMaxFilter, setBpmMinFilter, setBpmMaxFilter);
  const handleBpmMaxChange = (value: number | null) =>
    handleRangeChange(value, "max", bpmMinFilter, setBpmMaxFilter, setBpmMinFilter);
  const handleLengthMinChange = (value: number | null) =>
    handleRangeChange(value, "min", lengthMaxFilter, setLengthMinFilter, setLengthMaxFilter);
  const handleLengthMaxChange = (value: number | null) =>
    handleRangeChange(value, "max", lengthMinFilter, setLengthMaxFilter, setLengthMinFilter);
  const handleReleaseYearMinChange = (value: number | null) =>
    handleRangeChange(value, "min", releaseYearMaxFilter, setReleaseYearMinFilter, setReleaseYearMaxFilter);
  const handleReleaseYearMaxChange = (value: number | null) =>
    handleRangeChange(value, "max", releaseYearMinFilter, setReleaseYearMaxFilter, setReleaseYearMinFilter);

  const toggleCamelotKeyFilter = (camelotKey: string) => {
    const normalizedCamelotKey = normalizeCamelotKey(camelotKey);
    if (!normalizedCamelotKey) {
      return;
    }

    setCamelotKeyFilters((previousFilters) => {
      const normalizedPreviousFilters = sortCamelotKeys(previousFilters);
      return normalizedPreviousFilters.includes(normalizedCamelotKey)
        ? normalizedPreviousFilters.filter((key) => key !== normalizedCamelotKey)
        : sortCamelotKeys([...normalizedPreviousFilters, normalizedCamelotKey]);
    });
  };

  const clearAllFilters = () => {
    setSearchTerm("");
    setTagSearchTerm("");
    onClearTagFilters();
    setRatingFilters([]);
    setEnergyMinFilter(null);
    setEnergyMaxFilter(null);
    setBpmMinFilter(null);
    setBpmMaxFilter(null);
    setCamelotKeyFilters([]);
    setSongDetailFilters({});
  };

  const activeFilterCount =
    activeTagFilters.length +
    excludedTagFilters.length +
    (ratingFilters.length > 0 ? 1 : 0) +
    (energyMinFilter !== null || energyMaxFilter !== null ? 1 : 0) +
    (bpmMinFilter !== null || bpmMaxFilter !== null ? 1 : 0) +
    (normalizedCamelotKeyFilters.length > 0 ? 1 : 0) +
    (lengthMinFilter !== null || lengthMaxFilter !== null ? 1 : 0) +
    (releaseYearMinFilter !== null || releaseYearMaxFilter !== null ? 1 : 0) +
    (listSearchTerm.trim() !== "" ? 1 : 0);

  return {
    searchTerm,
    listSearchTerm,
    setSearchTerm,
    typeSearchTerm,
    listRestarts,
    ratingFilters,
    setRatingFilters,
    energyMinFilter,
    setEnergyMinFilter,
    energyMaxFilter,
    setEnergyMaxFilter,
    showFilterOptions,
    setShowFilterOptions,
    tagSearchTerm,
    setTagSearchTerm,
    bpmMinFilter,
    setBpmMinFilter,
    bpmMaxFilter,
    setBpmMaxFilter,
    camelotKeyFilters,
    setCamelotKeyFilters,
    sortBy,
    setSortBy,
    sortOrder,
    setSortOrder,
    normalizedCamelotKeyFilters,
    selectedCamelotKeySet,
    toggleRatingFilter,
    handleEnergyMinChange,
    handleEnergyMaxChange,
    handleBpmMinChange,
    handleBpmMaxChange,
    toggleCamelotKeyFilter,
    songDetailFilters,
    setSongDetailFilters,
    handleLengthMinChange,
    handleLengthMaxChange,
    handleReleaseYearMinChange,
    handleReleaseYearMaxChange,
    clearAllFilters,
    activeFilterCount,
  };
}
