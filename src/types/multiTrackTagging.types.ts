import type { TrackData, TrackTag } from "@/types/tagData";

export interface DraftTrackTagData {
  tagIds: TrackTag[];
  rating: number;
  energy: number;
}

export type DraftTagState = Record<string, DraftTrackTagData>;

export interface BulkUndoEntry {
  automaticRuleIds?: string[];
  id: string;
  createdAt: number;
  changes: Record<string, { before: TrackData | null; after: TrackData | null }>;
}
