import data from "../fixtures/taste-packs.json";
import { sameTagNameKey, tagSlug } from "./tagNames";

/**
 * Taste packs: a folder of tags a member adds by what they listen to ("Metal & Heavy"). Each pack
 * lives at the end of Genre & Style. Community (add_taste_packs_v1) and Tagify desktop install
 * them with the same rules, written once here as `planTastePackInstall` and checked against the
 * shared cases in fixtures/taste-pack-install-cases.json.
 */

/** Tagify's node IDs: a kind prefix and up to 13 base-36 characters. */
export const TAGIFY_NODE_ID_PATTERN = /^(cat|sub|tag)_[0-9a-z]{1,13}$/;

export interface TastePackTag {
  id: string;
  name: string;
  /** The tag's value in Community's Genre directory, where its name comes from; null for a name the directory doesn't have. */
  directorySlug: string | null;
}

export interface TastePack {
  key: string;
  /** The folder's name, also the pack's name on screen. */
  name: string;
  folderId: string;
  /** Most used first. */
  tags: readonly TastePackTag[];
}

/** The category every pack folder goes into, brought back when the member removed it. */
export interface TastePackHome {
  id: string;
  name: string;
}

export const TASTE_PACK_HOME: TastePackHome = data.home;
/** The current version's packs, in the order Tagify offers them. */
export const TASTE_PACKS: readonly TastePack[] = data.packs;
/** How many tags a pack shows before it's added. */
export const TASTE_PACK_SAMPLE_TAGS = 4;

/** Tagify's deterministic node ID (createDeterministicOpaqueId in Tagify's src/utils/tagTaxonomy.ts). */
export function tagifyNodeId(prefix: "cat" | "sub" | "tag", seed: string): string {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  return `${prefix}_${hash.toString(36)}`;
}

export function tastePackFolderId(key: string): string {
  return tagifyNodeId("sub", `taste-pack:folder:${key}`);
}

/**
 * One ID per tag page, so a tag shared by two packs is one tag. The exceptions are tags version 1
 * of the starter tags had (Lo-fi, Blues, Country, Reggae): the fixture keeps their old IDs, so a
 * library that still has the old tag doesn't get a second one.
 */
export function tastePackTagId(name: string): string {
  return tagifyNodeId("tag", `taste-pack:tag:${tagSlug(name)}`);
}

/** A pack as one version of the packs had it. Frozen once released. */
export interface TastePackVersionPack {
  key: string;
  name: string;
  folderId: string;
  tags: readonly Pick<TastePackTag, "id" | "name">[];
}

export interface TastePackVersion {
  version: number;
  packs: readonly TastePackVersionPack[];
}

export const CURRENT_TASTE_PACK_VERSION: number = data.version;
/**
 * Every version of the packs, oldest first, the current one last. Like the starter tags, a version
 * is frozen once released: members keep folders they added from it, and desktop and Community
 * still recognise those folders as packs they haven't changed.
 */
export const TASTE_PACK_VERSIONS: readonly TastePackVersion[] = [...data.earlierVersions, { version: data.version, packs: data.packs }];

/**
 * A name and list of tags an untouched pack folder can have: what adding the pack in some of its
 * versions, oldest first, leaves. Adding a later version keeps the folder's name and appends that
 * version's tags the folder doesn't have yet, so a member who added the pack in versions 1 and 2
 * has version 1's name and tags followed by version 2's new ones. Tags the library holds somewhere
 * else (another pack's folder, the member's own) are left out when comparing, as when adding.
 */
export interface TastePackShape {
  key: string;
  folderId: string;
  name: string;
  tags: readonly Pick<TastePackTag, "id" | "name">[];
  /** The versions added, oldest first. */
  versions: readonly number[];
}

function buildShapes(): TastePackShape[] {
  const shapes: TastePackShape[] = [];
  const seen = new Set<string>();
  const keys = [...new Set(TASTE_PACK_VERSIONS.flatMap((version) => version.packs.map((pack) => pack.key)))];
  for (const key of keys) {
    const history = TASTE_PACK_VERSIONS.flatMap((version) => {
      const pack = version.packs.find((candidate) => candidate.key === key);
      return pack ? [{ version: version.version, pack }] : [];
    });
    if (new Set(history.map((entry) => entry.pack.folderId)).size !== 1) throw new Error(`Taste pack ${key} changed its folder`);
    // Every non-empty set of versions the member could have added, each in version order.
    for (let mask = 1; mask < 1 << history.length; mask += 1) {
      const added = history.filter((_, index) => mask & (1 << index));
      const tags: Array<Pick<TastePackTag, "id" | "name">> = [];
      const ids = new Set<string>();
      const names = new Set<string>();
      for (const { pack } of added) {
        for (const tag of pack.tags) {
          if (ids.has(tag.id) || names.has(sameTagNameKey(tag.name))) continue;
          ids.add(tag.id);
          names.add(sameTagNameKey(tag.name));
          tags.push({ id: tag.id, name: tag.name });
        }
      }
      const shape = { key, folderId: added[0].pack.folderId, name: added[0].pack.name, tags, versions: added.map((entry) => entry.version) };
      const signature = JSON.stringify([shape.folderId, shape.name, shape.tags]);
      if (seen.has(signature)) continue;
      seen.add(signature);
      shapes.push(shape);
    }
  }
  return shapes;
}

/** Every shape an untouched pack folder can have, across all versions. Community's rows come from these too. */
export const TASTE_PACK_SHAPES: readonly TastePackShape[] = buildShapes();

