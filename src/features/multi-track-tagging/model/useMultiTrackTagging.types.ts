import { TagDataStructure } from "@/types/tagData";

// Moved to src/types/multiTrackTagging.types.ts, so shared code can use them without importing a feature.
export type { DraftTagState, DraftTrackTagData } from "@/types/multiTrackTagging.types";

export interface UseMultiTrackTaggingOptions {
  tagData: TagDataStructure;
}
