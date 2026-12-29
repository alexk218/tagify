export { useTagData } from "./hooks/useTagData";
export { useImportUndo } from "./hooks/useImportUndo";
export * from "./components";
export { cloneTaxonomy } from "./utils/tagManager.taxonomy";
export {
  buildTagAccentCssVars,
  getTagAccentOptions,
} from "./utils/tagAccent";
export {
  normalizeFilterState,
  normalizeSmartPlaylistCriteriaList,
  normalizeTagDataStructure,
} from "./utils/tagData.schema";
export type {
  ArtistMetadata,
  SmartPlaylistCriteria,
  PlaylistMetadata,
  TrackMetadata,
  UseTagDataOptions,
  UserTrackAddedEvent,
} from "./model/useTagData.types";
export { withPlaylistMetadata } from "./utils/tagData.playlistMutations";
export { withArtistMetadata } from "./utils/tagData.artistMutations";

export { isTrackEmpty } from "./utils/tagData.helpers";
export { dispatchTagDataUpdatedEvent, noteUnannouncedPageWrites } from "./utils/tagData.events";