/** Every folder ID a pack has had in any version. */
export const TASTE_PACK_FOLDER_IDS: ReadonlySet<string> = new Set(TASTE_PACK_SHAPES.map((shape) => shape.folderId));

/**
 * Whether a pack folder is exactly as adding its pack, in some of its versions, left it: `name` is
 * the folder's name and `tags` its children in order (all tags without colors, else it's changed),
 * and `heldElsewhere` says whether the library holds a pack tag outside this folder.
 */
export function isUntouchedTastePackFolder(
  folderId: string,
  name: string,
  tags: readonly Pick<TastePackTag, "id" | "name">[],
  heldElsewhere: (tag: Pick<TastePackTag, "id" | "name">) => boolean,
): boolean {
  if (tags.length === 0) return false;
  const actual = tags.map((tag) => `${tag.id}:${tag.name}`);
  return TASTE_PACK_SHAPES.some((shape) => {
    if (shape.folderId !== folderId || shape.name !== name) return false;
    const expected = shape.tags.filter((tag) => !heldElsewhere(tag)).map((tag) => `${tag.id}:${tag.name}`);
    return expected.length === actual.length && expected.every((entry, index) => entry === actual[index]);
  });
}

export function findTastePack(key: string): TastePack | undefined {
  return TASTE_PACKS.find((pack) => pack.key === key);
}

/** A node of the member's tags as the planner reads it. A deleted one can come back under its ID. */
export interface TastePackLibraryNode {
  id: string;
  kind: "category" | "folder" | "subcategory" | "tag";
  parentId: string | null;
  name: string;
  position: number;
  deleted?: boolean;
}

/** One node to create, or bring back, in the order to send them: parents first. */
export interface TastePackUpsert {
  id: string;
  kind: "category" | "folder" | "tag";
  parentId: string | null;
  name: string;
  position: number;
}

export interface TastePackInstallResult {
  key: string;
  /** Where the pack's new tags go, or null when it adds none. */
  folderId: string | null;
  /** IDs of the tags this pack adds, in the pack's order. */
  added: string[];
  /** Tags the member has already: under the pack's ID anywhere, or a tag with the same name. */
  skipped: Array<{ id: string; name: string; reason: "has-id" | "same-name" }>;
}

export interface TastePackInstallPlan {
  upserts: TastePackUpsert[];
  packs: TastePackInstallResult[];
}

/**
 * What adding these packs changes, in Tagify's pack order whatever order `keys` has:
 * - A tag is skipped when a live node has its ID, wherever the member moved it, or when a live tag
 *   has the same name (`isSameTagName`), so "heavy-metal" keeps the member's own spelling.
 *   Otherwise it's added, and one the member deleted comes back under its old ID.
 * - New tags go at the end of the pack's folder. A live folder is reused wherever it is; a missing
 *   or deleted one goes at the end of Genre & Style, which comes back holding only pack folders
 *   when the member removed it.
 * - A pack with nothing new adds no folder, so adding packs again changes nothing.
 * - Nothing is renamed, moved or removed. New nodes get the pack's names.
 */
export function planTastePackInstall(nodes: readonly TastePackLibraryNode[], keys: readonly string[]): TastePackInstallPlan {
  const wanted = new Set(keys);
  for (const key of wanted) if (!findTastePack(key)) throw new Error(`Unknown taste pack: ${key}`);

  const live = new Set<string>();
  const takenNames = new Set<string>();
  const lastPosition = new Map<string, number>();
  const parentKey = (parentId: string | null) => parentId ?? "";
  for (const node of nodes) {
    if (node.deleted) continue;
    live.add(node.id);
    if (node.kind === "tag") takenNames.add(sameTagNameKey(node.name));
    const key = parentKey(node.parentId);
    lastPosition.set(key, Math.max(lastPosition.get(key) ?? -1, node.position));
  }
  takenNames.delete("");
  const place = (parentId: string | null) => {
    const position = (lastPosition.get(parentKey(parentId)) ?? -1) + 1;
    lastPosition.set(parentKey(parentId), position);
    return position;
  };

  const upserts: TastePackUpsert[] = [];
  const packs: TastePackInstallResult[] = [];
  for (const pack of TASTE_PACKS) {
    if (!wanted.has(pack.key)) continue;
    const result: TastePackInstallResult = { key: pack.key, folderId: null, added: [], skipped: [] };
    packs.push(result);
    const adding: TastePackTag[] = [];
    for (const tag of pack.tags) {
      const nameKey = sameTagNameKey(tag.name);
      if (live.has(tag.id)) result.skipped.push({ id: tag.id, name: tag.name, reason: "has-id" });
      else if (takenNames.has(nameKey)) result.skipped.push({ id: tag.id, name: tag.name, reason: "same-name" });
      else {
        adding.push(tag);
        live.add(tag.id);
        takenNames.add(nameKey);
      }
    }
    if (adding.length === 0) continue;

    if (!live.has(pack.folderId)) {
      if (!live.has(TASTE_PACK_HOME.id)) {
        upserts.push({ id: TASTE_PACK_HOME.id, kind: "category", parentId: null, name: TASTE_PACK_HOME.name, position: place(null) });
        live.add(TASTE_PACK_HOME.id);
      }
      upserts.push({ id: pack.folderId, kind: "folder", parentId: TASTE_PACK_HOME.id, name: pack.name, position: place(TASTE_PACK_HOME.id) });
      live.add(pack.folderId);
    }
    for (const tag of adding) {
      upserts.push({ id: tag.id, kind: "tag", parentId: pack.folderId, name: tag.name, position: place(pack.folderId) });
      result.added.push(tag.id);
    }
    result.folderId = pack.folderId;
  }
  return { upserts, packs };
}
