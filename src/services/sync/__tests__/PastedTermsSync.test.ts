import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PastedTermsCapabilityV1 } from "@tagify/sync-contracts";
import type { TagTaxonomy } from "@/types/tagData";
import { createEmptyTaxonomy } from "@/utils/tagTaxonomy";
import {
  applyPastedTermsToTaxonomy,
  effectiveLocalPastedTerms,
  localPastedTerms,
  mergePastedTerms,
  PASTED_TERMS_SHADOW_KEY,
  pastedTermOwners,
  syncPastedTerms,
  type PastedTermsShadow,
  type PastedTermsSyncStore,
} from "../PastedTermsSync";
import { type DesktopSyncConfiguration, setDesktopSyncConfiguration } from "../SyncLocalState";

// Invented tags only: glimmer, fizz, hush, ember.
function taxonomyWith(tags: Record<string, string[] | undefined>): TagTaxonomy {
  const taxonomy = createEmptyTaxonomy();
  Object.entries(tags).forEach(([id, pastedTerms]) => {
    taxonomy.tagsById[id] = { id, name: id.replace("tag_", ""), subcategoryId: "sub_a", ...(pastedTerms ? { pastedTerms } : {}) };
  });
  return taxonomy;
}

const configuration: DesktopSyncConfiguration = {
  accountId: "acct_1", libraryId: "lib_1", deviceId: "dev_1", apiBaseUrl: "https://community.test",
  supabaseUrl: "https://supabase.test", supabasePublishableKey: "key", accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 3_600_000,
};
const capability: PastedTermsCapabilityV1 = { enabled: true, path: "/api/v2/sync/pasted-terms", maxBytes: 65_536 };

function memoryStore(taxonomy: TagTaxonomy, shadow?: PastedTermsShadow, deleted: string[] = []) {
  const state = { taxonomy, shadow, notified: 0 };
  const store: PastedTermsSyncStore = {
    getShadow: async () => state.shadow,
    putShadow: async (next) => { state.shadow = next; },
    deletedTags: async () => (tagId) => deleted.includes(tagId),
    getTaxonomy: async () => state.taxonomy,
    saveTaxonomy: async (mutation) => { state.taxonomy = mutation(state.taxonomy); return true; },
    notifyRemoteChange: () => { state.notified++; },
  };
  return { store, state };
}

function community(document: { terms: Record<string, string[]>; revision: number }) {
  const saves: unknown[] = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      saves.push(body);
      if (body.expectedRevision !== document.revision) return new Response(JSON.stringify({ saved: false, ...document }), { status: 200 });
      document = { terms: body.terms, revision: document.revision + 1 };
      return new Response(JSON.stringify({ saved: true, ...document }), { status: 200 });
    }
    return new Response(JSON.stringify(document), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, saves, current: () => document };
}

beforeEach(() => setDesktopSyncConfiguration(configuration));
afterEach(() => { setDesktopSyncConfiguration(null); vi.unstubAllGlobals(); localStorage.clear(); });

it("drops a word two tags claim, as a merged paste list does", () => {
  const owners = pastedTermOwners({ tag_glimmer: ["glim pop", "shine"], tag_fizz: ["Glim-Pop"] });
  expect([...owners.values()]).toEqual([{ tagId: "tag_glimmer", term: "shine" }]);
});

it("merges per word: one side's change wins, a conflict and a deleted tag drop the word", () => {
  const base = { tag_glimmer: ["glim pop", "shine"] };
  // "glim pop": moved to different tags on each side. "shine": forgotten on the other computer.
  const local = { tag_glimmer: ["shine"], tag_hush: ["glim pop", "hushcore"] };
  const remote = { tag_fizz: ["glim pop"], tag_ember: ["warm crackle"] };
  expect(mergePastedTerms(base, local, remote, (id) => id === "tag_ember")).toEqual({ tag_hush: ["hushcore"] });
  expect(mergePastedTerms(base, base, remote)).toEqual({ tag_ember: ["warm crackle"], tag_fizz: ["glim pop"] });
});

