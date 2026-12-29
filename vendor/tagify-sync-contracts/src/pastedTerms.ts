/**
 * Pasted words a member matched to their own tags ("dance pop" → their "Dance-Pop" tag), kept as a
 * private side document per library. It is owner-only: never part of the taxonomy, a public
 * profile or a publication projection.
 */
export const PASTED_TERMS_PROTOCOL_VERSION = 1 as const;
export const PASTED_TERMS_PATH = "/api/v2/sync/pasted-terms" as const;
export const MAX_PASTED_TERMS_BYTES = 256_000;
export const MAX_PASTED_TERM_LENGTH = 120;
export const MAX_PASTED_TERMS_PER_TAG = 100;
export const MAX_PASTED_TERM_TAGS = 10_000;

/** Tag ID → the pasted words remembered for it. */
export type PastedTermsV1 = Record<string, string[]>;
export interface PastedTermsDocumentV1 { terms: PastedTermsV1; revision: number }
export interface PastedTermsSaveRequestV1 { deviceId: string; expectedRevision: number; terms: PastedTermsV1 }
/** saved=false: another device saved first; terms and revision are the stored document to merge with. */
export interface PastedTermsSaveResultV1 { saved: boolean; terms: PastedTermsV1; revision: number }
export interface PastedTermsCapabilityV1 { enabled: boolean; path: string; maxBytes: number }

const TAG_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const revision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function isPastedTerm(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= MAX_PASTED_TERM_LENGTH && !/[\u0000-\u001f\u007f]/.test(value);
}

/** The document's size as the server measures it (UTF-8 JSON). */
export function pastedTermsBytes(terms: PastedTermsV1): number {
  return new TextEncoder().encode(JSON.stringify(terms)).length;
}

export function assertPastedTerms(value: unknown): asserts value is PastedTermsV1 {
  if (!record(value)) throw new Error("Invalid pasted words");
  const entries = Object.entries(value);
  if (entries.length > MAX_PASTED_TERM_TAGS) throw new Error("Invalid pasted words");
  for (const [tagId, terms] of entries) {
    if (!TAG_ID.test(tagId) || !Array.isArray(terms) || !terms.length || terms.length > MAX_PASTED_TERMS_PER_TAG || !terms.every(isPastedTerm)) throw new Error("Invalid pasted words");
  }
  if (pastedTermsBytes(value as PastedTermsV1) > MAX_PASTED_TERMS_BYTES) throw new Error("Pasted words are too large");
}

export function assertPastedTermsDocument(value: unknown): asserts value is PastedTermsDocumentV1 {
  if (!record(value) || !revision(value.revision)) throw new Error("Invalid pasted words");
  assertPastedTerms(value.terms);
}

export function assertPastedTermsSaveRequest(value: unknown): asserts value is PastedTermsSaveRequestV1 {
  if (!record(value) || typeof value.deviceId !== "string" || !UUID.test(value.deviceId) || !revision(value.expectedRevision)) throw new Error("Invalid pasted words");
  assertPastedTerms(value.terms);
}

export function assertPastedTermsSaveResult(value: unknown): asserts value is PastedTermsSaveResultV1 {
  if (!record(value) || typeof value.saved !== "boolean") throw new Error("Invalid pasted words save result");
  assertPastedTermsDocument(value);
}
