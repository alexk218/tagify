/**
 * Client switch for checked imports: Tagify checks the file, shows what will change, saves only
 * the differences and offers Undo. Off: the file replaces the library as before.
 * `localStorage["tagify:switch:import-guardrails"] = "on" | "off"` overrides it on one computer.
 * Ledger: .agents/switches/TAGIFY_IMPORT_GUARDRAILS.json
 */
export const IMPORT_GUARDRAILS_SWITCH_KEY = "tagify:switch:import-guardrails";
const IMPORT_GUARDRAILS_DEFAULT = true;

export function isImportGuardrailsEnabled(): boolean {
  try {
    const override = localStorage.getItem(IMPORT_GUARDRAILS_SWITCH_KEY);
    if (override === "on") return true;
    if (override === "off") return false;
  } catch {
    // Storage unavailable: fall back to the default.
  }
  return IMPORT_GUARDRAILS_DEFAULT;
}