it("keeps words for tags that haven't reached this device instead of reading them as forgotten", () => {
  const taxonomy = taxonomyWith({ tag_glimmer: ["glim pop"], tag_hush: undefined });
  const shadow = { terms: { tag_glimmer: ["glim pop"], tag_fizz: ["fizzy"], tag_hush: ["hushcore"] }, waiting: ["tag_fizz", "tag_hush"] };
  expect(effectiveLocalPastedTerms(taxonomy, shadow, () => false)).toEqual(shadow.terms);
  expect(effectiveLocalPastedTerms(taxonomy, shadow, (id) => id === "tag_fizz")).toEqual({ tag_glimmer: ["glim pop"], tag_hush: ["hushcore"] });
});

it("applies the document to present tags and returns the same taxonomy when nothing changes", () => {
  const taxonomy = taxonomyWith({ tag_glimmer: ["glim pop"], tag_hush: ["old word"] });
  const next = applyPastedTermsToTaxonomy(taxonomy, { tag_glimmer: ["glim pop"], tag_fizz: ["fizzy"] });
  expect(next.tagsById.tag_glimmer).toBe(taxonomy.tagsById.tag_glimmer);
  expect(next.tagsById.tag_hush.pastedTerms).toBeUndefined();
  expect(applyPastedTermsToTaxonomy(next, localPastedTerms(next))).toBe(next);
});

it("sends a newly remembered word and later a forgotten one, then skips the request when nothing changed", async () => {
  const server = community({ terms: {}, revision: 0 });
  const { store, state } = memoryStore(taxonomyWith({ tag_glimmer: ["glim pop"] }));
  expect(await syncPastedTerms(configuration, capability, 0, store)).toBe(true);
  expect(server.current()).toEqual({ terms: { tag_glimmer: ["glim pop"] }, revision: 1 });
  expect(state.shadow).toEqual({ key: PASTED_TERMS_SHADOW_KEY, revision: 1, terms: { tag_glimmer: ["glim pop"] } });

  server.fetchMock.mockClear();
  expect(await syncPastedTerms(configuration, capability, 1, store)).toBe(true);
  expect(server.fetchMock).not.toHaveBeenCalled();

  state.taxonomy = taxonomyWith({ tag_glimmer: undefined });
  expect(await syncPastedTerms(configuration, capability, 1, store)).toBe(true);
  expect(server.current()).toEqual({ terms: {}, revision: 2 });
});

it("applies another computer's words, keeps them for a tag that arrives later, and merges after a lost save", async () => {
  const server = community({ terms: { tag_glimmer: ["glim pop"], tag_fizz: ["fizzy"] }, revision: 4 });
  const { store, state } = memoryStore(taxonomyWith({ tag_glimmer: undefined, tag_hush: ["hushcore"] }), { key: PASTED_TERMS_SHADOW_KEY, revision: 3, terms: {} });
  expect(await syncPastedTerms(configuration, capability, 4, store)).toBe(true);
  expect(state.taxonomy.tagsById.tag_glimmer.pastedTerms).toEqual(["glim pop"]);
  expect(state.taxonomy.tagsById.tag_hush.pastedTerms).toEqual(["hushcore"]);
  expect(state.shadow?.waiting).toEqual(["tag_fizz"]);
  expect(server.current().terms).toEqual({ tag_fizz: ["fizzy"], tag_glimmer: ["glim pop"], tag_hush: ["hushcore"] });
  expect(state.notified).toBe(1);

  // The fizz tag arrives through taxonomy sync without words of its own: they come from the shadow.
  state.taxonomy = { ...state.taxonomy, tagsById: { ...state.taxonomy.tagsById, tag_fizz: { id: "tag_fizz", name: "fizz", subcategoryId: "sub_a" } } };
  expect(await syncPastedTerms(configuration, capability, server.current().revision, store)).toBe(true);
  expect(state.taxonomy.tagsById.tag_fizz.pastedTerms).toEqual(["fizzy"]);
  expect(state.shadow?.waiting).toBeUndefined();
});

it("leaves words on this device and reports a retry when Community can't be reached", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { store, state } = memoryStore(taxonomyWith({ tag_glimmer: ["glim pop"] }));
  expect(await syncPastedTerms(configuration, capability, 2, store)).toBe(false);
  expect(state.taxonomy.tagsById.tag_glimmer.pastedTerms).toEqual(["glim pop"]);
  expect(state.shadow).toBeUndefined();
});

it("does nothing when Community doesn't offer the document", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  const { store } = memoryStore(taxonomyWith({ tag_glimmer: ["glim pop"] }));
  expect(await syncPastedTerms(configuration, undefined, undefined, store)).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});
