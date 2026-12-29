/**
 * Client switch for starter packs in Tag Manager's "Add a pack": Mood & Energy, Musical Elements
 * and Usage & Context offered next to the genre packs. On by default since 2026-12-25; off: only the genre packs.
 * `localStorage["tagify:switch:starter-packs"] = "on" | "off"` overrides it on one computer.
 * Ledger: .agents/switches/TAGIFY_STARTER_PACKS.json
 */
export const STARTER_PACKS_SWITCH_KEY = "tagify:switch:starter-packs";
const STARTER_PACKS_DEFAULT = true;

export function isStarterPacksEnabled(): boolean {
  try {
    const override = localStorage.getItem(STARTER_PACKS_SWITCH_KEY);
    if (override === "on") return true;
    if (override === "off") return false;
  } catch {
    // Storage unavailable: fall back to the default.
  }
  return STARTER_PACKS_DEFAULT;
}
